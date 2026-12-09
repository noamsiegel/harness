import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { detectAudioFindings } from "./lint.ts";
import { acronymOccurrences, commonInitialismReadiness, commonInitialisms, mergePronunciations, pronunciationSignature, testPronunciation, standardContexts, whisperWords, type Lexicon, type PronunciationRunner } from "./pronounce.ts";
import { VideoError, parseArgs, validateManifest, type Manifest } from "./video-logic.ts";

const shared = JSON.parse(await readFile(new URL("./lexicon.json", import.meta.url), "utf8")) as Lexicon;
const legacyShared: Lexicon = { ...shared, entries: Object.fromEntries(Object.entries(shared.entries).map(([token, { variants, ...entry }]) => [token, entry])) };
const manifest = (text = "An HOA uses AI and an ID."): Manifest => ({ id: "test", title: "Test", audience: "Engineers", voice: "trevor", chapters: [{ id: "intro", title: "Intro" }], beats: [{ id: "a01", chapter: "intro", narration: [text], storyboard: "A test" }] });

test("detect every initialism, mixed plural, digits, dotted and spaced spellings without substrings", () => {
  const text = "HOA, HOAs APIs API SQL URL CEO LLM FIPS MLS W3C GPT4 F1 3D 2FA U.S. A.P.I. H O A H-O-A AI's ID; I, A Postgres APIClient notAPI api 123.";
  expect(acronymOccurrences(text).map(o => o.token)).toEqual(["HOA", "HOAs", "APIs", "API", "SQL", "URL", "CEO", "LLM", "FIPS", "MLS", "W3C", "GPT4", "F1", "3D", "2FA", "US", "API", "HOA", "HOA", "AI", "ID"]);
  expect(acronymOccurrences(text).every(o => text.slice(o.start, o.end) === o.written)).toBe(true);
});
test("shared entries apply only to verified voice and project entries override without mutating lexicon", () => {
  const m = manifest();
  expect(mergePronunciations(shared, m).HOA).toBe("H-O-A");
  expect(mergePronunciations(shared, { ...m, pronounce: { HOA: "homeowners association" } }).HOA).toBe("homeowners association");
  expect(shared.entries.HOA!.say).toBe("H-O-A");
  expect(() => mergePronunciations(legacyShared, { ...m, voice: "micah" })).toThrow("AI, HOA, ID");
  expect(mergePronunciations(legacyShared, { ...m, voice: "micah", pronounce: { HOA: "letters", AI: "letters", ID: "letters" } }).HOA).toBe("letters");
});
test("measured voice variants select independent winners without changing legacy say/voices", () => {
  for (const [voice, ai, id] of [["spencer", "A I", "ID"], ["micah", "AI", "I D"], ["easton", "AI", "ID"]] as const) {
    const m = { ...manifest("HOA HOAs AI ID API SQL LLM"), voice };
    expect(mergePronunciations(shared, m)).toEqual({ HOA: "HOA", HOAs: "HOAs", AI: ai, ID: id, API: "API", SQL: "SQL", LLM: "LLM" });
    expect(mergePronunciations(shared, { ...m, pronounce: { AI: "project override" } }).AI).toBe("project override");
    expect(mergePronunciations(shared, { ...m, beats: [{ ...m.beats[0]!, narration: ["H.O.A."] }] })["H.O.A."]).toBe("HOA");
  }
  expect(shared.entries.HOA!.say).toBe("H-O-A");
  expect(shared.entries.HOA!.voices).toEqual(["trevor"]);
  expect(mergePronunciations(legacyShared, manifest()).ID).toBe("eye-dee");
});

test("common initialism readiness reports only the selected voice's shared coverage", async () => {
  for (const voice of ["trevor", "spencer", "micah", "easton"] as const) {
    expect(await commonInitialismReadiness(voice, shared)).toEqual({ voice, ready: true, verified: [...commonInitialisms], missing: [], next: [] });
  }
  expect(await commonInitialismReadiness("micah", legacyShared)).toEqual({
    voice: "micah", ready: false, verified: [], missing: [...commonInitialisms],
    next: commonInitialisms.map(token => `create-video pronounce test ${token} --save`),
  });
  const partial: Lexicon = { ...shared, entries: { API: shared.entries.API! } };
  const readiness = await commonInitialismReadiness("spencer", partial);
  expect(readiness.verified).toEqual(["API"]);
  expect(readiness.missing).toEqual(["HOA", "HOAs", "AI", "ID", "SQL", "LLM"]);
  await expect(commonInitialismReadiness("spencer", { ...shared, model_revision: "stale" })).rejects.toThrow("pinned model");
});

test("voice variants fail closed on incomplete measurements, wrong ASR, or ambiguous voices", () => {
  const broken = (change: (entry: NonNullable<Lexicon["entries"][string]["variants"]>[number]) => void) => {
    const lexicon = structuredClone(shared);
    change(lexicon.entries.HOA!.variants![0]!);
    return () => mergePronunciations(lexicon, { ...manifest(), voice: "spencer" });
  };
  expect(broken(v => { v.verification.measurements = undefined; })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.measurements!.pop(); })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.measurements![0]!.recognized = false; })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.measurements![0]!.findings = ["gap"]; })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.measurements![0]!.duration_seconds = 0; })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.measurements![0]!.max_gap_seconds = -1; })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.measurements![0]!.heard = ""; })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.measurements![0]!.context = "another context"; })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.contexts.reverse(); })).toThrow("three clean Whisper");
  expect(broken(v => { v.verification.asr = "another model"; })).toThrow("three clean Whisper");
  expect(broken(v => { v.voices = ["trevor"]; })).toThrow("duplicate verified voice");
  expect(broken(v => { v.voices = ["spencer", "spencer"]; })).toThrow("duplicate verified voice");
  expect(broken(v => { v.voices = ["unknown" as never]; })).toThrow("invalid or duplicate verified voice");
});
test("all missing tokens fail closed and exact plurals are independent", () => {
  expect(() => mergePronunciations(shared, manifest("APIs and XYZ use API."))).toThrow("APIs, XYZ");
  expect(() => mergePronunciations(shared, { ...manifest("APIs"), pronounce: { API: "letters" } })).toThrow("APIs");
  try { mergePronunciations(shared, manifest("XYZ")); } catch (error) { expect(error instanceof VideoError && error.details.next).toBe("create-video pronounce test XYZ --save"); }
});
test("phrase overrides cover only actual whole phrase occurrences, aliases use canonical shared entry", () => {
  expect(mergePronunciations(shared, { ...manifest("Review XYZ results."), pronounce: { "XYZ results": "the results" } })["XYZ results"]).toBe("the results");
  expect(() => mergePronunciations(shared, { ...manifest("Review XYZ results and XYZ."), pronounce: { "XYZ results": "the results" } })).toThrow("XYZ");
  const map = mergePronunciations(shared, manifest("An H.O.A. and H O A and H-O-A."));
  expect(map["H.O.A."]).toBe("H-O-A");
  expect(map["H O A"]).toBe("H-O-A");
  expect(map["H-O-A"]).toBe("H-O-A");
  expect(validateManifest({ ...manifest(), pronounce: { "H.O.A.": "H-O-A" } }).pronounce).toEqual({ "H.O.A.": "H-O-A" });
});
test("model mismatch and missing provenance fail closed, stable map hashes change with pronunciation", () => {
  expect(() => mergePronunciations({ ...shared, model_revision: "other" }, manifest())).toThrow("pinned model");
  expect(() => mergePronunciations({ ...shared, entries: { HOA: { ...shared.entries.HOA!, verification: undefined as never } } }, manifest())).toThrow("unverified");
  expect(pronunciationSignature({ HOA: "a", AI: "b" })).toBe(pronunciationSignature({ AI: "b", HOA: "a" }));
  expect(pronunciationSignature({ HOA: "a" })).not.toBe(pronunciationSignature({ HOA: "b" }));
});
test("pronounce CLI parses candidates and boolean save without affecting other verbs", () => {
  expect(parseArgs(["pronounce", "test", "API", "--candidates", "API|A-P-I", "--save"])).toEqual({ command: "pronounce", args: ["test", "API"], flags: { candidates: "API|A-P-I", save: "true" } });
  expect(parseArgs(["pronounce", "check"]).args).toEqual(["check"]);
  expect(() => parseArgs(["pronounce", "test", "API", "--save=false"])).toThrow("takes no value");
  expect(() => parseArgs(["narrate", "--save"])).toThrow("unknown flags");
});
function fakeRunner(bad: "recognition" | "gap" | "none" = "recognition"): PronunciationRunner {
  const rows = new Map<string, { text: string; bad: boolean }>();
  return {
    async synthesize(probes) {
      expect(probes).toHaveLength(6);
      for (const p of probes) rows.set(p.id, { text: p.text.replace("A-P-I", "API"), bad: p.id.startsWith("candidate-0-") });
      return probes.map(p => ({ file: p.id, duration: p.id.startsWith("candidate-0-") ? 1.8 : 2 }));
    },
    async transcribe(file) {
      const row = rows.get(file)!;
      return row.text.split(" ").map((text, i) => ({ text: row.bad && bad === "recognition" && text === "API" ? "apple" : text, start: i * .2 + (row.bad && bad === "gap" && i > 1 ? .4 : 0), end: i * .2 + .15 + (row.bad && bad === "gap" && i > 1 ? .4 : 0) }));
    },
  };
}
test("helper synthesizes each candidate in three contexts and rejects faster misrecognition", async () => {
  const result = await testPronunciation("API", ["API", "A-P-I"], fakeRunner());
  expect(result.winner).toBe("A-P-I");
  expect(result.candidates[0]!.contexts.map(c => c.context)).toEqual(standardContexts("API"));
  expect(result.candidates[0]!.recognized).toBe(3);
  expect(result.candidates[1]!.recognized).toBe(0);
});
test("helper rejects recognition-correct hesitation and ranks clean ties by duration", async () => {
  const result = await testPronunciation("API", ["API", "A-P-I"], fakeRunner("gap"));
  expect(result.winner).toBe("A-P-I");
  expect(result.candidates[1]!.recognized).toBe(3);
  expect(result.candidates[1]!.contexts[0]!.max_gap_seconds).toBe(.45);
  expect(result.candidates[1]!.contexts[0]!.findings.some(f => f.startsWith("gap:"))).toBe(true);
  expect((await testPronunciation("API", ["API", "A-P-I"], fakeRunner("none"))).winner).toBe("API");
  expect((await testPronunciation("API", ["API", "A-P-I"], fakeRunner("none"), undefined, "A-P-I")).winner).toBe("A-P-I");
  expect(validateManifest({ ...manifest("Use 2FA."), pronounce: { "2FA": "two factor authentication" } }).pronounce?.["2FA"]).toBe("two factor authentication");
});
test("helper fails closed on missing ASR or audio and invalid candidates", async () => {
  const runner: PronunciationRunner = { synthesize: async probes => probes.map(p => ({ file: p.id, duration: 1 })), transcribe: async () => [] };
  await expect(testPronunciation("API", ["API"], runner)).rejects.toThrow("no words");
  await expect(testPronunciation("API", ["API"], { ...runner, synthesize: async () => [] })).rejects.toThrow("omitted");
  await expect(testPronunciation("API", ["bad\nvalue"], runner)).rejects.toThrow("candidates");
  await expect(testPronunciation("api", ["api"], runner)).rejects.toThrow("TOKEN");
});
test("Whisper timestamps come from its JSON, excluding special tokens", () => {
  expect(whisperWords({ transcription: [{ tokens: [{ text: "[_BEG_]", offsets: { from: 0, to: 0 } }, { text: " API", offsets: { from: 120, to: 540 } }, { text: "[_TT_85]", offsets: { from: 600, to: 600 } }] }] })).toEqual([{ text: "API", start: .12, end: .54 }]);
  expect(() => whisperWords({})).toThrow("omitted transcription");
  expect(whisperWords({ transcription: [{ tokens: [{ text: " G", offsets: { from: 100, to: 200 } }, { text: "PT", offsets: { from: 200, to: 300 } }, { text: ".", offsets: { from: 300, to: 320 } }, { text: " result", offsets: { from: 340, to: 500 } }] }] })).toEqual([{ text: "GPT.", start: .1, end: .32 }, { text: "result", start: .34, end: .5 }]);
  expect(() => whisperWords({ transcription: [{ tokens: [{ text: "bad", offsets: { from: -1, to: 0 } }] }] })).toThrow("nonnegative");
});

test("word-class ASR forms are explicit, case-insensitive, and do not accept spelled brand letters", async () => {
  const rule = { kind: "word" as const, hear: ["atom"] }, text = "The ATTOM result is ready.";
  const sentence = { text, beat: "brand", sentence: 1, start: 0, end: 2 };
  const words = (heard: string) => text.replace("ATTOM", heard).split(" ").map((text, i) => ({ text, start: i * .2, end: i * .2 + .15 }));
  expect(detectAudioFindings([sentence], words("ATOM"), { ATTOM: "ATTOM" }, undefined, { ATTOM: rule }).findings).toEqual([]);
  for (const wrong of ["ADAM", "ATTOM"]) expect(detectAudioFindings([sentence], words(wrong), { ATTOM: "ATTOM" }, undefined, { ATTOM: rule }).findings.some(f => f.issue.startsWith("pronunciation:"))).toBe(true);
  const contexts = new Map<string, string>();
  const runner: PronunciationRunner = {
    async synthesize(probes) { for (const p of probes) contexts.set(p.id, p.text); return probes.map(p => ({ file: p.id, duration: 2 })); },
    async transcribe(file) { return contexts.get(file)!.replace("ATTOM", "ATOM").split(" ").map((text, i) => ({ text, start: i * .2, end: i * .2 + .15 })); },
  };
  expect((await testPronunciation("ATTOM", ["ATTOM"], runner, rule)).winner).toBe("ATTOM");
  const wrong: PronunciationRunner = { ...runner, async transcribe(file) { return contexts.get(file)!.replace("ATTOM", "ADAM").split(" ").map((text, i) => ({ text, start: i * .2, end: i * .2 + .15 })); } };
  expect((await testPronunciation("ATTOM", ["ATTOM"], wrong, rule)).winner).toBeNull();
});
test("audit aligns authored acronym variants and permits periods between recognized letter names", () => {
  for (const variant of ["H.O.A.", "H O A", "H-O-A"]) {
    const text = `The ${variant} result is ready.`, m = manifest(text), map = mergePronunciations(shared, m);
    const words = ["The", "H.", "O.", "A.", "result", "is", "ready."].map((text, i) => ({ text, start: i * .2, end: i * .2 + .15 }));
    expect(detectAudioFindings([{ text, beat: "a01", sentence: 1, start: 0, end: 2 }], words, map).findings).toEqual([]);
  }
  const partial = ["The", "H.", "O", "A.", "result", "is", "ready."].map((text, i) => ({ text, start: i * .2, end: i * .2 + .15 }));
  expect(detectAudioFindings([{ text: "The HOA result is ready.", beat: "a01", sentence: 1, start: 0, end: 2 }], partial, { HOA: "H-O-A" }).findings.some(f => f.issue.startsWith("break:"))).toBe(true);
});
