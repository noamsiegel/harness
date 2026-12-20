import { expect, test } from "bun:test";
import { buildTimeline, cacheKey, spokenText, captions, chapterMetadata, cheatSheetContent, chooseWatchHost, contained, divergentTiles, exportEncoding, exportFrame, exportProfile, hash, model, modelRevision, parseArgs, phononDirectory, planChapterRenders, processFailure, renderWarnings, scriptError, projectDirectory, stamp, storyboardSamples, storyboardTime, validateManifest, validateVoice, voiceRevision, voices, whisperRuntime, type Manifest, type Timeline } from "./video-logic.ts"
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { auditProject } from "./lint.ts";
import { projectPronunciations, pronunciationSignature } from "./pronounce.ts";
import { verifyFrames } from "./create-video.ts";
import { localRemovals } from "./cleanup.ts";

import { screenRetime, VideoError } from "./video-logic.ts";
import { isHowToShot, longSentences } from "./video-logic.ts";

test("screen retime waits before actions, bounds speed and preserves the result", () => {
  const marks=[{name:"click",t:2},{name:"type",t:5}];
  expect(screenRetime(6,marks,[{mark:"click",at:4}],8)).toEqual([
    {from:0,to:2,speed:1,holdBefore:2,holdAfter:0},
    {from:2,to:6,speed:1,holdBefore:0,holdAfter:0},
  ]);
  expect(screenRetime(6,marks,[{mark:"click",at:2},{mark:"type",at:4}],6)[1]).toMatchObject({speed:1.5,holdBefore:0});
  expect(()=>screenRetime(6,marks,[{mark:"click",at:1}],8,"a01 shot 2")).toThrow(/a01 shot 2, mark click.*needed 2.000.*available 1.000.*Move the cue later/);
  try { screenRetime(6,marks,[{mark:"click",at:1}],8); } catch(e) { expect(e).toBeInstanceOf(VideoError);expect((e as VideoError).code).toBe("SCREEN_RETIME"); }
  expect(screenRetime(6,marks,[{mark:"click",at:4}],4.5).at(-1)).toMatchObject({from:2,to:2.5});
  expect(()=>screenRetime(6,marks,[{mark:"click",at:4}],4.49)).toThrow("0.5 seconds");
  expect(screenRetime(2,[],[],5)).toEqual([{from:0,to:2,speed:1,holdBefore:0,holdAfter:3}]);
  expect(screenRetime(6,[],[],2)).toEqual([{from:0,to:2,speed:1,holdBefore:0,holdAfter:0}]);
  expect(()=>screenRetime(6,marks,[{mark:"click",at:3},{mark:"type",at:3}],7)).toThrow("increase");
  expect(()=>screenRetime(6,marks,[{mark:"type",at:4},{mark:"click",at:5}],7)).toThrow("increase");
  expect(()=>screenRetime(6,marks,[{mark:"missing",at:3}],7)).toThrow("unknown captured mark");
  expect(()=>screenRetime(0,[],[],3)).toThrow("durations must be positive");
});
const cli = join(import.meta.dir, "create-video.ts");
const manifest = (): Manifest => ({
  id: "demo", title: "One question", audience: "engineers", voice: "trevor",
  chapters: [{ id: "core", title: "Core = model; #1" }, { id: "detail", title: "Optional detail" }],
  beats: [
    { id: "a01", chapter: "core", narration: ["A synthetic example."], storyboard: "Show one card." },
    { id: "a02", chapter: "core", narration: ["Follow the change."], storyboard: "Move the card." },
    { id: "b01", chapter: "detail", narration: ["The relationship is visible."], storyboard: "Show the result." },
  ],
});
const measured = () => manifest().beats.map((b, i) => ({ id: b.id, duration: [4.067, 6.2, 3.5][i]!, sentences: [{ text: b.narration[0]!, start: 0.15, end: 2.15 }] }));

test("beat holds accept finite seconds above zero through eight only", () => {
  expect(validateManifest(manifest()).beats[0]!.hold).toBeUndefined();
  for (const hold of [0.01, 1.5, 8]) {
    const m = manifest();
    m.beats[0]!.hold = hold;
    expect(validateManifest(m).beats[0]!.hold).toBe(hold);
  }
  for (const hold of [0, -1, 8.01, NaN, Infinity, -Infinity, "1.5", null, true, [], {}]) {
    const m = manifest();
    Object.assign(m.beats[0]!, { hold });
    expect(() => validateManifest(m)).toThrow("beats.a01.hold must be finite seconds with 0 < hold <= 8");
  }
});

test("R7 sentence lengths advise above 25 and reject above 35 words for every video", () => {
  const m = manifest(), sentence = (words: number) => Array.from({ length: words }, () => "word").join(" ") + ".";
  m.beats[0]!.narration = [sentence(25), sentence(26), sentence(35)];
  expect(longSentences(validateManifest(m))).toEqual([
    { beat: "a01", sentence: 2, words: 26 }, { beat: "a01", sentence: 3, words: 35 },
  ]);
  m.beats[0]!.narration.push(sentence(36));
  expect(() => validateManifest(m)).toThrow("beats.a01.narration[3]: sentence has 36 words (maximum 35); split it into shorter sentences. See skills/create-video/references/howto-best-practices.md (R7)");
  m.beats[0]!.narration = ["  Don't re-count 2-4 page-region words.  "];
  expect(longSentences(validateManifest(m))).toEqual([]);
});

test("how-to detection reuses numbered screen shots, not recap layouts alone", () => {
  expect(isHowToShot({ layout: "screen", step: { n: 1 } })).toBe(true);
  for (const layout of ["screen", "mistakes", "checklist", "title"]) expect(isHowToShot({ layout })).toBe(false);
  expect(isHowToShot({ layout: "title", step: { n: 1 } })).toBe(false);
});

test("narrate prints sentence-length advisories through the existing pacing output before synthesis", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-language-"));
  try {
    const m = manifest();
    m.beats[0]!.narration = [Array(26).fill("word").join(" ") + ".", "Check the result: saved."];
    await writeFile(join(dir, "video.json"), JSON.stringify(m));
    const result = await invoke(["--project", dir, "narrate"], { XDG_DATA_HOME: join(dir, "data") });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("PHONON_MISSING");
    expect(result.stdout).toContain("pacing");
    expect(result.stdout).toContain("prefer at most 25 words per sentence");
    expect(result.stdout).toContain('end the sentence before');
    expect(result.stdout).toContain("26");
    m.beats[0]!.narration = [Array(36).fill("word").join(" ") + "."];
    await writeFile(join(dir, "video.json"), JSON.stringify(m));
    const refused = await invoke(["--project", dir, "narrate"], { XDG_DATA_HOME: join(dir, "data") });
    expect(refused.code).toBe(2);
    expect(refused.stdout).toContain("INVALID_NARRATION");
    expect(refused.stdout).toContain("maximum 35");
    expect(refused.stdout).not.toContain("PHONON_MISSING");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("script CLI passes pending captures without placeholders while compose still refuses them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-script-"));
  try {
    const original = manifest(), b = original.beats[0]!, m = { ...original, chapters: [original.chapters[0]!], beats: [
      { ...b, narration: [Array(26).fill("word").join(" ") + ".", "Here is the decision."], shots: [{ layout: "screen", title: "Page regions", clip: "demo", callouts: [{ mark: "left", at: { sentence: 0 } }, { mark: "right", at: { sentence: 1 } }] }] },
      { ...b, id: "a02", shots: [{ layout: "screen", title: "Apply", clip: "demo", step: { n: 1, of: 1 } }] },
      { ...b, id: "a03", shots: [{ layout: "mistakes", items: [{ mistake: "Skip review", fix: "Check the result" }] }] },
      { ...b, id: "a04", shots: [{ layout: "checklist", items: [{ text: "Saved" }] }] },
    ] };
    await writeFile(join(dir, "video.json"), JSON.stringify(m));
    const result = await invoke(["--project", dir, "script"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("pending narrate");
    expect(result.stdout).toContain("pending");
    expect(result.stdout).toContain("demo");
    expect(result.stdout).toContain("prefer at most 25 words per sentence");
    expect(existsSync(join(dir, "capture"))).toBe(false);
    const composed = await invoke(["--project", dir, "compose"]);
    expect(composed.code).toBe(2);
    expect(composed.stdout).toContain("missing or invalid capture/manifest.json");
    expect(existsSync(join(dir, "capture"))).toBe(false);
    const help = await invoke(["script", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("no capture assets required");
    expect(parseArgs(["script"]).command).toBe("script");
    expect(() => parseArgs(["script", "--only", "demo"])).toThrow("unknown flags");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("script CLI counts existing captures with missing referenced marks once per state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-script-marks-"));
  try {
    const original = manifest(), b = original.beats[0]!;
    const shots = [
      { layout: "screen", clip: "c20", callouts: [{ mark: "line", at: { sentence: 0 } }] },
      { layout: "screen", clip: "c21", sync: [{ mark: "source-region", at: { sentence: 0 } }] },
      { layout: "screen", clip: "c22", zoom: [{ mark: "agent-columns", at: { sentence: 0 }, scale: 1.6 }, { at: { sentence: 0, edge: "end" }, scale: 1 }] },
      { layout: "screen", clip: "c20", callouts: [{ mark: "line", at: { sentence: 0 } }] },
    ];
    await writeFile(join(dir, "video.json"), JSON.stringify({ ...original, chapters: [original.chapters[0]!], beats: shots.map((shot, i) => ({ ...b, id: `a0${i + 1}`, shots: [shot] })) }));
    await mkdir(join(dir, "capture/clips"), { recursive: true });
    const captured = { version: 1, states: ["c20", "c21", "c22"].map(id => ({ id, clip: `capture/clips/${id}.mp4`, marks: [{ name: "other" }] })) };
    for (const state of captured.states) await writeFile(join(dir, state.clip), "clip");
    // A mark in a different state cannot satisfy a reference to c20.
    captured.states[1]!.marks.push({ name: "line" });
    await writeFile(join(dir, "capture/manifest.json"), JSON.stringify(captured));
    const pending = await invoke(["--project", dir, "script"]);
    expect(pending.code).toBe(0);
    expect(pending.stdout).toMatch(/pending_captures["\s:]+3/);
    for (const [clip, mark] of [["c20", "line"], ["c21", "source-region"], ["c22", "agent-columns"]]) {
      expect(pending.stdout).toContain(`create-video capture --only ${clip}`);
      expect(pending.stdout).toContain(mark!);
    }
    expect(pending.stdout).toContain("missing_marks");
    for (const [i, name] of ["line", "source-region", "agent-columns"].entries()) captured.states[i]!.marks.push({ name });
    await writeFile(join(dir, "capture/manifest.json"), JSON.stringify(captured));
    const ready = await invoke(["--project", dir, "script"]);
    expect(ready.code).toBe(0);
    expect(ready.stdout).toMatch(/pending_captures["\s:]+0/);
    Reflect.deleteProperty(captured.states[0]!, "marks");
    await writeFile(join(dir, "capture/manifest.json"), JSON.stringify(captured));
    const unmarked = await invoke(["--project", dir, "script"]);
    expect(unmarked.code).toBe(0);
    expect(unmarked.stdout).toMatch(/pending_captures["\s:]+1/);
    expect(unmarked.stdout).toContain("line");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
async function invoke(args: string[], env: Record<string, string | undefined> = {}) {
  const state = await mkdtemp(join(tmpdir(), "create-video-test-state-"));
  try {
    const child = Bun.spawn([process.execPath, cli, ...args], { env: { ...process.env, ...env, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME ?? join(state, "config"), XDG_STATE_HOME: state, CREATE_VIDEO_FEEDBACK_MIRROR: "0" }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, code };
  } finally { await rm(state, { recursive: true, force: true }); }
}

test("parse commands and reject bad flags before work", () => {
  expect(parseArgs([]).command).toBe("home");
  expect(parseArgs(["--project", "/tmp/demo", "new", "demo", "--voice=micah", "--title", "A title"])).toEqual({ command: "new", args: ["demo"], flags: { project: "/tmp/demo", voice: "micah", title: "A title" } });
  expect(parseArgs(["storyboard", "--at", "start"]).flags.at).toBe("start");
  expect(parseArgs(["new", "demo", "--example"]).flags.example).toBe("true");
  expect(() => parseArgs(["new", "demo", "--example=false"])).toThrow("takes no value");
  expect(() => parseArgs(["narrate", "--example"])).toThrow("unknown flags");
  expect(parseArgs(["storyboard"]).command).toBe("storyboard");
  expect(() => parseArgs(["narrate", "--wat", "value"])).toThrow("unknown flags");
  expect(() => parseArgs(["new", "demo", "--dir", "/tmp/demo", "--dir", "/tmp/other"])).toThrow("duplicate");
  expect(() => parseArgs(["narrate", "a01"])).toThrow("expects");
  expect(() => parseArgs(["new", "../escape"])).toThrow("slug");
  expect(() => parseArgs(["new", "demo", "--voice", "unknown-voice"])).toThrow("voice");
  expect(() => parseArgs(["new", "demo", "--title", "\n"])).toThrow("single-line");
  expect(() => parseArgs(["storyboard", "--at", "1"])).toThrow("settle|start");
  expect(() => parseArgs(["export", "--profile", "unknown"])).toThrow("profile");
  expect(() => parseArgs(["export", "--help=false"])).toThrow("takes no value");
  expect(() => parseArgs(["preview"])).toThrow("unknown command");
  expect(() => parseArgs(["new", "demo", "--allow-git", "true"])).toThrow("unknown flags");
});

test("cheat sheet derives only authored teaching rows, with first titles and numerically ordered steps", () => {
  const m = manifest();
  const input = { ...m, beats: [
    { ...m.beats[0]!, shots: [
      { layout: "screen", title: "Save the answer", step: { n: 10, of: 10 } },
      { layout: "screen", title: "Choose the kind", step: { n: 2, of: 10 } },
      { layout: "screen", title: "Result of choosing", step: { n: 2, of: 10 } },
      { layout: "screen", step: { n: 2, of: 10 } },
      { layout: "screen", title: "Not a step" },
      { layout: "mistakes", items: [{ mistake: "Saving too soon", fix: "Choose the kind first" }] },
    ] },
    { ...m.beats[1]!, shots: [
      { layout: "checklist", items: [{ text: "Kind matches the document" }, { text: "Saved successfully" }] },
      { layout: "mistakes", items: [{ mistake: "Skipping review", fix: "Check the result" }] },
    ] },
  ] };
  const before = structuredClone(input), sheet = cheatSheetContent(input, "demo-drive.mp4")!;
  expect(input).toEqual(before);
  expect(cheatSheetContent(input, "demo-drive.mp4")).toEqual(sheet);
  expect(sheet.title).toBe("One question");
  expect(sheet.steps).toEqual([{ n: 2, title: "Choose the kind" }, { n: 10, title: "Save the answer" }]);
  expect(sheet.mistakes).toEqual([{ mistake: "Saving too soon", fix: "Choose the kind first" }, { mistake: "Skipping review", fix: "Check the result" }]);
  expect(sheet.checklist).toEqual(["Kind matches the document", "Saved successfully"]);
  expect(sheet.footer).toBe("Video: demo-drive.mp4");
  expect(sheet.markdown).toBe("# One question\n\n## Steps\n\n- Step 2: Choose the kind\n- Step 10: Save the answer\n\n## Common mistakes\n\n- Mistake: Saving too soon\n  Instead: Choose the kind first\n- Mistake: Skipping review\n  Instead: Check the result\n\n## Checklist\n\n- [ ] Kind matches the document\n- [ ] Saved successfully\n\nVideo: demo-drive.mp4\n");
});

test("cheat sheet steps inherit the rendered chapter heading across beats, not across chapters", () => {
  const m = manifest();
  const input = { ...m, beats: [
    { ...m.beats[0]!, shots: [{ layout: "title", title: "Choose the kind" }] },
    { ...m.beats[1]!, shots: [{ layout: "screen", step: { n: 2 } }, { layout: "screen", title: "Save", step: { n: 10 } }] },
    { ...m.beats[2]!, shots: [{ layout: "screen", step: { n: 2 } }, { layout: "title", title: "Confirm" }, { layout: "screen", step: { n: 3 } }] },
  ] };
  expect(cheatSheetContent(input, "demo-drive.mp4")!.steps).toEqual([
    { n: 2, title: "Choose the kind" }, { n: 3, title: "Confirm" }, { n: 10, title: "Save" },
  ]);
  const withoutChapterHeading = { ...input, beats: [...input.beats.slice(0, 2), { ...m.beats[2]!, shots: [{ layout: "screen", step: { n: 3 } }] }] };
  expect(() => cheatSheetContent(withoutChapterHeading, "demo-drive.mp4")).toThrow("preceding chapter heading");
});

test("cheat sheet eligibility excludes ordinary shots and rejects missing teaching text", () => {
  const m = manifest();
  expect(cheatSheetContent(m, "demo-master.mp4")).toBeNull();
  expect(cheatSheetContent({ ...m, beats: [{ ...m.beats[0]!, shots: [{ layout: "screen" }] }] }, "demo-master.mp4")).toBeNull();
  const checklist = { ...m, beats: [{ ...m.beats[0]!, shots: [{ layout: "checklist", items: [{ text: "<Confirm> *once*" }] }] }] };
  expect(cheatSheetContent(checklist, "demo-master.mp4")!.markdown).toContain("- [ ] &lt;Confirm&gt; \\*once\\*");
  expect(cheatSheetContent(checklist, "demo-master.mp4")!.steps).toEqual([]);
  const missingTitle = { ...m, beats: [{ ...m.beats[0]!, shots: [{ layout: "screen", step: { n: 1 } }] }] };
  expect(() => cheatSheetContent(missingTitle, "demo.mp4")).toThrow("title for the step");
  const invalidStep = { ...m, beats: [{ ...m.beats[0]!, shots: [{ layout: "screen", title: "Start", step: { n: 0 } }] }] };
  expect(() => cheatSheetContent(invalidStep, "demo.mp4")).toThrow("positive integer");
  const missingFix = { ...m, beats: [{ ...m.beats[0]!, shots: [{ layout: "mistakes", items: [{ mistake: "No fix" }] }] }] };
  expect(() => cheatSheetContent(missingFix, "demo.mp4")).toThrow(".fix");
});

test("internal real-data manifest requires opt-in and defaults blur on", () => {
  expect(validateManifest(manifest()).privacy).toBeUndefined();
  expect(validateManifest({ ...manifest(), privacy: { mode: "internal-real-data", optIn: "the reviewer: use internal data, 2026-11-25" } }).privacy?.blur).toBe(true);
  expect(validateManifest({ ...manifest(), privacy: { mode: "internal-real-data", optIn: "the reviewer: approved, 2026-11-25", blur: false } }).privacy?.blur).toBe(false);
  for (const privacy of [null, [], { mode: "public", optIn: "yes" }, { mode: "internal-real-data", optIn: "" }, { mode: "internal-real-data", optIn: "yes", blur: "yes" }]) expect(() => validateManifest({ ...manifest(), privacy })).toThrow("privacy requires");
});

test("cleanup removes local versions, keeps dist and refuses invalid exports", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-cleanup-"));
  try {
    await mkdir(join(dir, ".cache/export/nested"), { recursive: true });
    await mkdir(join(dir, "dist"));
    await writeFile(join(dir, "video.json"), JSON.stringify(manifest()));
    const snapshot = join(dir, ".cache/video.pre-edit.json"), intermediate = join(dir, ".cache/export/nested/mixed.wav"), output = join(dir, "dist/demo-master.mp4");
    await writeFile(snapshot, "snap"); await writeFile(intermediate, "audio"); await writeFile(output, "current cut\n");
    const run = (args: string[]) => invoke(["--project", dir, "cleanup", ...args]);
    const dry = await run(["--dry-run"]);
    expect(dry.code).toBe(0); expect(dry.stdout).toContain("planned_bytes: 9");
    expect(existsSync(snapshot)).toBe(true); expect(existsSync(intermediate)).toBe(true);
    const result = await run([]);
    expect(result.code).toBe(0); expect(result.stdout).toContain("freed_bytes: 9");
    expect(existsSync(snapshot)).toBe(false); expect(existsSync(intermediate)).toBe(false);
    expect(await readFile(output, "utf8")).toBe("current cut\n");
    const external = join(dir, "outside"); await mkdir(external);
    await writeFile(join(external, "keep.wav"), "keep");
    await symlink(external, join(dir, ".cache/export/linked"));
    expect((await run([])).code).toBe(0);
    expect(await readFile(join(external, "keep.wav"), "utf8")).toBe("keep");
    await rm(join(dir, ".cache/export"), { recursive: true });
    await symlink(external, join(dir, ".cache/export"));
    expect((await run([])).stdout).toContain("CLEANUP_UNSAFE_PATH");
    await rm(join(dir, ".cache/export"));
    await rm(join(dir, ".cache"), { recursive: true });
    await symlink(external, join(dir, ".cache"));
    expect((await run([])).stdout).toContain("CLEANUP_UNSAFE_PATH");
    await rm(join(dir, ".cache")); await mkdir(join(dir, ".cache"));
    await rm(output); await mkdir(output);
    await writeFile(join(dir, "dist/demo-pr.mp4"), ""); await symlink(join(dir, "missing.mp4"), join(dir, "dist/demo-drive.mp4"));
    await writeFile(snapshot, "snap");
    expect((await run([])).stdout).toContain("CLEANUP_UNSYNCED");
    expect(existsSync(snapshot)).toBe(true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("cleanup refuses a sharing journal without removing local versions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-cleanup-journal-"));
  try {
    await mkdir(join(dir, ".cache")); await mkdir(join(dir, "dist"));
    await writeFile(join(dir, "video.json"), JSON.stringify(manifest()));
    await writeFile(join(dir, "dist/demo-master.mp4"), "current cut");
    const snapshot = join(dir, ".cache/video.pre-edit.json");
    await writeFile(snapshot, "snap"); await writeFile(join(dir, ".cache/share.json"), "{}");
    for (const flags of [[], ["--dry-run"]]) {
      const result = await invoke(["--project", dir, "cleanup", ...flags]);
      expect(result.code).toBe(1); expect(result.stdout).toContain("CLEANUP_SHARED");
      expect(result.stdout).toContain("sharing tool that wrote the journal");
      expect(await readFile(snapshot, "utf8")).toBe("snap");
    }
    await rm(join(dir, ".cache/share.json"));
    await symlink(join(dir, "missing-journal.json"), join(dir, ".cache/share.json"));
    const dangling = await invoke(["--project", dir, "cleanup"]);
    expect(dangling.code).toBe(1); expect(dangling.stdout).toContain("CLEANUP_SHARED");
    expect(await readFile(snapshot, "utf8")).toBe("snap");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("local cleanup planner includes shared projects without changing their journal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-cleanup-plan-"));
  try {
    await mkdir(join(dir, ".cache/export"), { recursive: true }); await mkdir(join(dir, "dist"));
    const snapshot = join(dir, ".cache/video.pre-edit.json"), intermediate = join(dir, ".cache/export/mixed.wav"), journal = join(dir, ".cache/share.json");
    await writeFile(snapshot, "snap"); await writeFile(intermediate, "audio"); await writeFile(journal, "{}");
    await writeFile(join(dir, "dist/demo-drive.mp4"), "current cut");
    expect(await localRemovals(dir, "demo")).toEqual([
      { kind: "local snapshot", target: snapshot, bytes: 4 },
      { kind: "export intermediate", target: intermediate, bytes: 5 },
    ]);
    expect(await readFile(journal, "utf8")).toBe("{}");
    expect(await readFile(snapshot, "utf8")).toBe("snap");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("voice presets are the audition-calibrated native controls", () => {
  expect(voices).toEqual({ trevor: 0.176715, micah: 0.176715, easton: 0.176715, spencer: 0.119451, harper: 0.176715 });
  for (const voice of Object.keys(voices)) expect(validateVoice(voice)).toBe(voice);
  for (const voice of ["Trevor", "unknown-voice", "../voice", "", "toString", null]) expect(() => validateVoice(voice)).toThrow("voice must be");
  expect(phononDirectory(undefined, "/tmp/example-home")).toBe("/tmp/example-home/.local/share/create-video/phonon");
  expect(phononDirectory("/local/data")).toBe("/local/data/create-video/phonon");
});

test("video.json enforces unique ids and every beat's chapter order", () => {
  const m = manifest();
  expect(validateManifest(m)).toBe(m);
  expect(() => validateManifest({ ...m, beats: [m.beats[0], m.beats[0]] })).toThrow("beats");
  expect(() => validateManifest({ ...m, beats: [m.beats[2], m.beats[0]] })).toThrow("chapter order");
  expect(() => validateManifest({ ...m, beats: [{ ...m.beats[0], chapter: "unknown" }] })).toThrow("chapter");
  expect(() => validateManifest({ ...m, beats: [{ ...m.beats[0], id: "../a" }] })).toThrow("beats");
  expect(() => validateManifest({ ...m, beats: [{ ...m.beats[0], narration: [""] }] })).toThrow("narration");
  expect(() => validateManifest({ ...m, beats: [{ ...m.beats[0], storyboard: "" }] })).toThrow("storyboard");
  expect(() => validateManifest({ ...m, chapters: [...m.chapters, m.chapters[0]] })).toThrow("unique");
  expect(() => validateManifest({ ...m, chapters: [{ id: "core", title: "bad\nvalue" }] })).toThrow("single-line");
  expect(() => validateManifest({ ...m, chapters: [{ id: "main", title: "Reserved" }] })).toThrow("reserved main");
  expect(() => validateManifest({ ...m, beats: m.beats.slice(0, 2) })).toThrow("every chapter");
  expect(() => validateManifest({ ...m, voice: "unsupported" })).toThrow("voice");
  expect(validateManifest({ ...m, pronounce: { HOA: "H O A", "Recall at five": "recall at five" } }).pronounce).toEqual({ HOA: "H O A", "Recall at five": "recall at five" });
  for (const pronounce of [null, [], "HOA", { "": "letters" }, { "HOA.": "letters" }, { "HOA\n": "letters" }, { HOA: "" }, { HOA: " bad" }, { HOA: "bad\nvalue" }, { HOA: 1 }, { HOA: "\u0007" }, { HOA: "bad\u2028value" }]) expect(() => validateManifest({ ...m, pronounce })).toThrow("pronounce");
  expect(() => contained("/tmp/demo", "../demo-escape/section.html")).toThrow("inside");
  expect(() => contained("/tmp/demo", "/tmp/demo/section.html")).toThrow("inside");
  expect(contained("/tmp/demo", "sections/core.html")).toBe("/tmp/demo/sections/core.html");
});

test("timeline uses measured WAV offsets, global sentences and safe chapter metadata", () => {
  const timeline = buildTimeline(manifest(), measured());
  expect(timeline.chapters).toEqual([{ id: "core", title: "Core = model; #1", start: 0, end: 10.267 }, { id: "detail", title: "Optional detail", start: 10.267, end: 13.767 }]);
  expect(timeline.total_seconds).toBe(13.767);
  expect(timeline.beats[1]!.sentences[0]!.text).toBe("Follow the change.");
  expect(timeline.beats[1]!.sentences[0]!.start).toBeCloseTo(4.217, 9);
  expect(timeline.beats[1]!.sentences[0]!.end).toBeCloseTo(6.217, 9);
  expect(timeline.audio).toBe("audio/narration.wav");
  expect(timeline.beats[2]!.audio).toBe("audio/b01.wav");
  expect(chapterMetadata(timeline.chapters)).toContain("START=10267\nEND=13767");
  expect(chapterMetadata(timeline.chapters)).toContain("title=Core \\= model\\; \\#1");
  expect(() => buildTimeline(manifest(), measured().slice(1))).toThrow("measured");
  const invalid = measured(); invalid[0]!.duration = 0;
  expect(() => buildTimeline(manifest(), invalid)).toThrow("duration");
  const invalidCue = measured(); invalidCue[0]!.sentences[0]!.end = 9;
  expect(() => buildTimeline(manifest(), invalidCue)).toThrow("sentence");
});

test("storyboard samples settled content without crossing short beat ends", () => {
  expect(storyboardTime({ start: 10, duration: 8 })).toBe(12.5);
  expect(storyboardTime({ start: 10, duration: 2 })).toBe(11.7);
  expect(storyboardTime({ start: 10, duration: 0.2 })).toBe(10);
  expect(storyboardTime({ start: 10, duration: 8 }, "start")).toBe(10);
  for (const duration of [0, -1, NaN]) expect(() => storyboardTime({ start: 0, duration })).toThrow("measured");
});

test("storyboard plans every shot and the late end state from measured sentence cues", () => {
  const beat = { ...manifest().beats[0]!, shots: [{ layout: "title" }, { layout: "board", at: { sentence: 1 } }, { layout: "case", at: { sentence: 2 } }] };
  const measured: Timeline["beats"][number] = { id: beat.id, chapter: beat.chapter, start: 10, duration: 10, audio: "audio/a01.wav", sentences: [
    { text: "First.", start: 10.2, end: 12 },
    { text: "Next.", start: 13, end: 13.5 },
    { text: "Last.", start: 13.6, end: 19 },
  ] };
  expect(storyboardSamples(beat, measured)).toEqual([
    { shot: 0, layout: "title", seconds: 11 },
    { shot: 1, layout: "board", seconds: 13.5 },
    { shot: 2, layout: "case", seconds: 14.6 },
    { shot: "end", seconds: 19.7 },
  ]);
  expect(storyboardSamples(beat, measured, "start").map(s => s.seconds)).toEqual([10, 13, 13.6, 19.7]);
});

test("storyboard reuses compose phrase cue timing within a measured sentence", () => {
  const beat = { ...manifest().beats[0]!, shots: [{ layout: "title" }, { layout: "board", at: { sentence: 0, phrase: "ready" } }] };
  const measured: Timeline["beats"][number] = { id: beat.id, chapter: beat.chapter, start: 10, duration: 10, audio: "audio/a01.wav", sentences: [{ text: "Now ready.", start: 12, end: 17 }] };
  expect(storyboardSamples(beat, measured, "start").map(s => s.seconds)).toEqual([10, 14, 19.7]);
  expect(storyboardSamples(beat, measured).map(s => s.seconds)).toEqual([11, 15, 19.7]);
});

test("storyboard deduplicates end states near the final shot sample and millisecond times", () => {
  const beat = { ...manifest().beats[0]!, shots: [{ layout: "title" }] };
  const measured: Timeline["beats"][number] = { id: beat.id, chapter: beat.chapter, start: 0, duration: 1.5, audio: "audio/a01.wav", sentences: [] };
  expect(storyboardSamples(beat, measured)).toEqual([{ shot: 0, layout: "title", seconds: 1 }]);
  expect(storyboardSamples(beat, { ...measured, duration: 1.501 })).toEqual([{ shot: 0, layout: "title", seconds: 1 }, { shot: "end", seconds: 1.201 }]);
  expect(storyboardSamples(beat, { ...measured, duration: 1.3 })).toEqual([{ shot: 0, layout: "title", seconds: 1 }]);
  expect(storyboardSamples(beat, { ...measured, duration: 0.2 })).toEqual([{ shot: 0, layout: "title", seconds: 0.1 }, { shot: "end", seconds: 0.167 }]);
  const tinyShots = { ...beat, shots: [{ layout: "title" }, { layout: "board", at: { sentence: 0 } }] };
  expect(storyboardSamples(tinyShots, { ...measured, duration: 0.2, sentences: [{ text: "Now.", start: 0.0004, end: 0.1 }] }, "start")).toEqual([{ shot: 0, layout: "title", seconds: 0 }, { shot: "end", seconds: 0.167 }]);
});

test("storyboard end state stays inside a final shot shorter than 0.3 s", () => {
  const beat = { ...manifest().beats[0]!, shots: [{ layout: "title" }, { layout: "board", at: { sentence: 0 } }] };
  const measured: Timeline["beats"][number] = { id: beat.id, chapter: beat.chapter, start: 0, duration: 5, audio: "audio/a01.wav", sentences: [{ text: "Click.", start: 4.95, end: 5 }] };
  const samples = storyboardSamples(beat, measured);
  // Nothing labeled as the end state may show the previous shot, and the final shot's settled frame is sampled.
  expect(samples.filter(s => s.shot === "end").every(s => s.seconds >= 4.95)).toBe(true);
  expect(samples.at(-1)).toMatchObject({ seconds: 4.967 });
  expect(storyboardSamples(beat, { ...measured, sentences: [{ text: "Click.", start: 4.8, end: 5 }] }).filter(s => s.shot === "end").every(s => s.seconds >= 4.8)).toBe(true);
});

test("storyboard retains a single legacy beat still without shots", () => {
  const beat = manifest().beats[0]!, timing = buildTimeline(manifest(), measured()).beats[0]!;
  expect(storyboardSamples(beat, timing)).toEqual([{ shot: 0, seconds: 2.5 }]);
  expect(storyboardSamples(beat, timing, "start")).toEqual([{ shot: 0, seconds: 0 }]);
  expect(storyboardSamples(beat, { ...timing, start: 10, duration: 0.2 })).toEqual([{ shot: 0, seconds: 10 }]);
  expect(() => storyboardSamples(beat, timing, "unknown")).toThrow("settle|start");
  expect(() => storyboardSamples({ ...beat, shots: [] }, timing)).toThrow("one or more shots");
  expect(() => storyboardSamples({ ...beat, shots: [{ layout: "title" }, { layout: "board" }] }, timing)).toThrow("increasing cues");
});

test("storyboard snapshots all planned times once and groups captioned stills beneath each beat", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-storyboard-"));
  try {
    const m = manifest();
    m.beats[0]!.shots = [{ layout: "title" }, { layout: "board", at: { sentence: 0, edge: "end" } }];
    const timeline = buildTimeline(m, measured()), binary = join(dir, "node_modules/.bin/hyperframes");
    for (const path of [".cache", "audio", "kit", "sections", "node_modules/.bin"]) await mkdir(join(dir, path), { recursive: true });
    const manifestJSON = JSON.stringify(m), timelineJSON = JSON.stringify(timeline);
    await writeFile(join(dir, "video.json"), manifestJSON);
    await writeFile(join(dir, "timeline.json"), timelineJSON);
    const audio = ["audio/narration.wav", ...m.beats.map(b => `audio/${b.id}.wav`)];
    for (const path of audio) await writeFile(join(dir, path), "fixture audio");
    await writeFile(join(dir, ".cache/narration.json"), JSON.stringify({
      manifest_sha256: hash(manifestJSON), timeline_sha256: hash(timelineJSON),
      pronunciation_sha256: pronunciationSignature(await projectPronunciations(m)),
      audio: audio.map(path => ({ path, sha256: hash("fixture audio") })),
    }));
    await writeFile(join(dir, "package.json"), JSON.stringify({ scripts: { prepare: "bun prepare.ts" } }));
    await writeFile(join(dir, "prepare.ts"), "export {};\n");
    await writeFile(binary, `#!/usr/bin/env bun
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const args = process.argv.slice(2);
await appendFile(".cache/snapshot-calls.jsonl", JSON.stringify(args) + "\\n");
if (args[0] !== "snapshot") process.exit(1);
const directory = args[args.indexOf("--output") + 1];
await mkdir(directory, { recursive: true });
for (const at of args[args.indexOf("--at") + 1].split(",")) await writeFile(join(directory, "at-" + Number(Number(at).toFixed(3)) + "s.png"), "");
`);
    await chmod(binary, 0o755);
    const result = await invoke(["--project", dir, "storyboard"]);
    expect(result.code).toBe(0);
    const calls = (await readFile(join(dir, ".cache/snapshot-calls.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as string[]);
    expect(calls).toHaveLength(1);
    expect(calls[0]![calls[0]!.indexOf("--at") + 1]).toBe("1,3.15,3.767,6.567,12.767");
    const page = await readFile(join(dir, "out/storyboard.html"), "utf8");
    expect(page.match(/<article>/g)).toHaveLength(3);
    expect(page.match(/<figure>/g)).toHaveLength(5);
    expect(page.match(/Show one card\./g)).toHaveLength(1);
    expect(page.match(/A synthetic example\./g)).toHaveLength(1);
    expect(page).toContain("<figcaption>shot 0 - title - 1s</figcaption>");
    expect(page).toContain("<figcaption>shot 1 - board - 3.15s</figcaption>");
    expect(page).toContain("<figcaption>end state - 3.767s</figcaption>");
    expect(page).toContain('src="storyboard/at-3.15s.png"');
    expect(result.stdout).toContain("shot");
    expect(result.stdout).toContain("end");
    expect(result.stdout).toContain("out/storyboard/at-3.767s.png");
    m.beats[0]!.hold = 1.5;
    await writeFile(join(dir, "video.json"), JSON.stringify(m));
    const stale = await invoke(["--project", dir, "export"]);
    expect(stale.code).toBe(1);
    expect(JSON.parse(stale.stdout).error).toMatchObject({
      code: "STALE_NARRATION", message: "narration is stale: video.json changed since the last narrate",
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("captions retain exact text and measured global intervals", () => {
  const result = captions([{ text: "One visible relationship.", start: 4.15, end: 6.2 }]);
  expect(result.srt).toBe("1\n00:00:04,150 --> 00:00:06,200\nOne visible relationship.\n");
  expect(result.vtt).toBe("WEBVTT\n\n00:00:04.150 --> 00:00:06.200\nOne visible relationship.\n");
  const long = captions([{ text: "A longer exact sentence contains enough words to need more than two lines on the screen, so its measured sentence interval is split without claiming word alignment.", start: 1, end: 9 }]);
  expect(long.srt).toContain("00:00:01,000 -->");
  expect(long.srt).toContain("--> 00:00:09,000");
  expect(stamp(3661.123)).toBe("01:01:01,123");
  expect(() => captions([{ text: "bad", start: 1, end: 0 }])).toThrow("measured");
  // A short lone last line ("flags it.") used to flash for 0.35 s; it is rebalanced with its predecessor, words intact.
  const text = "The review agent reads every captured session transcript, compares each decision against the cited source, records the evidence it used, and then flags it.";
  const cues = captions([{ text, start: 10, end: 16 }]).vtt.split("\n\n").slice(1).map(cue => { const [times, ...lines] = cue.trim().split("\n"); const [a, b] = times!.split(" --> ").map(t => t.split(":").reduce((s, p) => s * 60 + Number(p), 0)); return { seconds: b! - a!, lines }; });
  expect(cues.map(c => c.lines.join(" ")).join(" ")).toBe(text);
  expect(Math.min(...cues.map(c => c.seconds))).toBeGreaterThan(1.2);
  expect(cues.every(c => c.lines.length <= 2 && c.lines.every(line => line.length <= 40))).toBe(true);
});

const cueRows = (vtt: string) => vtt.split("\n\n").slice(1).map(cue => { const [times, ...lines] = cue.trim().split("\n"); const [start, end] = times!.split(" --> ").map(t => t.split(":").reduce((s, p) => s * 60 + Number(p), 0)); return { start: start!, end: end!, lines }; });
/** Aligned word times for each whitespace word of `text`, starting at the given seconds. */
const timed = (text: string, starts: number[]) => [...text.matchAll(/\S+/g)].map((m, i) => ({ from: m.index!, to: m.index! + m[0].length, start: starts[i]!, end: starts[i]! + 0.2 }));

test("word-timed captions start each cue on its first spoken word and break at phrases", () => {
  const text = "Start one degree off, and by the end, what gets built is far from what I wanted.", sentence = { text, start: 10, end: 16 };
  // A long pause after "off," delays every later word; character interpolation would start "what" at 12.85 s.
  const words = timed(text, [10, 10.3, 10.5, 10.9, 13.0, 13.2, 13.3, 13.4, 13.7, 13.9, 14.1, 14.3, 14.5, 14.7, 14.9, 15.1]);
  const result = captions([sentence], [words]), cues = cueRows(result.vtt);
  expect(result.wordTimed).toBe(1);
  expect(cues.map(c => c.lines.join(" ")).join(" ")).toBe(text);
  expect(cues.map(c => c.lines.join(" "))).toEqual(["Start one degree off, and by the end,", "what gets built is far from what I wanted."]);
  expect(cues[1]!.start).toBe(13.7);
  expect(cueRows(captions([sentence]).vtt)[1]!.start).toBe(12.85);
  expect(cues.at(-1)!.end).toBe(16);
  // Too few aligned words (here 2 of 15) or drifted times fall back to character interpolation, reported by count.
  const sparse = captions([sentence], [[words[4]!, words[9]!]]), plain = captions([sentence]);
  expect(sparse.wordTimed).toBe(0); expect(sparse.vtt).toBe(plain.vtt);
  const drifted = captions([sentence], [words.map(w => ({ ...w, start: w.start + 7 }))]);
  expect(drifted.wordTimed).toBe(0);
  // An ASR time earlier than the word before it (a reordering under substitution) is no evidence.
  const reordered = cueRows(captions([sentence], [words.map((w, i) => i === 8 ? { ...w, start: 10.2 } : w)]).vtt);
  expect(reordered[1]!.start).toBeGreaterThan(13.4);
  // A line or cue never ends on an article, preposition or conjunction when another fitting split exists.
  const weak = new Set(["the", "of", "in", "and", "to", "a"]);
  const lines = cueRows(captions([{ text: "We keep the records of every owner in the association and the board reviews them each month before the meeting.", start: 0, end: 7 }]).vtt).flatMap(c => c.lines);
  expect(lines.filter(line => weak.has(line.split(" ").at(-1)!))).toEqual([]);
});

test("back-to-back one-word sentences share one cue instead of flashing", () => {
  const result = captions([{ text: "Measure.", start: 10, end: 10.4 }, { text: "Learn.", start: 10.5, end: 10.9 }, { text: "Ship.", start: 11, end: 11.4 }, { text: "That is the loop we run every week.", start: 13, end: 15 }]);
  // The merged cue keeps the last sentence's minimum display; it never reaches the next sentence.
  expect(cueRows(result.vtt).map(c => [c.start, c.end, c.lines.join(" ")])).toEqual([[10, 12.2, "Measure. Learn. Ship."], [13, 15, "That is the loop we run every week."]]);
  // A lone short sentence before a long hold stays on screen for the minimum, never past the next sentence.
  expect(cueRows(captions([{ text: "Approved.", start: 1, end: 1.4 }, { text: "Next.", start: 1.9, end: 3.5 }]).vtt)[0]).toMatchObject({ start: 1, end: 3.5 });
  expect(cueRows(captions([{ text: "Approved.", start: 1, end: 1.4 }, { text: "The next sentence runs long enough to stand alone.", start: 5, end: 8 }]).vtt)[0]).toMatchObject({ start: 1, end: 2.2 });
  // A rushed spoken tail picks a split whose cues each last the minimum, rather than a short cue the next sentence blocks.
  const text = "Owners approve the annual budget at the spring meeting, then the board files the signed copy with the county clerk.";
  const rushed = timed(text, [...text.matchAll(/\S+/g)].map((_, i) => i <= 9 ? i * 0.5 : 4.6 + (i - 9) * 0.08));
  const cues = cueRows(captions([{ text, start: 0, end: 5.5 }, { text: "Next one now.", start: 5.5, end: 7 }], [rushed]).vtt);
  expect(cues.map(c => c.lines.join(" ")).at(-1)).toBe("Next one now.");
  expect(Math.min(...cues.map(c => c.end - c.start))).toBeGreaterThanOrEqual(1.2);
  // A short sentence right after a full cue joins it while both fit two lines.
  expect(cueRows(captions([{ text: "We measure progress.", start: 0, end: 3 }, { text: "Ship.", start: 3.1, end: 3.5 }]).vtt).map(c => [c.start, c.end, c.lines.join(" ")])).toEqual([[0, 3.5, "We measure progress. Ship."]]);
  // When neither neighbour has room, the short cue appears early in the previous cue's tail rather than flashing.
  const full = "Reviewers compare each recorded decision with the cited policy source text today.";
  const early = cueRows(captions([{ text: full, start: 0, end: 3 }, { text: "Ship.", start: 3.1, end: 3.5 }, { text: full, start: 3.5, end: 6 }]).vtt);
  expect(early.map(c => [c.start, c.end, c.lines.length])).toEqual([[0, 2.3, 2], [2.3, 3.5, 1], [3.5, 6, 2]]);
  // It never takes the previous cue under the minimum; with no room at all it keeps what is left.
  const tight = cueRows(captions([{ text: full, start: 0, end: 1.5 }, { text: "Ship.", start: 1.6, end: 2 }, { text: full, start: 2, end: 5 }]).vtt);
  expect(tight.map(c => [c.start, c.end])).toEqual([[0, 1.2], [1.2, 2], [2, 5]]);
  // The video's last sentence may stay up past the narration, up to the measured total.
  expect(cueRows(captions([{ text: full, start: 0, end: 3 }, { text: "Ship.", start: 3.1, end: 3.5 }], [], 5).vtt).at(-1)).toMatchObject({ start: 3.1, end: 4.3 });
});

test("PR encoding tries quality before budgeting an oversized result", () => {
  expect(exportEncoding(undefined, 100_000_000, 287)).toEqual({ mode: "quality", crf: 19 });
  expect(exportEncoding(100_000_000, 100_000_000, 287)).toEqual({ mode: "done" });
  expect(exportEncoding(100_000_001, 100_000_000, 287)).toEqual({ mode: "budget", bitrate: 2520 });
  expect(exportEncoding(120_000_000, Infinity, 287)).toEqual({ mode: "done" });
  expect(() => exportEncoding(100_000_001, 100_000_000, 100_000)).toThrow("minimum");
  expect(exportProfile()).toEqual({ name: "master", width: 1920, height: 1080, maxBytes: Infinity });
  expect(exportProfile("pr")).toEqual({ name: "pr", width: 1280, height: 720, maxBytes: 100_000_000 });
  expect(exportProfile("drive").height).toBe(1080);
});

test("chapter render planner invalidates only changed sections, but every shared input", () => {
  const chapters = [{ id: "intro", title: "Intro", start: 0, end: 4 }, { id: "map", title: "Map", start: 4, end: 9 }];
  const files: [string, string][] = [["sections/intro.html", "a"], ["sections/map.html", "b"], ["kit/tokens.css", "c"], ["timeline.json", "d"], ["bun.lock", "e"], ["assets/map.png", "f"], ["index.html", "g"]];
  const cold = planChapterRenders(chapters, files, {});
  expect(cold.map(c => [c.frames, c.cached])).toEqual([[120, false], [150, false]]);
  const cache = Object.fromEntries(cold.map(c => [c.id, { source_key: c.source_key, artifact_valid: true }]));
  expect(planChapterRenders(chapters, [...files].reverse(), cache).every(c => c.cached)).toBe(true);
  expect(planChapterRenders(chapters, files.map(([p, h]) => [p, p === "sections/map.html" ? "edit" : h]), cache).map(c => c.cached)).toEqual([true, false]);
  for (const shared of ["kit/tokens.css", "timeline.json", "bun.lock", "assets/map.png", "index.html"]) {
    expect(planChapterRenders(chapters, files.map(([p, h]) => [p, p === shared ? "edit" : h]), cache).every(c => !c.cached)).toBe(true);
  }
  cache.intro!.artifact_valid = false;
  expect(planChapterRenders(chapters, files, cache).map(c => c.cached)).toEqual([false, true]);
  expect(() => planChapterRenders([{ ...chapters[0]!, end: 4.01 }], files, {})).toThrow("exact 30fps");
});

test("sentence cache keys on the exact spoken text and every pinned synthesis input", () => {
  expect(cacheKey("hello", "trevor")).toBe(hash(JSON.stringify(["hello", "trevor", 0.176715, model, modelRevision, voiceRevision, "ptts-0.7.1", 4242424242424242, "pause-v1", "pronounce-v2"])));
  expect(cacheKey("hello", "trevor")).not.toBe(cacheKey("goodbye", "trevor"));
  expect(cacheKey("hello", "trevor")).not.toBe(cacheKey("hello", "micah"));
  expect(cacheKey("HOA", "trevor", { HOA: "H O A" })).not.toBe(cacheKey("HOA", "trevor"));
  expect(cacheKey("HOA", "trevor", { HOA: "H O A" })).not.toBe(cacheKey("HOA", "trevor", { HOA: "aitch oh ay" }));
  // A lexicon change leaves sentences without the respelled token cached.
  expect(cacheKey("Homes share an HOA.", "trevor", { HOA: "H O A" })).toBe(cacheKey("Homes share an HOA.", "trevor", { HOA: "H O A", AI: "A I" }));
  expect(cacheKey("Our AI researcher.", "trevor", { AI: "AI" })).not.toBe(cacheKey("Our AI researcher.", "trevor", { AI: "A I" }));
});

test("worker pronunciation is exact, case-sensitive, non-cascading and preserves authored captions", async () => {
  const child = Bun.spawn([Bun.which("python3")!, "-c", `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("worker", sys.argv[1])
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
speak = worker.prepare_pronunciation({"HOA": "H O A", "HOAs": "H O A's", "AI": "HOA", "Recall at five": "recall at five"})
print(json.dumps([speak("An HOA, HOAs, no-HOA, HOA's; hoa XHOA HOA2 HOA_name AI Recall at five."),
                  worker.prepare_pronunciation({"HOA": "letters"})("HOAs HOA"),
                  worker.prepare_pronunciation({"HOA": "letters", "HOA candidates": "candidates"})("HOA candidates")]))
for bad in [None, [], {"HOA.": "letters"}, {"HOA" + chr(10): "letters"}, {"HOA": ""}, {"HOA": chr(10)}, {"HOA": chr(8232)}, {"HOA": 1}]:
    try:
        worker.prepare_pronunciation(bad)
    except ValueError:
        continue
    raise AssertionError(bad)
`, join(import.meta.dir, "narration-worker.py")], { stdout: "pipe", stderr: "pipe" });
  const output = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  // The TS cache key must respell exactly as the worker does.
  expect([spokenText("An HOA, HOAs, no-HOA, HOA's; hoa XHOA HOA2 HOA_name AI Recall at five.", { HOA: "H O A", HOAs: "H O A's", AI: "HOA", "Recall at five": "recall at five" }), spokenText("HOAs HOA", { HOA: "letters" }), spokenText("HOA candidates", { HOA: "letters", "HOA candidates": "candidates" })]).toEqual(JSON.parse(output));
  expect(JSON.parse(output)).toEqual(["An H O A, H O A's, no-H O A, H O A's; hoa XHOA HOA2 HOA_name HOA recall at five.", "HOAs letters", "candidates"]);
  const m = manifest(); m.pronounce = { HOA: "H O A" }; m.beats[0]!.narration = ["An HOA governs this home."];
  const timeline = buildTimeline(m, measured().map((beat, i) => i ? beat : { ...beat, sentences: [{ ...beat.sentences[0]!, text: m.beats[0]!.narration[0]! }] }));
  expect(timeline.beats[0]!.sentences[0]!.text).toBe("An HOA governs this home.");
  expect(captions(timeline.beats.flatMap(beat => beat.sentences)).srt).toContain("An HOA governs this home.");
});

test("worker measures real cached PCM WAVs, preserves gaps and validates cache format", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-wav-")), python = Bun.which("python3")!;
  try {
    const m = manifest();
    m.pronounce = { HOA: "H O A", AI: "A I" };
    m.beats[0]!.narration.push("A second measured sentence.");
    await writeFile(join(dir, "video.json"), JSON.stringify(m));
    await mkdir(join(dir, ".cache/sentences"), { recursive: true });
    const durations = [1.125, 4.125, 2.25];
    for (const [i, b] of m.beats.entries()) {
      for (const [j, text] of b.narration.entries()) {
        const frames = (j ? 0.5 : durations[i]!) * 24000, wav = Buffer.alloc(44 + frames * 2);
        wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(frames * 2, 40);
        await writeFile(join(dir, ".cache/sentences", `${cacheKey(text, m.voice, m.pronounce)}.wav`), wav);
      }
    }
    const child = Bun.spawn([python, join(import.meta.dir, "narration-worker.py"), "--project", dir, "--runtime", join(dir, "unused-runtime")], { stdout: "pipe", stderr: "pipe" });
    expect(await child.exited).toBe(0);
    const records = JSON.parse(await readFile(join(dir, ".cache/narration-measurements.json"), "utf8"));
    expect(records.cache_hits).toBe(4); expect(records.cache_misses).toBe(0);
    const timeline = buildTimeline(m, records.beats);
    expect(timeline.beats.map(b => b.duration)).toEqual([4, 5.2, 4]);
    expect(timeline.beats[0]!.sentences[1]!.start).toBe(1.825);
    expect(timeline.beats[0]!.sentences[1]!.end).toBe(2.325);
    expect(timeline.beats[1]!.sentences[0]!.start).toBe(4.35);
    expect(timeline.beats[1]!.sentences[0]!.end).toBe(8.475);
    expect(timeline.total_seconds).toBe(13.2);
    const combined = await readFile(join(dir, "audio/narration.wav"));
    expect(combined.readUInt32LE(40) / 2 / 24000).toBe(timeline.total_seconds);
    await writeFile(join(dir, ".cache/sentences", `${cacheKey(m.beats[0]!.narration[0]!, m.voice, m.pronounce)}.wav`), "invalid WAV");
    const bad = Bun.spawn([python, join(import.meta.dir, "narration-worker.py"), "--project", dir, "--runtime", join(dir, "unused-runtime")], { stdout: "pipe", stderr: "pipe" });
    expect(await bad.exited).toBe(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("process diagnostics preserve terminating signals and a bounded log tail", () => {
  const failure = processFailure("ffmpeg", null, "SIGTERM", "old\n" + Array.from({ length: 20 }, (_, i) => `\u001b[31merror ${i}\u001b[0m`).join("\r"));
  expect(failure.message).toBe("ffmpeg terminated by SIGTERM");
  expect(failure.details).toEqual({ exit_code: "unavailable", signal: "SIGTERM", log_tail: Array.from({ length: 20 }, (_, i) => `error ${i}`).join("\n") });
  expect(processFailure("python", 3, null, "").message).toBe("python exited 3");
  expect(processFailure("python", null, null, "").message).toBe("python terminated without an exit code or signal");
  expect(processFailure("python", 1, null, "x".repeat(5000)).details.log_tail).toHaveLength(4000);
});

test("capture failures surface the runner's own error line", () => {
  const log = "c17: recorded 1.567s, 1 marks\n298 |     throw new Error(scrub(...));\n                    ^\nerror: c12 act (failure still capture/failures/c12.png): waitForFunction: Timeout 30000ms exceeded.\nCall log:\n  - waiting for function\n      at capture (kit/capture.ts:298:15)\n\nBun v1.4.5 (macOS arm64)";
  expect(scriptError(log)).toBe("c12 act (failure still capture/failures/c12.png): waitForFunction: Timeout 30000ms exceeded.");
  expect(scriptError("Bun v1.4.5")).toBeUndefined();
});

test("render logs with media load failures are refused, clean logs pass", () => {
  const log = "[INFO] Compiled composition metadata {\"videoCount\":0}\n[Browser:HTTP404] GET http://localhost:56314/.cache/screen/a05-0-38c6.mp4 resource=media Not Found\n[FrameCapture:media_load_failed] video media failed to load before capture {\n[WARN] Render completed capture with correctness warnings {\"strictness\":\"best-effort\",\"warningCodes\":[\"media_load_failed\"]}\n";
  expect(renderWarnings(log)).toEqual([
    "[Browser:HTTP404] GET http://localhost:56314/.cache/screen/a05-0-38c6.mp4 resource=media Not Found",
    "[FrameCapture:media_load_failed] video media failed to load before capture {",
    "[WARN] Render completed capture with correctness warnings {\"strictness\":\"best-effort\",\"warningCodes\":[\"media_load_failed\"]}",
  ]);
  expect(renderWarnings("[INFO] Compiled composition metadata {\"videoCount\":0}\nRender complete\n")).toEqual([]);
});

test("frame check counts only tiles that diverge beyond codec noise", () => {
  const tiles = new Uint8Array(48 * 27).fill(2);
  expect(divergentTiles(tiles)).toBe(0);
  tiles.fill(46, 0, 40);
  expect(divergentTiles(tiles)).toBe(40);
});

test("frame check decodes the sampled frame itself, not the next one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-frame-"));
  try {
    // Frame n has luma 20n, so the decoded value names the frame.
    const video = join(dir, "frames.mp4");
    expect(Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "nullsrc=s=16x16:r=30:d=0.5,geq=lum='20*N':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", video]).exitCode).toBe(0);
    const luma = (seek: string) => Bun.spawnSync(["ffmpeg", "-v", "error", "-ss", seek, "-i", video, "-frames:v", "1", "-vf", "extractplanes=y,scale=1:1", "-f", "rawvideo", "-"]).stdout[0]!;
    // A millisecond-rounded sample (frame 2 = 0.067 s) seeks to frame 3; the integer-frame seek decodes frame 2.
    expect(luma("0.067")).toBeGreaterThan(55);
    for (const seconds of [0.067, 0.2, 5 / 30]) {
      const { frame, seek } = exportFrame(seconds);
      expect(Math.abs(luma(seek.toFixed(6)) - 20 * frame)).toBeLessThan(3);
    }
    const binary = join(dir, "node_modules/.bin/hyperframes");
    await mkdir(join(dir, "node_modules/.bin"), { recursive: true });
    // HyperFrames seeks at the supplied instant, but names --keep stills to 3 decimals
    // (snapshot's formatSnapshotTimestamp). A rounded-down instant shows the prior frame.
    await writeFile(binary, `#!/usr/bin/env bun
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const args = process.argv.slice(2), times = args[args.indexOf("--at") + 1].split(",").map(Number);
await writeFile("snapshot-times.json", JSON.stringify(times));
const output = args[args.indexOf("--output") + 1];
await mkdir(output, { recursive: true });
for (const time of times) {
  const frame = Math.floor(time * 30), seek = Math.max(0, (frame - .5) / 30);
  const file = join(output, "at-" + Number(time.toFixed(3)) + "s.png");
  const result = Bun.spawnSync(["ffmpeg", "-v", "error", "-ss", seek.toFixed(6), "-i", ${JSON.stringify(video)}, "-frames:v", "1", file]);
  if (result.exitCode) throw new Error(result.stderr.toString());
}
`);
    await chmod(binary, 0o755);
    const m = manifest(), timeline = buildTimeline(m, measured());
    m.beats = [{ ...m.beats[0]!, shots: [{ layout: "screen" }] }];
    timeline.beats = [{ ...timeline.beats[0]!, start: 0, duration: 4 / 30 }];
    expect(await verifyFrames(dir, m, timeline, video, { width: 16, height: 16 })).toEqual({ samples: 1, passed: true });
    expect(JSON.parse(await readFile(join(dir, "snapshot-times.json"), "utf8"))).toEqual([1 / 30]);
    expect(existsSync(join(dir, ".cache/export/frames/at-0.033s.png"))).toBe(true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("subprocess failure exposes only this invocation's output and signal in AXI", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-signal-"));
  try {
    const py = join(dir, "data/create-video/phonon/venv/bin/python");
    await mkdir(join(dir, ".cache"), { recursive: true }); await mkdir(join(py, ".."), { recursive: true });
    await writeFile(join(dir, "video.json"), JSON.stringify(manifest()));
    await writeFile(join(dir, ".cache/narration.log"), "previous invocation should not appear\n");
    await writeFile(py, "#!/bin/sh\nprintf 'current narrator diagnostic\\n' >&2\nkill -TERM $$\n"); await chmod(py, 0o755);
    const result = await invoke(["--project", dir, "narrate"], { XDG_DATA_HOME: join(dir, "data") });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("PROCESS_FAILED"); expect(result.stdout).toContain("terminated by SIGTERM");
    expect(result.stdout).toContain("current narrator diagnostic");
    expect(result.stdout).not.toContain("previous invocation should not appear");
    expect(result.stdout).not.toContain("exited null");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("watch chooses local activity first, otherwise the most active reachable host under five minutes", () => {
  expect(chooseWatchHost(30, [{ host: "mac", idle: 0 }])).toEqual({ host: null, reason: "local active" });
  expect(chooseWatchHost(600, [{ host: "mac", idle: 30 }])).toEqual({ host: "mac", reason: "remote active" });
  expect(chooseWatchHost(300, [{ host: "mac", idle: 45 }, { host: "work", idle: 10 }])).toEqual({ host: "work", reason: "remote active" });
  expect(chooseWatchHost(600, [{ host: "mac", idle: 300 }, { host: "work", idle: 900 }])).toEqual({ host: null, reason: "no active watch host" });
  expect(chooseWatchHost(600, [{ host: "mac", idle: null }, { host: "work", idle: null }])).toEqual({ host: null, reason: "no active watch host" });
  expect(chooseWatchHost(null, [{ host: "mac", idle: 15 }])).toEqual({ host: "mac", reason: "remote active" });
  expect(chooseWatchHost(600, [])).toEqual({ host: null, reason: "no watch hosts configured" });
});

test("watch routes verified exports without probing an active local host's peers and reports fallback idles", async () => {
  if (process.platform !== "darwin") return;
  const dir = await mkdtemp(join(tmpdir(), "create-video-watch-host-")), bin = join(dir, "bin"), calls = join(dir, "calls.jsonl");
  try {
    await mkdir(bin); await mkdir(join(dir, "config/create-video"), { recursive: true }); await mkdir(join(dir, "dist"));
    await writeFile(join(dir, "video.json"), JSON.stringify(manifest()));
    await writeFile(join(dir, "dist/demo-pr.mp4"), "verified export");
    await writeFile(join(dir, "dist/demo-pr-provenance.json"), JSON.stringify({ artifact_sha256: hash("verified export"), frame_check: { passed: true }, content_scan: { passed: true } }));
    for (const name of ["ioreg", "ssh", "rsync", "open", "osascript"]) {
      const fake = join(bin, name);
      await writeFile(fake, `#!${process.execPath}
import { appendFileSync } from "node:fs";
const name = ${JSON.stringify(name)}, args = process.argv.slice(2);
appendFileSync(process.env.WATCH_CALLS, JSON.stringify({name, args}) + "\\n");
if (name === "ioreg") console.log('"HIDIdleTime" = ' + Number(process.env.LOCAL_IDLE) * 1e9);
if (name === "ssh" && args[5].includes("ioreg")) {
  const idle = JSON.parse(process.env.REMOTE_IDLES)[args[4]];
  if (idle === null || idle === undefined) process.exit(1);
  console.log(idle);
}
`);
      await chmod(fake, 0o755);
    }
    const config = join(dir, "config/create-video/config.json");
    const scenarios = [
      { config: {}, local: 600, remotes: {}, remote: false, probes: 0 },
      { config: { watchHosts: ["mac"] }, local: 30, remotes: { mac: 0 }, remote: false, probes: 0 },
      { config: { watchHosts: ["mac", "work", "bad"] }, local: 600, remotes: { mac: 45, work: 10, bad: "garbage" }, remote: true, probes: 3 },
      { config: { watchHosts: ["mac", "work"] }, local: 600, remotes: { mac: 700, work: null }, remote: false, probes: 2 },
    ];
    for (const scenario of scenarios) {
      await writeFile(config, JSON.stringify(scenario.config)); await writeFile(calls, "");
      const env = { PATH: `${bin}:${process.env.PATH}`, XDG_CONFIG_HOME: join(dir, "config"), WATCH_CALLS: calls, LOCAL_IDLE: String(scenario.local), REMOTE_IDLES: JSON.stringify(scenario.remotes) };
      const result = await invoke(["--project", dir, "watch", "--profile", "pr", "--player", "quicktime"], env);
      expect(result.code).toBe(0); expect(result.stdout).toContain("opened");
      const commands = (await readFile(calls, "utf8")).trim().split("\n").map(line => JSON.parse(line) as { name: string; args: string[] });
      expect(commands.filter(call => call.name === "ssh" && call.args[5]!.includes("ioreg")).length).toBe(scenario.probes);
      if (scenario.remote) {
        const remote = commands.filter(call => call.name === "ssh" && !call.args[5]!.includes("ioreg")).map(call => call.args.slice(4));
        expect(remote[0]).toEqual(["work", "mkdir -p ~/Movies/create-video"]);
        // A re-export replaces the file; close QuickTime's stale window before reopening it.
        expect(remote[1]![0]).toBe("work");
        expect(remote[1]![1]).toStartWith("'osascript'");
        expect(remote[1]![1]).toContain('ends with "/Movies/create-video/demo-pr.mp4" then close d');
        expect(remote[1]![1]).toEndWith("&& open -a 'QuickTime Player' ~/Movies/create-video/demo-pr.mp4");
        expect(remote).toHaveLength(2);
        expect(commands.find(call => call.name === "rsync")!.args).toEqual(["-e", "ssh -o BatchMode=yes -o ConnectTimeout=5", join(dir, "dist/demo-pr.mp4"), "work:~/Movies/create-video/demo-pr.mp4"]);
        expect(commands.some(call => call.name === "open")).toBe(false);
        expect(result.stdout).toContain("work"); expect(result.stdout).toContain("~/Movies/create-video/demo-pr.mp4");
      } else {
        expect(commands.at(-1)).toEqual({ name: "open", args: ["-a", "QuickTime Player", join(dir, "dist/demo-pr.mp4")] });
        expect(commands.at(-2)!.name).toBe("osascript");
        expect(commands.at(-2)!.args.join(" ")).toContain(`ends with "${join(dir, "dist/demo-pr.mp4")}" then close d`);
        expect(commands.some(call => call.name === "rsync")).toBe(false);
        if (scenario.probes) {
          expect(result.stdout).toContain("no active watch host");
          expect(result.stdout).toContain("mac: 700s"); expect(result.stdout).toContain("work: unreachable");
        }
      }
      // This exact export must remain gated before any HID probe, SSH, copy or player launch.
      await writeFile(join(dir, "dist/demo-pr.mp4"), "changed bytes"); await writeFile(calls, "");
      const unverified = await invoke(["--project", dir, "watch", "--profile", "pr"], env);
      expect(unverified.stdout).toContain("EXPORT_UNVERIFIED"); expect(await readFile(calls, "utf8")).toBe("");
      await writeFile(join(dir, "dist/demo-pr.mp4"), "verified export");
    }
    await writeFile(config, JSON.stringify({ watchHosts: ["-oProxyCommand=bad"] })); await writeFile(calls, "");
    const invalid = await invoke(["--project", dir, "watch", "--profile", "pr", "--player", "quicktime"], { PATH: `${bin}:${process.env.PATH}`, XDG_CONFIG_HOME: join(dir, "config"), WATCH_CALLS: calls, LOCAL_IDLE: "600", REMOTE_IDLES: "{}" });
    expect(invalid.code).toBe(2); expect(invalid.stdout).toContain("INVALID_CONFIG"); expect(await readFile(calls, "utf8")).toBe("");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("watch opens the review page beside the verified MP4, locally or on the active host", async () => {
  if (process.platform !== "darwin") return;
  const dir = await mkdtemp(join(tmpdir(), "create-video-watch-page-")), bin = join(dir, "bin"), calls = join(dir, "calls.jsonl"), page = join(dir, "dist/demo-pr-review.html");
  let reviewUrl = "";
  try {
    await mkdir(bin); await mkdir(join(dir, "config/create-video"), { recursive: true }); await mkdir(join(dir, "dist"));
    const m = manifest();
    await writeFile(join(dir, "video.json"), JSON.stringify(m));
    await writeFile(join(dir, "timeline.json"), JSON.stringify(buildTimeline(m, measured())));
    await writeFile(join(dir, "dist/demo-pr.mp4"), "verified export");
    await writeFile(join(dir, "dist/demo-pr.vtt"), "WEBVTT\n\n00:00:00.150 --> 00:00:02.150\nA synthetic example.\n");
    await writeFile(join(dir, "dist/demo-pr-provenance.json"), JSON.stringify({ artifact_sha256: hash("verified export"), frame_check: { passed: true }, content_scan: { passed: true }, timeline_sha256: hash(await readFile(join(dir, "timeline.json"))) }));
    for (const name of ["ioreg", "ssh", "rsync", "open", "osascript"]) {
      await writeFile(join(bin, name), `#!${process.execPath}
import { appendFileSync } from "node:fs";
const name = ${JSON.stringify(name)}, args = process.argv.slice(2);
appendFileSync(process.env.WATCH_CALLS, JSON.stringify({name, args}) + "\\n");
if (name === "ioreg") console.log('"HIDIdleTime" = ' + Number(process.env.LOCAL_IDLE) * 1e9);
if (name === "ssh" && args[5].includes("ioreg")) console.log(JSON.parse(process.env.REMOTE_IDLES)[args[4]]);
`);
      await chmod(join(bin, name), 0o755);
    }
    const watch = async (config: object, remotes: object) => {
      await writeFile(join(dir, "config/create-video/config.json"), JSON.stringify(config)); await writeFile(calls, "");
      const result = await invoke(["--project", dir, "watch", "--profile", "pr"], { PATH: `${bin}:${process.env.PATH}`, XDG_CONFIG_HOME: join(dir, "config"), WATCH_CALLS: calls, LOCAL_IDLE: "600", REMOTE_IDLES: JSON.stringify(remotes) });
      const text = await readFile(calls, "utf8");
      return { result, commands: text.trim() ? text.trim().split("\n").map(line => JSON.parse(line) as { name: string; args: string[] }) : [] };
    };
    const local = await watch({}, {});
    expect(local.result.code).toBe(0);
    reviewUrl = local.result.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+\/review\.html/)?.[0] ?? "";
    expect(reviewUrl).not.toBe("");
    expect(local.commands).toEqual([{ name: "open", args: [reviewUrl] }]);
    expect((await fetch(reviewUrl)).status).toBe(200);
    const html = await readFile(page, "utf8");
    expect(html).toContain('src="demo-pr.mp4"'); expect(html).toContain("Show one card."); expect(html).toContain("A synthetic example.");
    const remote = await watch({ watchHosts: ["work"] }, { work: 10 });
    expect(remote.commands.find(call => call.name === "rsync")!.args).toEqual(["-e", "ssh -o BatchMode=yes -o ConnectTimeout=5", join(dir, "dist/demo-pr.mp4"), page, "work:~/Movies/create-video/"]);
    expect(remote.commands.at(-1)).toEqual({ name: "ssh", args: ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "work", "open ~/Movies/create-video/demo-pr-review.html"] });
    expect(remote.commands.some(call => call.name === "open")).toBe(false);
    // A re-narrated timeline would label moments with the wrong beats: refused before any copy or launch.
    await writeFile(join(dir, "timeline.json"), "{}");
    const stale = await watch({}, {});
    expect(stale.result.stdout).toContain("EXPORT_UNVERIFIED"); expect(stale.commands).toEqual([]);
    expect(parseArgs(["watch", "--player", "quicktime"]).flags.player).toBe("quicktime");
    expect(() => parseArgs(["watch", "--player", "vlc"])).toThrow("page|quicktime");
  } finally {
    if (reviewUrl) await fetch(new URL("./close", reviewUrl), { method: "POST", headers: { Origin: new URL(reviewUrl).origin } });
    await rm(dir, { recursive: true, force: true });
  }
});

test("off-macOS watch prepares a verified manual handoff without launching or contacting hosts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-watch-manual-")), page = join(dir, "dist/demo-pr-review.html");
  let reviewUrl = "";
  try {
    await mkdir(join(dir, "dist"));
    const m = manifest(), timeline = JSON.stringify(buildTimeline(m, measured()));
    await writeFile(join(dir, "video.json"), JSON.stringify(m));
    await writeFile(join(dir, "timeline.json"), timeline);
    await writeFile(join(dir, "dist/demo-pr.mp4"), "verified export");
    await writeFile(join(dir, "dist/demo-pr.vtt"), "WEBVTT\n");
    const provenance = { artifact_sha256: hash("verified export"), frame_check: { passed: true }, content_scan: { passed: true }, timeline_sha256: hash(timeline) };
    await writeFile(join(dir, "dist/demo-pr-provenance.json"), JSON.stringify(provenance));
    // Exercise the real CLI branch on every CI host; permit only the local review transport.
    const preload = join(dir, "platform.ts");
    await writeFile(preload, `import { syncBuiltinESMExports } from "node:module";
import childProcess from "node:child_process";
Object.defineProperty(process, "platform", { value: "linux" });
const spawn = childProcess.spawn;
childProcess.spawn = (command, args, options) => {
  if (!args[0]?.endsWith("/review-server.ts")) throw new Error("manual review must not launch a player or probe hosts");
  return spawn(command, args, options);
};
syncBuiltinESMExports();`);
    const run = async (args: string[] = []) => {
      const child = Bun.spawn([process.execPath, "--preload", preload, cli, "--project", dir, "watch", "--profile", "pr", ...args], { env: { ...process.env, XDG_CONFIG_HOME: join(dir, "invalid-config"), XDG_STATE_HOME: join(dir, "state") }, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { stdout, stderr, code };
    };
    // An unreadable macOS routing config must not matter to a manual handoff.
    await mkdir(join(dir, "invalid-config/create-video"), { recursive: true });
    await writeFile(join(dir, "invalid-config/create-video/config.json"), "invalid");
    const result = await run();
    expect(result.code).toBe(0); expect(result.stderr).toBe("");
    expect(result.stdout).toContain(page); expect(result.stdout).toContain(join(dir, "dist/demo-pr.mp4"));
    expect(result.stdout).toContain("Open the loopback URL"); expect(result.stdout).toContain("Watch and listen");
    reviewUrl = result.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+\/review\.html/)?.[0] ?? "";
    expect(reviewUrl).not.toBe("");
    expect((await fetch(reviewUrl)).status).toBe(200);
    expect(result.stdout).toContain("approval pending");
    const html = await readFile(page, "utf8");
    expect(html).toContain('src="demo-pr.mp4"'); expect(html).toContain("A synthetic example.");
    await rm(page);
    const quicktime = await run(["--player", "quicktime"]);
    expect(quicktime.code).toBe(0); expect(quicktime.stdout).toContain(join(dir, "dist/demo-pr.mp4"));
    expect(existsSync(page)).toBe(false);
    await writeFile(join(dir, "timeline.json"), "{}");
    expect((await run()).stdout).toContain("EXPORT_UNVERIFIED");
    await writeFile(join(dir, "dist/demo-pr.mp4"), "tampered");
    expect((await run(["--player", "quicktime"])).stdout).toContain("EXPORT_UNVERIFIED");
  } finally {
    if (reviewUrl) await fetch(new URL("./close", reviewUrl), { method: "POST", headers: { Origin: new URL(reviewUrl).origin } });
    await rm(dir, { recursive: true, force: true });
  }
});

test("watch validates profile and refuses missing exports without launching a player", async () => {
  expect(parseArgs(["watch", "--profile", "drive"]).command).toBe("watch");
  expect(() => parseArgs(["watch", "--profile", "bogus"])).toThrow("profile must be");
  expect(() => parseArgs(["watch", "extra"])).toThrow("arguments");
  const dir = await mkdtemp(join(tmpdir(), "create-video-watch-"));
  try {
    await writeFile(join(dir, "video.json"), JSON.stringify(manifest()));
    const result = await invoke(["--project", dir, "watch", "--profile", "pr"]);
    expect(result.code).toBe(1); expect(result.stdout).toContain("EXPORT_MISSING"); expect(result.stdout).toContain("export --profile pr");
    // An export without a passing frame check for its exact bytes never opens.
    await mkdir(join(dir, "dist"), { recursive: true });
    await writeFile(join(dir, "dist/demo-pr.mp4"), "blank export");
    await writeFile(join(dir, "dist/demo-pr-provenance.json"), JSON.stringify({ artifact_sha256: "stale", frame_check: { samples: 3, passed: true }, content_scan: { passed: true } }));
    const unverified = await invoke(["--project", dir, "watch", "--profile", "pr"]);
    expect(unverified.code).toBe(1); expect(unverified.stdout).toContain("EXPORT_UNVERIFIED");
    // Matching bytes and frames are not enough: an export without a passing content scan never opens.
    await writeFile(join(dir, "dist/demo-pr-provenance.json"), JSON.stringify({ artifact_sha256: hash("blank export"), frame_check: { samples: 3, passed: true } }));
    const unscanned = await invoke(["--project", dir, "watch", "--profile", "pr"]);
    expect(unscanned.code).toBe(1); expect(unscanned.stdout).toContain("EXPORT_UNVERIFIED");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("check reports independent prerequisites and explicit shared setup without installing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-check-"));
  try {
    // Outside a project, HyperFrames is per-project: no issue, no install hint, nothing written.
    const outside = await invoke(["--project", dir, "check"], { PATH: "", XDG_DATA_HOME: join(dir, "data"), HYPERFRAMES_WHISPER_PATH: undefined });
    expect(outside.stdout).toContain("HyperFrames + Chrome: per project");
    expect(outside.stdout).not.toContain("bun install --frozen-lockfile");
    expect(existsSync(join(dir, ".cache"))).toBe(false);
    await writeFile(join(dir, "video.json"), JSON.stringify(manifest()));
    const result = await invoke(["--project", dir, "check"], { PATH: "", HOME: dir, XDG_DATA_HOME: join(dir, "data"), HYPERFRAMES_WHISPER_PATH: undefined, HYPERFRAMES_CACHE_DIR: undefined });
    expect(result.code).toBe(1);
    for (const item of ["bun", "node", "ffmpeg", "ffprobe", "HyperFrames + Chrome", "bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure", "Phonon", "Whisper (audio audit)", "uv venv --python 3.12", "ptts==0.7.1", "--setup", "nice -n 10 cmake", "-j 4", join(dir, "data/create-video/whisper/build/bin/whisper-cli")]) expect(result.stdout).toContain(item);
    // pronounce test needs the model before any audit has downloaded it; check names the pinned, verified download.
    expect(result.stdout).toContain("Whisper small.en model (pronounce test, audio audit)");
    expect(result.stdout).toContain(`c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d  ${join(dir, ".cache/hyperframes/whisper/models/ggml-small.en.bin.part")}`);
    expect(existsSync(join(dir, "data"))).toBe(false);
    // HyperFrames' own cache override moves the model it transcribes with, so check and pronounce follow it.
    const moved = await invoke(["--project", dir, "check"], { PATH: "", HOME: dir, XDG_DATA_HOME: join(dir, "data"), HYPERFRAMES_WHISPER_PATH: undefined, HYPERFRAMES_CACHE_DIR: join(dir, "hf") });
    expect(moved.stdout).toContain(`c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d  ${join(dir, "hf/whisper/models/ggml-small.en.bin.part")}`);
    expect(moved.stdout).not.toContain(join(dir, ".cache/hyperframes"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Whisper setup is shared, bounded and skips an existing executable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-whisper-"));
  try {
    const runtime = whisperRuntime(join(dir, "data"), "", "/tmp/example-home");
    expect(runtime.binary).toBe(join(dir, "data/create-video/whisper/build/bin/whisper-cli"));
    expect(whisperRuntime("", "", "/tmp/example-home").binary).toBe("/tmp/example-home/.local/share/create-video/whisper/build/bin/whisper-cli");
    expect(runtime.setup).toContain("--branch v1.9.5");
    expect(runtime.setup).toContain("nice -n 10 cmake --build");
    expect(runtime.setup).toContain("--target whisper-cli -j 4");
    expect(runtime.setup).not.toContain(".cache/whisper");
    await mkdir(join(runtime.binary, ".."), { recursive: true });
    await writeFile(runtime.binary, "#!/bin/sh\nexit 0\n"); await chmod(runtime.binary, 0o755);
    const child = Bun.spawn(["/bin/sh", "-c", runtime.setup], { env: { PATH: "" }, stdout: "pipe", stderr: "pipe" });
    expect(await child.exited).toBe(0);
    const result = await invoke(["--project", dir, "check"], { PATH: "", XDG_DATA_HOME: join(dir, "missing"), HYPERFRAMES_WHISPER_PATH: runtime.binary });
    expect(result.stdout).not.toContain("Whisper (audio audit)");
    expect(existsSync(join(dir, "missing"))).toBe(false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("audio audit uses the shared binary, honors overrides and fails closed when absent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-audit-runtime-"));
  const data = join(dir, "data"), runtime = whisperRuntime(data, ""), output = join(dir, "transcript.json"), observed = join(dir, "runtime.txt");
  const previousData = process.env.XDG_DATA_HOME, previousOverride = process.env.HYPERFRAMES_WHISPER_PATH;
  try {
    process.env.XDG_DATA_HOME = data; delete process.env.HYPERFRAMES_WHISPER_PATH;
    const binary = join(dir, "node_modules/.bin/hyperframes");
    await mkdir(join(binary, ".."), { recursive: true });
    await writeFile(output, JSON.stringify([{ text: "A", start: 0.35, end: 0.5 }, { text: "book.", start: 0.5, end: 0.8 }]));
    await writeFile(binary, `#!/bin/sh\nprintf '%s' "$HYPERFRAMES_WHISPER_PATH" > ${JSON.stringify(observed)}\nprintf '%s' '${JSON.stringify({ ok: true, transcriptPath: output })}'\n`);
    await chmod(binary, 0o755);
    await mkdir(join(dir, "audio")); await writeFile(join(dir, "audio/narration.wav"), "narration pcm");
    const m = { ...manifest(), chapters: [{ id: "intro", title: "Intro" }], beats: [{ id: "a01", chapter: "intro", narration: ["A book."], storyboard: "A book." }] };
    const timeline = buildTimeline(m, [{ id: "a01", duration: 4, sentences: [{ text: "A book.", start: 0.35, end: 0.8 }] }]);
    await expect(auditProject(dir, m, timeline)).rejects.toMatchObject({ code: "ASR_UNAVAILABLE", exit: 2, details: { setup: runtime.setup } });
    expect(existsSync(data)).toBe(false); expect(existsSync(observed)).toBe(false);
    await mkdir(join(runtime.binary, ".."), { recursive: true }); await writeFile(runtime.binary, "");
    expect((await auditProject(dir, m, timeline)).findings).toEqual([]);
    // Export reads these caption word times only while the narration digest matches.
    expect(JSON.parse(await readFile(join(dir, ".cache/audio-audit/word-times.json"), "utf8"))).toMatchObject({ narration_sha256: hash("narration pcm"), sentences: [{ beat: "a01", sentence: 1, text: "A book.", words: [{ from: 0, to: 1, start: 0.35, end: 0.5 }, { from: 2, to: 6, start: 0.5, end: 0.8 }] }] });
    expect(await readFile(observed, "utf8")).toBe(runtime.binary);
    const override = join(dir, "custom-whisper"); await writeFile(override, "");
    process.env.HYPERFRAMES_WHISPER_PATH = override;
    expect((await auditProject(dir, m, timeline)).findings).toEqual([]);
    expect(await readFile(observed, "utf8")).toBe(override);
    process.env.HYPERFRAMES_WHISPER_PATH = join(dir, "missing-override");
    await expect(auditProject(dir, m, timeline)).rejects.toMatchObject({ code: "ASR_UNAVAILABLE", exit: 2 });
  } finally {
    if (previousData === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = previousData;
    if (previousOverride === undefined) delete process.env.HYPERFRAMES_WHISPER_PATH; else process.env.HYPERFRAMES_WHISPER_PATH = previousOverride;
    await rm(dir, { recursive: true, force: true });
  }
});

test("check reads the producer's required doctor checks, not its optional-tool aggregate", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-doctor-"));
  try {
    await writeFile(join(dir, "video.json"), JSON.stringify(manifest()));
    const binary = join(dir, "node_modules/.bin/hyperframes");
    await mkdir(join(binary, ".."), { recursive: true });
    const report = { ok: false, checks: [{ name: "Node.js", ok: true }, { name: "FFmpeg", ok: true }, { name: "FFprobe", ok: true }, { name: "Chrome", ok: false, hint: "hyperframes browser ensure" }] };
    await writeFile(binary, `#!/bin/sh\nif [ "$1" = doctor ]; then\nprintf '%s\\n' '${JSON.stringify(report)}'\nelse\nprintf '%s\\n' '${process.execPath}'\nfi\n`);
    await chmod(binary, 0o755);
    const result = await invoke(["--project", dir, "check"], { XDG_DATA_HOME: join(dir, "data") });
    expect(result.code).toBe(1); expect(result.stdout).toContain("HyperFrames Chrome");
    expect(result.stdout).toContain("bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure");
    expect(JSON.parse(await readFile(join(dir, ".cache/doctor.json"), "utf8")).checks).toEqual(report.checks);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("new accepts an empty destination and unknown flags create nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-new-"));
  try {
    const bad = await invoke(["new", "demo", "--dir", join(dir, "uncreated"), "--unknown", "value"]);
    expect(bad.code).toBe(2); expect(JSON.parse(bad.stdout).error.code).toBe("UNKNOWN_FLAG");
    expect(existsSync(join(dir, "uncreated"))).toBe(false);
    const good = await invoke(["new", "demo", "--dir", dir, "--voice", "spencer", "--title", "A title"]);
    expect(good.code).toBe(0);
    expect(good.stdout).toContain("bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure");
    expect(good.stdout).toContain("verified_initialisms: HOA, HOAs, AI, ID, API, SQL, LLM");
    expect(good.stdout).toContain('missing_initialisms: (none)');
    const checked = await invoke(["--project", dir, "check"], { PATH: "", XDG_DATA_HOME: join(dir, "data") });
    expect(checked.stdout).toContain("pronunciation: spencer");
    expect(checked.stdout).toContain("verified: HOA, HOAs, AI, ID, API, SQL, LLM");
    const m = validateManifest(JSON.parse(await readFile(join(dir, "video.json"), "utf8")));
    expect(m.id).toBe("demo"); expect(m.voice).toBe("spencer"); expect(m.title).toBe("A title");
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
    expect((await invoke(["new", "demo", "--dir", dir])).code).toBe(2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("kit reports skill-owned files that drifted and refresh restores them with a backup", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-kit-"));
  try {
    expect((await invoke(["new", "demo", "--dir", dir])).code).toBe(0);
    expect((await invoke(["--project", dir, "kit"])).stdout).toContain("kit: current");
    await writeFile(join(dir, "kit/layouts.js"), "// hand edit\n");
    await rm(join(dir, "kit/motion.js"));
    await writeFile(join(dir, "video.json.note"), "project-owned\n");
    const stale = await invoke(["--project", dir, "kit"]);
    expect(stale.code).toBe(0);
    expect(stale.stdout).toContain("kit: stale");
    expect(stale.stdout).toContain("kit/layouts.js, kit/motion.js");
    expect((await invoke(["--project", dir, "kit", "bogus"])).code).toBe(2);
    const refreshed = await invoke(["--project", dir, "kit", "refresh"]);
    expect(refreshed.code).toBe(0);
    const backup = refreshed.stdout.match(/backup: (\S+)/)![1]!;
    expect(await readFile(join(backup, "kit/layouts.js"), "utf8")).toBe("// hand edit\n");
    expect(existsSync(join(backup, "kit/motion.js"))).toBe(false);
    expect(await readFile(join(dir, "kit/layouts.js"), "utf8")).toBe(await readFile(join(import.meta.dir, "templates/project/kit/layouts.js"), "utf8"));
    expect(existsSync(join(dir, "kit/motion.js"))).toBe(true);
    expect(await readFile(join(dir, "video.json.note"), "utf8")).toBe("project-owned\n");
    expect((await invoke(["--project", dir, "kit"])).stdout).toContain("kit: current");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("new --example copies the complete catalog and preserves explicit overrides", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-example-"));
  try {
    const source = JSON.parse(await readFile(join(import.meta.dir, "templates/examples/catalog.video.json"), "utf8"));
    const result = await invoke(["new", "demo", "--dir", join(dir, "default"), "--example"]);
    expect(result.code).toBe(0);
    const copied = JSON.parse(await readFile(join(dir, "default/video.json"), "utf8"));
    expect(copied).toEqual({ ...source, id: "demo" });
    expect(new Set(copied.beats.flatMap((beat: { shots: { layout: string }[] }) => beat.shots.map(shot => shot.layout)))).toEqual(new Set(["title", "entities", "pipeline", "board", "stat", "bars", "code", "conflict", "ranked", "regions", "compare"]));
    const overridden = await invoke(["new", "renamed", "--dir", join(dir, "override"), "--example", "--title", "Another title", "--voice", "micah"]);
    expect(overridden.code).toBe(0);
    const m = JSON.parse(await readFile(join(dir, "override/video.json"), "utf8"));
    expect(m).toEqual({ ...source, id: "renamed", title: "Another title", voice: "micah" });
    expect(existsSync(join(dir, "default/node_modules"))).toBe(false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("new uses local video home with explicit directory precedence", async () => {
  expect(projectDirectory("demo")).toBe(join(homedir(), "Videos/explainers/demo"));
  expect(projectDirectory("demo", undefined, undefined, "/tmp/example-home")).toBe("/tmp/example-home/Videos/explainers/demo");
  expect(projectDirectory("demo", undefined, "/local/videos")).toBe("/local/videos/demo");
  expect(projectDirectory("demo", "/explicit/project", "/local/videos")).toBe("/explicit/project");
  const dir = await mkdtemp(join(tmpdir(), "create-video-home-"));
  try {
    const result = await invoke(["new", "demo"], { CREATE_VIDEO_HOME: dir });
    expect(result.code).toBe(0); expect(result.stdout).toContain(`project: ${join(dir, "demo")}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("new refuses git work trees, nonexistent parents and symlinks before writing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-git-"));
  try {
    const repo = join(dir, "repo");
    expect(Bun.spawnSync(["git", "init", "--quiet", repo], { stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);
    const alias = join(dir, "repo-link"); await symlink(repo, alias, "dir");
    for (const dest of [join(repo, "nested/video"), join(alias, "video"), repo]) {
      const result = await invoke(["new", "demo", "--dir", dest]);
      expect(result.code).toBe(2);
      const error = JSON.parse(result.stdout).error;
      expect(error.code).toBe("IN_GIT_REPO"); expect(error.details.next).toContain(join(homedir(), "Videos/explainers/demo"));
      expect(existsSync(join(dest, "video.json"))).toBe(false);
    }
    expect(existsSync(join(repo, "nested"))).toBe(false);
    const unavailable = await invoke(["new", "demo", "--dir", join(dir, "unverified")], { PATH: "" });
    expect(unavailable.code).toBe(1); expect(JSON.parse(unavailable.stdout).error.code).toBe("GIT_CHECK_FAILED");
    expect(existsSync(join(dir, "unverified"))).toBe(false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("synthesized WAVs trim pauses and append frame-rounded holds without changing sentences or cache keys", async () => {
  const dir = await mkdtemp(join(tmpdir(), "create-video-pauses-"));
  const python = Bun.which("python3")!;
  try {
    const script = `
import importlib.util, json, math, sys, types
from pathlib import Path
import numpy as np
spec = importlib.util.spec_from_file_location("narrator", sys.argv[1])
worker = importlib.util.module_from_spec(spec); spec.loader.exec_module(worker)
root = Path(sys.argv[2]); rate = worker.RATE
speech = np.full(rate // 5, 0.25, dtype=np.float32)
signal = np.concatenate((np.zeros(rate // 2, dtype=np.float32), speech, np.full(rate, 0.001, dtype=np.float32), speech, np.zeros(rate // 2, dtype=np.float32)))
worker.write_wav(root / "synthetic.wav", (signal * 32767).astype("<i2").tobytes())
class TTS:
    sample_rate = rate
    calls = 0
    def __init__(self, *args, **kwargs): pass
    def add_voice(self, *args): pass
    def synth(self, *args, **kwargs):
        TTS.calls += 1
        return signal
sys.modules["ptts"] = types.SimpleNamespace(TTS=TTS, set_num_threads=lambda _: None)
worker.check = lambda _: {"trevor": {"filename": "synthetic"}}
manifest = {"voice": "trevor", "beats": [
    {"id": "a01", "narration": ["A synthetic pause test."]},
    {"id": "a02", "narration": ["A synthetic pause test."] * 4},
]}
(root / "video.json").write_text(json.dumps(manifest))
worker.narrate(root, root / "runtime")
cached = list((root / ".cache/sentences").glob("*.wav"))
assert len(cached) == 1
pcm, frames = worker.read_wav(cached[0])
samples = np.frombuffer(pcm, dtype="<i2")
pad, cap = round(0.04 * rate), round(0.30 * rate)
expected = (speech * 32767).astype("<i2")
assert frames == 2 * pad + 2 * len(speech) + cap, (frames / rate, "expected 0.78 seconds")
assert np.array_equal(samples[pad:pad + len(speech)], expected), "first speech changed"
second = pad + len(speech) + cap
assert np.array_equal(samples[second:second + len(speech)], expected), "second speech changed"
assert np.max(np.abs(samples[pad + len(speech):second])) < 327.67, "internal gap is not quiet"
assert np.all(samples[:pad] == 0) and np.all(samples[-pad:] == 0), "edge pads changed"
measurements = json.loads((root / ".cache/narration-measurements.json").read_text())
assert measurements["beats"][0]["sentences"][0]["end"] == 0.35 + frames / rate
baseline = measurements["beats"]
# 0.78 s per cached sentence; 0.35 s leading, after each sentence, and extra trailing.
# Short beat: max(4, ceil((0.35 + 0.78 + 0.35 + 0.35) * 30) / 30) = 4.
# Long beat: ceil((0.35 + 4 * (0.78 + 0.35) + 0.35) * 30) / 30 = 157/30.
base_frames = [96000, 125600]
assert [b["duration"] for b in baseline] == [4, 157 / 30]
original_pcm = [worker.read_wav(root / "audio" / (b["id"] + ".wav"))[0] for b in baseline]
sentence_files = {p.name: p.read_bytes() for p in cached}
for hold, extra_frames in [(1.5, 36000), (1.51, 36800)]:
    for beat in manifest["beats"]:
        beat["hold"] = hold
    (root / "video.json").write_text(json.dumps(manifest))
    worker.narrate(root, root / "runtime")
    held = json.loads((root / ".cache/narration-measurements.json").read_text())
    assert held["cache_hits"] == 5 and held["cache_misses"] == 0
    assert TTS.calls == 1, "changing hold synthesized unchanged sentences"
    assert {p.name: p.read_bytes() for p in (root / ".cache/sentences").glob("*.wav")} == sentence_files
    for i, beat in enumerate(held["beats"]):
        pcm, frames = worker.read_wav(root / "audio" / (beat["id"] + ".wav"))
        assert frames == base_frames[i] + extra_frames
        assert beat["duration"] == frames / rate
        assert beat["sentences"] == baseline[i]["sentences"], "hold changed sentence cues"
        assert pcm == original_pcm[i] + bytes(extra_frames * 2), "hold must append silence"
    combined, frames = worker.read_wav(root / "audio/narration.wav")
    assert frames == sum(base_frames) + 2 * extra_frames
    assert held["total_seconds"] == frames / rate
    assert combined == b"".join(worker.read_wav(root / "audio" / (b["id"] + ".wav"))[0] for b in held["beats"])
for invalid in [0, -1, 8.01, "1.5", None, True, math.nan, math.inf]:
    manifest["beats"][0]["hold"] = invalid
    (root / "video.json").write_text(json.dumps(manifest))
    try:
        worker.narrate(root, root / "runtime")
        raise AssertionError("invalid hold accepted")
    except ValueError as error:
        assert str(error) == "beats.a01.hold must be finite seconds with 0 < hold <= 8"
`;
    const result = Bun.spawnSync([python, "-c", script, join(import.meta.dir, "narration-worker.py"), dir], { stdout: "pipe", stderr: "pipe", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("loudness accepts the final pass within 0.5 LU of -16 LUFS and never above -1.5 dBTP", async () => {
  const { loudnessMet } = await import("./video-logic.ts");
  expect(loudnessMet(-16.46, -1.58)).toBe(true);
  expect(loudnessMet(-15.5, -1.5)).toBe(true);
  expect(loudnessMet(-16.51, -2)).toBe(false);
  expect(loudnessMet(-15.49, -2)).toBe(false);
  expect(loudnessMet(-16, -1.49)).toBe(false);
  expect(loudnessMet(Number.NaN, -2)).toBe(false);
});

test("watch closes a stale QuickTime document for the same file and refuses unsafe paths", async () => {
  const { quickTimeCloseScript } = await import("./video-logic.ts");
  const script = quickTimeCloseScript("/Movies/create-video/demo-drive.mp4").join(" ");
  expect(script).toContain('ends with "/Movies/create-video/demo-drive.mp4" then close d');
  expect(script).toContain('if application "QuickTime Player" is running then');
  expect(() => quickTimeCloseScript("/x\" then do shell script \"rm")).toThrow("unsafe");
  expect(() => quickTimeCloseScript("/tmp/it's.mp4")).toThrow("unsafe");
});
