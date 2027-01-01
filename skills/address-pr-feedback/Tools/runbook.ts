#!/usr/bin/env bun
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

type Shape = "text" | "empty-array" | "boolean" | "oid" | "commands-results" | "same-head" | "https-url" | "answer-key";
type Definition = { name: string; stages: { name: string; evidence: Record<string, Shape>; complete_when?: { key: string; equals: false } }[] };
type Stage = string;
type Evidence = Record<string, unknown>;
type Run = { version: 1; runbook?: string; id: string; title: string; stages: { stage: Stage; evidence: Evidence }[]; ended?: { unverified: true; reason: string; at: string } };
const shapes = ["text", "empty-array", "boolean", "oid", "commands-results", "same-head", "https-url", "answer-key"];
export function validateRunbook(raw: unknown): Definition {
  demand(object(raw) && Object.keys(raw).every(key => ["name", "stages"].includes(key)) && text(raw.name) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw.name) && raw.name.length <= 64 && Array.isArray(raw.stages) && raw.stages.length >= 2, "Invalid runbook definition");
  const seen = new Set<string>();
  for (const entry of raw.stages) {
    demand(object(entry) && Object.keys(entry).every(key => ["name", "evidence", "complete_when"].includes(key)) && text(entry.name) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name) && !seen.has(entry.name), "Invalid or duplicate runbook stage");
    seen.add(entry.name);
    demand(object(entry.evidence) && Object.keys(entry.evidence).length > 0 && Object.entries(entry.evidence).every(([key, shape]) => /^[a-z][a-z0-9_]*$/.test(key) && typeof shape === "string" && shapes.includes(shape)), "Invalid runbook evidence shapes");
    if (Object.values(entry.evidence).includes("same-head")) demand(entry.evidence.head === "oid", "same-head evidence requires an oid head");
    if (entry.complete_when !== undefined) demand(object(entry.complete_when) && Object.keys(entry.complete_when).length === 2 && entry.complete_when.equals === false && typeof entry.complete_when.key === "string" && entry.evidence[entry.complete_when.key] === "boolean", "Invalid runbook completion condition");
  }
  demand(raw.stages[0].name === "intake" && Object.keys(raw.stages[0].evidence).length === 1 && raw.stages[0].evidence.title === "text", "Runbook must start with intake.title text");
  const ready = raw.stages.findIndex(entry => entry.name === "merge-ready"), merged = raw.stages.findIndex(entry => entry.name === "merged");
  demand(merged < 0 || ready >= 0 && ready < merged && raw.stages[ready].evidence.head === "oid" && raw.stages[ready].evidence.ready_to_merge === "same-head" && raw.stages[merged].evidence.head === "oid", "Merged requires an earlier exact-head merge-ready gate");
  return raw as Definition;
}

let definition: Definition, stages: string[], required: Record<string, string[]>;
function configure(path: string) {
  definition = validateRunbook(JSON.parse(readFileSync(path, "utf8")));
  stages = definition.stages.map(entry => entry.name);
  required = Object.fromEntries(definition.stages.map(entry => [entry.name, Object.keys(entry.evidence)]));
}
const HELP = `Usage: bun runbook.ts <command> [options]

Commands:
  start --title TITLE                 Create a run at intake; never overwrite
  status                             Print run, completed stages and next gate
  advance STAGE --evidence VALUE...   Record the next completed stage only
  check                              Exit 1 with missing evidence until complete
  end --unverified --reason TEXT      End without claiming missing verification

Options:
  --run ID       Select one run when a worktree has multiple runs
  --state PATH   Use this exact state file instead of Git; relative to cwd
  -h, --help     Show help without reading or creating state

Evidence: repeat JSON objects or key=text values; duplicate/unknown keys fail.
Use the stages and evidence keys declared in the skill's runbook.json.
See SKILL.md for required keys and structured values. Evidence records claims,
not authenticated approvals or live checks. Never store credentials or payloads.

Default: <git rev-parse --absolute-git-dir>/runbook/<run-id>.json.
start prints the generated run id and absolute state path. With one run, later
commands select it automatically; with several, use --run or --state explicitly.
Successful data commands print one JSON object. Errors go to stderr, exit 1.
check prints a JSON report even when incomplete. Completion follows runbook.json.
An unverified end is terminal: status is "ended, not verified", complete stays
false, and check exits 1. Its reason and timestamp preserve why proof is missing.
Ended runs cannot advance or change their reason; start a new run to resume work.
State remains in the Git admin directory. Preserve all run records outside it
before removing a linked worktree; --state can read the preserved files later.
The vendored checker reads ../runbook.json relative to its own Tools directory.
`;
const object = (value: unknown): value is Evidence => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const oid = (value: unknown) => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const answerKeyParts = ["exists", "rules", "facts", "cases", "held_out", "checker", "baseline", "approval"];
const answerKey = (value: unknown) => object(value) && (value.applies === true ? answerKeyParts.every(part => text(value[part])) : value.applies === false && text(value.reason));
function demand(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }

function missing(stage: Stage, evidence: Evidence): string[] {
  return required[stage].filter(key => {
    const value = evidence[key];
    const shape = definition.stages.find(entry => entry.name === stage)!.evidence[key];
    if (shape === "empty-array") return !Array.isArray(value) || value.length !== 0;
    if (shape === "boolean") return typeof value !== "boolean";
    if (shape === "oid") return !oid(value);
    if (shape === "commands-results") return !Array.isArray(value) || value.length === 0 || value.some(row => !object(row) || !text(row.command) || !text(row.result));
    if (shape === "same-head") return !object(value) || value.head !== evidence.head || !text(value.source);
    if (shape === "answer-key") return !answerKey(value);
    if (shape === "https-url") {
      if (!text(value)) return true;
      try { return new URL(value).protocol !== "https:"; } catch { return true; }
    }
    return !text(value);
  }).map(key => `${stage}.${key}`);
}

function load(path: string): Run {
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  demand(object(raw) && raw.version === 1 && text(raw.id) && text(raw.title) && Array.isArray(raw.stages) && raw.stages.length > 0 && raw.stages.length <= stages.length, "Invalid runbook state or unsupported version");
  demand(raw.runbook === definition.name || raw.runbook === undefined && definition.name === "build-feature", "Runbook state belongs to a different runbook");
  if (raw.ended !== undefined) {
    const ended = raw.ended;
    demand(object(ended) && Object.keys(ended).length === 3 && ended.unverified === true && text(ended.reason) && text(ended.at) && Number.isFinite(Date.parse(ended.at)), "Invalid runbook end");
  }
  raw.stages.forEach((entry, index) => {
    demand(object(entry) && entry.stage === stages[index] && object(entry.evidence), "Invalid runbook stage history: stages must be contiguous from intake");
    demand(Object.keys(entry.evidence).every(key => required[stages[index]!].includes(key)), `Unknown evidence key in ${entry.stage}`);
  });
  const run = raw as Run;
  demand(run.stages[0]!.evidence.title === run.title, "Invalid runbook title evidence");
  const merged = run.stages.find(entry => entry.stage === "merged");
  const ready = run.stages.find(entry => entry.stage === "merge-ready");
  if (merged) demand(merged.evidence.head === ready!.evidence.head, "Merged head differs from the merge-ready head");
  for (let index = 0; index < run.stages.length - 1; index++) {
    const condition = definition.stages[index]!.complete_when;
    if (condition) demand(run.stages[index]!.evidence[condition.key] !== condition.equals, "No deployment was triggered by this merge");
  }
  return run;
}

function report(path: string, run: Run) {
  const last = run.stages.at(-1)!.stage;
  const condition = definition.stages[run.stages.length - 1]!.complete_when;
  const next = condition && run.stages.at(-1)!.evidence[condition.key] === condition.equals ? null : stages[run.stages.length] ?? null;
  const absent = run.stages.flatMap(entry => missing(entry.stage, entry.evidence));
  if (next) absent.push(...required[next].map(key => `${next}.${key}`));
  return { run: run.id, title: run.title, state: path, stage: last, completed: run.stages.map(entry => entry.stage), next, missing: absent, complete: !run.ended && absent.length === 0 && next === null,
    ...(run.ended ? { status: "ended, not verified", ended: run.ended } : {}) };
}

function evidenceFrom(values: string[], stage: Stage): Evidence {
  const evidence: Evidence = {};
  for (const value of values) {
    let entry: unknown;
    if (value.trimStart().startsWith("{")) entry = JSON.parse(value);
    else {
      const equals = value.indexOf("=");
      demand(equals > 0, "Text evidence must be key=text; use a JSON object for structured evidence");
      entry = { [value.slice(0, equals)]: value.slice(equals + 1) };
    }
    demand(object(entry), "Evidence must be a JSON object or key=text");
    for (const [key, value] of Object.entries(entry)) {
      demand(required[stage].includes(key), `Unknown evidence key for ${stage}: ${key}`);
      demand(!Object.hasOwn(evidence, key), `Duplicate evidence key: ${key}`);
      evidence[key] = value;
    }
  }
  return evidence;
}

function main() {
  const { values, positionals } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: {
    title: { type: "string" }, run: { type: "string" }, state: { type: "string" }, evidence: { type: "string", multiple: true }, help: { type: "boolean", short: "h" },
    unverified: { type: "boolean" }, reason: { type: "string" },
  } });
  if (values.help) { console.log(HELP); return; }
  configure(resolve(import.meta.dir, "../runbook.json"));
  const [command, target] = positionals;
  demand(command && ["start", "status", "advance", "check", "end"].includes(command), "Expected start, status, advance, check or end; use --help");
  demand(positionals.length === (command === "advance" ? 2 : 1), "Unexpected or missing positional argument");
  demand(values.state === undefined || text(values.state), "--state must be a nonempty path");
  demand(!(values.state !== undefined && values.run !== undefined), "Use --run or --state, not both");
  demand(values.run === undefined || /^[a-z0-9][a-z0-9-]{0,79}$/.test(values.run), "Invalid --run id");
  demand(command === "start" ? text(values.title) && values.run === undefined : values.title === undefined, "--title is required only for start; --run selects an existing run");
  demand(command === "advance" || values.evidence === undefined, "--evidence is only valid with advance");
  demand(command !== "advance" || stages.includes(target as Stage), `Unknown stage: ${target}`);
  demand(command === "end" ? values.unverified === true && text(values.reason) : values.unverified === undefined && values.reason === undefined, "end requires --unverified --reason TEXT; these options are only valid with end");
  // Parse before creating a directory or lock, even for malformed advance inputs.
  const evidence = command === "advance" ? evidenceFrom(values.evidence ?? [], target as Stage) : undefined;
  const id = command === "start" ? randomUUID() : values.run;
  let path: string;
  if (values.state !== undefined) path = resolve(values.state);
  else {
    const git = Bun.spawnSync(["git", "rev-parse", "--absolute-git-dir"], { stdout: "pipe", stderr: "pipe" });
    demand(git.exitCode === 0, "Not in a Git worktree; use --state PATH for isolated state");
    const directory = join(git.stdout.toString().trim(), "runbook");
    let selected = id;
    if (!selected) {
      let files: string[];
      try { files = readdirSync(directory).filter(file => file.endsWith(".json")).sort(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; files = []; }
      demand(files.length > 0, "No runbook runs; use start --title TITLE");
      demand(files.length === 1, `Multiple runbook runs; select --run ID: ${files.map(file => file.slice(0, -5)).join(", ")}`);
      selected = files[0]!.slice(0, -5);
    }
    path = join(directory, `${selected}.json`);
  }
  if (command === "status" || command === "check") {
    const result = report(path, load(path));
    console.log(JSON.stringify(result, null, 2));
    if (command === "check" && !result.complete) process.exitCode = 1;
    return;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = `${path}.lock`;
  let fd: number;
  try { fd = openSync(lock, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Run is locked: ${lock}; wait for its writer, or inspect an abandoned lock before removing it`);
    throw error;
  }
  try {
    let run: Run;
    if (command === "start") {
      run = { version: 1, runbook: definition.name, id: id!, title: values.title!, stages: [{ stage: "intake", evidence: { title: values.title! } }] };
      writeFileSync(path, JSON.stringify(run, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    } else {
      run = load(path);
      demand(!run.ended, "Run ended, not verified; start a new run instead of rewriting its outcome");
      if (command === "end") {
        demand(!report(path, run).complete, "Run is already complete; refusing an unverified end");
        run.ended = { unverified: true, reason: values.reason!, at: new Date().toISOString() };
      } else {
        const recorded = run.stages.find(entry => entry.stage === target), shapes = definition.stages.find(entry => entry.name === target)!.evidence;
        // Runs recorded before the answer-key gate existed can add that one missing key; nothing recorded can change.
        const late = recorded !== undefined && Object.keys(evidence!).length > 0 && Object.keys(evidence!).every(key => shapes[key] === "answer-key" && !Object.hasOwn(recorded.evidence, key));
        demand(!recorded || late, `Stage ${target} is already recorded; re-advance is refused`);
        if (recorded) Object.assign(recorded.evidence, evidence);
        const current = report(path, run);
        demand(late || current.next === target, `Cannot advance to ${target}; next stage is ${current.next ?? "none (run complete)"}`);
        const absent = [...run.stages.flatMap(entry => missing(entry.stage, entry.evidence)), ...(late ? [] : missing(target as Stage, evidence!))];
        demand(absent.length === 0, `Missing or invalid evidence: ${absent.join(", ")}`);
        const ready = run.stages.find(entry => entry.stage === "merge-ready");
        if (target === "merged") demand(evidence!.head === ready!.evidence.head, "Merged head differs from the merge-ready head");
        if (!late) run.stages.push({ stage: target as Stage, evidence: evidence! });
      }
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary, JSON.stringify(run, null, 2) + "\n", { flag: "wx", mode: 0o600 });
        renameSync(temporary, path);
      } finally {
        try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      }
    }
    console.log(JSON.stringify(report(path, run), null, 2));
  } finally { closeSync(fd); unlinkSync(lock); }
}

if (import.meta.main) {
  try { main(); } catch (error) {
    console.error(`runbook: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
