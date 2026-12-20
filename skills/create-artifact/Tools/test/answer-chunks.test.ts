import { expect, test } from "bun:test";
import { chunkAnswers, mergeAnswerChunks, readAnswerChunks } from "../app/sdk/document";
import { validRequest } from "../app/sdk/protocol";

test("chunk answers round-trip in numeric key order and merge saved chunks", () => {
  const rows = Array.from({ length: 25 }, (_, id) => ({ id, answer: `answer-${id}` }));
  const chunks = chunkAnswers(rows, 2, "decisions");
  expect(readAnswerChunks(chunks, "decisions")).toEqual(rows);
  expect(Object.values(chunks).map(chunk => chunk.rows.length)).toEqual([...Array(12).fill(2), 1]);
  const changed = { rows: [{ id: 0, answer: "corrected" }, rows[1]] };
  expect(readAnswerChunks(mergeAnswerChunks(chunks, { "decisions-0": changed }), "decisions")).toEqual([...changed.rows, ...rows.slice(2)]);
  expect(chunks["decisions-0"].rows[0].answer).toBe("answer-0");
});

test("chunk boundaries obey both row count and the host answer size limit", () => {
  const rows = ["a".repeat(9990), "b".repeat(9990), "c".repeat(9990)];
  const chunks = chunkAnswers(rows, 100);
  expect(Object.values(chunks).map(chunk => chunk.rows.length)).toEqual([2, 1]);
  for (const [key, body] of Object.entries(chunks)) {
    expect(validRequest({ version: "artifacts-bridge/1", id: "test", type: "save", key, body })).toBe(true);
    expect(JSON.stringify(body).length).toBeLessThanOrEqual(20_000);
  }
  expect(() => chunkAnswers(["x".repeat(20_000)], 1)).toThrow("one row exceeds");
});

test("chunk answers handle empty input and reject invalid chunk configuration", () => {
  expect(chunkAnswers([], 10)).toEqual({});
  for (const size of [0, -1, 1.5, Infinity]) expect(() => chunkAnswers([1], size)).toThrow("positive integer");
  expect(() => chunkAnswers([1], 1, "bad/key")).toThrow("prefix");
});
