import { expect, test } from "bun:test";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const mutants = [
  ["unknown field", 'Object.keys(raw).every(key => ["name", "stages"].includes(key))', "true"],
  ["name", '/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw.name)', "true"],
  ["stage field", 'Object.keys(entry).every(key => ["name", "evidence", "complete_when"].includes(key))', "true"],
  ["stage name", '/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name)', "true"],
  ["duplicate", "!seen.has(entry.name)", "true"],
  ["empty evidence", "Object.keys(entry.evidence).length > 0", "true"],
  ["evidence key", "/^[a-z][a-z0-9_]*$/.test(key)", "true"],
  ["shape", "shapes.includes(shape)", "true"],
  ["same-head", 'entry.evidence.head === "oid"', "true"],
  ["condition", 'entry.evidence[entry.complete_when.key] === "boolean"', "true"],
  ["intake", 'raw.stages[0].name === "intake"', "true"],
  ["merge gate", 'merged < 0 || ready >= 0 && ready < merged && raw.stages[ready].evidence.head === "oid" && raw.stages[ready].evidence.ready_to_merge === "same-head" && raw.stages[merged].evidence.head === "oid"', "true"],
] as const;
for (const [name, before, after] of mutants) test(`definition mutation: ${name}`, async () => {
  const root = await mkdtemp(join(tmpdir(), "lifecycle-definition-mutant-"));
  try {
    await copyFile(join(import.meta.dir, "definition.test.ts"), join(root, "definition.test.ts"));
    const source = await readFile(join(import.meta.dir, "lifecycle.ts"), "utf8");
    if (!source.includes(before)) throw new Error(`Missing mutation location: ${name}`);
    await writeFile(join(root, "lifecycle.ts"), source.replace(before, after));
    const result = Bun.spawnSync([process.execPath, "test", "definition.test.ts", "--test-name-pattern", `^definition rejects ${name}$`], { cwd: root, stdout: "pipe", stderr: "pipe" });
    expect([result.exitCode !== 0, /1 fail/.test(result.stderr.toString() + result.stdout.toString())]).toEqual([true, true]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
