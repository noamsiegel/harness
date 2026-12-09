#!/usr/bin/env python3
"""One-shot, local Phonon 31M narration. Downloads happen only with --setup."""
import argparse
import concurrent.futures
import fcntl
import hashlib
import importlib.metadata
import json
import math
import os
from pathlib import Path
import re
import sys
import time
import traceback
import urllib.request
import wave

MODEL = "gradium/phonon-31m-en"
REVISION = "8f7a37c94a4c58b04c8287300c53f11d2e208eae"
VOICE_REVISION = "0ee17205f254b5abc43b266c8a0f215565c352f7"
VOICES = {"trevor": 0.176715, "micah": 0.176715, "easton": 0.176715, "spencer": 0.119451, "harper": 0.176715}
SEED = 4242424242424242
RATE, FPS, GAP = 24000, 30, 8400  # 350 ms between sentences: longer than the 300 ms comma cap
FILES = ["config.json", "tokenizer.json", "tokenizer.model", "model.q8.gguf", "default-voice.safetensors", "LICENSE", "README.md"]
ID = re.compile(r"[a-z][a-z0-9_-]{0,63}\Z")


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def private_directory(path):
    if path.is_symlink():
        raise ValueError(f"Refusing symlink directory: {path}")
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not path.is_dir() or path.stat().st_uid != os.getuid():
        raise ValueError(f"Directory must be owned by the current user: {path}")


def atomic(path, contents):
    if path.is_symlink():
        raise ValueError(f"Refusing symlink output: {path}")
    temporary = path.with_name(path.name + f".{os.getpid()}.tmp")
    try:
        temporary.write_bytes(contents)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def fetch(url, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        with urllib.request.urlopen(url, timeout=90) as response:
            atomic(target, response.read())


def paths(runtime):
    return runtime / "models" / REVISION, runtime / "voices" / VOICE_REVISION


def setup(runtime):
    private_directory(runtime)
    model, catalog = paths(runtime)
    base = f"https://huggingface.co/{MODEL}/resolve/{REVISION}/"
    voices_base = f"https://huggingface.co/gradium/phonon-voices/resolve/{VOICE_REVISION}/"
    jobs = [(base + name, model / name) for name in FILES]
    jobs += [(voices_base + name, catalog / name) for name in ["voices.jsonl", "README.md"]]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda job: fetch(*job), jobs))
    rows = [json.loads(line) for line in (catalog / "voices.jsonl").read_text().splitlines()]
    for name in VOICES:
        voice = next(v for v in rows if v["name"].lower() == name)
        filename = voice["filename"]
        if Path(filename).is_absolute() or ".." in Path(filename).parts:
            raise ValueError("Voice catalog filename escapes its directory")
        fetch(voices_base + filename, catalog / filename)
    check(runtime)
    print(compact({"setup": "ok", "runtime": str(runtime)}))


def check(runtime):
    if importlib.metadata.version("ptts") != "0.7.1":
        raise ValueError("Requires ptts==0.7.1")
    import ptts
    import numpy
    model, catalog = paths(runtime)
    for filename in FILES:
        if not (model / filename).is_file():
            raise ValueError(f"Missing pinned model asset: {filename}; run the setup command")
    if hashlib.sha256((model / "model.q8.gguf").read_bytes()).hexdigest() != "a7d9aad2cd6dc66473f24a08bc6d2939030ef4d751ef82349361fbef3272dbae":
        raise ValueError("Pinned model.q8.gguf SHA-256 mismatch")
    rows = [json.loads(line) for line in (catalog / "voices.jsonl").read_text().splitlines()]
    selected = {}
    for name in VOICES:
        voice = next(v for v in rows if v["name"].lower() == name)
        filename = Path(voice["filename"])
        if filename.is_absolute() or ".." in filename.parts or not (catalog / filename).is_file():
            raise ValueError(f"Missing or invalid pinned voice asset: {name}")
        selected[name] = voice
    return selected


def read_wav(path):
    if path.is_symlink():
        raise ValueError(f"Refusing symlink audio: {path}")
    with wave.open(str(path), "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (RATE, 1, 2):
            raise ValueError(f"Expected mono PCM16 at {RATE} Hz: {path}")
        frames = wav.getnframes()
        pcm = wav.readframes(frames)
    if frames <= 0 or len(pcm) != frames * 2:
        raise ValueError(f"Empty or truncated WAV: {path}")
    return pcm, frames


def write_wav(path, pcm):
    if path.is_symlink():
        raise ValueError(f"Refusing symlink audio: {path}")
    temporary = path.with_name(path.name + f".{os.getpid()}.tmp")
    try:
        with wave.open(str(temporary), "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(RATE)
            wav.writeframes(pcm)
        measured = read_wav(temporary)
        temporary.replace(path)
        return measured
    finally:
        temporary.unlink(missing_ok=True)


def tighten_pauses(waveform):
    """Keep 40 ms edges and cap internal <-40 dBFS RMS runs at 300 ms.

    RMS is measured in 10 ms windows. Only the middle of a quiet run changes;
    its retained ends overlap by 5 ms, keeping the cap exact without a splice click.
    Bump pause-v1 in both cache keys whenever these processing rules change.
    """
    import numpy as np

    window, pad, cap, fade = RATE // 100, round(0.04 * RATE), round(0.30 * RATE), round(0.005 * RATE)
    starts = np.arange(0, len(waveform), window)
    energy = np.add.reduceat(np.square(waveform, dtype=np.float64), starts)
    quiet = energy / np.minimum(window, len(waveform) - starts) < 10 ** (-40 / 10)
    voiced = np.flatnonzero(~quiet)
    if not len(voiced):
        raise ValueError("Phonon returned only silence for a narration sentence")
    first, last = int(voiced[0]) * window, min((int(voiced[-1]) + 1) * window, len(waveform))
    trim_start, trim_end = max(0, first - pad), min(len(waveform), last + pad)
    chunks = [np.zeros(max(0, pad - first), dtype=waveform.dtype)]
    cursor = trim_start
    boundaries = np.flatnonzero(np.diff(np.r_[False, quiet, False]))
    weight = np.linspace(0, 1, fade, dtype=waveform.dtype)
    left = (cap + fade) // 2
    right = cap + fade - left
    for lo, hi in boundaries.reshape(-1, 2):
        gap_start, gap_end = int(lo) * window, min(int(hi) * window, len(waveform))
        if gap_start < first or gap_end > last or gap_end - gap_start <= cap:
            continue
        cut_left, cut_right = gap_start + left, gap_end - right
        chunks.append(waveform[cursor:cut_left - fade])
        chunks.append(waveform[cut_left - fade:cut_left] * (1 - weight) + waveform[cut_right:cut_right + fade] * weight)
        cursor = cut_right + fade
    chunks.append(waveform[cursor:trim_end])
    chunks.append(np.zeros(max(0, pad - (len(waveform) - last)), dtype=waveform.dtype))
    return np.concatenate(chunks)


def prepare_pronunciation(pronounce):
    if (not isinstance(pronounce, dict)
            or any(not isinstance(key, str) or not re.fullmatch(r"(?:[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+)*|[0-9]+[A-Z][A-Z0-9]*s?|(?:[A-Z]\.){2,}[A-Z]?s?)", key)
                   or not isinstance(value, str) or not value.strip() or value != value.strip()
                   or re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]", value) for key, value in pronounce.items())):
        raise ValueError("pronounce must map words or phrases to nonempty trimmed single-line respellings without control characters")
    if not pronounce:
        return lambda text: text
    # Exact, case-sensitive whole words/phrases; plurals need their own explicit key.
    keys = sorted(pronounce, key=lambda key: (-len(key), key))
    pattern = re.compile(r"(?<!\w)(?:" + "|".join(re.escape(key) for key in keys) + r")(?!\w)")
    return lambda text: pattern.sub(lambda match: pronounce[match.group()], text)


def narrate(project, runtime, pronunciation_map=None):
    manifest = json.loads((project / "video.json").read_text())
    voice = manifest.get("voice")
    if voice not in VOICES or not isinstance(manifest.get("beats"), list) or not manifest["beats"]:
        raise ValueError("Requires a supported voice and nonempty beats")
    pronounce = json.loads(pronunciation_map.read_text()) if pronunciation_map else manifest.get("pronounce", {})
    synthesis_text = prepare_pronunciation(pronounce)
    seen = set()
    for beat in manifest["beats"]:
        if (not isinstance(beat, dict) or not isinstance(beat.get("id"), str) or not ID.fullmatch(beat["id"])
                or beat["id"] in seen or not isinstance(beat.get("narration"), list)
                or any(not isinstance(t, str) or not t.strip() or "\0" in t for t in beat["narration"])):
            raise ValueError("Invalid beat id or narration")
        if "hold" in beat and (type(beat["hold"]) not in (int, float)
                               or not math.isfinite(beat["hold"]) or not 0 < beat["hold"] <= 8):
            raise ValueError(f"beats.{beat['id']}.hold must be finite seconds with 0 < hold <= 8")
        seen.add(beat["id"])
    private_directory(project / ".cache")
    sentences, audio = project / ".cache" / "sentences", project / "audio"
    private_directory(sentences)
    private_directory(audio)
    started, tts, hits, misses = time.perf_counter(), None, 0, 0
    rows, all_pcm = [], []
    # ponytail: one local author per project; a nonblocking lock rejects concurrent narrators.
    fd = os.open(project / ".cache" / "narration.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for beat in manifest["beats"]:
            cues, chunks, offset = [], [bytes(GAP * 2)], GAP
            for text in beat["narration"]:
                # Keyed on the exact TTS input: a lexicon change only invalidates sentences it respells.
                spoken = synthesis_text(text)
                key = hashlib.sha256(compact([spoken, voice, VOICES[voice], MODEL, REVISION, VOICE_REVISION, "ptts-0.7.1", SEED, "pause-v1", "pronounce-v2"]).encode()).hexdigest()
                path = sentences / f"{key}.wav"
                if path.exists() or path.is_symlink():
                    pcm, frames = read_wav(path)
                    hits += 1
                else:
                    if tts is None:
                        selected = check(runtime)
                        import numpy as np
                        import ptts
                        ptts.set_num_threads(4)
                        model, catalog = paths(runtime)
                        tts = ptts.TTS(str(model), lang="en", quant="q8", device="cpu", seed=SEED,
                                       conditions={"duration_delta": VOICES[voice]}, voice_catalog=str(catalog))
                        tts.add_voice(voice, str(catalog / selected[voice]["filename"]))
                        if tts.sample_rate != RATE:
                            raise ValueError("Unexpected Phonon sample rate")
                    waveform = tts.synth(spoken, voice=voice, seed=SEED)
                    if waveform.ndim != 1 or not len(waveform) or not np.isfinite(waveform).all():
                        raise ValueError(f"Phonon returned invalid audio for {text!r}")
                    waveform = tighten_pauses(waveform)
                    pcm, frames = write_wav(path, (np.clip(waveform, -1, 1) * 32767).astype("<i2").tobytes())
                    misses += 1
                cues.append({"text": text, "start": offset / RATE, "end": (offset + frames) / RATE})
                chunks.extend((pcm, bytes(GAP * 2)))
                offset += frames + GAP
            frame_samples = RATE // FPS
            padded = max(4 * RATE, math.ceil((offset + GAP) / frame_samples) * frame_samples)
            # Authored settle time is extra, never absorbed by the four-second minimum.
            padded += math.ceil(beat.get("hold", 0) * FPS) * frame_samples
            chunks.append(bytes((padded - offset) * 2))
            path = audio / f"{beat['id']}.wav"
            pcm, frames = write_wav(path, b"".join(chunks))
            all_pcm.append(pcm)
            rows.append({"id": beat["id"], "duration": frames / RATE, "sentences": cues})
        _, frames = write_wav(audio / "narration.wav", b"".join(all_pcm))
        atomic(project / ".cache" / "narration-measurements.json", (compact({
            "beats": rows, "total_seconds": frames / RATE, "sample_rate": RATE,
            "cache_hits": hits, "cache_misses": misses, "elapsed_seconds": time.perf_counter() - started,
        }) + "\n").encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, required=True)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--setup", action="store_true")
    action.add_argument("--check", action="store_true")
    action.add_argument("--project", type=Path)
    parser.add_argument("--pronunciation-map", type=Path, help="validated effective shared + project pronunciation snapshot")
    args = parser.parse_args()
    runtime = args.runtime.expanduser().resolve()
    if args.setup:
        setup(runtime)
    elif args.check:
        check(runtime)
        print(f"Phonon 31M English ptts==0.7.1, pinned model and {len(VOICES)} stock voices ready")
    else:
        narrate(args.project.resolve(strict=True), runtime, args.pronunciation_map)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
