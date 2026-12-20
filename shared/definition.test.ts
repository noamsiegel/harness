import { expect, test } from "bun:test";
import { validateLifecycle } from "./lifecycle.ts";

const valid = { name: "demo", stages: [{ name: "intake", evidence: { title: "text" } }, { name: "done", evidence: { proof: "text" } }] };
const invalid: [string, unknown][] = [
  ["null", null], ["unknown field", { ...valid, unexpected: true }], ["name", { ...valid, name: "Bad" }],
  ["no stages", { ...valid, stages: [] }], ["stage field", { ...valid, stages: [valid.stages[0], { name: "done", evidence: { proof: "text" }, extra: true }] }],
  ["stage name", { ...valid, stages: [valid.stages[0], { name: "bad stage", evidence: { proof: "text" } }] }],
  ["duplicate", { ...valid, stages: [valid.stages[0], valid.stages[0]] }],
  ["empty evidence", { ...valid, stages: [valid.stages[0], { name: "done", evidence: {} }] }],
  ["evidence key", { ...valid, stages: [valid.stages[0], { name: "done", evidence: { "bad-key": "text" } }] }],
  ["shape", { ...valid, stages: [valid.stages[0], { name: "done", evidence: { proof: "unknown" } }] }],
  ["same-head", { ...valid, stages: [valid.stages[0], { name: "done", evidence: { ready: "same-head" } }] }],
  ["condition", { ...valid, stages: [valid.stages[0], { name: "done", evidence: { proof: "text" }, complete_when: { key: "proof", equals: false } }] }],
  ["intake", { ...valid, stages: [{ name: "start", evidence: { title: "text" } }, valid.stages[1]] }],
  ["merge gate", { ...valid, stages: [valid.stages[0], { name: "merged", evidence: { head: "oid" } }] }],
];
test("valid definition retains its stage and evidence contract", () => { expect(validateLifecycle(valid)).toEqual(valid); });
for (const [name, value] of invalid) test(`definition rejects ${name}`, () => { expect(() => validateLifecycle(value)).toThrow(); });
