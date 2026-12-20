import { expect, test } from "bun:test";
import { dataLeafPaths, type DataDisplay, validateDefinition, validateItem } from "../app/worker/definition";
import { readableDate, readableText } from "../app/src/lib/values";
import { fieldDisplay } from "../app/src/components/answer-form";

const definition = (rules: DataDisplay[]) => validateDefinition({ id: "synthetic-display", title: "Synthetic display", layout: { data_display: rules }, form: { fields: [] } });
test("empty, null, nested-array and arbitrary evidence values keep their declared families", () => {
  const def = definition([{ path: "records[].value.**", display: "on_demand", label: "Evidence value" }, { path: "empty[]", display: "hidden" }]);
  for (const value of [null, [], ["synthetic"], [[1]], { nested: [true] }]) expect(() => validateItem({ key: "synthetic-one", data: { records: [{ value }], empty: [] } }, def)).not.toThrow();
  expect(dataLeafPaths({ a: [[], null], b: {} })).toEqual(["a[][]", "a[]", "b"]);
});

test("display declarations reject unknown classes, missing labels, duplicate paths and unsupported units", () => {
  for (const rules of [[{ path: "a", display: "other" }], [{ path: "a", display: "show" }], [{ path: "a", display: "on_demand" }], [{ path: "a", display: "hidden" }, { path: "a", display: "hidden" }], [{ path: "a", display: "hidden", format: "unknown" }]]) expect(() => definition(rules as DataDisplay[])).toThrow();
  expect(() => definition([{ path: "a", display: "show", label: "A", value_labels: { synthetic: "" } }])).toThrow("value labels");
  expect(() => definition([{ path: "a", display: "show", label: "A", value_labels: {} }])).toThrow("value labels");
});

test("reading surfaces format technical strings without changing their saved producer record", () => {
  const raw = "notice_window_closed at 2026-07-31T19:01:57.645592Z; -5000 cents; 01234567-89ab-cdef-0123-456789abcdef; " + "a".repeat(64);
  expect(readableText(raw)).toBe("notice window closed at Jul 31, 2026; -$50.00; reference 01234567; reference aaaaaaaa");
  expect(readableText("Payment on 2026-10-05")).toBe("Payment on Oct 5, 2026");
  expect(readableText("A 5000-cent fine and 1 cent credit")).toBe("A $50.00 fine and $0.01 credit");
  expect(readableText("Invalid 2026-02-30")).toBe("Invalid 2026-02-30");
});

test("reference labels are producer-declared and malformed resolution contracts fail closed", () => {
  const load = (reference: unknown, identity = true) => validateDefinition({ id: "synthetic-reference", title: "Reference", form: { fields: [{ key: "value", type: "json", schema: {
    type: "object", additionalProperties: false, properties: { id: { type: "string", display: { identity, reference } } },
  } }] } });
  const subject = { kind: "subject", path: "subject.0", same: "Subject account", different: "Different account", missing: "Account unknown" };
  const record = { kind: "record", path: "records[].lines[]", value: "id", label: [{ path: "description" }, { path: "amount", format: "usd_cents" }], missing: "Record unavailable" };
  expect(() => load(subject)).not.toThrow();
  expect(() => load(record)).not.toThrow();
  for (const reference of [{ ...subject, same: "" }, { ...subject, path: "../other" }, { ...record, label: [] }, { ...record, label: [{ path: "amount", format: "other" }] }, { ...record, missing: "" }, { ...record, extra: true }]) expect(() => load(reference)).toThrow();
  expect(() => load(subject, false)).toThrow("reference requires identity or count");
});

test("one date formatter serves captions, tables, record labels and timed strings", () => {
  expect(readableDate("2026-07-20")).toBe("Jul 20, 2026");
  expect(readableDate("2026-07-20T19:01:57.645592Z")).toBe("Jul 20, 2026");
  expect(readableDate("2026-02-30")).toBeNull();
  expect(readableDate(null)).toBeNull();
});

test("cents copy formatting consumes complete integer tokens, never decimal suffixes", () => {
  for (const [raw, shown] of [
    ["5000 cents", "$50.00"], ["5000-cent", "$50.00"], ["1,500 cents", "$15.00"],
    ["0.15 cents", "0.15 cents"], ["-250 cents", "-$2.50"],
    ["-1,500 cents", "-$15.00"], ["12,50 cents", "12,50 cents"], ["1234,500 cents", "1234,500 cents"],
  ]) expect(readableText(raw!), raw).toBe(shown);
});

test("validation bounds do not change readable text, money or reference summaries", () => {
  expect(fieldDisplay({ type: "string", minLength: 2 }, "Readable text")).toBe("Readable text");
  expect(fieldDisplay({ type: "integer", maximum: 2500, display: { format: "usd_cents" } }, 2500)).toBe("$25.00");
  expect(fieldDisplay({ type: "array", minItems: 2, items: { type: "string" }, display: { summary: "count" } }, ["one", "two"])).toBe("2 references");
});
