import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { handle, type Env } from "../app/worker/index";
import { activeFilesPrefix, getItem, itemInventory, listItems, publishLoad, stageItems, startLoad } from "../app/worker/store";
import { fakeD1, fakeR2, type FakeD1, type FakeR2 } from "./fakes";
import { AUD, makeSigner } from "./jwt";
import { type Item, validateDefinition } from "../app/worker/definition";

const tools = join(import.meta.dir, "..");
const def = validateDefinition({ id: "synthetic-write-budget", title: "Synthetic", form: { fields: [{ key: "note", type: "textarea", required: true }] } });
const values: Item[] = [{ key: "one", title: "One" }, { key: "two", title: "Two" }, { key: "three", title: "Three" }];
const signer = await makeSigner();
const token = await signer.token("admin@example.com", { iss: "https://d1-writes.cloudflareaccess.com" });
const access = { teamDomain: "https://d1-writes.cloudflareaccess.com", aud: AUD, allowedDomains: ["example.com"], fetchJwks: async () => signer.jwks };

async function cli(dir: string, config: string, ...args: string[]) {
  const child = Bun.spawn(["bun", join(tools, "artifacts.ts"), "load", dir, "--config", config, ...args], { stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, stdout, stderr };
}

for (const [name, count, allowance, passes] of [
  ["under budget passes", 3333, undefined, true],
  ["over budget refuses before uploading", 3334, undefined, false],
  ["allow-writes too small refuses", 3334, "20003", false],
  ["allow-writes enough passes", 3334, "20004", true],
] as const) test(name, async () => {
  const dir = mkdtempSync(join(tmpdir(), "artifacts-budget-"));
  let writes = 0;
  const server = Bun.serve({ hostname: "localhost", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") writes++;
    if (path === "/api/artifacts") return Response.json({ artifacts: [], retired: [] });
    if (path.endsWith("/inventory")) return Response.json({ base: "", items: [] });
    if (path.endsWith("/loads")) return Response.json({ load: "00000000-0000-4000-8000-000000000007" });
    return Response.json({ ok: true });
  } });
  try {
    const config = join(dir, "config.json");
    writeFileSync(config, JSON.stringify({ url: server.url.origin }));
    writeFileSync(join(dir, "artifact.json"), JSON.stringify(def));
    writeFileSync(join(dir, "items.jsonl"), Array.from({ length: count }, (_, i) => JSON.stringify({ key: `key-${i}`, title: "Synthetic" })).join("\n"));
    const result = await cli(dir, config, ...(allowance ? ["--allow-writes", allowance] : []));
    expect(result.stderr).toContain(`estimated D1 rows written: ${count * 6}`);
    expect(result.code, result.stderr).toBe(passes ? 0 : 1);
    if (passes) expect(writes).toBeGreaterThan(0);
    else { expect(writes).toBe(0); expect(result.stderr).toContain("decision units, not data rows"); }
  } finally { server.stop(true); rmSync(dir, { recursive: true, force: true }); }
});

describe("changed-items-only CLI and Worker", () => {
  let dir: string, config: string;
  let env: Env & { DB: FakeD1; FILES: FakeR2 };
  let server: Bun.Server<undefined>;
  let staged: number[];
  const bundle = (items: Item[]) => writeFileSync(join(dir, "items.jsonl"), items.map(item => JSON.stringify(item)).join("\n"));
  const load = async (items = values) => {
    bundle(items);
    const result = await cli(dir, config);
    expect(result.code, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  };
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "artifacts-delta-"));
    config = join(dir, "config.json");
    env = { DB: fakeD1(), FILES: fakeR2(), TEAM_DOMAIN: access.teamDomain, ACCESS_AUD: AUD, ALLOWED_DOMAINS: "example.com", ADMINS: "admin@example.com" };
    staged = [];
    server = Bun.serve({ hostname: "localhost", port: 0, async fetch(request) {
      if (request.method === "PUT" && new URL(request.url).pathname.endsWith("/items")) staged.push((await request.clone().json() as { items: unknown[] }).items.length);
      request.headers.set("Cf-Access-Jwt-Assertion", token);
      return handle(request, env, access);
    } });
    writeFileSync(config, JSON.stringify({ url: server.url.origin }));
    writeFileSync(join(dir, "artifact.json"), JSON.stringify(def));
    await load();
    staged = [];
    env.DB.sqlite.exec("CREATE TABLE item_updates (key TEXT); CREATE TRIGGER watch_items AFTER UPDATE ON items BEGIN INSERT INTO item_updates VALUES (NEW.key); END;");
  });
  afterEach(() => { server.stop(true); env.DB.sqlite.close(); rmSync(dir, { recursive: true, force: true }); });

  test("identical reload stages zero and leaves item membership and bodies untouched", async () => {
    const before = await listItems(env.DB, def.id);
    const changes = env.DB.sqlite.query("SELECT total_changes() AS n").get() as { n: number };
    const result = await load();
    const after = env.DB.sqlite.query("SELECT total_changes() AS n").get() as { n: number };
    expect(staged).toEqual([]);
    expect(result.staged_items).toBe(0);
    expect(await listItems(env.DB, def.id)).toEqual(before);
    expect(env.DB.sqlite.query("SELECT * FROM item_updates").all()).toEqual([]);
    expect(after.n - changes.n).toBe(4); // load insert, transaction fence, definition, publication timestamp
  });
  test("one changed body stages one item at its original position", async () => {
    await load([values[0], { ...values[1], title: "Changed" }, values[2]]);
    expect(staged).toEqual([1]);
    expect((await listItems(env.DB, def.id)).map(item => item.title)).toEqual(["One", "Changed", "Three"]);
    expect(env.DB.sqlite.query("SELECT * FROM item_updates").all()).toEqual([{ key: "two" }]);
  });
  test("removed keys leave membership, new keys appear, and reordering preserves bodies", async () => {
    await load([values[2], { key: "new", title: "New" }, values[0]]);
    expect(staged).toEqual([1]);
    expect((await listItems(env.DB, def.id)).map(item => item.key)).toEqual(["three", "new", "one"]);
    expect((await getItem(env.DB, def.id, "two"))?.on_page).toBe(false);
  });
  test("answers to unchanged keys keep working and history stays intact", async () => {
    const save = () => fetch(`${server.url.origin}/api/a/${def.id}/items/one/answers`, { method: "POST", headers: { "X-Artifacts": "1", "Content-Type": "application/json" }, body: JSON.stringify({ choice: null, fields: { note: "Saved" } }) });
    expect((await save()).status).toBe(201);
    const before = env.DB.sqlite.query("SELECT * FROM answers").all();
    await load();
    expect(env.DB.sqlite.query("SELECT * FROM answers").all()).toEqual(before);
    expect((await save()).status).toBe(201);
    const mine = await fetch(`${server.url.origin}/api/a/${def.id}/items/one`).then(response => response.json()) as { mine: { body: { fields: { note: string } } } };
    expect(mine.mine.body.fields.note).toBe("Saved");
  });
  test("a publication after inventory rejects a stale delta without swapping files or membership", async () => {
    const inventory = await itemInventory(env.DB, def.id);
    await load(values.map(item => ({ ...item, title: "Updated" })));
    const loadId = await startLoad(env.DB, def, "admin@example.com", "2026-12-02");
    const prefix = await activeFilesPrefix(env.DB, def.id);
    await expect(publishLoad(env.DB, env.FILES, def.id, loadId, 3, "2026-12-02", { keys: values.map(item => item.key), base: inventory.base })).rejects.toThrow();
    expect(await activeFilesPrefix(env.DB, def.id)).toBe(prefix);
    expect((await listItems(env.DB, def.id)).map(item => item.title)).toEqual(["Updated", "Updated", "Updated"]);
  });
  test("legacy full-stage reload does not rewrite identical published item bodies", async () => {
    const loadId = await startLoad(env.DB, def, "admin@example.com", "2026-12-02");
    await stageItems(env.DB, def.id, loadId, values);
    await publishLoad(env.DB, env.FILES, def.id, loadId, values.length, "2026-12-02");
    expect(env.DB.sqlite.query("SELECT * FROM item_updates").all()).toEqual([]);
    expect((await listItems(env.DB, def.id)).map(item => item.key)).toEqual(["one", "two", "three"]);
  });
  test("a changed definition still validates reused item bodies before publication", async () => {
    const inventory = await itemInventory(env.DB, def.id);
    const next = validateDefinition({ id: def.id, title: "Document", kind: "document", entry: "index.html" });
    const loadId = await startLoad(env.DB, next, "admin@example.com", "2026-12-02");
    await env.FILES.put(`a/${def.id}/l${loadId}/files/index.html`, "synthetic");
    const prefix = await activeFilesPrefix(env.DB, def.id);
    await expect(publishLoad(env.DB, env.FILES, def.id, loadId, 3, "2026-12-02", { keys: values.map(item => item.key), base: inventory.base })).rejects.toThrow("label");
    expect(await activeFilesPrefix(env.DB, def.id)).toBe(prefix);
  });
  test("unchanged items still require all their source uploads before publish", async () => {
    const loadId = await startLoad(env.DB, def, "admin@example.com", "2026-12-02");
    await stageItems(env.DB, def.id, loadId, [{ ...values[0], sources: [{ file: "evidence.pdf" }] }]);
    await env.FILES.put(`a/${def.id}/l${loadId}/files/evidence.pdf`, "synthetic");
    await publishLoad(env.DB, env.FILES, def.id, loadId, 1, "2026-12-02");
    const inventory = await itemInventory(env.DB, def.id);
    const next = await startLoad(env.DB, def, "admin@example.com", "2026-12-02");
    await expect(publishLoad(env.DB, env.FILES, def.id, next, 1, "2026-12-02", { keys: ["one"], base: inventory.base })).rejects.toThrow("missing sources");
  });
});
