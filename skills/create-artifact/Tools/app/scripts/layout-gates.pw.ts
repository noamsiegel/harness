import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { measureLayout } from "./shots.ts";
import { layoutFixture as fixture } from "./layout-fixture.ts";

// Real browser geometry, not mocked Range/clientWidth values. Each mutation
// starts with a passing fixture and changes only the property under test.

test.beforeEach(async ({ page }) => {
  await page.setContent(fixture);
  await page.addScriptTag({ path: resolve(import.meta.dirname, "../node_modules/axe-core/axe.min.js") });
  expect((await page.evaluate(measureLayout)).issues, "Unmutated fixture must pass every layout gate").toEqual([]);
});

test("split-word gate kills an anywhere-wrapped prose mutation", async ({ page }) => {
  await page.locator("#word").evaluate((element) => { element.style.width = "6ch"; });
  const report = await page.evaluate(measureLayout);
  expect(report.pass).toBe(false);
  expect(report.issues).toEqual(expect.arrayContaining([expect.objectContaining({ gate: "split-word" })]));
});

test("vertical-page-overflow gate kills a removed relative scroller mutation", async ({ page }) => {
  await page.locator("[data-review-fields]").evaluate((element) => { element.style.position = "static"; });
  const report = await page.evaluate(measureLayout);
  expect(report.pass).toBe(false);
  expect(report.issues).toEqual(expect.arrayContaining([expect.objectContaining({ gate: "vertical-page-overflow" })]));
});

for (const word of ["https://example.invalid/fabricated-source-document", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"]) {
  test(`oversized identifier requires an exact full-text cell title: ${word}`, async ({ page }) => {
    await page.locator("[data-review-fields]").evaluate((element, word) => {
      const table = document.createElement("table");
      const cell = table.insertRow().insertCell();
      cell.id = "identifier";
      cell.textContent = word;
      cell.title = word;
      element.prepend(table);
    }, word);
    expect((await page.evaluate(measureLayout)).issues.filter((issue) => issue.gate === "split-word")).toEqual([]);
    for (const title of ["", "Partial", `${word} (not the exact full text)`]) {
      await page.locator("#identifier").evaluate((element, title) => { element.setAttribute("title", title); }, title);
      expect((await page.evaluate(measureLayout)).issues).toEqual(expect.arrayContaining([expect.objectContaining({ gate: "split-word" })]));
    }
  });
}

test("a full-text title never exempts split ordinary prose", async ({ page }) => {
  await page.locator("[data-review-fields]").evaluate((element) => {
    const table = document.createElement("table");
    const cell = table.insertRow().insertCell();
    cell.textContent = "Recommendations";
    cell.title = cell.textContent;
    element.prepend(table);
  });
  expect((await page.evaluate(measureLayout)).issues).toEqual(expect.arrayContaining([expect.objectContaining({ gate: "split-word" })]));
});

test("a full-text title outside a cell never exempts an oversized hash", async ({ page }) => {
  await page.locator("#word").evaluate((element) => {
    element.style.width = "6ch";
    element.textContent = "0123456789abcdef".repeat(2);
    element.setAttribute("title", element.textContent);
  });
  expect((await page.evaluate(measureLayout)).issues).toEqual(expect.arrayContaining([expect.objectContaining({ gate: "split-word" })]));
});

test("a titled identifier that fits the full cell width is not exempt", async ({ page }) => {
  await page.locator("[data-review-fields]").evaluate((element) => {
    const table = document.createElement("table");
    table.style.width = "400px";
    const cell = table.insertRow().insertCell();
    cell.style.wordBreak = "break-all";
    cell.textContent = "Readable prefix repeated before identifier " + "0123456789abcdef".repeat(2);
    cell.title = cell.textContent;
    element.prepend(table);
  });
  const report = await page.evaluate(measureLayout);
  expect(report.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ gate: "split-word", detail: expect.objectContaining({ word: "0123456789abcdef".repeat(2) }) }),
  ]));
});

test("ledger spare height excludes a zoomed card border but still rejects real slack", async ({ page }) => {
  await page.locator("main").evaluate((main) => {
    document.documentElement.style.zoom = "1.5";
    main.style.height = "400px";
    main.style.border = "2px solid";
    const ledger = document.createElement("div");
    ledger.setAttribute("aria-label", "Account ledger rows");
    ledger.style.cssText = "height:32px;flex:none;overflow:auto";
    const rows = document.createElement("div");
    rows.style.height = "64px";
    ledger.append(rows);
    main.prepend(ledger);
  });
  expect((await page.evaluate(measureLayout)).issues.filter(issue => issue.gate === "ledger-spare-height")).toEqual([]);
  await page.locator("main").evaluate(main => { main.style.paddingBottom = "8px"; });
  expect((await page.evaluate(measureLayout)).issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ gate: "ledger-spare-height" }),
  ]));
});
