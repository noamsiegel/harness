import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
const original = "answer=42\n";
const runner = join(import.meta.dir, "MutationCheck.sh");
afterEach(() => {
	for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function mutation(old: string, replacement: string, assertion = '[[ "$answer" == 42 ]]') {
	const directory = mkdtempSync(join(tmpdir(), "mutation-check-"));
	directories.push(directory);
	const target = join(directory, "logic.sh");
	writeFileSync(target, original);
	const result = Bun.spawnSync([
		"bash", runner, "--file", target, "--replace", old, "--with", replacement,
		"--valid", 'bash -n "{}"', "--",
		"bash", "-c", `source "$1"; ${assertion}`, "_", target,
	], { timeout: 5000 });
	return {
		status: result.exitCode,
		output: result.stdout.toString() + result.stderr.toString(),
		restored: readFileSync(target, "utf8"),
	};
}

test("a caught behavioral mutation restores the exact fixed bytes and retests green", () => {
	const result = mutation("answer=42", "answer=41");
	expect(result.status).toBe(0);
	expect(result.output).toContain("test failed under mutation, as required");
	expect(result.output).toContain("byte-identical, test green");
	expect(result.restored).toBe(original);
});

test("an unmatched mutation is rejected rather than credited as coverage", () => {
	const result = mutation("missing expression", "answer=41");
	expect(result.status).toBe(1);
	expect(result.output).toContain("The mutation changed nothing");
	expect(result.restored).toBe(original);
});

test("a syntax error cannot stand in for a caught behavioral bug", () => {
	const result = mutation("answer=42", "if");
	expect(result.status).toBe(1);
	expect(result.output).toContain("The mutated file no longer parses");
	expect(result.restored).toBe(original);
});

test("a surviving mutation is rejected and the fixed file is restored", () => {
	const result = mutation("answer=42", "answer=41", '[[ "$answer" -gt 0 ]]');
	expect(result.status).toBe(1);
	expect(result.output).toContain("The test passed while the fix was mutated away");
	expect(result.restored).toBe(original);
});

test("an already broken test cannot earn a successful mutation verdict", () => {
	const result = mutation("answer=42", "answer=41", '[[ "$answer" == 0 ]]');
	expect(result.status).toBe(1);
	expect(result.output).toContain("The test still fails after restoring");
	expect(result.restored).toBe(original);
});

test("literal replacement applies Python stdout through the shell write boundary", () => {
	const directory = mkdtempSync(join(tmpdir(), "mutation-check-"));
	directories.push(directory);
	const target = join(directory, "logic.sh");
	const python = join(directory, "python3");
	writeFileSync(target, original);
	// A read-only child can emit the mutation; only the shell may write the target.
	writeFileSync(python, "#!/bin/sh\nprintf 'answer=41\\n'\n");
	chmodSync(python, 0o755);
	const result = Bun.spawnSync([
		"bash", runner, "--file", target, "--replace", "answer=42", "--with", "answer=41",
		"--valid", 'bash -n "{}"', "--",
		"bash", "-c", 'source "$1"; [[ "$answer" == 42 ]]', "_", target,
	], { env: { ...process.env, PATH: `${directory}:${process.env.PATH}` }, timeout: 5000 });
	expect(result.exitCode).toBe(0);
});

test("--keep-output saves the mutated run's full output, beyond the 20-line report", () => {
	const directory = mkdtempSync(join(tmpdir(), "mutation-check-"));
	directories.push(directory);
	const target = join(directory, "logic.sh"), kept = join(directory, "mutated.log");
	writeFileSync(target, original);
	const result = Bun.spawnSync([
		"bash", runner, "--file", target, "--replace", "answer=42", "--with", "answer=41",
		"--valid", 'bash -n "{}"', "--keep-output", kept, "--",
		"bash", "-c", 'source "$1"; for i in $(seq -w 1 30); do echo "line $i"; done; echo "answer=$answer"; [[ "$answer" == 42 ]]', "_", target,
	], { timeout: 5000 });
	const lines = Array.from({ length: 30 }, (_, i) => `line ${String(i + 1).padStart(2, "0")}`);
	expect(result.exitCode).toBe(0);
	expect(readFileSync(kept, "utf8")).toBe([...lines, "answer=41", ""].join("\n"));
	expect(result.stdout.toString()).not.toContain("line 01");
	expect(result.stdout.toString()).toContain(`full output: ${kept}`);
});

test("portable sed mutation catches an assertion and restores exact bytes", () => {
	const directory = mkdtempSync(join(tmpdir(), "mutation-check-"));
	directories.push(directory);
	const target = join(directory, "logic.sh");
	writeFileSync(target, original);
	const result = Bun.spawnSync([
		"/bin/bash", runner, "--file", target, "--sed", "s/answer=42/answer=41/",
		"--valid", 'bash -n "{}"', "--",
		"bash", "-c", 'source "$1"; [[ "$answer" == 42 ]]', "_", target,
	], { timeout: 5000 });
	expect(result.exitCode).toBe(0);
	expect(readFileSync(target, "utf8")).toBe(original);
});
