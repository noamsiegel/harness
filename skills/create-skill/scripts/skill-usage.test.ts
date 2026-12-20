import { afterEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { intervention, summarize, type Options } from "./skill-usage";

const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const now = new Date("2026-12-20T12:00:00Z");
const at = "2026-12-19T12:00:00Z";
const uri = (name: string) => ["skill", name].join("://");
const omp = (message: object, timestamp = at) => ({ type: "message", timestamp, message });
const request = (name: string, id = name) => omp({ role: "assistant", content: [{ type: "toolCall", name: "read", id, arguments: { path: uri(name) } }] });
const result = (id: string, isError = false) => omp({ role: "toolResult", toolCallId: id, isError, content: [{ type: "text", text: isError ? "missing skill" : "# Skill instructions" }] });

async function fixture(logs: Partial<Record<"omp" | "codex" | "claude", unknown[]>>, skillNames = ["alpha", "dormant"]) {
  const root = await mkdtemp(join(tmpdir(), "skill-usage-test-")); temporary.push(root);
  const skills = join(root, "skills"); await mkdir(skills);
  for (const name of skillNames) {
    await mkdir(join(skills, name));
    await writeFile(join(skills, name, "SKILL.md"), `---\nname: ${name}\nmetadata:\n  safety: "${name === "guard"}"\n---\n# Invented skill\n`);
  }
  const roots: Options["roots"] = {};
  for (const [harness, rows] of Object.entries(logs)) {
    const path = join(root, `${harness}.jsonl`);
    await writeFile(path, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    roots[harness as keyof typeof roots] = [path];
  }
  return { roots, skills: [skills], now } satisfies Options;
}

const projection = (report: { skills: { name: string; loads: number; sessions: number; lastUsed: string | null; perHarness: unknown }[] }, name = "alpha") => {
  const skill = report.skills.find(value => value.name === name)!;
  return { loads: skill.loads, sessions: skill.sessions, lastUsed: skill.lastUsed, perHarness: skill.perHarness };
};

test("OMP matches successful results, ignores failed, pending, reference and duplicated loads", async () => {
  const options = await fixture({ omp: [
    { type: "session", id: "session-a", timestamp: "2026-12-01T00:00:00Z" },
    request("alpha"), result("alpha"), result("alpha"),
    request("failed"), result("failed", true), request("pending"), request("alpha/references/notes.md"), result("alpha/references/notes.md"),
    omp({ role: "assistant", content: [{ type: "toolCall", id: "p", name: "multi_tool_use.parallel", arguments: { tool_uses: [{ recipient_name: "functions.read", parameters: { path: uri("alpha") } }] } }] }), result("p"),
  ] });
  const report = await summarize(options);
  expect({ names: report.skills.map(value => value.name), alpha: projection(report), gaps: report.coverage.omp.errors }).toEqual({
    names: ["alpha", "dormant"], gaps: 1, alpha: { loads: 1, sessions: 1, lastUsed: at.replace("Z", ".000Z"), perHarness: { omp: { loads: 1, sessions: 1, lastUsed: at.replace("Z", ".000Z"), interventions: { correction: 0, repeat: 0, approval: 0, total: 0 }, frictionReports: 0 } } },
  });
});

test("Codex completed literal reads require success and matching output, not catalog or echo", async () => {
  const command = (id: string, command: string, exit_code = 0, aggregated_output = "---\nname: alpha\n---\nInstructions") => ({ timestamp: at, type: "event_msg", payload: { type: "item_completed", item: { type: "CommandExecution", id, command: ["/bin/sh", "-lc", command], exit_code, aggregated_output } } });
  const options = await fixture({ codex: [
    { timestamp: at, type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "<skills_instructions>alpha /opt/alpha/SKILL.md</skills_instructions>" }] } },
    command("read", "cd /opt; cat '/opt/alpha/SKILL.md'"),
    command("failed", "cat /opt/failed/SKILL.md", 1, "---\nname: failed\n---"), command("echo", "echo /opt/alpha/SKILL.md"),
    command("quoted-echo", "echo 'instructions; cat /opt/alpha/SKILL.md'"),
    command("partial", "cat /opt/alpha/SKILL.md; true", 0, "cat: no such file"),
    command("reference", "cat /opt/alpha/references/notes.md"),
  ] });
  expect((await summarize(options)).skills.filter(value => value.loads).map(({ name, loads }) => ({ name, loads }))).toEqual([{ name: "alpha", loads: 1 }]);
});

test("Codex function read and command results are paired, failures and catalogs excluded", async () => {
  const call = (id: string, name: string, args: object) => ({ timestamp: at, type: "response_item", payload: { type: "function_call", call_id: id, name, arguments: JSON.stringify(args) } });
  const output = (id: string, output: string) => ({ timestamp: at, type: "response_item", payload: { type: "function_call_output", call_id: id, output } });
  const options = await fixture({ codex: [
    call("read", "functions.read", { path: "/opt/alpha/SKILL.md" }), output("read", "# Instructions"),
    call("shell", "functions.exec_command", { cmd: "sed -n '1,80p' /opt/alpha/SKILL.md" }), output("shell", "Process exited with code 0\n---\nname: alpha\n---\nInstructions"),
    call("failure", "functions.read", { path: "/opt/alpha/SKILL.md" }), output("failure", "Error: missing"),
    call("unknown-status", "exec_command", { cmd: "cat /opt/alpha/SKILL.md" }), output("unknown-status", "---\nname: alpha\n---"),
  ] });
  expect(projection(await summarize(options)).loads).toBe(2);
});

test("Claude counts Skill invocations, never schema descriptions or injected catalog", async () => {
  const options = await fixture({ claude: [
    { timestamp: at, sessionId: "claude-a", type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "skill-1", name: "Skill", input: { skill: "alpha" } }, { type: "tool_use", id: "skill-1", name: "Skill", input: { skill: "alpha" } }] } },
    { timestamp: at, isMeta: true, type: "user", message: { role: "user", content: "<skills_instructions>Skill alpha</skills_instructions>" } },
    { timestamp: at, type: "assistant", message: { role: "assistant", content: [{ type: "text", text: 'Tool schema: {"name":"Skill","input":{"skill":"alpha"}}' }] } },
  ] });
  const report = await summarize(options);
  expect({ loads: projection(report).loads, detector: report.detectors.claude }).toEqual({ loads: 1, detector: "Skill tool_use; not verified against a real invocation log" });
});

test("intervention heuristic distinguishes correction, repetition, approval and ordinary input", () => {
  expect([
    intervention("No, use the original source."), intervention("As I said, try again."), intervention("Approved, go ahead."),
    intervention("Find the invoice for the account.", "find the invoice for the account."), intervention("Please find the invoice."),
    intervention("<system-reminder>No, incorrect.</system-reminder>"),
  ]).toEqual([
    { correction: 1, repeat: 0, approval: 0, total: 1 }, { correction: 0, repeat: 1, approval: 0, total: 1 }, { correction: 0, repeat: 0, approval: 1, total: 1 },
    { correction: 0, repeat: 1, approval: 0, total: 1 }, { correction: 0, repeat: 0, approval: 0, total: 0 }, { correction: 0, repeat: 0, approval: 0, total: 0 },
  ]);
});

test("outcomes count only subsequent human turns and explicitly named skill friction", async () => {
  const options = await fixture({ omp: [
    omp({ role: "user", content: "No, before the load." }), request("alpha"), result("alpha"),
    omp({ role: "user", content: "No, use the source." }), omp({ role: "user", content: "I already asked for the source." }),
    omp({ role: "user", content: "Approved." }), omp({ role: "user", isMeta: true, content: "Wrong." }),
    omp({ role: "assistant", content: [{ type: "text", text: "Friction: alpha missed a prerequisite -> check it first\nFriction: alphabet is unrelated\nFriction: none" }] }),
  ] });
  const report = await summarize(options);
  expect(report.skills.find(value => value.name === "alpha")?.perHarness.omp).toEqual({ loads: 1, sessions: 1, lastUsed: at.replace("Z", ".000Z"), interventions: { correction: 1, repeat: 1, approval: 1, total: 3 }, frictionReports: 1 });
});

test("retirement requires attested full coverage, not just old/new log endpoints", async () => {
  const options = await fixture({ omp: [
    { type: "session", id: "a", timestamp: "2026-01-01T00:00:00Z" },
    omp({ role: "user", content: "Read this." }, now.toISOString()),
  ] });
  const plain = await summarize(options);
  const attested = await summarize({ ...options, coverage: { omp: { from: "2026-09-21T12:00:00Z", through: now.toISOString(), complete: true } } });
  const short = await summarize({ ...options, coverage: { omp: { from: "2026-09-21T12:00:00.001Z", through: now.toISOString(), complete: true } } });
  const gap = await summarize({ ...options, roots: { ...options.roots, codex: [join(options.skills[0]!, "missing.jsonl")] }, coverage: { omp: { from: "2026-01-01", through: now.toISOString(), complete: true } } });
  expect([plain, attested, short, gap].map(report => report.skills.find(value => value.name === "dormant")?.retirementReview)).toEqual([false, true, false, false]);
});

test("retirement exempts safety metadata, owner list and recent loads, and respects retention", async () => {
  const options = await fixture({ omp: [request("alpha"), result("alpha")] }, ["alpha", "dormant", "guard", "listed"]);
  const coverage = { omp: { from: "2026-01-01", through: now.toISOString(), complete: true } };
  const report = await summarize({ ...options, safety: ["listed"], coverage });
  const short = await summarize({ ...options, retentionDays: 30, coverage });
  expect({ flags: Object.fromEntries(report.skills.map(value => [value.name, value.retirementReview])), short: short.skills.some(value => value.retirementReview) }).toEqual({ flags: { alpha: false, dormant: true, guard: false, listed: false }, short: false });
});

test("old observations expire and inherited OMP history is not counted as a new load", async () => {
  const options = await fixture({ omp: [
    { type: "session", id: "fork", timestamp: "2026-12-01T00:00:00Z" },
    { ...request("alpha", "old"), timestamp: "2026-05-01T00:00:00Z" }, { ...result("old"), timestamp: "2026-05-01T00:00:01Z" },
    { ...request("alpha", "inherited"), timestamp: "2026-11-30T00:00:00Z" }, { ...result("inherited"), timestamp: "2026-11-30T00:00:01Z" },
    request("alpha"), result("alpha"),
  ] });
  const expired = await summarize({ ...options, now: new Date("2027-07-01T00:00:00Z") });
  const report = await summarize(options);
  expect({ loads: projection(report).loads, expired: projection(expired).loads, first: report.coverage.omp.firstLog, last: report.coverage.omp.lastLog }).toEqual({ loads: 1, expired: 0, first: "2026-05-01T00:00:00.000Z", last: at.replace("Z", ".000Z") });
});

test("malformed or undated rows make coverage incomplete without exposing their text", async () => {
  const options = await fixture({ omp: [{ type: "message", message: { role: "user", content: "PRIVATE FIXTURE TEXT" } }, "bad row", request("alpha"), result("alpha")] });
  const report = await summarize({ ...options, coverage: { omp: { from: "2026-01-01", through: now.toISOString(), complete: true } } });
  expect({ errors: report.coverage.omp.errors, undated: report.coverage.omp.undatedRows, complete: report.coverage.omp.complete, leaked: JSON.stringify(report).includes("PRIVATE FIXTURE TEXT") }).toEqual({ errors: 1, undated: 1, complete: false, leaked: false });
});

test("CLI emits JSON on scan gaps and rejects invalid arguments without stdout", async () => {
  const options = await fixture({ omp: [request("alpha"), result("alpha")] });
  const cli = join(import.meta.dir, "skill-usage.ts");
  const run = (...args: string[]) => Bun.spawnSync(["bun", cli, ...args], { env: { ...process.env, SKILL_USAGE_OMP_ROOT: "/missing-env-root" }, stdout: "pipe", stderr: "pipe" });
  const good = run("--omp-root", options.roots.omp![0]!, "--codex-root", options.roots.omp![0]!, "--claude-root", options.roots.omp![0]!, "--skills", options.skills[0]!, "--now", now.toISOString());
  const gap = run("--skills", options.skills[0]!, "--codex-root", options.roots.omp![0]!, "--claude-root", options.roots.omp![0]!, "--now", now.toISOString());
  const bad = run("--retention-days", "0");
  expect({ goodExit: good.exitCode, loads: JSON.parse(good.stdout.toString()).skills[0].loads, gapExit: gap.exitCode, gaps: JSON.parse(gap.stdout.toString()).coverage.omp.errors, badExit: bad.exitCode, badOut: bad.stdout.toString() }).toEqual({ goodExit: 0, loads: 1, gapExit: 1, gaps: 1, badExit: 2, badOut: "" });
});

test("unrelated tool input and Claude request blobs are not parser gaps or skill use", async () => {
  const options = await fixture({
    omp: [omp({ role: "assistant", content: [{ type: "toolCall", id: "unrelated", name: "unrelated", arguments: { input: "arbitrary tool input", name: 42 } }] }), request("alpha"), result("alpha")],
    claude: [{ type: "api-request-blob", message: { role: "assistant", content: [{ type: "tool_use", id: "not-an-event", name: "Skill", input: { skill: "alpha" } }] } }],
    codex: [{ timestamp: at, type: "response_item", payload: { type: "custom_tool_call", input: "not a read" } }],
  });
  const report = await summarize(options);
  expect({ loads: projection(report).loads, gaps: Object.values(report.coverage).map(value => [value.errors, value.undatedRows]) }).toEqual({ loads: 1, gaps: [[0, 0], [0, 0], [0, 0]] });
});

test("Codex duplicate user envelopes count one human approval turn", async () => {
  const options = await fixture({ codex: [
    { timestamp: at, type: "response_item", payload: { type: "function_call", name: "read", call_id: "read", arguments: JSON.stringify({ path: "/opt/alpha/SKILL.md" }) } },
    { timestamp: at, type: "response_item", payload: { type: "function_call_output", call_id: "read", output: "# Instructions" } },
    { timestamp: at, type: "event_msg", payload: { type: "user_message", message: "Approved." } },
    { timestamp: at, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Approved." }] } },
  ] });
  expect((await summarize(options)).skills.find(value => value.name === "alpha")?.perHarness.codex?.interventions).toEqual({ correction: 0, repeat: 0, approval: 1, total: 1 });
});

test("overlapping session copies preserve new tail loads without recounting old events", async () => {
  const shared = [
    { type: "session", id: "shared-session", timestamp: "2026-12-01T00:00:00Z" },
    { ...request("alpha"), id: "request-alpha" }, { ...result("alpha"), id: "result-alpha" },
  ];
  const options = await fixture({ omp: shared }, ["alpha", "beta", "dormant"]);
  const copy = join(options.skills[0]!, "continued.jsonl");
  await writeFile(copy, [...shared, { ...request("beta"), id: "request-beta" }, { ...result("beta"), id: "result-beta" }, { ...omp({ role: "user", content: "No, use the source." }), id: "correction" }].map(row => JSON.stringify(row)).join("\n"));
  options.roots.omp!.push(copy);
  expect((await summarize(options)).skills.filter(value => value.loads).map(value => [value.name, value.loads, value.sessions, value.perHarness.omp?.interventions.correction])).toEqual([["alpha", 1, 1, 1], ["beta", 1, 1, 1]]);
});
