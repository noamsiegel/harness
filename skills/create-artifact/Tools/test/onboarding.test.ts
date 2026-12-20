import { expect, test } from "bun:test";
import { instructionsKey, instructionsOpenOnLoad } from "../app/src/lib/onboarding";

test("instructions open until the reviewer's first save on that artifact", () => {
  expect(instructionsOpenOnLoad(null, 0)).toBe(true);
  expect(instructionsOpenOnLoad("2026-11-24T00:00:00.000Z", 0)).toBe(false);
  // Saved elsewhere (another browser) counts as the first save.
  expect(instructionsOpenOnLoad(null, 1)).toBe(false);
  expect(instructionsKey("pilot", "Rev@EXAMPLE.COM")).toBe(instructionsKey("pilot", "rev@example.com"));
  expect(instructionsKey("pilot", "rev@example.com")).not.toBe(instructionsKey("other", "rev@example.com"));
  expect(instructionsKey("pilot", "rev@example.com")).not.toBe(instructionsKey("pilot", "second@example.com"));
});
