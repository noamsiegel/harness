import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Env } from "../app/worker/index";
import { type AccessConfig, clearJwksCache } from "../app/worker/access";
import { addAnswer } from "../app/worker/store";
import { type FakeD1, type FakeR2, fakeD1, fakeR2 } from "./fakes";
import { AUD, makeSigner, TEAM } from "./jwt";

// The mutation runner selects an isolated Worker module at runtime.
const { handle } = await import(process.env.ARTIFACTS_TEST_WORKER ?? "../app/worker/index");
const tools = join(import.meta.dir, "..");
const signer = await makeSigner();
const client = "fabricated-client.access", secret = "fabricated-test-credential";
const id = "design-review";
const hash = (value: string) => new Bun.CryptoHasher("sha256").update(value).digest("hex");

type Hook = (request: Request, response: Response) => Promise<Response>;
type CliResult = { stdout: string; stderr: string; code: number };
type Command = (args: string[], env?: Record<string, string | undefined>) => Promise<CliResult>;
type Target = { url: string; state_dir: string; auth: { type: string } };
type Fixture = {
  dir: string; bundle: string; config: string; state: string; humanJwt: string;
  env: Env & { DB: FakeD1; FILES: FakeR2 }; access: AccessConfig;
  server: { stop(close?: boolean): void; url: URL };
  seen: { method: string; path: string; body?: string }[];
  definition: { id: string; kind: string; title: string; entry: string; allow: string[]; files: Record<string, object>; form: { fields: never[] } };
  target: Target; configure(target?: unknown, local?: string): void;
  cli: Command; remote: Command; digest(): Promise<string>; load(): Promise<CliResult>;
  setHook(hook?: Hook): void; stateFile(): string;
  raw(method: string, path: string, body?: unknown, token?: string): Promise<Response>;
};
async function fixture(run: (f: Fixture) => Promise<void>) {
  const f = await setup();
  try { await run(f); } finally { f.server.stop(true); f.env.DB.sqlite.close(); rmSync(f.dir, { recursive: true, force: true }); }
}
async function setup(): Promise<Fixture> {
  clearJwksCache();
  const dir = mkdtempSync(join(tmpdir(), "artifact-remote-"));
  const env = { DB: fakeD1(), FILES: fakeR2(), TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD,
    ADMINS: "admin@example.com", ALLOWED_DOMAINS: "example.com", SERVICE_TOKEN_ADMINS: client } satisfies Env;
  const access: AccessConfig = { teamDomain: TEAM, aud: AUD, allowedDomains: ["example.com"], serviceTokens: [client], fetchJwks: async () => signer.jwks };
  const seen: { method: string; path: string; body?: string }[] = [];
  let hook: Hook | undefined;
  const serviceJwt = await signer.token("", { sub: "", common_name: client, type: "app" });
  const humanJwt = await signer.token("admin@example.com");
  const raw = async (method: string, path: string, body?: unknown, token = humanJwt) => handle(new Request(`https://worker.test${path}`, {
    method, headers: { "Cf-Access-Jwt-Assertion": token, "X-Artifacts": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, access);
  const server = Bun.serve({ hostname: "localhost", port: 0, fetch: async (req) => {
    const path = new URL(req.url).pathname;
    const body = req.method === "GET" ? undefined : await req.clone().text();
    seen.push({ method: req.method, path, body });
    const service = req.headers.get("CF-Access-Client-Id") === client && req.headers.get("CF-Access-Client-Secret") === secret;
    const human = req.headers.get("cf-access-token") === humanJwt;
    if (!service && !human) return Response.json({ error: "Access refused" }, { status: 401 });
    const headers = new Headers(req.headers);
    headers.set("Cf-Access-Jwt-Assertion", service ? serviceJwt : humanJwt);
    const response = await handle(new Request(req, { headers }), env, access);
    return hook ? await hook(req, response) : response;
  } });
  const config = join(dir, "config.json"), bundle = join(dir, "bundle"), state = join(dir, "state");
  mkdirSync(join(bundle, "files"), { recursive: true });
  const definition = { id, kind: "document", title: "Fabricated review", entry: "index.html", allow: ["reviewer@example.com"], files: { "data.json": {} }, form: { fields: [] } };
  writeFileSync(join(bundle, "artifact.json"), JSON.stringify(definition));
  writeFileSync(join(bundle, "items.jsonl"), JSON.stringify({ key: "question", label: "Fabricated" }) + "\n");
  writeFileSync(join(bundle, "files/index.html"), "<!doctype html><title>Fabricated</title>");
  writeFileSync(join(bundle, "files/data.json"), '{"fabricated":1}');
  writeFileSync(join(dir, "map.json"), "{}");
  const target = { url: server.url.origin, state_dir: state, auth: { type: "service-token" } };
  const configure = (replacement: unknown = target, local = "http://localhost:5199") => writeFileSync(config, JSON.stringify({ url: local, targets: { deployed: replacement } }));
  configure();
  const cli = async (args: string[], extraEnv: Record<string, string | undefined> = {}) => {
    const child = Bun.spawn([process.execPath, process.env.ARTIFACTS_TEST_CLI ?? join(tools, "artifacts.ts"), ...args, "--config", config], {
      env: { ...process.env, CF_ACCESS_CLIENT_ID: client, CF_ACCESS_CLIENT_SECRET: secret, ...extraEnv }, stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, code };
  };
  const remote = (args: string[], extraEnv?: Record<string, string | undefined>) => cli([...args, "--target", "deployed"], extraEnv);
  const digest = async () => {
    const result = await remote(["digest", bundle]);
    expect(result.code, result.stderr).toBe(0); return JSON.parse(result.stdout).digest as string;
  };
  const load = async () => {
    const result = await remote(["load", bundle, "--approve", await digest()]);
    expect(result.code, result.stderr).toBe(0); return result;
  };
  const setHook = (value?: Hook) => { hook = value; };
  const stateFile = () => join(state, `${hash(`${server.url.origin}\0${id}`)}.json`);
  return { dir, env, access, raw, server, seen, bundle, config, state, definition, target, configure, cli, remote, digest, load, setHook, stateFile, humanJwt };
}

test("remote target selection is explicit, authenticated and HTTPS-only off loopback", async () => fixture(async (f) => {
  f.configure(f.target, "https://remote.example.com");
  expect((await f.cli(["status"])).code).toBe(1);
  expect((await f.cli(["status", "--target", "missing"])).code).toBe(1);
  f.configure({ ...f.target, url: "http://remote.example.com" });
  expect((await f.remote(["status"])).code).toBe(1);
  f.configure({ ...f.target, url: "https://user:password@remote.example.com" });
  expect((await f.remote(["status"])).code).toBe(1);
  f.configure({ url: f.server.url.origin });
  expect((await f.remote(["status"])).code).toBe(1);
  expect(f.seen).toEqual([]);
  f.configure();
  const missing = await f.remote(["status"], { CF_ACCESS_CLIENT_SECRET: undefined });
  expect(missing.code).toBe(1); expect(f.seen).toEqual([]);
  const status = await f.remote(["status"]);
  expect(status.code, status.stderr).toBe(0); expect(JSON.parse(status.stdout).artifacts).toEqual([]);
  expect(status.stdout + status.stderr).not.toContain(secret);
}));

test("service-token authorization is explicit and cannot submit reviewer answers", async () => fixture(async (f) => {
  await f.load();
  const jwt = await signer.token("", { sub: "", common_name: client, type: "app" });
  const unsignedIdentity = await f.raw("GET", "/api/artifacts", undefined, jwt);
  expect(unsignedIdentity.status).toBe(200);
  f.env.SERVICE_TOKEN_ADMINS = "";
  expect((await f.raw("POST", `/api/admin/a/${id}/loads`, f.definition, jwt)).status).toBe(403);
  f.env.SERVICE_TOKEN_ADMINS = client;
  expect((await f.raw("POST", `/api/a/${id}/items/question/answers`, {}, jwt)).status).toBe(403);
  const unknown = await signer.token("", { sub: "", common_name: "unknown.access", type: "app" });
  expect((await f.raw("GET", "/api/artifacts", undefined, unknown)).status).toBe(401);
  const forged = await makeSigner();
  expect((await f.raw("GET", "/api/artifacts", undefined, await forged.token("", { sub: "", common_name: client }))).status).toBe(401);
}));

test("cloudflared captures token output and errors without persisting credentials", async () => fixture(async (f) => {
  const bin = join(f.dir, "bin"); mkdirSync(bin);
  const command = join(bin, "cloudflared");
  writeFileSync(command, '#!/bin/sh\nprintf "%s\\n" "$*" > "$ARG_LOG"\nprintf "%s\\n" "$SYNTHETIC_TOKEN"\nprintf "%s\\n" "$SYNTHETIC_TOKEN" >&2\nexit "${TOKEN_EXIT:-0}"\n'); chmodSync(command, 0o700);
  f.configure({ ...f.target, auth: { type: "cloudflared" } });
  const vars = { PATH: `${bin}:${process.env.PATH}`, SYNTHETIC_TOKEN: f.humanJwt, ARG_LOG: join(f.dir, "args") };
  const status = await f.remote(["status"], vars);
  expect(status.code, status.stderr).toBe(0);
  expect(readFileSync(vars.ARG_LOG, "utf8").trim()).toBe(`access token -app=${f.server.url.origin}`);
  expect(status.stdout + status.stderr).not.toContain(f.humanJwt);
  const failure = await f.remote(["status"], { ...vars, TOKEN_EXIT: "1" });
  expect(failure.code).toBe(1); expect(failure.stdout + failure.stderr).not.toContain(f.humanJwt);
  expect(existsSync(f.state)).toBe(false);
}));

test("design approval binds target, definition and entry but allows same-ID data-only reloads", async () => fixture(async (f) => {
  const digest = await f.digest();
  expect((await f.remote(["load", f.bundle])).code).toBe(1);
  expect((await f.remote(["load", f.bundle, "--approve", "wrong"])).code).toBe(1);
  expect(f.seen).toEqual([]);
  const loaded = await f.load();
  expect(JSON.parse(loaded.stdout).url).toBe(`${f.server.url.origin}/a/${id}`);
  await addAnswer(f.env.DB, id, "question", "reviewer@example.com", "server-time", { choice: null, fields: {} });
  writeFileSync(join(f.bundle, "files/data.json"), '{"fabricated":2}');
  writeFileSync(join(f.bundle, "items.jsonl"), JSON.stringify({ key: "question", label: "New data" }) + "\n");
  expect(await f.digest()).toBe(digest);
  const reload = await f.remote(["load", f.bundle]); expect(reload.code, reload.stderr).toBe(0);
  const snapshots = readdirSync(join(f.state, "backups")); expect(snapshots.length).toBe(2);
  for (const name of snapshots) {
    const path = join(f.state, "backups", name);
    expect(JSON.parse(readFileSync(path, "utf8")).answers[0].email).toBe("reviewer@example.com");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  }
  expect(JSON.parse(readFileSync(f.stateFile(), "utf8")).pending).toBe(false);
  writeFileSync(join(f.bundle, "files/index.html"), "<!doctype html><title>Different design</title>");
  expect(await f.digest()).not.toBe(digest);
  expect((await f.remote(["load", f.bundle])).code).toBe(1);
  expect((await f.remote(["load", f.bundle, "--approve", digest])).code).toBe(1);
  await f.load();
  writeFileSync(join(f.bundle, "artifact.json"), JSON.stringify({ ...f.definition, title: "New design" }));
  expect((await f.remote(["load", f.bundle])).code).toBe(1);
  const currentDigest = await f.digest();
  f.configure({ ...f.target, url: "https://another.example.com" });
  expect(await f.digest()).not.toBe(currentDigest);
}));

test("remote pages cannot widen access or bypass approval using the development flag", async () => fixture(async (f) => {
  await f.load();
  const count = f.seen.filter((r) => r.path.endsWith("/loads")).length;
  writeFileSync(join(f.bundle, "artifact.json"), JSON.stringify({ ...f.definition, allow: ["reviewer@example.com", "another@example.com"] }));
  const widened = await f.remote(["load", f.bundle, "--approve", await f.digest()]);
  expect(widened.code).toBe(1); expect(widened.stderr).toContain("broaden");
  rmSync(f.stateFile());
  expect((await f.remote(["load", f.bundle, "--approve", await f.digest()])).code).toBe(1);
  writeFileSync(join(f.bundle, "artifact.json"), JSON.stringify({ ...f.definition, allow: undefined }));
  expect((await f.remote(["load", f.bundle, "--approve", await f.digest()])).code).toBe(1);
  writeFileSync(join(f.bundle, "artifact.json"), JSON.stringify(f.definition));
  expect((await f.remote(["load", f.bundle, "--dev-any-id", "--approve", await f.digest()])).code).toBe(1);
  expect(f.seen.filter((r) => r.path.endsWith("/loads")).length).toBe(count);
}));

test("export coverage and private backup writes gate reload, export, round reset and deletion", async () => fixture(async (f) => {
  await f.load();
  f.setHook(async (req, res) => {
    if (!new URL(req.url).pathname.endsWith("/exports")) return res;
    const value = await res.json(); value.export.sha256 = "invalid"; return Response.json(value);
  });
  const before = f.seen.filter((r) => r.path.endsWith("/loads") || r.path.endsWith("/rounds") || r.method === "DELETE").length;
  for (const args of [["load", f.bundle], ["new-round", id, "--confirm-round", id], ["teardown", id, "--retire-id", id],
    ["export", id, "--map", join(f.dir, "map.json"), "--out", join(f.dir, "mapped"), "--raw", join(f.dir, "raw")]]) {
    const result = await f.remote(args); expect(result.code).toBe(1); expect(result.stderr).toContain("coverage");
  }
  expect(f.seen.filter((r) => r.path.endsWith("/loads") || r.path.endsWith("/rounds") || r.method === "DELETE").length).toBe(before);
  f.setHook();
  const blocked = join(f.dir, "not-a-directory"); writeFileSync(blocked, "fixture");
  f.configure({ ...f.target, state_dir: blocked });
  expect((await f.remote(["teardown", id, "--retire-id", id])).code).toBe(1);
  expect(f.seen.some((r) => r.method === "DELETE")).toBe(false);
}));

for (const changed of ["answer", "comment", "round", "unconfirmed", "unavailable"] as const)
  test(`post-load ${changed} failure persists a block across CLI invocations`, async () => fixture(async (f) => {
    await f.load();
    let afterPublish = false;
    f.setHook(async (req, res) => {
      const path = new URL(req.url).pathname;
      if (path.endsWith("/publish")) {
        afterPublish = true;
        if (changed === "unconfirmed") return Response.json({ ok: true });
        if (changed === "answer") await addAnswer(f.env.DB, id, "question", "reviewer@example.com", "new-server-time", { choice: null, fields: {} });
      }
      if (afterPublish && path.endsWith("/exports")) {
        if (changed === "unavailable") return Response.json({ error: secret }, { status: 503 });
        const bundle = await res.json();
        if (changed === "round") bundle.current_round++;
        if (changed === "comment") bundle.comments.push({ id: 1, text: "Concurrent comment", round: 1 });
        bundle.export.sha256 = hash(JSON.stringify(bundle.comments.length ? { answers: bundle.answers, comments: bundle.comments } : bundle.answers));
        return Response.json(bundle);
      }
      return res;
    });
    const failed = await f.remote(["load", f.bundle]);
    expect(failed.code).toBe(1); expect(failed.stdout).toBe(""); expect(failed.stderr).not.toContain(secret);
    expect(JSON.parse(readFileSync(f.stateFile(), "utf8")).pending).toBe(true);
    f.setHook();
    const before = f.seen.length;
    expect((await f.remote(["load", f.bundle])).code).toBe(1); expect(f.seen.length).toBe(before);
  }));

test("round reset and teardown require explicit intent, exact backed-up exports and approval for revival", async () => fixture(async (f) => {
  await f.load();
  expect((await f.remote(["new-round", id])).code).toBe(1);
  expect((await f.remote(["teardown", id])).code).toBe(1);
  const round = await f.remote(["new-round", id, "--confirm-round", id]);
  expect(round.code, round.stderr).toBe(0); expect(JSON.parse(round.stdout).round).toBe(2);
  const request = f.seen.find((r) => r.path.endsWith("/rounds"))!;
  expect(JSON.parse(request.body!).export_id).toBeGreaterThan(0);
  const exported = await f.remote(["export", id, "--map", join(f.dir, "map.json"), "--out", join(f.dir, "answers"), "--raw", join(f.dir, "raw")]);
  expect(exported.code, exported.stderr).toBe(0); expect(statSync(join(f.dir, "raw")).mode & 0o777).toBe(0o600);
  const defaultRaw = await f.remote(["export", id, "--map", join(f.dir, "map.json"), "--out", join(f.dir, "answers")]);
  expect(defaultRaw.code, defaultRaw.stderr).toBe(0);
  expect(JSON.parse(defaultRaw.stdout).raw_out).toBe(join(f.dir, "answers.raw.json"));
  expect(JSON.parse(readFileSync(join(f.dir, "answers.raw.json"), "utf8")).export.id).toBeGreaterThan(0);
  const removed = await f.remote(["teardown", id, "--retire-id", id]); expect(removed.code, removed.stderr).toBe(0);
  expect(JSON.parse(removed.stdout).deleted.artifacts).toBe(1);
  expect((await f.remote(["load", f.bundle, "--revive"])).code).toBe(1);
  const revived = await f.remote(["load", f.bundle, "--revive", "--approve", await f.digest()]);
  expect(revived.code, revived.stderr).toBe(0);
  expect(JSON.parse(revived.stdout).url).toBe(`${f.server.url.origin}/a/${id}`);
}));

for (const operation of ["new-round", "teardown"] as const) for (const changed of ["answer", "comment"] as const)
  test(`${operation} refuses a stale backup even when another client exports the new ${changed}`, async () => fixture(async (f) => {
    await f.load();
    let raced = false;
    f.setHook(async (req, res) => {
      if (!raced && new URL(req.url).pathname.endsWith("/exports")) {
        raced = true;
        if (changed === "answer") await addAnswer(f.env.DB, id, "question", "reviewer@example.com", "concurrent-server-time", { choice: null, fields: {} });
        else expect((await f.raw("POST", `/api/a/${id}/document/comments`, {
          anchor: { type: "TextQuoteSelector", exact: "Fabricated", prefix: "", suffix: "", block: "notes" }, text: "Concurrent comment",
        })).status).toBe(201);
        expect((await f.raw("POST", `/api/admin/a/${id}/exports`)).status).toBe(200);
      }
      return res;
    });
    const flag = operation === "new-round" ? "--confirm-round" : "--retire-id";
    const result = await f.remote([operation, id, flag, id]); expect(result.code).toBe(1);
    expect((await f.raw("GET", `/api/a/${id}`)).status).toBe(200);
    const bundle = await (await f.raw("POST", `/api/admin/a/${id}/exports`)).json();
    expect(bundle.current_round).toBe(1); expect(bundle.answers.length + bundle.comments.length).toBe(1);
  }));

test("older Workers cannot silently ignore exact-export backup binding", async () => fixture(async (f) => {
  await f.load();
  f.setHook(async (req, res) => new URL(req.url).pathname === "/api/me" ? Response.json({ admin: true }) : res);
  for (const args of [["load", f.bundle], ["new-round", id, "--confirm-round", id], ["teardown", id, "--retire-id", id]]) {
    const result = await f.remote(args); expect(result.code).toBe(1); expect(result.stderr).toContain("capability");
  }
  expect(f.seen.some((r) => r.method === "DELETE" || r.path.endsWith("/rounds"))).toBe(false);
}));

test("design bytes changed during backup cannot enter the load", async () => fixture(async (f) => {
  await f.load();
  const starts = f.seen.filter((r) => r.path.endsWith("/loads")).length;
  f.setHook(async (req, res) => {
    if (new URL(req.url).pathname.endsWith("/exports")) writeFileSync(join(f.bundle, "files/index.html"), "<title>Changed during backup</title>");
    return res;
  });
  const result = await f.remote(["load", f.bundle]);
  expect(result.code).toBe(1); expect(result.stderr).toContain("changed during preflight");
  expect(f.seen.filter((r) => r.path.endsWith("/loads")).length).toBe(starts);
}));

test("revival without retained audience evidence is refused even with fresh design approval", async () => fixture(async (f) => {
  await f.load();
  expect((await f.remote(["teardown", id, "--retire-id", id])).code).toBe(0);
  rmSync(f.stateFile());
  const result = await f.remote(["load", f.bundle, "--revive", "--approve", await f.digest()]);
  expect(result.code).toBe(1); expect(result.stderr).toContain("previous audience");
}));

test("new deployed pages require an explicit narrow audience", async () => fixture(async (f) => {
  writeFileSync(join(f.bundle, "artifact.json"), JSON.stringify({ ...f.definition, allow: undefined }));
  const result = await f.remote(["load", f.bundle, "--approve", await f.digest()]);
  expect(result.code).toBe(1); expect(result.stderr).toContain("nonempty allow list");
  expect(f.seen.some((r) => r.path.endsWith("/loads"))).toBe(false);
}));

test("concurrent target operations cannot overwrite pending approval state", async () => fixture(async (f) => {
  await f.load();
  const entered = Promise.withResolvers<void>(), proceed = Promise.withResolvers<void>();
  let held = false;
  f.setHook(async (req, res) => {
    if (!held && new URL(req.url).pathname === "/api/me") {
      held = true; entered.resolve(); await proceed.promise;
    }
    return res;
  });
  const first = f.remote(["load", f.bundle]);
  await entered.promise;
  try {
    const competing = await f.remote(["load", f.bundle, "--approve", await f.digest()]);
    expect(competing.code).toBe(1); expect(competing.stderr).toContain("lock");
  } finally { proceed.resolve(); }
  const result = await first;
  expect(result.code, result.stderr).toBe(0);
  expect(readdirSync(f.state).some((name) => name.endsWith(".lock"))).toBe(false);
}));
