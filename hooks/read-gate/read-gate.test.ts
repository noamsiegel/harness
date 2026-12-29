import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

async function ompHost(send?: () => void, runningReads?: (action: { tool: string }) => boolean) {
  const f = fixture();
  writeFileSync(join(f.dir, "gates.json"), JSON.stringify({ requires: ["policy.md"], before: [{ tool: "bash", command: "deploy" }, { tool: "query" }, { tool: "execute" }] }));
  const handlers = new Map<string, unknown>();
  const wakes: { content: string; options: unknown }[] = [];
  await omp({
    on: (name: string, handler: unknown) => { handlers.set(name, handler); },
    sendMessage: ({ content }: { content: string }, options: unknown) => { send?.(); wakes.push({ content, options }); },
  }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath, runningReads });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [] };
  const invoke = (name: string, event: unknown, context = ctx) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, context); };
  const call = (toolName: string, toolCallId: string, parentToolCallId?: string, input: Record<string, unknown> = {}) => invoke("tool_call", { toolName, input, toolCallId, ...(parentToolCallId && { parentToolCallId }) })?.block === true;
  return {
    wakes, invoke, call, policy: realpathSync(f.policy),
    returned: (toolName: string, toolCallId: string) => { invoke("tool_result", { toolName, toolCallId, input: {}, content: [] }); },
    change: (text: string) => { writeFileSync(f.policy, f.source + text); },
    read: (options: { text?: string; truncated?: boolean; failed?: boolean; session?: string; agent?: string } = {}) => {
      invoke("tool_result", { toolName: "read", input: { path: f.policy }, isError: options.failed, details: { resolvedPath: f.policy, truncated: options.truncated }, content: [{ type: "text", text: options.text ?? readFileSync(f.policy, "utf8") }] }, { ...ctx, agent: { id: options.agent ?? ctx.agent.id }, sessionManager: { getSessionId: () => options.session ?? ctx.sessionManager.getSessionId() } });
    },
  };
}

test("OMP keeps blocking a background job after a rule changes and wakes the session once per job and version", async () => {
  const host = await ompHost();
  host.read();
  for (const id of ["one", "two"]) { host.call("bash", id, undefined, { command: `watch ${id}` }); host.returned("bash", id); }
  const current = [host.call("query", "one:job:cmd:0", "one"), host.wakes.length];
  host.change("Changed.\n");
  const first = [host.call("query", "one:job:cmd:1", "one"), host.call("query", "one:job:cmd:2", "one"), host.wakes.length];
  const other = [host.call("query", "two:job:cmd:0", "two"), host.wakes.length];
  host.change("Changed again.\n");
  const next = [host.call("query", "one:job:cmd:3", "one"), host.call("query", "one:job:cmd:4", "one"), host.wakes.length];
  host.read();
  const reread = [host.call("query", "one:job:cmd:5", "one"), host.wakes.length];
  expect({ current, first, other, next, reread }).toEqual({ current: [false, 0], first: [true, true, 1], other: [true, 2], next: [true, true, 3], reread: [false, 3] });
  expect(host.wakes.map(wake => wake.options)).toEqual(Array(3).fill({ deliverAs: "aside" }));
  for (const text of ["Job: bash watch one\n", "Blocked call: query\n", `- ${host.policy}\n`, "relaunch"]) expect(host.wakes[0]!.content).toContain(text);
});

test("a job blocked again after compaction wakes the session again, though nothing changed", async () => {
  const host = await ompHost(undefined, action => action.tool === "query");
  host.call("bash", "watch", undefined, { command: "watch" }); host.returned("bash", "watch");
  const unread = [host.call("query", "watch:job:cmd:0", "watch"), host.wakes.length];
  const again = [host.call("query", "watch:job:cmd:1", "watch"), host.wakes.length];
  host.invoke("session_compact", {});
  const compacted = [host.call("query", "watch:job:cmd:2", "watch"), host.call("query", "watch:job:cmd:3", "watch"), host.wakes.length];
  expect({ unread, again, compacted }).toEqual({ unread: [true, 1], again: [true, 1], compacted: [true, true, 2] });
});

test.each(["bash", "eval"])("a running %s database watch keeps later complete reads across repeated compactions", async tool => {
  const host = await ompHost(undefined, action => action.tool === "query");
  host.call(tool, "watch"); host.returned(tool, "watch");
  host.read();
  host.invoke("session_compact", {});
  const first = host.call("query", "watch:job:cmd:0", "watch");
  host.call("bash", "nested", "watch"); host.returned("bash", "nested");
  const nested = host.call("query", "nested:job:cmd:0", "nested");
  const foreground = host.call("query", "foreground");
  host.read();
  const reread = host.call("query", "foreground-reread");
  host.invoke("session_compact", {});
  const later = host.call("query", "watch:job:cmd:1", "watch");
  expect({ first, nested, foreground, reread, later, wakes: host.wakes }).toEqual({ first: false, nested: false, foreground: true, reread: false, later: false, wakes: [] });
});

test.each(["write", "other tool", "unclassified", "never read", "partial", "truncated", "failed", "other session", "other agent"])("later reads do not exempt %s from the background read gate", async scenario => {
  const host = await ompHost(undefined, scenario === "unclassified" ? undefined : action => action.tool === "query");
  host.call("bash", "watch"); host.returned("bash", "watch");
  if (scenario !== "never read") host.read({ text: scenario === "partial" ? "# Safety" : undefined, truncated: scenario === "truncated", failed: scenario === "failed", session: scenario === "other session" ? "other-session" : undefined, agent: scenario === "other agent" ? "other-agent" : undefined });
  host.invoke("session_compact", {});
  const tool = scenario === "write" ? "execute" : scenario === "other tool" ? "bash" : "query";
  const blocked = host.call(tool, "watch:job:cmd:0", "watch", { command: "deploy", sql: "SELECT 1", readOnly: true });
  expect({ blocked, wakes: host.wakes.map(wake => ({ alert: wake.content.includes("The read gate blocked a background job"), policy: wake.content.includes(host.policy), options: wake.options })) }).toEqual({ blocked: true, wakes: [{ alert: true, policy: true, options: { deliverAs: "aside" } }] });
});

test("later reads do not exempt a still-foreground enclosing call after compaction", async () => {
  const host = await ompHost(undefined, action => action.tool === "query");
  host.call("eval", "foreground");
  host.read();
  host.invoke("session_compact", {});
  expect({ blocked: host.call("query", "nested-query", "foreground"), wakes: host.wakes }).toEqual({ blocked: true, wakes: [] });
});

test("a running job finishes named read-only actions under the rules it started with, and the session hears of each edit once", async () => {
  const host = await ompHost(undefined, action => action.tool === "query");
  host.call("bash", "early"); host.returned("bash", "early");
  host.read();
  host.call("bash", "job", undefined, { command: "watch" }); host.returned("bash", "job");
  host.change("Changed.\n");
  const edited = [host.call("query", "job:job:cmd:0", "job"), host.call("query", "job:job:cmd:1", "job"), host.wakes.length];
  const elsewhere = [host.call("bash", "job:job:cmd:2", "job", { command: "deploy" }), host.call("query", "early:job:cmd:0", "early"), host.call("query", "direct"), host.call("query", "x:job:cmd:0", "unknown")];
  host.call("bash", "late"); host.returned("bash", "late");
  const late = host.call("query", "late:job:cmd:0", "late");
  host.read(); host.invoke("session_compact", {});
  const compacted = [host.call("query", "job:job:cmd:3", "job"), host.call("query", "direct-2")];
  expect({ edited, elsewhere, late, compacted }).toEqual({ edited: [false, false, 1], elsewhere: [true, false, true, true], late: true, compacted: [false, true] });
  expect(host.wakes[0]!.content).toContain(`Job: bash watch\n- ${host.policy}\n`);
  expect(host.wakes[0]!.options).toEqual({ deliverAs: "aside" });
});

test("OMP wakes only for calls whose enclosing call has returned", async () => {
  const host = await ompHost();
  host.call("eval", "cell", undefined, { code: "loop()" });
  host.call("bash", "shell", "cell", { command: "watch" });
  const foreground = [host.call("bash", "direct", undefined, { command: "deploy" }), host.call("query", "cell-query", "cell"), host.call("query", "shell:cmd:0", "shell"), host.wakes.length];
  host.returned("eval", "cell");
  // The shell still waits, but the cell it reports to is a background job.
  const nested = [host.call("query", "shell:cmd:1", "shell"), host.wakes.length, host.wakes[0]?.content.includes("Job: eval loop()\n")];
  host.call("bash", "late");
  const detached = [host.call("query", "late:job:cmd:0", "late"), host.wakes.length];
  expect({ foreground, nested, detached }).toEqual({ foreground: [true, true, true, 0], nested: [true, 1, true], detached: [true, 2] });
});

test("OMP keeps the block when the wake fails and retries it on the next blocked call", async () => {
  let fail = true;
  const host = await ompHost(() => { if (fail) throw new Error("no session"); });
  host.call("bash", "job");
  host.returned("bash", "job");
  const failed = [host.call("query", "job:job:cmd:0", "job"), host.wakes.length];
  fail = false;
  expect([failed, host.call("query", "job:job:cmd:1", "job"), host.wakes.length]).toEqual([[true, 0], true, 1]);
});

test("OMP wakes the session when a broken gate declaration stops a background job", async () => {
  const host = await ompHost();
  host.read();
  host.call("bash", "job");
  host.returned("bash", "job");
  writeFileSync(join(host.policy, "../gates.json"), '{"requires": broken, "before": [{"tool":"query"}]}');
  const blocked = [host.call("query", "job:job:cmd:0", "job"), host.call("query", "job:job:cmd:1", "job")];
  expect([blocked, host.wakes.map(wake => wake.content.includes("gates.json: invalid JSON"))]).toEqual([[true, true], [true]]);
});

test("a rule:// read without its frontmatter counts; a cut, outdated or plain-path one does not", async () => {
  const f = fixture();
  const front = "---\nid: policy.md\ntags: [a]\n---\n\n";
  writeFileSync(f.policy, front + f.source);
  const handlers = new Map<string, unknown>();
  await omp({ on: (name: string, handler: unknown) => { handlers.set(name, handler); } }, { roots: [f.dir], stateDir: join(f.dir, "omp-state"), home: f.dir, placeholderKeyPath: f.placeholderKeyPath });
  const ctx = { cwd: f.dir, agent: { id: "parent" }, sessionManager: { getSessionId: () => "session" }, skills: [] };
  const invoke = (name: string, event: unknown) => { const handler = handlers.get(name); if (typeof handler !== "function") throw new Error("missing handler"); return handler(event, ctx); };
  const allowedAfter = (path: string, text: string) => {
    invoke("session_compact", {});
    invoke("tool_result", { toolName: "read", input: { path }, details: { resolvedPath: f.policy }, content: [{ type: "text", text }] });
    return invoke("tool_call", { toolName: "bash", input: f.action.input }) === undefined;
  };
  const served = f.source.trim();
  expect([
    allowedAfter("rule://policy", served),
    allowedAfter("rule://policy:raw", served),
    allowedAfter("rule://policy", served.replace("Preserve approval.", "")),
    allowedAfter("rule://policy", served.replace("Read the target.", "Read an older target.")),
    allowedAfter(f.policy, served),
    allowedAfter(f.policy, front + f.source),
  ]).toEqual([true, true, false, false, false, true]);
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

test("a requirement that can no longer be read stays unread", () => {
  const f = fixture();
  f.gate.observe(f.scope, f.delivery);
  const before = f.gate.check(f.scope, f.action).allowed;
  chmodSync(f.policy, 0o000);
  try {
    // Permission failures may occur while resolving the requirement or reading its body.
    expect([before, f.gate.check(f.scope, f.action).allowed]).toEqual([true, false]);
  } finally {
    chmodSync(f.policy, 0o600);
  }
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
  // Compaction forgets the skill; reopening it requires its private note again.
  engine.compact(f.scope);
  result.push(engine.check(f.scope, write).allowed);
  engine.observe(f.scope, { path: join(publicSkill, "SKILL.md"), text: skill, successful: true, complete: true, kind: "read" });
  result.push(engine.check(f.scope, write).allowed);
  expect(result).toEqual([true, false, true, true, true, false]);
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
  // A restart (each new factory call) forgets opened skills, so neither agent is held by one it has not reopened.
  expect(result).toEqual([false, true, false, false, true, false]);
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

test("Claude compaction and restart drop opened skills until they are reopened", () => {
  const f = fixture(), config = { roots: [f.dir], stateDir: join(f.dir, "claude-state"), harness: "claude" as const };
  const skill = join(f.dir, "SKILL.md"), body = "---\nname: sample\n---\n\n# Sample\nDo the task.\n";
  mkdirSync(join(f.dir, "local")); writeFileSync(skill, body); writeFileSync(join(f.dir, "local/instructions.md"), "private rule");
  const base = { session_id: "session", cwd: f.dir };
  const denied = () => JSON.stringify(handleHook({ ...base, hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "file" } }, config)).includes('"permissionDecision":"deny"');
  const open = () => handleHook({ ...base, hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: skill }, tool_response: { file: { content: body } } }, config);
  const result: boolean[] = [];
  for (const event of ["PreCompact", "SessionStart"]) {
    open(); result.push(denied());
    handleHook({ ...base, hook_event_name: event }, config); result.push(denied());
  }
  expect(result).toEqual([true, false, true, false]);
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
