import { expect, test } from "bun:test";
import { updateLayoutFindings } from "../app/sdk/layout-findings";
import { validAnchor, validRequest, BRIDGE_VERSION } from "../app/sdk/protocol";
import { validRevisions } from "../app/sdk/revisions";

const issue = { gate: "clipped-text", element: { tag: "td", id: "supply-total", label: "Supply total", classes: null }, detail: {} };
test("layout findings resolve only after a newer full check of their exact viewport", () => {
  const initial = updateLayoutFindings([], { viewport: "1280x800@1", checkedAt: 10, full: true, issues: [issue] });
  expect(initial[0].status).toBe("open");
  for (const check of [{ viewport: "1920x1080@1", checkedAt: 11, full: true, issues: [] }, { viewport: "1280x800@1", checkedAt: 9, full: true, issues: [] }, { viewport: "1280x800@1", checkedAt: 10, full: true, issues: [] }, { viewport: "1280x800@1", checkedAt: 11, full: false, issues: [] }]) {
    expect(updateLayoutFindings(initial, check)[0].status).toBe("open");
  }
  const resolved = updateLayoutFindings(initial, { viewport: "1280x800@1", checkedAt: 11, full: true, issues: [] });
  expect(resolved[0].status).toBe("resolved");
  expect(initial[0].status).toBe("open");
  const returned = updateLayoutFindings(resolved, { viewport: "1280x800@1", checkedAt: 12, full: true, issues: [issue] });
  expect(returned[0].status).toBe("recurring");
  returned[0].status = "queued";
  expect(updateLayoutFindings(returned, { viewport: "1280x800@1", checkedAt: 13, full: true, issues: [issue] })[0].status).toBe("recurring");
});

test("element targets cannot smuggle selectors, positions or identity; quote anchors keep their contract", () => {
  expect(validAnchor({ type: "ElementSelector", tag: "td", block: "table", rowKey: "sku-blue", columnKey: "price", label: "Blue / Price" })).toBe(true);
  for (const extra of [{ rowIndex: 2 }, { selector: "tr:nth-child(2)" }, { email: "claimed@example.org" }, { nodeId: "../node" }]) {
    expect(validAnchor({ type: "ElementSelector", tag: "div", elementKey: "summary", ...extra })).toBe(false);
  }
  expect(validAnchor({ type: "TextQuoteSelector", exact: "Old passage", prefix: "", suffix: "", block: "chapter-one" })).toBe(true);
  const batch = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), final: false, items: [{ id: "N1", anchor: { type: "ElementSelector", tag: "div", elementKey: "summary" }, text: "Clarify" }] };
  const request = { version: BRIDGE_VERSION, id: "request-1", type: "review", batch };
  expect(validRequest(request)).toBe(true);
  expect(validRequest({ ...request, batch: { ...batch, source: { ref: "another-page" } } })).toBe(false);
  expect(validRequest({ ...request, batch: { ...batch, items: [...batch.items, ...batch.items] } })).toBe(false);
  expect(validRequest({ version: BRIDGE_VERSION, id: "draft-1", type: "drafts", value: "x".repeat(200001) })).toBe(false);
});

test("revision registry rejects duplicate and malformed declarations rather than inventing a diff", () => {
  const registry = { schema: "artifact-revisions/1", revision: "second draft", changes: [{ key: "summary", kind: "updated", summary: "Clarified the source" }] };
  expect(validRevisions(registry)).toBe(true);
  for (const bad of [{ ...registry, schema: "computed-diff" }, { ...registry, changes: [registry.changes[0], registry.changes[0]] }, { ...registry, changes: [{ ...registry.changes[0], key: "../unsafe" }] }, { ...registry, changes: [{ ...registry.changes[0], kind: "unknown" }] }]) expect(validRevisions(bad)).toBe(false);
});
