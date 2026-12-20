#!/usr/bin/env bun
/** Local HyperFrames compositions, measured Phonon narration and verified exports. */
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync, openSync, closeSync, fstatSync, readSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { renderAxiScalar, renderAxiRows, renderAxiError } from "./axi-output.ts";
import { VideoError, buildTimeline, captions, chapterMetadata, cheatSheetContent, chooseWatchHost, divergentTiles, exportEncoding, exportFrame, exportProfile, hash, loudnessMet, loudnessTarget, model, modelRevision, parseArgs, phononDirectory, planChapterRenders, processFailure, quickTimeCloseScript, renderWarnings, scriptError, projectDirectory, stamp, storyboardSamples, storyboardTime, validateManifest, validateVoice, voiceRevision, voices, whisperRuntime, type Manifest, type MeasuredBeat, type Timeline, type WordTime } from "./video-logic.ts"
import { auditProject, lintProject, narrationAuditMessage, rushedTails } from "./lint.ts";
import { compose, validateScript } from "./compose.ts";
import { feedback, captureFailure } from "./feedback.ts";
import { scanExport, scanLimits } from "./content-scan.ts";
import { declaredChanges, reviewPage, type ReviewData } from "./review-page.ts";
import { runReviewCli } from "./review-outbox.ts";
import { commonInitialismReadiness, pronounceCommand, projectPronunciations, projectPronunciationRules, pronunciationSignature } from "./pronounce.ts";
import { localRemovals } from "./cleanup.ts";
import { longSentences } from "./video-logic.ts";

const TOOL = "create-video", ROOT = import.meta.dir;
const runtime = phononDirectory(process.env.XDG_DATA_HOME), python = join(runtime, "venv/bin/python");
const worker = join(ROOT, "narration-worker.py");
const setup = `uv venv --python 3.12 ${JSON.stringify(join(runtime, "venv"))} && uv pip install --python ${JSON.stringify(python)} 'ptts==0.7.1' numpy && ${JSON.stringify(python)} ${JSON.stringify(worker)} --runtime ${JSON.stringify(runtime)} --setup`;
const envFor = (root: string) => ({ ...process.env, DO_NOT_TRACK: "1", HYPERFRAMES_NO_TELEMETRY: "1", HYPERFRAMES_NO_UPDATE_CHECK: "1", HYPERFRAMES_SKIP_SKILLS: "1", PYTHONDONTWRITEBYTECODE: "1", TMPDIR: join(root, ".cache/tmp") });
function scalar(label: string, value: string | number, details: Record<string, string | number | boolean> = {}, commands: string[] = []) {
  console.log(renderAxiScalar({ label, value, details: { ...details, ...Object.fromEntries(commands.map((command, i) => [`help[${i + 1}]`, `${TOOL} ${command}`])) } }));
}
async function json(path: string): Promise<unknown> { return JSON.parse(await readFile(path, "utf8")); }
async function save(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n");
  await rename(temp, path);
}
async function digest(path: string) { return hash(await readFile(path)); }
type SkillConfig = { watchHosts?: string[] };
const configPath = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "create-video/config.json");
async function skillConfig(): Promise<SkillConfig> {
  const path = configPath();
  const config = existsSync(path) ? object(await json(path)) : {};
  if (config.watchHosts !== undefined && (!Array.isArray(config.watchHosts) || config.watchHosts.some(host => typeof host !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(host)))) throw new VideoError("INVALID_CONFIG", "watchHosts must be a list of SSH aliases (letters, numbers, dots, underscores and hyphens; no leading hyphen)", 2);
  return config as SkillConfig;
}
async function run(root: string, command: string[], log: string, environment: Record<string, string> = {}) {
  await mkdir(dirname(log), { recursive: true });
  await mkdir(join(root, ".cache/tmp"), { recursive: true });
  const fd = openSync(log, "a"), logStart = fstatSync(fd).size;
  try {
    await writeFile(log, `$ ${JSON.stringify(command)}\n`, { flag: "a" });
    const child = spawn(command[0]!, command.slice(1), { cwd: root, env: { ...envFor(root), ...environment }, stdio: ["ignore", fd, fd] });
    const completion = Promise.withResolvers<{ code: number | null; signal: NodeJS.Signals | null }>();
    child.once("error", completion.reject); child.once("close", (code, signal) => completion.resolve({ code, signal }));
    const { code, signal } = await completion.promise;
    if (code !== 0) {
      const reader = openSync(log, "r");
      let output: string;
      try {
        const size = fstatSync(reader).size, start = Math.max(logStart, size - 16_384), buffer = Buffer.alloc(size - start);
        output = buffer.subarray(0, readSync(reader, buffer, 0, buffer.length, start)).toString("utf8");
      } finally { closeSync(reader); }
      const failure = processFailure(command[0]!, code, signal, output);
      throw new VideoError("PROCESS_FAILED", failure.message, 1, { ...failure.details, log: relative(root, log) });
    }
    // Logs append across runs; callers read only this invocation's output from here.
    return logStart;
  } finally { closeSync(fd); }
}
async function capture(command: string[], cwd: string) {
  const p = Bun.spawn(command, { cwd, env: envFor(cwd), stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0 || p.signalCode) {
    const failure = processFailure(command[0]!, p.exitCode, p.signalCode, stderr || stdout);
    throw new VideoError("PROBE_FAILED", failure.message, 1, failure.details);
  }
  return stdout.trim();
}
async function refuseGitProject(dest: string, slug: string) {
  let parent = existsSync(dest) ? dest : dirname(dest);
  while (!existsSync(parent)) parent = dirname(parent);
  const git = Bun.which("git");
  if (!git) throw new VideoError("GIT_CHECK_FAILED", "git is required to verify that projects stay outside git work trees", 1);
  const child = Bun.spawn([git, "-C", parent, "rev-parse", "--is-inside-work-tree"], {
    env: { ...envFor(parent), LC_ALL: "C", GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_COMMON_DIR: undefined, GIT_INDEX_FILE: undefined },
    stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (code === 0 && stdout.trim() === "true") throw new VideoError("IN_GIT_REPO", `video projects must stay outside git work trees: ${dest}`, 2, { next: `${TOOL} new ${slug} --dir ${JSON.stringify(join(homedir(), "Videos", "explainers", slug))}` });
  if (code === 0 && stdout.trim() === "false" || code === 128 && stderr.startsWith("fatal: not a git repository")) return;
  throw new VideoError("GIT_CHECK_FAILED", `could not verify project destination: ${stderr.trim().slice(0, 300)}`, 1);
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new VideoError("INVALID_RECORD", "expected a JSON object", 1);
  return value as Record<string, unknown>;
}
type Probe = { duration: number; width: number; height: number; fps: number; audio: boolean; videoCodec: string; audioCodec: string; pixelFormat: string; bytes: number };
async function probe(root: string, file: string): Promise<Probe> {
  const p = object(JSON.parse(await capture(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", file], root)));
  if (!Array.isArray(p.streams)) throw new VideoError("INVALID_VIDEO", `missing streams: ${file}`, 1);
  const streams = p.streams.map(object), format = object(p.format);
  const v = streams.find(s => s.codec_type === "video"), a = streams.find(s => s.codec_type === "audio"), duration = Number(format.duration);
  if (!v || !Number.isFinite(duration) || duration <= 0) throw new VideoError("INVALID_VIDEO", `invalid video: ${file}`, 1);
  const [num, den] = String(v.r_frame_rate).split("/").map(Number);
  return { duration, width: Number(v.width), height: Number(v.height), fps: num! / den!, audio: Boolean(a), videoCodec: String(v.codec_name), audioCodec: String(a?.codec_name ?? ""), pixelFormat: String(v.pix_fmt), bytes: Number(format.size) };
}
function hyperframes(root: string) {
  const binary = join(root, "node_modules/.bin/hyperframes");
  if (!existsSync(binary)) throw new VideoError("HYPERFRAMES_MISSING", "project HyperFrames is not installed", 1, { fix: `cd ${JSON.stringify(root)} && bun install --frozen-lockfile` });
  return binary;
}
function printPacing(m: Manifest) {
  // Advisory and spotted before synthesis, where the fix is cheapest; audit lists rushed tails too.
  const pacing = [
    ...rushedTails(m).map(({ beat, sentence, word }) => ({ beat, sentence, tail: word, fix: `end the sentence before "${word}" unless it quotes on-screen text` })),
    ...longSentences(m).map(({ beat, sentence, words }) => ({ beat, sentence, words, fix: "prefer at most 25 words per sentence; split at the next idea (R7)" })),
  ];
  if (pacing.length) console.log(renderAxiRows({ label: "pacing", rows: pacing }));
}
async function narrate(root: string, m: Manifest) {
  if (!m.beats.length) throw new VideoError("EMPTY_PROJECT", "write chapters and beats in video.json before narration");
  const pronounce = await projectPronunciations(m);
  printPacing(m);
  if (!existsSync(python)) throw new VideoError("PHONON_MISSING", "shared Phonon runtime is missing; setup is explicit, never automatic", 1, { fix: setup });
  const started = performance.now(), manifestHash = await digest(join(root, "video.json")), mapPath = join(root, `.cache/pronunciation-${process.pid}.json`);
  await save(mapPath, pronounce);
  try { await run(root, [python, worker, "--runtime", runtime, "--project", root, "--pronunciation-map", mapPath], join(root, ".cache/narration.log")); }
  finally { await rm(mapPath, { force: true }); }
  const measurements = object(await json(join(root, ".cache/narration-measurements.json")));
  const timeline = buildTimeline(m, measurements.beats as MeasuredBeat[]);
  if (Math.abs(timeline.total_seconds - Number(measurements.total_seconds)) > 1 / 24000) throw new VideoError("TIMING_MISMATCH", "combined narration differs from measured beat WAVs", 1);
  if (await digest(join(root, "video.json")) !== manifestHash) throw new VideoError("PROJECT_CHANGED", "video.json changed during narration; rerun narrate", 1);
  await save(join(root, "timeline.json"), timeline);
  await save(join(root, ".cache/narration.json"), { manifest_sha256: manifestHash, pronunciation_sha256: pronunciationSignature(pronounce), timeline_sha256: await digest(join(root, "timeline.json")), audio: await Promise.all([timeline.audio, ...timeline.beats.map(b => b.audio)].map(async path => ({ path, sha256: await digest(join(root, path)) }))) });
  scalar("narrate", "ok", { beats: m.beats.length, seconds: timeline.total_seconds.toFixed(3), elapsed_seconds: ((performance.now() - started) / 1000).toFixed(2), cache_hits: Number(measurements.cache_hits), cache_misses: Number(measurements.cache_misses), timeline: "timeline.json", log: ".cache/narration.log" }, ["storyboard", "export --profile drive"]);
}
async function currentTimeline(root: string, m: Manifest): Promise<Timeline> {
  // Name the stale input: a shared lexicon update and an edited video.json need the same fix but read very differently.
  const fail = (reason: string) => { throw new VideoError("STALE_NARRATION", `narration is stale: ${reason}`, 1, { next: `${TOOL} narrate` }); };
  if (!existsSync(join(root, "timeline.json")) || !existsSync(join(root, ".cache/narration.json"))) return fail("timeline.json or .cache/narration.json is missing");
  const record = object(await json(join(root, ".cache/narration.json")));
  if (record.pronunciation_sha256 !== pronunciationSignature(await projectPronunciations(m))) return fail("pronunciation spellings changed (project map or shared lexicon) since the last narrate");
  if (record.manifest_sha256 !== await digest(join(root, "video.json"))) return fail("video.json changed since the last narrate");
  if (record.timeline_sha256 !== await digest(join(root, "timeline.json")) || !Array.isArray(record.audio)) return fail("timeline.json was modified outside narrate");
  const timeline = await json(join(root, "timeline.json")) as Timeline;
  if (!Array.isArray(timeline.beats) || timeline.beats.length !== m.beats.length) return fail("timeline beats do not match video.json beats");
  const paths = ["audio/narration.wav", ...m.beats.map(b => `audio/${b.id}.wav`)];
  if (record.audio.length !== paths.length) return fail("recorded narration audio does not match the beat list");
  for (const path of paths) {
    const row = record.audio.map(object).find(r => r.path === path);
    if (!row || !existsSync(join(root, path)) || row.sha256 !== await digest(join(root, path))) return fail(`${path} is missing or modified`);
  }
  return timeline;
}
async function prepare(root: string) {
  await run(root, [process.execPath, "run", "prepare"], join(root, ".cache/prepare.log"));
  const canonical = await realpath(root);
  for (const dir of ["kit", "sections"]) {
    const path = join(root, dir);
    if (!existsSync(path) || relative(canonical, await realpath(path)).startsWith("..")) throw new VideoError("INVALID_PATH", `${dir} must be inside the project`, 1);
  }
}
async function sourceFiles(root: string, timeline: Timeline) {
  const files: [string, string][] = [], narration = new Set([timeline.audio, ...timeline.beats.map(b => b.audio)]);
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if ([".git", "node_modules", ".cache", ".hyperframes", "out", "dist"].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (narration.has(relative(root, path))) continue;
      if (entry.isSymbolicLink()) {
        // A linked file counts by its content, like a regular file; linked directories could loop and stay refused.
        if (!(await stat(path).catch(() => undefined))?.isFile()) throw new VideoError("INVALID_PATH", `source symlinks must resolve to a readable file: ${relative(root, path)}`);
        files.push([relative(root, path), await digest(path)]);
        continue;
      }
      if (entry.isDirectory()) await walk(path);
      else files.push([relative(root, path), await digest(path)]);
    }
  }
  await walk(root);
  return files.sort((a, b) => a[0].localeCompare(b[0]));
}
async function sourceKey(root: string, timeline: Timeline) { return hash(JSON.stringify(await sourceFiles(root, timeline))); }
type RenderRecord = { source_key: string; artifact_sha256: string; elapsed_seconds: number; probe: Probe };
type ChapterRenderRecord = RenderRecord & { id: string; frames: number; codec: string };
async function verifyRender(root: string, file: string, frames: number) {
  const data = object(JSON.parse(await capture(["ffprobe", "-v", "error", "-count_frames", "-show_streams", "-show_data_hash", "sha256", "-of", "json", file], root)));
  const streams = Array.isArray(data.streams) ? data.streams.map(object) : [], video = streams.find(s => s.codec_type === "video");
  if (!video || Number(video.nb_read_frames) !== frames || Math.abs(Number(video.duration) - frames / 30) > 0.0001 || Number(video.start_time) !== 0) throw new VideoError("TIMING_MISMATCH", `render must contain exactly ${frames} frames at local time zero: ${relative(root, file)}`, 1);
  const packetData = object(JSON.parse(await capture(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_packets", "-show_entries", "packet=pts_time,duration_time,flags", "-of", "json", file], root)));
  const packets = Array.isArray(packetData.packets) ? packetData.packets.map(object) : [];
  if (!String(packets[0]?.flags).includes("K")) throw new VideoError("INVALID_VIDEO", "chapter must start on a keyframe", 1);
  const times = packets.map(p => Number(p.pts_time)).sort((a, b) => a - b);
  if (times.length !== frames || times.some((time, i) => !Number.isFinite(time) || Math.abs(time * 30 - i) > 0.0001) || packets.some(p => Math.abs(Number(p.duration_time) * 30 - 1) > 0.0001)) throw new VideoError("TIMING_MISMATCH", "render timestamps contain missing, duplicate or off-grid frames", 1);
  const codec = JSON.stringify(streams.map(s => Object.fromEntries(["codec_type", "codec_name", "profile", "level", "width", "height", "pix_fmt", "r_frame_rate", "time_base", "sample_rate", "channels", "channel_layout", "extradata_hash"].map(k => [k, s[k]]))));
  const info = await probe(root, file);
  if (info.width !== 1920 || info.height !== 1080 || info.fps !== 30 || info.videoCodec !== "h264" || info.pixelFormat !== "yuv420p") throw new VideoError("INVALID_VIDEO", "chapter render differs from the 1080p30 H.264 contract", 1);
  return { codec, probe: info };
}
async function render(root: string, timeline: Timeline): Promise<RenderRecord & { cached: boolean; chapters: (ChapterRenderRecord & { status: "rendered" | "reused" })[] }> {
  const binary = hyperframes(root), started = performance.now();
  await prepare(root);
  const files = await sourceFiles(root, timeline), key = hash(JSON.stringify(files)), artifact = join(root, "out/render.mp4"), recordPath = join(root, ".cache/render.json"), chapterDir = join(root, ".cache/chapters");
  await mkdir(chapterDir, { recursive: true }); await mkdir(dirname(artifact), { recursive: true });
  const previous: Record<string, ChapterRenderRecord> = {}, cached: Record<string, { source_key: string; artifact_valid: boolean }> = {};
  for (const chapter of timeline.chapters) {
    const path = join(chapterDir, `${chapter.id}.json`), mp4 = join(chapterDir, `${chapter.id}.mp4`);
    if (!existsSync(path) || !existsSync(mp4)) continue;
    const old = await json(path) as ChapterRenderRecord;
    if (old.id === chapter.id && typeof old.codec === "string" && old.artifact_sha256 === await digest(mp4)) {
      previous[chapter.id] = old;
      cached[chapter.id] = { source_key: old.source_key, artifact_valid: true };
    }
  }
  const plan = planChapterRenders(timeline.chapters, files, cached), stale = plan.filter(c => !c.cached);
  // HyperFrames' range renderer copies the project into TMPDIR. A project-local
  // TMPDIR makes that copy recursive, so only these children use an owned external dir.
  const temporary = stale.length ? await mkdtemp(join(tmpdir(), "create-video-render-")) : "";
  const rendered: Record<string, ChapterRenderRecord> = {};
  let next = 0, failure: unknown;
  try {
    await Promise.all(Array.from({ length: Math.min(4, stale.length) }, async () => {
      while (!failure && next < stale.length) {
        const chapter = stale[next++]!, chapterStarted = performance.now(), output = join(chapterDir, `${chapter.id}.pending.mp4`);
        try {
          const log = join(chapterDir, `${chapter.id}.log`);
          const logStart = await run(root, [binary, "render", "--start", String(chapter.start), "--end", String(chapter.end), "--quality", "delivery", "--crf", "19", "--fps", "30", "--workers", "2", "--keyframe-interval", "2", "--strict", "--output", output], log, { HYPERFRAMES_RENDER_LOCK: "off", TMPDIR: temporary });
          // A media load failure renders that element blank yet exits 0; refuse the chapter.
          const warnings = renderWarnings((await readFile(log)).subarray(logStart).toString("utf8"));
          if (warnings.length) throw new VideoError("RENDER_INCOMPLETE", `chapter ${chapter.id} rendered with media load failures: ${warnings.join(" | ")}`, 1, { log: relative(root, log) });
          const verified = await verifyRender(root, output, chapter.frames);
          const record: ChapterRenderRecord = { id: chapter.id, frames: chapter.frames, source_key: chapter.source_key, artifact_sha256: await digest(output), elapsed_seconds: Number(((performance.now() - chapterStarted) / 1000).toFixed(2)), ...verified };
          await rename(output, join(chapterDir, `${chapter.id}.mp4`));
          await save(join(chapterDir, `${chapter.id}.json`), record);
          rendered[chapter.id] = record;
        } catch (error) { failure ??= error; }
      }
    }));
    if (failure) throw failure;
  } finally { if (temporary) await rm(temporary, { recursive: true, force: true }); }
  const chapters = plan.map(chapter => ({ ...(chapter.cached ? previous[chapter.id]! : rendered[chapter.id]!), status: chapter.cached ? "reused" as const : "rendered" as const }));
  if (new Set(chapters.map(c => c.codec)).size !== 1) throw new VideoError("CODEC_MISMATCH", "chapter stream parameters differ; refusing lossless concat", 1);
  if (await sourceKey(root, timeline) !== key) throw new VideoError("PROJECT_CHANGED", "composition sources changed during render; rerun export", 1);
  const old = existsSync(recordPath) ? object(await json(recordPath)) : {};
  if (!stale.length && old.source_key === key && existsSync(artifact) && old.artifact_sha256 === await digest(artifact)) return { source_key: key, artifact_sha256: String(old.artifact_sha256), elapsed_seconds: 0, probe: await probe(root, artifact), cached: true, chapters };
  const concat = join(chapterDir, "concat.ffconcat"), pending = join(root, "out/render.pending.mp4");
  await writeFile(concat, "ffconcat version 1.0\n" + plan.map(c => `file '${c.id}.mp4'\nduration ${(c.frames / 30).toFixed(9)}`).join("\n") + "\n");
  await run(root, ["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "1", "-i", concat, "-map", "0", "-c", "copy", "-movflags", "+faststart", pending], join(root, ".cache/render.log"));
  const verified = await verifyRender(root, pending, Math.round(timeline.total_seconds * 30));
  await rename(pending, artifact);
  const record = { source_key: key, artifact_sha256: await digest(artifact), elapsed_seconds: Number(((performance.now() - started) / 1000).toFixed(2)), probe: verified.probe };
  await save(recordPath, record);
  return { ...record, cached: false, chapters };
}
async function storyboard(root: string, m: Manifest, flags: Record<string, string>) {
  const timeline = await currentTimeline(root, m), binary = hyperframes(root);
  await prepare(root);
  const plans = m.beats.map((beat, i) => storyboardSamples(beat, timeline.beats[i]!, flags.at));
  const times = [...new Set(plans.flatMap(samples => samples.map(sample => sample.seconds)))], directory = join(root, "out/storyboard");
  const started = performance.now();
  const storyboardStart = await run(root, [binary, "snapshot", "--at", times.join(","), "--no-end", "--keep", "--output", directory, "--json"], join(root, ".cache/storyboard.log"));
  const storyboardWarnings = renderWarnings((await readFile(join(root, ".cache/storyboard.log"))).subarray(storyboardStart).toString("utf8"));
  if (storyboardWarnings.length) throw new VideoError("RENDER_INCOMPLETE", `storyboard rendered with media load failures: ${storyboardWarnings.join(" | ")}`, 1, { log: ".cache/storyboard.log" });
  const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const rows: { id: string; shot: number | "end"; seconds: number; path: string }[] = [];
  const articles = m.beats.map((beat, i) => {
    const stills = plans[i]!.map(sample => {
      const name = `at-${sample.seconds}s.png`, path = join(directory, name);
      if (!existsSync(path)) throw new VideoError("FRAME_MISSING", `HyperFrames produced no storyboard still: ${name}`, 1, { log: ".cache/storyboard.log" });
      rows.push({ id: beat.id, shot: sample.shot, seconds: sample.seconds, path: relative(root, path) });
      const caption = sample.shot === "end" ? "end state" : sample.layout === undefined ? "beat" : `shot ${sample.shot} - ${sample.layout}`;
      return `<figure><img src="${escape(relative(join(root, "out"), path))}" alt="${escape(`${beat.id}: ${caption}`)}"><figcaption>${escape(caption)} - ${sample.seconds}s</figcaption></figure>`;
    }).join("\n");
    return `<article><h2>${escape(beat.id)} - ${escape(beat.chapter)}</h2><p>${escape(beat.storyboard)}</p><p>${escape(beat.narration.join(" "))}</p>${stills}</article>`;
  });
  await writeFile(join(root, "out/storyboard.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(m.title)} storyboard</title><style>body{font:1rem system-ui;max-width:90rem;margin:auto;padding:2rem;background:#f7f7f5;color:#171717}article{margin:2rem 0}figure{margin:1.5rem 0}figcaption{margin-top:0.5rem}img{width:100%;height:auto;border:1px solid #ccc}p{max-width:75ch;line-height:1.6}</style><h1>${escape(m.title)}</h1><p>Storyboard approval pending. Stills cannot establish motion, pronunciation or audible completeness.</p>${articles.join("\n")}</html>\n`);
  // Superseded generated stills (old timings) would otherwise sit beside current ones and mislead review.
  const current = new Set(rows.map(row => basename(row.path)));
  for (const name of await readdir(directory)) if (/^at-[0-9.]+s\.png$/.test(name) && !current.has(name)) await rm(join(directory, name), { force: true });
  scalar("storyboard", "ok", { artifact: "out/storyboard.html", beats: m.beats.length, stills: rows.length, elapsed_seconds: ((performance.now() - started) / 1000).toFixed(2), inspection: "unrecorded; open individual native PNGs" });
  console.log(renderAxiRows({ label: "stills", rows }));
}
type Loudness = { input_i: string; input_tp: string; input_lra: string; input_thresh: string; target_offset: string };
async function measureLoudness(root: string, file: string, log: string): Promise<Loudness> {
  const start = existsSync(log) ? (await stat(log)).size : 0;
  await run(root, ["ffmpeg", "-hide_banner", "-nostats", "-i", file, "-vn", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"], log);
  const matches = [...(await readFile(log)).subarray(start).toString("utf8").matchAll(/\{\s*"input_i"[\s\S]*?\}/g)], last = matches.at(-1);
  if (!last) throw new VideoError("LOUDNESS_FAILED", "ffmpeg returned no loudness measurements", 1);
  return JSON.parse(last[0]) as Loudness;
}
async function normalize(root: string, mixed: string, output: string, log: string) {
  const measured = await measureLoudness(root, mixed, log);
  if (![measured.input_i, measured.input_tp, measured.input_lra, measured.input_thresh, measured.target_offset].every(v => Number.isFinite(Number(v)))) throw new VideoError("LOUDNESS_FAILED", "narration is silent or has invalid loudness measurements", 1);
  let offset = Number(measured.target_offset), peak = -1.5;
  for (let attempt = 0; attempt < 5; attempt++) {
    const filter = `loudnorm=I=-16:TP=${peak}:LRA=11:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${offset}:linear=false`;
    await run(root, ["ffmpeg", "-y", "-v", "error", "-i", mixed, "-af", filter, "-ar", "48000", "-c:a", "aac", "-b:a", "128k", output], log);
    const actual = await measureLoudness(root, output, log), integrated = Number(actual.input_i), truePeak = Number(actual.input_tp);
    if (loudnessMet(integrated, truePeak)) return { integrated_lufs: integrated, true_peak_dbtp: truePeak, attempts: attempt + 1 };
    if (!Number.isFinite(integrated) || !Number.isFinite(truePeak)) break;
    offset += -16 - integrated;
    if (truePeak > -1.5) peak = Math.max(-9, peak - (truePeak + 1.5) - 0.05);
  }
  throw new VideoError("LOUDNESS_FAILED", `could not reach -16 LUFS within ${loudnessTarget.toleranceLu} LU and -1.5 dBTP after five measured AAC passes`, 1, { log: relative(root, log) });
}
async function exportCheatSheet(root: string, m: Manifest, videoFilename: string) {
  const content = cheatSheetContent(m, videoFilename), stem = `${m.id}-cheatsheet`, dist = join(root, "dist");
  const names = ["pdf", "md", "png"].map(extension => `${stem}.${extension}`);
  if (!content) {
    for (const name of names) await rm(join(dist, name), { force: true });
    return;
  }
  // Reuse search: lint already resolves project browser dependencies. The pinned
  // project Playwright prints PDFs; the kit supplies Geist. No new dependency.
  const require = createRequire(join(root, "package.json"));
  // Static imports resolve from the skill, but this dependency belongs to the selected project.
  const { chromium } = await import(pathToFileURL(require.resolve("playwright")).href);
  const executablePath = chromium.executablePath();
  if (!existsSync(executablePath)) throw new VideoError("CHEATSHEET_BROWSER_MISSING", "the project's Playwright Chromium is missing; run bunx playwright install chromium in the project", 1);
  const esc = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const fonts = await Promise.all(["Regular", "SemiBold"].map(async weight => `@font-face{font-family:Geist;font-weight:${weight === "Regular" ? 400 : 600};src:url(data:font/ttf;base64,${(await readFile(join(root, "kit/fonts", `Geist-${weight}.ttf`))).toString("base64")})}`));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(content.title)}</title><style>
${fonts.join("\n")}
@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#1D1D1F;font-family:Geist,sans-serif;font-size:11pt;line-height:1.4;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:210mm;height:297mm;padding:16mm;display:flex;flex-direction:column;gap:6mm;overflow:visible}header,main,footer{flex-shrink:0}header{border-bottom:1px solid #D2D2D7;padding-bottom:5mm}h1{font-size:25pt;line-height:1.12;letter-spacing:-.02em;margin:0;font-weight:600}h2{font-size:12pt;margin:0 0 3mm;font-weight:600}section+section{margin-top:6mm}ul{list-style:none;margin:0;padding:0}li+li{margin-top:2.5mm}.steps strong{font-weight:600}.mistakes li{display:grid;grid-template-columns:1fr 1fr;gap:5mm;border-top:1px solid #D2D2D7;padding-top:2.5mm}.badge{display:block;font-size:9pt;font-weight:600;margin-bottom:1mm}.checklist li{display:flex;gap:3mm}.box{width:3mm;height:3mm;flex-shrink:0;border:1px solid #6E6E73;border-radius:.5mm;margin-top:1mm}footer{margin-top:auto;border-top:1px solid #D2D2D7;padding-top:3mm;font-size:9pt;color:#6E6E73}h1,li,footer{overflow-wrap:anywhere}
</style></head><body><article class="sheet"><header><h1>${esc(content.title)}</h1></header><main>
${content.steps.length ? `<section><h2>Steps</h2><ul class="steps">${content.steps.map(row => `<li><strong>Step ${row.n}:</strong> ${esc(row.title)}</li>`).join("")}</ul></section>` : ""}
${content.mistakes.length ? `<section><h2>Common mistakes</h2><ul class="mistakes">${content.mistakes.map(row => `<li><div><span class="badge">Mistake</span>${esc(row.mistake)}</div><div><span class="badge">Instead</span>${esc(row.fix)}</div></li>`).join("")}</ul></section>` : ""}
${content.checklist.length ? `<section><h2>Checklist</h2><ul class="checklist">${content.checklist.map(row => `<li><span class="box" aria-hidden="true"></span><span>${esc(row)}</span></li>`).join("")}</ul></section>` : ""}
</main><footer>${esc(content.footer)}</footer></article></body></html>`;
  const temporary = await mkdtemp(join(root, ".cache/export/cheatsheet-"));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath });
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
    await page.route("**/*", (route: { abort: () => Promise<void> }) => route.abort());
    await page.setContent(html, { waitUntil: "load" });
    await page.emulateMedia({ media: "print" });
    const fits = await page.evaluate(async () => {
      await document.fonts.ready;
      if (!document.fonts.check("11pt Geist") || !document.fonts.check("600 25pt Geist")) throw new Error("cheat sheet Geist fonts failed to load");
      const sheet = document.querySelector<HTMLElement>(".sheet")!, bounds = sheet.getBoundingClientRect();
      return sheet.scrollHeight <= sheet.clientHeight && sheet.scrollWidth <= sheet.clientWidth &&
        [...sheet.querySelectorAll("header,main,footer")].every(el => {
          const rect = el.getBoundingClientRect();
          return rect.bottom <= bounds.bottom - 16 * 96 / 25.4 + 0.1 && rect.right <= bounds.right - 16 * 96 / 25.4 + 0.1;
        });
    });
    if (!fits) throw new VideoError("CHEATSHEET_OVERFLOW", "cheat sheet must fit one page; shorten rows or the title in video.json", 1);
    const pdf = await page.pdf({ format: "A4", preferCSSPageSize: true, printBackground: true });
    // Chromium owns the printed page tree. Refuse an unexpected or multi-page PDF.
    if ([...Buffer.from(pdf).toString("latin1").matchAll(/\/Type\s*\/Page\b/g)].length !== 1) throw new VideoError("CHEATSHEET_OVERFLOW", "cheat sheet must fit one page; shorten rows or the title in video.json", 1);
    await writeFile(join(temporary, names[0]!), pdf);
    await writeFile(join(temporary, names[1]!), content.markdown);
    await page.locator(".sheet").screenshot({ path: join(temporary, names[2]!), type: "png", animations: "disabled" });
    for (const name of names) await rename(join(temporary, name), join(dist, name));
    return `${stem}.pdf`;
  } finally { await browser?.close(); await rm(temporary, { recursive: true, force: true }); }
}

// The export must show what HyperFrames' own snapshot renders at every screen shot. A blank or failed clip region
// differs in dozens of tiles; codec noise in none, a moving pointer in one or two. Only screen shots carry media.
export async function verifyFrames(root: string, m: Manifest, timeline: Timeline, file: string, size: { width: number; height: number }) {
  // Integer frames: a millisecond-rounded time (frame 2 = 0.067 s) would make -ss pick the next frame.
  const frames = [...new Set(m.beats.flatMap((beat, i) => storyboardSamples(beat, timeline.beats[i]!).filter(sample => sample.layout === "screen").map(sample => exportFrame(sample.seconds).frame)))];
  const times = frames.map(frame => frame / 30);
  if (!times.length) return { samples: 0, passed: true };
  const directory = join(root, ".cache/export/frames"), log = join(root, ".cache/export/frames.log");
  await rm(directory, { recursive: true, force: true });
  const logStart = await run(root, [hyperframes(root), "snapshot", "--at", times.join(","), "--no-end", "--keep", "--output", directory, "--json"], log);
  const warnings = renderWarnings((await readFile(log)).subarray(logStart).toString("utf8"));
  if (warnings.length) throw new VideoError("RENDER_INCOMPLETE", `frame check snapshot had media load failures: ${warnings.join(" | ")}`, 1, { log: relative(root, log) });
  for (const [i, frame] of frames.entries()) {
    // HyperFrames formatSnapshotTimestamp rounds filenames only, not the seek instant.
    const seconds = times[i]!, name = `at-${Number(seconds.toFixed(3))}s.png`, still = join(directory, name);
    if (!existsSync(still)) throw new VideoError("FRAME_MISSING", `HyperFrames produced no frame-check still: ${name}`, 1, { log: relative(root, log) });
    const child = Bun.spawn(["ffmpeg", "-v", "error", "-ss", exportFrame(frame / 30).seek.toFixed(6), "-i", file, "-i", still, "-frames:v", "1", "-lavfi", `[0:v]format=gray[a];[1:v]scale=${size.width}:${size.height},format=gray[b];[a][b]blend=all_mode=difference,scale=48:27:flags=area,format=gray`, "-f", "rawvideo", "-"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    const [diff, stderr, code] = await Promise.all([new Response(child.stdout).arrayBuffer(), new Response(child.stderr).text(), child.exited]);
    if (code !== 0 || diff.byteLength !== 48 * 27) throw new VideoError("EXPORT_FRAMES", `could not compare the export at ${seconds}s: ${stderr.trim().slice(-300)}`, 1);
    const tiles = divergentTiles(new Uint8Array(diff));
    if (tiles >= 6) throw new VideoError("EXPORT_FRAMES", `export at ${seconds}s differs from the HyperFrames snapshot in ${tiles} of 1296 tiles (blank or failed media); compare ${relative(root, still)}`, 1);
  }
  return { samples: times.length, passed: true };
}
/** Producer: the audit's aligned Whisper words, valid only for the exact narration WAV it transcribed. */
async function auditWordTimes(root: string, timeline: Timeline): Promise<{ words: (WordTime[] | undefined)[]; reason: string }> {
  const path = join(root, ".cache/audio-audit/word-times.json"), sentences = timeline.beats.flatMap(b => b.sentences);
  if (!existsSync(path)) return { words: [], reason: `no audit word times; run ${TOOL} audit before export` };
  const record = object(await json(path));
  if (record.narration_sha256 !== await digest(join(root, timeline.audio))) return { words: [], reason: `audit word times describe older narration; rerun ${TOOL} audit` };
  const rows = Array.isArray(record.sentences) ? record.sentences.map(object) : [];
  return { words: sentences.map((s, i) => rows[i]?.text === s.text && Array.isArray(rows[i]!.words) ? rows[i]!.words as WordTime[] : undefined), reason: "" };
}
async function exportVideo(root: string, m: Manifest, flags: Record<string, string>) {
  const profile = exportProfile(flags.profile), timeline = await currentTimeline(root, m), started = performance.now();
  const record = await render(root, timeline), cache = join(root, ".cache/export"), dist = join(root, "dist"), stem = `${m.id}-${profile.name}`;
  await mkdir(cache, { recursive: true }); await mkdir(dist, { recursive: true });
  const log = join(cache, "export.log"), mixed = join(cache, "mixed.wav"), normalized = join(cache, "normalized.m4a");
  const audioInput = ["ffmpeg", "-y", "-v", "error", "-i", join(root, timeline.audio)];
  if (record.probe.audio) audioInput.push("-i", join(root, "out/render.mp4"), "-filter_complex", "[0:a:0][1:a:0]amix=inputs=2:duration=first:normalize=0[a]", "-map", "[a]");
  else audioInput.push("-map", "0:a:0");
  await run(root, [...audioInput, "-t", String(timeline.total_seconds), "-ar", "48000", "-c:a", "pcm_s24le", mixed], log);
  const loudness = await normalize(root, mixed, normalized, log);
  const sentences = timeline.beats.flatMap(b => b.sentences), wordTimes = await auditWordTimes(root, timeline);
  const sidecars = captions(sentences, wordTimes.words, timeline.total_seconds);
  const captionTiming = sidecars.wordTimed === sidecars.sentences ? `word-timed ${sidecars.wordTimed}/${sidecars.sentences} sentences`
    : `word-timed ${sidecars.wordTimed}/${sidecars.sentences} sentences; character-interpolated otherwise: ${wordTimes.reason || "too few aligned ASR words in those sentences"}`;
  await writeFile(join(dist, `${stem}.srt`), sidecars.srt);
  await writeFile(join(dist, `${stem}.vtt`), sidecars.vtt);
  await writeFile(join(dist, `${stem}-transcript.txt`), `${timeline.chapters.map(c => `Chapter: ${c.title} [${stamp(c.start, ".")}]\n${m.beats.filter(b => b.chapter === c.id).map(b => `[${stamp(timeline.beats.find(t => t.id === b.id)!.start, ".")} | ${b.id}]\n${b.narration.join(" ")}`).join("\n\n")}`).join("\n\n")}\n`);
  await writeFile(join(cache, "chapters.ffmeta"), chapterMetadata(timeline.chapters));
  const output = join(dist, `${stem}.mp4`), temporary = join(cache, `${stem}.mp4`);
  const videoCodec = ["-c:v", "libx264", "-preset", "medium", "-pix_fmt", "yuv420p", "-r", "30"];
  const codec = [...videoCodec, "-c:a", "copy", "-movflags", "+faststart"];
  const base = ["ffmpeg", "-y", "-v", "error", "-i", join(root, "out/render.mp4"), "-i", normalized, "-f", "ffmetadata", "-i", join(cache, "chapters.ffmeta"), "-map", "0:v:0", "-map", "1:a:0", "-map_metadata", "2", "-map_chapters", "2", "-t", String(timeline.total_seconds)];
  const fullSize = profile.width === 1920 && profile.height === 1080;
  if (!fullSize) base.push("-vf", `scale=${profile.width}:${profile.height}`);
  const quality = exportEncoding(undefined, profile.maxBytes, timeline.total_seconds);
  await run(root, [...base, ...(fullSize ? ["-c:v", "copy", "-c:a", "copy", "-movflags", "+faststart"] : [...codec, "-crf", String(quality.mode === "quality" ? quality.crf : 19)]), temporary], log);
  let info = await probe(root, temporary);
  const qualityBytes = info.bytes, fallback = exportEncoding(info.bytes, profile.maxBytes, timeline.total_seconds);
  if (fallback.mode === "budget") {
    await run(root, [...base, ...videoCodec, "-b:v", `${fallback.bitrate}k`, "-pass", "1", "-passlogfile", join(cache, "pass"), "-an", "-f", "null", "/dev/null"], log);
    await run(root, [...base, ...codec, "-b:v", `${fallback.bitrate}k`, "-pass", "2", "-passlogfile", join(cache, "pass"), temporary], log);
    info = await probe(root, temporary);
  }
  if (info.bytes > profile.maxBytes || info.width !== profile.width || info.height !== profile.height || info.fps !== 30 || !info.audio || info.videoCodec !== "h264" || info.audioCodec !== "aac" || info.pixelFormat !== "yuv420p" || Math.abs(info.duration - timeline.total_seconds) > 0.12) throw new VideoError("EXPORT_VERIFICATION", "export probe failed dimensions/audio/duration/size contract", 1, { log: relative(root, log) });
  const chapterProbe = object(JSON.parse(await capture(["ffprobe", "-v", "error", "-show_chapters", "-of", "json", temporary], root)));
  if (!Array.isArray(chapterProbe.chapters) || chapterProbe.chapters.length !== timeline.chapters.length || chapterProbe.chapters.some((value, i) => {
    const c = object(value), expected = timeline.chapters[i]!;
    const start = Number(c.start_time), end = Number(c.end_time);
    return !Number.isFinite(start) || !Number.isFinite(end) || object(c.tags).title !== expected.title || Math.abs(start - expected.start) > 0.0011 || Math.abs(end - expected.end) > 0.0011;
  })) throw new VideoError("EXPORT_VERIFICATION", "MP4 chapters differ from measured timeline", 1);
  const cheatsheet = await exportCheatSheet(root, m, `${stem}.mp4`);
  const frameCheck = await verifyFrames(root, m, timeline, temporary, info);
  // The delivered bytes, not the render: a blank chapter, stray frame or narration dropout stops here, before dist changes.
  const contentScan = await scanExport(temporary, root, sentences);
  await save(join(cache, "content-scan.json"), contentScan);
  if (!contentScan.passed) {
    const first = contentScan.findings[0]!;
    throw new VideoError("EXPORT_CONTENT", `${contentScan.findings.length} content findings in the export; first: ${first.kind} ${first.start.toFixed(2)}-${first.end.toFixed(2)}s, ${first.detail}`, 1, { report: ".cache/export/content-scan.json", inspect: relative(root, temporary), dist: "previous MP4 left unchanged" });
  }
  if (await sourceKey(root, timeline) !== record.source_key) throw new VideoError("PROJECT_CHANGED", "composition sources changed during export; rerun export", 1);
  await rename(temporary, output);
  await run(root, ["ffmpeg", "-y", "-v", "error", "-ss", String(storyboardTime(timeline.beats[0]!)), "-i", output, "-frames:v", "1", join(dist, `${stem}-poster.png`)], log);
  const versions = { hyperframes: await capture([hyperframes(root), "--version"], root), ptts: await capture([python, "-c", "import importlib.metadata;print(importlib.metadata.version('ptts'))"], root), ffmpeg: (await capture(["ffmpeg", "-version"], root)).split("\n")[0] };
  const elapsed_seconds = Number(((performance.now() - started) / 1000).toFixed(2));
  await save(join(dist, `${stem}-provenance.json`), { profile: profile.name, ...(m.privacy ? { privacy: { mode: m.privacy.mode } } : {}), elapsed_seconds, render_elapsed_seconds: record.cached ? 0 : record.elapsed_seconds, chapter_renders: record.chapters.map(c => ({ id: c.id, status: c.status, frames: c.frames, source_key: c.source_key, artifact_sha256: c.artifact_sha256, elapsed_seconds: c.status === "reused" ? 0 : c.elapsed_seconds })), encoding: fallback.mode === "budget" ? "two-pass-budget" : fullSize ? "chapter-crf19-stream-copy" : "quality-crf19", quality_bytes: qualityBytes, chapters: timeline.chapters, loudness, review: "human audiovisual approval pending; extracted frames are not listening", manifest_sha256: await digest(join(root, "video.json")), timeline_sha256: await digest(join(root, "timeline.json")), source_key: record.source_key, render_sha256: record.artifact_sha256, narration_sha256: await digest(join(root, timeline.audio)), artifact_sha256: await digest(output), probe: info, frame_check: frameCheck, content_scan: { passed: true, frames: contentScan.frames, audio_windows: contentScan.windows, limits: scanLimits }, captions: { timing: captionTiming, word_timed_sentences: sidecars.wordTimed, sentences: sidecars.sentences, source: wordTimes.reason ? null : ".cache/audio-audit/word-times.json" }, narration: { model, revision: modelRevision, voice_revision: voiceRevision, voice: m.voice, duration_delta: voices[m.voice] }, versions, uploaded: false });
  scalar("export", "ok", { profile: profile.name, artifact: relative(root, output), cheatsheet: cheatsheet ? `dist/${cheatsheet}` : "none (needs screen shots with step, a mistakes shot or a checklist shot)", video: `${info.width}x${info.height} 30fps ${info.duration.toFixed(3)}s`, bytes: info.bytes, integrated_lufs: loudness.integrated_lufs, true_peak_dbtp: loudness.true_peak_dbtp, render_elapsed_seconds: record.cached ? 0 : Number(record.elapsed_seconds), captions: captionTiming, content_scan: `passed (${contentScan.frames} frames, ${contentScan.windows} audio windows)`, elapsed_seconds, uploaded: false }, [`watch --profile ${profile.name}`]);
}
const watchSshOptions = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5"];
/** Read HID activity only; importing this module never opens a player or copies an export. */
export async function readWatchIdle(host?: string): Promise<number | null> {
  const command = "ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1000000000); exit}'";
  try {
    const output = await capture(host ? ["ssh", ...watchSshOptions, host, command] : ["/bin/sh", "-c", command], ROOT);
    const seconds = /^\d+$/.test(output) ? Number(output) : NaN;
    return Number.isSafeInteger(seconds) ? seconds : null;
  } catch { return null; } // Missing HID data or an unreachable host is not evidence of activity.
}
/** The child owns its loopback socket and exits after the review tab stops heartbeating. */
async function reviewUrl(root: string, snapshot: string, file: string) {
  const log = openSync(join(root, ".review/server.log"), "a", 0o600);
  const child = spawn(process.execPath, [join(ROOT, "review-server.ts"), root, snapshot, file], { detached: true, stdio: ["ignore", "pipe", log] });
  closeSync(log);
  const { promise, resolve: accept, reject } = Promise.withResolvers<string>();
  const timeout = setTimeout(() => { child.kill(); reject(new Error("Review server did not start; open the offline review page and copy instructions")); }, 10_000);
  child.once("error", error => { clearTimeout(timeout); reject(error); });
  child.once("exit", code => { clearTimeout(timeout); reject(new Error(`Review server exited ${code}; see .review/server.log`)); });
  child.stdout!.once("data", bytes => {
    const url = String(bytes).trim();
    if (!/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+\/review\.html$/.test(url)) { clearTimeout(timeout); child.kill(); reject(new Error("Invalid loopback review URL")); return; }
    clearTimeout(timeout); child.stdout!.destroy(); child.unref(); accept(url);
  });
  return promise;
}
async function watchExport(root: string, m: Manifest, flags: Record<string, string>) {
  const profile = exportProfile(flags.profile), file = join(root, "dist", `${m.id}-${profile.name}.mp4`);
  if (!existsSync(file)) throw new VideoError("EXPORT_MISSING", `no ${profile.name} export: ${relative(root, file)}`, 1, { next: `${TOOL} export --profile ${profile.name}` });
  // Only an export whose frames matched HyperFrames' snapshot and whose content scan passed reaches the reviewer.
  const provenancePath = join(root, "dist", `${m.id}-${profile.name}-provenance.json`), provenance = existsSync(provenancePath) ? object(await json(provenancePath)) : {};
  if (object(provenance.frame_check ?? {}).passed !== true || object(provenance.content_scan ?? {}).passed !== true || provenance.artifact_sha256 !== await digest(file)) throw new VideoError("EXPORT_UNVERIFIED", `${relative(root, file)} has no passing frame check and content scan for these bytes`, 1, { next: `${TOOL} export --profile ${profile.name}` });
  const quickTime = flags.player === "quicktime";
  let page = "", snapshot = "";
  if (!quickTime) {
    // The page labels moments with beats and sentences; they must be the ones this export was cut from.
    if (provenance.timeline_sha256 !== await digest(join(root, "timeline.json"))) throw new VideoError("EXPORT_UNVERIFIED", `timeline.json changed since ${relative(root, file)} was exported; the review page would mislabel moments`, 1, { next: `${TOOL} export --profile ${profile.name}` });
    const timeline = await json(join(root, "timeline.json")) as Timeline;
    page = join(root, "dist", `${m.id}-${profile.name}-review.html`);
    const data: ReviewData = {
      title: m.title, video: basename(file), ref: `${m.id}:${provenance.artifact_sha256}`, sha256: String(provenance.artifact_sha256), vtt: await readFile(join(root, "dist", `${m.id}-${profile.name}.vtt`), "utf8"),
      total: timeline.total_seconds, chapters: timeline.chapters,
      beats: timeline.beats.map(b => ({ id: b.id, chapter: b.chapter, start: b.start, end: b.start + b.duration, storyboard: m.beats.find(beat => beat.id === b.id)?.storyboard ?? "", sentences: b.sentences })),
    };
    const registry = join(root, "review-changes.json");
    data.changes = declaredChanges(data, existsSync(registry) ? await json(registry) : undefined);
    await writeFile(page, reviewPage(data));
    snapshot = join(root, ".review", `${m.id}-${profile.name}.json`);
    await mkdir(join(root, ".review"), { recursive: true, mode: 0o700 });
    await save(snapshot, data);
  }
  const player = quickTime ? "QuickTime Player" : "review page (default browser)", review = "human audiovisual approval pending until the reviewer reports a verdict";
  if (process.platform !== "darwin") {
    scalar("watch", "manual review", { player: page ? "review page" : "MP4", artifact: resolve(file), ...(page ? { page: resolve(page), url: await reviewUrl(root, snapshot, file) } : {}), instruction: "Open the loopback URL for Send, or the offline page for copy fallback. Watch and listen, then report an explicit audiovisual verdict.", review });
    return;
  }
  const hosts = (await skillConfig()).watchHosts ?? [];
  const details: Record<string, string | number> = {};
  if (hosts.length) {
    const localIdle = await readWatchIdle();
    const readings = localIdle !== null && localIdle < 300 ? [] : await Promise.all(hosts.map(async host => ({ host, idle: await readWatchIdle(host) })));
    const selected = chooseWatchHost(localIdle, readings);
    if (selected.host) {
      // Manifest IDs contain only safe filename characters; keep ~ unquoted for remote home expansion.
      const remotePath = `~/Movies/create-video/${basename(page || file)}`;
      await capture(["ssh", ...watchSshOptions, selected.host, "mkdir -p ~/Movies/create-video"], root);
      if (page) {
        // The page plays the MP4 beside it by relative name.
        await capture(["rsync", "-e", `ssh ${watchSshOptions.join(" ")}`, file, page, `${selected.host}:~/Movies/create-video/`], root);
        await capture(["ssh", ...watchSshOptions, selected.host, `open ${remotePath}`], root);
      } else {
        await capture(["rsync", "-e", `ssh ${watchSshOptions.join(" ")}`, file, `${selected.host}:${remotePath}`], root);
        const close = quickTimeCloseScript(`/Movies/create-video/${basename(file)}`).map(arg => `'${arg}'`).join(" ");
        await capture(["ssh", ...watchSshOptions, selected.host, `${close} && open -a 'QuickTime Player' ${remotePath}`], root);
      }
      scalar("watch", "opened", { player, host: selected.host, remote_path: remotePath, artifact: relative(root, file), review });
      return;
    }
    details.host = "local";
    details.reason = selected.reason;
    details.idle = [{ host: "local", idle: localIdle }, ...readings].map(({ host, idle }) => `${host}: ${idle === null ? "unreachable" : `${idle}s`}`).join("; ");
  }
  const url = page ? await reviewUrl(root, snapshot, file) : "";
  if (page) await capture(["open", url], root);
  else {
    await capture(quickTimeCloseScript(file), root);
    await capture(["open", "-a", "QuickTime Player", file], root);
  }
  scalar("watch", "opened", { player, artifact: relative(root, file), ...(page ? { page, url } : {}), ...details, review });
}
async function cleanup(root: string, m: Manifest, flags: Record<string, string>) {
  const shared = await lstat(join(root, ".cache/share.json")).then(() => true, (error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  });
  if (shared) throw new VideoError("CLEANUP_SHARED", "this project was shared; the sharing tool that wrote the journal must clean it so remote revisions are cleaned too", 1);
  const removals = await localRemovals(root, m.id);
  console.log(renderAxiRows({ label: flags["dry-run"] ? "would remove" : "cleanup plan", rows: removals }));
  let freedBytes = 0;
  if (!flags["dry-run"]) for (const item of removals) {
    await rm(item.target);
    freedBytes += item.bytes;
    scalar("removed", item.target, { bytes: item.bytes });
  }
  scalar("cleanup", flags["dry-run"] ? "dry-run" : "ok", { removed: flags["dry-run"] ? 0 : removals.length, freed_bytes: freedBytes, planned_bytes: removals.reduce((sum, item) => sum + item.bytes, 0) });
}
async function check(root: string) {
  const issues: { item: string; state: string; fix: string }[] = [];
  for (const [cmd, fix] of [["bun", "brew install oven-sh/bun/bun"], ["node", "brew install node"], ["ffmpeg", "brew install ffmpeg"], ["ffprobe", "brew install ffmpeg"]]) if (!Bun.which(cmd!)) issues.push({ item: cmd!, state: "missing", fix: fix! });
  // Agents that never load SKILL.md run the bare command name; keep it resolvable.
  if (Bun.which(TOOL) === null) issues.push({ item: `${TOOL} on PATH`, state: "missing", fix: `mkdir -p ~/.local/bin && ln -s ${JSON.stringify(join(ROOT, "create-video.ts"))} ~/.local/bin/${TOOL}` });
  // HyperFrames and Chrome are pinned per project; outside one there is nothing to verify and nothing to write.
  const project = existsSync(join(root, "video.json"));
  if (!project) scalar("HyperFrames + Chrome", "per project", { reason: `no video.json in ${root}`, next: `run check inside a project (${TOOL} new <slug> creates one)` });
  else if (!existsSync(join(root, "node_modules/.bin/hyperframes"))) issues.push({ item: "HyperFrames + Chrome", state: "unverified", fix: `cd ${JSON.stringify(root)} && bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure` });
  else {
    await mkdir(join(root, ".cache/tmp"), { recursive: true });
    try {
      const report = object(JSON.parse(await capture([hyperframes(root), "doctor", "--json"], root)));
      await save(join(root, ".cache/doctor.json"), report);
      if (!Array.isArray(report.checks)) throw new Error("doctor returned no dependency checks");
      const checks = report.checks.map(object);
      for (const name of ["Node.js", "FFmpeg", "FFprobe", "Chrome"]) {
        const result = checks.find(c => c.name === name);
        if (!result || result.ok !== true) issues.push({ item: `HyperFrames ${name}`, state: "failed", fix: `cd ${JSON.stringify(root)} && bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure${result?.hint ? `; ${result.hint}` : ""}` });
      }
      const chrome = await capture([hyperframes(root), "browser", "path"], root);
      if (!chrome || !existsSync(chrome)) throw new Error("Chrome executable path unavailable");
    } catch (error) { issues.push({ item: "HyperFrames + Chrome", state: "failed", fix: `cd ${JSON.stringify(root)} && bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure; inspect .cache/doctor.json: ${error instanceof Error ? error.message : String(error)}` }); }
  }
  if (existsSync(join(root, "capture.ts"))) {
    try { await capture(["bun", "-e", 'import { chromium } from "playwright"; import { existsSync } from "node:fs"; if (!existsSync(chromium.executablePath())) throw new Error("Playwright Chromium is missing");'], root); }
    catch { issues.push({ item: "capture Playwright Chromium", state: "missing", fix: `cd ${JSON.stringify(root)} && bun install && bunx playwright install chromium` }); }
  }
  if (!existsSync(python) && !Bun.which("uv")) issues.push({ item: "uv (Phonon setup)", state: "missing", fix: "brew install uv" });
  if (!existsSync(python)) issues.push({ item: "Phonon", state: "missing", fix: setup });
  else try { await capture([python, worker, "--runtime", runtime, "--check"], root); }
  catch (error) { issues.push({ item: "Phonon", state: "invalid", fix: `${setup}; ${error instanceof Error ? error.message : String(error)}` }); }
  const whisper = whisperRuntime();
  if (!existsSync(whisper.binary) && !Bun.which("cmake")) issues.push({ item: "cmake (Whisper build)", state: "missing", fix: "brew install cmake" });
  if (!existsSync(whisper.binary)) issues.push({ item: "Whisper (audio audit)", state: "missing", fix: whisper.setup });
  else try { await capture([whisper.binary, "--help"], root); }
  catch (error) { issues.push({ item: "Whisper (audio audit)", state: "invalid", fix: `${whisper.setup}; check HYPERFRAMES_WHISPER_PATH: ${error instanceof Error ? error.message : String(error)}` }); }
  if (!existsSync(whisper.model)) issues.push({ item: "Whisper small.en model (pronounce test, audio audit)", state: "missing", fix: whisper.modelSetup });
  if (existsSync(join(root, "video.json"))) {
    const m = validateManifest(await json(join(root, "video.json"))), readiness = await commonInitialismReadiness(m.voice);
    scalar("pronunciation", m.voice, { verified: readiness.verified.join(", ") || "(none)", missing: readiness.missing.join(", ") || "(none)", next: readiness.next.join("; ") || "(none)" });
    scalar("kit", kitStatus(await kitDrift(root)));
  }
  await skillConfig();
  console.log(renderAxiRows({ label: "issues", rows: issues, empty: "Bun, Node, FFmpeg, HyperFrames Chrome, pinned Phonon assets and shared Whisper ready; no install performed" }));
  if (issues.length) {
    process.exitCode = 1;
    return { code: "CHECK_FAILED", message: `${issues.length} dependency checks failed: ${issues.map(issue => issue.item).join(", ")}` };
  }
}
// Skill-owned project files. `new` copies them once, so kit fixes reach an existing project only through `kit refresh`.
// video.json, sections/, custom/, capture.ts and package.json stay project-owned and are never compared or touched.
const KIT_FILES = ["kit", "check-kit.mjs", "prepare.mjs", "hyperframes.sh"];
async function kitDrift(root: string) {
  const template = join(ROOT, "templates/project"), stale: string[] = [];
  for (const entry of KIT_FILES) {
    const files = (await stat(join(template, entry))).isDirectory() ? (await readdir(join(template, entry), { recursive: true, withFileTypes: true })).filter(f => f.isFile()).map(f => relative(template, join(f.parentPath, f.name))) : [entry];
    for (const rel of files.sort()) if (!existsSync(join(root, rel)) || !(await readFile(join(root, rel))).equals(await readFile(join(template, rel)))) stale.push(rel);
  }
  return stale;
}
function kitStatus(stale: string[]) { return stale.length ? `stale: ${stale.length} files differ from the skill; run ${TOOL} kit refresh` : "current"; }
async function kit(root: string, args: string[]) {
  if (args.length && args[0] !== "refresh") throw new VideoError("ARGUMENTS", `kit takes no argument or "refresh", got: ${args[0]}`, 2);
  const stale = await kitDrift(root);
  if (args[0] !== "refresh" || !stale.length) { scalar("kit", stale.length ? "stale" : "current", { files: stale.join(", ") || "(none)" }, stale.length ? ["kit refresh"] : []); return; }
  // Keep the replaced copies: a project may have edited its kit by hand.
  const backup = join(root, ".cache", `kit-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  for (const rel of stale) {
    if (existsSync(join(root, rel))) { await mkdir(dirname(join(backup, rel)), { recursive: true }); await cp(join(root, rel), join(backup, rel)); }
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await cp(join(ROOT, "templates/project", rel), join(root, rel));
  }
  scalar("kit", "refreshed", { files: stale.join(", "), backup: existsSync(backup) ? backup : "(nothing replaced)", next: "node check-kit.mjs, then compose, lint and storyboard; inspect the stills before re-export" });
}
async function captureScreens(root: string, flags: Record<string, string>) {
  if (!existsSync(join(root, "capture.ts"))) throw new VideoError("NO_CAPTURE_SCRIPT", "capture.ts is missing; copy Tools/templates/examples/capture.example.ts to the project root and configure its origin and states");
  // Without node_modules Bun silently auto-installs an unpinned playwright; require the locked project install instead.
  if (!existsSync(join(root, "node_modules/playwright/package.json"))) throw new VideoError("PLAYWRIGHT_MISSING", "project Playwright is not installed", 2, { fix: `cd ${JSON.stringify(root)} && bun install --frozen-lockfile && bunx playwright install chromium` });
  try { await run(root, ["nice", "-n", "10", "bun", "--no-install", "capture.ts", ...(flags.only ? ["--only", flags.only] : [])], join(root, ".cache/capture.log")); }
  catch (error) {
    // The runner's own error ("c12 act (failure still ...): ...") beats "nice exited 1".
    const reason = error instanceof VideoError ? scriptError(String(error.details.log_tail ?? "")) : undefined;
    if (reason) throw new VideoError("CAPTURE_FAILED", reason, 1, { ...(error as VideoError).details });
    throw error;
  }
  scalar("capture", "ok", { manifest: join(root, "capture/manifest.json"), log: ".cache/capture.log" });
}
function help(command: string) {
  if (command === "script") {
    scalar("usage", `${TOOL} script`, { checks: "meta labels, how-to opening/orientation/recovery/recap, narration length and pacing; no capture assets required", timing: "measured checks use current narration; otherwise pending narrate", captures: "missing capture manifest states, clips or referenced marks are pending; rows name missing marks, never placeholders" });
    return;
  }
  if (command === "capture") {
    scalar("usage", `${TOOL} capture [--only id,id]`, { script: "trusted project-root capture.ts importing ./kit/capture.ts", privacy: "video.json privacy.mode must be synthetic or internal-real-data with optIn and blur selectors", output: "capture/manifest.json, raw/, clips/, stills/; private permissions", run: "nice -n 10 bun capture.ts; no playback or credential persistence" });
    return;
  }
  if (command === "pronounce") {
    scalar("usage", `${TOOL} pronounce check | pronounce test TOKEN [--candidates 'raw|hyphenated|respelling'] [--kind initialism|word] [--hear 'accepted|forms'] [--save]`, {
      check: "read-only: fail on every unknown narration acronym for the selected voice/model",
      test: "three standard sentence contexts per candidate, pinned Phonon + shared Whisper small.en",
      save: "save the passing winner only to video.json pronounce; shared lexicon JSON is a proposal, never automatically written",
      interpretation: "--kind/--hear test a proposed ASR interpretation; a new interpretation needs the reviewer's shared registry approval before --save",
    });
    return;
  }
  if (command === "feedback") {
    scalar("usage", `${TOOL} feedback "<problem> -> <fix>" [--kind friction|missing|bug|none]`, {
      clean_run: `${TOOL} feedback --kind none none`,
      list: `${TOOL} feedback --list [--all] [--since 7d]`,
      resolve: `${TOOL} feedback --resolve ID --note "<fix or reason>"`,
      storage: "${XDG_STATE_HOME:-~/.local/state}/create-video/feedback.jsonl; append-only",
      text: "nonempty, at most 1000 characters, no newlines or obvious secrets; default kind=friction",
      delivery: "local log only; fix or delegate friction before closing using the local feedback log",
    });
    return;
  }
  if (command === "review") {
    scalar("usage", `${TOOL} review take|restore ID|done ID --item N1=applied|declined|needs-evidence[:reason] ...|status`, {
      queue: "<project>/.review/{outbox,taken,done}; take atomically claims the oldest batch; restore after failed delivery; done records each stable item ID; status exits nonzero until every submitted item has a disposition",
      integration: "harness-neutral local files; queue acknowledgement is not delivery or approval",
    });
    return;
  }
  if (command === "cleanup") {
    scalar("usage", `${TOOL} cleanup [--dry-run]`, { approval: "run only after the reviewer approves the cut", removes: ".cache/video.pre-*.json and regular .cache/export intermediates; never dist", safety: "requires a nonempty regular exported MP4; projects with a sharing journal must use the tool that wrote it" });
    return;
  }
  scalar("usage", `${TOOL} [--project DIR] ${command === "home" ? "<verb>" : command}`, {
    verbs: `new <slug> [--dir PROJECT_DIR] [--voice ${Object.keys(voices).join("|")}] [--title TEXT] [--example]; check; kit [refresh]; script; capture [--only id,id]; lint; audit; narrate; compose; storyboard [--at settle|start]; export [--profile drive|pr|master]; watch [--profile drive|pr|master] [--player page|quicktime]; review take|restore|done|status; cleanup [--dry-run]`,
    defaults: "new_dir=~/Videos/explainers/<slug>; voice=trevor; project=cwd; storyboard=settle; export=master; watch=loopback review URL with Send plus offline dist/<id>-<profile>-review.html copy fallback; opens automatically on macOS, manual elsewhere",
    setup: "new copies the pinned project without installing; run bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure in the project; check prints the explicit shared Phonon setup command",
    environment: "CREATE_VIDEO_HOME overrides the default project parent; XDG_DATA_HOME selects the shared Phonon data root; telemetry disabled on every HyperFrames subprocess",
    feedback: 'feedback "<problem> -> <fix>" [--kind friction|missing|bug|none]; feedback --list [--all] [--since 7d]; feedback --resolve ID --note TEXT',
    pronunciation: "pronounce check; pronounce test TOKEN [--candidates 'raw|hyphenated|respelling'] [--save]; narration fails closed on unknown acronyms",
  });
}
async function main() {
  const { command, flags, args } = parseArgs(process.argv.slice(2));
  if (flags.help) return help(command);
  const root = resolve(flags.project ?? process.cwd());
  if (command === "feedback") return feedback(args, flags, root);
  if (command === "review") {
    const result = await runReviewCli(root, args);
    console.log(result.output); process.exitCode = result.exitCode; return;
  }
  if (command === "new") {
    const dest = projectDirectory(args[0]!, flags.dir, process.env.CREATE_VIDEO_HOME);
    await refuseGitProject(dest, args[0]!);
    if (existsSync(dest) && (await readdir(dest)).length) throw new VideoError("DESTINATION_NOT_EMPTY", `refusing to overwrite ${dest}; --dir is the project directory itself, not its parent`);
    await mkdir(dest, { recursive: true });
    for (const file of await readdir(join(ROOT, "templates/project"))) await cp(join(ROOT, "templates/project", file), join(dest, file), { recursive: true, errorOnExist: true, force: false });
    const m = validateManifest(await json(flags.example ? join(ROOT, "templates/examples/catalog.video.json") : join(dest, "video.json")));
    m.id = args[0]!; m.title = flags.title ?? (flags.example ? m.title : args[0]!); m.voice = validateVoice(flags.voice ?? m.voice);
    await save(join(dest, "video.json"), m);
    const readiness = await commonInitialismReadiness(m.voice);
    scalar("new", "ok", { project: dest, voice: m.voice, beats: m.beats.length, installed: false, setup: `cd ${JSON.stringify(dest)} && bun install --frozen-lockfile && ./node_modules/.bin/hyperframes browser ensure`, verified_initialisms: readiness.verified.join(", ") || "(none)", missing_initialisms: readiness.missing.join(", ") || "(none)" }, [`--project ${JSON.stringify(dest)} check`]); return;
  }
  if (command === "check") return check(root);
  if (!existsSync(join(root, "video.json"))) {
    if (command !== "home") throw new VideoError("NO_PROJECT", `no video.json in ${root}`, 2, { next: `${TOOL} new demo` });
    scalar("projects", "0 of 0", { directory: root, empty: "no video.json here" }, ["new demo", "--help"]); return;
  }
  const m = validateManifest(await json(join(root, "video.json")));
  if (command === "script") {
    let timeline: Timeline | undefined;
    try { timeline = await currentTimeline(root, m); }
    catch (error) { if (!(error instanceof VideoError) || error.code !== "STALE_NARRATION") throw error; }
    const script = validateScript(m, timeline);
    printPacing(script);
    const clips = new Map<string, Set<string>>();
    for (const beat of script.beats) for (const shot of beat.shots) if (shot.layout === "screen") {
      if (typeof shot.clip !== "string") throw new VideoError("INVALID_SHOTS", "screen.clip requires a capture state id");
      let marks = clips.get(shot.clip);
      if (!marks) clips.set(shot.clip, marks = new Set());
      for (const field of ["sync", "callouts", "zoom"]) if (Array.isArray(shot[field])) {
        for (const entry of shot[field]) {
          const mark = object(entry).mark;
          if (typeof mark === "string") marks.add(mark);
        }
      }
    }
    const pending: { clip: string; missing_marks: string; fix: string }[] = [];
    let captured: { states?: { id?: string; clip?: string; marks?: { name: string }[] }[] } = {};
    try { captured = object(await json(join(root, "capture/manifest.json"))); }
    catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error; }
    for (const [clip, marks] of clips) {
      const state = captured.states?.find(s => s.id === clip);
      const missing = [...marks].filter(name => !state?.marks?.some(mark => mark.name === name));
      if (!state?.clip || !existsSync(join(root, state.clip)) || missing.length) pending.push({ clip, missing_marks: missing.join(", "), fix: `run create-video capture --only ${clip} after script approval` });
    }
    if (pending.length) console.log(renderAxiRows({ label: "pending", rows: pending }));
    scalar("script", "ok", { timing: timeline ? "measured" : "pending narrate", pending_captures: pending.length });
    return;
  }
  if (command === "pronounce") {
    console.log(JSON.stringify(await pronounceCommand(root, m, args, flags), null, 2));
    return process.exitCode ? { code: "PRONUNCIATION_FINDINGS", message: "no pronunciation candidate passed all three contexts" } : undefined;
  }
  if (command === "home") {
    scalar("project", m.id, { title: m.title, audience: m.audience, voice: m.voice, chapters: m.chapters.length, beats: m.beats.length, timeline: existsSync(join(root, "timeline.json")), render: existsSync(join(root, "out/render.mp4")) }, ["check", "narrate", "storyboard", "export --profile drive"]); return;
  }
  if (command === "kit") return kit(root, args);
  if (command === "compose") { scalar("compose", "ok", { ...await compose(root), kit: kitStatus(await kitDrift(root)) }); return; }
  if (command === "capture") return captureScreens(root, flags);
  if (command === "narrate") return narrate(root, m);
  if (command === "audit") {
    const result = await auditProject(root, { ...m, pronounce: await projectPronunciations(m) }, await currentTimeline(root, m), await projectPronunciationRules(m));
    console.log(JSON.stringify(result, null, 2));
    if (result.findings.length) process.exitCode = 1;
    return result.findings.length ? { code: "AUDIT_FINDINGS", message: narrationAuditMessage(result.findings, m) } : undefined;
  }
  if (command === "lint") {
    let validatedNarration = false, narration = "current";
    // Stale narration keeps upstream audio warnings (film_silent); say why instead of leaving them unexplained.
    try { await currentTimeline(root, m); validatedNarration = true; } catch (error) { narration = `not validated, audio warnings kept: ${error instanceof Error ? error.message : String(error)}`; }
    const result = await lintProject(root, validatedNarration);
    console.log(JSON.stringify({ ...result, narration }, null, 2));
    if (result.findings.length) process.exitCode = 1;
    const first = result.findings[0];
    return first ? { code: "LINT_FINDINGS", message: `${result.findings.length} rendered lint findings; first: rule ${first.rule}${first.time === null ? "" : ` at ${first.time}s`} ${first.selector}: ${first.message}` } : undefined;
  }
  if (command === "storyboard") return storyboard(root, m, flags);
  if (command === "export") return exportVideo(root, m, flags);
  if (command === "watch") return watchExport(root, m, flags);
  if (command === "cleanup") return cleanup(root, m, flags);
}
if (import.meta.main) {
  const argv = process.argv.slice(2);
  let command = "", root = process.cwd();
  // Recover the verb even when argument validation fails, without persisting raw arguments.
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const [key, ...value] = arg.slice(2).split("=");
      if (key === "project") root = resolve(value.length ? value.join("=") : argv[i + 1] ?? root);
      if (!value.length && !["help", "dry-run", "example", "list", "all", "save"].includes(key!)) i++;
    } else if (!arg.startsWith("-") && !command) command = arg;
  }
  command ||= "home";
  try {
    const failure = await main();
    const exit = Number(process.exitCode ?? 0);
    if (exit && command !== "feedback") {
      const detail = failure || { code: "EXECUTION_FAILED", message: `${command} failed` };
      await captureFailure(command, root, exit, detail.code, detail.message).catch(error => console.error(`feedback capture failed: ${error.message}`));
    }
  } catch (error) {
    const e = error instanceof VideoError ? error : new VideoError("EXECUTION_FAILED", error instanceof Error ? error.message : String(error), 1);
    console.log(renderAxiError({ code: e.code, message: e.message, details: e.details }));
    process.exitCode = e.exit;
    await captureFailure(command, root, e.exit, e.code, e.message).catch(error => console.error(`feedback capture failed: ${error.message}`));
  }
}
