import { expect, test } from "bun:test";
import { dataDisplayRule, type Definition, type Item } from "../app/worker/definition";
import { listItems, startLoad, stageItems, publishLoad } from "../app/worker/store";
import { fakeD1, fakeR2 } from "./fakes";

const def = { id: "synthetic-summary", title: "Synthetic", form: { fields: [{ key: "decision", type: "select", options: ["yes", "no"] }] } } as Definition;

test("the page summary reads items without their data; the full item keeps it", async () => {
  const db = fakeD1();
  const load = await startLoad(db, def, "admin@example.com", "2026-11-26T00:00:00Z");
  const item = { key: "synthetic-1", title: "One", options: [{ id: "a", label: "A", value: { decision: "yes" } }], data: { ledger: Array.from({ length: 50 }, (_, i) => ({ line: i })) } } as Item;
  await stageItems(db, def.id, load, [item]);
  await publishLoad(db, fakeR2(), def.id, load, 1, "2026-11-26T00:00:00Z");
  const [summary] = await listItems(db, def.id, false, false);
  expect(summary).toEqual({ key: "synthetic-1", title: "One", options: item.options } as Item);
  const [full] = await listItems(db, def.id);
  expect(full.data).toEqual(item.data);
});

test("display rules compile once per rule list and still match by pattern and subtree", () => {
  const rules = [{ path: "case.*.amount", display: "show" }, { path: "votes[].evidence.**", display: "on_demand" }] as NonNullable<NonNullable<Definition["layout"]>["data_display"]>;
  const layout = { layout: { data_display: rules } } as Pick<Definition, "layout">;
  expect(dataDisplayRule(layout, "case.record.amount")?.display).toBe("show");
  expect(dataDisplayRule(layout, "case.record.other")).toBeUndefined();
  expect(dataDisplayRule(layout, "votes[].evidence")?.display).toBe("on_demand");
  expect(dataDisplayRule(layout, "votes[].evidence[]")?.display).toBe("on_demand");
  expect(dataDisplayRule(layout, "votes[].evidence.value[]")?.display).toBe("on_demand");
  // A fresh wrapper around the same rule list reuses the compiled rules and gives the same answer.
  expect(dataDisplayRule({ layout: { data_display: rules } } as Pick<Definition, "layout">, "case.x.amount")?.display).toBe("show");
});
