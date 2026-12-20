import { join, resolve } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { measureLayout, prepareShotPage, startShotsServer, type ShotsServer } from "./shots.ts";
import type { Definition, Item } from "../worker/definition.ts";

// The existing shots.ts owns startup, fake loading, reviewer state and settling.
// No alternate server, mocked API, private input or auto-approved baseline here.
let app: ShotsServer;
test.beforeAll(async () => { app = await startShotsServer(); });
test.afterAll(() => { app?.close(); });

// A replacement load needs the complete live bundle, not only the edited row:
// publishing switches the definition, membership and source prefix together.
async function snapshotLoad(request: APIRequestContext, path: string) {
  const response = await request.get(path);
  expect(response.status()).toBe(200);
  const { artifact, items: summaries, me } = await response.json() as {
    artifact: Definition; items: { key: string }[]; me: { admin: boolean };
  };
  expect(me.admin, "The snapshot must include the full admin definition").toBe(true);
  const items: Item[] = [];
  for (const { key } of summaries) {
    const detail = await request.get(`${path}/items/${encodeURIComponent(key)}`);
    expect(detail.status()).toBe(200);
    items.push((await detail.json()).item);
  }
  const files: { name: string; data: Buffer; contentType: string }[] = [];
  for (const name of new Set(items.flatMap((item) => (item.sources ?? []).map((source) => source.file)))) {
    const file = await request.get(`${path}/files/${encodeURIComponent(name)}`);
    expect(file.status()).toBe(200);
    files.push({ name, data: await file.body(), contentType: file.headers()["content-type"]! });
  }
  const admin = new URL(`/api/admin/a/${encodeURIComponent(artifact.id)}/loads`, path).href;
  const headers = { "X-Artifacts": "1" };
  return {
    artifact,
    items,
    async publish(definition = artifact, replacement = items) {
      const staged = await request.post(admin, { headers, data: definition });
      expect(staged.status()).toBe(201);
      const { load } = await staged.json();
      for (const file of files) {
        expect((await request.put(`${admin}/${load}/files/${encodeURIComponent(file.name)}`, {
          headers: { ...headers, "Content-Type": file.contentType }, data: file.data,
        })).status()).toBe(200);
      }
      for (let start = 0; start < replacement.length; start += 200) {
        expect((await request.put(`${admin}/${load}/items`, {
          headers, data: { items: replacement.slice(start, start + 200), start },
        })).status()).toBe(200);
      }
      expect((await request.post(`${admin}/${load}/publish`, {
        headers, data: { items: replacement.length },
      })).status()).toBe(200);
    },
  };
}

for (const theme of ["light", "dark"] as const) {
  for (const seen of [false, true]) {
    const name = `fake-1440x900-${theme}-${seen ? "seen" : "first"}`;
    test(name, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: theme });
      await prepareShotPage(page, { ...app, width: 1440, height: 900, theme, zoom: 1, seen });
      const pdfInk = await page.locator(".react-pdf__Page canvas").evaluate((element) => {
        const canvas = element as HTMLCanvasElement;
        const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let index = 0; index < pixels.length; index += 4)
          if (pixels[index] < 128 && pixels[index + 1] < 128 && pixels[index + 2] < 128) count++;
        return count;
      });
      expect(pdfInk, "The fake PDF's black text must be painted, not a blank canvas").toBeGreaterThan(0);
      await page.addScriptTag({ path: resolve(import.meta.dirname, "../node_modules/axe-core/axe.min.js") });
      const report = await page.evaluate(measureLayout);
      await testInfo.attach("layout-gates", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
      expect(report.issues, "Baseline candidates must satisfy the same shots layout and accessibility gates").toEqual([]);
      await testInfo.attach(name, { body: await page.screenshot({ fullPage: false }), contentType: "image/png" });
    });
  }
}

test("short decisions fit their content and long decisions keep the action bar visible", async ({ page }) => {
  await prepareShotPage(page, { ...app, width: 1440, height: 900, theme: "light", zoom: 1, seen: true });
  const fields = page.locator("[data-review-fields]");
  const footer = page.locator("[data-review-footer]");
  const before = await footer.boundingBox();
  expect(before!.y + before!.height).toBeLessThanOrEqual(900);
  expect(await fields.evaluate((element) => element.scrollHeight > element.clientHeight + 1)).toBe(true);
  await fields.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(page.getByRole("button", { name: /^Save and next/ })).toBeInViewport({ ratio: 1 });
  expect(await footer.boundingBox()).toEqual(before);
  await prepareShotPage(page, {
    ...app, width: 2560, height: 1440, theme: "light", zoom: 1, seen: true, item: "synthetic-kind:not_billable",
  });
  const geometry = await fields.evaluate((element) => {
    const fields = element.getBoundingClientRect();
    const content = element.firstElementChild!.getBoundingClientRect();
    const column = element.closest("form")!.getBoundingClientRect();
    const footer = document.querySelector("[data-review-footer]")!.getBoundingClientRect();
    return {
      scrolling: element.scrollHeight > element.clientHeight + 1,
      fieldGap: fields.bottom - content.bottom,
      footerGap: footer.top - fields.bottom,
      trailingGap: column.bottom - footer.bottom,
    };
  });
  expect(geometry.scrolling).toBe(false);
  expect(Math.abs(geometry.fieldGap)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.footerGap)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.trailingGap)).toBeLessThanOrEqual(1);
});

test("a long ledger uses spare decision height instead of leaving canvas below Save", async ({ page }) => {
  const item = "synthetic-kind:not_billable";
  const path = new URL("/api/a/dummy-pilot-20261125", app.url).href;
  const original = (await (await page.request.get(`${path}/items/${encodeURIComponent(item)}`)).json()).item;
  const expanded = structuredClone(original);
  const account = expanded.data.case_context.accounts.find((entry: { account_id: string }) => entry.account_id === expanded.data.subject[0]);
  const lines = account.capture.lines;
  account.capture.lines = [...lines, ...Array.from({ length: 45 - lines.length }, (_, index) => ({
    line_key: `synthetic-extra-${index}`, posted_on: "2026-10-01", description: `Synthetic ledger row ${index + 1}`, amount_cents: 100, scheduled: false,
  }))];
  const snapshot = await snapshotLoad(page.request, path);
  // This regression needs spare height: keep its original ledger-only context.
  // Declared facts have their own source-free fixture below.
  await snapshot.publish({ ...snapshot.artifact, layout: { ...snapshot.artifact.layout, facts: [] } },
    snapshot.items.map((entry) => entry.key === expanded.key ? expanded : entry));
  try {
    await prepareShotPage(page, { ...app, width: 2560, height: 1440, theme: "light", zoom: 1, seen: true, item });
    const ledger = page.getByRole("region", { name: "Account ledger rows", exact: true });
    expect(await ledger.evaluate((element) => element.scrollHeight > element.clientHeight + 1)).toBe(true);
    expect((await page.locator('[aria-label="Ledger context"]').boundingBox())!.height).toBeGreaterThan(320);
    const gap = await page.locator("[data-review-footer]").evaluate((element) =>
      element.closest("main")!.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom);
    expect(gap).toBeLessThanOrEqual(1);
    await expect(page.getByRole("button", { name: /^Save and next/ })).toBeInViewport({ ratio: 1 });
  } finally {
    await snapshot.publish();
  }
});

// WCAG 1.4.13: hover-opened help stays visible while the pointer moves onto it, and Escape dismisses it.
test("field help stays open under the pointer and dismisses with Escape", async ({ page }) => {
  await prepareShotPage(page, { ...app, width: 1440, height: 900, theme: "light", zoom: 1, seen: true });
  await page.locator("[data-review-fields] label.cursor-help").first().hover();
  const tip = page.locator('[data-slot="tooltip-content"]');
  await expect(tip).toBeVisible();
  const box = (await tip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.waitForTimeout(500);
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
});

// A short window (the operator capture used 1920x784) puts field labels right above, or clipped under, the footer,
// and the capture's focus-opened help landed over Save and next. Field help must never take that click.
test("field help never covers Save and next at a short window", async ({ page }) => {
  await prepareShotPage(page, { ...app, width: 1920, height: 784, theme: "light", zoom: 1, seen: true });
  const initialScroll = await page.locator("[data-review-fields]").evaluate((viewport) => {
    const label = viewport.querySelector("label.cursor-help")!;
    viewport.scrollTop += label.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    return viewport.scrollTop;
  });
  const fold = await page.locator("[data-review-fields]").evaluate((element) => element.getBoundingClientRect().bottom);
  const labels = page.locator("[data-review-fields] label.cursor-help");
  const tops = await labels.evaluateAll((elements) => elements.map((label) => label.getBoundingClientRect().top));
  const clipped = tops.findIndex((top) => top >= fold);
  const shown = tops.findLastIndex((top) => top < fold - 28);
  expect(clipped, "the fake page needs a described label below the fold at 1920x784").toBeGreaterThanOrEqual(0);
  expect(shown, "and one above it").toBeGreaterThanOrEqual(0);
  const save = (await page.getByRole("button", { name: /^Save and next/ }).boundingBox())!;
  const center = { x: save.x + save.width / 2, y: save.y + save.height / 2 };
  const hit = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.textContent ?? null, center);
  const tip = page.locator('[data-slot="tooltip-content"]');
  const footerTop = (await page.locator("[data-review-footer]").boundingBox())!.y;
  // The operator repro: Tab from the control before a dotted label below the fold focuses that label and opens its help.
  await labels.nth(clipped).evaluate((label) => {
    const focusable = [...document.querySelectorAll<HTMLElement>('input, select, textarea, button, [tabindex="0"]')];
    focusable[focusable.indexOf(label as HTMLElement) - 1].focus({ preventScroll: true });
  });
  await page.keyboard.press("Tab");
  await expect(labels.nth(clipped)).toBeFocused();
  await page.waitForTimeout(500);
  expect(await hit()).toMatch(/^Save and next/);
  for (const visible of await tip.filter({ visible: true }).all())
    expect(await visible.evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(footerTop + 1);
  // Help for the lowest visible label opens inside the field scroller; moved over Save, the footer still wins.
  await page.locator("[data-review-fields]").evaluate((element, top) => { element.scrollTop = top; }, initialScroll);
  await labels.nth(shown).evaluate((label) => (label as HTMLElement).focus({ preventScroll: true }));
  await expect(tip).toHaveCount(1);
  await expect(tip).toBeVisible();
  expect(await tip.evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(footerTop + 1);
  await tip.evaluate((element, target) => {
    const wrapper = element.closest<HTMLElement>("[data-radix-popper-content-wrapper]")!;
    const box = element.getBoundingClientRect();
    wrapper.style.translate = `${target.x - (box.left + box.width / 2)}px ${target.y - (box.top + box.height / 2)}px`;
  }, center);
  expect(await hit()).toMatch(/^Save and next/);
});

test("uncited source navigation labels context and returns to no document cited", async ({ page }, testInfo) => {
  await prepareShotPage(page, { ...app, width: 1440, height: 900, theme: "light", zoom: 1, seen: true, cite: true });
  await expect(page.getByText("Not cited by the AI reviewers", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to: no document cited", exact: true })).toHaveCount(0);
  await prepareShotPage(page, {
    ...app, width: 1440, height: 900, theme: "light", zoom: 1, seen: true, item: "fake-case-3:notice",
  });
  const source = page.getByRole("complementary", { name: "Source documents", exact: true });
  const empty = source.getByText("No document cited by the AI reviewers for this line", { exact: true });
  await expect(empty).toBeVisible();
  await source.getByRole("button", { name: "Fake notice p1", exact: true }).click();
  const back = source.getByRole("button", { name: "Back to: no document cited", exact: true });
  await expect(source.getByText("Not cited by the AI reviewers", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(empty).toHaveCount(0);
  await expect(source.locator(".react-pdf__Page canvas")).toBeVisible();
  await page.addScriptTag({ path: resolve(import.meta.dirname, "../node_modules/axe-core/axe.min.js") });
  const report = await page.evaluate(measureLayout);
  await testInfo.attach("layout-gates", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
  expect(report.issues, "Opened uncited documents retain layout and accessibility gates").toEqual([]);
  const out = process.env.ARTIFACTS_UNCITED_SHOTS ?? join(tmpdir(), "links-ui", "uncited-opened");
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: join(out, "1440x900-light.png"), animations: "disabled" });
  await back.click();
  await expect(empty).toBeVisible();
  await expect(back).toHaveCount(0);
  await expect(source.locator(".react-pdf__Document")).toHaveCount(0);
  await expect(source.getByRole("button", { name: "Fake notice p1", exact: true })).toBeVisible();
});

test("membership review states use real local answers and generic record-row adoption", async ({ page }) => {
  const root = process.env.ARTIFACTS_REVIEW_SHOTS ?? join(tmpdir(), "membership");
  const item = "fake-case-4:new-record";
  const path = new URL("/api/a/dummy-pilot-20261125", app.url).href;
  await prepareShotPage(page, { ...app, width: 1440, height: 900, theme: "light", zoom: 1, seen: true, item });
  const capture = async (state: string) => {
    await page.addScriptTag({ path: resolve(import.meta.dirname, "../node_modules/axe-core/axe.min.js") });
    const report = await page.evaluate(measureLayout);
    expect(report.issues, `${state} layout and accessibility`).toEqual([]);
    const dir = join(root, state);
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, "1440x900-light.png"), animations: "disabled" });
  };
  await page.getByRole("button", { name: /Edit \d+ agreed fields/ }).click();
  await page.locator("[data-review-fields]").evaluate((viewport) => {
    const row = document.querySelector("#field-outcome-category")!.closest("tr")!;
    viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  });
  await expect(page.locator("#field-outcome-category")).toBeVisible();
  await expect(page.locator("#field-outcome-subcategory")).toBeVisible();
  await capture("new-record");
  await expect(page.getByText("Prefilled: Answered earlier on the All agents agreed page", { exact: true }).first()).toBeVisible();
  await capture("prior-prefill");
  await page.getByLabel("Filter review items").selectOption("gold_error");
  await expect(page.getByText("Possible gold error: review required", { exact: true })).toBeVisible();
  await capture("gold-error");

  const snapshot = await snapshotLoad(page.request, path);
  const { artifact } = snapshot;
  const detail = await (await page.request.get(`${path}/items/${encodeURIComponent(item)}`)).json();
  const outcome = detail.item.options[0].value.outcome;
  const save = async (value: unknown) => {
    const saved = await page.request.post(`${path}/items/${encodeURIComponent(item)}/answers`, {
      headers: { "X-Artifacts": "1" }, data: { choice: null, fields: { outcome: value, rationale: "Synthetic saved answer", decision: "accept" } },
    });
    expect(saved.status()).toBe(201);
  };
  await save(outcome);
  await page.reload();
  await expect(page.getByText("Record reason missing", { exact: true })).toBeVisible();
  await capture("record-reason-missing");

  // Seed a legacy answer through the real Worker, then restore today's rule declaration.
  const legacy = structuredClone(artifact);
  delete legacy.form.fields[0].value_rules;
  await snapshot.publish(legacy);
  try { await save({ ...outcome, kind: "covered_by_record", record_id: null }); }
  finally { await snapshot.publish(); }
  await page.reload();
  await expect(page.getByText("Incomplete: covered by record needs Record ID", { exact: true })).toBeVisible();
  await capture("record-id-missing");
  await page.getByRole("tab", { name: /Existing records/ }).click();
  await expect(page.getByRole("button", { name: "Use this record", exact: true })).toBeVisible();
  await capture("existing-records");
  await page.getByRole("button", { name: "Use this record", exact: true }).click();
  await page.getByRole("button", { name: /^Edit \d+ agreed fields$/ }).click();
  await page.getByRole("row").filter({ has: page.locator("#field-outcome-record_id-label") }).getByRole("button", { name: /Edit references$/ }).click();
  // NativeSelect serializes enum values as JSON; the submitted answer retains the exact string.
  await expect(page.locator("#field-outcome-record_id")).toHaveValue(JSON.stringify("fake-exact-record-id"));
  const saved = page.waitForResponse((response) => response.url().endsWith(`/items/${encodeURIComponent(item)}/answers`) && response.request().method() === "POST");
  await page.getByRole("button", { name: /^Save and next/ }).click();
  expect((await saved).status()).toBe(201);
  const adopted = await (await page.request.get(`${path}/items/${encodeURIComponent(item)}`)).json();
  expect(adopted.mine.body.fields.outcome.record_id).toBe("fake-exact-record-id");
  await prepareShotPage(page, { ...app, width: 1440, height: 900, theme: "light", zoom: 1, seen: true, item });
  await page.getByRole("tab", { name: /Existing records/ }).click();
  await page.locator("#field-outcome-kind").selectOption(JSON.stringify("new_record"));
  await expect(page.getByRole("button", { name: "Use this record", exact: true })).toHaveCount(0);
});

// Reuse the fake loader and real review UI. These are review captures, not baselines.
// The short notices are synthetic: the existing fake HTML deliberately puts its
// passage below a long spacer and cannot cover these distinct deciding facts.
for (const scenario of [
  {
    kind: "new_record",
    source: "Synthetic late-fee notice",
    fact: "A late fee of $35.00 applies on October 12, 2026.",
  },
  {
    kind: "covered_by_record",
    fact: "Fees & Fines / Late Fee",
  },
  {
    kind: "covered_by_schedule",
    source: "Synthetic assessment schedule",
    fact: "Scheduled assessment: $120.00 on November 1, 2026.",
  },
  {
    kind: "exception",
    source: "Synthetic expired-window notice",
    fact: "The 60-day billing window closed on October 30, 2026, with no ledger posting.",
  },
  {
    kind: "not_billable",
    fact: "Check payment received by the association",
  },
  {
    kind: "reverses",
    fact: "Original late fee being reversed",
  },
] as const) {
  test(`outcome kind ${scenario.kind}: deciding facts need at most one click`, async ({ page }, testInfo) => {
    await prepareShotPage(page, {
      ...app, width: 1440, height: 900, theme: "light", zoom: 1, seen: true,
      item: `synthetic-kind:${scenario.kind}`,
    });
    // No scrollIntoView or manual scrolling: intersection checks include clipped
    // inner scrollers, unlike toBeVisible alone.
    if (typeof scenario.source === "string") {
      const frame = page.locator(`iframe[title="${scenario.source}"]`);
      await expect(frame).toBeVisible();
      await expect(frame).toBeInViewport({ ratio: 1 });
      const fact = page.frameLocator(`iframe[title="${scenario.source}"]`).getByText(scenario.fact, { exact: true });
      await expect(fact).toBeVisible();
      await expect(fact).toBeInViewport({ ratio: 1 });
    } else if (scenario.kind === "covered_by_record") {
      const records = page.getByRole("tab", { name: /Existing records/ });
      await expect(records).toBeInViewport({ ratio: 1 });
      await records.click();
      const row = page.getByRole("region", { name: "Existing record rows", exact: true }).getByRole("row").filter({
        has: page.getByText(scenario.fact, { exact: true }),
      });
      for (const text of [scenario.fact, "$25.00", "Oct 14, 2026", "Visible to customer"]) {
        const fact = row.getByText(text, { exact: true });
        await expect(fact).toBeVisible();
        await expect(fact).toBeInViewport({ ratio: 1 });
      }
      await expect(row).toHaveAttribute("data-record-cited", "true");
    } else {
      const ledger = page.getByRole("region", { name: "Account ledger rows", exact: true });
      const row = ledger.getByRole("row").filter({ has: page.getByText(scenario.fact, { exact: true }) });
      const fact = row.getByText(scenario.fact, { exact: true });
      await expect(fact).toBeVisible();
      await expect(fact).toBeInViewport({ ratio: 1 });
      const date = row.getByText(scenario.kind === "reverses" ? "Oct 20, 2026" : "Oct 19, 2026", { exact: true });
      await expect(date).toBeVisible();
      await expect(date).toBeInViewport({ ratio: 1 });
      const amount = row.getByRole("cell").filter({ hasText: scenario.kind === "reverses" ? /^\$25\.00$/ : /-\$87\.50$/ }).first();
      await expect(amount).toBeVisible();
      await expect(amount).toBeInViewport({ ratio: 1 });
    }
    await page.addScriptTag({ path: resolve(import.meta.dirname, "../node_modules/axe-core/axe.min.js") });
    const report = await page.evaluate(measureLayout);
    await testInfo.attach("layout-gates", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
    expect(report.issues, `${scenario.kind} layout and accessibility`).toEqual([]);
    const dir = join(process.env.ARTIFACTS_KIND_SHOTS ?? join(tmpdir(), "display", "kinds"), scenario.kind);
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, "1440x900-light.png"), animations: "disabled" });
  });
}

test("distilled review confirms exact agreement, keeps keyboard controls and persists notes", async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), "artifacts-distill-"));
  const fixture = resolve(import.meta.dirname, "../../examples/distill");
  const definition = JSON.parse(readFileSync(join(fixture, "artifact.json"), "utf8"));
  definition.id = `synthetic-distill-${Date.now()}`;
  writeFileSync(join(directory, "artifact.json"), JSON.stringify(definition));
  writeFileSync(join(directory, "items.jsonl"), readFileSync(join(fixture, "items.jsonl")));
  try {
    const local = await startShotsServer(directory);
    const path = new URL(`/api/a/${definition.id}`, local.url).href;
    await prepareShotPage(page, { ...local, width: 1440, height: 900, theme: "light", zoom: 1, seen: false });
    await expect(page.getByRole("heading", { name: "How to review" })).toBeVisible();
    await page.getByRole("button", { name: "Hide instructions" }).click();
    const context = page.getByRole("definition").filter({ hasText: "Read ledger." }).locator("span");
    await expect(context).toBeVisible();
    expect(await context.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    await page.getByRole("button", { name: "More Context", exact: true }).click();
    expect(await context.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
    await expect(page.getByRole("complementary", { name: "Source documents" })).toHaveCount(0);
    await expect(page.getByLabel("Note", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Add note", exact: true }).click();
    await expect(page.getByLabel("Note", { exact: true })).toBeFocused();
    await page.getByLabel("Note", { exact: true }).fill("Synthetic saved note");
    await page.locator("body").click({ position: { x: 2, y: 2 } });
    await page.keyboard.press("1");
    await page.getByRole("button", { name: /^Save and next/ }).click();
    await expect(page.getByRole("button", { name: /^Confirm/ })).toBeVisible();
    await expect(page.getByLabel("Filter review items")).toHaveValue("remaining");
    await expect(page.getByText("1 of 3 done", { exact: true })).toBeVisible();
    await expect(page.getByText("All agents:", { exact: true })).toBeVisible();
    await expect(page.getByText("No recorded vote: Agent C.", { exact: true })).toBeVisible();
    const change = page.getByRole("button", { name: "Change", exact: true });
    await change.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#field-outcome-recordable")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: /^Confirm/ })).toBeVisible();
    await page.locator("body").click({ position: { x: 2, y: 2 } });
    await page.keyboard.press("Enter");
    await expect(page.getByText("2 of 3 done", { exact: true })).toBeVisible();
    const answer = await (await page.request.get(`${path}/items/synthetic-agree`)).json();
    expect(answer.mine.body).toEqual({ choice: null, fields: { outcome: { recordable: false, reason: null } } });
    await page.getByLabel("Filter review items").selectOption("answered");
    await expect(page.getByLabel("Note", { exact: true })).toHaveValue("Synthetic saved note");
    await expect(page.getByText("Agents differ: check the source", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Check each field against the source." })).toHaveCount(0);
    await page.getByLabel("Filter review items").selectOption("agree");
    await expect(page.getByText("Synthetic regular dues", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Account and appearance" }).click();
    await page.getByRole("menuitemradio", { name: "Large (18px)" }).click();
    await expect(page.locator("#field-outcome-recordable-label")).toHaveCSS("font-size", "18px");
    await page.getByRole("button", { name: "Account and appearance" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Account and appearance" })).toBeFocused();
  } finally {
    rmSync(directory, { recursive: true, force: true });
    await startShotsServer();
  }
});
