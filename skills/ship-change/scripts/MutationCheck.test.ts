import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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

function pythonMutation(options: { seedCache?: boolean; failure?: "validity" | "surviving" | "restored" } = {}) {
	const directory = mkdtempSync(join(tmpdir(), "mutation-check-python-"));
	directories.push(directory);
	const target = join(directory, "logic.py"), consumer = join(directory, "consumer.py");
	const runs = join(directory, "runs.jsonl"), validPrefix = join(directory, "valid-prefix");
	const temporary = join(directory, "helper temp"), callerCache = join(directory, "caller cache");
	const source = 'value = "text"\n';
	mkdirSync(temporary);
	writeFileSync(target, source);
	utimesSync(target, 1577836800, 1577836800);
	writeFileSync(runs, "");
	writeFileSync(validPrefix, "");
	writeFileSync(consumer, `import json, os, pathlib, sys
target = pathlib.Path(sys.argv[1])
os.utime(target, (1577836800, 1577836800))
import logic
cache = pathlib.Path(logic.__spec__.cached)
with open(sys.argv[2], "a") as output:
    output.write(json.dumps({"value": logic.value, "prefix": sys.pycache_prefix, "cached": cache.is_file()}) + "\\n")
assert not sys.dont_write_bytecode, "the regression requires a cache-enabled interpreter"
assert logic.value == sys.argv[3], f"consumer saw {logic.value!r}, expected {sys.argv[3]!r}"
`);
	const env = { ...process.env, TMPDIR: temporary, TZ: "UTC", PYTHONDONTWRITEBYTECODE: "", PYTHONPYCACHEPREFIX: callerCache };
	let callerPyc = "", callerBefore: Buffer | undefined;
	if (options.seedCache) {
		const seed = Bun.spawnSync(["python3", "-c", "import logic; print(logic.__spec__.cached)"], { cwd: directory, env, timeout: 5000 });
		if (seed.exitCode !== 0) throw new Error(seed.stderr.toString());
		callerPyc = seed.stdout.toString().trim();
		callerBefore = readFileSync(callerPyc);
	}
	const validation = options.failure === "validity" ? "false" : options.seedCache
		? `python3 -c 'import logic; assert logic.value == "safe", f"validity saw {logic.value!r}"'`
		: 'python3 -m py_compile "{}"';
	const result = Bun.spawnSync([
		"/bin/bash", "-c", '"$@"; status=$?; printf "caller-prefix=%s\\n" "$PYTHONPYCACHEPREFIX"; exit "$status"', "_",
		"/bin/bash", runner, "--file", target, "--replace", "text", "--with", "safe",
		"--valid", `touch -t 202001010000 "{}" && ${validation} && printf '%s\\n' "$PYTHONPYCACHEPREFIX" > "${validPrefix}"`, "--",
		"python3", consumer, target, runs, options.failure === "surviving" ? "safe" : options.failure === "restored" ? "missing" : "text",
	], { cwd: directory, env, timeout: 10000 });
	return {
		status: result.exitCode,
		output: result.stdout.toString() + result.stderr.toString(),
		restored: readFileSync(target, "utf8"),
		source,
		runs: readFileSync(runs, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { value: string; prefix: string; cached: boolean }),
		validPrefix: readFileSync(validPrefix, "utf8").trim(),
		remaining: readdirSync(temporary),
		callerCache,
		callerBefore,
		callerAfter: callerPyc ? readFileSync(callerPyc) : undefined,
	};
}

test("Python imports stay fresh across phases with equal source size and timestamp", () => {
	const result = pythonMutation();
	expect(result.status, result.output).toBe(0);
	expect(result.output).toContain("AssertionError: consumer saw 'safe', expected 'text'");
	expect(result.runs.map(run => run.value)).toEqual(["safe", "text"]);
	expect(result.runs.every(run => run.cached)).toBe(true);
	expect(new Set([result.validPrefix, ...result.runs.map(run => run.prefix)]).size).toBe(3);
	expect(result.restored).toBe(result.source);
	expect(result.remaining).toEqual([]);
});

test("Python cache isolation preserves a caller's populated prefix and environment", () => {
	const result = pythonMutation({ seedCache: true });
	expect(result.status, result.output).toBe(0);
	expect(result.runs.map(run => run.value)).toEqual(["safe", "text"]);
	expect(result.callerAfter).toEqual(result.callerBefore);
	expect(result.output).toContain(`caller-prefix=${result.callerCache}`);
	expect(result.remaining).toEqual([]);
});

test.each(["validity", "surviving", "restored"] as const)("a failed Python %s check restores bytes and removes phase caches", failure => {
	const result = pythonMutation({ failure });
	expect(result.status).toBe(1);
	expect(result.output).toContain(failure === "validity" ? "valid     FAIL" : failure === "surviving" ? "red       FAIL" : "restored  FAIL");
	expect(result.restored).toBe(result.source);
	expect(result.remaining).toEqual([]);
	expect(result.output).toContain(`caller-prefix=${result.callerCache}`);
});
