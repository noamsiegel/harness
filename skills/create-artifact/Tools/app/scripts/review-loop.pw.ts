import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { DOCUMENT_CSP } from "../sdk/protocol";
import { handleReviewRequest } from "../dev/review-plugin";
import { runReviewCli } from "../../review-outbox";
import { startShotsServer, type ShotsServer } from "./shots";
test.setTimeout(15000);

const build = (file: string) => execFileSync("bun", ["build", join(import.meta.dirname, file), "--target=browser", "--format=esm"], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
const sdk = build("../sdk/document.ts");
const hostBridge = build("../src/lib/document-bridge.ts");
const registry = { schema: "artifact-revisions/1", revision: "Draft two", changes: [{ key: "summary", kind: "updated", summary: "Clarified the total" }, { key: "diagram", kind: "added", summary: "Added the source node" }] };
let server: Server, origin: string, project: string, failSends: boolean;

test.beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "artifact-review-browser-")); failSends = false;
  server = createServer((req, res) => {
    if (req.url?.startsWith("/__review/")) {
      if (failSends) { res.writeHead(503); res.end("Invented delivery failure"); return; }
      void handleReviewRequest(req, res, project, origin); return;
    }
    if (req.url === "/fail") { failSends = true; res.end("ok"); return; }
    if (req.url === "/recover") { failSends = false; res.end("ok"); return; }
    if (req.url === "/host.js") {
      res.setHeader("Content-Type", "application/javascript");
      res.end(`${hostBridge}
        const iframe=document.querySelector('iframe');
        const bridge=createDocumentBridge(iframe.contentWindow,{
          init:async()=>({me:{email:'reviewer@example.org'},answers:{},keys:[],round:1}),
          comments:async()=>[],comment:async()=>({id:1,created_at:new Date().toISOString()}),
          save:async()=>({id:1,created_at:new Date().toISOString()}),tally:async()=>({locked:'answer first'}),
          file:async name=>{if(name!=='revisions.json')throw new Error('Undeclared');return ${JSON.stringify(JSON.stringify(registry))}},
          review:async batch=>{const response=await fetch('/__review/sample',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(batch)});if(!response.ok)throw new Error('Outbox refused');return response.json()}
        },()=>({theme:'light',textSize:16}),'sample');
        window.addEventListener('message',event=>void bridge.receive(event));
        iframe.src='/entry#artifacts-host='+encodeURIComponent(location.origin);
      `); return;
    }
    if (req.url === "/entry") {
      res.setHeader("Content-Type", "text/html"); res.setHeader("Content-Security-Policy", DOCUMENT_CSP);
      const script = `${sdk}\nwindow.reviewUI=installComments(new ArtifactBridge());`.replace(/<\/script/gi, "<\\/script");
      res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Invented review fixture</title><style>body{font:16px/1.6 system-ui;margin:2rem;max-width:60rem}button,input{font:inherit;min-height:2rem}td,th{padding:1rem;border:1px solid #ccc}svg{width:16rem;height:8rem}section{margin-block:2rem}</style><body><main><h1>Supply planning</h1><section data-artifact-key="summary" data-artifact-change="summary"><h2>Estimated supplies</h2><p>Invented costs for a local review.</p></section><button id="native" type="button" onclick="this.textContent='Native clicked'">Native action</button><label><input type="checkbox" id="native-checkbox">Native choice</label><table data-artifact-key="supplies"><caption>Invented supply estimates</caption><thead><tr><th id="name">Item</th><th id="total">Total</th></tr></thead><tbody><tr data-row-key="blue"><td headers="name">Blue kit</td><td headers="total">42</td></tr><tr data-row-key="green"><td headers="name">Green kit</td><td headers="total">18</td></tr></tbody></table><svg data-artifact-key="diagram" data-artifact-change="diagram" aria-label="Source diagram"><g data-node="source"><rect width="180" height="80" fill="#eee"/><text x="20" y="40">Source node</text></g></svg><table data-artifact-key="merged"><tr><th colspan="2" id="ambiguous">Grouped totals</th></tr><tr data-row-key="merged-blue"><td headers="ambiguous" colspan="2">Merged sample</td></tr></table><div id="clipped" style="width:4rem;height:1rem;overflow:hidden">This deliberately clipped invented label exposes a layout finding.</div></main><script type="module">${script}</script></body></html>`); return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html lang="en"><title>Review host</title><style>body{margin:0}iframe{border:0;width:100%;height:100vh}</style><body><iframe title="Invented artifact" sandbox="allow-scripts"></iframe><script type="module" src="/host.js"></script></body></html>');
  });
  const listening = Promise.withResolvers<void>(); server.listen(0, "127.0.0.1", listening.resolve); await listening.promise;
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Expected loopback address");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterEach(async () => {
  server.closeAllConnections(); const closed = Promise.withResolvers<void>(); server.close(() => closed.resolve()); await closed.promise;
  await rm(project, { recursive: true, force: true });
});

test("element targets survive row sorting, diagram targets use node ids, merged cells omit labels and native controls work", async ({ page }, info) => {
  await page.goto(origin);
  const frame = page.frameLocator("iframe"), ui = frame.locator("[data-artifacts-comments]");
  await frame.getByRole("button", { name: "Native action", exact: true }).click();
  await expect(frame.getByRole("button", { name: "Native clicked" })).toBeVisible();
  await expect(ui.locator("#pin")).toBeHidden();
  await frame.locator("#native-checkbox").check(); await expect(frame.locator("#native-checkbox")).toBeChecked();
  await frame.locator('[data-row-key="blue"] td[headers="total"]').click();
  await ui.locator("#pin").click(); await ui.locator("#comment").fill("Confirm this total"); await ui.getByRole("button", { name: "Queue note", exact: true }).click();
  await ui.getByRole("button", { name: "Close comments" }).click();
  await frame.locator('[data-row-key="blue"]').evaluate(row => row.parentElement!.append(row));
  await ui.getByRole("button", { name: "Comments", exact: true }).click();
  await ui.getByRole("button", { name: "Edit N1", exact: true }).click();
  await expect(ui.locator("#detached")).toBeHidden();
  await expect(ui.locator("#quote")).toHaveText("blue / Total");
  await ui.locator("#comment").fill("");
  await ui.getByRole("button", { name: "Close comments" }).click();
  await frame.locator('[data-node="source"] text').click(); await ui.locator("#pin").click();
  await ui.locator("#comment").fill("Cite this source node"); await ui.getByRole("button", { name: "Queue note", exact: true }).click();
  await ui.getByRole("button", { name: "Close comments" }).click();
  await frame.locator('[data-row-key="merged-blue"] td').click(); await ui.locator("#pin").click();
  await ui.locator("#comment").fill("Explain merged totals"); await ui.getByRole("button", { name: "Queue note", exact: true }).click();
  await expect(ui.locator("#drafts")).toContainText("Unsent annotation");
  await page.screenshot({ path: info.outputPath("element-targets.png"), fullPage: true });
  await ui.getByRole("button", { name: "Send selected notes", exact: true }).click();
  await expect(ui.locator("#status")).toContainText("Queued");
  const result = await runReviewCli(project, ["take"]); expect(result.exitCode).toBe(0);
  const batch = JSON.parse(result.output);
  expect(batch.source).toEqual({ skill: "create-artifact", ref: "sample" });
  expect(batch.items[0].target).toMatchObject({ type: "ElementSelector", rowKey: "blue", columnKey: "total", label: "blue / Total" });
  expect(batch.items[0].target).not.toHaveProperty("rowIndex");
  expect(batch.items[1].target).toMatchObject({ type: "ElementSelector", nodeId: "source", block: "diagram" });
  expect(batch.items[2].target).toMatchObject({ type: "ElementSelector", rowKey: "merged-blue", columnKey: "ambiguous" });
  expect(batch.items[2].target).not.toHaveProperty("label");
  expect((await runReviewCli(project, ["status"])).exitCode).toBe(1);
});

test("author-declared changes step through marked blocks using words and border patterns", async ({ page }, info) => {
  await page.goto(origin);
  const frame = page.frameLocator("iframe"), ui = frame.locator("[data-artifacts-comments]");
  await ui.getByRole("button", { name: "Comments", exact: true }).click();
  await expect(ui.locator("#changes")).toContainText("Author-declared changes, not a computed diff");
  await ui.getByRole("button", { name: "Next change", exact: true }).click();
  await expect(ui.locator("#changes")).toContainText("1/2: updated - Clarified the total");
  await expect(frame.locator('[data-artifact-change="summary"]')).toHaveCSS("outline-style", "dashed");
  await ui.getByRole("button", { name: "Next change", exact: true }).click();
  await expect(ui.locator("#changes")).toContainText("2/2: added - Added the source node");
  await ui.getByRole("button", { name: "Previous change", exact: true }).click();
  await expect(ui.locator("#changes")).toContainText("1/2: updated");
  await page.screenshot({ path: info.outputPath("round-changes.png"), fullPage: true });
});

test("tab-scoped drafts survive reload, a failed Send and editing; retries keep the original dedupe id", async ({ page, context }, info) => {
  await page.goto(origin);
  let frame = page.frameLocator("iframe"), ui = frame.locator("[data-artifacts-comments]");
  await frame.locator('[data-row-key="blue"] td[headers="total"]').click(); await ui.locator("#pin").click();
  await ui.locator("#comment").fill("Unsent editable note");
  await expect.poll(() => page.evaluate(() => Object.values(sessionStorage).some(v => v.includes("Unsent editable note")))).toBe(true);
  await page.reload(); frame = page.frameLocator("iframe"); ui = frame.locator("[data-artifacts-comments]");
  await expect(ui.locator("#comment")).toHaveValue("Unsent editable note");
  await ui.getByRole("button", { name: "Queue note", exact: true }).click();
  await page.request.get(`${origin}/fail`);
  await ui.getByRole("button", { name: "Send selected notes", exact: true }).click();
  await expect(ui.locator("#status")).toContainText("Send failed; drafts retained");
  const pendingId = await page.evaluate(() => JSON.parse(Object.values(sessionStorage).find(v => v.includes('"pending":{'))!).pending.id);
  await page.reload(); frame = page.frameLocator("iframe"); ui = frame.locator("[data-artifacts-comments]");
  await expect(ui.locator("#drafts")).toContainText("Unsent editable note");
  await ui.getByRole("button", { name: "Edit N1", exact: true }).click(); await ui.locator("#comment").fill("Edited after failed send");
  await page.screenshot({ path: info.outputPath("draft-recovery.png"), fullPage: true });
  const other = await context.newPage(); await other.goto(origin);
  await expect(other.frameLocator("iframe").locator("[data-artifacts-comments]").locator("#comment")).toHaveValue(""); await other.close();
  await page.request.get(`${origin}/recover`);
  await ui.getByRole("button", { name: "Retry last send", exact: true }).click();
  await expect(ui.locator("#status")).toContainText(`Queued ${pendingId}`);
  await expect(ui.locator("#drafts")).toContainText("Edited after failed send");
  const names = await readdir(join(project, ".review/outbox")); expect(names).toEqual([`${pendingId}.json`]);
  const submitted = JSON.parse(await readFile(join(project, ".review/outbox", names[0]), "utf8")); expect(submitted.items[0].text).toBe("Unsent editable note");
});

test("layout findings queue feedback and cannot be resolved by a different viewport", async ({ page }, info) => {
  await page.goto(origin);
  const frame = page.frameLocator("iframe"), ui = frame.locator("[data-artifacts-comments]");
  await ui.getByRole("button", { name: "Comments", exact: true }).click();
  await ui.getByRole("button", { name: "Check layout", exact: true }).click();
  await expect(ui.locator("#status")).toContainText("Full layout check");
  const finding = ui.locator("#findings article").filter({ hasText: "clipped-text - This deliberately" });
  await expect(finding).toContainText("OPEN"); await finding.getByRole("button", { name: "Queue finding" }).click(); await expect(finding).toContainText("QUEUED");
  await frame.locator("#clipped").evaluate(el => { el.style.width = "auto"; el.style.height = "auto"; });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ui.getByRole("button", { name: "Check layout", exact: true }).click(); await expect(ui.locator("#status")).toContainText("Full layout check");
  await expect(finding).toContainText("QUEUED");
  await page.setViewportSize({ width: 1440, height: 900 });
  await ui.getByRole("button", { name: "Check layout", exact: true }).click(); await expect(ui.locator("#status")).toContainText("Full layout check");
  await expect(finding).toContainText("RESOLVED");
  await page.screenshot({ path: info.outputPath("layout-findings.png"), fullPage: true });
});

test("unkeyed children stay detached instead of pretending to identify their keyed parent", async ({ page }) => {
  await page.goto(origin);
  const frame = page.frameLocator("iframe"), ui = frame.locator("[data-artifacts-comments]");
  await frame.getByText("Invented costs for a local review.", { exact: true }).click();
  await ui.locator("#pin").click();
  await expect(ui.locator("#quote")).toHaveText("Invented costs for a local review.");
  await expect(ui.locator("#detached")).toBeVisible();
});

test("change stepping reveals lazy marked blocks before resolving them and wraps backwards", async ({ page }) => {
  await page.goto(origin);
  const frame = page.frameLocator("iframe"), ui = frame.locator("[data-artifacts-comments]");
  await frame.locator('[data-artifact-change="diagram"]').evaluate(el => {
    el.remove();
    window.addEventListener("artifacts-change", event => {
      if (event.detail.key !== "diagram" || document.querySelector('[data-artifact-change="diagram"]')) return;
      requestAnimationFrame(() => {
        const block = document.createElement("section");
        block.dataset.artifactChange = "diagram"; block.textContent = "Lazy source node";
        document.querySelector("main")!.append(block);
      });
    });
  });
  await ui.getByRole("button", { name: "Comments", exact: true }).click();
  await ui.getByRole("button", { name: "Previous change", exact: true }).click();
  await expect(ui.locator("#changes")).toContainText("2/2: added - Added the source node");
  await expect(frame.locator('[data-artifact-change="diagram"]')).toBeVisible();
  await expect(frame.locator('[data-artifact-change="diagram"]')).toHaveCSS("outline-style", "solid");
});

test.describe("form answer ownership", () => {
  let app: ShotsServer, bundle: string;
  test.beforeAll(async () => {
    test.setTimeout(90_000);
    bundle = await mkdtemp(join(tmpdir(), "artifact-answer-browser-"));
    await writeFile(join(bundle, "artifact.json"), JSON.stringify({
      id: "synthetic-answer-ownership", title: "Fabricated answer ownership",
      form: { choose: true, fields: [{ key: "decision", type: "json", label: "Decision", from_choice: "decision",
        required: true, schema: { type: "object", properties: { verdict: { type: "string", title: "Verdict" } },
          required: ["verdict"], additionalProperties: false } }] },
    }));
    await writeFile(join(bundle, "items.jsonl"), ["alpha", "beta", "gamma"].map(key => JSON.stringify({
      key, title: `${key} evidence`, options: [{ id: "agent", label: "Synthetic agent", value: { decision: { verdict: `${key} proposed` } } }],
    })).join("\n"));
    app = await startShotsServer(bundle);
  });
  test.afterAll(async () => { app?.close(); if (bundle) await rm(bundle, { recursive: true, force: true }); });
  test.beforeEach(async ({ page }) => {
    const base = new URL(app.url).origin, id = "synthetic-answer-ownership";
    // Reload the same fabricated page and start a fresh round without reusing anyone's local state.
    const exported = await (await page.request.post(`${base}/api/admin/a/${id}/exports`, { headers: { "X-Artifacts": "1" } })).json();
    expect((await page.request.post(`${base}/api/admin/a/${id}/rounds`, {
      headers: { "X-Artifacts": "1" }, data: { export_id: exported.export.id },
    })).ok()).toBe(true);
    expect((await page.request.post(`${base}/api/a/${id}/items/beta/answers`, { headers: { "X-Artifacts": "1" },
      data: { choice: "agent", fields: { decision: { verdict: "beta recorded" } } } })).ok()).toBe(true);
    await page.addInitScript(key => localStorage.setItem(key, "synthetic-seen"), app.seenKey);
    await page.goto(`${app.url}#item=alpha`);
    await expect(page.getByRole("heading", { name: "alpha evidence", exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Filter review items" }).selectOption("all");
    await page.keyboard.press("1");
    await expect(page.getByRole("textbox", { name: "Verdict (required)", exact: true })).toHaveValue("alpha proposed");
  });

  test("navigation hotkeys stay on the saving item", async ({ page }) => {
    const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    await page.route("**/items/beta/answers", async route => {
      const response = await route.fetch(); held.resolve(); await release.promise; await route.fulfill({ response });
    });
    try {
      // Start in the middle so both forward and backward shortcuts could navigate.
      await page.getByRole("button", { name: "Next item (J)", exact: true }).click();
      await expect(page.getByRole("heading", { name: "beta evidence", exact: true })).toBeVisible();
      await page.getByRole("button", { name: /^Save and next/ }).click();
      await held.promise;
      const fetched: string[] = [];
      page.on("request", request => { if (request.method() === "GET" && request.url().includes("/items/")) fetched.push(request.url()); });
      await page.locator("body").click({ position: { x: 10, y: 10 } });
      for (const key of ["j", "ArrowDown", "n", "k", "ArrowUp"]) {
        await page.keyboard.press(key);
        await page.evaluate(() => { const { promise, resolve } = Promise.withResolvers<void>(); requestAnimationFrame(() => requestAnimationFrame(() => resolve())); return promise; });
        expect(fetched, key).toEqual([]);
        await expect(page).toHaveURL(/#item=beta$/);
      }
    } finally { release.resolve(); }
  });

  for (const delayed of ["answer", "inventory"] as const) test(`late ${delayed} result never replaces the active item's evidence or draft`, async ({ page }, info) => {
    const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const base = new URL(app.url).origin;
    const endpoint = delayed === "answer" ? "**/items/alpha/answers" : "**/api/a/synthetic-answer-ownership";
    await page.route(endpoint, async route => {
      const response = await route.fetch(); held.resolve(); await release.promise; await route.fulfill({ response });
    }, { times: 1 });
    try {
      await page.getByRole("button", { name: /^Save and next/ }).click();
      await held.promise;
      // Filter changes can select a different item even while queue clicks and hotkeys are blocked.
      await page.getByRole("combobox", { name: "Filter review items" }).selectOption("answered");
      await expect(page.getByRole("heading", { name: "beta evidence", exact: true })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Verdict (required)", exact: true })).toHaveValue("beta recorded");
      release.resolve();
      await expect(page.getByRole("button", { name: /^Save and next/ })).toBeEnabled();
      await expect(page).toHaveURL(/#item=beta$/);
      await expect(page.getByRole("heading", { name: "beta evidence", exact: true })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Verdict (required)", exact: true })).toHaveValue("beta recorded");
      await page.screenshot({ path: info.outputPath(`late-${delayed}-beta.png`), fullPage: true });
      const savedAlpha = await (await page.request.get(`${base}/api/a/synthetic-answer-ownership/items/alpha`)).json();
      expect(savedAlpha.mine.body.fields.decision.verdict).toBe("alpha proposed");
      await page.getByRole("textbox", { name: "Verdict (required)", exact: true }).fill("beta edited");
      await page.getByRole("button", { name: /^Save and next/ }).click();
      await expect.poll(async () => (await (await page.request.get(`${base}/api/a/synthetic-answer-ownership/items/beta`)).json()).mine.body.fields)
        .toEqual({ decision: { verdict: "beta edited" } });
    } finally { release.resolve(); }
  });

  test("cleared draft choice stays cleared after returning and is not credited to the saved agent", async ({ page }) => {
    await page.getByRole("button", { name: "Next item (J)", exact: true }).click();
    await expect(page.getByRole("heading", { name: "beta evidence", exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "Verdict (required)", exact: true }).fill("my independent edit");
    await page.getByRole("button", { name: "Next item (J)", exact: true }).click();
    await expect(page.getByRole("heading", { name: "gamma evidence", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Previous item (K)", exact: true }).click();
    await expect(page.getByRole("heading", { name: "beta evidence", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Verdict (required)", exact: true })).toHaveValue("my independent edit");
    const saved = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/items/beta/answers"));
    await page.getByRole("button", { name: /^Save and next/ }).click();
    expect((await (await saved).json()).body).toEqual({ choice: null, fields: { decision: { verdict: "my independent edit" } } });
  });
});
