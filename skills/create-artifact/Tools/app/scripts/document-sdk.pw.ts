import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { AnchorActivation, DocumentComment } from "../sdk/protocol.js";
declare global {
  interface Window {
    activations: AnchorActivation[];
    scrolled: { block: string; visible: boolean }[];
  }
}

// Reuse the existing isolated, fabricated Playwright harness, not a DOM mock.
const sdk = execFileSync("bun", ["build", join(import.meta.dirname, "../sdk/document.ts"), "--target=browser", "--format=esm"], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
const stored = { id: 42, email: "recorder@example.org", created_at: "2026-12-02T00:00:00Z", round: 1, key: "example-E3", text: "Fabricated comment", anchor: { type: "TextQuoteSelector", block: "example-E3", exact: "Recorded ledger passage", prefix: "", suffix: "" } } satisfies DocumentComment;

async function mount(page: Page, reveal: boolean, comment: DocumentComment = stored) {
  await page.setContent('<!doctype html><html lang="en"><title>Fabricated SDK anchor test</title><body><main><h1>Local anchor fixture</h1><div style="height:200vh"></div><div id="target"></div></main></body></html>');
  await page.addScriptTag({ type: "module", content: `${sdk}
    window.activations=[];window.scrolled=[];
    const nativeScroll=HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView=function(options){window.scrolled.push({block:this.dataset.artifactKey,visible:!!this.getClientRects().length});nativeScroll.call(this,options)};
    window.addEventListener('artifacts-anchor',event=>{
      window.activations.push(event.detail);
      if(${reveal})requestAnimationFrame(()=>{if(!document.querySelector('[data-artifact-key="example-E3"]')){const block=document.createElement('article');block.dataset.artifactKey=event.detail.block;block.textContent=event.detail.quote;document.getElementById('target').append(block)}});
    });
    const bridge=Object.assign(new EventTarget(),{comments:async()=>[${JSON.stringify(comment)}],drafts:async()=>'',file:async()=>{throw Object.assign(new Error('Not declared'),{code:'file_refused'})}});
    window.commentsUI=installComments(bridge);
  ` });
  await page.getByRole("button", { name: "Comments", exact: true }).click();
  await page.getByRole("button", { name: "Detached: Recorded ledger passage (1)", exact: true }).waitFor();
}

test("stored anchor event reveals lazy content before re-resolution, highlight and scrolling", async ({ page }) => {
  await mount(page, true);
  await page.getByRole("button", { name: "Detached: Recorded ledger passage (1)", exact: true }).click();
  await expect(page.locator('[data-artifact-key="example-E3"]')).toBeVisible();
  const host = page.locator("[data-artifacts-comments]");
  await expect.poll(() => page.evaluate(() => window.scrolled)).toEqual([{ block: "example-E3", visible: true }]);
  expect(await page.evaluate(() => window.activations)).toEqual([{ commentId: 42, block: "example-E3", key: "example-E3", quote: "Recorded ledger passage", detached: true }]);
  await expect(host.locator("#detached")).toBeHidden();
  expect(await page.evaluate(() => CSS.highlights.get("artifact-comments")?.size)).toBe(1);
  await page.locator('[data-artifact-key="example-E3"]').evaluate(element => element.remove());
  await page.getByRole("button", { name: "Jump to anchor", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.scrolled.length)).toBe(2);
  expect(await page.evaluate(() => window.activations[1])).toEqual({ commentId: 42, block: "example-E3", key: "example-E3", quote: "Recorded ledger passage", detached: true });
  await expect(host.locator("#detached")).toBeHidden();
  await page.evaluate(() => {
    const rect = document.querySelector('[data-artifact-key="example-E3"]')!.getBoundingClientRect();
    const button = document.createElement("button");
    button.textContent = "Unrelated action";
    Object.assign(button.style, { position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, zIndex: "2000" });
    document.body.append(button);
  });
  await page.getByRole("button", { name: "Unrelated action", exact: true }).click();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await page.evaluate(() => window.activations.length)).toBe(2);
});

test("unresolved anchors retain the stored quote and detached thread", async ({ page }) => {
  await mount(page, false, {...stored, key: null, anchor: {...stored.anchor, block: "background"}});
  await page.getByRole("button", { name: "Detached: Recorded ledger passage (1)", exact: true }).click();
  const host = page.locator("[data-artifacts-comments]");
  await expect(host.locator("#quote")).toHaveText("Recorded ledger passage");
  expect(await page.evaluate(() => window.scrolled)).toEqual([]);
  await expect(host.locator("#detached")).toBeVisible();
  expect(await page.evaluate(() => CSS.highlights.get("artifact-comments")?.size)).toBe(0);
  expect(await page.evaluate(() => window.activations)).toEqual([{ commentId: 42, block: "background", key: null, quote: "Recorded ledger passage", detached: true }]);
});
