import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enqueueReview, runReviewCli, type ReviewBatch } from "../review-outbox";
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(p => rm(p, { recursive: true, force: true }))); });
async function room() { const root = await mkdtemp(join(tmpdir(), "artifact-outbox-")); roots.push(root); return root; }
const batch = (): ReviewBatch => ({ schema: "review-batch/1", id: crypto.randomUUID(), source: { skill: "create-artifact", ref: "sample" }, createdAt: "2026-01-02T00:00:00.000Z", final: false,
  items: [{ id: "N1", target: { type: "ElementSelector", elementKey: "summary" }, text: "Clarify the total" }, { id: "N2", target: { slide: "overview" }, text: "Add evidence" }] });

test("Send is atomic and idempotent in pending, taken and done states, including concurrent retries", async () => {
  const project = await room(), b = batch();
  const results = await Promise.all([enqueueReview(project, b), enqueueReview(project, b)]);
  expect(results.filter(r => r.deduplicated)).toHaveLength(1);
  expect(await readdir(join(project, ".review/outbox"))).toEqual([`${b.id}.json`]);
  for (const state of ["outbox", "taken", "done"]) {
    if (state === "taken") expect(JSON.parse((await runReviewCli(project, ["take"])).output)).toEqual(b);
    if (state === "done") expect((await runReviewCli(project, ["done", b.id, "--item", "N1=applied", "--item", "N2=needs-evidence:Missing citation"])).exitCode).toBe(0);
    expect(await enqueueReview(project, { ...b, items: [{ ...b.items[0], text: "Retry must not replace content" }] })).toEqual({ id: b.id, deduplicated: true });
    expect(JSON.parse(await readFile(join(project, ".review", state, `${b.id}.json`), "utf8")).items).toEqual(b.items);
  }
  expect((await runReviewCli(project, ["take"])).output).toContain("No pending");
});

test("failed consumer delivery restores the exact oldest batch for a second take", async () => {
  const project = await room(), oldest = batch(), newer = { ...batch(), createdAt: "2026-01-03T00:00:00.000Z" };
  await enqueueReview(project, newer); await enqueueReview(project, oldest);
  expect(JSON.parse((await runReviewCli(project, ["take"])).output)).toEqual(oldest);
  expect((await runReviewCli(project, ["restore", oldest.id])).exitCode).toBe(0);
  expect(await readdir(join(project, ".review/taken"))).toEqual([]);
  expect(JSON.parse((await runReviewCli(project, ["take"])).output)).toEqual(oldest);
  expect((await runReviewCli(project, ["restore", "../../outside"])).exitCode).toBe(2);
});

test("every submitted note needs a valid disposition; partial receipts remain incomplete", async () => {
  const project = await room(), b = batch(); await enqueueReview(project, b);
  expect((await runReviewCli(project, ["status"])).exitCode).toBe(1);
  expect((await runReviewCli(project, ["done", b.id, "--item", "N1=applied"])).exitCode).toBe(2);
  await runReviewCli(project, ["take"]);
  expect((await runReviewCli(project, ["status"])).exitCode).toBe(1);
  expect((await runReviewCli(project, ["done", b.id, "--item", "N9=declined"])).exitCode).toBe(2);
  expect((await runReviewCli(project, ["done", b.id, "--item", "N1=working"])).exitCode).toBe(2);
  expect((await runReviewCli(project, ["done", b.id, "--item", "N1=applied"])).exitCode).toBe(1);
  const partial = await runReviewCli(project, ["status"]); expect(partial.exitCode).toBe(1); expect(partial.output).toContain('"N2"');
  expect((await runReviewCli(project, ["done", b.id, "--item", "N2=declined:Not supported by the source"])).exitCode).toBe(0);
  expect((await runReviewCli(project, ["status"])).exitCode).toBe(0);
  expect(await enqueueReview(project, b)).toEqual({ id: b.id, deduplicated: true });
});

test("malformed, duplicate-item, oversized and path-like submissions never enter the queue", async () => {
  const project = await room(), b = batch();
  for (const invalid of [{ ...b, id: "../../outside" }, { ...b, createdAt: "not-a-date" }, { ...b, items: [b.items[0], b.items[0]] }, { ...b, items: [] }, { ...b, items: [{ ...b.items[0], text: "x".repeat(20001) }] }, { ...b, items: [{ ...b.items[0], target: { payload: "x".repeat(262144) } }] }]) {
    await expect(enqueueReview(project, invalid)).rejects.toThrow("Invalid review batch");
  }
  expect((await runReviewCli(project, ["status"])).exitCode).toBe(0);
});

test("presentation review batches retain the renamed skill when taken", async () => {
  const project = await room(), b = batch();
  b.source.skill = "create-presentation";
  await enqueueReview(project, b);
  expect(JSON.parse((await runReviewCli(project, ["take"])).output)).toEqual(b);
});
