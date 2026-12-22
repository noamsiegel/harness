import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReadGate, completeBody, type Scope } from "./engine";
import omp from "./omp";
import { handleHook } from "./command";
import { summarize } from "./metrics";

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
const testKey = "A".repeat(43);
// Independent host primitive and published OMP 19.8.6 digit ordering, not the engine's verifier.
function hostPlaceholder(value: string, friendly?: string): string {
  const bytes = new Bun.CryptoHasher("sha256", testKey).update(value).digest();
  let digest = 0n;
  for (const byte of bytes.subarray(0, 8)) digest = digest * 256n + BigInt(byte);
  let base = "";
  for (let i = 0; i < 12; i++, digest /= 36n) base += "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[Number(digest % 36n)];
  const letters = value.match(/[A-Za-z]/g)?.join("") ?? "";
  const hint = !letters ? "" : letters === letters.toUpperCase() ? ":U" : letters === letters.toLowerCase() ? ":L" : /^[A-Z][a-z]+$/.test(letters) ? ":C" : ":M";
  return `$$${friendly ? friendly + "_" : ""}${base}${hint}$$`;
}
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "read-gate-"));
  directories.push(dir);
  const policy = join(dir, "policy.md");
  const source = "# Safety\n\nRead the target.\n  Preserve approval.\n";
  writeFileSync(policy, source);
  writeFileSync(join(dir, "gates.json"), JSON.stringify({ requires: ["policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const placeholderKeyPath = join(dir, "test-placeholder.key");
  writeFileSync(placeholderKeyPath, testKey);
  const gate = new ReadGate([dir], join(dir, "state"), placeholderKeyPath);
  const scope = { session: "session-a", agent: "parent" };
  const action = { tool: "bash", input: { command: "deploy release" }, cwd: dir };
  const delivery = { path: policy, text: source, successful: true, complete: true, kind: "read" as const };
  return { dir, policy, source, gate, scope, action, delivery, placeholderKeyPath };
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

test("authenticated host-secret delivery earns current-file receipts for every case hint and label shape", () => {
  const f = fixture();
  const entries = ["01234567", "secretword", "UPPERWORD", "Capitalword", "mIxEdword"].flatMap(value => [undefined, "GITHUBTOKEN", "A".repeat(32)].map(friendly => ({ value, token: hostPlaceholder(value, friendly) })));
  const results = entries.flatMap(({ value, token }, index) => {
    const source = `---\ntags: [${value}, (${value})+.]\n---\nRead the target.\n`;
    writeFileSync(f.policy, source);
    const scope = { ...f.scope, agent: `reader-${index}` };
    const text = source.replaceAll(value, () => token);
    const delivered = index % 2 ? text.trimEnd().split("\n").map((line, i) => `${i + 1}: ${line}`).join("\n") : text;
    return [f.gate.observe(scope, { ...f.delivery, text: delivered }), f.gate.check(scope, f.action).allowed];
  });
  expect(results).toEqual(entries.flatMap(() => [true, true]));
});

test("authenticated placeholders cannot hide empty values, changed literals or line structure", () => {
  const f = fixture();
  const token = hostPlaceholder("secretword");
  const matches = (source: string, delivered: string) => completeBody(source, delivered, f.placeholderKeyPath);
  expect([
    matches("tags: []", `tags: [${token}]`),
    matches("tags: [secretword]\nextra line\nRead the target.", `tags: [${token}]\nRead the target.`),
    matches("tags: [secretword]\nRead the target.", `tags: [${token}]\nextra line\nRead the target.`),
    matches("tags: (secretword)+.", `tags: [${token}]+.`),
    matches("prefix secretword suffix", `${hostPlaceholder("prefix secretword")} suffix`),
    matches("prefix secretword suffix", `prefix ${hostPlaceholder("secretword suffix")}`),
    matches("secretword", `${token} suffix`),
    matches("secretword", `prefix ${token}`),
    matches("extra tags: secretword", `tags: ${token}`),
    matches("warn: secretword", `tags: ${token}`),
    matches("tags: [secretword] extra", `tags: [${token}]`),
    matches("secretwordUPPERWORD", hostPlaceholder("secretword") + hostPlaceholder("UPPERWORD")),
  ]).toEqual([false, false, false, false, true, true, false, false, false, false, false, true]);
});

test("non-placeholder dollar tokens stay literal and unrecognized host token formats fail closed", () => {
  const f = fixture();
  const invalid = ["$$foo$$", "$$3P8W5JH1TK2$$", "$$3P8W5JH1TK2QA$$", "$$3p8w5jh1tk2q$$", "$$_3P8W5JH1TK2Q$$", "$$FRIENDLY_NAME_3P8W5JH1TK2Q$$", "$$friendly_3P8W5JH1TK2Q$$", `$$${"A".repeat(33)}_3P8W5JH1TK2Q$$`, "$$3P8W5JH1TK2Q:X$$", "$$3P8W5JH1TK2Q:l$$"];
  expect(invalid.flatMap(token => [completeBody("tags: secretword", `tags: ${token}`, f.placeholderKeyPath), completeBody(`tags: ${token}`, `tags: ${token}`, f.placeholderKeyPath)])).toEqual(invalid.flatMap(() => [false, true]));
});

test("host HMAC vectors interoperate and incorrect hashes, hints and labels never earn receipts", () => {
  const f = fixture();
  const vectors = [["secretword", "$$W6XA5ET12ZYB:L$$"], ["01234567", "$$VZM5ZWNVL72F$$"], ["UPPERWORD", "$$TOKEN_1NKXNXHGVAX9:U$$"], ["Capitalword", "$$EOVJPOPLMKST:C$$"], ["mIxEdword", "$$KRDRWCKN210Y:M$$"]];
  const accepted = vectors.map(([source, token]) => completeBody(source!, token!, f.placeholderKeyPath));
  const token = hostPlaceholder("the target");
  const forged = ["$$AAAAAAAAAAAA:L$$", token.replace(":L", ":U"), token.replace(":L", ""), hostPlaceholder("the target", "THETARGET")];
  const denied = forged.flatMap((replacement, index) => {
    const scope = { ...f.scope, agent: `forged-${index}` };
    return [f.gate.observe(scope, { ...f.delivery, text: f.source.replace("the target", () => replacement) }), f.gate.check(scope, f.action).allowed];
  });
  expect([accepted, denied, completeBody("short", hostPlaceholder("short"), f.placeholderKeyPath)]).toEqual([[true, true, true, true, true], [false, false, false, false, false, false, false, false], false]);
});

test("literal placeholder file content cannot substitute for required source text", () => {
  const f = fixture();
  const literal = f.source.replace("the target", () => "$$AAAAAAAAAAAA:L$$");
  const decoy = join(f.dir, "decoy.md");
  writeFileSync(decoy, literal);
  const text = readFileSync(decoy, "utf8");
  expect([completeBody(f.source, text, f.placeholderKeyPath), f.gate.observe(f.scope, { ...f.delivery, text }), f.gate.check(f.scope, f.action).allowed]).toEqual([false, false, false]);
});

test("literal placeholder directories identify only their own file, and wrong-hash paths earn no receipt", () => {
  const f = fixture();
  const home = join(f.dir, "home/alice.example");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "policy.md"), f.source);
  writeFileSync(join(f.dir, "gates.json"), JSON.stringify({ requires: ["home/alice.example/policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const directory = join(f.dir, "home", hostPlaceholder("alice.example"));
  mkdirSync(directory);
  const decoy = join(directory, "policy.md");
  const literal = f.source.replace("the target", () => hostPlaceholder("the target"));
  writeFileSync(decoy, literal);
  const ownFile = f.gate.observe(f.scope, { ...f.delivery, path: decoy, text: literal });
  const blocked = !f.gate.check(f.scope, f.action).allowed;
  const wrongHash = f.gate.observe(f.scope, { ...f.delivery, path: join(f.dir, "home/$$AAAAAAAAAAAA:L$$/policy.md") });
  expect([ownFile, blocked, wrongHash, f.gate.check(f.scope, f.action).allowed]).toEqual([true, true, false, false]);
});

test("missing, invalid and mismatched keys fail closed without leaking key or source bytes, then recover", () => {
  const f = fixture();
  const candidate = join(f.dir, "candidate-placeholder.key");
  const text = f.source.replace("the target", () => hostPlaceholder("the target"));
  const result: boolean[] = [];
  for (const [index, value] of [undefined, "short", "B".repeat(43)].entries()) {
    if (value !== undefined) writeFileSync(candidate, value);
    const gate = new ReadGate([f.dir], join(f.dir, `key-state-${index}`), candidate);
    result.push(gate.observe(f.scope, { ...f.delivery, text }), gate.check(f.scope, f.action).allowed);
    const log = readFileSync(join(f.dir, `key-state-${index}/decisions.jsonl`), "utf8");
    result.push(log.includes(testKey), log.includes("B".repeat(43)), log.includes("the target"));
    if (index < 2) result.push(log.includes("host placeholder key is unavailable or invalid"));
    writeFileSync(candidate, testKey);
    result.push(gate.observe(f.scope, { ...f.delivery, text }), gate.check(f.scope, f.action).allowed);
  }
  const noHost = new ReadGate([f.dir], join(f.dir, "no-host-key"));
  result.push(noHost.observe(f.scope, { ...f.delivery, text }), noHost.check(f.scope, f.action).allowed);
  expect(result).toEqual([false, false, false, false, false, true, true, true, false, false, false, false, false, true, true, true, false, false, false, false, false, true, true, false, false]);
});

test("OMP authenticates redacted home paths for plain and URI reads", async () => {
  const f = fixture();
  const home = join(f.dir, "home/alice.example");
  mkdirSync(home, { recursive: true });
  symlinkSync(join(f.dir, "home"), join(f.dir, "alias-home"));
  const policy = join(home, "policy.md");
  writeFileSync(policy, f.source);
  writeFileSync(join(f.dir, "gates.json"), JSON.stringify({ requires: ["home/alice.example/policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const handlers = new Map<string, unknown>();
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [] };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const path = join(f.dir, "alias-home", hostPlaceholder("alice.example", "HOMEUSER"), "policy.md");
  const result: boolean[] = [];
  for (const [index, input] of [join(f.dir, "alias-home/alice.example/policy.md"), "rule://policy", "skill://sample/policy.md", "rule://policy"].entries()) {
    ctx.agent.id = `reader-${index}`;
    const deliveredPath = index === 3 ? hostPlaceholder(realpathSync(home)) + "/policy.md" : path;
    result.push(invoke("tool_call", { toolName: "bash", input: f.action.input })?.block === true);
    invoke("tool_result", { toolName: "read", input: { path: input }, details: index === 2 ? { meta: { source: { type: "path", value: deliveredPath } } } : { resolvedPath: deliveredPath }, content: [{ type: "text", text: f.source.replace("the target", () => hostPlaceholder("the target")) }] });
    result.push(invoke("tool_call", { toolName: "bash", input: f.action.input })?.block === true);
  }
  expect(result).toEqual([true, false, true, false, true, false, true, false]);
});

test("authenticated paths distinguish structurally ambiguous requirements and reject unknown or incomplete deliveries", () => {
  const f = fixture();
  for (const user of ["alice.example", "other.person"]) {
    const home = join(f.dir, "home", user);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "policy.md"), f.source);
  }
  const declaration = join(f.dir, "gates.json");
  writeFileSync(declaration, JSON.stringify({ requires: ["home/alice.example/policy.md", "home/other.person/policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const redacted = join(f.dir, "home", hostPlaceholder("alice.example"), "policy.md");
  const result = [f.gate.observe(f.scope, { ...f.delivery, path: redacted }), f.gate.check(f.scope, f.action).allowed];
  result.push(f.gate.observe(f.scope, { ...f.delivery, path: redacted.replace("policy.md", "unknown.md") }), f.gate.check(f.scope, f.action).allowed);
  writeFileSync(declaration, JSON.stringify({ requires: ["home/alice.example/policy.md"], before: [{ tool: "bash", command: "deploy" }] }));
  const fresh = { ...f.scope, agent: "incomplete-reader" };
  result.push(f.gate.observe(fresh, { ...f.delivery, path: redacted, text: "# Safety" }), f.gate.check(fresh, f.action).allowed);
  const reasons = readFileSync(join(f.dir, "state/decisions.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(row => row.action === "read").map(row => row.reason);
  expect([result, reasons]).toEqual([[true, false, false, false, false, false], ["Read gate ignored delivery: redacted source path is unknown or unauthenticated", "Read gate ignored delivery: source body is incomplete, changed or contains unauthenticated placeholders"]]);
});

test("failed delivery path resolution logs rejection without poisoning reads or later receipts", async () => {
  const f = fixture();
  const handlers = new Map<string, unknown>();
  const stateDir = join(f.dir, "omp-state");
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir, home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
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
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: f.policy, home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
  invoke("tool_result", { ...delivery, details: { resolvedPath: f.policy + ".missing" } });
  result.push(invoke("tool_call", { toolName: "read", input: { path: f.policy } })?.block === true);
  const skillHandler = handlers.get("message_end");
  if (typeof skillHandler !== "function") throw new Error("missing handler");
  const missing = f.policy + ".missing";
  skillHandler({ message: { role: "custom", customType: "skill-prompt", details: { path: missing }, content: f.source } }, { ...ctx, skills: [{ filePath: missing }] });
  result.push(invoke("tool_call", { toolName: "read", input: { path: f.policy } })?.block === true);
  expect([result, rows.find(row => row.action === "read")?.reason]).toEqual([[false, false, true, false, false, false], "Read gate ignored delivery: source file could not be resolved or read"]);
});

async function ompHost(f: { dir: string; placeholderKeyPath: string }, idle = () => true) {
  writeFileSync(join(f.dir, "gates.json"), JSON.stringify({ requires: ["policy.md"], before: [{ tool: "bash", command: "deploy" }, { tool: "*executor*", command: "dbhub_query" }] }));
  const handlers = new Map<string, unknown>();
  const notices: { text: string; options: unknown }[] = [];
  await omp({
    on: (name: string, handler: unknown) => { handlers.set(name, handler); },
    sendMessage: (message: { content: string }, options: unknown) => { notices.push({ text: message.content, options }); },
  }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [], isIdle: idle };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const allowed = (toolName: string, input: Record<string, unknown>, toolCallId: string, parentToolCallId?: string) => invoke("tool_call", { toolName, input, toolCallId, ...(parentToolCallId && { parentToolCallId }) })?.block !== true;
  return {
    notices, invoke,
    start: (id: string, command = "deploy release", parent?: string) => allowed("bash", { command }, id, parent),
    query: (parent?: string) => allowed("mcp__executor_call", { path: "tools.dbhub.dbhub_query" }, "query", parent),
    read: (path: string) => { invoke("tool_result", { toolName: "read", input: { path }, details: { resolvedPath: path }, content: [{ type: "text", text: readFileSync(path, "utf8") }] }); },
  };
}

test("OMP keeps a running job authorized when a rule changes, tells the session once and blocks new calls until re-read", async () => {
  const f = fixture();
  let idle = true;
  const host = await ompHost(f, () => idle);
  const result: Record<string, unknown> = { unreadStart: host.start("early"), unreadJob: host.query("early") };
  host.read(f.policy);
  Object.assign(result, { start: host.start("job"), beforeChange: host.query("job"), quiet: host.notices.length });
  host.invoke("session_compact", {});
  Object.assign(result, { compactedUnchanged: [host.query("job"), host.query(), host.notices.length] });
  writeFileSync(f.policy, f.source + "Changed.\n");
  Object.assign(result, {
    job: [host.query("job"), host.query("job")], notices: host.notices.length,
    foreground: [host.start("late"), host.query()], blockedStart: host.query("late"), unknownParent: host.query("missing"),
  });
  host.invoke("session_compact", {});
  Object.assign(result, { compactedJob: host.query("job"), compactedForeground: host.query(), sameVersion: host.notices.length });
  idle = false;
  writeFileSync(f.policy, f.source + "Changed again.\n");
  Object.assign(result, { nextVersion: [host.query("job"), host.notices.length] });
  host.read(f.policy);
  Object.assign(result, { reread: [host.start("fresh"), host.query("fresh"), host.query("job"), host.notices.length] });
  expect(result).toEqual({
    unreadStart: false, unreadJob: false, start: true, beforeChange: true, quiet: 0, compactedUnchanged: [true, false, 0],
    job: [true, true], notices: 1, foreground: [false, false], blockedStart: false, unknownParent: false,
    compactedJob: true, compactedForeground: false, sameVersion: 1, nextVersion: [true, 2], reread: [true, true, true, 2],
  });
  expect(host.notices).toEqual([
    { text: expect.stringContaining(`- ${realpathSync(f.policy)}\n`), options: { triggerTurn: false } },
    { text: expect.stringContaining(`- ${realpathSync(f.policy)}\n`), options: { triggerTurn: false, deliverAs: "aside" } },
  ]);
});

test("OMP job authorization covers only what was current at launch, reaches nested shells and outlives later skill loads", async () => {
  const f = fixture();
  const host = await ompHost(f);
  const result: Record<string, unknown> = {};
  host.start("unread", "bash watch.sh");
  host.read(f.policy);
  host.invoke("tool_call", { toolName: "eval", input: { code: "loop()" }, toolCallId: "cell" });
  writeFileSync(f.policy, f.source + "Changed.\n");
  host.start("stale", "bash watch.sh");
  Object.assign(result, { unread: host.query("unread"), stale: host.query("stale"), nested: [host.start("shell", "deploy release", "cell"), host.query("shell")] });
  mkdirSync(join(f.dir, "local"));
  writeFileSync(join(f.dir, "SKILL.md"), "# Sample\n");
  writeFileSync(join(f.dir, "local/instructions.md"), "private rule\n");
  host.read(join(f.dir, "SKILL.md"));
  Object.assign(result, { laterSkill: host.query("cell"), foregroundSkill: host.start("other", "echo safe") });
  expect(result).toEqual({ unread: false, stale: false, nested: [true, true], laterSkill: true, foregroundSkill: false });
});

test("decisions carried by a job's launch do not count as current receipts", () => {
  const row = { session: "s", agent: "a", scope: "agent", action: "bash", attempt: "1", allowed: true, gates: ["g"], requirements: ["p"], missing: [] };
  expect(summarize([row, { ...row, carried: { p: "digest" } }]).agent.receiptCompliance).toBe(0.5);
});

test("OMP names the raw read when the last read of a required file arrived cut", async () => {
  const f = fixture();
  const handlers = new Map<string, unknown>();
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [] };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const deploy = () => invoke("tool_call", { toolName: "bash", input: f.action.input }) as { block: boolean; reason: string } | undefined;
  const raw = `${realpathSync(f.policy)}:raw`;
  const before = deploy()?.reason ?? "";
  invoke("tool_result", { toolName: "read", input: { path: f.policy }, details: { resolvedPath: f.policy }, content: [{ type: "text", text: f.source.replace("Preserve approval.", "Preserve…") }] });
  const cut = deploy()?.reason ?? "";
  invoke("tool_result", { toolName: "read", input: { path: `${f.policy}:raw` }, details: { resolvedPath: f.policy }, content: [{ type: "text", text: f.source }] });
  expect([before.includes(raw), cut.includes(`Read ${raw} instead.`), deploy()]).toEqual([false, true, undefined]);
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
  const received = f.gate.observe(f.scope, { ...f.delivery, path: join(f.dir, "home", hostPlaceholder("alice.example"), "sample/local/instructions.md") });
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

test("a dangling link under a root fails only a gate it declares, never every action", () => {
  const f = fixture();
  // Reported: a renamed skill file left installed links dangling until the installer reran.
  symlinkSync(join(f.dir, "renamed-away.json"), join(f.dir, "lifecycle.json"));
  mkdirSync(join(f.dir, "gates"));
  symlinkSync(join(f.dir, "deleted-gate.json"), join(f.dir, "gates", "ask.json"));
  expect({
    unrelated: f.gate.check(f.scope, { ...f.action, input: { command: "echo safe" } }),
    gated: f.gate.check(f.scope, f.action).missing,
  }).toMatchObject({ unrelated: { allowed: false, reason: expect.stringContaining("Invalid gate declaration") }, gated: [realpathSync(f.policy)] });
  rmSync(join(f.dir, "gates"), { recursive: true });
  expect(f.gate.check(f.scope, { ...f.action, input: { command: "echo safe" } }).allowed).toBe(true);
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

test("OMP hooks use producer paths for URI/plain reads, deny truncated reads and reset after compaction", async () => {
  const f = fixture();
  const handlers = new Map<string, unknown>();
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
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

test("OMP native skill messages activate private gates, user-written markers do not", async () => {
  const f = fixture();
  mkdirSync(join(f.dir, "local"));
  const path = join(f.dir, "SKILL.md");
  writeFileSync(path, "---\nname: sample\n---\n\n# Skill\nRead private policy.\nUse ${CLAUDE_PLUGIN_ROOT}/tools.\n");
  writeFileSync(join(f.dir, "local/instructions.md"), "private rule");
  const handlers = new Map<string, unknown>();
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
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
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
  result.push(invoke("tool_call", action)?.block === true);
  ctx.agent.id = "reader";
  invoke("tool_result", { toolName: "read", input: { path: "skill://sample" }, details: { resolvedPath: path }, content: [{ type: "text", text: readFileSync(path, "utf8").replace("${CLAUDE_PLUGIN_ROOT}", f.dir) }] });
  result.push(invoke("tool_call", action)?.block === true);
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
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
