#!/usr/bin/env bun
/// <reference lib="dom" />
// Local layout gate and screenshots, using the real Worker and an isolated Playwright browser.
// bun run shots [--out DIR] [--item KEY] [--pick N] [--edit] [--cite] [--seen] [--keep] [--example DIR]
// --seen marks the Instructions as seen (as after a first save); without it every view is a first visit.
// --example accepts either the dummy artifact or a calibration artifact directory.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium, type Page } from "playwright";
import type * as Axe from "axe-core";
import { instructionsKey } from "../src/lib/onboarding.ts";
import { layoutFixture } from "./layout-fixture.ts";
import { rawCentsValues, visibleNoiseScript } from "./visible-noise.ts";
import { DEV_URL as BASE } from "../dev/port.ts";

const APP = resolve(import.meta.dirname, "..");
export const FAKE_EXAMPLE = join(APP, "../examples/dummy");

function run(cmd: string[], cwd = APP) {
  const p = spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: "utf8" });
  if (p.error) throw p.error;
  if (p.status !== 0) throw new Error(`${cmd.join(" ")} failed:\n${p.stderr}${p.stdout}`);
  return p.stdout;
}
const up = async () => fetch(`${BASE}/api/artifacts`).then((r) => r.ok, () => false);

// A painted PDF canvas can still be entirely white when an image decoder is missing.
export function measurePdfCanvas(canvas: HTMLCanvasElement, referenceRatio: number) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("PDF canvas has no 2D context");
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let ink = 0;
  for (let index = 0; index < data.length; index += 4)
    if (data[index + 3]! > 0 && (data[index]! < 245 || data[index + 1]! < 245 || data[index + 2]! < 245)) ink++;
  const ratio = ink / (canvas.width * canvas.height);
  return { width: canvas.width, height: canvas.height, ratio, pass: ratio >= referenceRatio * 0.25 && ratio <= referenceRatio * 4 };
}

// Kept in this script so the gate and its diagnostic contract cannot drift apart.
export async function measureLayout(surface: "review" | "document-host" | "document-page" | void = "review") {
  const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const describe = (el: Element) => ({
    tag: el.tagName.toLowerCase(),
    label: (el.getAttribute("aria-label") || el.getAttribute("name") || el.textContent || "").trim().slice(0, 160),
    id: el.id || undefined,
    classes: el.getAttribute("class"),
  });
  type Box = { left: number; right: number; top: number; bottom: number };
  const intersects = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const intersection = (a: Box, b: Box): Box => ({
    left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
  });
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const excluded = (el: Element) => !!el.closest(
    'script,style,noscript,[hidden],[aria-hidden="true"],.sr-only,.react-pdf__Page__textContent,.react-pdf__Page__annotations',
  );
  const shown = (el: Element) => {
    const style = getComputedStyle(el);
    return !excluded(el) && style.visibility !== "hidden" && style.display !== "none" &&
      Number(style.opacity) !== 0 && el.getClientRects().length > 0;
  };
  const coveredByStickySurface = (element: Element, box: Box) => {
    let hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    if (hit?.shadowRoot) hit = hit.shadowRoot.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    if (!hit || element.contains(hit) || hit.contains(element)) return false;
    let opaqueSurface = false;
    for (let ancestor: Element | null = hit; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor.contains(element)) return false;
      const style = getComputedStyle(ancestor);
      if (Number(style.opacity) < 1) opaqueSurface = false;
      const bounds = ancestor.getBoundingClientRect();
      const coversBox = bounds.left <= box.left + 1 && bounds.right >= box.right - 1 &&
        bounds.top <= box.top + 1 && bounds.bottom >= box.bottom - 1;
      const color = style.backgroundColor;
      let alpha = 1;
      if (color === "transparent") alpha = 0;
      else if (color.startsWith("rgba(")) alpha = Number.parseFloat(color.slice(color.lastIndexOf(",") + 1));
      else if (color.includes("/")) {
        const value = color.slice(color.lastIndexOf("/") + 1);
        alpha = Number.parseFloat(value) / (value.includes("%") ? 100 : 1);
      }
      if (coversBox && alpha >= 1 && Number(style.opacity) === 1) opaqueSurface = true;
      // Only an independently painted sticky/fixed surface is intentional
      // occlusion. Sibling cells/labels in the same surface still fail.
      if (coversBox && opaqueSurface && (style.position === "sticky" || style.position === "fixed")) return true;
    }
    return false;
  };
  const issues: { gate: string; element?: ReturnType<typeof describe>; detail: unknown }[] = [];
  const intentionalTruncation: ReturnType<typeof describe>[] = [];
  let smallestFont: { px: number; element: ReturnType<typeof describe> } | null = null;
  let smallestControl: { width: number; height: number; element: ReturnType<typeof describe> } | null = null;
  const fragments: { element: Element; box: Box; text: string }[] = [];
  const clipped = new Set<Element>();
  const smallFonts = new Set<Element>();
  const textRoots = [document.body, ...[...document.querySelectorAll("*")].flatMap((el) => el.shadowRoot ? [el.shadowRoot] : [])];
  for (const root of textRoots) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const el = node.parentElement;
    if (!el || !node.textContent?.trim() || !shown(el)) continue;
    const font = Number.parseFloat(getComputedStyle(el).fontSize);
    if (!smallestFont || font < smallestFont.px) smallestFont = { px: font, element: describe(el) };
    if (font < 12 && !smallFonts.has(el)) {
      smallFonts.add(el);
      issues.push({ gate: "font-size", element: describe(el), detail: { px: font, minimum: 12 } });
    }
    // Check character boxes, not a word's bounding box: a wrapped word's union
    // can look like a perfectly valid cell. Whitespace and punctuation are legal
    // word boundaries; underscores and apostrophes remain part of the word.
    const text = node.textContent;
    const words = text.matchAll(/https?:\/\/\S+|[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}\p{N}_]+)*/gu);
    for (const match of words) {
      const word = match[0];
      const characterBoxes: DOMRect[] = [];
      const characterRange = document.createRange();
      for (let offset = 0; offset < word.length;) {
        const length = word.codePointAt(offset)! > 0xffff ? 2 : 1;
        characterRange.setStart(node, match.index + offset);
        characterRange.setEnd(node, match.index + offset + length);
        characterBoxes.push(...[...characterRange.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
        offset += length;
      }
      const first = characterBoxes[0];
      if (!first || !characterBoxes.some((rect) => Math.min(first.bottom, rect.bottom) <= Math.max(first.top, rect.top) + 1)) continue;
      const cell = el.closest("td,th,[role=cell],[role=columnheader]");
      const titled = el.closest("[title]");
      const fullTextTitle = titled && cell?.contains(titled) &&
        titled.getAttribute("title")?.trim() === titled.textContent?.trim();
      const cellStyle = cell ? getComputedStyle(cell) : null;
      const availableWidth = cell && cellStyle
        ? (cell.clientWidth - Number.parseFloat(cellStyle.paddingLeft) - Number.parseFloat(cellStyle.paddingRight)) * zoom
        : Infinity;
      // Only an intrinsically oversized URL/hash in a cell with its exact full
      // text on hover may split. Ordinary prose, short IDs and untitled cells fail.
      const identifier = /^https?:\/\/\S+$/.test(word) || /^[a-f\d]{32,}$/i.test(word);
      if (identifier && fullTextTitle && characterBoxes.reduce((width, rect) => width + rect.width, 0) > availableWidth + 1) continue;
      issues.push({ gate: "split-word", element: describe(el), detail: { word, lines: characterBoxes.map(({ top, bottom }) => ({ top, bottom })) } });
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      let box: Box = rect;
      // Scroll containers may intentionally reveal only part of a line. Hidden/clip
      // ancestors may not, unless an ellipsis has a complete title/accessible label.
      for (let ancestor: Element | null = el; ancestor && box.right > box.left && box.bottom > box.top; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const bounds = ancestor.getBoundingClientRect();
        const clipsX = /^(hidden|clip|auto|scroll)$/.test(style.overflowX);
        const clipsY = /^(hidden|clip|auto|scroll)$/.test(style.overflowY);
        const clip = {
          left: clipsX ? bounds.left : -Infinity, right: clipsX ? bounds.right : Infinity,
          top: clipsY ? bounds.top : -Infinity, bottom: clipsY ? bounds.bottom : Infinity,
        };
        const outsideX = clipsX && (box.left < clip.left - 1 || box.right > clip.right + 1);
        const outsideY = clipsY && (box.top < clip.top - 1 || box.bottom > clip.bottom + 1);
        const hiddenClip = (outsideX && /^(hidden|clip)$/.test(style.overflowX)) ||
          (outsideY && /^(hidden|clip)$/.test(style.overflowY));
        if (hiddenClip && intersects(box, viewport) && !clipped.has(el)) {
          clipped.add(el);
          const fullText = ancestor.textContent?.trim() || "";
          const alternative = ancestor.getAttribute("title") || ancestor.getAttribute("aria-label") || "";
          const ellipsis = outsideX && !outsideY && style.textOverflow === "ellipsis";
          const lineClamp = Number.parseInt(style.webkitLineClamp, 10) > 0;
          if ((ellipsis || lineClamp) && alternative.includes(fullText)) {
            intentionalTruncation.push(describe(ancestor));
          } else {
            issues.push({ gate: "clipped-text", element: describe(el), detail: { text: node.textContent, clipper: describe(ancestor), outsideX, outsideY } });
          }
        }
        box = intersection(box, clip);
      }
      box = intersection(box, viewport);
      if (box.right > box.left && box.bottom > box.top) fragments.push({ element: el, box, text: node.textContent.trim().slice(0, 160) });
    }
  }
  }
  const overlaps = new Set<string>();
  for (let i = 0; i < fragments.length; i++) {
    const a = fragments[i]!;
    for (let j = i + 1; j < fragments.length; j++) {
      const b = fragments[j]!;
      if (a.element === b.element || a.element.contains(b.element) || b.element.contains(a.element) || !intersects(a.box, b.box)) continue;
      // Ordinary inline descendants are not separate labels/cells. Different cells,
      // controls, labels and sibling blocks are independent readable regions.
      const region = (el: Element) => el.closest("td,th,label,button,a,input,select,textarea,[role=button],p,li,legend") || el;
      const ar = region(a.element), br = region(b.element);
      if (ar === br || ar.contains(br) || br.contains(ar)) continue;
      const overlap = intersection(a.box, b.box);
      if (coveredByStickySurface(a.element, overlap) || coveredByStickySurface(b.element, overlap)) continue;
      const key = `${i}:${describe(br).label}`;
      if (overlaps.has(key)) continue;
      overlaps.add(key);
      issues.push({ gate: "text-overlap", element: describe(a.element), detail: { text: a.text, other: describe(b.element), otherText: b.text } });
    }
  }
  const controls = textRoots.flatMap((root) => [...root.querySelectorAll('button,input:not([type=hidden]),select,textarea,a[href],[role=button],[role=checkbox],[role=radio],[role=tab],[tabindex]:not([tabindex="-1"])')]);
  for (const el of controls) {
    if (!shown(el)) continue;
    const rect = el.getBoundingClientRect();
    const width = rect.width / zoom, height = rect.height / zoom;
    if (!smallestControl || height < smallestControl.height || (height === smallestControl.height && width < smallestControl.width))
      smallestControl = { width, height, element: describe(el) };
    if (width < 23.99 || height < 23.99)
      issues.push({ gate: "target-size", element: describe(el), detail: { width, height, minimum: 24 } });
    if (el.matches("input,select,textarea")) {
      const px = Number.parseFloat(getComputedStyle(el).fontSize);
      if (!smallestFont || px < smallestFont.px) smallestFont = { px, element: describe(el) };
      if (px < 12) issues.push({ gate: "font-size", element: describe(el), detail: { px, minimum: 12 } });
    }
    // Form values are rendered by the browser, not DOM text nodes. Catch sibling
    // labels overflowing into their control without mistaking its own text for overlap.
    // Only the part of the control its scroll/clip ancestors leave visible can cover text.
    let visible: Box = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    for (let ancestor = el.parentElement; ancestor && visible.right > visible.left && visible.bottom > visible.top; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const bounds = ancestor.getBoundingClientRect();
      if (/^(hidden|clip|auto|scroll)$/.test(style.overflowX)) visible = intersection(visible, { ...visible, left: bounds.left, right: bounds.right });
      if (/^(hidden|clip|auto|scroll)$/.test(style.overflowY)) visible = intersection(visible, { ...visible, top: bounds.top, bottom: bounds.bottom });
    }
    for (const fragment of fragments) {
      if (el.contains(fragment.element) || fragment.element.contains(el) || !intersects(visible, fragment.box)) continue;
      const overlap = intersection(visible, fragment.box);
      if (coveredByStickySurface(el, overlap) || coveredByStickySurface(fragment.element, overlap)) continue;
      if (fragment.element.closest("label,td,th"))
        issues.push({ gate: "label-control-overlap", element: describe(fragment.element), detail: { control: describe(el), text: fragment.text } });
    }
  }
  let decisionLayout: { ledgerHeight: number; fieldsHeight: number; footerHeight: number } | null = null;
  if (surface === "review") {
  const footer = document.querySelector("[data-review-footer]");
  const fields = document.querySelector("[data-review-fields]");
  if (!footer || !fields) {
    issues.push({ gate: "footer-boundary", detail: "Expected separate decision scroller and action footer" });
  } else {
    const footerBox = footer.getBoundingClientRect();
    const fieldsBox = fields.getBoundingClientRect();
    const main = footer.closest("main");
    const column = footer.closest("form");
    const columnBox = column?.getBoundingClientRect();
    if (!columnBox?.height || columnBox.bottom > footerBox.bottom + 1)
      issues.push({ gate: "decision-bottom-gap", detail: { columnBottom: columnBox?.bottom, footerBottom: footerBox.bottom } });
    const contentBox = fields.firstElementChild?.getBoundingClientRect();
    if (contentBox && fields.scrollHeight <= fields.clientHeight + 1 && fieldsBox.bottom > contentBox.bottom + 1)
      issues.push({ gate: "decision-field-gap", element: describe(fields), detail: { fieldsBottom: fieldsBox.bottom, contentBottom: contentBox.bottom } });
    const ledger = document.querySelector('[aria-label="Account ledger rows"]');
    // A card border is not spare ledger space; measure the inner edge at CSS zoom.
    const mainBottom = main ? main.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(main).borderBottomWidth) * zoom : 0;
    if (ledger && shown(ledger) && ledger.scrollHeight > ledger.clientHeight + 1 && main && mainBottom > footerBox.bottom + 1)
      issues.push({ gate: "ledger-spare-height", detail: { mainBottom, footerBottom: footerBox.bottom } });
    decisionLayout = {
      ledgerHeight: document.querySelector('[aria-label="Ledger context"]')?.getBoundingClientRect().height ?? 0,
      fieldsHeight: fieldsBox.height, footerHeight: footerBox.height,
    };
    if (fieldsBox.bottom > footerBox.top + 1 || !/^(auto|scroll)$/.test(getComputedStyle(fields).overflowY))
      issues.push({ gate: "footer-boundary", element: describe(fields), detail: { scrollerBottom: fieldsBox.bottom, footerTop: footerBox.top } });
    for (const fragment of fragments) {
      if (!main?.contains(fragment.element) || footer.contains(fragment.element)) continue;
      if (intersects(fragment.box, footerBox))
        issues.push({ gate: "footer-text-overlap", element: describe(fragment.element), detail: "Decision text intersects the action footer" });
      if (fragment.box.bottom > footerBox.bottom + 1)
        issues.push({ gate: "content-below-footer", element: describe(fragment.element), detail: "Decision text is painted below the action footer" });
    }
  }
  }
  if (surface === "document-host") {
    const frame = document.querySelector("iframe");
    const box = frame?.getBoundingClientRect();
    if (!box || box.height < innerHeight / 2 || frame?.getAttribute("sandbox") !== "allow-scripts")
      issues.push({ gate: "document-frame", detail: { height: box?.height, sandbox: frame?.getAttribute("sandbox") } });
  }
  // Root scrollWidth and clientWidth use different coordinate spaces under CSS zoom.
  // The body box and its scroll extent are converted to the visual CSS-pixel viewport.
  const bodyBox = document.body.getBoundingClientRect();
  const pageWidth = Math.max(bodyBox.right, bodyBox.left + document.body.scrollWidth * zoom);
  if (pageWidth > innerWidth + 1)
    issues.push({ gate: "horizontal-page-overflow", detail: { renderedWidth: pageWidth, viewportWidth: innerWidth } });
  // The review page scrolls only inside its own regions. If the document itself can scroll, the reviewer
  // finds a blank bar below the app (an absolutely positioned descendant escaping a non-positioned scroller).
  // Checked with every inner scroller at its start and again at its end.
  const root = document.scrollingElement ?? document.documentElement;
  const scrollers = [...document.querySelectorAll("*")].filter((el) => /^(auto|scroll)$/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1);
  for (const end of surface === "document-page" ? [] : [false, true]) {
    const saved = scrollers.map((el) => el.scrollTop);
    if (end) for (const el of scrollers) el.scrollTop = el.scrollHeight;
    // CSS zoom also scales the app's 100svh height: above 1 the page is exactly zoom x viewport tall under
    // emulation; below 1 it is shorter and the document stays viewport tall.
    if (root.scrollHeight > root.clientHeight * Math.max(1, zoom) + 1)
      issues.push({ gate: "vertical-page-overflow", detail: { scrollersAtEnd: end, documentHeight: root.scrollHeight, viewportHeight: root.clientHeight, zoom } });
    scrollers.forEach((el, index) => { el.scrollTop = saved[index]!; });
  }
  if (!smallestFont || !smallestControl)
    issues.push({ gate: "content-ready", detail: "Expected review text and controls, not an empty or failed page" });
  const axe = Reflect.get(window, "axe") as typeof Axe;
  const accessibility = await axe.run(document, { resultTypes: ["violations", "incomplete"] });
  for (const violation of accessibility.violations) {
    if (violation.impact === "serious" || violation.impact === "critical")
      issues.push({ gate: "axe", detail: violation });
  }
  return {
    pass: issues.length === 0, zoom, smallestFont, smallestControl, decisionLayout, issues, intentionalTruncation,
    axe: { version: accessibility.testEngine.version, violations: accessibility.violations, incomplete: accessibility.incomplete },
  };
}

const views = [
  ...[[1280, 800], [1440, 900], [1568, 957], [1920, 1080], [2560, 1440]].map(([width, height]) => ({
    name: `${width}x${height}-light`, width: width!, height: height!, theme: "light", zoom: 1,
  })),
  ...[1.25, 1.5, 0.9].map((zoom) => ({
    name: `1440x900-light-zoom-${Math.round(zoom * 100)}`, width: 1440, height: 900, theme: "light", zoom,
  })),
  { name: "1440x900-dark", width: 1440, height: 900, theme: "dark", zoom: 1 },
];
// Shared by the complete shots matrix and the fake-only Playwright baselines.
// Importing this module never starts a server or runs the CLI.
export type ShotsServer = { url: string; seenKey: string; close: (keep?: boolean) => void };

let activeServer: ShotsServer | undefined;
export async function startShotsServer(example = FAKE_EXAMPLE): Promise<ShotsServer> {
  if (resolve(example).endsWith("/examples/document")) run(["bun", "../examples/document/build.ts"]);
  if (activeServer) {
    const loaded = JSON.parse(run(["bun", "../artifacts.ts", "load", resolve(example), "--config", "dev/app.json", "--dev-any-id"]));
    return { ...activeServer, url: `${BASE}/a/${loaded.artifact}`, close() {} };
  }
  let server: ChildProcess | undefined;
  const state = mkdtempSync(join(tmpdir(), "artifacts-local-state-"));
  try {
    if (await up()) throw new Error("Local test port is already in use; set ARTIFACTS_DEV_PORT to an unused port");
    {
      run(["bunx", "wrangler", "d1", "execute", "DB", "--local", "--file", "worker/schema.sql", "--persist-to", state]);
      server = spawn("bunx", ["vite"], { cwd: APP, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ARTIFACTS_STATE_DIR: state } });
      let startupError: Error | undefined;
      server.on("error", (error) => { startupError = error; });
      for (let i = 0; i < 120 && !startupError && !(await up()); i++) await sleep(500);
      if (startupError) throw startupError;
      if (!(await up())) throw new Error("dev server did not start");
    }
    const loaded = JSON.parse(run(["bun", "../artifacts.ts", "load", resolve(example), "--config", "dev/app.json", "--dev-any-id"])) as { artifact: string };
    const response = await fetch(`${BASE}/api/a/${encodeURIComponent(loaded.artifact)}`);
    if (!response.ok) throw new Error(`Loaded artifact returned HTTP ${response.status}`);
    const { me } = await response.json() as { me: { email: string } };
    activeServer = {
      url: `${BASE}/a/${loaded.artifact}`,
      seenKey: instructionsKey(loaded.artifact, me.email),
      close(keep = false) {
        if (keep) server?.unref();
        else {
          activeServer = undefined;
          if (server && server.exitCode === null) {
            server.once("exit", () => rmSync(state, { recursive: true, force: true }));
            server.kill();
          } else rmSync(state, { recursive: true, force: true });
        }
      },
    };
    return activeServer;
  } catch (error) {
    if (server && server.exitCode === null) {
      server.once("exit", () => rmSync(state, { recursive: true, force: true }));
      server.kill();
    } else rmSync(state, { recursive: true, force: true });
    throw error;
  }
}

export async function prepareShotPage(page: Page, options: {
  url: string; seenKey: string; seen: boolean; width: number; height: number;
  theme: string; zoom: number; item?: string; pick?: string; edit?: boolean; cite?: boolean;
}) {
  await page.setViewportSize({ width: options.width, height: options.height });
  await page.goto("about:blank");
  await page.goto(`${options.url}?theme=${options.theme}${options.item ? `#item=${encodeURIComponent(options.item)}` : ""}`);
  await page.waitForSelector("form");
  await page.evaluate(({ key, seen }) => seen ? localStorage.setItem(key, "shots") : localStorage.removeItem(key),
    { key: options.seenKey, seen: options.seen });
  await page.reload();
  await page.waitForSelector("form");
  await page.evaluate(async (zoom) => {
    document.documentElement.style.zoom = String(zoom);
    await document.fonts.ready;
  }, options.zoom);
  if (options.pick) await page.keyboard.press(options.pick);
  if (options.edit) await page.keyboard.press("e");
  if (options.cite) await page.evaluate(() => document.querySelector<HTMLButtonElement>('button[aria-label^="Open "][aria-label*=" source for "]')?.click());
  await page.evaluate(async () => {
    const deadline = Date.now() + 15000;
    // react-pdf creates its canvas before painting and hides it until render resolves.
    const painted = () => {
      const canvas = document.querySelector<HTMLCanvasElement>(".react-pdf__Page canvas");
      return canvas && canvas.width > 0 && getComputedStyle(canvas).visibility !== "hidden";
    };
    const pendingPdf = () => document.querySelector('[aria-label="Source documents"]')?.textContent?.includes("Loading PDF viewer...") || (document.querySelector(".react-pdf__Document") && !painted());
    // Spinners never end; finite entrance animations must finish before measuring.
    await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined)));
    const { promise, resolve } = Promise.withResolvers<void>();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    await promise;
    while (pendingPdf() && Date.now() < deadline) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 100);
      await promise;
    }
    if (pendingPdf())
      throw new Error("PDF has no painted page");
  });
}

async function mutationChecks(out: string) {
  mkdirSync(out, { recursive: true });
  const session = await chromium.launch();
  const page = await session.newPage();
  const execute = (code: string, ..._options: string[]) => new Function("page", `return (${code})(page)`)(page) as Promise<string>;
  try {
    const output = await execute(`async (page) => {
      await page.goto("about:blank");
      await page.setViewportSize({ width: 1440, height: 900 });
      const check = async (mutation) => {
        await page.setContent(${JSON.stringify(layoutFixture)});
        await page.addScriptTag({ path: ${JSON.stringify(resolve(APP, "node_modules/axe-core/axe.min.js"))} });
        const baseline = await page.evaluate(${measureLayout.toString()});
        if (!baseline.pass) throw new Error("Mutation fixture does not pass: " + JSON.stringify(baseline.issues));
        await page.evaluate(mutation);
        return await page.evaluate(${measureLayout.toString()});
      };
      const split = await check(() => { document.querySelector("#word").style.width = "6ch"; });
      const overflow = await check(() => { document.querySelector("[data-review-fields]").style.position = "static"; });
      const noiseCases = [
        ["visible-uuid", '<span>12345678-1234-4abc-8def-123456789abc</span>', false],
        ["visible-hash", '<span>' + '0123456789abcdef'.repeat(2) + '</span>', false],
        ["visible-snake-case", '<span>amount_cents</span>', false],
        ["visible-key-value", '<span>Synthetic source slot=1 type=Example</span>', false],
        ["inline-split-identifier", '<span>amount_</span><span>cents</span>', false],
        ["visible-timestamp", '<span>2026-11-25T14:03:02Z</span>', false],
        ["visible-raw-cents", '<span>12500</span>', false],
        ["raw-small-cents-remain-gated", '<span>7</span>', false],
        ["semantic-counts", '<span>0 answered · Edit 7 agreed fields · PDF 1 · Page 1 of 20 · 100%</span>', true],
        ["keyboard-shortcut", '<button>Use all<kbd>1</kbd></button>', true],
        ["keyboard-does-not-excuse-identifiers", '<kbd>amount_cents</kbd>', false],
        ["page-number-control", '<input type="number" aria-label="Page number" value="1">', true],
        ["letter-count-control", '<label for="synthetic-count">Letter count</label><input type="number" id="synthetic-count" value="1">', true],
        ["count-control-does-not-excuse-identifiers", '<label for="synthetic-count">Letter count</label><input id="synthetic-count" value="amount_cents">', false],
        ["original-pdf-source", '<div class="react-pdf__Page"><span>5000</span><span>amount_cents</span><span>20</span></div>', true],
        ["pdf-toolbar-stays-gated", '<div class="react-pdf__Document"><button>5000</button></div>', false],
        ["ui-field-beside-pdf-stays-gated", '<div class="react-pdf__Page"><span>5000</span></div><span>5000</span>', false],
        ["split-currency-context", '<span>$</span><span>5000</span>', true],
        ["visible-input-value", '<input aria-label="Synthetic value" value="amount_cents">', false],
        ["input-rendered-unit", '<input aria-label="Synthetic amount" data-unit="USD" value="12500"><span>USD</span>', true],
        ["input-prefix-unit", '<span>$</span><input aria-label="Synthetic amount" data-unit="USD" value="12500">', true],
        ["input-unit-missing", '<input aria-label="Synthetic amount" data-unit="USD" value="12500">', false],
        ["input-unit-hidden", '<input aria-label="Synthetic amount" data-unit="USD" value="12500"><span hidden>USD</span>', false],
        ["input-unit-outside-viewport", '<input aria-label="Synthetic amount" data-unit="USD" value="12500"><span style="position:fixed;left:-10000px">USD</span>', false],
        ["input-unit-does-not-excuse-identifiers", '<input aria-label="Synthetic amount" data-unit="USD" value="amount_cents"><span>USD</span>', false],
        ["visible-selected-option", '<select aria-label="Synthetic value"><option>amount_cents</option></select>', false],
        ["aria-hidden-is-still-painted", '<span aria-hidden="true">amount_cents</span>', false],
        ["hidden-dom", '<div style="display:none"><span>amount_cents</span></div><span>Readable</span>', true],
        ["transparent-ancestor", '<div style="opacity:0"><span>amount_cents</span></div><span>Readable</span>', true],
        ["transparent-text", '<span style="color:transparent">amount_cents</span><span>Readable</span>', true],
        ["title-only", '<span title="amount_cents">Readable</span>', true],
        ["outside-viewport", '<span style="position:fixed;left:-10000px">amount_cents</span>', true],
        ["clipped-scroller", '<div style="height:20px;overflow:hidden"><span style="display:block;margin-top:100px">amount_cents</span></div>', true],
        ["raw-json-disclosure", '<div data-raw-json><textarea aria-label="Raw JSON">amount_cents</textarea></div>', true],
        ["case-data-disclosure", '<div data-case-data><span>amount_cents</span></div>', true],
        ["unselected-option", '<select aria-label="Synthetic value"><option>Readable</option><option>amount_cents</option></select>', true],
        ["offscreen-textarea-line", '<textarea aria-label="Synthetic value" rows="1" style="height:22px;padding:0;border:1px solid;font:14px/20px Arial">Readable\\namount_cents</textarea>', true],
      ];
      const noiseResults = [];
      for (const [mutation, html, expectedPass] of noiseCases) {
        await page.setContent(${JSON.stringify(layoutFixture)});
        await page.locator("#word").evaluate((element, html) => { element.innerHTML = html; }, html);
        const report = await page.evaluate(() => ${visibleNoiseScript([0, 1, 7, 20, 100, 5000, 12500])});
        noiseResults.push({ mutation, killed: report.pass === expectedPass, issues: report.issues });
      }
      const results = [
        { mutation: "forced-word-split", killed: split.issues.some((issue) => issue.gate === "split-word"), issues: split.issues },
        { mutation: "removed-relative", killed: overflow.issues.some((issue) => issue.gate === "vertical-page-overflow"), issues: overflow.issues },
        ...noiseResults,
      ];
      return "ARTIFACTS_MUTATIONS:" + btoa(unescape(encodeURIComponent(JSON.stringify(results))));
    }`, "--full", "--timeout", "60000");
    const encoded = output.match(/ARTIFACTS_MUTATIONS:([A-Za-z0-9+/=]+)/)?.[1];
    if (!encoded) throw new Error(`Browser returned no mutation report: ${output}`);
    const results = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as { mutation: string; killed: boolean }[];
    await Bun.write(join(out, "mutations.json"), JSON.stringify(results, null, 2) + "\n");
    console.log(JSON.stringify(results));
    if (!results.every((result) => result.killed)) process.exitCode = 1;
  } finally {
    await session.close();
  }
}

async function main() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      out: { type: "string", default: "/tmp/artifacts-shots" },
      item: { type: "string" },
      pick: { type: "string" },
      edit: { type: "boolean", default: false },
      cite: { type: "boolean", default: false },
      keep: { type: "boolean", default: false },
      seen: { type: "boolean", default: false },
      example: { type: "string", default: FAKE_EXAMPLE },
      mutations: { type: "boolean", default: false },
    },
  });
  const OUT = resolve(values.out!);
  if (values.mutations) return mutationChecks(OUT);
  const session = await chromium.launch();
  const page = await session.newPage();
  const execute = (code: string, ..._options: string[]) => new Function("page", `return (${code})(page)`)(page) as Promise<string>;
  let app: ShotsServer | undefined;
  let url: string | undefined;
  const results: { view: typeof views[number]; screenshot?: string; diagnostics: string; pass: boolean; error?: string; smallestFont?: unknown; smallestControl?: unknown }[] = [];
  mkdirSync(OUT, { recursive: true });
  try {
    const cents = rawCentsValues((await Bun.file(join(resolve(values.example!), "items.jsonl")).text())
      .split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line)));
    app = await startShotsServer(values.example);
    url = app.url;
    for (const view of views) {
      const diagnostics = join(OUT, `${view.name}.gates.json`);
      const screenshot = join(OUT, `${view.name}.png`);
      let result: typeof results[number] = { view, diagnostics, pass: false };
      try {
        // One browser operation per view avoids a CLI round trip for every wait.
        const output = await execute(`async (page) => {
          await (${prepareShotPage.toString()})(page, ${JSON.stringify({
            url, seenKey: app.seenKey, seen: values.seen,
            ...view, item: values.item, pick: values.pick, edit: values.edit, cite: values.cite,
          })});
          await page.addScriptTag({ path: ${JSON.stringify(resolve(APP, "node_modules/axe-core/axe.min.js"))} });
          return await page.evaluate(async () => {
            const report = await (${measureLayout.toString()})();
            const noise = ${visibleNoiseScript(cents)};
            report.issues.push(...noise.issues);
            report.pass &&= noise.pass;
            return "ARTIFACTS_GATE:" + btoa(unescape(encodeURIComponent(JSON.stringify(report))));
          });
        }`, "--full", "--timeout", "60000");
        const encoded = output.match(/ARTIFACTS_GATE:([A-Za-z0-9+/=]+)/)?.[1];
        if (!encoded) throw new Error(`Browser returned no gate report: ${output}`);
        const report = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
        await Bun.write(diagnostics, JSON.stringify({ view, url, ...report }, null, 2) + "\n");
        result = { ...result, pass: report.pass, smallestFont: report.smallestFont, smallestControl: report.smallestControl };
      } catch (error) {
        result.error = String(error);
        await Bun.write(diagnostics, JSON.stringify({ view, url, pass: false, error: result.error }, null, 2) + "\n");
      }
      // Capture failed views too; a gate failure must not hide the remaining matrix.
      try {
        await page.screenshot({ path: screenshot });
        result.screenshot = screenshot;
      } catch (error) {
        result.pass = false;
        result.error = [result.error, String(error)].filter(Boolean).join("\n");
      }
      results.push(result);
    }
  } finally {
    try { await session.close(); } finally {
      app?.close(values.keep);
      const summary = { url, example: resolve(values.example!), pass: results.length === views.length && results.every((r) => r.pass), results };
      await Bun.write(join(OUT, "gates.json"), JSON.stringify(summary, null, 2) + "\n");
      console.log(JSON.stringify(summary));
      if (!summary.pass) process.exitCode = 1;
    }
  }
}

if (import.meta.main) await main();
