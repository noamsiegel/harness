import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const head = "a".repeat(40), merged = "b".repeat(40);
const answerKey: Record<string, unknown> = { applies: true, exists: "two teammates' evals searched", rules: "run book v1", facts: "saved data replays a case", cases: "30 per kind, proven by the source record", held_out: "10 per kind, unread by the builder", checker: "named reviewer agreed", baseline: "people 90%, old tool 80%", approval: "host approval receipt" };
const steps: [string, Record<string, unknown>][] = [
  ["grill", { open_questions: [] }],
  ["aligned", { spec: "approved-spec-v1", approval: "host approval receipt" }],
  ["designed", { design: "reuse the existing module", repo_guidance: "AGENTS.md and repository merge gate", answer_key: answerKey }],
  ["implementing", { change: "scoped committed change" }],
  ["verified", { head, commands_results: [{ command: "bun test", result: "4 pass, 0 fail" }], end_to_end: "scratch fixture produced expected result" }],
  ["reviewing", { pr_url: "https://example.test/pull/42" }],
  ["merge-ready", { head, ready_to_merge: { head, source: "repo gate: ready_to_merge" } }],
  ["merged", { head, merge_commit: merged, deploy_triggered: false }],
  ["deployed", { deployment: `run 42 for ${merged}: production`, health: "required health checks green", rollback: "previous artifact verified available" }],
];
type Result = { code: number; stdout: string; stderr: string };
type Context = { root: string; state: string; invoke: (args: string[], cwd?: string) => Promise<Result>; advance: (index: number, evidence?: Record<string, unknown>) => Promise<Result>; through: (count: number) => Promise<void> };
async function fixture(run: (context: Context) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "idea-runbook-"))), state = join(root, "private", "run.json");
  const installation = await mkdtemp(join(tmpdir(), "runbook-install-")), tools = join(installation, "Tools"), cli = join(tools, "runbook.ts");
  await mkdir(tools, { recursive: true });
  await copyFile(join(import.meta.dir, "runbook.ts"), cli);
  await copyFile(join(import.meta.dir, "../skills/build-feature/runbook.json"), join(installation, "runbook.json"));
  const invoke = async (args: string[], cwd = root) => {
    const child = Bun.spawn([process.execPath, cli, ...args], { cwd, env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, stdout, stderr };
  };
  const advance = (index: number, evidence = steps[index]![1]) => invoke(["advance", steps[index]![0], "--state", state, "--evidence", JSON.stringify(evidence)]);
  const through = async (count: number) => {
    const start = await invoke(["start", "--title", "Example build", "--state", state]);
    if (start.code) throw new Error(start.stderr);
    for (let index = 0; index < count; index++) { const result = await advance(index); if (result.code) throw new Error(result.stderr); }
  };
  try { await run({ root, state, invoke, advance, through }); }
  finally { await rm(root, { recursive: true, force: true }); await rm(installation, { recursive: true, force: true }); }
}
const json = (result: Result) => JSON.parse(result.stdout);
function git(root: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", "-C", root, ...args], { env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined }, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

test("help is read-only outside Git", async () => {
  await fixture(async ({ root, state, invoke }) => {
    const result = await invoke(["start", "--help", "--state", state]);
    expect({ code: result.code, stderr: result.stderr, usage: result.stdout.startsWith("Usage: bun runbook.ts"), stateExists: existsSync(join(root, "private")) }).toEqual({ code: 0, stderr: "", usage: true, stateExists: false });
  });
});

test("invalid CLI inputs fail before effects", async () => {
  await fixture(async ({ root, state, invoke }) => {
    const inputs = [[], ["wat"], ["start"], ["start", "--title", " "], ["status", "extra"], ["status", "--title", "x"], ["start", "--title", "x", "--run", "x"], ["status", "--run", "../escape"], ["status", "--state", state, "--run", "x"], ["start", "--title", "x", "--state", ""], ["status", "--evidence", "x=y"], ["status", "--unknown"], ["advance", "unknown"], ["advance", "grill", "--evidence", "not a key"], ["advance", "grill", "--evidence", "{broken"], ["advance", "grill", "--evidence", '{"typo":true}'], ["advance", "grill", "--evidence", '{"open_questions":[]}', "--evidence", '{"open_questions":[]}']];
    const diagnostics = ["Expected start", "Expected start", "--title is required", "--title is required", "positional argument", "--title is required", "--title is required", "Invalid --run", "not both", "nonempty path", "only valid with advance", "Unknown option", "Unknown stage", "key=text", "JSON", "Unknown evidence key", "Duplicate evidence key"];
    const observed = [];
    for (const [index, args] of inputs.entries()) { const result = await invoke([...args, ...(args.includes("--state") || args.includes("--run") ? [] : ["--state", state])]); observed.push([result.code, result.stdout, result.stderr.startsWith("runbook:") && result.stderr.includes(diagnostics[index]!)]); }
    expect({ observed, directoryExists: existsSync(join(root, "private")) }).toEqual({ observed: inputs.map(() => [1, "", true]), directoryExists: false });
  });
});

test("start and status expose the intake and missing next evidence", async () => {
  await fixture(async ({ state, invoke }) => {
    const start = await invoke(["start", "--title", "Example build", "--state", state]);
    const status = await invoke(["status", "--state", state]), check = await invoke(["check", "--state", state]);
    const value = json(start), stored = JSON.parse(await readFile(state, "utf8"));
    expect({ startCode: start.code, id: /^[a-f0-9-]{36}$/.test(value.run), statusCode: status.code, same: status.stdout === start.stdout && check.stdout === status.stdout, checkCode: check.code, stderr: start.stderr + status.stderr + check.stderr, report: { ...value, run: "generated" }, stored: { ...stored, id: "generated" }, mode: (await stat(state)).mode & 0o777 }).toEqual({ startCode: 0, id: true, statusCode: 0, same: true, checkCode: 1, stderr: "", report: { run: "generated", title: "Example build", state, stage: "intake", completed: ["intake"], next: "grill", missing: ["grill.open_questions"], complete: false }, stored: { version: 1, runbook: "build-feature", id: "generated", title: "Example build", stages: [{ stage: "intake", evidence: { title: "Example build" } }] }, mode: 0o600 });
  });
});

test("skip missing evidence and re-advance are refused without rewriting", async () => {
  await fixture(async ({ state, invoke, advance, through }) => {
    await through(0);
    const before = await readFile(state, "utf8"), skip = await advance(1), absent = await invoke(["advance", "grill", "--state", state]);
    const unchanged = await readFile(state, "utf8") === before;
    const passed = await advance(0), recorded = await readFile(state, "utf8"), repeat = await advance(0);
    expect({ skip: [skip.code, skip.stderr.trim()], absent: [absent.code, absent.stderr.trim()], unchanged, pass: passed.code, repeat: [repeat.code, repeat.stderr.trim()], repeatUnchanged: await readFile(state, "utf8") === recorded }).toEqual({ skip: [1, "runbook: Cannot advance to aligned; next stage is grill"], absent: [1, "runbook: Missing or invalid evidence: grill.open_questions"], unchanged: true, pass: 0, repeat: [1, "runbook: Stage grill is already recorded; re-advance is refused"], repeatUnchanged: true });
  });
});

test("every stage requires each declared evidence key in order", async () => {
  await fixture(async ({ advance, through }) => {
    await through(0);
    const observed = [], expected = [];
    for (let index = 0; index < steps.length; index++) {
      const [stage, original] = steps[index]!, evidence = stage === "merged" ? { ...original, deploy_triggered: true } : original;
      for (const key of Object.keys(evidence)) {
        const incomplete = { ...evidence }; delete incomplete[key];
        const result = await advance(index, incomplete);
        observed.push([result.code, result.stderr.includes(`${stage}.${key}`)]); expected.push([1, true]);
      }
      const result = await advance(index, evidence);
      observed.push([result.code, json(result).stage]); expected.push([0, stage]);
    }
    expect(observed).toEqual(expected);
  });
});

test("typed evidence rejects false approvals open questions and malformed proofs", async () => {
  await fixture(async ({ through, advance }) => {
    await through(0);
    const invalid: Record<number, Record<string, unknown>[]> = {
      0: [{ open_questions: ["unresolved"] }, { open_questions: "[]" }, { open_questions: null }],
      1: [{ spec: " " }, { approval: false }, { approval: {} }],
      2: [{ design: null }, { repo_guidance: "" }, { answer_key: "done" }, { answer_key: {} }, { answer_key: { applies: false } }, { answer_key: { applies: false, reason: " " } }, { answer_key: { applies: "false", reason: "no" } }, ...Object.keys(answerKey).filter(part => part !== "applies").map(part => ({ answer_key: { ...answerKey, [part]: "" } }))],
      3: [{ change: " " }],
      4: [{ head: "abc" }, { head: "A".repeat(40) }, { commands_results: [] }, { commands_results: [{ command: " ", result: "pass" }] }, { commands_results: [{ command: "check", result: "" }] }, { commands_results: "pass" }, { end_to_end: "" }],
      5: [{ pr_url: "not a URL" }, { pr_url: "http://example.test/pull/42" }],
      6: [{ ready_to_merge: "ready_to_merge" }, { ready_to_merge: { head: merged, source: "stale gate" } }, { ready_to_merge: { head, source: "" } }],
      7: [{ merge_commit: "short" }, { deploy_triggered: "false" }],
      8: [{ deployment: "" }, { health: false }, { rollback: "" }],
    };
    const observed = [], expected = [];
    for (let index = 0; index < steps.length; index++) {
      const [stage, original] = steps[index]!;
      for (const patch of invalid[index]!) {
        const result = await advance(index, { ...original, ...patch });
        observed.push([result.code, result.stderr.includes(`${stage}.${Object.keys(patch)[0]}`)]); expected.push([1, true]);
      }
      const pass = await advance(index, stage === "merged" ? { ...original, deploy_triggered: true } : original);
      observed.push([pass.code, pass.code === 0 ? json(pass).stage : "refused"]); expected.push([0, stage]);
      if (pass.code) break;
    }
    expect(observed).toEqual(expected);
  });
});

test("text evidence and repeated JSON objects are combined", async () => {
  await fixture(async ({ state, invoke, through }) => {
    await through(1);
    const result = await invoke(["advance", "aligned", "--state", state, "--evidence", "spec=the spec = version 1", "--evidence", '{"approval":"host receipt"}']);
    const run = JSON.parse(await readFile(state, "utf8"));
    expect({ code: result.code, stage: json(result).stage, evidence: run.stages[2].evidence }).toEqual({ code: 0, stage: "aligned", evidence: { spec: "the spec = version 1", approval: "host receipt" } });
  });
});

test("merged without triggered deployment completes but refuses deployed", async () => {
  await fixture(async ({ state, invoke, advance, through }) => {
    await through(8);
    const check = await invoke(["check", "--state", state]), value = json(check), deployed = await advance(8);
    expect({ checkCode: check.code, stage: value.stage, complete: value.complete, next: value.next, missing: value.missing, deployCode: deployed.code, deployError: deployed.stderr.trim() }).toEqual({ checkCode: 0, stage: "merged", complete: true, next: null, missing: [], deployCode: 1, deployError: "runbook: Cannot advance to deployed; next stage is none (run complete)" });
  });
});

test("merged with deployment is incomplete until health and rollback evidence", async () => {
  await fixture(async ({ state, invoke, advance, through }) => {
    await through(7);
    await advance(7, { ...steps[7]![1], deploy_triggered: true });
    const before = await invoke(["check", "--state", state]), proof = await advance(8), after = await invoke(["check", "--state", state]);
    expect({ before: [before.code, json(before).complete, json(before).next, json(before).missing], proof: proof.code, after: [after.code, json(after).stage, json(after).complete, json(after).next, json(after).missing] }).toEqual({ before: [1, false, "deployed", ["deployed.deployment", "deployed.health", "deployed.rollback"]], proof: 0, after: [0, "deployed", true, null, []] });
  });
});

test("merge evidence cannot use a different head from readiness", async () => {
  await fixture(async ({ state, advance, through }) => {
    await through(7);
    const before = await readFile(state, "utf8"), result = await advance(7, { ...steps[7]![1], head: merged });
    expect({ code: result.code, error: result.stderr.trim(), unchanged: await readFile(state, "utf8") === before }).toEqual({ code: 1, error: "runbook: Merged head differs from the merge-ready head", unchanged: true });
  });
});

test("check reports previously damaged evidence and blocks further advancement", async () => {
  await fixture(async ({ state, invoke, advance, through }) => {
    await through(1);
    const run = JSON.parse(await readFile(state, "utf8")); run.stages[1].evidence = {};
    await writeFile(state, JSON.stringify(run));
    const check = await invoke(["check", "--state", state]), result = await advance(1);
    expect({ code: check.code, missing: json(check).missing, advanceCode: result.code, error: result.stderr.trim() }).toEqual({ code: 1, missing: ["grill.open_questions", "aligned.spec", "aligned.approval"], advanceCode: 1, error: "runbook: Missing or invalid evidence: grill.open_questions" });
  });
});

test("work without automatic decisions says so instead of supplying an answer key", async () => {
  await fixture(async ({ advance, through }) => {
    await through(2);
    const result = await advance(2, { ...steps[2]![1], answer_key: { applies: false, reason: "moves a button" } });
    expect([result.code, json(result).stage]).toEqual([0, "designed"]);
  });
});

test("a run recorded before the answer-key gate stops until it adds that key once", async () => {
  await fixture(async ({ state, advance, through }) => {
    await through(4);
    const run = JSON.parse(await readFile(state, "utf8")); delete run.stages[3].evidence.answer_key;
    await writeFile(state, JSON.stringify(run));
    const blocked = await advance(4), changed = await advance(2, { answer_key: answerKey, design: "another design" }), invalid = await advance(2, { answer_key: { applies: true } });
    const added = await advance(2, { answer_key: answerKey }), repeat = await advance(2, { answer_key: answerKey }), next = await advance(4);
    const stored = JSON.parse(await readFile(state, "utf8"));
    expect({ blocked: [blocked.code, blocked.stderr.trim()], changed: [changed.code, changed.stderr.trim()], invalid: [invalid.code, invalid.stderr.trim()], added: [added.code, json(added).stage], repeat: repeat.code, next: [next.code, json(next).stage], stages: stored.stages.map((entry: { stage: string }) => entry.stage), design: stored.stages[3].evidence.design }).toEqual({ blocked: [1, "runbook: Missing or invalid evidence: designed.answer_key"], changed: [1, "runbook: Stage designed is already recorded; re-advance is refused"], invalid: [1, "runbook: Missing or invalid evidence: designed.answer_key"], added: [0, "implementing"], repeat: 1, next: [0, "verified"], stages: ["intake", "grill", "aligned", "designed", "implementing", "verified"], design: "reuse the existing module" });
  });
});

test("corrupt and unsupported state fails closed without rewriting", async () => {
  await fixture(async ({ state, invoke, through }) => {
    await through(8);
    const source = await readFile(state, "utf8"), valid = JSON.parse(source);
    const variants = ["{broken", "null", JSON.stringify({ ...valid, version: 2 }), JSON.stringify({ ...valid, stages: [] }), JSON.stringify({ ...valid, title: "other" }), JSON.stringify({ ...valid, stages: valid.stages.slice(1) })];
    const unknown = structuredClone(valid); unknown.stages[1].evidence.unexpected = true; variants.push(JSON.stringify(unknown));
    const misordered = structuredClone(valid); misordered.stages[1].stage = "aligned"; variants.push(JSON.stringify(misordered));
    const stale = structuredClone(valid); stale.stages[8].evidence.head = merged; variants.push(JSON.stringify(stale));
    const noDeploy = structuredClone(valid); noDeploy.stages.push({ stage: "deployed", evidence: steps[8]![1] }); variants.push(JSON.stringify(noDeploy));
    const observed = [];
    for (const value of variants) {
      await writeFile(state, value);
      const result = await invoke(["check", "--state", state]);
      observed.push([result.code, result.stdout, result.stderr.startsWith("runbook:"), await readFile(state, "utf8") === value]);
    }
    expect(observed).toEqual(variants.map(() => [1, "", true, true]));
  });
});

test("start never overwrites an existing state file", async () => {
  await fixture(async ({ state, invoke, through }) => {
    await through(1);
    const before = await readFile(state, "utf8"), result = await invoke(["start", "--title", "replacement", "--state", state]);
    expect({ code: result.code, existsError: result.stderr.includes("EEXIST"), unchanged: await readFile(state, "utf8") === before, lockExists: existsSync(`${state}.lock`) }).toEqual({ code: 1, existsError: true, unchanged: true, lockExists: false });
  });
});

test("writer locks reject concurrent changes and preserve the existing lock", async () => {
  await fixture(async ({ state, advance, through }) => {
    await through(0);
    const before = await readFile(state, "utf8"); await writeFile(`${state}.lock`, "other writer");
    const result = await advance(0);
    expect({ code: result.code, locked: result.stderr.includes("Run is locked:"), unchanged: await readFile(state, "utf8") === before, lock: await readFile(`${state}.lock`, "utf8") }).toEqual({ code: 1, locked: true, unchanged: true, lock: "other writer" });
  });
});

test("relative explicit state works without Git and default discovery fails clearly", async () => {
  await fixture(async ({ root, invoke }) => {
    const absent = await invoke(["status"]), created = await invoke(["start", "--title", "isolated", "--state", "relative/run.json"]);
    expect({ absent: [absent.code, absent.stderr.trim()], created: [created.code, json(created).state], gitExists: existsSync(join(root, ".git")) }).toEqual({ absent: [1, "runbook: Not in a Git worktree; use --state PATH for isolated state"], created: [0, join(root, "relative/run.json")], gitExists: false });
  });
});

test("Git discovery supports multiple runs and explicit run selection", async () => {
  await fixture(async ({ root, invoke }) => {
    git(root, "init", "-q");
    const empty = await invoke(["status"]), first = json(await invoke(["start", "--title", "first"]));
    await mkdir(join(root, "nested"));
    const single = await invoke(["status"], join(root, "nested")), second = json(await invoke(["start", "--title", "second"])), ambiguous = await invoke(["status"]);
    const selected = await invoke(["advance", "grill", "--run", first.run, "--evidence", '{"open_questions":[]}']), untouched = await invoke(["status", "--run", second.run]);
    expect({ empty: [empty.code, empty.stderr.trim()], firstPath: first.state, singleRun: json(single).run, distinct: first.run !== second.run, ambiguous: [ambiguous.code, ambiguous.stderr.includes(first.run) && ambiguous.stderr.includes(second.run) && ambiguous.stderr.includes("--run ID")], selected: [selected.code, json(selected).stage], untouched: json(untouched).stage, files: (await readdir(join(root, ".git/runbook"))).sort(), tracked: git(root, "ls-files", "--others", "--exclude-standard") }).toEqual({ empty: [1, "runbook: No runbook runs; use start --title TITLE"], firstPath: join(root, ".git/runbook", `${first.run}.json`), singleRun: first.run, distinct: true, ambiguous: [1, true], selected: [0, "grill"], untouched: "intake", files: [`${first.run}.json`, `${second.run}.json`].sort(), tracked: "" });
  });
});

test("linked worktrees keep separate run state in their own git dir", async () => {
  await fixture(async ({ root, invoke }) => {
    const repo = join(root, "repo"), worktree = join(root, "linked"); await mkdir(repo);
    git(repo, "init", "-q"); git(repo, "-c", "user.name=Example", "-c", "user.email=example@example.test", "-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "fixture");
    git(repo, "worktree", "add", "-q", "--detach", worktree);
    const first = json(await invoke(["start", "--title", "main checkout"], repo)), second = json(await invoke(["start", "--title", "linked checkout"], worktree));
    const gitDirectory = git(worktree, "rev-parse", "--absolute-git-dir");
    expect({ firstPath: first.state, secondPath: second.state, separate: first.state !== second.state, mainRun: json(await invoke(["status"], repo)).run, linkedRun: json(await invoke(["status"], worktree)).run }).toEqual({ firstPath: join(repo, ".git/runbook", `${first.run}.json`), secondPath: join(gitDirectory, "runbook", `${second.run}.json`), separate: true, mainRun: first.run, linkedRun: second.run });
  });
});

test("state identity prevents using another runbook checker and legacy idea runs remain readable", async () => {
  await fixture(async ({ state, invoke, through }) => {
    await through(0);
    const run = JSON.parse(await readFile(state, "utf8"));
    run.runbook = "other-runbook";
    await writeFile(state, JSON.stringify(run));
    const wrong = await invoke(["status", "--state", state]);
    expect([wrong.code, wrong.stderr.includes("different runbook")]).toEqual([1, true]);
    delete run.runbook;
    await writeFile(state, JSON.stringify(run));
    const legacy = await invoke(["status", "--state", state]);
    expect([legacy.code, json(legacy).next]).toEqual([0, "grill"]);
  });
});

test("ending unverified preserves missing proof and is terminal, never complete", async () => {
  await fixture(async ({ state, invoke, advance, through }) => {
    await through(0);
    const before = JSON.parse(await readFile(state, "utf8"));
    const end = await invoke(["end", "--unverified", "--reason", "Required observation was not recorded", "--state", state]);
    expect(end.code).toBe(0);
    const value = json(end), stored = JSON.parse(await readFile(state, "utf8"));
    expect({ status: value.status, complete: value.complete, stage: value.stage, next: value.next, missing: value.missing }).toEqual({
      status: "ended, not verified", complete: false, stage: "intake", next: "grill", missing: ["grill.open_questions"],
    });
    expect(stored).toEqual({ ...before, ended: { unverified: true, reason: "Required observation was not recorded", at: expect.any(String) } });
    expect(Number.isFinite(Date.parse(stored.ended.at))).toBe(true);
    const status = await invoke(["status", "--state", state]), check = await invoke(["check", "--state", state]);
    expect({ status: status.code, same: status.stdout === end.stdout && check.stdout === end.stdout, check: check.code }).toEqual({ status: 0, same: true, check: 1 });
    const bytes = await readFile(state, "utf8");
    const again = await invoke(["end", "--unverified", "--reason", "Replacement reason", "--state", state]), resumed = await advance(0);
    expect([again.code, resumed.code, await readFile(state, "utf8") === bytes]).toEqual([1, 1, true]);
  });
});

test("ending requires explicit unverified and a reason before effects", async () => {
  await fixture(async ({ root, state, invoke }) => {
    for (const args of [["end"], ["end", "--reason", "Missing proof"], ["end", "--unverified"], ["end", "--unverified", "--reason", " "], ["status", "--unverified"], ["start", "--title", "Example", "--reason", "No"]]) {
      const result = await invoke([...args, "--state", state]);
      expect({ code: result.code, stdout: result.stdout, created: existsSync(join(root, "private")) }).toEqual({ code: 1, stdout: "", created: false });
    }
  });
});

test("ending refuses verified runs and respects writer locks", async () => {
  await fixture(async ({ state, invoke, through }) => {
    await through(0);
    const before = await readFile(state, "utf8");
    await writeFile(`${state}.lock`, "owned by another writer");
    const blocked = await invoke(["end", "--unverified", "--reason", "Missing proof", "--state", state]);
    expect({ code: blocked.code, diagnostic: blocked.stderr.includes("Run is locked"), unchanged: await readFile(state, "utf8") === before }).toEqual({ code: 1, diagnostic: true, unchanged: true });
  });
  await fixture(async ({ state, invoke, through }) => {
    await through(8);
    const before = await readFile(state, "utf8"), result = await invoke(["end", "--unverified", "--reason", "Cannot downgrade", "--state", state]);
    expect({ code: result.code, unchanged: await readFile(state, "utf8") === before }).toEqual({ code: 1, unchanged: true });
  });
});

test("malformed unverified ends fail closed even after completed stages", async () => {
  await fixture(async ({ state, invoke, through }) => {
    await through(8);
    const original = JSON.parse(await readFile(state, "utf8")), valid = { unverified: true, reason: "Missing proof", at: "2026-01-01T00:00:00.000Z" };
    for (const ended of [null, {}, { ...valid, unverified: false }, { ...valid, reason: " " }, { ...valid, at: "not a date" }, { ...valid, extra: true }]) {
      await writeFile(state, JSON.stringify({ ...original, ended }));
      const result = await invoke(["check", "--state", state]);
      expect({ code: result.code, stdout: result.stdout, diagnostic: result.stderr.includes("Invalid runbook end") }).toEqual({ code: 1, stdout: "", diagnostic: true });
    }
    await writeFile(state, JSON.stringify({ ...original, ended: valid }));
    const result = await invoke(["check", "--state", state]);
    expect({ code: result.code, complete: json(result).complete, status: json(result).status }).toEqual({ code: 1, complete: false, status: "ended, not verified" });
  });
});
