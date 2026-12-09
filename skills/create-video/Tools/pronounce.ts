import { readFile, writeFile, mkdir, mkdtemp, rm, rename } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { VideoError, model, modelRevision, voiceRevision, voices, hash, phononDirectory, whisperRuntime, validateManifest, type Manifest, type Voice } from "./video-logic.ts";
import { detectAudioFindings, type AudioWord } from "./lint.ts";

// Reuse the narration worker's synthesis/cache path and audit's alignment/hesitation rules.
export const lexiconPath = join(import.meta.dir, "lexicon.json");
export type Verification = { date: string; source: string; asr: string; contexts: string[]; measurements?: ContextMeasurement[] };
export type PronunciationRule = { kind: "initialism" | "word"; hear: string[] };
export type LexiconVariant = { say: string; voices: Voice[]; verification: Verification };
export type LexiconEntry = LexiconVariant & { kind?: PronunciationRule["kind"]; hear?: string[]; variants?: LexiconVariant[] };
export type Lexicon = { version: number; model: string; model_revision: string; voice_revision: string; runtime: string; entries: Record<string, LexiconEntry> };
export const pronunciationKey = /^(?:[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z0-9]+)*|[0-9]+[A-Z][A-Z0-9]*s?|(?:[A-Z]\.){2,}[A-Z]?s?)$/;
const spelling = (s: unknown): s is string => typeof s === "string" && !!s.trim() && s === s.trim() && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(s);
const acronymToken = /^(?:[A-Z][A-Z0-9]+|[0-9]+[A-Z][A-Z0-9]*)s?$/;

export function acronymOccurrences(text: string): { token: string; written: string; start: number; end: number }[] {
  const matches = text.matchAll(/(?<![\p{L}\p{N}_])(?:(?:[A-Z]\.){2,}[A-Z]?s?|(?:[A-Z]-)+[A-Z]s?|(?:[A-Z] )+[A-Z]s?|[\p{L}\p{N}_]+)(?![\p{L}\p{N}_]|[.-][A-Z])/gu);
  return [...matches].flatMap(m => {
    const token = m[0].replace(/[. -]/g, "");
    return acronymToken.test(token)
      ? [{ token, written: m[0], start: m.index!, end: m.index! + m[0].length }] : [];
  });
}

const validVerification = (v: Verification | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v.date) && spelling(v.source) && spelling(v.asr) && Array.isArray(v.contexts) && !!v.contexts.length && v.contexts.every(spelling);

function voicePronunciations(lexicon: Lexicon, voice: Voice): Record<string, string> {
  if (!lexicon || lexicon.version !== 1 || lexicon.model !== model || lexicon.model_revision !== modelRevision || lexicon.voice_revision !== voiceRevision || lexicon.runtime !== "ptts==0.7.1" || !lexicon.entries || typeof lexicon.entries !== "object" || Array.isArray(lexicon.entries)) throw new VideoError("LEXICON_REVISION", "shared pronunciation lexicon does not match the pinned model/runtime; reverify its entries before narration");
  const merged: Record<string, string> = Object.create(null);
  for (const [token, entry] of Object.entries(lexicon.entries)) {
    if (!pronunciationKey.test(token) || !spelling(entry?.say) || !Array.isArray(entry.voices) || !entry.voices.length || entry.voices.some(v => !Object.hasOwn(voices, v)) || !validVerification(entry.verification)) throw new VideoError("INVALID_LEXICON", `invalid or unverified shared pronunciation entry: ${token}`);
    if (entry.kind !== undefined && !["initialism", "word"].includes(entry.kind) || entry.hear !== undefined && (!Array.isArray(entry.hear) || !entry.hear.length || entry.hear.some(h => !spelling(h)))) throw new VideoError("INVALID_LEXICON", `invalid pronunciation kind or accepted ASR forms: ${token}`);
    if (entry.voices.includes(voice)) merged[token] = entry.say;
    if (entry.variants !== undefined && !Array.isArray(entry.variants)) throw new VideoError("INVALID_LEXICON", `invalid voice variants: ${token}`);
    const claimed = new Set(entry.voices);
    for (const variant of entry.variants ?? []) {
      const v = variant?.verification, contexts = standardContexts(token);
      if (!spelling(variant?.say) || !Array.isArray(variant.voices) || !variant.voices.length || !validVerification(v) || v.asr !== "whisper.cpp small.en, temperature=0, no fallback" || JSON.stringify(v.contexts) !== JSON.stringify(contexts) || !Array.isArray(v.measurements) || v.measurements.length !== contexts.length || v.measurements.some((m, i) => !m || m.context !== contexts[i] || !spelling(m.heard) || m.recognized !== true || !Number.isFinite(m.duration_seconds) || m.duration_seconds <= 0 || !Number.isFinite(m.max_gap_seconds) || m.max_gap_seconds < 0 || !Array.isArray(m.findings) || m.findings.length)) throw new VideoError("INVALID_LEXICON", `voice variant needs three clean Whisper small.en measurements: ${token}`);
      for (const verifiedVoice of variant.voices) {
        if (!Object.hasOwn(voices, verifiedVoice) || claimed.has(verifiedVoice)) throw new VideoError("INVALID_LEXICON", `invalid or duplicate verified voice for ${token}: ${verifiedVoice}`);
        claimed.add(verifiedVoice);
      }
      if (variant.voices.includes(voice)) merged[token] = variant.say;
    }
  }
  return merged;
}

export const commonInitialisms = ["HOA", "HOAs", "AI", "ID", "API", "SQL", "LLM"] as const;
export async function commonInitialismReadiness(voice: Voice, lexicon?: Lexicon) {
  const map = voicePronunciations(lexicon ?? JSON.parse(await readFile(lexiconPath, "utf8")), voice);
  const verified = commonInitialisms.filter(token => Object.hasOwn(map, token)), missing = commonInitialisms.filter(token => !Object.hasOwn(map, token));
  return { voice, ready: !missing.length, verified, missing, next: missing.map(token => `create-video pronounce test ${token} --save`) };
}

export function mergePronunciations(lexicon: Lexicon, manifest: Manifest, enforce = true): Record<string, string> {
  const merged = voicePronunciations(lexicon, manifest.voice);
  Object.assign(merged, manifest.pronounce ?? {});
  const missing = new Set<string>();
  for (const beat of manifest.beats) for (const text of beat.narration) {
    for (const occurrence of acronymOccurrences(text)) {
      // A project phrase override covers the acronym only where that exact phrase occurs.
      const covering = Object.entries(manifest.pronounce ?? {}).find(([key]) => {
        let at = text.indexOf(key);
        while (at >= 0) {
          if (at <= occurrence.start && at + key.length >= occurrence.end && !/[\p{L}\p{N}_]/u.test(text[at - 1] ?? "") && !/[\p{L}\p{N}_]/u.test(text[at + key.length] ?? "")) return true;
          at = text.indexOf(key, at + 1);
        }
        return false;
      });
      if (covering) continue;
      if (!Object.hasOwn(merged, occurrence.token)) missing.add(occurrence.token);
      else merged[occurrence.written] = merged[occurrence.token]!;
    }
  }
  if (enforce && missing.size) {
    const tokens = [...missing].sort();
    throw new VideoError("UNVERIFIED_ACRONYMS", `unverified narration acronyms for ${manifest.voice}: ${tokens.join(", ")}`, 2, { next: `create-video pronounce test ${tokens[0]} --save`, all: tokens.map(t => `create-video pronounce test ${t} --save`).join("; ") });
  }
  return merged;
}
export async function projectPronunciations(manifest: Manifest, enforce = true) {
  return mergePronunciations(JSON.parse(await readFile(lexiconPath, "utf8")), manifest, enforce);
}
export async function projectPronunciationRules(manifest: Manifest) {
  const lexicon: Lexicon = JSON.parse(await readFile(lexiconPath, "utf8"));
  const map = voicePronunciations(lexicon, manifest.voice);
  return Object.fromEntries(Object.entries(lexicon.entries).filter(([token]) => Object.hasOwn(map, token)).map(([token, entry]) => [token, { kind: entry.kind ?? "initialism", hear: entry.hear ?? [token] }])) as Record<string, PronunciationRule>;
}
export const pronunciationSignature = (pronounce: Record<string, string>) => hash(JSON.stringify(Object.entries(pronounce).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
export const standardContexts = (token: string) => [`The ${token} result is ready.`, `We checked ${token} before the release.`, `Please review ${token} with the team.`];
export type ContextMeasurement = { context: string; heard: string; recognized: boolean; duration_seconds: number; max_gap_seconds: number; findings: string[] };
export type CandidateMeasurement = { say: string; passed: boolean; recognized: number; duration_seconds: number; contexts: ContextMeasurement[] };
export type PronunciationTest = { token: string; winner: string | null; candidates: CandidateMeasurement[] };
type Probe = { id: string; text: string };
export type PronunciationRunner = { synthesize: (probes: Probe[]) => Promise<{ file: string; duration: number }[]>; transcribe: (file: string) => Promise<AudioWord[]> };

export async function testPronunciation(token: string, candidates: string[], runner: PronunciationRunner, rule: PronunciationRule = { kind: "initialism", hear: [token] }, preferredSay?: string): Promise<PronunciationTest> {
  if (!acronymToken.test(token) || acronymOccurrences(token).length !== 1) throw new VideoError("INVALID_ACRONYM", "TOKEN must be an uppercase acronym, optionally ending in lowercase s (for example API, APIs or 2FA)");
  if (!candidates.length || candidates.length > 12 || candidates.some(c => !spelling(c))) throw new VideoError("INVALID_CANDIDATES", "provide 1..12 nonempty single-line candidates separated by | in --candidates");
  const unique = [...new Set(candidates)], contexts = standardContexts(token);
  const probes = unique.flatMap((say, c) => contexts.map((text, i) => ({ id: `candidate-${c}-${i}`, text: text.replace(token, say) })));
  const audio = await runner.synthesize(probes);
  if (audio.length !== probes.length) throw new VideoError("INVALID_PROBE", "synthesizer omitted pronunciation probe audio", 1);
  const results: CandidateMeasurement[] = [];
  for (const [c, say] of unique.entries()) {
    const measurements: ContextMeasurement[] = [];
    for (const [i, text] of contexts.entries()) {
      const sample = audio[c * contexts.length + i]!;
      if (!Number.isFinite(sample.duration) || sample.duration <= 0) throw new VideoError("INVALID_PROBE", "probe WAV must have a measured positive duration", 1);
      const words = await runner.transcribe(sample.file);
      if (!words.length) throw new VideoError("ASR_UNAVAILABLE", "Whisper returned no words; pronunciation cannot pass without ASR", 1);
      const report = detectAudioFindings([{ text, beat: probes[c * contexts.length + i]!.id, sentence: 1, start: 0, end: sample.duration }], words, { [token]: say }, undefined, { [token]: rule });
      const recognized = !report.findings.some(f => f.issue.startsWith("pronunciation:") || f.issue.startsWith("recognition:"));
      const gaps = words.slice(1).map((w, j) => w.start - words[j]!.end);
      measurements.push({ context: text, heard: words.map(w => w.text).join(" ").trim(), recognized, duration_seconds: Number(sample.duration.toFixed(3)), max_gap_seconds: Number(Math.max(0, ...gaps).toFixed(3)), findings: report.findings.map(f => f.issue) });
    }
    results.push({ say, passed: measurements.every(m => m.recognized && !m.findings.length), recognized: measurements.filter(m => m.recognized).length, duration_seconds: Number(measurements.reduce((sum, m) => sum + m.duration_seconds, 0).toFixed(3)), contexts: measurements });
  }
  results.sort((a, b) => Number(b.passed) - Number(a.passed) || b.recognized - a.recognized || Number(b.say === preferredSay) - Number(a.say === preferredSay) || a.duration_seconds - b.duration_seconds || (a.say < b.say ? -1 : a.say > b.say ? 1 : 0));
  return { token, winner: results.find(r => r.passed)?.say ?? null, candidates: results };
}

async function command(argv: string[], cwd: string) {
  const process = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", env: { ...globalThis.process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  const [stdout, stderr, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
  if (code || process.signalCode) throw new VideoError("PRONUNCIATION_PROBE_FAILED", `${argv[0]} failed: ${(stderr || stdout).slice(-2000)}`, 1);
}
export function whisperWords(value: unknown): AudioWord[] {
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (!record(value) || !Array.isArray(value.transcription)) throw new VideoError("INVALID_ASR", "Whisper JSON omitted transcription", 1);
  const words: AudioWord[] = [];
  for (const segment of value.transcription) {
    if (!record(segment) || !Array.isArray(segment.tokens)) throw new VideoError("INVALID_ASR", "Whisper JSON omitted token timestamps", 1);
    let word: AudioWord | undefined;
    for (const token of segment.tokens) {
      if (!record(token) || typeof token.text !== "string") throw new VideoError("INVALID_ASR", "Whisper token omitted text", 1);
      const text = token.text;
      if (!text.trim() || text.trimStart().startsWith("[_") || text.trimStart().startsWith("[BLANK")) continue;
      const offsets = token.offsets;
      if (!record(offsets) || typeof offsets.from !== "number" || typeof offsets.to !== "number" || !Number.isFinite(offsets.from) || !Number.isFinite(offsets.to) || offsets.from < 0 || offsets.to < offsets.from) throw new VideoError("INVALID_ASR", "Whisper token requires ordered nonnegative timestamps", 1);
      if (!word || /^\s/.test(text)) {
        word = { text: text.trim(), start: offsets.from / 1000, end: offsets.to / 1000 };
        words.push(word);
      } else {
        word.text += text;
        word.end = Math.max(word.end, offsets.to / 1000);
      }
    }
  }
  return words;
}
export async function pronounceCommand(root: string, manifest: Manifest, args: string[], flags: Record<string, string>) {
  if (args[0] === "check" && args.length === 1) {
    if (flags.candidates || flags.save || flags.kind || flags.hear) throw new VideoError("INVALID_FLAG", "pronounce check accepts no test-only flags");
    const map = await projectPronunciations(manifest);
    return { status: "ok", voice: manifest.voice, tokens: [...new Set(manifest.beats.flatMap(b => b.narration.flatMap(t => acronymOccurrences(t).map(o => o.token))))].sort(), pronunciation_sha256: pronunciationSignature(map) };
  }
  if (args[0] !== "test" || args.length !== 2) throw new VideoError("ARGUMENTS", "pronounce expects check, or test TOKEN [--candidates 'raw|hyphenated|respelling'] [--save]");
  const token = args[1]!, data = phononDirectory(process.env.XDG_DATA_HOME), python = join(data, "venv/bin/python");
  const whisper = whisperRuntime(), asrModel = whisper.model;
  for (const path of [python, whisper.binary, asrModel]) if (!await Bun.file(path).exists()) throw new VideoError("PRONUNCIATION_RUNTIME_MISSING", `missing pronunciation test runtime: ${path}; run create-video check for explicit setup`);
  const shared = await projectPronunciations(manifest, false);
  const existingRule = (await projectPronunciationRules(manifest))[token] ?? { kind: "initialism" as const, hear: [token] };
  if (flags.kind && !["word", "initialism"].includes(flags.kind) || flags.hear && flags.hear.split("|").some(h => !spelling(h))) throw new VideoError("INVALID_PRONUNCIATION_RULE", "--kind must be word|initialism; --hear is a | separated list of nonempty accepted ASR forms");
  const rule: PronunciationRule = { kind: flags.kind === "word" ? "word" : flags.kind === "initialism" ? "initialism" : existingRule.kind, hear: flags.hear?.split("|") ?? existingRule.hear };
  if (flags.save && JSON.stringify(rule) !== JSON.stringify(existingRule)) throw new VideoError("PRONUNCIATION_APPROVAL_REQUIRED", "new word/ASR interpretation needs the reviewer's shared lexicon approval; test without --save and propose its JSON first");
  const candidates = flags.candidates?.split("|") ?? [...new Set([shared[token] ?? token, token, token.replace(/s$/, "").split("").join("-") + (token.endsWith("s") ? "s" : ""), token.replace(/s$/, "").split("").join(" ") + (token.endsWith("s") ? "s" : "")])];
  const temp = await mkdtemp(join(tmpdir(), "create-video-pronounce-"));
  let report: PronunciationTest;
  try {
    const runner: PronunciationRunner = {
      async synthesize(probes) {
        // One worker/model load for every candidate; the same fixed seed, voice, pace and pause processing as narrate.
        await writeFile(join(temp, "video.json"), JSON.stringify({ voice: manifest.voice, pronounce: {}, beats: probes.map(p => ({ id: p.id, narration: [p.text] })) }));
        await command([python, join(import.meta.dir, "narration-worker.py"), "--runtime", data, "--project", temp], temp);
        const measured = JSON.parse(await readFile(join(temp, ".cache/narration-measurements.json"), "utf8")) as { beats: { id: string; sentences: { start: number; end: number }[] }[] };
        return Promise.all(measured.beats.map(async beat => {
          const interval = beat.sentences[0]!, file = join(temp, `${beat.id}.wav`);
          await command(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", join(temp, "audio", `${beat.id}.wav`), "-af", `atrim=start_sample=${Math.round(interval.start * 24000)}:end_sample=${Math.round(interval.end * 24000)},asetpts=PTS-STARTPTS`, "-ar", "16000", "-c:a", "pcm_s16le", file], temp);
          return { file, duration: interval.end - interval.start };
        }));
      },
      async transcribe(file) {
        const out = file + ".asr";
        await command([whisper.binary, "-m", asrModel, "-f", file, "-l", "en", "-t", "4", "-ml", "1", "-sow", "-ojf", "-of", out, "-np", "-nf", "-tp", "0"], temp);
        return whisperWords(JSON.parse(await readFile(out + ".json", "utf8")));
      },
    };
    report = await testPronunciation(token, candidates, runner, rule, shared[token]);
  } finally { await rm(temp, { recursive: true, force: true }); }
  const winner = report.candidates.find(c => c.say === report.winner);
  const proposal = winner ? { [token]: { say: winner.say, voices: [manifest.voice], ...rule, verification: { date: new Date().toISOString().slice(0, 10), source: "create-video pronounce test; fixed seed 4242424242424242; three standard contexts", asr: "whisper.cpp small.en, temperature=0, no fallback", contexts: standardContexts(token), measurements: winner.contexts } } } : null;
  // Persist evidence independently of --save; shared lexicon edits always remain an explicit human decision.
  await mkdir(join(root, ".cache/pronunciation-tests"), { recursive: true });
  await writeFile(join(root, ".cache/pronunciation-tests", `${token}.json`), JSON.stringify({ ...report, model, model_revision: modelRevision, voice_revision: voiceRevision, voice: manifest.voice, proposal }, null, 2) + "\n");
  if (flags.save && winner) {
    const path = join(root, "video.json"), current = await readFile(path, "utf8"), parsed = validateManifest(JSON.parse(current));
    if (JSON.stringify(parsed) !== JSON.stringify(manifest)) throw new VideoError("PROJECT_CHANGED", "video.json changed during pronunciation testing; rerun before --save", 1);
    parsed.pronounce = { ...parsed.pronounce, [token]: winner.say };
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(parsed, null, 2) + "\n");
    await rename(temporary, path);
  }
  if (!winner) process.exitCode = 1;
  return { ...report, saved: Boolean(flags.save && winner), proposal, next: winner ? "Shared entry is a proposal only. Keep audit as the final gate on actual narration." : `No candidate passed all three contexts. Retry create-video pronounce test ${token} --candidates 'candidate one|candidate two'.` };
}
