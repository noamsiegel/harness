import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReadGate, completeBody, type Scope } from "./engine";
import omp from "./omp";
import { handleHook } from "./command";
import { summarize } from "./metrics";

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "read-gate-"));
  directories.push(dir);
  const policy = join(dir, "policy.md");
  const source = "# Safety\n\nRead the target.\n  Preserve approval.\n";
  writeFileSync(policy, source);
  writeFileSync(join(dir, "gates.json"), JSON.stringify({ requires: ["policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const gate = new ReadGate([dir], join(dir, "state"));
  const scope = { session: "session-a", agent: "parent" };
  const action = { tool: "bash", input: { command: "deploy release" }, cwd: dir };
  const delivery = { path: policy, text: source, successful: true, complete: true, kind: "read" as const };
  return { dir, policy, source, gate, scope, action, delivery };
}

test("receipt lifecycle, versions, context epochs and agent isolation", () => {
  const f = fixture();
  const child: Scope = { ...f.scope, agent: "child" };
  const sibling: Scope = { ...f.scope, session: "session-b" };
  const result = [f.gate.check(f.scope, f.action).allowed];
  for (const change of [{ successful: false }, { complete: false }, { kind: "search" as const }, { text: "# Safety" }]) {
    f.gate.observe(f.scope, { ...f.delivery, ...change });
    result.push(f.gate.check(f.scope, f.action).allowed);
  }
  f.gate.observe(child, f.delivery);
  result.push(f.gate.check(f.scope, f.action).allowed);
  f.gate.observe(f.scope, f.delivery);
  result.push(f.gate.check(f.scope, f.action).allowed, f.gate.check(sibling, f.action).allowed);
  f.gate.compact(child);
  result.push(f.gate.check(child, f.action).allowed);
  writeFileSync(f.policy, f.source + "Changed.\n");
  result.push(f.gate.check(f.scope, f.action).allowed);
  f.gate.observe(f.scope, { ...f.delivery, text: f.source + "Changed.\n" });
  result.push(f.gate.check(f.scope, f.action).allowed);
  f.gate.compact(f.scope);
  result.push(f.gate.check(f.scope, f.action).allowed);
  expect(result).toEqual([false, false, false, false, false, false, true, false, false, false, true, false]);
});

test("complete delivery accepts raw and numbered output, not excerpts or collapsed bodies", () => {
  const f = fixture();
  expect([
    completeBody(f.source, f.source),
    completeBody(f.source, f.source.trimEnd().split("\n").map((line, i) => `${i + 1}:${line}`).join("\n")),
    completeBody(f.source, "# Safety\n...\n  Preserve approval."),
    completeBody(f.source, "Read the target."),
    completeBody(f.source, "# Safety\n\nRead the target.\n"),
  ]).toEqual([true, true, false, false, false]);
});

test("complete host-secret placeholder delivery earns current-file receipts", () => {
  const f = fixture();
  const source = "---\ntags: [secretword, (secretword)+.]\n---\nRead the target.\n";
  writeFileSync(f.policy, source);
  const tokens = ["$$3P8W5JH1TK2Q$$", "$$3P8W5JH1TK2Q:L$$", "$$GITHUBTOKEN_3P8W5JH1TK2Q$$", ...["U", "L", "C", "M"].map(hint => `$$GITHUBTOKEN_3P8W5JH1TK2Q:${hint}$$`), `$$${"A".repeat(32)}_3P8W5JH1TK2Q:M$$`];
  const results = tokens.flatMap((token, index) => {
    const scope = { ...f.scope, agent: `reader-${index}` };
    const text = source.replaceAll("secretword", () => token);
    const delivered = index % 2 ? text.trimEnd().split("\n").map((line, i) => `${i + 1}: ${line}`).join("\n") : text;
    return [f.gate.observe(scope, { ...f.delivery, text: delivered }), f.gate.check(scope, f.action).allowed];
  });
  expect(results).toEqual(tokens.flatMap(() => [true, true]));
});

test("host-secret placeholders cannot hide empty values, changed literals or line structure", () => {
  const token = "$$3P8W5JH1TK2Q$$";
  expect([
    completeBody("tags: []", `tags: [${token}]`),
    completeBody("tags: [secretword]\nextra line\nRead the target.", `tags: [${token}]\nRead the target.`),
    completeBody("tags: [secretword]\nRead the target.", `tags: [${token}]\nextra line\nRead the target.`),
    completeBody("tags: (secretword)+.", `tags: [${token}]+.`),
    completeBody("prefix secretword suffix", `${token} suffix`),
    completeBody("prefix secretword suffix", `prefix ${token}`),
    completeBody("secretword", `${token} suffix`),
    completeBody("secretword", `prefix ${token}`),
    completeBody("extra tags: secretword", `tags: ${token}`),
    completeBody("tags: [secretword] extra", `tags: [${token}]`),
  ]).toEqual([false, false, false, false, true, true, false, false, false, false]);
});

test("only strict OMP placeholder shapes are wildcards; other dollar tokens stay literal", () => {
  const invalid = ["$$foo$$", "$$3P8W5JH1TK2$$", "$$3P8W5JH1TK2QA$$", "$$3p8w5jh1tk2q$$", "$$_3P8W5JH1TK2Q$$", "$$FRIENDLY_NAME_3P8W5JH1TK2Q$$", "$$friendly_3P8W5JH1TK2Q$$", `$$${"A".repeat(33)}_3P8W5JH1TK2Q$$`, "$$3P8W5JH1TK2Q:X$$", "$$3P8W5JH1TK2Q:l$$"];
  expect(invalid.flatMap(token => [completeBody("tags: secretword", `tags: ${token}`), completeBody(`tags: ${token}`, `tags: ${token}`)])).toEqual(invalid.flatMap(() => [false, true]));
});

test("OMP redacted home paths earn receipts from unique requirements for plain and URI reads", () => {
  const f = fixture();
  const home = join(f.dir, "home/alice.example");
  mkdirSync(home, { recursive: true });
  symlinkSync(join(f.dir, "home"), join(f.dir, "alias-home"));
  const policy = join(home, "policy.md");
  writeFileSync(policy, f.source);
  writeFileSync(join(f.dir, "gates.json"), JSON.stringify({ requires: ["home/alice.example/policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const handlers = new Map<string, unknown>();
  omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [] };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const path = join(f.dir, "alias-home/$$HOMEUSER_3P8W5JH1TK2Q:L$$/policy.md");
  const result: boolean[] = [];
  for (const [index, input] of [join(f.dir, "alias-home/alice.example/policy.md"), "rule://policy", "skill://sample/policy.md", "rule://policy"].entries()) {
    ctx.agent.id = `reader-${index}`;
    const deliveredPath = index === 3 ? "$$3P8W5JH1TK2Q$$/policy.md" : path;
    result.push(invoke("tool_call", { toolName: "bash", input: f.action.input })?.block === true);
    invoke("tool_result", { toolName: "read", input: { path: input }, details: index === 2 ? { meta: { source: { type: "path", value: deliveredPath } } } : { resolvedPath: deliveredPath }, content: [{ type: "text", text: f.source.replace("the target", () => "$$3P8W5JH1TK2Q$$") }] });
    result.push(invoke("tool_call", { toolName: "bash", input: f.action.input })?.block === true);
  }
  expect(result).toEqual([true, false, true, false, true, false, true, false]);
});

test("redacted source paths reject ambiguous, unknown and incomplete deliveries with reasons", () => {
  const f = fixture();
  for (const user of ["alice.example", "other.person"]) {
    const home = join(f.dir, "home", user);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "policy.md"), f.source);
  }
  const declaration = join(f.dir, "gates.json");
  writeFileSync(declaration, JSON.stringify({ requires: ["home/alice.example/policy.md", "home/other.person/policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const redacted = join(f.dir, "home/$$3P8W5JH1TK2Q$$/policy.md");
  const result = [f.gate.observe(f.scope, { ...f.delivery, path: redacted }), f.gate.check(f.scope, f.action).allowed];
  result.push(f.gate.observe(f.scope, { ...f.delivery, path: redacted.replace("policy.md", "unknown.md") }), f.gate.check(f.scope, f.action).allowed);
  writeFileSync(declaration, JSON.stringify({ requires: ["home/alice.example/policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  result.push(f.gate.observe(f.scope, { ...f.delivery, path: redacted, text: "# Safety" }), f.gate.check(f.scope, f.action).allowed);
  const reasons = readFileSync(join(f.dir, "state/decisions.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(row => row.action === "read").map(row => row.reason);
  expect([result, reasons]).toEqual([[false, false, false, false, false, false], ["Read gate ignored delivery: ambiguous redacted source path", "Read gate ignored delivery: no requirement matches redacted source path", "Read gate ignored delivery: redacted source body is incomplete or changed"]]);
});

test("failed delivery path resolution logs rejection without poisoning reads or later receipts", () => {
  const f = fixture();
  const handlers = new Map<string, unknown>();
  const stateDir = join(f.dir, "omp-state");
  omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir, home: f.dir });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [] };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const delivery = { toolName: "read", input: { path: f.policy }, content: [{ type: "text", text: f.source }] };
  invoke("tool_result", { ...delivery, details: { resolvedPath: f.policy + ".missing" } });
  const result = [
    invoke("tool_call", { toolName: "read", input: { path: f.policy } })?.block === true,
    invoke("tool_call", { toolName: "bash", input: { command: "echo safe" } })?.block === true,
    invoke("tool_call", { toolName: "bash", input: f.action.input })?.block === true,
  ];
  invoke("tool_result", { ...delivery, details: { resolvedPath: f.policy } });
  result.push(invoke("tool_call", { toolName: "bash", input: f.action.input })?.block === true);
  const rows = readFileSync(join(stateDir, "decisions.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: f.policy, home: f.dir });
  invoke("tool_result", { ...delivery, details: { resolvedPath: f.policy + ".missing" } });
  result.push(invoke("tool_call", { toolName: "read", input: { path: f.policy } })?.block === true);
  const skillHandler = handlers.get("message_end");
  if (typeof skillHandler !== "function") throw new Error("missing handler");
  const missing = f.policy + ".missing";
  skillHandler({ message: { role: "custom", customType: "skill-prompt", details: { path: missing }, content: f.source } }, { ...ctx, skills: [{ filePath: missing }] });
  result.push(invoke("tool_call", { toolName: "read", input: { path: f.policy } })?.block === true);
  expect([result, rows.find(row => row.action === "read")?.reason]).toEqual([[false, false, true, false, false, false], "Read gate ignored delivery: source file could not be resolved or read"]);
});

test("redacted paths resolve active private instructions without a gate declaration", () => {
  const f = fixture();
  const skill = join(f.dir, "home/alice.example/sample");
  mkdirSync(join(skill, "local"), { recursive: true });
  const path = join(skill, "SKILL.md");
  writeFileSync(path, "# Sample\n");
  writeFileSync(join(skill, "local/instructions.md"), f.source);
  f.gate.observe(f.scope, { ...f.delivery, path, text: "# Sample\n" });
  const action = { ...f.action, tool: "write" };
  const before = f.gate.check(f.scope, action).allowed;
  const received = f.gate.observe(f.scope, { ...f.delivery, path: join(f.dir, "home/$$3P8W5JH1TK2Q$$/sample/local/instructions.md") });
  expect([before, received, f.gate.check(f.scope, action).allowed]).toEqual([false, true, true]);
});

test("malformed requirements and escaped paths deny only their declared action", () => {
  const f = fixture();
  const result: boolean[] = [];
  for (const requires of [[], ["missing.md"], ["../escape.md"], "policy.md"]) {
    writeFileSync(join(f.dir, "gates.json"), JSON.stringify({ requires, before: [{ tool: "bash", command: "deploy" }] }));
    result.push(f.gate.check(f.scope, f.action).allowed, f.gate.check(f.scope, { ...f.action, input: { command: "echo safe" } }).allowed);
  }
  writeFileSync(join(f.dir, "gates.json"), '{"requires": broken, "before": [{"tool":"ask"}]}');
  result.push(f.gate.check(f.scope, { ...f.action, tool: "ask" }).allowed, f.gate.check(f.scope, f.action).allowed);
  expect(result).toEqual([false, true, false, true, false, true, false, true, false, true]);
});

test("implicit private gate survives composed SKILL.md symlinks and canonical read metadata", () => {
  const f = fixture();
  const publicSkill = join(f.dir, "public");
  const composed = join(f.dir, "installed", "sample");
  mkdirSync(publicSkill); mkdirSync(join(composed, "local"), { recursive: true });
  const skill = "---\nname: sample\n---\n\n# Sample\nDo the task.\n";
  writeFileSync(join(publicSkill, "SKILL.md"), skill);
  symlinkSync(join(publicSkill, "SKILL.md"), join(composed, "SKILL.md"));
  const local = join(composed, "local/instructions.md");
  writeFileSync(local, "# Private\nPrivate target only.\n");
  const engine = new ReadGate([join(f.dir, "installed")], join(f.dir, "state"));
  const write = { ...f.action, tool: "write" };
  const result = [engine.check(f.scope, write).allowed];
  engine.observe(f.scope, { path: join(publicSkill, "SKILL.md"), text: skill, successful: true, complete: true, kind: "read" });
  result.push(engine.check(f.scope, write).allowed, engine.check(f.scope, { ...write, tool: "read" }).allowed);
  engine.observe(f.scope, { path: local, text: readFileSync(local, "utf8"), successful: true, complete: true, kind: "read" });
  result.push(engine.check(f.scope, write).allowed);
  engine.compact(f.scope);
  result.push(engine.check(f.scope, write).allowed);
  expect(result).toEqual([true, false, true, true, false]);
});

test("command/path selectors and state-storage failures never authorize action", () => {
  const f = fixture();
  writeFileSync(join(f.dir, "gates.json"), JSON.stringify({ requires: ["policy.md"], before: [{ tool: "write", path: "release/*" }] }));
  const result = [f.gate.check(f.scope, { ...f.action, tool: "write", input: { path: "release/app.ts" } }).allowed, f.gate.check(f.scope, { ...f.action, tool: "write", input: { path: "src/app.ts" } }).allowed];
  const broken = new ReadGate([f.dir], f.policy);
  result.push(broken.check(f.scope, { ...f.action, tool: "write", input: { path: "release/app.ts" } }).allowed);
  expect(result).toEqual([false, true, false]);
});

test("OMP hooks use producer paths for URI/plain reads, deny truncated reads and reset after compaction", () => {
  const f = fixture();
  const handlers = new Map<string, unknown>();
  omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [] };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const action = { toolName: "bash", input: f.action.input };
  const blocked = () => invoke("tool_call", action)?.block === true;
  const result = [blocked()];
  invoke("tool_result", { toolName: "read", input: { path: "rule://policy" }, details: { resolvedPath: f.policy, truncation: { truncated: true } }, content: [{ type: "text", text: f.source }] });
  result.push(blocked());
  invoke("tool_result", { toolName: "grep", input: {}, details: { resolvedPath: f.policy }, content: [{ type: "text", text: f.source }] });
  result.push(blocked());
  invoke("tool_result", { toolName: "read", input: { path: "rule://policy" }, details: { resolvedPath: f.policy }, content: [{ type: "text", text: f.source }] });
  result.push(blocked());
  invoke("session_compact", {}); result.push(blocked());
  invoke("tool_result", { toolName: "read", input: { path: f.policy }, details: { meta: { source: { type: "path", value: f.policy } } }, content: [{ type: "text", text: f.source }] });
  result.push(blocked());
  expect(result).toEqual([true, true, true, false, true, false]);
});

test("OMP native skill messages activate private gates, user-written markers do not", () => {
  const f = fixture();
  mkdirSync(join(f.dir, "local"));
  const path = join(f.dir, "SKILL.md");
  writeFileSync(path, "---\nname: sample\n---\n\n# Skill\nRead private policy.\nUse ${CLAUDE_PLUGIN_ROOT}/tools.\n");
  writeFileSync(join(f.dir, "local/instructions.md"), "private rule");
  const handlers = new Map<string, unknown>();
  omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [{ filePath: path, pluginRoot: f.dir }] };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const action = { toolName: "write", input: { path: "file" } };
  const message = { role: "custom", customType: "skill-prompt", details: { path }, content: "User invoked skill.\n\n# Skill\nRead private policy.\nUse " + f.dir + "/tools.\n\n[Skill directory]" };
  invoke("message_end", { message: { ...message, role: "user" } });
  const result = [invoke("tool_call", action)?.block === true];
  invoke("message_end", { message });
  result.push(invoke("tool_call", action)?.block === true);
  const local = join(f.dir, "local/instructions.md");
  invoke("tool_result", { toolName: "read", input: { path: local }, details: { resolvedPath: local }, content: [{ type: "text", text: "private rule" }] });
  result.push(invoke("tool_call", action)?.block === true);
  omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir });
  result.push(invoke("tool_call", action)?.block === true);
  ctx.agent.id = "reader";
  invoke("tool_result", { toolName: "read", input: { path: "skill://sample" }, details: { resolvedPath: path }, content: [{ type: "text", text: readFileSync(path, "utf8").replace("${CLAUDE_PLUGIN_ROOT}", f.dir) }] });
  result.push(invoke("tool_call", action)?.block === true);
  omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir });
  result.push(invoke("tool_call", action)?.block === true);
  expect(result).toEqual([false, true, false, true, true, true]);
});

test("Claude payloads persist receipts per agent; errors deny rather than allow", () => {
  const f = fixture();
  const config = { roots: [f.dir], stateDir: join(f.dir, "claude-state"), harness: "claude" as const };
  const base = { session_id: "session", cwd: f.dir };
  const pre = { ...base, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: f.action.input };
  const denied = (payload: unknown) => JSON.stringify(handleHook(payload, config)).includes('"permissionDecision":"deny"');
  const result = [denied(pre)];
  handleHook({ ...base, agent_id: "child", hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: f.policy }, tool_response: { file: { content: f.source } } }, config);
  result.push(denied(pre), denied({ ...pre, agent_id: "child" }));
  handleHook({ ...base, hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: f.policy }, tool_response: { file: { content: f.source } } }, config);
  result.push(denied(pre));
  handleHook({ ...base, hook_event_name: "PreCompact" }, config);
  result.push(denied(pre), denied({ ...pre, agent_id: "child" }), denied({ bad: true }));
  expect(result).toEqual([true, true, false, false, true, true, true]);
});

test("Codex exact-cat receipts are session scoped and logs label weaker coverage", () => {
  const f = fixture();
  const config = { roots: [f.dir], stateDir: join(f.dir, "codex-state"), harness: "codex" as const };
  const base = { session_id: "session", cwd: f.dir };
  const pre = { ...base, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: f.action.input };
  const denied = () => JSON.stringify(handleHook(pre, config)).includes('"permissionDecision":"deny"');
  const result: unknown[] = [denied()];
  for (const command of [`cat '${f.policy}' | head`, `grep . '${f.policy}'`]) handleHook({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: f.source }, config);
  result.push(denied());
  handleHook({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: `cat '${f.policy}'` }, tool_response: { stdout: f.source, exit_code: 1 } }, config);
  result.push(denied());
  handleHook({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: `cat '${f.policy}'` }, tool_response: f.source }, config);
  result.push(denied());
  const rows = readFileSync(join(config.stateDir, "decisions.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  result.push(rows.map(row => row.scope), rows.map(row => row.proof), summarize(rows).session.receiptCompliance, summarize(rows).session.firstAttemptReadiness, Object.values(summarize(rows).session.blocks));
  expect(result).toEqual([true, true, true, false, ["session", "session", "session", "session"], ["body-match", "body-match", "body-match", "body-match"], 1, 0, [3]]);
});

test("hook CLI uses plugin producer identity, not another harness's global configuration", () => {
  const f = fixture();
  const installedRules = join(f.dir, ".claude/rules");
  mkdirSync(installedRules, { recursive: true });
  writeFileSync(join(installedRules, "policy.md"), f.source);
  writeFileSync(join(installedRules, "gates.json"), readFileSync(join(f.dir, "gates.json")));
  const payload = { session_id: "cli-session", cwd: f.dir, hook_event_name: "PreToolUse", tool_name: "bash", tool_input: f.action.input };
  const result: unknown[] = [];
  for (const harness of ["claude", "codex"]) {
    const data = join(f.dir, harness);
    const env = { PATH: process.env.PATH!, HOME: f.dir, CODEX_HOME: join(f.dir, ".codex"), CLAUDE_PLUGIN_DATA: data, ...(harness === "codex" ? { PLUGIN_ROOT: f.dir } : {}) };
    const processResult = Bun.spawnSync([process.execPath, join(import.meta.dir, "command.ts")], { env, stdin: Buffer.from(JSON.stringify(payload)) });
    const response = JSON.parse(processResult.stdout.toString());
    const logPath = join(data, "read-gate/decisions.jsonl");
    const rows = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
    result.push([processResult.exitCode, rows[0]?.scope, response.hookSpecificOutput?.permissionDecision]);
  }
  const malformed = Bun.spawnSync([process.execPath, join(import.meta.dir, "command.ts")], { stdin: Buffer.from("{") });
  result.push([malformed.exitCode, JSON.parse(malformed.stdout.toString()).hookSpecificOutput.permissionDecision]);
  expect(result).toEqual([[0, "agent", "deny"], [0, "session", "deny"], [2, "deny"]]);
});
