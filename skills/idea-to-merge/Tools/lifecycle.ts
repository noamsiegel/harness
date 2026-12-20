#!/usr/bin/env bun
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const stages = ["intake", "grill", "aligned", "designed", "implementing", "verified", "reviewing", "merge-ready", "merged", "deployed"] as const;
type Stage = typeof stages[number];
type Evidence = Record<string, unknown>;
type Run = { version: 1; id: string; title: string; stages: { stage: Stage; evidence: Evidence }[] };
const required: Record<Stage, string[]> = {
  intake: ["title"],
  grill: ["open_questions"],
  aligned: ["spec", "approval"],
  designed: ["design", "repo_guidance"],
  implementing: ["change"],
  verified: ["head", "commands_results", "end_to_end"],
  reviewing: ["pr_url"],
  "merge-ready": ["head", "ready_to_merge"],
  merged: ["head", "merge_commit", "deploy_triggered"],
  deployed: ["deployment", "health", "rollback"],
};
const HELP = `Usage: bun lifecycle.ts <command> [options]

Commands:
  start --title TITLE                 Create a run at intake; never overwrite
  status                             Print run, completed stages and next gate
  advance STAGE --evidence VALUE...   Record the next completed stage only
  check                              Exit 1 with missing evidence until complete

Options:
  --run ID       Select one run when a worktree has multiple runs
  --state PATH   Use this exact state file instead of Git; relative to cwd
  -h, --help     Show help without reading or creating state

Evidence: repeat JSON objects or key=text values; duplicate/unknown keys fail.
Example: advance grill --evidence '{"open_questions":[]}'
Example: advance aligned --evidence 'spec=path/to/spec' --evidence 'approval=host receipt'
See SKILL.md for required keys and structured values. Evidence records claims,
not authenticated approvals or live checks. Never store credentials or payloads.

Default: <git rev-parse --absolute-git-dir>/lifecycle/<run-id>.json.
start prints the generated run id and absolute state path. With one run, later
commands select it automatically; with several, use --run or --state explicitly.
Successful data commands print one JSON object. Errors go to stderr, exit 1.
check prints a JSON report even when incomplete. A merged run is complete only
when deploy_triggered=false; otherwise deployed evidence is required.
`;
const object = (value: unknown): value is Evidence => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const oid = (value: unknown) => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
function demand(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }

function missing(stage: Stage, evidence: Evidence): string[] {
  return required[stage].filter(key => {
    const value = evidence[key];
    if (key === "open_questions") return !Array.isArray(value) || value.length !== 0;
    if (key === "deploy_triggered") return typeof value !== "boolean";
    if (key === "head" || key === "merge_commit") return !oid(value);
    if (key === "commands_results") return !Array.isArray(value) || value.length === 0 || value.some(row => !object(row) || !text(row.command) || !text(row.result));
    if (key === "ready_to_merge") return !object(value) || value.head !== evidence.head || !text(value.source);
    if (key === "pr_url") {
      if (!text(value)) return true;
      try { return new URL(value).protocol !== "https:"; } catch { return true; }
    }
    return !text(value);
  }).map(key => `${stage}.${key}`);
}

function load(path: string): Run {
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  demand(object(raw) && raw.version === 1 && text(raw.id) && text(raw.title) && Array.isArray(raw.stages) && raw.stages.length > 0 && raw.stages.length <= stages.length, "Invalid lifecycle state or unsupported version");
  raw.stages.forEach((entry, index) => {
    demand(object(entry) && entry.stage === stages[index] && object(entry.evidence), "Invalid lifecycle stage history: stages must be contiguous from intake");
    demand(Object.keys(entry.evidence).every(key => required[stages[index]!].includes(key)), `Unknown evidence key in ${entry.stage}`);
  });
  const run = raw as Run;
  demand(run.stages[0]!.evidence.title === run.title, "Invalid lifecycle title evidence");
  const merged = run.stages[8];
  if (merged) demand(merged.evidence.head === run.stages[7]!.evidence.head, "Merged head differs from the merge-ready head");
  if (run.stages[9]) demand(merged!.evidence.deploy_triggered === true, "No deployment was triggered by this merge");
  return run;
}

function report(path: string, run: Run) {
  const last = run.stages.at(-1)!.stage;
  const next = last === "merged" && run.stages[8]!.evidence.deploy_triggered === false ? null : stages[run.stages.length] ?? null;
  const absent = run.stages.flatMap(entry => missing(entry.stage, entry.evidence));
  if (next) absent.push(...required[next].map(key => `${next}.${key}`));
  return { run: run.id, title: run.title, state: path, stage: last, completed: run.stages.map(entry => entry.stage), next, missing: absent, complete: absent.length === 0 && next === null };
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
  } });
  if (values.help) { console.log(HELP); return; }
  const [command, target] = positionals;
  demand(command && ["start", "status", "advance", "check"].includes(command), "Expected start, status, advance or check; use --help");
  demand(positionals.length === (command === "advance" ? 2 : 1), "Unexpected or missing positional argument");
  demand(values.state === undefined || text(values.state), "--state must be a nonempty path");
  demand(!(values.state !== undefined && values.run !== undefined), "Use --run or --state, not both");
  demand(values.run === undefined || /^[a-z0-9][a-z0-9-]{0,79}$/.test(values.run), "Invalid --run id");
  demand(command === "start" ? text(values.title) && values.run === undefined : values.title === undefined, "--title is required only for start; --run selects an existing run");
  demand(command === "advance" || values.evidence === undefined, "--evidence is only valid with advance");
  demand(command !== "advance" || stages.includes(target as Stage), `Unknown stage: ${target}`);
  // Parse before creating a directory or lock, even for malformed advance inputs.
  const evidence = command === "advance" ? evidenceFrom(values.evidence ?? [], target as Stage) : undefined;
  const id = command === "start" ? randomUUID() : values.run;
  let path: string;
  if (values.state !== undefined) path = resolve(values.state);
  else {
    const git = Bun.spawnSync(["git", "rev-parse", "--absolute-git-dir"], { stdout: "pipe", stderr: "pipe" });
    demand(git.exitCode === 0, "Not in a Git worktree; use --state PATH for isolated state");
    const directory = join(git.stdout.toString().trim(), "lifecycle");
    let selected = id;
    if (!selected) {
      let files: string[];
      try { files = readdirSync(directory).filter(file => file.endsWith(".json")).sort(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; files = []; }
      demand(files.length > 0, "No lifecycle runs; use start --title TITLE");
      demand(files.length === 1, `Multiple lifecycle runs; select --run ID: ${files.map(file => file.slice(0, -5)).join(", ")}`);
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
      run = { version: 1, id: id!, title: values.title!, stages: [{ stage: "intake", evidence: { title: values.title! } }] };
      writeFileSync(path, JSON.stringify(run, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    } else {
      run = load(path);
      demand(!run.stages.some(entry => entry.stage === target), `Stage ${target} is already recorded; re-advance is refused`);
      const current = report(path, run);
      demand(current.next === target, `Cannot advance to ${target}; next stage is ${current.next ?? "none (run complete)"}`);
      const absent = [...run.stages.flatMap(entry => missing(entry.stage, entry.evidence)), ...missing(target as Stage, evidence!)];
      demand(absent.length === 0, `Missing or invalid evidence: ${absent.join(", ")}`);
      if (target === "merged") demand(evidence!.head === run.stages[7]!.evidence.head, "Merged head differs from the merge-ready head");
      run.stages.push({ stage: target as Stage, evidence: evidence! });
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
    console.error(`lifecycle: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
