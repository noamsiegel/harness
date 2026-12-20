import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enqueueReview, runReviewCli, type ReviewBatch } from "../review-outbox";
import { updateLayoutFindings } from "../app/sdk/layout-findings";

type Outbox = { enqueueReview: typeof enqueueReview; runReviewCli: typeof runReviewCli };
const source = await Bun.file(join(import.meta.dir, "../review-outbox.ts")).text();
const layoutSource = await Bun.file(join(import.meta.dir, "../app/sdk/layout-findings.ts")).text();
async function mutated(source: string, before: string, after: string) {
  expect(source.includes(before)).toBe(true);
  const js = new Bun.Transpiler({ loader: "ts", target: "bun" }).transformSync(source.replace(before, after));
  // Runtime-selected mutant, isolated from the production module and other tests.
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}
async function checkOutbox(api: Outbox, rule: "dedupe" | "restore" | "completeness" | "receipt") {
  const project = await mkdtemp(join(tmpdir(), "review-rule-mutation-"));
  const batch: ReviewBatch = { schema: "review-batch/1", id: crypto.randomUUID(), createdAt: new Date().toISOString(), final: false, source: { skill: "create-artifact", ref: "invented" }, items: [{ id: "N1", target: { elementKey: "summary" }, text: "Add a source" }, { id: "N2", target: { elementKey: "diagram" }, text: "Clarify the diagram" }] };
  try {
    await api.enqueueReview(project, batch);
    if (rule === "dedupe") {
      await api.runReviewCli(project, ["take"]);
      expect((await api.enqueueReview(project, batch)).deduplicated).toBe(true);
      expect((await api.runReviewCli(project, ["take"])).output).toContain("No pending");
    } else if (rule === "restore") {
      await api.runReviewCli(project, ["take"]);
      expect((await api.runReviewCli(project, ["restore", batch.id])).exitCode).toBe(0);
      expect(JSON.parse((await api.runReviewCli(project, ["take"])).output)).toEqual(batch);
    } else if (rule === "completeness") expect((await api.runReviewCli(project, ["status"])).exitCode).toBe(1);
    else {
      await api.runReviewCli(project, ["take"]);
      await api.runReviewCli(project, ["done", batch.id, "--item", "N1=applied"]);
      const status = await api.runReviewCli(project, ["status"]);
      expect(status.exitCode).toBe(1); expect(status.output).toContain('"N2"');
    }
  } finally { await rm(project, { recursive: true, force: true }); }
}
for (const [rule, before, after] of [
  ["dedupe", 'for (const state of ["outbox", "taken", "done"]) if', 'for (const state of []) if'],
  ["restore", 'await rename(join(root, "taken", `${id}.json`), join(root, "outbox", `${id}.json`));', 'await Promise.resolve();'],
  ["completeness", 'if (state !== "done" || absent.length) incomplete = true;', 'if (false) incomplete = true;'],
  ["receipt", 'if (state !== "done" || absent.length) incomplete = true;', 'if (state !== "done") incomplete = true;'],
] as const) test(`mutation: ${rule} regression check rejects the broken implementation`, async () => {
  await checkOutbox({ enqueueReview, runReviewCli }, rule);
  const mutant = await mutated(source, before, after) as Outbox;
  await expect(checkOutbox(mutant, rule)).rejects.toThrow();
});

for (const [name, before, after, check] of [
  ["same viewport", 'finding.viewport === check.viewport && ', '', { viewport: "1920x1080@1", checkedAt: 11, full: true, issues: [] }],
  ["full check", 'check.full && ', '', { viewport: "1280x800@1", checkedAt: 11, full: false, issues: [] }],
  ["newer check", 'check.checkedAt > finding.checkedAt && ', '', { viewport: "1280x800@1", checkedAt: 10, full: true, issues: [] }],
] as const) test(`mutation: layout resolution requires ${name}`, async () => {
  const findings = updateLayoutFindings([], { viewport: "1280x800@1", checkedAt: 10, full: true, issues: [{ gate: "clipped-text", detail: {} }] });
  expect(updateLayoutFindings(findings, check)[0].status).toBe("open");
  const mutant = await mutated(layoutSource, before, after) as { updateLayoutFindings: typeof updateLayoutFindings };
  expect(mutant.updateLayoutFindings(findings, check)[0].status).toBe("resolved");
});
