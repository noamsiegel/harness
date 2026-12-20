#!/usr/bin/env bun
// Disposable Worker-level proof. Preparation of producer-specific forms stays with the caller.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, isDeepStrictEqual } from "node:util";
import { ARTIFACT_ID, isObject, validateAnswer, validateDefinition, validateItem, type AnswerBody, type Definition, type Item } from "./app/worker/definition";
import { type RoundAnswerRow } from "./app/worker/store";
import { mapAnswers, type ExportBundle } from "./lib/export-map";
import { configUrl, requireLocalUrl } from "./app/dev/port";

const HELP = `Usage: bun reload-check.ts --id reload-check-NAME --old DIR --new DIR --out PRIVATE_DIR [options]

Runs a synthetic same-ID reload proof against the configured artifacts Worker.
Requires an unused id beginning reload-check- and a nonexistent --out.
Both definitions must use that id and say synthetic in title or description;
every item key must start synthetic-. These markers are not proof of data provenance:
the page owner must supply fabricated data only, including any source files.

Inputs:
  OLD/artifact.json, OLD/items.jsonl, NEW/artifact.json, NEW/items.jsonl
  OLD/answers.jsonl  One {item_key, body:{choice,fields}} per old item
  --expect FILE     JSON object: every old item key -> exact post-reload flags array
                    Default: NEW/expected-flags.json (required, including [] entries)
  --map FILE        Object-valued export template (default: answer metadata and body)
  --deny-id ID      Live id to refuse (repeatable)
  --deny-file FILE  JSON array of live ids to refuse
  --invalid FILE    Optional {item_key,body}; must fail validation and return HTTP 400/422
  --legacy FILE     Optional {item_key,body,omitted_field:"result.optional_property"};
                    must omit that optional JSON schema property and append unchanged
  --config FILE     Same local app config as artifacts.ts
  -h, --help        Show this help

Writes private baseline/after/final exports, GET snapshots and report.json to --out.
Prints PASS/FAIL per check. Never tears down; prints the exact manual command.
No UI checks, deployment, or producer-specific preparation are performed.
`;

const DEFAULT_MAP = { answer_id: "$answer_id", item_key: "$item.key", email: "$email", created_at: "$created_at", body: "$answer" };
type Seed = { item_key: string; body: AnswerBody };
type Saved = RoundAnswerRow;
type ItemView = { item: Item; mine: Pick<RoundAnswerRow, "id" | "created_at" | "body"> | null; flags: string[] };
type PageView = { artifact: Definition; items: { key: string }[]; status: { key: string; mine: boolean; flags: string[] }[] };
export type ReloadSnapshot = { raw: ExportBundle; mapped: unknown[]; gets: Record<string, ItemView>; page: PageView };
export type ReloadProof = { id: string; old: { artifact: Definition; items: Item[] }; next: { artifact: Definition; items: Item[] }; seeded: Saved[]; before: ReloadSnapshot; after: ReloadSnapshot; expected: Record<string, string[]> };

function requireCheck(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function same(actual: unknown, expected: unknown, message: string) {
  requireCheck(isDeepStrictEqual(actual, expected), message);
}
function withoutAnnotations(row: Record<string, unknown>) {
  const { flags: _flags, on_page: _onPage, ...content } = row;
  return content;
}

// Compare producer responses, not flags recomputed by the CLI. A caller's expectations
// must enumerate every seeded item, including those expected to have no flags.
export function compareReload(proof: ReloadProof): string[] {
  const { id, old, next, seeded, before, after, expected } = proof;
  requireCheck(seeded.length > 0, "no seeded answers to prove");
  same(new Set(seeded.map((answer) => answer.item_key)), new Set(old.items.map((item) => item.key)), "seeds must cover every old item");
  requireCheck(new Set(seeded.map((answer) => answer.item_key)).size === seeded.length, "one seeded answer per item required");
  requireCheck(new Set(seeded.map((answer) => answer.id)).size === seeded.length, "duplicate seeded answer id");
  same(Object.keys(expected).sort(), old.items.map((item) => item.key).sort(), "expectations must cover exactly the seeded item keys");
  const expectedItems = new Map(next.items.map((item) => [item.key, item]));
  for (const item of old.items) if (!expectedItems.has(item.key)) expectedItems.set(item.key, { ...item, on_page: false });
  for (const [label, snapshot, definition, items] of [
    ["before", before, old.artifact, old.items], ["after", after, next.artifact, [...expectedItems.values()]],
  ] as const) {
    // Match the JSON representation stored and returned by the Worker, not local undefined keys.
    const storedDefinition = JSON.parse(JSON.stringify(definition));
    same(snapshot.raw.artifact, storedDefinition, `${label}: raw definition changed`);
    same(snapshot.page.artifact, storedDefinition, `${label}: GET definition changed`);
    same(snapshot.raw.items.slice().sort((a, b) => a.key.localeCompare(b.key)), items.slice().sort((a, b) => a.key.localeCompare(b.key)), `${label}: raw items differ from loaded membership/content`);
    const active = label === "before" ? old.items : next.items;
    same(snapshot.page.items.map((item) => item.key), active.map((item) => item.key), `${label}: page membership/order changed`);
    same(snapshot.page.status.map((status) => status.key).sort(), active.map((item) => item.key).sort(), `${label}: status membership changed`);
    same(Object.keys(snapshot.gets).sort(), items.map((item) => item.key).sort(), `${label}: GET item coverage changed`);
    for (const item of items) same(snapshot.gets[item.key]?.item, item, `${label}: GET item ${item.key} changed`);
    same(snapshot.raw.answers, seeded, `${label}: raw answer history changed or lost`);
    const flags = label === "before" ? Object.fromEntries(seeded.map((answer) => [answer.item_key, []])) : expected;
    same(snapshot.raw.flags, Object.fromEntries(seeded.map((answer) => [answer.id, flags[answer.item_key]])), `${label}: raw flags differ`);
    for (const answer of seeded) {
      const view = snapshot.gets[answer.item_key];
      same(view?.mine, { id: answer.id, created_at: answer.created_at, body: answer.body }, `${label}: GET answer ${answer.item_key} changed or lost`);
    }
    for (const item of items) same(snapshot.gets[item.key]?.flags, flags[item.key] ?? [], `${label}: GET flags differ for ${item.key}`);
    for (const item of items) if (!seeded.some((answer) => answer.item_key === item.key))
      same(snapshot.gets[item.key]?.mine, null, `${label}: unexpected GET answer for ${item.key}`);
    for (const status of snapshot.page.status) {
      same(status.mine, seeded.some((answer) => answer.item_key === status.key), `${label}: answered status changed for ${status.key}`);
      same(status.flags, flags[status.key] ?? [], `${label}: status flags differ for ${status.key}`);
    }
    requireCheck(snapshot.mapped.length === seeded.length, `${label}: mapped answer lost or added`);
    snapshot.mapped.forEach((row, index) => {
      requireCheck(isObject(row), `${label}: mapped template must produce objects`);
      const answer = seeded[index];
      const item = items.find((candidate) => candidate.key === answer.item_key)!;
      // No annotation is also valid when the definition has no flag declarations.
      same(Object.hasOwn(row, "flags") ? row.flags : [], flags[answer.item_key], `${label}: mapped flags differ for ${answer.item_key}`);
      same(row.on_page, item.on_page, `${label}: mapped membership differs for ${answer.item_key}`);
    });
    requireCheck(snapshot.raw.artifact.id === id, `${label}: wrong artifact id`);
  }
  same(after.mapped.map((row) => withoutAnnotations(row as Record<string, unknown>)), before.mapped.map((row) => withoutAnnotations(row as Record<string, unknown>)), "mapped content changed beyond flags/on_page");
  return ["definitions and page membership", "raw and GET answer identity, timestamps and bodies", "archived items and their answers in GET and both exports", "exact GET, status, raw and mapped flags", "mapped content unchanged except flags/on_page"];
}

function json(path: string): unknown { return JSON.parse(readFileSync(path, "utf8")); }
function jsonl(path: string): unknown[] {
  return readFileSync(path, "utf8").split("\n").filter((line) => line.trim()).map((line, index) => {
    try { return JSON.parse(line); } catch { throw new Error(`${path}:${index + 1}: invalid JSON`); }
  });
}
function bundle(dir: string, id: string) {
  const artifact = validateDefinition(json(join(dir, "artifact.json")));
  requireCheck(artifact.id === id, `${dir}: definition id must equal --id`);
  requireCheck(/\bsynthetic\b/i.test(`${artifact.title} ${artifact.description ?? ""}`), `${dir}: title or description must say synthetic`);
  const items = jsonl(join(dir, "items.jsonl")).map((item) => validateItem(item, artifact));
  requireCheck(items.every((item) => item.key.startsWith("synthetic-")), `${dir}: every item key must start synthetic-`);
  requireCheck(new Set(items.map((item) => item.key)).size === items.length, `${dir}: duplicate item key`);
  return { artifact, items };
}
function seed(raw: unknown, source: string): Seed {
  requireCheck(isObject(raw) && typeof raw.item_key === "string" && isObject(raw.body), `${source}: expected {item_key,body}`);
  return raw as Seed;
}
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

async function main() {
  const { values } = parseArgs({ args: Bun.argv.slice(2), options: {
    id: { type: "string" }, old: { type: "string" }, new: { type: "string" }, out: { type: "string" },
    map: { type: "string" }, expect: { type: "string" }, config: { type: "string" },
    "deny-id": { type: "string", multiple: true }, "deny-file": { type: "string" },
    invalid: { type: "string" }, legacy: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help) { console.log(HELP); return; }
  const id = values.id;
  requireCheck(id && ARTIFACT_ID.test(id) && /^reload-check-[a-z0-9][a-z0-9-]*$/.test(id), "--id must be a throwaway id beginning reload-check-");
  requireCheck(values.out, "--out is required");
  const out = resolve(values.out);
  try {
    lstatSync(out);
    throw new Error("--out already exists; choose a fresh private directory");
  } catch (error) {
    requireCheck(isObject(error) && error.code === "ENOENT", error instanceof Error ? error.message : String(error));
  }
  const denied = values["deny-file"] ? json(values["deny-file"]) : [];
  requireCheck(Array.isArray(denied) && denied.every((entry) => typeof entry === "string" && ARTIFACT_ID.test(entry)), "--deny-file must contain a JSON array of artifact ids");
  requireCheck(![...denied, ...(values["deny-id"] ?? [])].includes(id), "--id is in the live-id denylist");
  requireCheck(values.old && values.new, "--old and --new are required");
  const old = bundle(resolve(values.old), id), next = bundle(resolve(values.new), id);
  requireCheck(old.items.length > 0, "old bundle must contain synthetic items");
  const seeds = jsonl(join(resolve(values.old), "answers.jsonl")).map((entry) => seed(entry, "answers.jsonl"));
  same(seeds.map((entry) => entry.item_key).sort(), old.items.map((item) => item.key).sort(), "answers.jsonl must contain exactly one answer per old item");
  for (const entry of seeds) same(validateAnswer(entry.body, old.artifact, old.items.find((item) => item.key === entry.item_key)!), entry.body, `seed ${entry.item_key}: body must already be canonical`);
  const expected = json(values.expect ?? join(resolve(values.new), "expected-flags.json"));
  requireCheck(isObject(expected) && Object.values(expected).every((flags) => Array.isArray(flags) && flags.every((flag) => typeof flag === "string")), "expectation must be an object of item key -> flags arrays");
  same(Object.keys(expected).sort(), seeds.map((entry) => entry.item_key).sort(), "expectation must cover exactly every seeded item key");
  const template = values.map ? json(values.map) : DEFAULT_MAP;
  requireCheck(isObject(template) && !Object.hasOwn(template, "flags") && !Object.hasOwn(template, "on_page"), "--map must be an object template without reserved flags/on_page keys");
  const invalid = values.invalid ? seed(json(values.invalid), "--invalid") : undefined;
  const legacyRaw = values.legacy ? json(values.legacy) : undefined;
  const legacy = legacyRaw ? seed(legacyRaw, "--legacy") : undefined;
  for (const probe of [invalid, legacy]) if (probe) requireCheck(next.items.some((item) => item.key === probe.item_key), "probe item must be active in the new bundle");
  if (invalid) {
    let rejected = false;
    try { validateAnswer(invalid.body, next.artifact, next.items.find((item) => item.key === invalid.item_key)!); } catch { rejected = true; }
    requireCheck(rejected, "--invalid body is valid under the new definition");
  }
  if (legacy) {
    requireCheck(isObject(legacyRaw) && typeof legacyRaw.omitted_field === "string", "--legacy needs omitted_field: field.property");
    const [fieldKey, property, ...rest] = legacyRaw.omitted_field.split(".");
    const field = next.artifact.form.fields.find((entry) => entry.key === fieldKey);
    requireCheck(property && !rest.length && field?.type === "json" && field.schema?.properties[property] && !field.schema.required?.includes(property), "--legacy omitted_field must name an optional JSON schema property");
    const value = legacy.body.fields?.[fieldKey];
    requireCheck(isObject(value) && !Object.hasOwn(value, property), "--legacy body must omit the optional property, not set it null");
    same(validateAnswer(legacy.body, next.artifact, next.items.find((item) => item.key === legacy.item_key)!), legacy.body, "--legacy body must be valid and canonical");
  }
  const configPath = resolve(values.config ?? process.env.ARTIFACTS_CONFIG ?? join(import.meta.dir, "app/dev/app.json"));
  const config = json(configPath);
  requireCheck(isObject(config) && typeof config.url === "string", "config must contain url");
  const url = new URL(requireLocalUrl(configUrl(configPath, config.url)));
  const cli = async (...args: string[]) => {
    const process = Bun.spawn(["bun", join(import.meta.dir, "artifacts.ts"), ...args, "--config", configPath], { stdout: "pipe", stderr: "pipe", stdin: "inherit" });
    const [stdout, stderr, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
    requireCheck(code === 0, `artifacts.ts ${args[0]} failed: ${stderr.trim() || `exit ${code}`}`);
    return JSON.parse(stdout);
  };
  // Reuse the CLI's local status and full load path, including source uploads.
  const status = await cli("status");
  requireCheck(isObject(status) && Array.isArray(status.artifacts) && status.artifacts.every((entry) => isObject(entry) && typeof entry.id === "string"), "status returned malformed artifact list");
  requireCheck(Array.isArray(status.retired) && !status.artifacts.some((entry) => entry.id === id) && !status.retired.includes(id), "id already exists or was torn down; choose a fresh throwaway id");
  const request = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    if (method !== "GET") Object.assign(headers, { "X-Artifacts": "1", "Content-Type": "application/json" });
    return fetch(new URL(path, url), { method, headers, redirect: "manual", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await request(method, path, body);
    requireCheck(response.ok, `${method} ${path}: HTTP ${response.status}`);
    try { return await response.json() as T; } catch { throw new Error(`${method} ${path}: non-JSON response`); }
  };
  const who = await api<{ admin: boolean }>("GET", "/api/me");
  requireCheck(who.admin === true, "an authenticated Worker admin is required for an authoritative unused-id check");
  const base = `/api/a/${id}`, admin = `/api/admin/a/${id}`;
  const teardown = `bun ${quote(join(import.meta.dir, "artifacts.ts"))} teardown ${quote(id)} --retire-id ${quote(id)} --config ${quote(configPath)}`;
  mkdirSync(out, { mode: 0o700 });
  const report: { id: string; checks: { check: string; result: "PASS" | "FAIL"; error?: string; http_status?: number; worker_error?: string; answer_id?: number }[]; teardown: string } = { id, checks: [], teardown };
  const save = (name: string, value: unknown) => writeFileSync(join(out, name), JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  let evidence: { http_status?: number; worker_error?: string; answer_id?: number } = {};
  const pass = (check: string) => {
    report.checks.push({ check, result: "PASS", ...evidence });
    evidence = {};
    console.log(`PASS ${check}`);
  };
  let stage = "load old";
  const snapshot = async (name: string, keys: string[]): Promise<ReloadSnapshot> => {
    const raw = await api<ExportBundle>("POST", `${admin}/exports`);
    // Save the Worker response before mapping so a mapping failure leaves a usable raw export.
    save(`${name}.raw.json`, raw);
    const mapped = mapAnswers(raw, template, { all: true });
    writeFileSync(join(out, `${name}.jsonl`), mapped.map((row) => JSON.stringify(row)).join("\n") + (mapped.length ? "\n" : ""), { mode: 0o600, flag: "wx" });
    const gets: Record<string, ItemView> = {};
    for (const key of keys) gets[key] = await api<ItemView>("GET", `${base}/items/${encodeURIComponent(key)}`);
    const page = await api<PageView>("GET", base);
    save(`${name}.get.json`, { gets, page });
    return { raw, mapped, gets, page };
  };
  try {
    pass("local copy-only preflight and unused id (admin status)");
    await cli("load", resolve(values.old));
    pass(stage);
    stage = "seed caller-supplied synthetic answers";
    const seeded: Saved[] = [];
    for (const entry of seeds) {
      const answer = await api<Omit<RoundAnswerRow, "item_key">>("POST", `${base}/items/${encodeURIComponent(entry.item_key)}/answers`, entry.body);
      same(answer.body, entry.body, `seed ${entry.item_key}: Worker changed body`);
      requireCheck(Number.isSafeInteger(answer.id) && answer.id > 0 && answer.round === 1 && typeof answer.created_at === "string" && typeof answer.email === "string", "seed response missing server metadata or not in first round");
      seeded.push({ ...answer, item_key: entry.item_key });
    }
    seeded.sort((a, b) => a.id - b.id);
    save("seeded.json", seeded);
    pass(stage);
    stage = "baseline export and GET";
    const before = await snapshot("before", old.items.map((item) => item.key));
    compareReload({ id, old, next: old, seeded, before, after: before, expected: Object.fromEntries(seeded.map((answer) => [answer.item_key, []])) });
    pass(stage);
    stage = "reload same id";
    await cli("load", resolve(values.new));
    pass(stage);
    stage = "reload retention, membership, exports and exact flags";
    const keys = [...new Set([...old.items, ...next.items].map((item) => item.key))];
    const after = await snapshot("after", keys);
    for (const check of compareReload({ id, old, next, seeded, before, after, expected: expected as Record<string, string[]> })) pass(check);
    let appended: RoundAnswerRow | undefined;
    if (invalid) {
      stage = "Worker refuses invalid body without appending";
      const response = await request("POST", `${base}/items/${encodeURIComponent(invalid.item_key)}/answers`, invalid.body);
      evidence = { http_status: response.status };
      const error = await response.json();
      if (isObject(error) && typeof error.error === "string") evidence.worker_error = error.error;
      requireCheck(response.status === 400 || response.status === 422, `invalid body: expected validation HTTP 400/422, got ${response.status}`);
      requireCheck(typeof evidence.worker_error === "string", "invalid body: expected Worker JSON validation error");
      pass(stage);
    }
    if (legacy) {
      stage = "legacy optional omission appends unchanged";
      const answer = await api<Omit<RoundAnswerRow, "item_key">>("POST", `${base}/items/${encodeURIComponent(legacy.item_key)}/answers`, legacy.body);
      evidence = { answer_id: answer.id };
      requireCheck(Number.isSafeInteger(answer.id) && answer.id > Math.max(...seeded.map((entry) => entry.id)), "legacy save did not append a new id");
      same(answer.body, legacy.body, "legacy save changed body");
      appended = { ...answer, item_key: legacy.item_key };
      save("legacy.json", appended);
      pass(stage);
    }
    if (invalid || legacy) {
      stage = "final export covers probe saves and unchanged original history";
      const final = await snapshot("final", keys);
      same(final.raw.answers, appended ? [...seeded, appended] : seeded, "probe changed original history or appended unexpected answers");
      same(final.mapped, mapAnswers({ ...after.raw, answers: appended ? [...seeded, appended] : seeded }, template, { all: true }), "final mapped history changed or lost");
      if (appended) same(final.gets[appended.item_key]?.mine, { id: appended.id, created_at: appended.created_at, body: appended.body }, "legacy GET did not return appended answer");
      pass(stage);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    report.checks.push({ check: stage, result: "FAIL", error: message, ...evidence });
    throw error;
  } finally {
    save("report.json", report);
    console.log(`No automatic teardown. After inspecting the latest export, run:\n${teardown}`);
  }
}

if (import.meta.main) {
  try { await main(); } catch (error) {
    console.error(`FAIL reload-check: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
