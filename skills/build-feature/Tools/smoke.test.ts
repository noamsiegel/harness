import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("standalone vendored checker uses its lifecycle definition", async () => {
  const root = await mkdtemp(join(tmpdir(), "lifecycle-smoke-"));
  try {
    await mkdir(join(root, "Tools"));
    await copyFile(join(import.meta.dir, "lifecycle.ts"), join(root, "Tools/lifecycle.ts"));
    await copyFile(join(import.meta.dir, "../lifecycle.json"), join(root, "lifecycle.json"));
    const invoke = (args: string[]) => Bun.spawnSync([process.execPath, join(root, "Tools/lifecycle.ts"), ...args, "--state", join(root, "run.json")], { stdout: "pipe", stderr: "pipe" });
    const start = invoke(["start", "--title", "Invented request"]), value = JSON.parse(start.stdout.toString());
    const check = invoke(["check"]), definition = await Bun.file(join(root, "lifecycle.json")).json();
    const expected = definition.stages[1];
    expect({ code: start.exitCode, stage: value.stage, next: value.next, missing: value.missing, check: check.exitCode }).toEqual({ code: 0, stage: "intake", next: expected.name, missing: Object.keys(expected.evidence).map(key => `${expected.name}.${key}`), check: 1 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
