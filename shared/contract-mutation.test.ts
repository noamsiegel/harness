import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

for (const name of ["bug-to-root-fix", "pr-feedback-to-merge"]) {
  for (const [gate, before, after] of [
    ["ordered stages", "current.next === target", "true"],
    ["required evidence", "absent.length === 0, `Missing or invalid evidence:", "true, `Missing or invalid evidence:"],
    ...(name === "bug-to-root-fix" ? [["production verification", "const next = condition &&", 'const next = last === "merged" ? null : condition &&']] : []),
  ]) test(`${name} mutation: ${gate}`, async () => {
    const root = await mkdtemp(join(tmpdir(), "lifecycle-contract-mutant-")), skill = join(import.meta.dir, "../skills", name);
    try {
      await mkdir(join(root, "Tools"));
      await copyFile(join(skill, "lifecycle.json"), join(root, "lifecycle.json"));
      await copyFile(join(skill, "Tools/contract.test.ts"), join(root, "Tools/contract.test.ts"));
      const source = await readFile(join(import.meta.dir, "lifecycle.ts"), "utf8");
      if (!source.includes(before!)) throw new Error(`Missing mutation location: ${gate}`);
      await writeFile(join(root, "Tools/lifecycle.ts"), source.replace(before!, after!));
      const result = Bun.spawnSync([process.execPath, "test", "Tools/contract.test.ts"], { cwd: root, stdout: "pipe", stderr: "pipe" });
      expect([result.exitCode !== 0, /1 fail/.test(result.stderr.toString() + result.stdout.toString())]).toEqual([true, true]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}
