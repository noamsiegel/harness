import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkRepo } from "./check.ts";
import { syncRules } from "./check-rules";

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lifecycle-check-"));
  try {
    await mkdir(join(root, "skills/demo/Tools"), { recursive: true });
    await mkdir(join(root, "shared"));
    await mkdir(join(root, ".claude-plugin"));
    await writeFile(join(root, "skills/demo/SKILL.md"), '---\nname: demo\ndescription: Check an invented lifecycle.\nlicense: MIT\n---\n');
    await writeFile(join(root, "skills/demo/LICENSE"), "MIT");
    await writeFile(join(root, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "harness", plugins: [{ name: "harness", source: "./", strict: false, skills: ["./skills"] }, { name: "demo", source: "./", strict: false, skills: ["./skills/demo"] }] }));
    await mkdir(join(root, "rules"));
    await writeFile(join(root, "rules/AGENTS.md"), "# Engineering rules\n\nKeep evidence.\n");
    await syncRules(root, true);
    await copyFile(join(import.meta.dir, "../shared/lifecycle.ts"), join(root, "shared/lifecycle.ts"));
    await copyFile(join(root, "shared/lifecycle.ts"), join(root, "skills/demo/Tools/lifecycle.ts"));
    await writeFile(join(root, "skills/demo/lifecycle.json"), JSON.stringify({ name: "demo", stages: [{ name: "intake", evidence: { title: "text" } }, { name: "done", evidence: { proof: "text" } }] }));
    for (const args of [["init", "-q"], ["add", "."]]) {
      const result = Bun.spawnSync(["git", "-C", root, ...args]);
      if (result.exitCode) throw new Error(result.stderr.toString());
    }
    expect((await checkRepo(root)).failures).toEqual([]);
    await run(root);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test("vendored drift is rejected even when the checker still runs", () => fixture(async root => {
  await writeFile(join(root, "skills/demo/Tools/lifecycle.ts"), (await readFile(join(root, "shared/lifecycle.ts"), "utf8")) + "\n// drift\n");
  expect((await checkRepo(root)).failures).toEqual(["skills/demo/Tools/lifecycle.ts:1: lifecycle checker drift; run bun scripts/sync-lifecycle.ts"]);
}));

test("invalid definitions and missing counterparts fail closed", () => fixture(async root => {
  const file = join(root, "skills/demo/lifecycle.json"), valid = await readFile(file, "utf8");
  for (const value of ["{broken", JSON.stringify({ ...JSON.parse(valid), name: "other" }), JSON.stringify({ ...JSON.parse(valid), stages: [{ name: "intake", evidence: { title: "text" } }, { name: "done", evidence: { proof: "made-up" } }] })]) {
    await writeFile(file, value);
    expect((await checkRepo(root)).failures.join("\n")).toContain("invalid lifecycle:");
  }
  await rm(file);
  expect((await checkRepo(root)).failures.join("\n")).toContain("invalid lifecycle:");
  await writeFile(file, valid);
  await rm(join(root, "skills/demo/Tools/lifecycle.ts"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("cannot compare lifecycle checker:");
}));

for (const [name, before, after, pattern] of [
  ["drift guard", "!source.equals(vendored)", "false", "vendored drift"],
  ["definition guard", "validateLifecycle(JSON.parse(await readFile(definitionPath, \"utf8\")))", "({ name })", "invalid definitions"],
] as const) test(`mutation: ${name}`, async () => {
  const root = await mkdtemp(join(tmpdir(), "lifecycle-check-mutant-"));
  try {
    await mkdir(join(root, "scripts")); await mkdir(join(root, "shared"));
    await copyFile(join(import.meta.dir, "../shared/lifecycle.ts"), join(root, "shared/lifecycle.ts"));
    await copyFile(join(import.meta.dir, "lifecycle.test.ts"), join(root, "scripts/lifecycle.test.ts"));
    await copyFile(join(import.meta.dir, "check-rules.ts"), join(root, "scripts/check-rules.ts"));
    const source = await readFile(join(import.meta.dir, "check.ts"), "utf8");
    if (!source.includes(before)) throw new Error(`Missing mutation location: ${name}`);
    await writeFile(join(root, "scripts/check.ts"), source.replace(before, after));
    const result = Bun.spawnSync([process.execPath, "test", "scripts/lifecycle.test.ts", "--test-name-pattern", pattern], { cwd: root, stdout: "pipe", stderr: "pipe" });
    expect({ rejected: result.exitCode !== 0, failed: /1 fail/.test(result.stderr.toString() + result.stdout.toString()) }).toEqual({ rejected: true, failed: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});
