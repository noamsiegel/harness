import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareReload, type ReloadProof, type ReloadSnapshot } from "../reload-check";
import { validateDefinition, validateItem } from "../app/worker/definition";
import { mapAnswers, type ExportBundle } from "../lib/export-map";

const template = { answer_id: "$answer_id", body: "$answer" };
function fixture(): ReloadProof {
  const artifact = validateDefinition({ id: "reload-check-unit", title: "Synthetic reload", allow: ["owner@example.org"], form: { fields: [{
    key: "result", type: "json", schema: { type: "object", additionalProperties: false, properties: { value: { type: "string" } } },
  }] } });
  const nextArtifact = structuredClone(artifact);
  nextArtifact.form.fields[0].schema!.properties.note = { type: ["string", "null"] };
  nextArtifact.form.fields[0].missing_flags = { note: "Optional note missing" };
  const items = ["kept", "removed"].map((key) => validateItem({ key: `synthetic-${key}`, title: `Synthetic ${key}` }, artifact));
  const nextItems = [{ ...items[0], title: "Synthetic updated title" }, { key: "synthetic-added", title: "Synthetic added" }];
  const seeded = items.map((item, index) => ({ id: index + 1, round: 1, item_key: item.key, email: "owner@example.org", created_at: `2026-11-25T00:00:0${index}Z`, body: { choice: null, fields: { result: { value: `synthetic-${index}` } } } }));
  const expected = Object.fromEntries(items.map((item) => [item.key, ["Optional note missing"]]));
  const raw: ExportBundle = { artifact, items, answers: seeded, current_round: 1, flags: { 1: [], 2: [] }, export: { id: 1, max_answer_id: 2, answers: 2, sha256: "synthetic", created_at: "2026-11-25T00:00:03Z" } };
  const afterRaw: ExportBundle = { ...structuredClone(raw), artifact: nextArtifact, items: [...nextItems, { ...items[1], on_page: false }], flags: { 1: expected[items[0].key], 2: expected[items[1].key] } };
  const snapshot = (bundle: ExportBundle): ReloadSnapshot => ({
    raw: structuredClone(bundle), mapped: mapAnswers(bundle, template, { all: true }),
    gets: Object.fromEntries(bundle.items.map((item) => {
      const answer = bundle.answers.find((entry) => entry.item_key === item.key);
      return [item.key, { item, mine: answer ? { id: answer.id, created_at: answer.created_at, body: answer.body } : null, flags: answer ? bundle.flags![answer.id] : [] }];
    })),
    page: { artifact: bundle.artifact, items: bundle.items.filter((item) => item.on_page !== false).map((item) => ({ key: item.key })), status: bundle.items.filter((item) => item.on_page !== false).map((item) => ({ key: item.key, mine: seeded.some((answer) => answer.item_key === item.key), flags: bundle.answers.some((answer) => answer.item_key === item.key) ? expected[item.key] : [] })) },
  });
  const before = snapshot(raw);
  before.page.status.forEach((status) => { status.flags = []; });
  // Detach GET bodies from raw bodies so each failure tests its actual producer.
  return structuredClone({ id: artifact.id, old: { artifact, items }, next: { artifact: nextArtifact, items: nextItems }, seeded, before, after: snapshot(afterRaw), expected });
}

test("same-id reload retains history, changed item definitions and archived exports with exact flags", () => {
  expect(compareReload(fixture())).toHaveLength(5);
});

test("definitions without allow compare their Worker JSON representation", () => {
  const proof = fixture();
  for (const definition of [proof.old.artifact, proof.next.artifact]) definition.allow = undefined;
  for (const snapshot of [proof.before, proof.after]) {
    snapshot.raw.artifact = JSON.parse(JSON.stringify({ ...snapshot.raw.artifact, allow: undefined }));
    snapshot.page.artifact = JSON.parse(JSON.stringify(snapshot.page.artifact));
  }
  expect(compareReload(proof)).toHaveLength(5);
  proof.after.raw.artifact.title = "Unexpected title";
  expect(() => compareReload(proof)).toThrow("after: raw definition changed");
});

const failures: [string, (proof: ReloadProof) => void, string][] = [
  ["changed raw body", (p) => { p.after.raw.answers[0] = { ...p.after.raw.answers[0], body: { choice: null, fields: { result: { value: "changed" } } } }; }, "raw answer history"],
  ["changed GET body", (p) => { p.after.gets["synthetic-kept"].mine = { ...p.after.gets["synthetic-kept"].mine!, body: { choice: null, fields: { result: { value: "changed" } } } }; }, "GET answer"],
  ["lost raw answer", (p) => { p.after.raw.answers.pop(); }, "raw answer history"],
  ["lost GET answer", (p) => { p.after.gets["synthetic-removed"].mine = null; }, "GET answer"],
  ["changed id", (p) => { p.after.gets["synthetic-kept"].mine!.id = 99; }, "GET answer"],
  ["changed timestamp", (p) => { p.after.raw.answers[0] = { ...p.after.raw.answers[0], created_at: "changed" }; }, "raw answer history"],
  ["extra raw flag", (p) => { p.after.raw.flags![1] = ["Optional note missing", "extra"]; }, "raw flags"],
  ["missing raw flag", (p) => { p.after.raw.flags![1] = []; }, "raw flags"],
  ["unknown raw flag key", (p) => { p.after.raw.flags![99] = []; }, "raw flags"],
  ["extra GET flag", (p) => { p.after.gets["synthetic-kept"].flags = ["Optional note missing", "extra"]; }, "GET flags"],
  ["missing GET flag", (p) => { p.after.gets["synthetic-kept"].flags = []; }, "GET flags"],
  ["extra mapped flag", (p) => { (p.after.mapped[0] as Record<string, unknown>).flags = ["Optional note missing", "extra"]; }, "mapped flags"],
  ["missing mapped flag", (p) => { delete (p.after.mapped[0] as Record<string, unknown>).flags; }, "mapped flags"],
  ["null baseline mapped flags", (p) => { (p.before.mapped[0] as Record<string, unknown>).flags = null; }, "before: mapped flags"],
  ["phantom GET answer on added item", (p) => { p.after.gets["synthetic-added"].mine = p.after.gets["synthetic-kept"].mine; }, "unexpected GET answer"],
  ["extra status flag", (p) => { p.after.page.status[0].flags = ["Optional note missing", "extra"]; }, "status flags"],
  ["removed item dropped from raw export", (p) => { p.after.raw.items = p.after.raw.items.filter((item) => item.key !== "synthetic-removed"); }, "raw items"],
  ["removed item dropped from mapped export", (p) => { p.after.mapped.pop(); }, "mapped answer lost"],
  ["removed item not annotated in GET", (p) => { p.after.gets["synthetic-removed"].item = { key: "synthetic-removed", title: "Synthetic removed" }; }, "GET item"],
  ["removed item not annotated in mapped export", (p) => { delete (p.after.mapped[1] as Record<string, unknown>).on_page; }, "mapped membership"],
  ["active item changed outside new definition", (p) => { p.after.raw.items[0] = { ...p.after.raw.items[0], title: "wrong" }; }, "raw items"],
  ["page membership changed", (p) => { p.after.page.items.push({ key: "synthetic-removed" }); }, "page membership"],
  ["answered status lost", (p) => { p.after.page.status[0].mine = false; }, "answered status"],
  ["mapped content changed", (p) => { (p.after.mapped[0] as Record<string, unknown>).body = { choice: null, fields: {} }; }, "mapped content changed"],
  ["missing expectation", (p) => { delete p.expected["synthetic-removed"]; }, "expectations must cover"],
  ["empty evidence", (p) => { p.seeded = []; }, "no seeded answers"],
  ["baseline already flagged", (p) => { p.before.raw.flags![1] = ["extra"]; }, "before: raw flags"],
];
for (const [name, mutate, message] of failures) test(name, () => {
  const proof = fixture();
  mutate(proof);
  expect(() => compareReload(proof)).toThrow(message);
});

test("live-looking id and existing output refuse before config or network access", () => {
  const out = mkdtempSync(join(tmpdir(), "reload-check-preflight-"));
  try {
    for (const [args, error] of [
      [["--id", "live-review", "--out", join(out, "unused")], "--id must be a throwaway"],
      [["--id", "reload-check-unit", "--out", out], "--out already exists"],
    ] as const) {
      const result = Bun.spawnSync(["bun", join(import.meta.dir, "../reload-check.ts"), ...args, "--config", join(out, "missing-config.json")], { stdout: "pipe", stderr: "pipe" });
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain(error);
      expect(result.stderr.toString()).not.toContain("missing-config");
    }
    const dangling = join(out, "dangling");
    symlinkSync(join(out, "missing"), dangling);
    const result = Bun.spawnSync(["bun", join(import.meta.dir, "../reload-check.ts"), "--id", "reload-check-unit", "--out", dangling], { stdout: "pipe", stderr: "pipe" });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("--out already exists");
  } finally { rmSync(out, { recursive: true, force: true }); }
});

for (const invalidStatus of [400, 403]) test(`report preserves probe evidence on HTTP ${invalidStatus}`, async () => {
  const proof = fixture();
  const root = mkdtempSync(join(tmpdir(), "reload-check-report-"));
  const workerError = "result.value: synthetic validation detail";
  let snapshot = proof.before;
  let appended: ReloadProof["seeded"][number] | undefined;
  let seedIndex = 0;
  const admin = `/api/admin/a/${proof.id}`;
  let load = "", stagedItems = 0;
  let stagedSnapshot: ReloadSnapshot | undefined;
  const server = Bun.serve({
    hostname: "localhost", port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/api/artifacts") return Response.json({ artifacts: [], retired: [] });
      if (path === "/api/me") return Response.json({ admin: true });
      if (path === `${admin}/inventory`) return Response.json({ base: "", items: [] });
      if (request.method === "POST" && path === `${admin}/loads`) {
        const definition = await request.json();
        stagedSnapshot = definition.form.fields[0].missing_flags ? proof.after : proof.before;
        stagedItems = 0;
        load = stagedSnapshot === proof.before ? "00000000-0000-4000-8000-000000000001" : "00000000-0000-4000-8000-000000000002";
        return Response.json({ load }, { status: 201 });
      }
      if (request.method === "PUT" && path === `${admin}/loads/${load}/items` && stagedSnapshot) {
        const body = await request.json() as { items: unknown[]; start: number };
        if (body.start !== stagedItems) return Response.json({ error: "unexpected item chunk" }, { status: 409 });
        stagedItems += body.items.length;
        return Response.json({ ok: true });
      }
      if (request.method === "POST" && path === `${admin}/loads/${load}/publish` && stagedSnapshot) {
        const body = await request.json() as { items: number };
        if (body.items !== stagedItems) return Response.json({ error: "item count mismatch" }, { status: 409 });
        snapshot = stagedSnapshot;
        stagedSnapshot = undefined;
        return Response.json({ ok: true });
      }
      if (path.endsWith("/answers")) {
        const body = await request.json();
        if (body.fields.unknown) return Response.json({ error: workerError }, { status: invalidStatus });
        if (snapshot === proof.before) {
          const { item_key: _itemKey, ...answer } = proof.seeded[seedIndex++];
          return Response.json(answer, { status: 201 });
        }
        appended = { ...proof.seeded[0], id: 3, created_at: "2026-11-25T00:00:04Z", body };
        const { item_key: _itemKey, ...answer } = appended;
        return Response.json(answer, { status: 201 });
      }
      if (path.endsWith("/exports")) return Response.json({
        ...snapshot.raw, answers: appended ? [...snapshot.raw.answers, appended] : snapshot.raw.answers,
      });
      if (path.startsWith(admin)) return Response.json({ error: "unexpected admin route" }, { status: 404 });
      const key = path.split("/items/")[1];
      if (key) {
        const view = snapshot.gets[key];
        return Response.json(appended?.item_key === key ? {
          ...view, mine: { id: appended.id, created_at: appended.created_at, body: appended.body },
        } : view);
      }
      return Response.json(snapshot.page);
    },
  });
  try {
    for (const [name, bundle] of [["old", proof.old], ["new", proof.next]] as const) {
      const dir = join(root, name);
      mkdirSync(dir);
      writeFileSync(join(dir, "artifact.json"), JSON.stringify(bundle.artifact));
      writeFileSync(join(dir, "items.jsonl"), bundle.items.map((item) => JSON.stringify(item)).join("\n"));
    }
    writeFileSync(join(root, "old/answers.jsonl"), proof.seeded.map(({ item_key, body }) => JSON.stringify({ item_key, body })).join("\n"));
    writeFileSync(join(root, "new/expected-flags.json"), JSON.stringify(proof.expected));
    writeFileSync(join(root, "config.json"), JSON.stringify({ url: `http://localhost:${server.port}` }));
    writeFileSync(join(root, "invalid.json"), JSON.stringify({ item_key: "synthetic-kept", body: { choice: null, fields: { unknown: "synthetic" } } }));
    writeFileSync(join(root, "legacy.json"), JSON.stringify({ item_key: "synthetic-kept", body: proof.seeded[0].body, omitted_field: "result.note" }));
    const child = Bun.spawn(["bun", join(import.meta.dir, "../reload-check.ts"),
      "--id", proof.id, "--old", join(root, "old"), "--new", join(root, "new"), "--out", join(root, "report"),
      "--config", join(root, "config.json"), "--invalid", join(root, "invalid.json"), "--legacy", join(root, "legacy.json"),
    ], { stdout: "pipe", stderr: "pipe" });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect({ code, failure: code === 0 ? "" : stderr }).toEqual({
      code: invalidStatus === 400 ? 0 : 1,
      failure: invalidStatus === 400 ? "" : "FAIL reload-check: invalid body: expected validation HTTP 400/422, got 403\n",
    });
    const report = JSON.parse(readFileSync(join(root, "report/report.json"), "utf8"));
    expect(report.checks.find((check: { check: string }) => check.check === "Worker refuses invalid body without appending")).toMatchObject({
      result: invalidStatus === 400 ? "PASS" : "FAIL", http_status: invalidStatus, worker_error: workerError,
    });
    if (invalidStatus === 400) {
      expect(report.checks.find((check: { check: string }) => check.check === "legacy optional omission appends unchanged")).toMatchObject({ result: "PASS", answer_id: 3 });
      expect(stdout).toContain("PASS final export covers probe saves and unchanged original history");
    }
  } finally {
    server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});
