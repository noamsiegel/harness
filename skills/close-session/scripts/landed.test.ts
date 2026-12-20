import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "landed-receipt-"));
const runner = join(import.meta.dir, "landed.sh");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
function git(...args: string[]) {
  const result = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", "-C", root, ...args], { env });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}
function run(...args: string[]) {
  const result = Bun.spawnSync(["/bin/bash", runner, ...args], { cwd: root, env, timeout: 5000 });
  return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}
let base: string, first: string, second: string;
beforeAll(() => {
  git("init", "-q");
  git("config", "user.name", "Fixture Author");
  git("config", "user.email", "author@example.invalid");
  for (const name of ["base", "first", "second"]) {
    writeFileSync(join(root, "value.txt"), name + "\n");
    git("add", "value.txt");
    git("commit", "-qm", name);
    if (name === "base") base = git("rev-parse", "HEAD");
    if (name === "first") first = git("rev-parse", "HEAD");
    if (name === "second") second = git("rev-parse", "HEAD");
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a push receipt accepts exactly the recorded commits and intended tip", () => {
  const result = run("--pushed", `${base}..${second}`, "--authored", first, "--authored", second);
  expect(result.code, result.output).toBe(0);
  expect(result.output).toContain("reconciled:");
});

test("a concurrent tip fails even when the Git author identity is unchanged", () => {
  const result = run("--pushed", `${base}..${second}`, "--authored", first);
  expect(result.code).toBe(1);
  expect(result.output).toContain("TIP MISMATCH");
});

test("an unrecorded intermediate commit fails even when the intended tip matches", () => {
  const result = run("--pushed", `${base}..${second}`, "--authored", second);
  expect(result.code).toBe(1);
  expect(result.output).toContain("UNEXPECTED");
});

test("an authored commit omitted from the pushed range fails", () => {
  const result = run("--pushed", `${first}..${second}`, "--authored", first, "--authored", second);
  expect(result.code).toBe(1);
  expect(result.output).toContain("MISSING authored commit");
});

test("receipt operands must be complete and resolvable", () => {
  for (const args of [
    ["--authored", first],
    ["--pushed", `${base}..${second}`],
    ["--pushed", `${base}...${second}`, "--authored", second],
    ["--pushed", `..${second}`, "--authored", second],
    ["--pushed", `${base}..missing-ref`, "--authored", second],
    ["--pushed", `${base}..${second}`, "--authored", "missing-ref"],
  ]) expect(run(...args).code).toBe(2);
});

test("branch mode refuses receipt operands before probing a remote", () => {
  const result = run("--branch", "main", "--pushed", `${base}..${second}`, "--authored", second);
  expect(result.code).toBe(2);
  expect(result.output).toContain("--branch cannot be combined");
});

test("trunk claims and branch classification pass against isolated real Git repositories", () => {
  const result = Bun.spawnSync(["/bin/bash", join(import.meta.dir, "landed.test.sh")], { env, timeout: 30000 });
  if (result.exitCode !== 0) throw new Error(result.stdout.toString() + result.stderr.toString());
  expect(result.stdout.toString()).toContain("all checks passed");
}, 30000);
