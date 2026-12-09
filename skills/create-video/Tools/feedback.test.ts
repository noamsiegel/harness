import { expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { captureFailure, detectHarness } from "./feedback.ts";

const cli = join(import.meta.dir, "create-video.ts");
async function fixture(run: (context: { root: string; state: string; log: string; invoke: (args: string[], env?: Record<string, string | undefined>) => Promise<{ stdout: string; stderr: string; code: number }> }) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "create-video-feedback-"))), state = join(root, "state"), log = join(state, "create-video/feedback.jsonl");
  try {
    await run({ root, state, log, invoke: async (args, env = {}) => {
      const child = Bun.spawn([process.execPath, cli, ...args], { cwd: root, env: { ...process.env, XDG_STATE_HOME: state, XDG_CONFIG_HOME: join(root, "config"), ...env }, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { stdout, stderr, code };
    } });
  } finally { await rm(root, { recursive: true, force: true }); }
}

const logEntries = async (log: string) => (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
const records = async (log: string) => (await logEntries(log)).filter(entry => !("delivery_for" in entry));
const deliveries = async (log: string) => (await logEntries(log)).filter(entry => "delivery_for" in entry);

test("feedback list defaults to twenty compact rows while --all retains detail", async () => {
  await fixture(async ({ root, log, invoke }) => {
    await writeFile(join(root, "video.json"), JSON.stringify({ id: "demo" }));
    await invoke(["feedback", "x".repeat(1000)]);
    const [entry] = await records(log);
    await writeFile(log, Array.from({ length: 25 }, (_, i) => JSON.stringify({ ...entry, id: `record-${i}`, ts: new Date(Date.now() - i * 1000).toISOString() })).join("\n") + "\n");
    const compact = await invoke(["feedback", "--list"]), full = await invoke(["feedback", "--list", "--all"]);
    expect(compact.code).toBe(0);
    console.info(`size cli-feedback: ${compact.stdout.length}/4200`);
    expect(compact.stdout.length).toBeLessThanOrEqual(4200);
    expect(compact.stdout).toContain("count: 20 of 25");
    expect(compact.stdout).not.toContain("record-24,");
    expect(compact.stdout).not.toContain("x".repeat(1000));
    expect(full.stdout).toContain("record-24,");
    expect(full.stdout).toContain("x".repeat(1000));
  });
});

test("feedback records project, skill revision, harness and clean-run denominator", async () => {
  await fixture(async ({ root, log, invoke }) => {
    await writeFile(join(root, "video.json"), JSON.stringify({ id: "demo" }));
    const result = await invoke(["feedback", "task-based work was slow -> print setup", "--kind", "missing"], { OMPCODE: "1", CLAUDECODE: "1" });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(`path: ${log}`);
    expect(result.stderr).toBe("");
    const [entry] = await records(log);
    expect(entry.id).toMatch(/^[0-9a-f]{12}$/);
    expect(new Date(entry.ts).toISOString()).toBe(entry.ts);
    expect(entry).toMatchObject({ kind: "missing", text: "task-based work was slow -> print setup", harness: "omp", cwd: root, project: "demo" });
    const git = Bun.spawn(["git", "-C", import.meta.dir, "rev-parse", "--short", "HEAD"], { stdout: "pipe", stderr: "ignore" });
    const revision = (await new Response(git.stdout).text()).trim();
    expect(entry.skill_rev).toBe(await git.exited === 0 ? revision : "unknown");
    expect(entry).not.toHaveProperty("last_command");
    expect((await stat(log)).mode & 0o777).toBe(0o600);
    expect((await invoke(["feedback", "--kind", "none", "none"])).code).toBe(0);
    expect((await records(log))[1]).toMatchObject({ kind: "none", text: "none" });
  });
});

test("harness detection uses injected environment and prioritizes OMP", () => {
  expect(detectHarness({ OMPCODE: "1", CLAUDECODE: "1", CODEX_THREAD_ID: "thread" })).toBe("omp");
  expect(detectHarness({ CLAUDECODE: "1" })).toBe("claude-code");
  expect(detectHarness({ CODEX_THREAD_ID: "thread" })).toBe("codex");
  expect(detectHarness({ CODEX_CI: "1" })).toBe("codex");
  expect(detectHarness({ CODEX_SANDBOX: "seatbelt" })).toBe("codex");
  expect(detectHarness({ CODEX_MANAGED_PACKAGE_ROOT: "/installed/codex", CLAUDECODE: "1" })).toBe("codex");
  expect(detectHarness({ OMPCODE: "0", CLAUDECODE: "0", CODEX_CI: "0" })).toBe("unknown");
  expect(detectHarness({})).toBe("unknown");
});

test("feedback refuses secrets, blank/oversized/multiline text and conflicting modes without logging", async () => {
  await fixture(async ({ root, log, invoke }) => {
    const invalid = ["", "  ", "a".repeat(1001), "one\ntwo", "one\rtwo", "sk-secret", "token ghp_secret", "AKIAEXAMPLEKEY", "github_pat_secret"];
    for (const text of invalid) {
      const result = await invoke(["feedback", text]);
      expect(result.code).toBe(2);
      expect(result.stdout).toMatch(/INVALID_FEEDBACK|FEEDBACK_SECRET/);
      expect(existsSync(log)).toBe(false);
    }
    for (const args of [["--kind", "error", "text"], ["--kind", "none", "not none"], ["--list", "text"], ["--all"], ["--note", "text"], ["--resolve", "missing"], ["--list", "--since", "yesterday"], ["--list=false"], ["--unknown", "flag"]]) {
      expect((await invoke(["--project", root, "feedback", ...args])).code).toBe(2);
      expect(existsSync(log)).toBe(false);
    }
    expect((await invoke(["feedback", "a".repeat(1000)])).code).toBe(0);
  });
});

test("automatic capture records execution and usage failures with command context", async () => {
  await fixture(async ({ root, state, log, invoke }) => {
    expect((await invoke(["narrate", "--project", root])).code).toBe(2);
    expect((await records(log))[0]).toMatchObject({ kind: "usage", command: "narrate", exit_code: 2, error_code: "NO_PROJECT" });
    await writeFile(join(root, "video.json"), "{broken");
    expect((await invoke(["--project", root, "compose"])).code).toBe(1);
    expect((await records(log))[1]).toMatchObject({ kind: "error", command: "compose", exit_code: 1, error_code: "EXECUTION_FAILED" });
    await captureFailure("export", root, 1, "TEST_FAILURE", "line\n" + "x".repeat(400), { XDG_STATE_HOME: state });
    const entry = (await records(log))[2];
    expect(entry.message).toHaveLength(300);
    expect(entry.message).not.toContain("\n");
    expect(entry.text).toBe(entry.message);
    await expect(captureFailure("export", root, 1, "TEST_FAILURE", "credential sk-secret", { XDG_STATE_HOME: state })).rejects.toThrow("capture refused");
    expect(await records(log)).toHaveLength(3);
    const secret = await invoke(["sk-secret"]);
    expect(secret.code).toBe(2);
    expect(secret.stderr).toContain("capture refused");
    expect(await records(log)).toHaveLength(3);
  });
});

test("commands that report findings without throwing also capture the failure", async () => {
  await fixture(async ({ root, log, invoke }) => {
    const result = await invoke(["check"], { PATH: "", XDG_DATA_HOME: join(root, "data") });
    expect(result.code).toBe(1);
    expect((await records(log))[0]).toMatchObject({ kind: "error", command: "check", exit_code: 1, error_code: "CHECK_FAILED" });
    expect((await records(log))[0].message).toContain("dependency checks failed");
  });
});

test("list counts open records, sorts by timestamp, filters age, and resolve only appends", async () => {
  await fixture(async ({ log, invoke }) => {
    expect((await invoke(["feedback", "first -> fix"])).code).toBe(0);
    expect((await invoke(["feedback", "second -> fix", "--kind", "bug"])).code).toBe(0);
    const [first, second] = await records(log), old = { ...first, id: "old-record", text: "old -> fix", ts: new Date(Date.now() - 9 * 86_400_000).toISOString() };
    await writeFile(log, [first, second, old].map(entry => JSON.stringify(entry) + "\n").join(""));
    const before = await readFile(log, "utf8");
    const list = await invoke(["feedback", "--list"]);
    expect(list.code).toBe(0);
    expect(list.stdout).toContain("feedback[3]{id,kind,project,delivered,text}:");
    expect(list.stdout).toContain("friction: 2");
    expect(list.stdout).toContain("bug: 1");
    expect(list.stdout.indexOf(second.id)).toBeLessThan(list.stdout.indexOf(old.id));
    const recent = await invoke(["feedback", "--list", "--since", "7d"]);
    expect(recent.stdout).not.toContain(old.id);
    expect(recent.stdout).toContain("feedback[2]");
    expect((await invoke(["feedback", "--resolve", first.id, "--note", "fixed"])).code).toBe(0);
    const after = await readFile(log, "utf8");
    expect(after.startsWith(before)).toBe(true);
    expect((await records(log))[3]).toMatchObject({ resolves: first.id, note: "fixed" });
    const open = await invoke(["feedback", "--list"]);
    expect(open.stdout).not.toContain(first.id);
    expect(open.stdout).toContain("friction: 1");
    const all = await invoke(["feedback", "--list", "--all"]);
    expect(all.stdout).toContain(first.id);
    expect(all.stdout).toContain("feedback[3]");
    expect((await invoke(["feedback", "--resolve", first.id, "--note", "again"])).code).toBe(2);
    expect((await invoke(["feedback", "--resolve", "absent", "--note", "fixed"])).code).toBe(2);
    expect((await invoke(["feedback", "--resolve", second.id, "--note", "ghp_secret"])).code).toBe(2);
    expect(await records(log)).toHaveLength(4);
  });
});

test("an absent log lists cleanly and a corrupt log fails closed", async () => {
  await fixture(async ({ log, invoke }) => {
    const empty = await invoke(["feedback", "--list"]);
    expect(empty.code).toBe(0);
    expect(empty.stdout).toContain("no matching feedback");
    expect((await invoke(["feedback", "--kind", "none", "none"])).code).toBe(0);
    await writeFile(log, "{bad record}\n");
    const corrupt = await invoke(["feedback", "--list"]);
    expect(corrupt.code).toBe(1);
    expect(corrupt.stdout).toContain("FEEDBACK_LOG_INVALID");
    expect(await readFile(log, "utf8")).toBe("{bad record}\n");
  });
});

test("concurrent commands append complete, distinct JSON lines", async () => {
  await fixture(async ({ log, invoke }) => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => invoke(["feedback", `problem ${index} -> fix`])));
    expect(results.every(result => result.code === 0)).toBe(true);
    const entries = await records(log);
    expect(entries).toHaveLength(8);
    expect(new Set(entries.map(entry => entry.id)).size).toBe(8);
    expect(new Set(entries.map(entry => entry.text)).size).toBe(8);
    expect(await logEntries(log)).toHaveLength(8);
    expect(await deliveries(log)).toHaveLength(0);
    expect(await readFile(log, "utf8")).toEndWith("\n");
  });
});

async function fakeChannel(root: string) {
  const tool = join(root, "session-channel"), calls = join(root, "calls.jsonl");
  await writeFile(tool, `#!${process.execPath}
import { appendFileSync } from "node:fs";
appendFileSync(process.env.CALL_LOG, JSON.stringify(process.argv.slice(2)) + "\\n");
console.log(JSON.stringify({ op: "post", message: { id: "message-id" }, deliveries: [{ status: "pending" }] }));
`);
  await chmod(tool, 0o755);
  return { OMPCODE: "1", PI_SESSION_ID: "11111111-1111-4111-8111-111111111111", CREATE_VIDEO_FEEDBACK_MIRROR: "1", CREATE_VIDEO_SESSION_CHANNEL: tool, CALL_LOG: calls };
}

test("feedback stays local even with a joined session and an available channel", async () => {
  await fixture(async ({ root, log, invoke }) => {
    const env = await fakeChannel(root), text = "x".repeat(1000);
    await writeFile(join(root, "video.json"), JSON.stringify({ id: "project".repeat(100) }));
    for (const kind of ["friction", "missing", "bug", "none"]) {
      const result = await invoke(["feedback", kind === "none" ? "none" : text, "--kind", kind], env);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(`path: ${log}`);
      expect(result.stderr).toBe("");
    }
    expect(existsSync(env.CALL_LOG)).toBe(false);
    expect(await deliveries(log)).toEqual([]);
    expect(await records(log)).toHaveLength(4);
    expect((await records(log))[0]).toMatchObject({ text, project: "project".repeat(100) });
  });
});

test("automatic errors and usage stay local while approval pauses are not recorded", async () => {
  await fixture(async ({ root, state, log }) => {
    const env = { ...await fakeChannel(root), XDG_STATE_HOME: state };
    for (const [code, exit] of [["PRONUNCIATION_APPROVAL_REQUIRED", 2]] as const) {
      await captureFailure("pronounce", root, exit, code, "waiting for approval", env);
      expect(existsSync(log)).toBe(false);
    }
    for (const code of ["PROCESS_FAILED", "LINT_FINDINGS", "AUDIT_FINDINGS", "PRONUNCIATION_FINDINGS"]) await captureFailure("export", root, 1, code, "failure", env);
    await captureFailure("export", root, 2, "ARGUMENTS", "usage", env);
    expect(existsSync(env.CALL_LOG)).toBe(false);
    expect(await deliveries(log)).toEqual([]);
    expect((await records(log)).map(entry => [entry.kind, entry.error_code])).toEqual([
      ["error", "PROCESS_FAILED"], ["error", "LINT_FINDINGS"], ["error", "AUDIT_FINDINGS"], ["error", "PRONUNCIATION_FINDINGS"], ["usage", "ARGUMENTS"],
    ]);
  });
});

test("the removed ownership flag is a usage error", async () => {
  await fixture(async ({ log, invoke }) => {
    const flag = "--" + "own";
    expect((await invoke(["feedback", flag])).code).toBe(2);
    const withValue = await invoke(["feedback", `${flag}=true`]);
    expect(withValue.code).toBe(2);
    expect(withValue.stdout).toContain("UNKNOWN_FLAG");
    expect(existsSync(log)).toBe(false);
  });
});

test("automatic local capture preserves machine JSON stdout without delivery warnings", async () => {
  await fixture(async ({ root, state, log }) => {
    const env = await fakeChannel(root);
    const script = `import { captureFailure } from ${JSON.stringify(join(import.meta.dir, "feedback.ts"))};
console.log(JSON.stringify({ findings: ["synthetic failure"] }));
await captureFailure("pronounce", process.cwd(), 1, "PRONOUNCE_TEST_FAILED", "synthetic failure");`;
    const child = Bun.spawn([process.execPath, "-e", script], {
      cwd: root, env: { ...process.env, ...env, XDG_STATE_HOME: state }, stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ findings: ["synthetic failure"] });
    expect(stderr).toBe("");
    expect((await records(log))[0]).toMatchObject({ error_code: "PRONOUNCE_TEST_FAILED", project: basename(root), cwd: root });
    expect(existsSync(env.CALL_LOG)).toBe(false);
  });
});

test("outside a video project, records use the cwd's last segment", async () => {
  await fixture(async ({ root, log, invoke }) => {
    expect((await invoke(["feedback", "outside project -> identify cwd"])).code).toBe(0);
    expect((await records(log))[0]).toMatchObject({ project: basename(root), cwd: root });
  });
});

test("list reads historical owner and owner-self receipts without rewriting the append-only log", async () => {
  await fixture(async ({ log, invoke }) => {
    expect((await invoke(["feedback", "legacy delivery -> correct label"])).code).toBe(0);
    const [entry] = await logEntries(log), outcome = { delivery_for: entry.id, ts: entry.ts };
    await writeFile(log, [entry, { ...outcome, delivered: "owner", message_id: "old-message" }, { ...entry, id: "legacy-self" }, { ...outcome, delivery_for: "legacy-self", delivered: "owner-self" }].map(value => JSON.stringify(value) + "\n").join(""));
    const before = await readFile(log, "utf8");
    for (const flags of [[], ["--all"]]) {
      const result = await invoke(["feedback", "--list", ...flags]);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(",queued,");
      expect(result.stdout).toContain(",owner-self,");
      expect(result.stdout).not.toContain(",owner,");
    }
    expect(await readFile(log, "utf8")).toBe(before);
  });
});

