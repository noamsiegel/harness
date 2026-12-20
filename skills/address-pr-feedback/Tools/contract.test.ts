import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const steps: [string, Record<string, unknown>][] = [
  [
    "inventoried",
    {
      "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "pr_url": "https://example.test/pull/7",
      "inline_threads": "observed inline_threads: fixture source record",
      "review_bodies": "observed review_bodies: fixture source record",
      "conversation_comments": "observed conversation_comments: fixture source record",
      "bot_findings": "observed bot_findings: fixture source record",
      "unanswered_threads": "observed unanswered_threads: fixture source record",
      "needs_author": "observed needs_author: fixture source record"
    }
  ],
  [
    "classified",
    {
      "technical": "observed technical: fixture source record",
      "product_scope": "observed product_scope: fixture source record",
      "disagreement": "observed disagreement: fixture source record",
      "decisions": "observed decisions: fixture source record",
      "open_decisions": []
    }
  ],
  [
    "fixed",
    {
      "change": "observed change: fixture source record",
      "prevention": "observed prevention: fixture source record"
    }
  ],
  [
    "replied",
    {
      "replies": "observed replies: fixture source record",
      "decisions": "observed decisions: fixture source record"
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
      "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "review_inventory": "observed review_inventory: fixture source record"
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
    }
    const check = invoke(["check"]), report = JSON.parse(check.stdout.toString());
    expect([check.exitCode, report.stage, report.complete, report.next, report.missing]).toEqual([0, "merged", true, null, []]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
