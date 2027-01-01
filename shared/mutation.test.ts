import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const mutants = [
  { name: "help output", before: "Usage: bun runbook.ts", after: "Wrong usage", test: "help is read-only" },
  { name: "positional validation", before: 'positionals.length === (command === "advance" ? 2 : 1)', after: "true", test: "invalid CLI inputs" },
  { name: "empty state path", before: "values.state === undefined || text(values.state)", after: "true", test: "invalid CLI inputs" },
  { name: "exclusive selection", before: "!(values.state !== undefined && values.run !== undefined)", after: "true", test: "invalid CLI inputs" },
  { name: "run traversal", before: 'values.run === undefined || /^[a-z0-9][a-z0-9-]{0,79}$/.test(values.run)', after: "true", test: "invalid CLI inputs" },
  { name: "required title", before: "text(values.title) && values.run === undefined", after: "values.title !== undefined && values.run === undefined", test: "invalid CLI inputs" },
  { name: "advance only evidence", before: 'command === "advance" || values.evidence === undefined', after: "true", test: "invalid CLI inputs" },
  { name: "unknown evidence", before: "required[stage].includes(key)", after: "true", test: "invalid CLI inputs" },
  { name: "duplicate evidence", before: "!Object.hasOwn(evidence, key)", after: "true", test: "invalid CLI inputs" },
  { name: "report identity", before: "title: run.title, state: path", after: 'title: "wrong", state: path', test: "start and status expose" },
  { name: "stage skipping", before: "current.next === target", after: "true", test: "skip missing evidence" },
  { name: "re-advance", before: "!recorded || late", after: "true", test: "skip missing evidence" },
  { name: "late answer key only", before: 'shapes[key] === "answer-key" && !Object.hasOwn(recorded.evidence, key)', after: "true", test: "a run recorded before" },
  { name: "answer key parts", before: "answerKeyParts.every(part => text(value[part]))", after: "true", test: "typed evidence rejects" },
  { name: "answer key exemption reason", before: "value.applies === false && text(value.reason)", after: "value.applies === false", test: "typed evidence rejects" },
  { name: "unresolved questions", before: "!Array.isArray(value) || value.length !== 0", after: "!Array.isArray(value)", test: "typed evidence rejects" },
  { name: "text parsing", before: "value.slice(equals + 1)", after: "value.slice(equals)", test: "text evidence and repeated" },
  { name: "merged is not deployed", before: "condition && run.stages.at(-1)!.evidence[condition.key] === condition.equals", after: "condition", test: "merged with deployment is incomplete" },
  { name: "optional deployment", before: "condition && run.stages.at(-1)!.evidence[condition.key] === condition.equals", after: "false", test: "merged without triggered deployment completes" },
  { name: "check exit status", before: 'command === "check" && !result.complete', after: "false", test: "merged with deployment is incomplete" },
  { name: "merge exact head", before: 'if (target === "merged") demand(evidence!.head === ready!.evidence.head', after: 'if (target === "merged") demand(true', test: "merge evidence cannot use a different head" },
  { name: "prior evidence", before: "const absent = run.stages.flatMap(entry => missing(entry.stage, entry.evidence));", after: "const absent: string[] = [];", test: "check reports previously damaged" },
  { name: "state version", before: "raw.version === 1", after: "true", test: "corrupt and unsupported" },
  { name: "history ordering", before: "entry.stage === stages[index]", after: "true", test: "corrupt and unsupported" },
  { name: "unknown stored evidence", before: "Object.keys(entry.evidence).every(key => required[stages[index]!].includes(key))", after: "true", test: "corrupt and unsupported" },
  { name: "recorded exact head", before: "merged.evidence.head === ready!.evidence.head", after: "true", test: "corrupt and unsupported" },
  { name: "untriggered stored deployment", before: "run.stages[index]!.evidence[condition.key] !== condition.equals", after: "true", test: "corrupt and unsupported" },
  { name: "never overwrite", before: 'writeFileSync(path, JSON.stringify(run, null, 2) + "\\n", { flag: "wx", mode: 0o600 });', after: 'writeFileSync(path, JSON.stringify(run, null, 2) + "\\n", { flag: "w", mode: 0o600 });', test: "start never overwrites" },
  { name: "writer exclusion", before: 'openSync(lock, "wx", 0o600)', after: 'openSync(lock, "w", 0o600)', test: "writer locks reject" },
  { name: "explicit relative path", before: "path = resolve(values.state)", after: 'path = resolve("wrong", values.state)', test: "relative explicit state" },
  { name: "ambiguous selection", before: 'files.length === 1, `Multiple runbook runs', after: 'true, `Multiple runbook runs', test: "Git discovery supports multiple runs" },
  { name: "worktree isolation", before: '"--absolute-git-dir"],', after: '"--git-common-dir"],', test: "linked worktrees keep separate" },
  { name: "runbook identity", before: 'raw.runbook === definition.name || raw.runbook === undefined && definition.name === "build-feature"', after: "true", test: "state identity prevents" },
  { name: "unverified report never completes", before: "complete: !run.ended &&", after: "complete:", test: "malformed unverified ends" },
  { name: "unverified end label", before: 'status: "ended, not verified"', after: 'status: "verified"', test: "ending unverified" },
  { name: "unverified end is immutable", before: 'demand(!run.ended, "Run ended', after: 'demand(true, "Run ended', test: "ending unverified" },
  { name: "explicit unverified required", before: 'values.unverified === true && text(values.reason)', after: 'text(values.reason)', test: "ending requires explicit" },
  { name: "unverified reason required", before: 'values.unverified === true && text(values.reason)', after: 'values.unverified === true', test: "ending requires explicit" },
  { name: "completed run cannot be downgraded", before: 'demand(!report(path, run).complete, "Run is already', after: 'demand(true, "Run is already', test: "ending refuses verified" },
  { name: "stored unverified marker", before: 'ended.unverified === true', after: 'true', test: "malformed unverified ends" },
  { name: "stored end reason", before: 'text(ended.reason)', after: 'true', test: "malformed unverified ends" },
  { name: "stored end timestamp", before: 'Number.isFinite(Date.parse(ended.at))', after: 'true', test: "malformed unverified ends" },
  { name: "stored end shape", before: 'Object.keys(ended).length === 3', after: 'true', test: "malformed unverified ends" },
];

// Mutate each required key independently, without changing accepted keys or the
// successful path. The stage fixture checks every omitted key then completes it.
const evidenceKeys: Record<string, string[]> = {
  grill: ["open_questions"], aligned: ["spec", "approval"], designed: ["design", "repo_guidance", "answer_key"], implementing: ["change"],
  verified: ["head", "commands_results", "end_to_end"], reviewing: ["pr_url"], "merge-ready": ["head", "ready_to_merge"],
  merged: ["head", "merge_commit", "deploy_triggered"], deployed: ["deployment", "health", "rollback"],
};
for (const [stage, keys] of Object.entries(evidenceKeys)) for (const key of keys) mutants.push({
  name: `required ${stage}.${key}`, before: "const value = evidence[key];", after: `if (stage === ${JSON.stringify(stage)} && key === ${JSON.stringify(key)}) return false;\n    const value = evidence[key];`, test: "every stage requires each",
});

for (const mutant of mutants) test(`mutation: ${mutant.name}`, async () => {
  const root = await mkdtemp(join(tmpdir(), "runbook-mutant-"));
  try {
    await mkdir(join(root, "shared"), { recursive: true });
    await mkdir(join(root, "skills/build-feature"), { recursive: true });
    await copyFile(join(import.meta.dir, "../skills/build-feature/runbook.json"), join(root, "skills/build-feature/runbook.json"));
    await copyFile(join(import.meta.dir, "runbook.test.ts"), join(root, "shared/runbook.test.ts"));
    const source = await readFile(join(import.meta.dir, "runbook.ts"), "utf8");
    if (!source.includes(mutant.before)) throw new Error(`Mutation location changed: ${mutant.name}`);
    const changed = source.replace(mutant.before, mutant.after);
    new Bun.Transpiler({ loader: "ts" }).transformSync(changed);
    await writeFile(join(root, "shared/runbook.ts"), changed);
    const child = Bun.spawn([process.execPath, "test", "shared/runbook.test.ts", "--test-name-pattern", mutant.test], { cwd: root, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect({ rejected: code !== 0, failedTest: /1 fail/.test(stdout + stderr) }).toEqual({ rejected: true, failedTest: true });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 15000);
