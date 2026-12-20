#!/usr/bin/env bun
// Local artifact bundles, review rounds, and private exports.
// Data moves between this machine and the Worker directly; it never passes through an agent tool call.
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type ExportBundle, mapAnswers } from "./lib/export-map";
import { answerFlags, EPHEMERAL_ARTIFACT_ID, FILE_NAME, isObject, itemFlags, type Item, validateDefinition, validateItem } from "./app/worker/definition";
import { configUrl, requireLocalUrl } from "./app/dev/port";
import { runReviewCli } from "./review-outbox";

const HELP = `artifacts - local review pages (Worker + D1 + R2 emulation)

Usage: bun artifacts.ts <command> [options]

Commands:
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
                                    Record an export on the Worker, then write JSONL mapped through
                                    the template in --map (see lib/export-map.ts). Default: latest
                                    answer per reviewer in the current round. --all keeps every round
                                    and superseded answer. --raw saves the full bundle with round numbers.
  new-round ID                      Start fresh answers at the same link (admin). Requires an export
                                    covering the latest answer; earlier rounds remain exportable.
  teardown ID --retire-id ID         Delete this page's D1 rows and R2 files after a covering export.
                                    For content refresh, load the same ID; for fresh answers, new-round.
                                    Restore a deleted page later with load DIR --revive.
  review take                       Atomically take the oldest .review/outbox batch in the current project.
  review restore ID                 Restore a taken batch after failed delivery.
  review done ID --item N1=applied|declined|needs-evidence[:reason] ...
                                    Record each submitted note's disposition (reason up to 2000 characters).
  review status                     List batches and missing dispositions; exits 1 while incomplete.
Options:
  --config FILE   Local config (default: $ARTIFACTS_CONFIG or app/dev/app.json)
  -h, --help      Show this help.

Identity: the local Access stub signs requests as dev@example.com.
Remote operations belong to a separate publisher; see Workflows/publisher-interface.md.
`;

type AppConfig = { url: string };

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
  console.error(`artifacts: ${msg}`);
  process.exit(1);
}

function loadConfig(path?: string): AppConfig {
  const p = path ?? process.env.ARTIFACTS_CONFIG ?? join(TOOLS, "app/dev/app.json");
  if (!existsSync(p)) die(`no app config at ${p}; see Tools/README.md`);
  const cfg = JSON.parse(readFileSync(p, "utf8")) as AppConfig;
  return { url: requireLocalUrl(configUrl(p, cfg.url)) };
}

const sha256 = (data: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(data).digest("hex");

async function run(cmd: string[], opts: { quiet?: boolean; cwd?: string } = {}): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(cmd, { cwd: opts.cwd, stdout: "pipe", stderr: opts.quiet ? "pipe" : "inherit", stdin: "inherit" });
  const out = await new Response(p.stdout).text();
  return { code: await p.exited, out: out.trim() };
}

async function call(cfg: AppConfig, method: string, path: string, body?: BodyInit, type = "application/json"): Promise<unknown> {
  // The local dev server (app/dev/access-plugin.ts) signs its own Access assertion.
  const headers: Record<string, string> = {};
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
    const err = typeof parsed === "object" && parsed !== null && "error" in parsed ? parsed.error : text;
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

async function load(cfg: AppConfig, dir: string, revive: boolean, devAnyId = false, allowWrites?: string) {
  const def = validateDefinition(JSON.parse(readFileSync(join(dir, "artifact.json"), "utf8")));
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

  // Naming is about shared links: only a localhost dev server (shots) may load any id, and only when asked.
  const local = devAnyId && new URL(cfg.url).hostname === "localhost";
  if (devAnyId && !local) die("--dev-any-id is only for a localhost dev server");
  const status = await call(cfg, "GET", "/api/artifacts") as { artifacts: { id: string }[]; retired: string[] };
  const live = status.artifacts.some((artifact) => artifact.id === def.id);
  if (!local && !live && !status.retired.includes(def.id) &&
      !def.id.startsWith("reload-check-") && EPHEMERAL_ARTIFACT_ID.test(def.id))
    die("name pages by purpose, keep the ID for the page's life, refresh with reload or new-round; do not suffix new IDs with dates or rounds");
  const inventory = await call(cfg, "GET", `/api/admin/a/${def.id}/inventory`) as { base: string; items: { key: string; hash: string }[] };
  if (typeof inventory.base !== "string" || !Array.isArray(inventory.items)) die("invalid item inventory; run the matching local Worker before loading");
  const hashes = new Map(inventory.items.map((item) => [item.key, item.hash]));
  const changed = items.flatMap((item, position) => hashes.get(item.key) === sha256(JSON.stringify(item)) ? [] : [{ item, position }]);
  console.error(`Changed items: ${changed.length}/${items.length}; estimated item writes: ${changed.length * ROWS_PER_KEY}, plus membership changes and fixed publication bookkeeping.`);
  const scratch = mkdtempSync(join(tmpdir(), "artifacts-"));
  chmodSync(scratch, 0o700);
  let bytes = 0;
  let publishing = false;
  try {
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
      const data = readFileSync(path);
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
    await call(cfg, "POST", `${prefix}/publish`, JSON.stringify({ items: items.length, keys: [...keys], base: inventory.base }));
    console.log(JSON.stringify({ artifact: def.id, load, items: items.length, staged_items: changed.length, files: names.length, bytes, url: `${cfg.url}/a/${def.id}` }));
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}; ${publishing ? "publish was not confirmed" : "nothing was published"}; rerun the same load`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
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
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
}

async function exportCmd(cfg: AppConfig, id: string, mapPath: string, out: string, all: boolean, raw?: string) {
  const template = JSON.parse(readFileSync(mapPath, "utf8"));
  const bundle = (await call(cfg, "POST", `/api/admin/a/${id}/exports`)) as ExportBundle;
  // Compute from the current definition even when talking to an older Worker; keep raw answers untouched.
  const byKey = new Map(bundle.items.map((item) => [item.key, item]));
  bundle.flags = Object.fromEntries(bundle.answers.map((answer) => [answer.id, [...itemFlags(byKey.get(answer.item_key)), ...answerFlags(bundle.artifact, answer.body)]]));
  const lines = mapAnswers(bundle, template, { all });
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + (lines.length ? "\n" : "");
  writePrivate(out, text);
  if (raw) writePrivate(raw, JSON.stringify(bundle, null, 2));
  const commentsOut = bundle.artifact.kind === "document" || (bundle.comments?.length ?? 0) > 0 ? `${out}.comments.jsonl` : undefined;
  if (commentsOut) writePrivate(commentsOut, (bundle.comments ?? []).map((comment) => JSON.stringify(comment) + "\n").join(""));
  console.log(JSON.stringify({ artifact: id, records: lines.length, out, sha256: sha256(text), export: bundle.export,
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
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, arg] = positionals;
  if (values.help || !cmd) {
    console.log(HELP);
    return;
  }
  switch (cmd) {
    case "merge":
      if (!values.out || positionals.length < 3) die("merge needs --out DIR and at least two input directories");
      try {
        return merge(values.out, positionals.slice(1));
      } catch (error) {
        die(error instanceof Error ? error.message : String(error));
      }
    case "load":
      if (!arg) die("load needs a directory");
      return load(loadConfig(values.config), arg, !!values.revive, !!values["dev-any-id"], values["allow-writes"]);
    case "status":
      console.log(JSON.stringify(await call(loadConfig(values.config), "GET", "/api/artifacts"), null, 2));
      return;
    case "export":
      if (!arg || !values.map || !values.out) die("export needs ID --map FILE --out FILE");
      return exportCmd(loadConfig(values.config), arg, values.map, values.out, !!values.all, values.raw);
    case "new-round":
      if (!arg) die("new-round needs an artifact id");
      console.log(JSON.stringify(await call(loadConfig(values.config), "POST", `/api/admin/a/${arg}/rounds`)));
      return;
    case "teardown": {
      if (!arg) die("teardown needs an artifact id");
      if (values["retire-id"] !== arg)
        die(`teardown deletes ${arg}'s data and breaks its link until load --revive. To refresh content, load the same id; for fresh answers, new-round. To proceed: teardown ${arg} --retire-id ${arg}`);
      const cfg = loadConfig(values.config);
      console.log(JSON.stringify(await call(cfg, "DELETE", `/api/admin/a/${arg}`)));
      return;
    }
    default:
      die(`unknown command ${cmd}; see --help (${basename(Bun.argv[1])})`);
  }
}

await main().catch((error) => die(error instanceof Error ? error.message : String(error)));
