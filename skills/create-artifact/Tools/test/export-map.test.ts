import { describe, expect, test } from "bun:test";
import { type ExportBundle, mapAnswers } from "../lib/export-map";

const bundle: ExportBundle = {
  artifact: { id: "demo", title: "Demo", form: { choose: true, fields: [] } },
  current_round: 1,
  items: [
    { key: "s1", data: { case_id: "c1" }, options: [{ id: "claude", value: { outcome: { kind: "new_record" } } }] },
    { key: "s2", data: { case_id: "c2" }, options: [] },
  ],
  answers: [
    { id: 1, round: 1, item_key: "s1", email: "a@example.com", created_at: "t1", body: { choice: "claude", fields: { rationale: "old" } } },
    { id: 2, round: 1, item_key: "s1", email: "a@example.com", created_at: "t2", body: { choice: "claude", fields: { rationale: "new" } } },
    { id: 3, round: 1, item_key: "s2", email: "a@example.com", created_at: "t3", body: { choice: null, fields: { outcome: { kind: "typed" }, rationale: "r" } } },
  ],
  export: { id: 1, max_answer_id: 3, answers: 3, sha256: "x", created_at: "t" },
};

const template = {
  case_id: "$item.data.case_id",
  outcome: { $first: ["$answer.fields.outcome", "$option.value.outcome"] },
  rationale: "$answer.fields.rationale",
  adjudicator: "$email",
  decision: { $first: ["$answer.fields.decision", "accept"] },
  note: "$$literal",
};

describe("mapAnswers", () => {
  test("latest answer per item and reviewer, picked option or typed value", () => {
    expect(mapAnswers(bundle, template)).toEqual([
      { case_id: "c1", outcome: { kind: "new_record" }, rationale: "new", adjudicator: "a@example.com", decision: "accept", note: "$literal" },
      { case_id: "c2", outcome: { kind: "typed" }, rationale: "r", adjudicator: "a@example.com", decision: "accept", note: "$literal" },
    ]);
  });

  test("--all keeps superseded answers in order", () => {
    expect(mapAnswers(bundle, { id: "$answer_id", r: "$answer.fields.rationale" }, { all: true })).toEqual([
      { id: 1, r: "old" },
      { id: 2, r: "new" },
      { id: 3, r: "r" },
    ]);
  });

  test("typos in a template root fail loudly", () => {
    expect(() => mapAnswers(bundle, { x: "$itme.key" })).toThrow("unknown template root");
  });
});

test("mapped export adds current review flags beside content while raw answers remain byte-identical", () => {
  const copy = structuredClone(bundle);
  copy.artifact.form.fields = [{
    key: "outcome", type: "json", schema: { type: "object", additionalProperties: false, properties: {
      kind: { type: "string", enum: ["new_record", "typed"] }, record_reason: { type: ["string", "null"] },
    } }, active_when: { record_reason: { property: "kind", equals: "new_record" } }, missing_flags: { record_reason: "Record reason missing" },
  }];
  copy.answers[1].body.fields.outcome = { kind: "new_record" };
  const raw = JSON.stringify(copy.answers);
  const rows = mapAnswers(copy, template) as Record<string, unknown>[];
  expect(rows[0].flags).toEqual(["Record reason missing"]);
  expect(rows[1].flags).toEqual([]);
  expect(rows[0].outcome).toEqual({ kind: "new_record" });
  expect(JSON.stringify(copy.answers)).toBe(raw);
});

test("incomplete-only declarations add mapped flags without changing the raw answer or cross-kind fields", () => {
  const copy = structuredClone(bundle);
  copy.artifact.form.fields = [{
    key: "outcome", type: "json", schema: { type: "object", additionalProperties: false, properties: {
      kind: { type: "string", enum: ["exception"] }, reason: { type: ["string", "null"], title: "Exception reason" }, not_billable: { type: ["string", "null"] },
    } }, value_rules: { property: "kind", cases: { exception: { required: ["reason"] } } },
  }];
  copy.answers[1].body.fields.outcome = { kind: "exception", not_billable: "payment" };
  const bytes = JSON.stringify(copy.answers);
  expect((mapAnswers(copy, template) as Record<string, unknown>[])[0]).toMatchObject({
    outcome: { kind: "exception", not_billable: "payment" }, flags: ["Incomplete: exception needs Exception reason"],
  });
  expect(JSON.stringify(copy.answers)).toBe(bytes);
});
