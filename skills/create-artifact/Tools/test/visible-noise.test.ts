import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { detectMachineNoise, measureVisibleNoise, rawCentsValues, visibleNoiseScript } from "../app/scripts/visible-noise";

const uuid = "12345678-1234-4abc-8def-123456789abc";
const hash = "0123456789abcdef".repeat(2);

for (const [kind, text] of [
  ["uuid", uuid],
  ["uuid", uuid.toUpperCase()],
  ["hex-hash", hash],
  ["hex-hash", hash.repeat(2).toUpperCase()],
  ["snake-case", "amount_cents"],
  ["snake-case", "letter_1_event_2_status"],
  ["snake-case", "NEW_RECORD"],
  ["key-value", "slot=1"],
  ["key-value", "type=Organization"],
  ["iso-timestamp", "2026-11-25T14:03:02.123Z"],
  ["iso-timestamp", "2026-11-25T14:03:02+03:00"],
  ["iso-timestamp", "2026-11-25 14:03"],
] as const) {
  test(`detects ${kind}: ${text}`, () => {
    expect(detectMachineNoise(`Review: ${text}.`)).toContainEqual({ kind, text, index: 8 });
  });
}

test("short hashes, ordinary words, human dates, counts and years are not machine noise", () => {
  expect(detectMachineNoise("Record amount · Covered by record · abcdef0123456789 · 2026-11-25 · Nov 25, 2026 · 2026 · 12500 items · 1 = 1 · a == b")).toEqual([]);
});

test("counts beside a label stay counts even when they equal a producer cents value", () => {
  for (const text of ["Disagreements (250)", "10 accounts", "9 other accounts", "2196 ledger lines"]) {
    expect(detectMachineNoise(text, [250, 10, 9, 2196]), text).toEqual([]);
  }
  // Discriminates the count forms from a bare producer value in parentheses.
  expect(detectMachineNoise("(250)", [250])).toEqual([{ kind: "raw-cents", text: "250", index: 1 }]);
});

test("raw cents come from producer values or an explicit monetary label, not every integer", () => {
  expect(detectMachineNoise("12500", [12500])).toEqual([{ kind: "raw-cents", text: "12500", index: 0 }]);
  expect(detectMachineNoise("12500")).toEqual([]);
  for (const text of ["Amount: 12500", "Balance 12500", "Fine = -125", "Record: +25", "Total: 12,500"])
    expect(detectMachineNoise(text).some((finding) => finding.kind === "raw-cents"), text).toBe(true);
  expect(detectMachineNoise("Credit: -12500", [-12500])).toContainEqual({ kind: "raw-cents", text: "-12500", index: 8 });
});

test("an explicit money unit is required even when the producer cents value is known", () => {
  for (const text of ["$12500", "$ 12500", "USD 12500", "12500 USD", "12500 dollars", "12500 cents", "12500¢", "12500 (USD)", "$125.00", "125.00 USD"])
    expect(detectMachineNoise(text, [12500, 125]), text).toEqual([]);
  // Units only excuse that number, not the raw amount elsewhere in the sentence.
  expect(detectMachineNoise("$12500; 12500", [12500])).toEqual([{ kind: "raw-cents", text: "12500", index: 8 }]);
});

test("rendered native-control currency context excuses only bare numeric values", () => {
  expect(detectMachineNoise("25", [25], "USD")).toEqual([]);
  expect(detectMachineNoise("25", [25])).toEqual([{ kind: "raw-cents", text: "25", index: 0 }]);
  const technical = `${uuid} ${hash} amount_cents 2026-11-25T12:00Z`;
  expect(detectMachineNoise(technical, [25], "USD")).toEqual(detectMachineNoise(technical, [25]));
});

test("dates and explicit counts do not become cents on numeric collisions", () => {
  for (const text of ["2026-11-25", "11/25/2026", "Nov 25, 2026", "July 25 posting", "Nov 25 notice", "25 items", "25 pages", "25 votes", "25 notices", "25 fields", "25 of 50", "25 / 50"])
    expect(detectMachineNoise(text, [2026, 11, 25, 50]), text).toEqual([]);
});

test("semantic progress, field counts, source ordinals and percentages survive cents collisions", () => {
  for (const text of [
    "0 answered", "108 remaining", "Edit 7 agreed fields", "1 more field below, 1 required",
    "Notice IDs: 1 reference", "PDF 1", "Image 20", "Page 1 of 20", "Cited p. 1",
    "Existing records (7)", "All items (108)", "100%", "20% zoom",
  ]) expect(detectMachineNoise(text, [0, 1, 7, 20, 100, 108]), text).toEqual([]);
  // The same values without quantity context still fail, including small cents.
  for (const value of [0, 1, 7, 20, 100])
    expect(detectMachineNoise(String(value), [value]), String(value)).toContainEqual({ kind: "raw-cents", text: String(value), index: 0 });
  expect(detectMachineNoise("Amount: 7 required", [7])).toContainEqual({ kind: "raw-cents", text: "7", index: 8 });
});

test("keyboard, page and count context never excuse nonnumeric machine text", () => {
  const technical = `${uuid} ${hash} amount_cents 2026-11-25T12:00Z`;
  for (const context of ["keyboard", "page", "count"] as const) {
    expect(detectMachineNoise("1", [1], context)).toEqual([]);
    expect(detectMachineNoise(technical, [1], context)).toEqual(detectMachineNoise(technical, [1]));
  }
});

test("a money-looking value inside an identifier is not a second raw-cents finding", () => {
  expect(detectMachineNoise("letter_12500_stage", [12500])).toEqual([
    { kind: "snake-case", text: "letter_12500_stage", index: 0 },
  ]);
});

test("producer cents collection traverses nested synthetic records and keeps exact safe integers", () => {
  expect(rawCentsValues({
    amount_cents: 12500,
    votes: [{ value: { letter_1_amount_cents: -25 } }, { amount_cents: 12500 }],
    context: { cents: 0, count: 12500, amount_cents: "500", invalid_cents: 1.5, unsafe_cents: Number.MAX_SAFE_INTEGER + 1 },
  })).toEqual([12500, -25, 0]);
});

test("the classifier remains self-contained when serialized for the browser", () => {
  const serialized = new Function(`return (${detectMachineNoise.toString()})`)() as typeof detectMachineNoise;
  expect(serialized(`Amount: 12500; ${uuid}; ${hash}; amount_cents; 2026-11-25T12:00Z`, [12500]))
    .toEqual(detectMachineNoise(`Amount: 12500; ${uuid}; ${hash}; amount_cents; 2026-11-25T12:00Z`, [12500]));
});

test("rendered-text gate serializes without module-level runtime dependencies", () => {
  expect(new Function(`return (${measureVisibleNoise.toString()})`)()).toBeFunction();
  expect(visibleNoiseScript([12500])).toBe(`(${measureVisibleNoise.toString()})(${detectMachineNoise.toString()}, [12500])`);
});

test("normal shots merge the independent visible-noise result into the release gate", () => {
  const shots = readFileSync(new URL("../app/scripts/shots.ts", import.meta.url), "utf8");
  expect(shots).toContain("const noise = ${visibleNoiseScript(cents)};");
  expect(shots).toContain("report.issues.push(...noise.issues);");
  expect(shots).toContain("report.pass &&= noise.pass;");
});
