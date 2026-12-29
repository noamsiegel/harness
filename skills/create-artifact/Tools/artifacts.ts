#!/usr/bin/env bun
// Local and explicitly named deployed artifact targets, review rounds, and private exports.
// Data moves between this machine and the Worker directly; it never passes through an agent tool call.
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type ExportBundle, mapAnswers, validateTemplate } from "./lib/export-map";
import { answerFlags, ARTIFACT_ID, EPHEMERAL_ARTIFACT_ID, FILE_NAME, isObject, itemFlags, type Definition, type Item, validateDefinition, validateItem } from "./app/worker/definition";
import { configUrl, requireLocalUrl } from "./app/dev/port";
import { runReviewCli } from "./review-outbox";

const HELP = `artifacts - local and deployed review pages (Worker + D1 + R2)

Usage: bun artifacts.ts <command> [options]

Commands:
  digest DIR                        Print the target-bound artifact/entry design digest for human approval.
  load DIR [--revive]               Upload DIR/artifact.json, DIR/items.jsonl, the document entry,
                                    manifested data files and item sources (from DIR/files/<name>, or DIR/files.json
                                    {"<name>": "s3://bucket/key"} fetched with your AWS credentials).
                                    --revive restores a torn-down ID at its original link.
                                    New IDs must name a purpose, not a date or round.
                                    --dev-any-id (localhost only; shots) skips that naming check.
                                    Prints keys x 6 estimated D1 writes; refuses above 20,000.
                                    --allow-writes N explicitly approves a larger estimate.
  merge --out DIR IN_DIR IN_DIR...   Combine prepared bundles locally (at least two); refuse existing
                                    output, differing definitions, duplicate keys or conflicting files.
  status                            List artifacts with item, answer and export counts (admin).
  export ID --map FILE --out FILE [--all] [--raw FILE]
                                    Validate --map, then atomically save the full bundle to --raw or
                                    OUT.raw.json before writing mapped JSONL (see lib/export-map.ts).
                                    Default JSONL: latest answer per reviewer in the current round.
                                    --all keeps every round and superseded answer in JSONL too.
  new-round ID [--confirm-round ID]  Start fresh answers after saving a verified private backup.
                                    Remote targets also require explicit --confirm-round ID.
  teardown ID --retire-id ID         Save a verified private backup, then delete this page's D1/R2 data.
                                    For content refresh, load the same ID; for fresh answers, new-round.
                                    Restore a deleted page later with load DIR --revive.
  review take                       Atomically take the oldest .review/outbox batch in the current project.
  review restore ID                 Restore a taken batch after failed delivery.
  review done ID --item N1=applied|declined|needs-evidence[:reason] ...
                                    Record each submitted note's disposition (reason up to 2000 characters).
  review status                     List batches and missing dispositions; exits 1 while incomplete.
Options:
  --config FILE   Config (default: $ARTIFACTS_CONFIG or app/dev/app.json).
  --target NAME   Explicit deployed target from config.targets; omission always means local.
  --approve HASH Exact digest approved through the host's approval prompt or explicit chat reply.
                 Fresh approval is required for first load, design changes and revival.
  -h, --help      Show this help.

Identity: local development uses its Access stub; named targets use configured Access authentication.
Infrastructure deployment and access-policy changes belong to a separate publisher.
`;

type AppConfig = { url: string; target?: string; stateDir?: string; auth?: { type: "cloudflared" } |
  { type: "service-token"; client_id_env?: string; client_secret_env?: string } };
type ApprovalState = { digest: string; pending: boolean; allow: string[] | null };

const TOOLS = import.meta.dir;
const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  html: "text/html",
  htm: "text/html",
  txt: "text/plain",
  json: "application/json",
};

function die(msg: string): never {
  throw new Error(msg);
}

async function withTargetLock<T>(cfg: AppConfig, id: string, operation: () => Promise<T>) {
  if (!cfg.target) return operation();
  mkdirSync(cfg.stateDir!, { recursive: true, mode: 0o700 });
  const path = `${statePath(cfg, id)}.lock`;
  let descriptor: number;
  try {
    descriptor = openSync(path, "wx", 0o600);
  } catch (error) {
    if (isObject(error) && error.code === "EEXIST")
      throw new Error(`another operation holds the target/artifact lock: ${path}; after a crash, investigate its owner and pending state before removing only this lock`);
    throw error;
  }
  try {
    writeFileSync(descriptor, JSON.stringify({ pid: process.pid, artifact: id }), { flush: true });
    return await operation();
  } finally {
    closeSync(descriptor);
    rmSync(path);
  }
}

function loadConfig(path?: string, target?: string): AppConfig {
  const p = resolve(path ?? process.env.ARTIFACTS_CONFIG ?? join(TOOLS, "app/dev/app.json"));
  if (!existsSync(p)) die(`no app config at ${p}; see Tools/README.md`);
  const cfg = JSON.parse(readFileSync(p, "utf8"));
  if (!target) return { url: requireLocalUrl(configUrl(p, cfg.url)), stateDir: resolve(dirname(p), ".artifacts-state") };
  const selected = cfg.targets?.[target];
  if (!Object.hasOwn(cfg.targets ?? {}, target) || !isObject(selected) || typeof selected.url !== "string")
    die("--target must name a configured target");
  const url = new URL(selected.url);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
    die("target URL must be an HTTPS origin (HTTP loopback is permitted for isolated tests)");
  if (!isObject(selected.auth) || !["cloudflared", "service-token"].includes(String(selected.auth.type)))
    die("target requires explicit cloudflared or service-token authentication");
  if (selected.auth.type === "service-token") for (const key of ["client_id_env", "client_secret_env"]) {
    if (selected.auth[key] !== undefined && (typeof selected.auth[key] !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(selected.auth[key] as string)))
      die("service-token credentials must name environment variables, never contain credential values");
  }
  if (selected.state_dir !== undefined && typeof selected.state_dir !== "string") die("state_dir must be a private directory path");
  return { url: url.origin, target, stateDir: resolve(dirname(p), selected.state_dir as string ?? ".artifacts-state"),
    auth: selected.auth as AppConfig["auth"] };
}

const sha256 = (data: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(data).digest("hex");

// Versioned, length-framed bytes bind approval to the exact target, definition and entry.
function designDigest(cfg: AppConfig, dir: string, def: Definition, definition = readFileSync(join(dir, "artifact.json")),
  entry = def.kind === "document" ? readFileSync(join(dir, "files", def.entry!)) : undefined): string {
  const hash = new Bun.CryptoHasher("sha256").update("artifact-design-v1");
  const parts = [Buffer.from(cfg.url), Buffer.from(def.id), definition];
  if (entry) parts.push(Buffer.from(def.entry!), entry);
  for (const part of parts) hash.update(`${part.byteLength}:`).update(part);
  return hash.digest("hex");
}

function statePath(cfg: AppConfig, id: string): string {
  return join(cfg.stateDir!, `${sha256(`${cfg.url}\0${id}`)}.json`);
}

function readState(cfg: AppConfig, id: string): ApprovalState | undefined {
  const path = statePath(cfg, id);
  if (!existsSync(path)) return;
  const state = JSON.parse(readFileSync(path, "utf8"));
  if (!isObject(state) || typeof state.digest !== "string" || typeof state.pending !== "boolean" ||
      !(state.allow === null || Array.isArray(state.allow) && state.allow.every((email) => typeof email === "string")))
    throw new Error("invalid approval state; obtain a fresh design approval after investigating the private state");
  return state as ApprovalState;
}

function saveState(cfg: AppConfig, id: string, state: ApprovalState) {
  const path = statePath(cfg, id);
  const temp = `${path}.tmp-${crypto.randomUUID()}`;
  writePrivate(temp, JSON.stringify(state));
  renameSync(temp, path);
}

function noBroaderAudience(before: string[] | null, after: string[] | undefined) {
  if (before?.length && (!after?.length || after.some((email) => !before.includes(email))))
    throw new Error("load would broaden artifact access; keep or narrow the existing allow list");
}

function verifyBundle(value: unknown, id: string): ExportBundle {
  if (!isObject(value) || !isObject(value.artifact) || value.artifact.id !== id || !Array.isArray(value.items) ||
      !Array.isArray(value.answers) || !Array.isArray(value.comments) || !Number.isSafeInteger(value.current_round) ||
      Number(value.current_round) < 1 || !isObject(value.export))
    throw new Error("export coverage is incomplete");
  const bundle = value as ExportBundle;
  const record = bundle.export;
  const covered = bundle.comments!.length ? { answers: bundle.answers, comments: bundle.comments } : bundle.answers;
  if (!Number.isSafeInteger(record.id) || record.id < 1 || record.answers !== bundle.answers.length ||
      record.max_answer_id !== bundle.answers.reduce((max, answer) => Math.max(max, answer.id), 0) ||
      record.sha256 !== sha256(JSON.stringify(covered)))
    throw new Error("export coverage mismatch");
  return bundle;
}

function fingerprint(bundle: ExportBundle): string {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) :
    isObject(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
  const rows = (values: unknown[]) => values.map((value) => JSON.stringify(canonical(value))).sort();
  return JSON.stringify([bundle.current_round, rows(bundle.answers), rows(bundle.comments!)]);
}

async function backup(cfg: AppConfig, id: string, phase: string): Promise<ExportBundle> {
  const identity = await call(cfg, "GET", "/api/me");
  if (!isObject(identity) || identity.admin !== true || !Array.isArray(identity.capabilities) ||
      !identity.capabilities.includes("export-binding-v1"))
    throw new Error("Worker lacks verified export-binding capability; deploy the matching Worker before this operation");
  const bundle = verifyBundle(await call(cfg, "POST", `/api/admin/a/${id}/exports`), id);
  const directory = join(cfg.stateDir!, "backups");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `${id}-${phase}-${crypto.randomUUID()}.json`);
  writePrivate(path, JSON.stringify(bundle));
  verifyBundle(JSON.parse(readFileSync(path, "utf8")), id);
  console.error(`Verified private backup: ${path}`);
  return bundle;
}

let cachedHeaders: Record<string, string> | undefined;
async function authHeaders(cfg: AppConfig): Promise<Record<string, string>> {
  if (!cfg.target) return {};
  if (cachedHeaders) return cachedHeaders;
  if (cfg.auth!.type === "service-token") {
    const id = process.env[cfg.auth!.client_id_env ?? "CF_ACCESS_CLIENT_ID"];
    const secret = process.env[cfg.auth!.client_secret_env ?? "CF_ACCESS_CLIENT_SECRET"];
    if (!id || !secret || /[\r\n]/.test(id + secret)) throw new Error("service-token environment credentials are missing or invalid");
    return cachedHeaders = { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret };
  }
  // Capture both streams: a credential-producing command must never inherit output.
  const child = Bun.spawn(["cloudflared", "access", "token", `-app=${cfg.url}`], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const [out, , code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  const token = out.trim();
  if (code !== 0 || !/^ey[A-Za-z0-9_.-]+$/.test(token))
    throw new Error("cloudflared Access token unavailable; sign in with cloudflared access login separately, then retry");
  return cachedHeaders = { "cf-access-token": token };
}

async function run(cmd: string[], opts: { quiet?: boolean; cwd?: string } = {}): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(cmd, { cwd: opts.cwd, stdout: "pipe", stderr: opts.quiet ? "pipe" : "inherit", stdin: "inherit" });
  const out = await new Response(p.stdout).text();
  return { code: await p.exited, out: out.trim() };
}

async function call(cfg: AppConfig, method: string, path: string, body?: BodyInit, type = "application/json"): Promise<unknown> {
  const headers: Record<string, string> = { ...await authHeaders(cfg) };
  if (method !== "GET") Object.assign(headers, { "X-Artifacts": "1", "Content-Type": type });
  const res = await fetch(new URL(path, cfg.url), { method, headers, body, redirect: "manual" });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path}: HTTP ${res.status}, non-JSON response (is the Access token valid?)`);
  }
  if (!res.ok) {
    // A remote response can reflect credentials or private data. Report status only.
    const err = cfg.target ? "remote operation refused" : typeof parsed === "object" && parsed !== null && "error" in parsed ? parsed.error : text;
    throw new Error(`${method} ${path}: HTTP ${res.status}: ${String(err)}`);
  }
  return parsed;
}

function readJsonl(path: string): unknown[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch {
        die(`${path}:${i + 1}: invalid JSON`);
      }
    });
}

let awsIdentityShown = false;
async function fetchS3(uri: string, dest: string): Promise<void> {
  if (!awsIdentityShown) {
    const who = await run(["aws", "sts", "get-caller-identity", "--query", "Arn", "--output", "text"], { quiet: true });
    if (who.code !== 0) throw new Error("aws sts get-caller-identity failed; sign in to AWS first");
    console.error(`artifacts: reading S3 as ${who.out}${process.env.AWS_PROFILE ? ` (AWS_PROFILE=${process.env.AWS_PROFILE})` : ""}`);
    awsIdentityShown = true;
  }
  const cp = await run(["aws", "s3", "cp", "--only-show-errors", uri, dest], { quiet: true });
  if (cp.code !== 0) throw new Error(`aws s3 cp ${uri} failed`);
}

// staged insert, items publish copy, staged delete: each writes a row and its PK index.
const ROWS_PER_KEY = 6;

async function load(cfg: AppConfig, dir: string, revive: boolean, devAnyId = false, allowWrites?: string, approved?: string) {
  const definition = readFileSync(join(dir, "artifact.json"));
  const def = validateDefinition(JSON.parse(definition.toString("utf8")));
  const entry = cfg.target && def.kind === "document" ? readFileSync(join(dir, "files", def.entry!)) : undefined;
  const items: Item[] = readJsonl(join(dir, "items.jsonl")).map((it) => validateItem(it, def));
  const keys = new Set<string>();
  for (const it of items) {
    if (keys.has(it.key)) die(`duplicate item key ${it.key}`);
    keys.add(it.key);
  }
  const estimatedRows = keys.size * ROWS_PER_KEY;
  console.error(`Load preflight: ${keys.size} declared answer keys; estimated D1 rows written: ${estimatedRows} (conservative full-load estimate).`);
  const budget = allowWrites === undefined ? 20_000 : Number(allowWrites);
  if (!Number.isSafeInteger(budget) || budget < 0) die("--allow-writes must be a nonnegative safe integer");
  if (estimatedRows > budget)
    die(`load would exceed the ${budget} D1 row-write budget; answer keys are decision units, not data rows. Reduce keys by grouping decisions or chunking per-row answers; otherwise explicitly approve --allow-writes ${estimatedRows}`);
  const names = [...new Set([...(def.kind === "document" ? [def.entry!, ...Object.keys(def.files ?? {})] : []), ...items.flatMap((it) => (it.sources ?? []).map((s) => s.file))])];
  const remote: Record<string, string> = existsSync(join(dir, "files.json")) ? JSON.parse(readFileSync(join(dir, "files.json"), "utf8")) : {};
  for (const n of names) {
    const ext = n.split(".").pop()!.toLowerCase();
    if (!CONTENT_TYPES[ext]) die(`source ${n}: unsupported extension`);
    if (!existsSync(join(dir, "files", n)) && !remote[n]?.startsWith("s3://")) die(`source ${n}: not in files/ or files.json`);
  }
  return withTargetLock(cfg, def.id, async () => {
    const digest = cfg.target ? designDigest(cfg, dir, def, definition, entry) : undefined;
    const previous = cfg.target ? readState(cfg, def.id) : undefined;
    if (cfg.target && (revive || !previous || previous.pending || previous.digest !== digest) && approved !== digest)
      die(`production load requires design approval of artifact-design-v1 ${digest}; show the reviewed screenshots and exact digest, then pass --approve DIGEST only after the user's host prompt or chat approval`);
    if (cfg.target && approved !== undefined && approved !== digest) die("--approve does not match the current target and design bytes");

    // Naming is about shared links: only a localhost dev server (shots) may load any id, and only when asked.
    const local = !cfg.target && devAnyId && new URL(cfg.url).hostname === "localhost";
    if (devAnyId && !local) die("--dev-any-id is only for an unnamed localhost dev server");
    const status = await call(cfg, "GET", "/api/artifacts") as { artifacts: { id: string }[]; retired: string[] };
    const live = status.artifacts.some((artifact) => artifact.id === def.id);
    if (cfg.target && !live && approved !== digest) die("a new or revived page requires fresh design approval");
    if (cfg.target && !live && !def.allow?.length) die("new and revived deployed pages require an explicit nonempty allow list");
    if (cfg.target && revive && !previous) die("cannot prove the retired page's previous audience; recover its private approval state before revival");
    if (cfg.target && previous) noBroaderAudience(previous.allow, def.allow);
    const before = cfg.target && live ? await backup(cfg, def.id, "before-load") : undefined;
    if (before) noBroaderAudience(before.artifact.allow ?? null, def.allow);
    if (cfg.target && designDigest(cfg, dir, def) !== digest) die("design bytes changed during preflight");
    if (!local && !live && !status.retired.includes(def.id) &&
        !def.id.startsWith("reload-check-") && EPHEMERAL_ARTIFACT_ID.test(def.id))
      die("name pages by purpose, keep the ID for the page's life, refresh with reload or new-round; do not suffix new IDs with dates or rounds");
    const inventory = await call(cfg, "GET", `/api/admin/a/${def.id}/inventory`) as { base: string; items: { key: string; hash: string }[] };
    if (typeof inventory.base !== "string" || !Array.isArray(inventory.items)) die("invalid item inventory; run the matching Worker before loading");
    const hashes = new Map(inventory.items.map((item) => [item.key, item.hash]));
    const changed = items.flatMap((item, position) => hashes.get(item.key) === sha256(JSON.stringify(item)) ? [] : [{ item, position }]);
    console.error(`Changed items: ${changed.length}/${items.length}; estimated item writes: ${changed.length * ROWS_PER_KEY}, plus membership changes and fixed publication bookkeeping.`);
    const scratch = mkdtempSync(join(tmpdir(), "artifacts-"));
    chmodSync(scratch, 0o700);
    let bytes = 0;
    let publishing = false;
    try {
      if (cfg.target) saveState(cfg, def.id, { digest: digest!, pending: true, allow: def.allow ?? null });
      const started = await call(cfg, "POST", `/api/admin/a/${def.id}/loads${revive ? "?revive=1" : ""}`, JSON.stringify(def));
      if (!isObject(started) || typeof started.load !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(started.load))
        throw new Error("start load returned an invalid load UUID");
      const load = started.load;
      const prefix = `/api/admin/a/${def.id}/loads/${load}`;
      for (const n of names) {
        let path = join(dir, "files", n);
        if (!existsSync(path)) {
          path = join(scratch, n);
          await fetchS3(remote[n], path);
        }
        const data = n === def.entry && entry ? entry : readFileSync(path);
        bytes += data.byteLength;
        await call(cfg, "PUT", `${prefix}/files/${encodeURIComponent(n)}`, data, CONTENT_TYPES[n.split(".").pop()!.toLowerCase()]);
      }
      for (let i = 0; i < changed.length;) {
        let end = i + 1;
        while (end < changed.length && end - i < 200 && changed[end].position === changed[end - 1].position + 1) end++;
        await call(cfg, "PUT", `${prefix}/items`, JSON.stringify({
          items: changed.slice(i, end).map(({ item }) => item), start: changed[i].position,
        }));
        i = end;
      }
      publishing = true;
      const published = await call(cfg, "POST", `${prefix}/publish`, JSON.stringify({ items: items.length, keys: [...keys], base: inventory.base }));
      if (cfg.target && (!isObject(published) || published.load !== load || published.ok !== true))
        throw new Error("publication completion was not confirmed; reusable approval remains blocked");
      if (cfg.target && before && fingerprint(before) !== fingerprint(await backup(cfg, def.id, "after-load")))
        throw new Error("post-load verification failed: answers, comments or current round changed; reusable approval remains blocked");
      if (cfg.target && designDigest(cfg, dir, def) !== digest) throw new Error("design bytes changed during load; reusable approval remains blocked");
      if (cfg.target) saveState(cfg, def.id, { digest: digest!, pending: false, allow: def.allow ?? null });
      console.log(JSON.stringify({ artifact: def.id, load, items: items.length, staged_items: changed.length, files: names.length, bytes, url: `${cfg.url}/a/${def.id}` }));
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}; ${publishing ? "publish was not confirmed" : "nothing was published"}; rerun the same load`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
}

function merge(out: string, dirs: string[]) {
  if (lstatSync(out, { throwIfNoEntry: false })) die("--out already exists");
  for (const dir of dirs)
    for (const name of ["artifact.json", "items.jsonl"])
      if (!existsSync(join(dir, name))) die(`${dir}: missing ${name}`);
  const definition = readFileSync(join(dirs[0], "artifact.json"));
  for (const dir of dirs.slice(1))
    if (!definition.equals(readFileSync(join(dir, "artifact.json")))) die("artifact.json files are not byte-identical");
  const def = validateDefinition(JSON.parse(definition.toString("utf8")));
  const items: Item[] = [];
  const inputs: { dir: string; items: number }[] = [];
  const keys = new Set<string>();
  const duplicates = new Set<string>();
  const conflicts = new Set<string>();
  const files = new Map<string, { local: string } | { remote: string }>();
  let sharedFiles = 0;
  for (const dir of dirs) {
    const batch = readJsonl(join(dir, "items.jsonl")).map((item) => validateItem(item, def));
    for (const item of batch) {
      if (keys.has(item.key)) duplicates.add(item.key);
      keys.add(item.key);
      items.push(item);
    }
    inputs.push({ dir, items: batch.length });
    const manifest = join(dir, "files.json");
    const remote: unknown = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
    if (!isObject(remote)) die(`${manifest}: expected an object`);
    const localDir = join(dir, "files");
    const names = new Set([...Object.keys(remote), ...(existsSync(localDir) ? readdirSync(localDir) : [])]);
    for (const source of batch.flatMap((item) => item.sources ?? []))
      if (!names.has(source.file)) die(`${dir}: source ${source.file}: not in files/ or files.json`);
    if (def.kind === "document" && !names.has(def.entry!)) die(`${dir}: entry ${def.entry}: not in files/ or files.json`);
    for (const name of Object.keys(def.files ?? {}))
      if (!names.has(name)) die(`${dir}: manifest file ${name}: not in files/ or files.json`);
    for (const name of names) {
      if (!FILE_NAME.test(name)) die(`${dir}: invalid source file path ${name}`);
      const local = join(localDir, name);
      let source: { local: string } | { remote: string };
      if (existsSync(local)) {
        if (!statSync(local).isFile()) die(`${local}: source must be a file`);
        source = { local };
      } else {
        const uri = remote[name];
        if (typeof uri !== "string" || !uri.startsWith("s3://")) die(`${manifest}: ${name} must name an s3:// source`);
        source = { remote: uri };
      }
      const previous = files.get(name);
      if (previous) {
        const same = "local" in previous && "local" in source
          ? readFileSync(previous.local).equals(readFileSync(source.local))
          : "remote" in previous && "remote" in source && previous.remote === source.remote;
        if (!same) conflicts.add(name);
        else sharedFiles++;
      } else files.set(name, source);
    }
  }
  if (duplicates.size) die(`duplicate item keys: ${[...duplicates].sort().join(", ")}`);
  if (conflicts.size) die(`conflicting source file paths: ${[...conflicts].sort().join(", ")}; materialize remote sources into files/ to compare bytes`);

  // No output is created until every input, item and source collision has passed preflight.
  mkdirSync(out, { mode: 0o700 });
  try {
    writeFileSync(join(out, "artifact.json"), definition, { mode: 0o600, flag: "wx" });
    writeFileSync(join(out, "items.jsonl"), items.map((item) => JSON.stringify(item) + "\n").join(""), { mode: 0o600, flag: "wx" });
    const remote: Record<string, string> = {};
    for (const [name, source] of files) {
      if ("local" in source) {
        const localDir = join(out, "files");
        if (!existsSync(localDir)) mkdirSync(localDir, { mode: 0o700 });
        const dest = join(localDir, name);
        copyFileSync(source.local, dest);
        chmodSync(dest, 0o600);
      } else remote[name] = source.remote;
    }
    if (Object.keys(remote).length) writeFileSync(join(out, "files.json"), JSON.stringify(remote, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
  console.log(JSON.stringify({ out, inputs, total: items.length, files: files.size, shared_files_deduplicated: sharedFiles }));
}

function writePrivate(path: string, text: string) {
  const directory = dirname(resolve(path));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = join(directory, `.${basename(path)}.tmp-${crypto.randomUUID()}`);
  let descriptor: number | undefined;
  try {
    descriptor = openSync(temp, "wx", 0o600);
    writeFileSync(descriptor, text);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temp, path);
    descriptor = openSync(directory, "r");
    fsyncSync(descriptor);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(temp, { force: true });
  }
}

async function exportCmd(cfg: AppConfig, id: string, mapPath: string, out: string, all: boolean, raw?: string) {
  const template = JSON.parse(readFileSync(mapPath, "utf8"));
  validateTemplate(template);
  const rawOut = raw ?? `${out}.raw.json`;
  const destination = (path: string): string => {
    const absolute = resolve(path), suffix = [basename(absolute)];
    let directory = dirname(absolute);
    while (!existsSync(directory)) {
      suffix.unshift(basename(directory));
      directory = dirname(directory);
    }
    return join(realpathSync(directory), ...suffix);
  };
  const rawDestination = destination(rawOut);
  if ([out, `${out}.comments.jsonl`].some(path => destination(path) === rawDestination))
    die("raw backup and mapped outputs must use distinct paths");
  const value = await call(cfg, "POST", `/api/admin/a/${id}/exports`);
  const bundle = cfg.target ? verifyBundle(value, id) : value as ExportBundle;
  writePrivate(rawOut, JSON.stringify(bundle, null, 2));
  console.error(`Private raw backup: ${rawOut}`);
  // Compute from the current definition even when talking to an older Worker; keep raw answers untouched.
  const byKey = new Map(bundle.items.map((item) => [item.key, item]));
  bundle.flags = Object.fromEntries(bundle.answers.map((answer) => [answer.id, [...itemFlags(byKey.get(answer.item_key)), ...answerFlags(bundle.artifact, answer.body)]]));
  const lines = mapAnswers(bundle, template, { all });
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + (lines.length ? "\n" : "");
  writePrivate(out, text);
  // The full bundle is already durable even if mapping or either derived output fails.
  const commentsOut = bundle.artifact.kind === "document" || (bundle.comments?.length ?? 0) > 0 ? `${out}.comments.jsonl` : undefined;
  if (commentsOut) writePrivate(commentsOut, (bundle.comments ?? []).map((comment) => JSON.stringify(comment) + "\n").join(""));
  console.log(JSON.stringify({ artifact: id, records: lines.length, out, raw_out: rawOut, sha256: sha256(text), export: bundle.export,
    ...(commentsOut ? { comments_out: commentsOut, comments: bundle.comments?.length ?? 0 } : {}) }));
}

async function main() {
  if (Bun.argv[2] === "review") {
    const result = await runReviewCli(process.cwd(), Bun.argv.slice(3));
    process.stdout.write(result.output); process.exitCode = result.exitCode; return;
  }
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      out: { type: "string" },
      map: { type: "string" },
      raw: { type: "string" },
      all: { type: "boolean" },
      revive: { type: "boolean" },
      "dev-any-id": { type: "boolean" },
      "allow-writes": { type: "string" },
      "retire-id": { type: "string" },
      config: { type: "string" },
      target: { type: "string" },
      approve: { type: "string" },
      "confirm-round": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, arg] = positionals;
  if (values.help || !cmd) {
    console.log(HELP);
    return;
  }
  switch (cmd) {
    case "digest": {
      if (!arg) die("digest needs a directory");
      const cfg = loadConfig(values.config, values.target);
      const def = validateDefinition(JSON.parse(readFileSync(join(arg, "artifact.json"), "utf8")));
      console.log(JSON.stringify({ artifact: def.id, target: cfg.target ?? "local", algorithm: "artifact-design-v1", digest: designDigest(cfg, arg, def) }));
      return;
    }
    case "merge":
      if (!values.out || positionals.length < 3) die("merge needs --out DIR and at least two input directories");
      try {
        return merge(values.out, positionals.slice(1));
      } catch (error) {
        die(error instanceof Error ? error.message : String(error));
      }
    case "load":
      if (!arg) die("load needs a directory");
      return load(loadConfig(values.config, values.target), arg, !!values.revive, !!values["dev-any-id"], values["allow-writes"], values.approve);
    case "status":
      console.log(JSON.stringify(await call(loadConfig(values.config, values.target), "GET", "/api/artifacts"), null, 2));
      return;
    case "export":
      if (!arg || !ARTIFACT_ID.test(arg) || !values.map || !values.out) die("export needs ID --map FILE --out FILE");
      return exportCmd(loadConfig(values.config, values.target), arg, values.map, values.out, !!values.all, values.raw);
    case "new-round": {
      if (!arg || !ARTIFACT_ID.test(arg)) die("new-round needs an artifact id");
      const cfg = loadConfig(values.config, values.target);
      return withTargetLock(cfg, arg, async () => {
        const exported = cfg.target && values["confirm-round"] !== arg
          ? die("remote new-round requires --confirm-round ID after explicit approval of the named target and round reset")
          : await backup(cfg, arg, "before-round");
        console.log(JSON.stringify(await call(cfg, "POST", `/api/admin/a/${arg}/rounds`,
          JSON.stringify({ export_id: exported.export.id }))));
      });
    }
    case "teardown": {
      if (!arg || !ARTIFACT_ID.test(arg)) die("teardown needs an artifact id");
      if (values["retire-id"] !== arg)
        die(`teardown deletes ${arg}'s data and breaks its link until load --revive. To refresh content, load the same id; for fresh answers, new-round. To proceed: teardown ${arg} --retire-id ${arg}`);
      const cfg = loadConfig(values.config, values.target);
      return withTargetLock(cfg, arg, async () => {
        const exported = await backup(cfg, arg, "before-teardown");
        if (cfg.target) {
          const previous = readState(cfg, arg);
          noBroaderAudience(previous?.allow ?? null, exported.artifact.allow);
          saveState(cfg, arg, { digest: previous?.digest ?? "", pending: true, allow: exported.artifact.allow ?? null });
        }
        console.log(JSON.stringify(await call(cfg, "DELETE", `/api/admin/a/${arg}`,
          JSON.stringify({ export_id: exported.export.id }))));
      });
    }
    default:
      die(`unknown command ${cmd}; see --help (${basename(Bun.argv[1])})`);
  }
}

await main().catch((error) => {
  console.error(`artifacts: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
