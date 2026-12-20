import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { homedir } from "node:os";

export class VideoError extends Error {
  constructor(public code: string, message: string, public exit = 2, public details: Record<string, string | number> = {}) { super(message); }
}
export const voices = { trevor: 0.176715, micah: 0.176715, easton: 0.176715, spencer: 0.119451, harper: 0.176715 } as const;
export type Voice = keyof typeof voices;
export const model = "gradium/phonon-31m-en";
export const modelRevision = "8f7a37c94a4c58b04c8287300c53f11d2e208eae";
export const voiceRevision = "0ee17205f254b5abc43b266c8a0f215565c352f7";
export const profiles = ["pr", "drive", "master"] as const;
export const idPattern = /^[a-z][a-z0-9_-]{0,63}$/;
export type Cue = { sentence?: number; phrase?: string; edge?: "start" | "end" };
export type Beat = { id: string; chapter: string; narration: string[]; storyboard: string; hold?: number; shots?: { layout: string; at?: Cue }[] };
export type Manifest = { id: string; title: string; audience: string; voice: Voice; privacy?: { mode: "synthetic"; blur?: never } | { mode: "internal-real-data"; optIn: string; blur?: boolean }; pronounce?: Record<string, string>; chapters: { id: string; title: string; nav?: string }[]; beats: Beat[] };
export type Sentence = { text: string; start: number; end: number };
export type MeasuredBeat = { id: string; duration: number; sentences: Sentence[] };
export type ChapterBoundary = { id: string; title: string; nav?: string; start: number; end: number };
export type Timeline = { fps: 30; width: 1920; height: 1080; total_seconds: number; audio: string; chapters: ChapterBoundary[]; beats: (MeasuredBeat & { chapter: string; start: number; audio: string })[] };
export const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const projectDirectory = (slug: string, dir?: string, videoHome?: string, home = homedir()) => resolve(dir ?? join(videoHome ?? join(home, "Videos", "explainers"), slug));
export const phononDirectory = (dataHome?: string, home = homedir()) => join(dataHome ?? join(home, ".local", "share"), "create-video", "phonon");
export function whisperRuntime(dataHome = process.env.XDG_DATA_HOME, override = process.env.HYPERFRAMES_WHISPER_PATH, home = homedir(), cacheDir = process.env.HYPERFRAMES_CACHE_DIR) {
  const parent = join(dataHome || join(home, ".local", "share"), "create-video"), directory = join(parent, "whisper");
  const binary = join(directory, "build/bin/whisper-cli"), quote = JSON.stringify;
  const setup = `if test ! -x ${quote(binary)}; then (test -d ${quote(join(directory, ".git"))} || (mkdir -p ${quote(parent)} && git clone --depth 1 --branch v1.9.5 https://github.com/ggml-org/whisper.cpp.git ${quote(directory)})) && nice -n 10 cmake -S ${quote(directory)} -B ${quote(join(directory, "build"))} -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF && nice -n 10 cmake --build ${quote(join(directory, "build"))} --target whisper-cli -j 4; fi`;
  // small.en, pinned to the revision and sha256 HyperFrames verifies, where its `transcribe` reads it: HyperFrames'
  // hyperframesCacheDir() is HYPERFRAMES_CACHE_DIR when set, else ~/.cache/hyperframes. pronounce test needs it before any audit has fetched it.
  const model = join(cacheDir ? resolve(cacheDir) : join(home, ".cache", "hyperframes"), "whisper/models/ggml-small.en.bin"), part = `${model}.part`;
  const modelSetup = `mkdir -p ${quote(dirname(model))} && curl -fL --retry 2 -o ${quote(part)} https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.en.bin && echo ${quote(`c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d  ${part}`)} | shasum -a 256 -c - && mv ${quote(part)} ${quote(model)}`;
  return { binary: override ? resolve(override) : binary, setup, model, modelSetup };
}
export function validateVoice(value: unknown): Voice {
  if (typeof value !== "string" || !Object.hasOwn(voices, value)) throw new VideoError("INVALID_VOICE", `voice must be ${Object.keys(voices).join("|")}`);
  return value as Voice;
}
/** Mirrors narration-worker.py prepare_pronunciation: exact, case-sensitive, longest-first whole words. */
export function spokenText(text: string, pronounce: Record<string, string> = {}) {
  const keys = Object.keys(pronounce).sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  if (!keys.length) return text;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${keys.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}_])`, "gu");
  return text.replace(pattern, m => pronounce[m]!);
}
// Keyed on the exact TTS input, so a lexicon change only invalidates sentences it actually respells.
export const cacheKey = (text: string, voice: Voice, pronounce: Record<string, string> = {}) => hash(JSON.stringify([spokenText(text, pronounce), voice, voices[voice], model, modelRevision, voiceRevision, "ptts-0.7.1", 4242424242424242, "pause-v1", "pronounce-v2"]));
export function contained(root: string, path: string): string {
  const full = resolve(root, path), rel = relative(resolve(root), full);
  if (isAbsolute(path) || rel === ".." || rel.startsWith("../") || rel === "") throw new VideoError("INVALID_PATH", `path must be inside project: ${path}`);
  return full;
}
const text = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim()) && !/[\0\r\n]/.test(value);
/** Narration entries are the authored sentence units used by synthesis and timing. */
export function longSentences(m: Manifest) {
  return m.beats.flatMap(b => b.narration.flatMap((text, i) => {
    const words = text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
    return words > 25 ? [{ beat: b.id, sentence: i + 1, words }] : [];
  }));
}

export function validateManifest(value: unknown): Manifest {
  const m = value as Manifest;
  if (!m || typeof m !== "object" || typeof m.id !== "string" || !idPattern.test(m.id) || !text(m.title) || !text(m.audience) || !Array.isArray(m.chapters) || !Array.isArray(m.beats)) throw new VideoError("INVALID_MANIFEST", "video.json requires id, title, audience, voice, chapters and beats");
  validateVoice(m.voice);
  if (m.privacy !== undefined) {
    if (!m.privacy || typeof m.privacy !== "object" || Array.isArray(m.privacy) || !["synthetic", "internal-real-data"].includes(m.privacy.mode)) throw new VideoError("INVALID_PRIVACY", "privacy requires mode synthetic or internal-real-data");
    if (m.privacy.mode === "internal-real-data") {
      if (!text(m.privacy.optIn) || (m.privacy.blur !== undefined && typeof m.privacy.blur !== "boolean")) throw new VideoError("INVALID_PRIVACY", "privacy requires mode internal-real-data, the reviewer's nonempty dated optIn text and an optional boolean blur");
      m.privacy.blur ??= true;
    }
  }
  if (m.pronounce !== undefined && (!m.pronounce || typeof m.pronounce !== "object" || Array.isArray(m.pronounce) || Object.entries(m.pronounce).some(([key, value]) => key !== key.trim() || !/^(?:[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+)*|[0-9]+[A-Z][A-Z0-9]*s?|(?:[A-Z]\.){2,}[A-Z]?s?)$/.test(key) || typeof value !== "string" || !value.trim() || value !== value.trim() || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(value)))) throw new VideoError("INVALID_PRONOUNCE", "pronounce must map words, phrases or initialisms to nonempty trimmed single-line respellings without control characters");
  const chapters = new Map<string, number>();
  for (const [i, c] of m.chapters.entries()) {
    if (!c || typeof c.id !== "string" || !idPattern.test(c.id) || c.id === "main" || !text(c.title) || chapters.has(c.id)) throw new VideoError("INVALID_CHAPTERS", "chapters require unique lowercase ids other than reserved main and nonempty single-line titles");
    chapters.set(c.id, i);
  }
  const ids = new Set<string>();
  let previous = -1;
  for (const b of m.beats) {
    const chapter = chapters.get(b?.chapter);
    if (!b || typeof b.id !== "string" || !idPattern.test(b.id) || ids.has(b.id) || chapter === undefined || chapter < previous || !Array.isArray(b.narration) || b.narration.some(t => !text(t)) || !text(b.storyboard)) throw new VideoError("INVALID_BEATS", "beats require unique lowercase ids, narration strings, storyboard intent and a chapter in chapter order");
    if (b.hold !== undefined && (typeof b.hold !== "number" || !Number.isFinite(b.hold) || b.hold <= 0 || b.hold > 8)) throw new VideoError("INVALID_BEATS", `beats.${b.id}.hold must be finite seconds with 0 < hold <= 8`);
    ids.add(b.id); previous = chapter;
  }
  if (m.beats.length && m.chapters.some(c => !m.beats.some(b => b.chapter === c.id))) throw new VideoError("INVALID_CHAPTERS", "every chapter needs at least one beat");
  const tooLong = longSentences(m).find(s => s.words > 35);
  if (tooLong) throw new VideoError("INVALID_NARRATION", `beats.${tooLong.beat}.narration[${tooLong.sentence - 1}]: sentence has ${tooLong.words} words (maximum 35); split it into shorter sentences. See skills/create-video/references/howto-best-practices.md (R7)`);
  return m;
}
export function buildTimeline(m: Manifest, measured: MeasuredBeat[]): Timeline {
  if (!m.beats.length || measured.length !== m.beats.length) throw new VideoError("INVALID_TIMELINE", "one measured positive WAV duration per beat required", 1);
  let offset = 0;
  const beats = m.beats.map((b, i) => {
    const row = measured[i];
    if (!row || row.id !== b.id || !Number.isFinite(row.duration) || row.duration <= 0 || !Array.isArray(row.sentences) || row.sentences.length !== b.narration.length) throw new VideoError("INVALID_TIMELINE", `invalid measured WAV duration or sentences: ${b.id}`, 1);
    let end = 0;
    for (const [j, s] of row.sentences.entries()) {
      if (!s || s.text !== b.narration[j] || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < end || s.end <= s.start || s.end > row.duration) throw new VideoError("INVALID_TIMELINE", `sentence outside measured WAV: ${b.id}`, 1);
      end = s.end;
    }
    const start = offset; offset += row.duration;
    return { id: b.id, chapter: b.chapter, start, duration: row.duration, audio: `audio/${b.id}.wav`, sentences: row.sentences.map(s => ({ text: s.text, start: start + s.start, end: start + s.end })) };
  });
  return { fps: 30, width: 1920, height: 1080, total_seconds: offset, audio: "audio/narration.wav", chapters: m.chapters.map(c => {
    const members = beats.filter(b => b.chapter === c.id);
    if (!members.length) throw new VideoError("INVALID_TIMELINE", `chapter has no measured beats: ${c.id}`, 1);
    const last = members.at(-1)!;
    return { ...c, start: members[0]!.start, end: last.start + last.duration };
  }), beats };
}
export function cueTime(c: Cue | undefined, b: Timeline["beats"][number]) {
  if (c?.sentence === undefined) return c?.edge === "end" ? b.start + b.duration : b.start;
  const s = b.sentences[c.sentence]!;
  return c.phrase === undefined ? s[c.edge ?? "start"] : s.start + (s.end - s.start) * s.text.indexOf(c.phrase) / s.text.length;
}

export type ScreenSegment = { from: number; to: number; speed: number; holdBefore: number; holdAfter: number };
/** Capture owns source times; resolved narration cues own output times, both in seconds. */
export function screenRetime(clipDuration: number, marks: { name: string; t: number }[], anchors: { mark: string; at: number }[], window: number, context = "screen shot") {
  const reject = (mark: string, needed: number, available: number, reason: string): never => {
    throw new VideoError("SCREEN_RETIME", `${context}, mark ${mark}: ${reason}; needed ${needed.toFixed(3)} seconds, available ${available.toFixed(3)} seconds. Move the cue later / split the sentence / shorten the action.`);
  };
  if (!Number.isFinite(clipDuration) || clipDuration <= 0 || !Number.isFinite(window) || window <= 0) reject("shot", clipDuration, window, "durations must be positive");
  const segments: ScreenSegment[] = [];
  let source = 0, output = 0;
  for (const anchor of anchors) {
    const mark = marks.find(m => m.name === anchor.mark), gap = anchor.at - output;
    if (!mark) return reject(anchor.mark, 0, gap, "unknown captured mark");
    if (!Number.isFinite(mark.t) || mark.t < source || mark.t > clipDuration || !Number.isFinite(anchor.at) || gap <= 0 || anchor.at >= window) reject(anchor.mark, mark.t - source, gap, "marks and sync cues must increase inside the shot");
    const length = mark.t - source, speed = Math.max(1, length / gap);
    if (speed > 1.5 + 1e-9) reject(anchor.mark, length, gap, "action would require more than 1.5x speed");
    segments.push({ from: source, to: mark.t, speed, holdBefore: Math.max(0, gap - length), holdAfter: 0 });
    source = mark.t; output = anchor.at;
  }
  const remaining = clipDuration - source, gap = window - output;
  if (anchors.length && remaining > gap && gap < .5) reject(anchors.at(-1)!.mark, .5, gap, "truncation leaves less than 0.5 seconds of post-action result");
  segments.push({ from: source, to: Math.min(clipDuration, source + gap), speed: 1, holdBefore: 0, holdAfter: Math.max(0, gap - remaining) });
  return segments;
}
export function storyboardTime(beat: { start: number; duration: number }, at = "settle") {
  if (!Number.isFinite(beat.start) || beat.start < 0 || !Number.isFinite(beat.duration) || beat.duration <= 0 || !["start", "settle"].includes(at)) throw new VideoError("INVALID_TIMES", "storyboard requires measured positive duration and --at settle|start");
  return beat.start + (at === "start" ? 0 : Math.max(0, Math.min(beat.duration - 0.3, 2.5)));
}
export function storyboardSamples(beat: Beat, measured: Timeline["beats"][number], at = "settle"): { shot: number | "end"; seconds: number; layout?: string }[] {
  const legacyTime = storyboardTime(measured, at);
  if (beat.shots === undefined) return [{ shot: 0, seconds: Number(legacyTime.toFixed(3)) }];
  if (!Array.isArray(beat.shots) || !beat.shots.length) throw new VideoError("INVALID_SHOTS", `beats.${beat.id}.shots: expected one or more shots`);
  const end = measured.start + measured.duration, starts = beat.shots.map(shot => cueTime(shot.at, measured));
  const samples: { shot: number | "end"; seconds: number; layout?: string }[] = [], seen = new Set<number>();
  const add = (shot: number | "end", seconds: number, layout?: string) => {
    const rounded = Number(seconds.toFixed(3));
    if (!seen.has(rounded)) { seen.add(rounded); samples.push({ shot, seconds: rounded, ...(layout === undefined ? {} : { layout }) }); }
  };
  for (const [i, shot] of beat.shots.entries()) {
    const start = starts[i]!, next = starts[i + 1] ?? end;
    if (!Number.isFinite(start) || start < measured.start || next <= start || next > end) throw new VideoError("INVALID_SHOTS", `beats.${beat.id}.shots[${i}].at: shots must have increasing cues within the beat`);
    // A shot shorter than 0.1 s settles on its last renderable frame, not its first.
    add(i, at === "start" ? start : next - start > 0.1 ? start + Math.min(1, next - start - 0.1) : Math.max(start, next - 1 / 30), shot.layout);
  }
  // The end state must show the final shot: a final shot shorter than 0.3 s gets its last renderable frame, never the previous shot.
  const lastStart = starts.at(-1)!, settled = end - 0.3 >= lastStart;
  const endState = settled ? end - 0.3 : Math.max(lastStart, end - 1 / 30), minGap = settled ? 0.2 : 1 / 30;
  if (Math.round((endState - samples.at(-1)!.seconds) * 1000) > Math.round(minGap * 1000)) add("end", endState);
  return samples.sort((a, b) => a.seconds - b.seconds);
}
export function chapterMetadata(chapters: ChapterBoundary[]) {
  const escape = (s: string) => s.replace(/[\\=;#]/g, "\\$&");
  return ";FFMETADATA1\n" + chapters.map(c => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(c.start * 1000)}\nEND=${Math.round(c.end * 1000)}\ntitle=${escape(c.title)}\n`).join("");
}
export function stamp(seconds: number, separator = ",") {
  const ms = Math.round(seconds * 1000), h = Math.floor(ms / 3_600_000), min = Math.floor(ms / 60_000) % 60, sec = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}${separator}${String(ms % 1000).padStart(3, "0")}`;
}
/** One ASR word aligned to authored text: `from`/`to` index the sentence string, `start`/`end` are global seconds. */
export type WordTime = { from: number; to: number; start: number; end: number };
export const captionLimits = { lineChars: 40, minSeconds: 1.2, driftSeconds: 0.5, minCoverage: 0.5 } as const;
// Phrase breaks, ported from ffmpeg-skill `--wrap phrase`: penalties over breaks that already fit,
// so a line or cue never ends on an article, preposition or conjunction when another split exists.
const weakEnds = new Set("a an the and or but nor so of to in on at by for with from into onto over as than that if is are was were be its their our your my his her this these those which who".split(" "));
const breakCost = (word: string) => /[,;:.!?)"”’]$|^\p{Pd}+$/u.test(word) ? 0 : weakEnds.has(word.toLowerCase().replace(/[^\p{L}]/gu, "")) ? 60 : 10;
/** One or two lines of at most 40 characters; a single word longer than a line keeps a line of its own. */
function cueLines(words: readonly string[]): { lines: string[]; cost: number } | undefined {
  const one = words.join(" ");
  if (one.length <= captionLimits.lineChars || words.length === 1) return { lines: [one], cost: 0 };
  let best: { lines: string[]; cost: number } | undefined;
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(" "), b = words.slice(k).join(" ");
    if ((a.length > captionLimits.lineChars && k > 1) || (b.length > captionLimits.lineChars && k < words.length - 1)) continue;
    const cost = breakCost(words[k - 1]!) + Math.abs(a.length - b.length) / 10;
    if (!best || cost < best.cost) best = { lines: [a, b], cost };
  }
  return best;
}
/** Word onsets: aligned ASR starts where they are in order and near the measured sentence, character-interpolated between them. */
export function wordOnsets(sentence: Sentence, spans: readonly { from: number }[], times: readonly WordTime[] = []) {
  const length = sentence.text.length;
  const anchors: (number | undefined)[] = spans.map(() => undefined);
  let last = sentence.start;
  for (const [k, word] of spans.entries()) {
    if (k === 0) continue;
    const to = spans[k + 1]?.from ?? length, inside = times.filter(t => t.from >= word.from && t.from < to).map(t => t.start);
    const at = inside.length ? Math.min(...inside) : NaN;
    // ASR drifts across sentence boundaries and reorders under substitutions; such a time is no evidence.
    if (!Number.isFinite(at) || at < sentence.start - captionLimits.driftSeconds || at > sentence.end + captionLimits.driftSeconds) continue;
    const clamped = Math.min(Math.max(at, sentence.start), sentence.end);
    if (clamped < last) continue;
    anchors[k] = last = clamped;
  }
  const aligned = anchors.filter(a => a !== undefined).length, timed = spans.length > 1 && aligned / (spans.length - 1) >= captionLimits.minCoverage;
  const onsets: number[] = [];
  for (const [k, word] of spans.entries()) {
    if (k === 0) { onsets.push(sentence.start); continue; }
    if (timed && anchors[k] !== undefined) { onsets.push(anchors[k]!); continue; }
    if (!timed) { onsets.push(sentence.start + (sentence.end - sentence.start) * word.from / length); continue; }
    let next = k + 1;
    while (next < spans.length && anchors[next] === undefined) next++;
    const fromChar = spans[k - 1]!.from, fromTime = onsets[k - 1]!;
    const [toChar, toTime] = next < spans.length ? [spans[next]!.from, anchors[next]!] : [length, sentence.end];
    onsets.push(fromTime + (toTime - fromTime) * (word.from - fromChar) / (toChar - fromChar));
  }
  return { onsets, timed };
}
/**
 * Caption cues of at most two 40-character lines. Producer: measured sentence intervals plus the
 * audit's aligned word times; a sentence without enough aligned words falls back to character
 * interpolation, and the caller reports how many sentences were word-timed. `total` (the video's
 * measured length) lets the last sentence's cue reach the minimum after the narration ends.
 */
export function captions(sentences: Sentence[], wordTimes: readonly (readonly WordTime[] | undefined)[] = [], total?: number) {
  const entries: Sentence[] = [], short = (cue: Sentence) => cue.end - cue.start < captionLimits.minSeconds;
  let wordTimed = 0;
  for (const [index, sentence] of sentences.entries()) {
    if (!text(sentence.text) || !Number.isFinite(sentence.start) || !Number.isFinite(sentence.end) || sentence.start < 0 || sentence.end <= sentence.start) throw new VideoError("INVALID_CUES", "captions require measured positive sentence intervals", 1);
    const spans = [...sentence.text.matchAll(/\S+/g)].map(m => ({ from: m.index!, word: m[0] })), words = spans.map(s => s.word);
    const { onsets, timed } = wordOnsets(sentence, spans, wordTimes[index]);
    if (timed) wordTimed++;
    const at = (k: number) => k < words.length ? onsets[k]! : sentence.end;
    // Fewest cues first (1000 each), then phrase breaks, then no cue under the minimum or a lone short tail.
    const best: { cost: number; from: number; lines: string[] }[] = [{ cost: 0, from: 0, lines: [] }];
    for (let j = 1; j <= words.length; j++) {
      for (let i = j - 1; i >= 0; i--) {
        const cue = cueLines(words.slice(i, j));
        if (!cue) break;
        const whole = i === 0 && j === words.length, chars = words.slice(i, j).join(" ").length;
        const cost = best[i]!.cost + 1000 + cue.cost + (j < words.length ? 2 * breakCost(words[j - 1]!) : 0)
          + (!whole && at(j) - at(i) < captionLimits.minSeconds ? 300 : 0) + (!whole && chars < 20 ? 40 : 0);
        if (!best[j] || cost < best[j]!.cost) best[j] = { cost, from: i, lines: cue.lines };
      }
    }
    const cues: Sentence[] = [];
    for (let j = words.length; j > 0; j = best[j]!.from) cues.unshift({ start: at(best[j]!.from), end: at(j), text: best[j]!.lines.join("\n") });
    // ffmpeg-skill --min-duration: lengthen a short cue, never into the next cue's minimum or past the next sentence's start.
    const limit = Math.max(sentence.end, sentences[index + 1]?.start ?? total ?? sentence.end);
    for (const [k, cue] of cues.entries()) {
      if (cue.end - cue.start >= captionLimits.minSeconds) continue;
      const next = cues[k + 1], end = Math.min(cue.start + captionLimits.minSeconds, next ? next.end - captionLimits.minSeconds : limit);
      if (end > cue.end) { cue.end = end; if (next) next.start = end; }
    }
    // A cue still short (the next sentence follows at once) shares the previous cue while both fit two lines:
    // "Measure. Learn. Ship.", or "We measure progress. Ship.".
    const previous = entries.at(-1), first = cues[0]!;
    const merged = previous && cues.length === 1 && (short(previous) || short(first)) && first.start - previous.end < captionLimits.minSeconds ? cueLines(`${previous.text} ${first.text}`.split(/\s+/)) : undefined;
    if (merged) { previous!.text = merged.lines.join("\n"); previous!.end = first.end; continue; }
    entries.push(...cues);
  }
  // Last resort once merges are settled: a still-short cue appears early, in the gap or the previous
  // cue's tail, never cutting that cue under the minimum.
  for (const [k, cue] of entries.entries()) {
    if (!short(cue)) continue;
    const previous = entries[k - 1], start = Math.max(cue.end - captionLimits.minSeconds, previous ? previous.start + captionLimits.minSeconds : 0);
    if (start < cue.start) { cue.start = start; if (previous && previous.end > start) previous.end = start; }
  }
  return {
    srt: entries.map((e, i) => `${i + 1}\n${stamp(e.start)} --> ${stamp(e.end)}\n${e.text}`).join("\n\n") + "\n",
    vtt: "WEBVTT\n\n" + entries.map(e => `${stamp(e.start, ".")} --> ${stamp(e.end, ".")}\n${e.text}`).join("\n\n") + "\n",
    wordTimed,
    sentences: sentences.length,
  };
}
// Narration that is already peak-limited converges below -16 LUFS: the true-peak limiter eats each
// correction (2026-12-02, a production video: -16.78, -16.62, -16.48, -16.46 over five passes). Accept
// the final pass within 0.5 LU of target; the true-peak ceiling stays strict.
export const loudnessTarget = { integrated: -16, toleranceLu: 0.5, truePeak: -1.5 } as const;
export function loudnessMet(integrated: number, truePeak: number) {
  return Number.isFinite(integrated) && Number.isFinite(truePeak)
    && Math.abs(integrated - loudnessTarget.integrated) <= loudnessTarget.toleranceLu && truePeak <= loudnessTarget.truePeak;
}
export function exportProfile(name?: string) {
  const profile = name ?? "master";
  if (!(profiles as readonly string[]).includes(profile)) throw new VideoError("INVALID_PROFILE", `profile must be ${profiles.join("|")}`);
  return { name: profile, width: profile === "pr" ? 1280 : 1920, height: profile === "pr" ? 720 : 1080, maxBytes: profile === "pr" ? 100_000_000 : Infinity };
}
export function exportEncoding(bytes: number | undefined, maxBytes: number, seconds: number) {
  if (bytes === undefined) return { mode: "quality" as const, crf: 19 };
  if (bytes <= maxBytes) return { mode: "done" as const };
  const bitrate = Math.floor((maxBytes * 0.95 * 8 / seconds - 128_000) / 1000);
  if (!Number.isFinite(bitrate) || bitrate < 100) throw new VideoError("EXPORT_TOO_LONG", "PR duration cannot fit 100 MB at the minimum video bitrate", 1);
  return { mode: "budget" as const, bitrate };
}

// `open` on a path QuickTime already shows only focuses the old window; re-export
// (rsync/rename) replaces the inode, so close the stale document before reopening.
// `suffix` matches the path's tail so `~` works remotely.
export function quickTimeCloseScript(suffix: string): string[] {
  if (!/^[\w./-]+$/.test(suffix)) throw new VideoError("INVALID_PATH", `unsafe QuickTime path: ${suffix}`, 1);
  return ["osascript",
    "-e", 'if application "QuickTime Player" is running then',
    "-e", 'tell application "QuickTime Player"',
    "-e", "repeat with d in (every document)",
    "-e", `try\nif (POSIX path of (file of d as alias)) ends with "${suffix}" then close d\nend try`,
    "-e", "end repeat",
    "-e", "end tell",
    "-e", "end if"];
}

export function chooseWatchHost(localIdle: number | null, readings: readonly { host: string; idle: number | null }[]): { host: string | null; reason: string } {
  if (localIdle !== null && localIdle >= 0 && localIdle < 300) return { host: null, reason: "local active" };
  if (!readings.length) return { host: null, reason: "no watch hosts configured" };
  let active: (typeof readings)[number] | undefined;
  for (const reading of readings) {
    if (reading.idle !== null && reading.idle >= 0 && reading.idle < 300 && (!active || reading.idle < active.idle!)) active = reading;
  }
  return active ? { host: active.host, reason: "remote active" } : { host: null, reason: "no active watch host" };
}

/** The same numbered-screen predicate owns how-to gates and cheat sheet steps. */
export const isHowToShot = (shot: { layout: string; step?: unknown }) => shot.layout === "screen" && shot.step !== undefined;

/** Producer: authored video.json shots, not generated sections or narration guesses. */
export function cheatSheetContent(m: Manifest, videoFilename: string) {
  const steps = new Map<number, string>(), mistakes: { mistake: string; fix: string }[] = [], checklist: string[] = [];
  const required = (value: unknown, field: string): string => {
    if (!text(value)) throw new VideoError("INVALID_CHEATSHEET", `${field} requires nonempty single-line text in video.json`);
    return value;
  };
  let chapter: string | undefined, heading: unknown;
  for (const beat of m.beats) {
    // renderChapter owns a separate heading for each chapter and retains omitted titles.
    if (beat.chapter !== chapter) { chapter = beat.chapter; heading = undefined; }
    for (const [index, value] of (beat.shots ?? []).entries()) {
      const shot = value as typeof value & { title?: unknown; step?: { n?: unknown }; items?: { mistake?: unknown; fix?: unknown; text?: unknown }[] };
      const context = `beats.${beat.id}.shots[${index}]`;
      if (shot.title !== undefined) heading = shot.title;
      if (isHowToShot(shot)) {
        const n = shot.step?.n;
        if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) throw new VideoError("INVALID_CHEATSHEET", `${context}.step.n requires a positive integer`);
        // The first occurrence owns the visible heading; later shots may show its result.
        if (!steps.has(n)) steps.set(n, required(heading, `${context}.title for the step (or a preceding chapter heading)`));
      }
      if (shot.layout === "mistakes" || shot.layout === "checklist") {
        if (!Array.isArray(shot.items) || !shot.items.length) throw new VideoError("INVALID_CHEATSHEET", `${context}.items requires rows`);
        for (const [i, row] of shot.items.entries()) {
          if (shot.layout === "mistakes") mistakes.push({ mistake: required(row?.mistake, `${context}.items[${i}].mistake`), fix: required(row?.fix, `${context}.items[${i}].fix`) });
          else checklist.push(required(row?.text, `${context}.items[${i}].text`));
        }
      }
    }
  }
  if (!steps.size && !mistakes.length && !checklist.length) return null;
  const title = required(m.title, "title"), video = required(videoFilename, "video filename");
  const ordered = [...steps].sort(([a], [b]) => a - b).map(([n, title]) => ({ n, title }));
  const md = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/[\\`*_[\]]/g, "\\$&");
  const footer = `Video: ${video}`;
  const markdown = [
    `# ${md(title)}`,
    ...(ordered.length ? [`## Steps\n\n${ordered.map(step => `- Step ${step.n}: ${md(step.title)}`).join("\n")}`] : []),
    ...(mistakes.length ? [`## Common mistakes\n\n${mistakes.map(row => `- Mistake: ${md(row.mistake)}\n  Instead: ${md(row.fix)}`).join("\n")}`] : []),
    ...(checklist.length ? [`## Checklist\n\n${checklist.map(row => `- [ ] ${md(row)}`).join("\n")}`] : []),
    md(footer),
  ].join("\n\n") + "\n";
  return { title, steps: ordered, mistakes, checklist, footer, markdown };
}

/** Producer: source file digests and verified chapter artifacts, never mtimes. */
export function planChapterRenders(chapters: ChapterBoundary[], files: [string, string][], cached: Record<string, { source_key: string; artifact_valid: boolean }>) {
  const sections = new Set(chapters.map(c => `sections/${c.id}.html`));
  return chapters.map(chapter => {
    const start = Math.round(chapter.start * 30), end = Math.round(chapter.end * 30);
    if (Math.abs(start - chapter.start * 30) > 0.00001 || Math.abs(end - chapter.end * 30) > 0.00001 || end <= start) throw new VideoError("INVALID_TIMELINE", "chapter boundaries must be exact 30fps frames");
    const inputs = files.filter(([path]) => !sections.has(path) || path === `sections/${chapter.id}.html`).sort(([a], [b]) => a.localeCompare(b));
    const source_key = hash(JSON.stringify(["chapter-range-v1-crf19-keyframe2", chapter, inputs]));
    return { ...chapter, frames: end - start, source_key, cached: cached[chapter.id]?.artifact_valid === true && cached[chapter.id]?.source_key === source_key };
  });
}

/** The last Bun `error: ...` line of a script's output, without the prefix. */
export function scriptError(output: string) {
  return output.split(/[\r\n]+/).map(line => /^error: (.+)$/.exec(line.trim())?.[1]).filter(Boolean).at(-1);
}
/** HyperFrames completes in best-effort mode even with --strict; its own log names media it failed to load. */
export function renderWarnings(log: string) {
  return [...new Set(log.split(/\r?\n/).map(line => line.replace(/\u001b\[[0-9;]*m/g, "").trim()).filter(line => /HTTP4\d\d|media_load_failed|correctness warnings/.test(line)))].slice(0, 5);
}
/** Count of 48x27 area-mean tiles where the export differs from HyperFrames' snapshot by more than 12 gray levels. */
export function divergentTiles(diff: Uint8Array, threshold = 12) {
  let count = 0;
  for (const value of diff) if (value > threshold) count++;
  return count;
}
/** The 30 fps frame nearest a sample time, and an -ss input seek that decodes exactly that frame first. */
export function exportFrame(seconds: number) {
  const frame = Math.round(seconds * 30);
  return { frame, seek: Math.max(0, (frame - 0.5) / 30) };
}
export function processFailure(command: string, code: number | null, signal: string | null, output: string) {
  const tail = output.replace(/\u001b\[[0-9;]*m/g, "").split(/[\r\n]+/).map(line => line.trimEnd()).filter(line => line.trim()).slice(-20).join("\n").slice(-4000);
  return {
    message: signal ? `${command} terminated by ${signal}` : code === null ? `${command} terminated without an exit code or signal` : `${command} exited ${code}`,
    details: { exit_code: code ?? "unavailable", signal: signal ?? "unrecorded", log_tail: tail || "(no subprocess output)" },
  };
}
const commands: Record<string, { min: number; max: number; flags: string[] }> = {
  home: { min: 0, max: 0, flags: [] }, new: { min: 1, max: 1, flags: ["dir", "voice", "title", "example"] },
  check: { min: 0, max: 0, flags: [] }, narrate: { min: 0, max: 0, flags: [] },
  lint: { min: 0, max: 0, flags: [] },
  audit: { min: 0, max: 0, flags: [] },
  pronounce: { min: 1, max: 2, flags: ["candidates", "save", "kind", "hear"] },
  compose: { min: 0, max: 0, flags: [] },
  script: { min: 0, max: 0, flags: [] },
  capture: { min: 0, max: 0, flags: ["only"] },
  storyboard: { min: 0, max: 0, flags: ["at"] }, export: { min: 0, max: 0, flags: ["profile"] },
  watch: { min: 0, max: 0, flags: ["profile", "player"] },
  review: { min: 1, max: 2, flags: ["item"] },
  cleanup: { min: 0, max: 0, flags: ["dry-run"] },
  kit: { min: 0, max: 1, flags: [] },
  feedback: { min: 0, max: 1, flags: ["kind", "list", "all", "since", "resolve", "note"] },
};
export function parseArgs(args: string[]) {
  const flags: Record<string, string> = {}, words: string[] = [], items: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith("--")) {
      const [key, ...rest] = arg.slice(2).split("=");
      if (key === "item") {
        const value = rest.length ? rest.join("=") : args[++i];
        if (!value || value.startsWith("-")) throw new VideoError("INVALID_FLAG", `${arg} requires a value`);
        items.push("--item", value); continue;
      }
      if (!key || Object.hasOwn(flags, key)) throw new VideoError("INVALID_FLAG", `duplicate or empty flag: ${arg}`);
      if (key === "help" || key === "dry-run" || key === "example" || key === "list" || key === "all" || key === "save") {
        if (rest.length) throw new VideoError("INVALID_FLAG", `${arg} takes no value`);
        flags[key] = "true";
      } else {
        const value = rest.length ? rest.join("=") : args[++i];
        if (!value || value.startsWith("-")) throw new VideoError("INVALID_FLAG", `${arg} requires a value`);
        flags[key] = value;
      }
    } else if (arg.startsWith("-")) throw new VideoError("UNKNOWN_FLAG", `unknown flag: ${arg}`);
    else words.push(arg);
  }
  const command = words.shift() ?? "home", spec = commands[command];
  if (!spec) throw new VideoError("UNKNOWN_COMMAND", `unknown command: ${command}`);
  if (items.length && command !== "review") throw new VideoError("UNKNOWN_FLAG", "--item is only valid for review");
  const unknown = Object.keys(flags).filter(k => !["project", "help", ...spec.flags].includes(k));
  if (unknown.length) throw new VideoError("UNKNOWN_FLAG", `unknown flags: ${unknown.map(k => `--${k}`).join(", ")}`);
  if (!flags.help) {
    if (words.length < spec.min || words.length > spec.max) throw new VideoError("ARGUMENTS", `${command} expects ${spec.min === spec.max ? spec.min : `${spec.min}..${spec.max}`} arguments`);
    if (command === "new" && !idPattern.test(words[0]!)) throw new VideoError("INVALID_ID", "slug must be lower-case letters, digits, hyphens or underscores");
    if (flags.voice) validateVoice(flags.voice);
    if (flags.title && !text(flags.title)) throw new VideoError("INVALID_TITLE", "--title must be nonempty and single-line");
    if (flags.at && !["settle", "start"].includes(flags.at)) throw new VideoError("INVALID_TIMES", "--at must be settle|start");
    if (command === "export" || command === "watch") exportProfile(flags.profile);
    if (flags.player && !["page", "quicktime"].includes(flags.player)) throw new VideoError("INVALID_PLAYER", "--player must be page|quicktime");
  }
  return { command, args: [...words, ...items], flags };
}
