import { expect, test } from "bun:test";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const tools = join(import.meta.dir, "..");
test("document CLI stages its declared entry and exports comment JSONL with the mapped answers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifacts-document-cli-"));
  const writes: string[] = [];
  const artifact = { id: "synthetic-document", kind: "document", title: "Fabricated", entry: "index.html", form: { fields: [] } };
  const comments = [{ id: 2, key: null, email: "verified@example.com", created_at: "server-time", round: 1,
    anchor: { type: "TextQuoteSelector", exact: "Fake", prefix: "", suffix: "", block: "notes" }, text: "Fabricated comment" }];
  let exportedArtifact: Record<string, unknown> = artifact;
  let exportedComments = comments;
  const server = Bun.serve({ hostname: "localhost", port: 0, fetch: async (request) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") writes.push(path);
    if (path === "/api/artifacts") return Response.json({ artifacts: [{ id: artifact.id }], retired: [] });
    if (path.endsWith("/inventory")) return Response.json({ base: "", items: [] });
    if (path.endsWith("/exports")) return Response.json({ artifact: exportedArtifact, items: [], answers: [], comments: exportedComments, current_round: 1, export: { id: 1 } });
    if (path.endsWith("/loads")) return Response.json({ load: "00000000-0000-4000-8000-000000000007" }, { status: 201 });
    return Response.json({ ok: true });
  } });
  try {
    const config = join(dir, "config.json"), out = join(dir, "answers.jsonl"), map = join(dir, "map.json");
    writeFileSync(config, JSON.stringify({ url: server.url.origin }));
    writeFileSync(map, JSON.stringify({ answer: "$answer.fields" }));
    const cli = async (...args: string[]) => {
      const child = Bun.spawn(["bun", join(tools, "artifacts.ts"), ...args, "--config", config], {
        stdout: "pipe", stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      expect(code, stderr).toBe(0); return JSON.parse(stdout.trim());
    };
    const initial = join(dir, "initial");
    mkdirSync(join(initial, "files"), { recursive: true });
    writeFileSync(join(initial, "artifact.json"), JSON.stringify(artifact));
    writeFileSync(join(initial, "items.jsonl"), JSON.stringify({ key: "synthetic-key", label: "Synthetic question" }) + "\n");
    writeFileSync(join(initial, "files/index.html"), "<!doctype html><title>Fabricated</title>");
    await cli("load", initial);
    const prefix = "/api/admin/a/synthetic-document/loads/00000000-0000-4000-8000-000000000007";
    expect(writes).toEqual(["/api/admin/a/synthetic-document/loads", `${prefix}/files/index.html`, `${prefix}/items`, `${prefix}/publish`]);
    const bundle = join(dir, "bundle");
    mkdirSync(join(bundle, "files"), { recursive: true });
    writeFileSync(join(bundle, "artifact.json"), JSON.stringify({ ...artifact, files: { "data.json": {}, "private.txt": { private: true } } }));
    writeFileSync(join(bundle, "items.jsonl"), "");
    for (const name of ["index.html", "data.json", "private.txt"]) writeFileSync(join(bundle, "files", name), name === "data.json" ? '{"synthetic":true}' : "Synthetic file");
    writes.length = 0;
    await cli("load", bundle);
    expect(writes).toEqual(["/api/admin/a/synthetic-document/loads", `${prefix}/files/index.html`, `${prefix}/files/data.json`, `${prefix}/files/private.txt`, `${prefix}/publish`]);
    const exported = await cli("export", artifact.id, "--map", map, "--out", out);
    expect(exported.comments_out).toBe(`${out}.comments.jsonl`); expect(exported.comments).toBe(1);
    expect(readFileSync(exported.comments_out, "utf8")).toBe(JSON.stringify(comments[0]) + "\n");
    expect(statSync(exported.comments_out).mode & 0o777).toBe(0o600);
    exportedArtifact = { id: artifact.id, title: "Review after document", form: artifact.form };
    const retained = await cli("export", artifact.id, "--map", map, "--out", out);
    expect(retained.comments_out).toBe(`${out}.comments.jsonl`);
    expect(readFileSync(retained.comments_out, "utf8")).toBe(JSON.stringify(comments[0]) + "\n");
    exportedArtifact = artifact;
    exportedComments = [];
    const empty = await cli("export", artifact.id, "--map", map, "--out", out);
    expect(empty.comments_out).toBe(`${out}.comments.jsonl`);
    expect(readFileSync(empty.comments_out, "utf8")).toBe("");
  } finally { server.stop(true); rmSync(dir, { recursive: true, force: true }); }
});

// The existing CLI fixture exercises the actual subprocess against a loopback Worker contract.
async function exportFixture(run: (f: {
  dir: string; out: string; raw: string; map: string; bundle: Record<string, unknown>;
  writes: { method: string; body: unknown; backedUp: boolean }[];
  cli: (args: string[], preload?: string) => Promise<{ code: number; stdout: string; stderr: string }>;
}) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "artifacts-export-cli-"));
  const out = join(dir, "answers.jsonl"), raw = `${out}.raw.json`, map = join(dir, "map.json");
  const answers = [1, 2, 3].map(id => ({ id, round: id < 3 ? 1 : 2, item_key: "question",
    email: "reviewer@example.com", created_at: `synthetic-${id}`, body: { choice: null, fields: { text: `answer-${id}` } } }));
  const bundle = { artifact: { id: "synthetic-export", title: "Fabricated", form: { fields: [] } },
    items: [{ key: "question" }], answers, comments: [], current_round: 2,
    export: { id: 1, answers: 3, max_answer_id: 3, sha256: new Bun.CryptoHasher("sha256").update(JSON.stringify(answers)).digest("hex") } };
  const writes: { method: string; body: unknown; backedUp: boolean }[] = [];
  const server = Bun.serve({ hostname: "localhost", port: 0, fetch: async request => {
    if (request.method === "GET") return Response.json({ admin: true, capabilities: ["export-binding-v1"] });
    const backups = join(dir, ".artifacts-state/backups");
    const backedUp = existsSync(backups) && readdirSync(backups).some(file =>
      JSON.stringify(JSON.parse(readFileSync(join(backups, file), "utf8"))) === JSON.stringify(bundle));
    writes.push({ method: request.method, body: await request.json().catch(() => null), backedUp });
    return Response.json(request.method === "DELETE" ? { deleted: { artifacts: 1 } } : bundle);
  } });
  try {
    const config = join(dir, "config.json");
    writeFileSync(config, JSON.stringify({ url: server.url.origin }));
    writeFileSync(map, JSON.stringify({ id: "$answer_id", text: "$answer.fields.text" }));
    const cli = async (args: string[], preload?: string) => {
      const child = Bun.spawn([process.execPath, ...(preload ? ["--preload", preload] : []),
        process.env.ARTIFACTS_TEST_CLI ?? join(tools, "artifacts.ts"), ...args, "--config", config], { stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { code, stdout, stderr };
    };
    await run({ dir, out, raw, map, bundle, writes, cli });
  } finally { server.stop(true); rmSync(dir, { recursive: true, force: true }); }
}

test("export rejects every invalid map branch before recording an export, even without answers", async () => exportFixture(async f => {
  for (const empty of [false, true]) for (const template of [{ key: "$items.key" }, { $first: "not-an-array" }, { $first: ["literal", "$items.key"] }]) {
    if (empty) f.bundle.answers = [];
    writeFileSync(f.map, JSON.stringify(template));
    const result = await f.cli(["export", "synthetic-export", "--map", f.map, "--out", f.out]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/unknown template root|\$first takes an array/);
    expect(f.writes).toEqual([]);
  }
}));

test("default export saves every round and superseded answer before a mapped output failure", async () => exportFixture(async f => {
  mkdirSync(f.out);
  const result = await f.cli(["export", "synthetic-export", "--map", f.map, "--out", f.out]);
  expect(result.code).toBe(1);
  expect(existsSync(f.raw)).toBe(true);
  expect(JSON.parse(readFileSync(f.raw, "utf8"))).toEqual(f.bundle);
  expect(statSync(f.raw).mode & 0o777).toBe(0o600);
  expect(result.stderr).toContain(f.raw);
}));

test("default export reports its full raw backup while mapping only the latest current-round answer", async () => exportFixture(async f => {
  const result = await f.cli(["export", "synthetic-export", "--map", f.map, "--out", f.out]);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).raw_out).toBe(f.raw);
  expect(JSON.parse(readFileSync(f.raw, "utf8"))).toEqual(f.bundle);
  expect(readFileSync(f.out, "utf8")).toBe('{"id":3,"text":"answer-3"}\n');
}));

test("a partial raw write preserves the previous private backup and cleans its temporary file", async () => exportFixture(async f => {
  const previous = '{"previous":"complete backup"}';
  writeFileSync(f.raw, previous, { mode: 0o600 });
  const preload = join(f.dir, "disk-full.ts");
  writeFileSync(preload, `import { mock } from "bun:test";
import * as fs from "node:fs";
const write = fs.writeFileSync;
mock.module("node:fs", () => ({ ...fs, writeFileSync(path, text, ...args) {
  if (typeof text === "string" && text.includes('"export"')) {
    write(path, "partial", ...args); throw new Error("synthetic disk full");
  }
  return write(path, text, ...args);
} }));`);
  const result = await f.cli(["export", "synthetic-export", "--map", f.map, "--out", f.out, "--raw", f.raw], preload);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("synthetic disk full");
  expect(readFileSync(f.raw, "utf8")).toBe(previous);
  expect(existsSync(f.out)).toBe(false);
  expect(readdirSync(f.dir).filter(name => name.includes(".tmp-"))).toEqual([]);
}));

test("raw output cannot alias either mapped output before the export is recorded", async () => exportFixture(async f => {
  for (const raw of [f.out, `${f.out}.comments.jsonl`]) {
    const result = await f.cli(["export", "synthetic-export", "--map", f.map, "--out", f.out, "--raw", raw]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("distinct");
    expect(f.writes).toEqual([]);
  }
}));

for (const operation of ["new-round", "teardown"] as const) {
  const args = operation === "teardown" ? ["teardown", "synthetic-export", "--retire-id", "synthetic-export"] : ["new-round", "synthetic-export"];
  test(`local ${operation} binds a fresh export only after verifying its full bundle on disk`, async () => exportFixture(async f => {
    const result = await f.cli(args);
    expect(result.code, result.stderr).toBe(0);
    expect(f.writes).toEqual([
      { method: "POST", body: null, backedUp: false },
      { method: operation === "teardown" ? "DELETE" : "POST", body: { export_id: 1 }, backedUp: true },
    ]);
  }));

  test(`local ${operation} refuses mutation when its backup cannot be saved`, async () => exportFixture(async f => {
    writeFileSync(join(f.dir, ".artifacts-state"), "not a directory");
    const result = await f.cli(args);
    expect(result.code).toBe(1);
    expect(f.writes.filter(write => write.method === "DELETE" || write.body !== null)).toEqual([]);
  }));
}

test("atomic exports sync private bytes before replacement and sync the containing directory", async () => exportFixture(async f => {
  const trace = join(f.dir, "writes.json"), preload = join(f.dir, "trace-writes.ts");
  writeFileSync(preload, `import { mock } from "bun:test";
import * as fs from "node:fs";
const events = [], paths = new Map();
const { openSync, fsyncSync, renameSync, statSync, writeFileSync } = fs;
mock.module("node:fs", () => ({ ...fs,
  openSync(path, ...args) { const fd = openSync(path, ...args); paths.set(fd, path); return fd; },
  fsyncSync(fd) { events.push(["sync", paths.get(fd)]); return fsyncSync(fd); },
  renameSync(from, to) { events.push(["rename", from, to, statSync(from).mode & 511]); return renameSync(from, to); },
}));
process.on("exit", () => writeFileSync(${JSON.stringify(trace)}, JSON.stringify(events)));`);
  const result = await f.cli(["export", "synthetic-export", "--map", f.map, "--out", f.out], preload);
  expect(result.code, result.stderr).toBe(0);
  const events = JSON.parse(readFileSync(trace, "utf8")) as unknown[][];
  for (const destination of [f.raw, f.out]) {
    const index = events.findIndex(event => event[0] === "rename" && event[2] === destination);
    expect(index).toBeGreaterThan(0);
    const temporary = events[index][1] as string;
    expect(temporary.startsWith(`${f.dir}/.`)).toBe(true);
    expect(events[index - 1]).toEqual(["sync", temporary]);
    expect(events[index]).toEqual(["rename", temporary, destination, 0o600]);
    expect(events[index + 1]).toEqual(["sync", f.dir]);
  }
}));

test("a directory symlink cannot let mapped output overwrite the raw bundle", async () => exportFixture(async f => {
  const alias = join(f.dir, "alias");
  symlinkSync(f.dir, alias, "dir");
  const result = await f.cli(["export", "synthetic-export", "--map", f.map, "--out", f.out, "--raw", join(alias, "answers.jsonl")]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("distinct");
  expect(f.writes).toEqual([]);
}));
