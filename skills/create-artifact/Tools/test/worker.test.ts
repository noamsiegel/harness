import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { type AccessConfig, clearJwksCache } from "../app/worker/access";
import { EPHEMERAL_ARTIFACT_ID, type Definition, type Item } from "../app/worker/definition";
import { type Env, handle } from "../app/worker/index";
import { type FakeD1, type FakeR2, fakeD1, fakeR2 } from "./fakes";
import { mapAnswers } from "../lib/export-map";
import { AUD, makeSigner, TEAM } from "./jwt";
import { activeFilesPrefix, getArtifact, listItems } from "../app/worker/store";

const signer = await makeSigner();
const access: AccessConfig = { teamDomain: TEAM, aud: AUD, allowedDomains: ["example.com"], fetchJwks: async () => signer.jwks };
const ADMIN = "admin@example.com";
const REVIEWER = "rev@example.com";

const def: Definition = {
  id: "demo",
  title: "Demo",
  layout: { agreement: ["fields.outcome"] },
  form: {
    choose: true,
    fields: [
      { key: "outcome", type: "json", from_choice: "outcome", required: true },
      { key: "rationale", type: "textarea", required: true },
      { key: "decision", type: "select", options: ["accept", "reject"], default: "accept" },
    ],
  },
};
const items: Item[] = [
  { key: "i1", title: "One", flags: { disagreement: true }, options: [{ id: "a", value: { outcome: { kind: "x" } } }, { id: "b", value: { outcome: { kind: "y" } } }], sources: [{ file: "doc.pdf" }] },
  { key: "i2", title: "Two", options: [{ id: "a", value: { outcome: { kind: "z" } } }], field_options: { decision: ["accept"] } },
];
const fixtureFiles = { "doc.pdf": { data: new TextEncoder().encode("%PDF-1.4 fake"), type: "application/pdf" } };

let env: Env & { DB: FakeD1; FILES: FakeR2 };

async function req(email: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { ...headers };
  if (email) h["Cf-Access-Jwt-Assertion"] = await signer.token(email);
  if (method !== "GET") h["X-Artifacts"] ??= "1";
  if (body !== undefined && !(body instanceof Uint8Array)) h["Content-Type"] ??= "application/json";
  const res = await handle(
    new Request(`https://artifacts.test${path}`, {
      method,
      headers: h,
      body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
    }),
    env,
    access,
  );
  return { status: res.status, headers: res.headers, body: res.headers.get("Content-Type")?.includes("json") ? await res.json() : await res.text() };
}

const answer = (email: string, key: string, body: unknown) => req(email, "POST", `/api/a/demo/items/${key}/answers`, body);

async function start(definition = def, revive = false) {
  return req(ADMIN, "POST", `/api/admin/a/${definition.id}/loads${revive ? "?revive=1" : ""}`, definition);
}
async function reload(definition?: Definition, values?: Item[], revive = false, files?: Record<string, { data: Uint8Array; type: string }>) {
  const id = definition?.id ?? "demo";
  definition ??= await getArtifact(env.DB, id) ?? def;
  values ??= await listItems(env.DB, id);
  const prefix = await activeFilesPrefix(env.DB, id);
  const sources = files ?? Object.fromEntries([...env.FILES.objects].filter(([key]) => key.startsWith(prefix))
    .map(([key, value]) => [key.slice(prefix.length), { data: value.data, type: value.type ?? "application/pdf" }]));
  const created = await start(definition, revive);
  if (created.status !== 201) return created;
  const base = `/api/admin/a/${id}/loads/${created.body.load}`;
  for (const [name, file] of Object.entries(sources)) {
    const uploaded = await req(ADMIN, "PUT", `${base}/files/${name}`, file.data, { "Content-Type": file.type });
    expect(uploaded.status).toBe(200);
  }
  expect((await req(ADMIN, "PUT", `${base}/items`, { items: values, start: 0 })).status).toBe(200);
  return req(ADMIN, "POST", `${base}/publish`, { items: values.length });
}

beforeEach(async () => {
  clearJwksCache();
  env = { DB: fakeD1(), FILES: fakeR2(), TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ADMINS: ADMIN, ALLOWED_DOMAINS: "example.com" };
  expect((await reload(def, items, false, fixtureFiles)).status).toBe(200);
});

test("failed file PUT logs only the error message and stack, never request or custom error data", async () => {
  const error = Object.assign(new Error("synthetic R2 failure"), { secret: "private error context" });
  const put = spyOn(env.FILES, "put").mockRejectedValue(error);
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const load = await start();
    const response = await req(ADMIN, "PUT", `/api/admin/a/demo/loads/${load.body.load}/files/doc.pdf`,
      new TextEncoder().encode("private request body"), { "Content-Type": "application/pdf", Authorization: "private credential" });
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "internal error" });
    expect(log.mock.calls).toEqual([["artifacts request failed", { message: error.message, stack: error.stack }]]);
    put.mockRejectedValue({ private: "private error context" });
    log.mockClear();
    const nonError = await req(ADMIN, "PUT", `/api/admin/a/demo/loads/${load.body.load}/files/doc.pdf`,
      new TextEncoder().encode("private request body"), { "Content-Type": "application/pdf" });
    expect(nonError.status).toBe(500);
    expect(log.mock.calls).toEqual([["artifacts request failed", { message: "Non-Error exception" }]]);
  } finally {
    put.mockRestore();
    log.mockRestore();
  }
});

describe("identity", () => {
  test("no Access assertion: 401 on every route", async () => {
    for (const path of ["/", "/api/me", "/api/a/demo", "/api/admin/a/demo/exports"]) expect((await req(null, "GET", path)).status).toBe(401);
  });

  test("answers are stamped with the verified email, and a body naming someone else is refused", async () => {
    const spoof = await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "r" }, email: ADMIN });
    expect(spoof.status).toBe(400);
    const ok = await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "r" } });
    expect(ok.status).toBe(201);
    const rows = env.DB.sqlite.query("SELECT email, created_at FROM answers").all() as { email: string; created_at: string }[];
    expect(rows).toEqual([{ email: REVIEWER, created_at: ok.body.created_at }]);
  });
});

describe("answers", () => {
  test("append-only: a second answer supersedes without overwriting", async () => {
    await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "first" } });
    await answer(REVIEWER, "i1", { choice: "b", fields: { outcome: { kind: "y" }, rationale: "second" } });
    const n = env.DB.sqlite.query("SELECT COUNT(*) AS n FROM answers").get() as { n: number };
    expect(n.n).toBe(2);
    const mine = await req(REVIEWER, "GET", "/api/a/demo/items/i1");
    expect(mine.body.mine.body.fields.rationale).toBe("second");
  });

  test("the database refuses UPDATE and un-torn-down DELETE on answers", async () => {
    await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "r" } });
    expect(() => env.DB.sqlite.exec("UPDATE answers SET email = 'x@example.com'")).toThrow("append-only");
    expect(() => env.DB.sqlite.exec("DELETE FROM answers")).toThrow("only by teardown");
  });

  test("validation: unknown choice, missing required field, narrowed select", async () => {
    expect((await answer(REVIEWER, "i1", { choice: "zzz", fields: { outcome: {}, rationale: "r" } })).status).toBe(400);
    expect((await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: {} } })).status).toBe(400);
    expect((await answer(REVIEWER, "i2", { choice: "a", fields: { outcome: {}, rationale: "r", decision: "reject" } })).status).toBe(400);
    expect((await answer(REVIEWER, "i2", { choice: "a", fields: { outcome: {}, rationale: "r", decision: "accept" } })).status).toBe(201);
  });

  test("cross-site writes are refused", async () => {
    const body = { choice: "a", fields: { outcome: {}, rationale: "r" } };
    expect((await req(REVIEWER, "POST", "/api/a/demo/items/i1/answers", body, { "X-Artifacts": "0" })).status).toBe(403);
    expect((await req(REVIEWER, "POST", "/api/a/demo/items/i1/answers", body, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  });

  test("agreement summary compares the configured paths", async () => {
    await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "r1" } });
    await answer(ADMIN, "i1", { choice: "b", fields: { outcome: { kind: "x" }, rationale: "r2" } });
    const { body } = await req(REVIEWER, "GET", "/api/a/demo");
    expect(body.status.find((s: { key: string }) => s.key === "i1")).toEqual({ key: "i1", mine: true, reviewers: 2, agree: true, flags: [] });
  });
});

test("same-ID form reload annotates legacy answers on GET/status/export without changing stored history", async () => {
  const body = { choice: "a", fields: { outcome: { kind: "new_record", category: "Cat", subcategory: "Sub" }, rationale: "legacy" } };
  await answer(REVIEWER, "i1", body);
  const before = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  const storedBefore = env.DB.sqlite.query("SELECT body FROM answers").all();
  const next: Definition = { ...def, form: { ...def.form, fields: def.form.fields.map((field) => field.key !== "outcome" ? field : {
    ...field, schema: { type: "object", additionalProperties: false, properties: {
      kind: { type: "string", enum: ["new_record", "exception"] }, category: { type: "string", enum: ["Cat"] },
      subcategory: { type: "string", enum: ["Sub"] }, record_reason: { type: ["string", "null"], enum: ["Reason", null] },
    } }, active_when: { record_reason: { property: "kind", equals: "new_record" } }, missing_flags: { record_reason: "Record reason missing" },
  }) } };
  expect((await reload(next)).status).toBe(200);
  const detail = (await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body;
  expect(detail.flags).toEqual(["Record reason missing"]);
  expect(detail.mine.body).toEqual(body);
  const status = (await req(REVIEWER, "GET", "/api/a/demo")).body.status;
  expect(status.find((row: { key: string }) => row.key === "i1")).toMatchObject({ mine: true, flags: ["Record reason missing"] });
  const after = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  expect(after.answers).toEqual(before.answers);
  expect(after.flags).toEqual({ "1": ["Record reason missing"] });
  expect(env.DB.sqlite.query("SELECT body FROM answers").all()).toEqual(storedBefore);
  expect((await answer(REVIEWER, "i1", body)).status).toBe(201);
  // Stored answers with a value rejected by the new schema are still readable, never revalidated.
  expect((await answer(REVIEWER, "i2", { choice: "a", fields: { outcome: { kind: "exception" }, rationale: "other" } })).status).toBe(201);
  next.form.fields[0].schema!.properties.kind.enum = ["new_record"];
  await reload(next);
  expect((await req(REVIEWER, "GET", "/api/a/demo/items/i2")).body.mine.body.fields.outcome).toEqual({ kind: "exception" });
});

test("new kind-dependent saves fail with 4xx while legacy incomplete answers survive reads and exports", async () => {
  const old = { choice: "a", fields: { outcome: { kind: "covered_by_record", record_id: null }, rationale: "synthetic legacy" } };
  expect((await answer(REVIEWER, "i1", old)).status).toBe(201);
  const before = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  const next: Definition = { ...def, form: { ...def.form, fields: def.form.fields.map((field) => field.key !== "outcome" ? field : {
    ...field, schema: { type: "object", additionalProperties: false, properties: {
      kind: { type: "string", enum: ["covered_by_record"] }, record_id: { type: ["string", "null"], title: "Record ID" },
    } }, value_rules: { property: "kind", cases: { covered_by_record: { required: ["record_id"] } } },
  }) } };
  expect((await reload(next)).status).toBe(200);
  const detail = (await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body;
  expect(detail.mine.body).toEqual(old);
  expect(detail.flags).toEqual(["Incomplete: covered by record needs Record ID"]);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).body.status[0].flags).toEqual(detail.flags);
  const after = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  expect(after.answers).toEqual(before.answers);
  expect(after.flags["1"]).toEqual(detail.flags);
  const rejected = await answer(REVIEWER, "i1", old);
  expect(rejected.status).toBe(400);
  expect(rejected.body.error).toContain("outcome.record_id");
  expect((await answer(REVIEWER, "i1", { ...old, fields: { ...old.fields, outcome: { kind: "covered_by_record", record_id: "synthetic-exact-id" } } })).status).toBe(201);
  expect((await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body.flags).toEqual([]);
});

describe("access rules", () => {
  test("a per-artifact allow-list hides the artifact from everyone else", async () => {
    await reload({ ...def, allow: ["Rev@example.com"] });
    expect((await req(REVIEWER, "GET", "/api/a/demo")).status).toBe(200);
    expect((await req("other@example.com", "GET", "/api/a/demo")).status).toBe(404);
    expect((await req("other@example.com", "GET", "/api/a/demo/files/doc.pdf")).status).toBe(404);
    expect((await req(REVIEWER, "GET", "/api/a/demo")).body.artifact.allow).toBeUndefined();
  });

  test("expired artifacts are closed to reviewers but not to admins", async () => {
    await reload({ ...def, expires_at: "2020-01-01T00:00:00Z" });
    expect((await req(REVIEWER, "GET", "/api/a/demo")).status).toBe(410);
    expect((await req(ADMIN, "GET", "/api/a/demo")).status).toBe(200);
  });

  test("admin routes need an admin", async () => {
    expect((await req(REVIEWER, "POST", "/api/admin/a/demo/exports")).status).toBe(403);
    expect((await req(REVIEWER, "DELETE", "/api/admin/a/demo")).status).toBe(403);
  });

  test("HTML sources are served sandboxed; only allowed file types load", async () => {
    const staged = await start();
    const base = `/api/admin/a/demo/loads/${staged.body.load}`;
    await req(ADMIN, "PUT", `${base}/files/n.html`, new TextEncoder().encode("<script>x</script>"), { "Content-Type": "text/html" });
    expect((await req(ADMIN, "PUT", `${base}/files/doc.pdf`, fixtureFiles["doc.pdf"].data, { "Content-Type": "application/pdf" })).status).toBe(200);
    await req(ADMIN, "PUT", `${base}/items`, { items });
    await req(ADMIN, "POST", `${base}/publish`, { items: items.length });
    const html = await req(REVIEWER, "GET", "/api/a/demo/files/n.html");
    expect(html.headers.get("Content-Security-Policy")).toStartWith("sandbox;");
    const invalid = await start();
    expect((await req(ADMIN, "PUT", `/api/admin/a/demo/loads/${invalid.body.load}/files/x.svg`, new Uint8Array([1]), { "Content-Type": "image/svg+xml" })).status).toBe(415);
  });
});

describe("teardown", () => {
  const ok = { choice: "a", fields: { outcome: { kind: "x" }, rationale: "r" } };

  test("refuses without an export, and when an answer is newer than the last export", async () => {
    await answer(REVIEWER, "i1", ok);
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
    expect((await req(ADMIN, "POST", "/api/admin/a/demo/exports")).status).toBe(200);
    await answer(REVIEWER, "i2", ok);
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
    expect(env.FILES.objects.size).toBe(1);
  });

  test("after a covering export, deletes this artifact's rows and files only", async () => {
    await reload({ ...def, id: "keep" }, items, false, { "doc.pdf": { data: new Uint8Array([1]), type: "application/pdf" } });
    await req(REVIEWER, "POST", "/api/a/keep/items/i1/answers", ok);
    await answer(REVIEWER, "i1", ok);

    const exp = await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    expect(exp.body.answers.length).toBe(1);
    const td = await req(ADMIN, "DELETE", "/api/admin/a/demo");
    expect(td.status).toBe(200);
    expect(td.body.deleted).toEqual({ answers: 1, items: 2, exports: 1, artifacts: 1, files: 1 });
    expect(td.body.export_sha256).toBe(exp.body.export.sha256);

    expect([...env.FILES.objects.keys()]).toEqual([await activeFilesPrefix(env.DB, "keep") + "doc.pdf"]);
    const left = env.DB.sqlite.query("SELECT artifact_id, COUNT(*) AS n FROM answers GROUP BY artifact_id").all();
    expect(left).toEqual([{ artifact_id: "keep", n: 1 }]);
    // Reusing a torn-down id requires explicit revival.
    const closed = await reload(def);
    expect(closed.status).toBe(409);
    expect(closed.body.error).toContain("--revive");
    expect((await answer(REVIEWER, "i1", ok)).status).toBe(404);
  });

  test("a teardown interrupted mid-way closes the artifact to answers and can be re-run", async () => {
    await answer(REVIEWER, "i1", ok);
    await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    const del = env.FILES.delete;
    env.FILES.delete = async () => {
      throw new Error("R2 down");
    };
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(500);
    env.FILES.delete = del;
    expect((await answer(REVIEWER, "i2", ok)).status).toBe(409);
    const retry = await req(ADMIN, "DELETE", "/api/admin/a/demo");
    expect(retry.status).toBe(200);
    expect(retry.body.deleted).toMatchObject({ answers: 1, files: 1 });
  });

  test("an artifact with no answers still needs an export", async () => {
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
    await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(200);
  });
});

test("membership reload hides removed items but retains GET history and raw/mapped all-answer exports", async () => {
  const body = { choice: "a", fields: { outcome: { kind: "x" }, rationale: "first" } };
  await answer(REVIEWER, "i1", body);
  await answer(REVIEWER, "i1", { ...body, fields: { ...body.fields, rationale: "second" } });
  const before = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  await reload(def);
  await reload(undefined, [items[1]]);
  const page = (await req(REVIEWER, "GET", "/api/a/demo")).body;
  expect(page.items.map((item: Item) => item.key)).toEqual(["i2"]);
  const detail = await req(REVIEWER, "GET", "/api/a/demo/items/i1");
  expect(detail.status).toBe(200);
  expect(detail.body.item.on_page).toBe(false);
  expect(detail.body.mine.body.fields.rationale).toBe("second");
  const after = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  expect(after.answers).toEqual(before.answers);
  expect(after.items.find((item: Item) => item.key === "i1").on_page).toBe(false);
  expect(mapAnswers(after, { key: "$item.key", rationale: "$answer.fields.rationale" }, { all: true })).toEqual([
    { key: "i1", rationale: "first", flags: [], on_page: false },
    { key: "i1", rationale: "second", flags: [], on_page: false },
  ]);
  await reload(undefined, []);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).body.items).toEqual([]);
  expect((await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body.answers).toEqual(before.answers);
  // Publishing a smaller page archives members; a complete reload restores them.
  await reload(undefined, [items[1]]);
  await reload(undefined, items);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).body.items.map((item: Item) => item.key)).toEqual(["i1", "i2"]);
  expect((await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body.item.on_page).toBeUndefined();
  expect((await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body.answers).toEqual(before.answers);
});

for (const [flag, label] of [["gold_error", "Possible gold error: review required"], ["invalid_vote", "An AI vote uses a value outside the current list"]] as const)
test(`producer item ${flag} flags apply before any answer and survive both exports`, async () => {
  const flagged = { ...items[0], flags: { [flag]: true } };
  await reload(undefined, [flagged]);
  const expected = [label];
  expect((await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body.flags).toEqual(expected);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).body.status[0]).toMatchObject({ mine: false, flags: expected });
  await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "review" } });
  const raw = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  expect(raw.items.find((item: Item) => item.key === "i1").flags[flag]).toBe(true);
  expect(raw.flags["1"]).toEqual(expected);
  expect(mapAnswers(raw, { key: "$item.key" })).toEqual([{ key: "i1", flags: expected }]);
});

test("new ID suffix pattern rejects dates and rounds but not purpose names", () => {
  for (const id of ["record-review-20261126", "record-review-20261125c", "letter-v2", "review-r1", "review-round2"])
    expect(EPHEMERAL_ARTIFACT_ID.test(id)).toBe(true);
  for (const id of ["record-gold-review", "letter-gold-pilot", "roundtable", "review-rationale", "review-2026-plan"])
    expect(EPHEMERAL_ARTIFACT_ID.test(id)).toBe(false);
});

test("answer rounds require a covering export and hide prior answers, flags and reviewer counts without deleting history", async () => {
  const old = { choice: "a", fields: { outcome: { kind: "x" }, rationale: "old" } };
  expect((await req(ADMIN, "POST", "/api/admin/a/demo/rounds")).status).toBe(409);
  await answer(REVIEWER, "i1", old);
  await req(ADMIN, "POST", "/api/admin/a/demo/exports");
  await answer(ADMIN, "i1", old);
  expect((await req(ADMIN, "POST", "/api/admin/a/demo/rounds")).status).toBe(409);
  const next: Definition = { ...def, form: { ...def.form, fields: def.form.fields.map((field) => field.key !== "outcome" ? field : {
    ...field, schema: { type: "object", additionalProperties: false, properties: { kind: { type: "string" }, note: { type: "string" } } },
    missing_flags: { note: "Note missing" },
  }) } };
  await reload(next);
  const before = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  const stored = env.DB.sqlite.query("SELECT * FROM answers ORDER BY id").all();
  expect((await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body.flags).toEqual(["Note missing"]);
  expect((await req(REVIEWER, "POST", "/api/admin/a/demo/rounds")).status).toBe(403);
  const fresh = await req(ADMIN, "POST", "/api/admin/a/demo/rounds");
  expect(fresh.status).toBe(201);
  expect(fresh.body.round).toBe(2);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).body.status[0]).toEqual({
    key: "i1", mine: false, reviewers: 0, agree: null, flags: [],
  });
  const hidden = (await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body;
  expect(hidden.mine).toBeNull();
  expect(hidden.flags).toEqual([]);
  const empty = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  expect(empty.answers).toEqual(before.answers);
  expect(empty.answers.map((row: { round: number }) => row.round)).toEqual([1, 1]);
  expect(empty.current_round).toBe(2);
  expect(mapAnswers(empty, { round: "$round" })).toEqual([]);
  expect(mapAnswers(empty, { round: "$round" }, { all: true })).toEqual([
    { round: 1, flags: ["Note missing"] }, { round: 1, flags: ["Note missing"] },
  ]);
  expect(env.DB.sqlite.query("SELECT * FROM answers ORDER BY id").all()).toEqual(stored);
  const newer = { ...old, fields: { outcome: { kind: "x", note: "new" }, rationale: "new" } };
  const saved = await answer(REVIEWER, "i1", newer);
  expect(saved.body.round).toBe(2);
  expect((await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body.mine.body).toEqual(newer);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).body.status[0]).toEqual({
    key: "i1", mine: true, reviewers: 1, agree: null, flags: [],
  });
  expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
  const after = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  expect(mapAnswers(after, { round: "$round", rationale: "$answer.fields.rationale" })).toEqual([{ round: 2, rationale: "new", flags: [] }]);
  expect(after.answers.map((row: { round: number }) => row.round)).toEqual([1, 1, 2]);
  expect((await req(ADMIN, "POST", "/api/admin/a/demo/rounds")).body.round).toBe(3);
  // Empty rounds have no answers but still remain the current round.
  expect((await req(ADMIN, "POST", "/api/admin/a/demo/rounds")).body.round).toBe(4);
  const final = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
  expect(final.current_round).toBe(4);
  expect(final.answers.map((row: { round: number }) => row.round)).toEqual([1, 1, 2]);
});

test("revive archives the teardown grant, restores answer delete protection and permits a later teardown", async () => {
  const body = { choice: "a", fields: { outcome: { kind: "x" }, rationale: "r" } };
  await answer(REVIEWER, "i1", body);
  await req(ADMIN, "POST", "/api/admin/a/demo/exports");
  await req(ADMIN, "DELETE", "/api/admin/a/demo");
  const grant = env.DB.sqlite.query("SELECT * FROM teardowns WHERE artifact_id = 'demo'").get();
  expect((await req(ADMIN, "GET", "/api/artifacts")).body.retired).toEqual(["demo"]);
  expect((await req(REVIEWER, "GET", "/api/artifacts")).body.retired).toBeUndefined();
  expect((await reload(def, items, true, fixtureFiles)).status).toBe(200);
  expect(env.DB.sqlite.query("SELECT * FROM teardowns").all()).toEqual([]);
  const history = env.DB.sqlite.query("SELECT artifact_id, email, created_at, export_id, export_sha256 FROM teardown_history").all();
  expect(history).toEqual([grant]);
  await reload(undefined, items);
  expect((await answer(REVIEWER, "i1", body)).status).toBe(201);
  expect(() => env.DB.sqlite.exec("DELETE FROM answers WHERE artifact_id = 'demo'")).toThrow("only by teardown");
  expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
  await req(ADMIN, "POST", "/api/admin/a/demo/exports");
  expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(200);
  expect(env.DB.sqlite.query("SELECT artifact_id, email, created_at, export_id, export_sha256 FROM teardown_history").all()).toEqual(history);
  expect((await reload(def, items, true, fixtureFiles)).status).toBe(200);
  expect(env.DB.sqlite.query("SELECT COUNT(*) AS n FROM teardown_history").get()).toEqual({ n: 2 });
});

test("revive refuses an interrupted teardown until deletion completes", async () => {
  await req(ADMIN, "POST", "/api/admin/a/demo/exports");
  const del = env.FILES.delete;
  env.FILES.delete = async () => { throw new Error("R2 down"); };
  expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(500);
  env.FILES.delete = del;
  expect((await reload(def, items, true, fixtureFiles)).status).toBe(409);
  expect(env.DB.sqlite.query("SELECT * FROM teardown_history").all()).toEqual([]);
  expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(200);
});

test("a stale concurrent teardown cannot delete revived rows or source files", async () => {
  await req(ADMIN, "POST", "/api/admin/a/demo/exports");
  const list = env.FILES.list;
  const { promise: blocked, resolve: entered } = Promise.withResolvers<void>();
  const { promise: released, resolve: resume } = Promise.withResolvers<void>();
  let pause = true;
  env.FILES.list = async (options) => {
    const snapshot = await list(options);
    if (pause) {
      pause = false;
      entered();
      await released;
    }
    return snapshot;
  };
  const stale = req(ADMIN, "DELETE", "/api/admin/a/demo");
  await blocked;
  expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(200);
  expect((await reload(def, items, true, fixtureFiles)).status).toBe(200);
  await reload(undefined, items);
  const pdf = new TextEncoder().encode("%PDF-1.4 revived");
  await reload(def, items, false, { "doc.pdf": { data: pdf, type: "application/pdf" } });
  await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "revived" } });
  await req(ADMIN, "POST", "/api/admin/a/demo/exports");
  resume();
  expect((await stale).status).toBe(200);
  expect((await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body.mine.body.fields.rationale).toBe("revived");
  expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe("%PDF-1.4 revived");
  expect((await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body.answers).toHaveLength(1);
  expect([...env.FILES.objects.keys()]).toEqual([await activeFilesPrefix(env.DB, "demo") + "doc.pdf"]);
  expect(await activeFilesPrefix(env.DB, "demo")).toStartWith("a/demo/g1/l");
});

test("reloading without expires_at clears an existing expiry in the definition and Worker column", async () => {
  await reload({ ...def, expires_at: "2020-01-01T00:00:00Z" });
  expect((await req(REVIEWER, "GET", "/api/a/demo")).status).toBe(410);
  expect((await reload(def)).status).toBe(200);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).status).toBe(200);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).body.artifact.expires_at).toBeUndefined();
  expect(env.DB.sqlite.query("SELECT expires_at FROM artifacts WHERE id = 'demo'").get()).toEqual({ expires_at: null });
});

describe("staged loads", () => {
  const bytes = new TextEncoder().encode("%PDF-1.4 new bytes");
  const source = { "doc.pdf": { data: bytes, type: "application/pdf" } };
  const changed = [{ ...items[1], title: "Replacement" }];
  const stage = async (definition = { ...def, title: "Replacement" }, values = changed) => {
    const created = await start(definition);
    expect(created.status).toBe(201);
    const base = `/api/admin/a/demo/loads/${created.body.load}`;
    expect((await req(ADMIN, "PUT", `${base}/files/doc.pdf`, bytes, { "Content-Type": "application/pdf" })).status).toBe(200);
    expect((await req(ADMIN, "PUT", `${base}/items`, { items: values, start: 0 })).status).toBe(200);
    return { base, load: created.body.load };
  };
  const previous = async () => {
    const page = (await req(REVIEWER, "GET", "/api/a/demo")).body;
    expect(page.artifact.title).toBe("Demo");
    expect(page.items.map((item: Item) => item.key)).toEqual(["i1", "i2"]);
    expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe("%PDF-1.4 fake");
  };

  test("a failed staged upload leaves the previous definition, items and stable-named source bytes served", async () => {
    const { base } = await stage();
    expect((await req(ADMIN, "PUT", `${base}/files/later.svg`, bytes, { "Content-Type": "image/svg+xml" })).status).toBe(415);
    await previous();
    expect((await reload({ ...def, title: "Replacement" }, changed, false, source)).status).toBe(200);
    expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe("%PDF-1.4 new bytes");
  });

  test("publish refuses a missing chunk without changing the live page", async () => {
    const { base } = await stage();
    const refused = await req(ADMIN, "POST", `${base}/publish`, { items: 2 });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain("count");
    await previous();
    expect(env.DB.sqlite.query("SELECT published_at FROM loads ORDER BY rowid DESC LIMIT 1").get()).toEqual({ published_at: null });
  });

  test("publish switches items and source bytes together, retaining answers and archived items while cleaning older stages", async () => {
    await answer(REVIEWER, "i1", { choice: "a", fields: { outcome: { kind: "x" }, rationale: "retained" } });
    const stored = env.DB.sqlite.query("SELECT * FROM answers").all();
    const abandoned = await stage();
    const { base } = await stage();
    const batch = env.DB.batch;
    let transaction = false;
    env.DB.batch = async (statements) => {
      transaction = true;
      await previous();
      return batch(statements);
    };
    const published = await req(ADMIN, "POST", `${base}/publish`, { items: 1 });
    env.DB.batch = batch;
    expect(transaction).toBe(true);
    expect(published.status).toBe(200);
    expect(published.body.cleaned).toEqual({ files: 2, staged_items: 1, failed: false });
    const page = (await req(REVIEWER, "GET", "/api/a/demo")).body;
    expect(page.artifact.title).toBe("Replacement");
    expect(page.items.map((item: Item) => item.key)).toEqual(["i2"]);
    expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe("%PDF-1.4 new bytes");
    expect(env.DB.sqlite.query("SELECT * FROM answers").all()).toEqual(stored);
    expect((await req(REVIEWER, "GET", "/api/a/demo/items/i1")).body.item.on_page).toBe(false);
    expect([...env.FILES.objects.keys()]).toEqual([await activeFilesPrefix(env.DB, "demo") + "doc.pdf"]);
    expect(env.DB.sqlite.query("SELECT * FROM staged_items").all()).toEqual([]);
    expect((await req(ADMIN, "POST", `${abandoned.base}/publish`, { items: 0 })).status).toBe(409);
  });

  test("the transaction rechecks count and rolls back when a chunk disappears after preflight", async () => {
    const { base } = await stage();
    const batch = env.DB.batch;
    env.DB.batch = async (statements) => {
      env.DB.sqlite.exec("DELETE FROM staged_items WHERE artifact_id = 'demo'");
      return batch(statements);
    };
    expect((await req(ADMIN, "POST", `${base}/publish`, { items: 1 })).status).toBe(409);
    env.DB.batch = batch;
    await previous();
    expect(env.DB.sqlite.query("SELECT published_at FROM loads ORDER BY rowid DESC LIMIT 1").get()).toEqual({ published_at: null });
  });

  test("teardown between stage and publish fences the old load", async () => {
    const { base } = await stage();
    await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    await req(ADMIN, "DELETE", "/api/admin/a/demo");
    expect((await req(ADMIN, "POST", `${base}/publish`, { items: 1 })).status).toBe(409);
    expect((await reload(def, items, true, source)).status).toBe(200);
    expect([...env.FILES.objects.keys()]).toEqual([await activeFilesPrefix(env.DB, "demo") + "doc.pdf"]);
    expect(await activeFilesPrefix(env.DB, "demo")).toStartWith("a/demo/g1/l");
    expect((await req(ADMIN, "POST", `${base}/publish`, { items: 1 })).status).toBe(409);
    expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe("%PDF-1.4 new bytes");
  });

  test("the publish transaction refuses a teardown started after preflight", async () => {
    const { base } = await stage();
    const batch = env.DB.batch;
    env.DB.batch = async (statements) => {
      env.DB.sqlite.exec(`INSERT INTO teardowns VALUES ('demo', '${ADMIN}', '2026-12-01', 0, 'synthetic')`);
      return batch(statements);
    };
    expect((await req(ADMIN, "POST", `${base}/publish`, { items: 1 })).status).toBe(409);
    env.DB.batch = batch;
    await previous();
  });

  test("teardown removes published and staged files and rows, but not another incarnation", async () => {
    await stage();
    env.FILES.objects.set("a/demo/files/legacy.pdf", { data: bytes });
    env.FILES.objects.set("a/demo/g9/l1/files/protected.pdf", { data: bytes });
    await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    const deleted = await req(ADMIN, "DELETE", "/api/admin/a/demo");
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted.files).toBe(3);
    expect(env.DB.sqlite.query("SELECT * FROM loads WHERE artifact_id = 'demo'").all()).toEqual([]);
    expect(env.DB.sqlite.query("SELECT * FROM staged_items WHERE artifact_id = 'demo'").all()).toEqual([]);
    expect([...env.FILES.objects.keys()]).toEqual(["a/demo/g9/l1/files/protected.pdf"]);
  });

  test("cleanup failure does not fail an already committed publish", async () => {
    const { base } = await stage();
    env.FILES.delete = async () => { throw new Error("synthetic cleanup unavailable"); };
    const published = await req(ADMIN, "POST", `${base}/publish`, { items: 1 });
    expect(published.status).toBe(200);
    expect(published.body.cleaned.failed).toBe(true);
    expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe("%PDF-1.4 new bytes");
    expect((await req(REVIEWER, "GET", "/api/a/demo")).body.items.map((item: Item) => item.key)).toEqual(["i2"]);
  });

  test("publish preserves newer in-flight file prefixes and refuses an older superseded publish", async () => {
    const older = await stage();
    const newer = await stage();
    expect((await req(ADMIN, "POST", `${older.base}/publish`, { items: 1 })).status).toBe(200);
    expect(env.FILES.objects.has(`a/demo/l${newer.load}/files/doc.pdf`)).toBe(true);
    expect((await req(ADMIN, "POST", `${newer.base}/publish`, { items: 1 })).status).toBe(200);
    expect((await req(ADMIN, "POST", `${older.base}/publish`, { items: 1 })).status).toBe(409);
    const pending = await stage();
    await reload(def, items, false, source);
    expect((await req(ADMIN, "POST", `${pending.base}/publish`, { items: 0 })).status).toBe(409);
  });

  test("legacy load zero remains readable and is cleaned only after publish", async () => {
    const legacy = env.FILES.objects.get(await activeFilesPrefix(env.DB, "demo") + "doc.pdf")!;
    env.FILES.objects.clear();
    env.FILES.objects.set("a/demo/files/doc.pdf", legacy);
    env.DB.sqlite.exec("DELETE FROM loads");
    await previous();
    expect((await reload(def, items, false, source)).status).toBe(200);
    expect([...env.FILES.objects.keys()]).toEqual([await activeFilesPrefix(env.DB, "demo") + "doc.pdf"]);
  });

  test("unknown and published stages refuse writes, invalid inputs fail closed, and removed write routes stay removed", async () => {
    for (const load of [env.DB.sqlite.query("SELECT load FROM loads ORDER BY rowid LIMIT 1").get()!.load, crypto.randomUUID()]) {
      const base = `/api/admin/a/demo/loads/${load}`;
      expect((await req(ADMIN, "PUT", `${base}/items`, { items })).status).toBe(409);
      expect((await req(ADMIN, "PUT", `${base}/files/doc.pdf`, bytes, { "Content-Type": "application/pdf" })).status).toBe(409);
      expect((await req(ADMIN, "POST", `${base}/publish`, { items: 2 })).status).toBe(409);
    }
    const { base } = await stage();
    for (const count of [-1, 1.5, "1", null])
      expect((await req(ADMIN, "POST", `${base}/publish`, { items: count })).status).toBe(400);
    expect((await req(ADMIN, "PUT", `${base}/items`, { items, start: -1 })).status).toBe(400);
    expect((await req(ADMIN, "POST", "/api/admin/a/demo/loads", { ...def, id: "different" })).status).toBe(400);
    expect((await req(REVIEWER, "POST", "/api/admin/a/demo/loads", def)).status).toBe(403);
    for (const path of ["/api/admin/a/demo", "/api/admin/a/demo/items", "/api/admin/a/demo/files/doc.pdf"])
      expect((await req(ADMIN, "PUT", path, def)).status).toBe(404);
    await previous();
  });
});

test("UUID load ids are not reused after teardown, so stale requests cannot publish a revived stage", async () => {
  const old = (await start()).body.load;
  await req(ADMIN, "POST", "/api/admin/a/demo/exports");
  await req(ADMIN, "DELETE", "/api/admin/a/demo");
  const revived = await start(def, true);
  expect(revived.status).toBe(201);
  expect(revived.body.load).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(revived.body.load).not.toBe(old);
  const base = `/api/admin/a/demo/loads/${revived.body.load}`;
  expect((await req(ADMIN, "PUT", `${base}/files/doc.pdf`, fixtureFiles["doc.pdf"].data, { "Content-Type": "application/pdf" })).status).toBe(200);
  expect((await req(ADMIN, "PUT", `${base}/items`, { items })).status).toBe(200);
  expect((await req(ADMIN, "POST", `/api/admin/a/demo/loads/${old}/publish`, { items: 2 })).status).toBe(409);
  expect((await req(REVIEWER, "GET", "/api/a/demo")).status).toBe(404);
  expect((await req(ADMIN, "POST", `${base}/publish`, { items: 2 })).status).toBe(200);
  expect(env.DB.sqlite.query("SELECT COUNT(*) AS n FROM teardown_history").get()).toEqual({ n: 1 });
});

test("publication timestamp ties and a backwards server clock still select the newest published bundle", async () => {
  const original = Date.now;
  let clock = original() + 10_000;
  Date.now = () => clock;
  try {
    for (const [title, text] of [["First", "first"], ["Tied", "tied"], ["Backwards", "backwards"]]) {
      const file = { "doc.pdf": { data: new TextEncoder().encode(text), type: "application/pdf" } };
      expect((await reload({ ...def, title }, items, false, file)).status).toBe(200);
      expect((await req(REVIEWER, "GET", "/api/a/demo")).body.artifact.title).toBe(title);
      expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe(text);
      if (title === "Tied") clock -= 5_000;
    }
  } finally { Date.now = original; }
});

test("publish refuses a missing source without changing the previous items or source bytes", async () => {
  const staged = await start({ ...def, title: "Unpublished" });
  const base = `/api/admin/a/demo/loads/${staged.body.load}`;
  const replacements = [
    { ...items[0], title: "Unpublished first" },
    { ...items[1], title: "Unpublished second", sources: [{ file: "later.pdf" }] },
  ];
  expect((await req(ADMIN, "PUT", `${base}/items`, { items: replacements })).status).toBe(200);
  expect((await req(ADMIN, "PUT", `${base}/files/doc.pdf`, new TextEncoder().encode("new staged bytes"), { "Content-Type": "application/pdf" })).status).toBe(200);
  const get = env.FILES.get;
  let gets = 0;
  env.FILES.get = async (key) => { gets++; return get(key); };
  const published = await req(ADMIN, "POST", `${base}/publish`, { items: 2 });
  env.FILES.get = get;
  expect(gets).toBe(0);
  expect(published.status).toBe(409);
  expect(published.body.error).toBe("missing sources: later.pdf (nothing published; rerun the load)");
  const page = (await req(REVIEWER, "GET", "/api/a/demo")).body;
  expect(page.artifact.title).toBe("Demo");
  expect(page.items.map((item: Item) => [item.key, item.title])).toEqual([["i1", "One"], ["i2", "Two"]]);
  expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf")).body).toBe("%PDF-1.4 fake");
  expect(env.DB.sqlite.query("SELECT published_at FROM loads WHERE load = ?").get(staged.body.load)).toEqual({ published_at: null });
  expect((await req(ADMIN, "PUT", `${base}/files/later.pdf`, new TextEncoder().encode("later source"), { "Content-Type": "application/pdf" })).status).toBe(200);
  expect((await req(ADMIN, "POST", `${base}/publish`, { items: 2 })).status).toBe(200);
});

test("publish source verification follows R2 list continuation cursors without reading file bytes", async () => {
  const staged = await start();
  const base = `/api/admin/a/demo/loads/${staged.body.load}`;
  const prefix = `a/demo/l${staged.body.load}/files/`;
  const item = { ...items[1], sources: [{ file: "z-last.pdf" }, { file: "z-last.pdf" }] };
  expect((await req(ADMIN, "PUT", `${base}/items`, { items: [item] })).status).toBe(200);
  for (let i = 0; i < 1000; i++)
    env.FILES.objects.set(`${prefix}a-filler-${String(i).padStart(4, "0")}.txt`, { data: new Uint8Array() });
  env.FILES.objects.set(`${prefix}z-last.pdf`, { data: new TextEncoder().encode("last page"), type: "application/pdf" });
  const list = env.FILES.list;
  const cursors: (string | undefined)[] = [];
  env.FILES.list = async (options) => {
    if (options.prefix === prefix) cursors.push(options.cursor);
    return list(options);
  };
  expect((await req(ADMIN, "POST", `${base}/publish`, { items: 1 })).status).toBe(200);
  expect(cursors).toEqual([undefined, `${prefix}a-filler-0999.txt`]);
  expect((await req(REVIEWER, "GET", "/api/a/demo/files/z-last.pdf")).body).toBe("last page");
});

describe("document artifacts", () => {
  const document: Definition = { id: "demo", kind: "document", title: "Synthetic document", entry: "entry.html", form: { fields: [] } };
  const keys: Item[] = [
    { key: "rule-1", label: "Collect water", choices: ["agree", "disagree"] },
    { key: "question-1", label: "A number", schema: { type: "object", properties: { count: { type: "integer", minimum: 1 } }, required: ["count"], additionalProperties: false } },
  ];
  const anchor = { type: "TextQuoteSelector", exact: "Covered barrel", prefix: "", suffix: "", block: "rule-1" };
  const comment = (email: string, text: string, block = "rule-1", extra = {}) =>
    req(email, "POST", "/api/a/demo/document/comments", { anchor: { ...anchor, block }, text, ...extra });
  beforeEach(async () => {
    expect((await reload(document, keys, false, { "entry.html": { data: new TextEncoder().encode("<!doctype html><p>Covered barrel</p><script>parent.postMessage('hello','*')</script>"), type: "text/html" } })).status).toBe(200);
  });

  test("element comment targets round-trip through storage and keep per-key answer-first visibility", async () => {
    const target = { type: "ElementSelector", tag: "td", block: "rule-1", rowKey: "supply-blue", columnKey: "total", label: "Blue / Total" };
    const posted = await req(REVIEWER, "POST", "/api/a/demo/document/comments", { anchor: target, text: "Check this cell" });
    expect(posted.status).toBe(201);
    const mine = (await req(REVIEWER, "GET", "/api/a/demo/document/comments")).body;
    expect(mine[0]).toMatchObject({ email: REVIEWER, key: "rule-1", anchor: target, text: "Check this cell" });
    expect((await req(ADMIN, "GET", "/api/a/demo/document/comments")).body).toEqual([]);
    await answer(ADMIN, "rule-1", { choice: "agree" });
    expect((await req(ADMIN, "GET", "/api/a/demo/document/comments")).body[0].anchor).toEqual(target);
    expect((await req(REVIEWER, "POST", "/api/a/demo/document/comments", { anchor: { ...target, rowIndex: 2 }, text: "Position is not identity" })).status).toBe(400);
    expect((await req(REVIEWER, "POST", "/api/a/demo/document/comments", { anchor: target, text: "Forged", email: ADMIN })).status).toBe(400);
  });

  test("document entry uses the exact opaque sandbox CSP and staged publication requires the entry", async () => {
    const file = await req(REVIEWER, "GET", "/api/a/demo/files/entry.html");
    expect(file.status).toBe(200);
    expect(file.headers.get("Content-Security-Policy")).toBe("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'");
    const stage = await start(document);
    const base = `/api/admin/a/demo/loads/${stage.body.load}`;
    expect((await req(ADMIN, "PUT", `${base}/items`, { items: keys, start: 0 })).status).toBe(200);
    const publish = await req(ADMIN, "POST", `${base}/publish`, { items: keys.length });
    expect(publish.status).toBe(409);
    expect(publish.body.error).toContain("entry.html");
    expect((await req(REVIEWER, "GET", "/api/a/demo/files/entry.html")).body).toBe(file.body);
  });

  test("Worker locks others' answers and keyed comments independently for every key, including admins", async () => {
    const other = "other@example.com";
    expect((await answer(other, "rule-1", { choice: "disagree", comment: "An independent answer" })).status).toBe(201);
    expect((await comment(other, "Private keyed thread")).status).toBe(201);
    expect((await comment(other, "Shared general thread", "notes")).status).toBe(201);
    expect((await comment(REVIEWER, "My draft thought")).status).toBe(201);
    for (const viewer of [REVIEWER, ADMIN]) {
      expect((await req(viewer, "GET", "/api/a/demo/document/tally/rule-1")).body).toEqual({ locked: "answer first" });
      expect((await req(viewer, "GET", "/api/a/demo/document")).body.answers).toEqual({});
      expect((await req(viewer, "GET", "/api/a/demo/items/rule-1")).body.mine).toBeNull();
      const status = (await req(viewer, "GET", "/api/a/demo")).body.status.find((row: { key: string }) => row.key === "rule-1");
      expect(status.reviewers).toBe(0); expect(status.agree).toBeNull();
      const comments = (await req(viewer, "GET", "/api/a/demo/document/comments")).body;
      expect(comments.map((row: { text: string }) => row.text)).toEqual(viewer === REVIEWER ? ["Shared general thread", "My draft thought"] : ["Shared general thread"]);
    }
    expect((await answer(REVIEWER, "rule-1", { choice: "agree" })).status).toBe(201);
    const tally = (await req(REVIEWER, "GET", "/api/a/demo/document/tally/rule-1")).body;
    expect(tally.counts).toEqual({ disagree: 1, agree: 1 });
    expect(tally.answers.map((row: { email: string }) => row.email)).toEqual([other, REVIEWER]);
    expect(tally.answers[0].body).toEqual({ choice: "disagree", comment: "An independent answer" });
    expect(tally.comments.map((row: { text: string }) => row.text)).toEqual(["Private keyed thread", "My draft thought"]);
    expect((await req(REVIEWER, "GET", "/api/a/demo/document/tally/question-1")).body).toEqual({ locked: "answer first" });
    expect((await req(REVIEWER, "GET", "/api/a/demo/document/comments")).body).toHaveLength(3);
    expect((await req(REVIEWER, "GET", "/api/a/demo/document")).body.answers).toEqual({ "rule-1": { choice: "agree" } });
  });

  test("document schemas, choices and comment anchors validate; identity comes only from the JWT", async () => {
    expect((await answer(REVIEWER, "rule-1", { choice: "not-declared" })).status).toBe(400);
    expect((await answer(REVIEWER, "question-1", { count: 0 })).status).toBe(400);
    expect((await answer(REVIEWER, "question-1", { count: 1.5 })).status).toBe(400);
    expect((await answer(REVIEWER, "question-1", { count: 1, extra: true })).status).toBe(400);
    expect((await answer(REVIEWER, "question-1", {})).status).toBe(400);
    expect((await answer(REVIEWER, "question-1", { count: 2 })).status).toBe(201);
    expect((await answer(REVIEWER, "rule-1", { choice: "agree", email: ADMIN })).status).toBe(400);
    expect((await comment(REVIEWER, "Forged", "rule-1", { email: ADMIN })).status).toBe(400);
    expect((await comment(REVIEWER, "Bad key", "rule-1", { key: "question-1" })).status).toBe(400);
    expect((await req(REVIEWER, "POST", "/api/a/demo/document/comments", { anchor: { ...anchor, exact: "" }, text: "No quote" })).status).toBe(400);
    const saved = await answer(REVIEWER, "rule-1", { choice: "agree" });
    const posted = await comment(REVIEWER, "Verified");
    expect(posted.status).toBe(201);
    const exported = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
    expect(exported.answers.find((row: { id: number }) => row.id === saved.body.id).email).toBe(REVIEWER);
    expect(exported.comments).toEqual([{ id: posted.body.id, key: "rule-1", email: REVIEWER, created_at: posted.body.created_at, round: 1, anchor, text: "Verified" }]);
  });

  test("comments are append-only, exported, round-scoped, and teardown needs comment coverage", async () => {
    const first = await comment(REVIEWER, "First");
    expect(first.status).toBe(201);
    expect(() => env.DB.sqlite.exec("UPDATE comments SET text = 'overwrite'")).toThrow("comments are append-only");
    expect(() => env.DB.sqlite.exec("DELETE FROM comments")).toThrow("comments are deleted only by teardown");
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
    const before = await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    expect(before.body.comments[0].text).toBe("First");
    await comment(REVIEWER, "Newer than export");
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
    expect((await req(ADMIN, "POST", "/api/admin/a/demo/rounds")).status).toBe(409);
    const covered = await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    expect(covered.body.export.sha256).not.toBe(before.body.export.sha256);
    expect((await req(ADMIN, "POST", "/api/admin/a/demo/rounds")).body.round).toBe(2);
    expect((await req(REVIEWER, "GET", "/api/a/demo/document/comments")).body).toEqual([]);
    expect((await req(REVIEWER, "GET", "/api/a/demo/document/tally/rule-1")).body).toEqual({ locked: "answer first" });
    const current = await comment(REVIEWER, "Second-round thread");
    expect(current.status).toBe(201);
    expect((await req(REVIEWER, "GET", "/api/a/demo/document/comments")).body.map((row: { round: number }) => row.round)).toEqual([2]);
    const all = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
    expect(all.comments.map((row: { round: number }) => row.round)).toEqual([1, 1, 2]);
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(200);
    expect(env.DB.sqlite.query("SELECT * FROM comments").all()).toEqual([]);
    expect(env.DB.sqlite.query("SELECT * FROM comment_exports").all()).toEqual([]);
    expect((await reload(document, keys, true, { "entry.html": { data: new TextEncoder().encode("<p>Revived</p>"), type: "text/html" } })).status).toBe(200);
    expect((await comment(REVIEWER, "Protected after revive")).status).toBe(201);
    expect(() => env.DB.sqlite.exec("DELETE FROM comments")).toThrow("comments are deleted only by teardown");
  });

  test("document-to-review reload retains comments in export and teardown still requires their coverage", async () => {
    await comment(REVIEWER, "Before export");
    await req(ADMIN, "POST", "/api/admin/a/demo/exports");
    await comment(REVIEWER, "After export");
    expect((await reload(def, items, false, fixtureFiles)).status).toBe(200);
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(409);
    const exported = (await req(ADMIN, "POST", "/api/admin/a/demo/exports")).body;
    expect(exported.artifact.kind).toBeUndefined();
    expect(exported.comments.map((row: { text: string }) => row.text)).toEqual(["Before export", "After export"]);
    expect((await req(ADMIN, "DELETE", "/api/admin/a/demo")).status).toBe(200);
    expect(env.DB.sqlite.query("SELECT * FROM comments").all()).toEqual([]);
  });
});

describe("document file bridge route", () => {
  const manifest: Definition = { id: "document-files", kind: "document", title: "Synthetic files", entry: "index.html", form: { fields: [] },
    allow: [REVIEWER], files: { "data.txt": {}, "private.txt": { private: true }, "server.txt": { server_only: true },
      "data.json": {}, "large.txt": {}, "binary.pdf": {} } };
  const bytes = (text: string) => new TextEncoder().encode(text);
  const files = { "index.html": { data: bytes("<html>synthetic</html>"), type: "text/html" },
    "data.txt": { data: bytes("synthetic data"), type: "text/plain" },
    "data.json": { data: bytes('{"synthetic":true}'), type: "application/json" },
    "private.txt": { data: bytes("synthetic secret"), type: "text/plain" },
    "server.txt": { data: bytes("synthetic server secret"), type: "text/plain" },
    "large.txt": { data: new Uint8Array(1024 * 1024 + 1), type: "text/plain" },
    "binary.pdf": { data: bytes("%PDF-fake"), type: "application/pdf" } };
  const header = { "X-Artifacts-Document-File": "1" };
  test("current published manifest, Access and artifact allow-list gate text reads; entry remains sandboxed", async () => {
    expect((await reload(manifest, [], false, files)).status).toBe(200);
    const path = "/api/a/document-files/files/";
    const happy = await req(REVIEWER, "GET", `${path}data.txt`, undefined, header);
    expect(happy.status).toBe(200); expect(happy.body).toBe("synthetic data");
    expect(happy.headers.get("Content-Length")).toBe("14");
    const jsonFile = await req(REVIEWER, "GET", `${path}data.json`, undefined, header);
    expect(jsonFile.status).toBe(200); expect(jsonFile.body).toEqual({ synthetic: true });
    expect((await req(null, "GET", `${path}data.txt`, undefined, header)).status).toBe(401);
    expect((await req("outsider@example.com", "GET", `${path}data.txt`, undefined, header)).status).toBe(404);
    const entry = await req(REVIEWER, "GET", `${path}index.html`);
    expect(entry.status).toBe(200); expect(entry.headers.get("Content-Security-Policy")).toContain("sandbox allow-scripts");
    for (const name of ["index.html", "private.txt", "server.txt", "unknown.txt", "large.txt", "binary.pdf", "data.txt?artifact=demo",
      "a..txt", "%2e%2e%2fdata.txt", "%252e%252e%252fdata.txt", "a%5cdata.txt", "%2fdata.txt", "data.txt%3fx"]) {
      const refused = await req(REVIEWER, "GET", `${path}${name}`, undefined, header);
      expect(refused.status, name).toBe(403);
      expect(refused.body).toEqual({ error: "File request refused", code: "file_refused" });
    }
    for (const name of ["private.txt", "server.txt", "unknown.txt"]) {
      expect((await req(ADMIN, "GET", `${path}${name}`)).status).toBe(403);
    }
    expect((await req(REVIEWER, "GET", "/api/a/demo/files/doc.pdf", undefined, header)).status).toBe(403);
    const prefix = await activeFilesPrefix(env.DB, manifest.id);
    env.FILES.objects.set(`${prefix}unlisted.txt`, { data: bytes("synthetic unlisted"), type: "text/plain" });
    expect((await req(REVIEWER, "GET", `${path}unlisted.txt`, undefined, header)).status).toBe(403);
    env.FILES.objects.delete(`${prefix}data.txt`);
    expect((await req(REVIEWER, "GET", `${path}data.txt`, undefined, header)).status).toBe(403);
  });
  test("publication requires manifest data files as well as the entry", async () => {
    const load = await start(manifest);
    const base = `/api/admin/a/${manifest.id}/loads/${load.body.load}`;
    await req(ADMIN, "PUT", `${base}/files/index.html`, files["index.html"].data, { "Content-Type": "text/html" });
    await req(ADMIN, "PUT", `${base}/items`, { items: [], start: 0 });
    const published = await req(ADMIN, "POST", `${base}/publish`, { items: 0 });
    expect(published.status).toBe(409);
    expect(published.body.error).toContain("data.txt");
    expect((await req(REVIEWER, "GET", `/api/a/${manifest.id}`)).status).toBe(404);
  });
});
