import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const steps: [string, Record<string, unknown>][] = [
  [
    "reproduced",
    {
      "reproduction": "observed reproduction: fixture source record",
      "expected": "observed expected: fixture source record",
      "observed": "observed observed: fixture source record",
      "pass_criterion": "observed pass_criterion: fixture source record"
    }
  ],
  [
    "rooted",
    {
      "root": "observed root: fixture source record",
      "why_now": "observed why_now: fixture source record",
      "class_blast_radius": "observed class_blast_radius: fixture source record",
      "prod_count": "observed prod_count: fixture source record",
      "why_not_caught": "observed why_not_caught: fixture source record",
      "deliberate": "observed deliberate: fixture source record",
      "repo_guidance": "observed repo_guidance: fixture source record"
    }
  ],
  [
    "fixed",
    {
      "change": "observed change: fixture source record",
      "prevention": "observed prevention: fixture source record",
      "failure_signal": "observed failure_signal: fixture source record"
    }
  ],
  [
    "verified",
    {
      "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "commands_results": [
        {
          "command": "fixture check",
          "result": "observed pass"
        }
      ],
      "end_to_end": "observed end_to_end: fixture source record"
    }
  ],
  [
    "reviewing",
    {
      "pr_url": "https://example.test/pull/7"
    }
  ],
  [
    "merge-ready",
    {
      "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "ready_to_merge": {
        "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "source": "fixture gate: ready_to_merge"
      }
    }
  ],
  [
    "merged",
    {
      "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "merge_commit": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "deploy_triggered": false
    }
  ],
  [
    "prod-verified",
    {
      "deployment": "observed deployment: fixture source record",
      "health": "observed health: fixture source record",
      "rollback": "observed rollback: fixture source record",
      "pass_criterion": "observed pass_criterion: fixture source record",
      "measurement": "observed measurement: fixture source record",
      "prevention": "observed prevention: fixture source record"
    }
  ]
];
test("scratch Git run refuses skipped and missing gates, then completes its declared contract", async () => {
  const root = await mkdtemp(join(tmpdir(), "lifecycle-contract-"));
  const env = { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined };
  const invoke = (args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "lifecycle.ts"), ...args], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  try {
    const git = Bun.spawnSync(["git", "init", "-q", root], { env, stdout: "pipe", stderr: "pipe" });
    if (git.exitCode) throw new Error(git.stderr.toString());
    const start = invoke(["start", "--title", "Invented lifecycle exercise"]);
    expect(start.exitCode).toBe(0);
    const initial = JSON.parse(start.stdout.toString());
    const skip = invoke(["advance", steps[1]![0], "--evidence", JSON.stringify(steps[1]![1])]);
    expect([skip.exitCode, skip.stderr.toString().trim()]).toEqual([1, `lifecycle: Cannot advance to ${steps[1]![0]}; next stage is ${steps[0]![0]}`]);
    for (const [stage, evidence] of steps) {
      const before = await readFile(initial.state, "utf8");
      for (const key of Object.keys(evidence)) {
        const omitted = { ...evidence }; delete omitted[key];
        const result = invoke(["advance", stage, "--evidence", JSON.stringify(omitted)]);
        expect([result.exitCode, result.stderr.toString().includes(`${stage}.${key}`), await readFile(initial.state, "utf8") === before]).toEqual([1, true, true]);
      }
      const result = invoke(["advance", stage, "--evidence", JSON.stringify(evidence)]);
      expect([result.exitCode, JSON.parse(result.stdout.toString()).stage]).toEqual([0, stage]);
      if (stage === "merged") {
        const check = invoke(["check"]);
        expect([check.exitCode, JSON.parse(check.stdout.toString()).next]).toEqual([1, "prod-verified"]);
      }
    }
    const check = invoke(["check"]), report = JSON.parse(check.stdout.toString());
    expect([check.exitCode, report.stage, report.complete, report.next, report.missing]).toEqual([0, "prod-verified", true, null, []]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
