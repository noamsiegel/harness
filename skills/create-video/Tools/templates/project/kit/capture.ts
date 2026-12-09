import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, BrowserContext, Locator, Page } from "playwright";

export type CaptureMark = { name: string; t: number; target: { rect: [number, number, number, number]; text: string }; nativeMenu: boolean };
// kit: capture pipeline version; compose refuses other values. Bump with compose.ts CAPTURE_KIT when old clips become wrong.
export type CaptureState = { id: string; clip: string; kit: 4; still: string; duration: number; size: [number, number]; recordedAt: string; marks: CaptureMark[] };
type Crop = { x: number; y: number; width: number; height: number };
declare global {
  interface Window { __captureStart: number; __captureActionTime?: number }
}
type ActionOptions = { mark?: string; says?: string };
export type Helpers = {
  page: Page; move(locator: Locator): Promise<void>;
  click(locator: Locator, options?: ActionOptions): Promise<void>;
  type(locator: Locator, text: string, options?: ActionOptions & { delay?: number }): Promise<void>;
  select(locator: Locator, value: string, options?: ActionOptions): Promise<void>;
  mark(name: string, locator?: Locator): Promise<void>; pause(ms: number): Promise<void>;
};
export type CaptureConfig = {
  origin: string; auth?: { cookie: string; command: string[] };
  writes?: { method: string; path: RegExp }[];
  viewport?: { width: number; height: number }; zoom?: number;
  crop?: { x: number; y: number; width: number; height: number }; blur?: string[];
  states: { id: string; path: string; prepare?: (h: Helpers) => Promise<void>; act: (h: Helpers) => Promise<void> }[];
};
const id = /^[a-z][a-z0-9_-]{0,63}$/;
export function scrubToken(message: string, token: string) {
  return token ? message.replaceAll(token, "[credential removed]") : message;
}
/**
 * Act's first frame on the recording's own clock. The sync marker paints green, then magenta, then clears in the
 * task that starts the mark clock; act begins at the first frame after the first green→magenta handoff.
 * A color alone could come from the page, so only the ordered handoff identifies the marker.
 * creation_time and wall clocks run ~0.15 s ahead of the screencast frames, which put ripples early.
 * Input is ffmpeg `signalstats,metadata=mode=print` output for the marker's corner.
 */
export function syncOffset(stats: string) {
  const frames: { t: number; color: "green" | "magenta" | "other" }[] = [];
  let t = NaN, u = NaN;
  for (const line of stats.split("\n")) {
    const time = /pts_time:(\S+)/.exec(line), value = /^lavfi\.signalstats\.(UAVG|VAVG)=(\S+)/.exec(line);
    if (time) { t = Number(time[1]); u = NaN; }
    else if (value?.[1] === "UAVG") u = Number(value[2]);
    // BT.601 limited range: #0f0 is U≈54, V≈34; #f0f is U≈202, V≈222.
    else if (value?.[1] === "VAVG") { const v = Number(value[2]); frames.push({ t, color: u < 80 && v < 70 ? "green" : u > 180 && v > 190 ? "magenta" : "other" }); }
  }
  const handoff = frames.findIndex((frame, i) => i > 0 && frame.color === "magenta" && frames[i - 1]!.color === "green");
  assert(handoff > 0, "Recording sync marker (green then magenta) never appeared in the raw video");
  const cleared = frames.findIndex((frame, i) => i > handoff && frame.color !== "magenta");
  assert(cleared > 0 && Number.isFinite(frames[cleared]!.t), "Recording sync marker never cleared in the raw video");
  return frames[cleared]!.t;
}
/** The clip's last 0.2 s must show the final still: a repaint or teardown tail would hold on screen through retime. */
export function assertTailMatchesStill(ssimStats: string) {
  const scores = [...ssimStats.matchAll(/All:([\d.]+)/g)].map(match => Number(match[1]));
  assert(scores.length, "Clip tail could not be compared with the final still");
  const worst = Math.min(...scores);
  assert(worst >= 0.95, `Clip tail differs from the final still (SSIM ${worst.toFixed(3)} < 0.95): repaint or teardown frames reached the clip; recapture this state`);
}
/**
 * The frame where an action's ripple first shows in the clip. DOM event times drift up to ~2 frames from the screencast,
 * so action marks are restamped from decoded pixels. Any change is not enough: hover styles and late page updates from
 * the previous action land in the window too (a label darkening 4 frames before the ripple). The kit's ripple is blue
 * (#0071e3), so its onset is the first frame whose mean U−V over the click patch rises 2 above the frame before the
 * window: measured +12.5 over white and +3.5 over a #1358c8 button, while neutral text, hover and caret changes stay
 * within 0.1. Input is ffmpeg `signalstats,metadata=mode=print` output whose first frame is the one just before `from`.
 */
export function rippleOnset(stats: string, from: number) {
  let t = NaN, u = NaN, base: number | undefined;
  for (const line of stats.split("\n")) {
    const time = /pts_time:(\S+)/.exec(line), value = /^lavfi\.signalstats\.(UAVG|VAVG)=(\S+)/.exec(line);
    if (time) { t = Number(time[1]); u = NaN; }
    else if (value?.[1] === "UAVG") u = Number(value[2]);
    else if (value?.[1] === "VAVG") {
      const blue = u - Number(value[2]);
      if (base === undefined) base = blue;
      else if (t >= from - 1e-6 && blue - base >= 2) return t;
    }
  }
  return undefined;
}
/** Compose zooms and outlines a mark's target, so it must be fully visible in the cropped clip; fail at capture, not at compose. */
export function assertInClip(name: string, rect: [number, number, number, number], crop: Crop) {
  const [x, y, w, h] = rect;
  assert(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= crop.width + 1 && y + h <= crop.height + 1, `Mark ${name} target [${rect.map(Math.round).join(",")}] is outside the ${crop.width}x${crop.height} clip; call h.move(locator) to scroll it into view before h.mark, or mark a smaller element`);
}
/** Check the DOM that will be held, not whether its pixels happen to match another loading frame. */
export async function assertCaptureReady(page: Pick<Page, "evaluate">, crop: Crop, context: string) {
  const loading = await page.evaluate((crop: Crop) => {
    const inside = (rect: DOMRect) => rect.width > 0 && rect.height > 0 && rect.left < crop.x + crop.width && rect.right > crop.x && rect.top < crop.y + crop.height && rect.bottom > crop.y;
    const visible = (element: Element) => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
    let text = "", node: Node | null;
    while ((node = walker.nextNode())) {
      if (!node.textContent?.trim() || !node.parentElement || !visible(node.parentElement)) continue;
      range.selectNodeContents(node);
      if (Array.from(range.getClientRects()).some(inside)) text += ` ${node.textContent}`;
    }
    const matched = /\bLoading\b.*?(?:\.{3}|…)/i.exec(text.replace(/\s+/g, " "))?.[0];
    if (matched) return matched;
    for (const element of document.querySelectorAll('[aria-busy="true"], [role="progressbar"]')) {
      if (visible(element) && Array.from(element.getClientRects()).some(inside)) return element.getAttribute("aria-busy") === "true" ? 'aria-busy="true"' : 'role="progressbar"';
    }
    return null;
  }, crop);
  assert(loading === null, `${context}: capture is not ready (${JSON.stringify(loading)}); wait for the ready state in capture.ts before marking/holding`);
}
export function allowedRequest(method: string, requestURL: string, origin: string, writes: CaptureConfig["writes"] = []) {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;
  const url = new URL(requestURL);
  if (url.origin !== new URL(origin).origin) return false;
  return writes.some(rule => {
    rule.path.lastIndex = 0;
    const matches = rule.method === method && rule.path.test(url.pathname);
    rule.path.lastIndex = 0;
    return matches;
  });
}
export function validateCapture(config: CaptureConfig) {
  const origin = new URL(config.origin);
  assert(origin.href === `${origin.origin}/` && !origin.username && !origin.password, "origin must be an exact origin without credentials, path, query or fragment");
  assert(origin.protocol === "https:" || (origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)), "origin requires HTTPS, or HTTP on localhost / 127.0.0.1");
  if (config.auth) {
    assert(origin.protocol === "https:", "auth requires HTTPS for its secure cookie");
    assert(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(config.auth.cookie), "auth.cookie must be a cookie name");
    assert(Array.isArray(config.auth.command) && config.auth.command.length && config.auth.command.every(s => typeof s === "string" && s.length > 0 && !s.includes("\0")), "auth.command must be a nonempty executable argument array");
  }
  const viewport = config.viewport ?? { width: 1920, height: 784 };
  assert([viewport.width, viewport.height].every(n => Number.isInteger(n) && n > 0), "viewport must have positive integer dimensions");
  const zoom = config.zoom ?? 1.25;
  assert(Number.isFinite(zoom) && zoom > 0, "zoom must be positive");
  const crop = config.crop ?? { x: 0, y: 0, ...viewport };
  assert([crop.x, crop.y, crop.width, crop.height].every(Number.isInteger) && crop.x >= 0 && crop.y >= 0 && crop.width > 0 && crop.height > 0 && crop.x + crop.width <= viewport.width && crop.y + crop.height <= viewport.height && crop.width % 2 === 0 && crop.height % 2 === 0, "crop must fit the viewport and have even positive dimensions for H.264");
  assert(config.blur === undefined || (Array.isArray(config.blur) && config.blur.every(s => typeof s === "string" && s.trim())), "blur must contain nonempty CSS selectors");
  assert(config.writes === undefined || (Array.isArray(config.writes) && config.writes.every(rule => /^[A-Z]+$/.test(rule.method) && rule.path instanceof RegExp)), "writes must contain uppercase methods and path regular expressions");
  assert(Array.isArray(config.states) && config.states.length, "states must not be empty");
  const seen = new Set<string>();
  for (const state of config.states) {
    assert(id.test(state.id) && !seen.has(state.id), "states require unique lowercase ids"); seen.add(state.id);
    assert(typeof state.path === "string" && new URL(state.path, origin).origin === origin.origin, `state ${state.id} must stay on origin`);
    assert(typeof state.act === "function" && (state.prepare === undefined || typeof state.prepare === "function"), `state ${state.id} requires act and optional prepare callbacks`);
  }
  return { origin, viewport, crop, zoom };
}
export function privacyGate(manifest: unknown, selectors: string[] = []) {
  if (!manifest || typeof manifest !== "object" || !("privacy" in manifest)) throw new Error('Capture refused: set video.json privacy.mode to "synthetic" for invented data, or "internal-real-data" with the reviewer\'s dated optIn.');
  const privacy = manifest.privacy;
  if (!privacy || typeof privacy !== "object" || !("mode" in privacy) || (privacy.mode !== "synthetic" && privacy.mode !== "internal-real-data")) throw new Error("Capture refused: privacy.mode must be synthetic or internal-real-data");
  if (privacy.mode === "internal-real-data") {
    assert("optIn" in privacy && typeof privacy.optIn === "string" && privacy.optIn.trim(), "internal-real-data requires the reviewer's nonempty dated optIn in video.json");
    const blur = "blur" in privacy ? privacy.blur : undefined;
    assert(blur === undefined || typeof blur === "boolean", "privacy.blur must be boolean");
    assert(blur === false || selectors.length > 0, "Capture refused: supply nonempty blur selectors, or record the reviewer's explicit privacy.blur: false opt-out in video.json");
    return blur !== false;
  }
  return false;
}
function onlyStates(states: CaptureConfig["states"], args: string[]) {
  if (!args.length) return states;
  assert(args.length === 2 && args[0] === "--only" && args[1], "Usage: bun capture.ts [--only id,id]");
  const only = args[1]!.split(",");
  assert(only.every(name => id.test(name) && states.some(state => state.id === name)), "--only must name existing state ids");
  return states.filter(state => only.includes(state.id));
}
async function privateJSON(path: string, value: unknown) {
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await chmod(`${path}.tmp`, 0o600); await rename(`${path}.tmp`, path);
}
async function privateTree(path: string) {
  await chmod(path, 0o700);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    assert(!entry.isSymbolicLink(), "Capture output must not contain symlinks");
    const child = join(path, entry.name);
    if (entry.isDirectory()) await privateTree(child); else await chmod(child, 0o600);
  }
}
async function authenticate(context: BrowserContext, config: CaptureConfig, token: string) {
  if (config.auth) await context.addCookies([{ name: config.auth.cookie, value: token, url: config.origin, secure: true, httpOnly: true, sameSite: "Lax" }]);
}
async function scopeProbe(browser: Browser, config: CaptureConfig, token: string, output: string) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    await authenticate(context, config, token);
    const origin = new URL(config.origin), cookie = (await context.cookies()).find(c => c.name === config.auth!.cookie);
    assert(cookie && cookie.domain === origin.hostname && cookie.path === "/" && cookie.secure && cookie.httpOnly && cookie.sameSite === "Lax", "Credential cookie scope is not exact");
    const probe = origin.hostname === "example.com" ? "https://example.org/credential-isolation-probe" : "https://example.com/credential-isolation-probe";
    let observed = false, isolated = false;
    await context.route("**/*", async route => {
      const headers = await route.request().allHeaders();
      observed = true;
      isolated = !Object.values(headers).some(value => value.includes(token)) && !headers["cf-access-token"] && !(headers.cookie || "").split(/;\s*/).some(pair => pair.startsWith(`${config.auth!.cookie}=`));
      await route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Local isolation probe</title>" });
    });
    await (await context.newPage()).goto(probe);
    assert(observed && isolated, "Credential escaped the exact host in cross-origin probe");
    await privateJSON(join(output, "auth-scope-check.json"), { passed: true, exactHost: true, secure: true, httpOnly: true, sameSiteLax: true, credentialHeaderAbsent: true, credentialCookieAbsent: true, tokenPrinted: false, tokenStored: false });
  } finally { await context.close(); }
}
async function installOverlay(context: BrowserContext, zoom: number, selectors: string[]) {
  await context.addInitScript(({ zoom, selectors }) => {
    // Redaction starts before the parser creates any element, so the first painted frame is already blurred.
    // DOMContentLoaded waits for deferred scripts while sensitive HTML can already render, so it is too late here.
    if (selectors.length) {
      const sheet = new CSSStyleSheet();
      for (const selector of selectors) sheet.insertRule(`${selector} { filter: blur(12px) !important; }`);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      // Inline !important survives page styles and a page replacing adoptedStyleSheets.
      const blur = () => {
        for (const selector of selectors) for (const node of document.querySelectorAll<HTMLElement>(selector)) {
          if (node.style.getPropertyValue("filter") !== "blur(12px)" || node.style.getPropertyPriority("filter") !== "important") node.style.setProperty("filter", "blur(12px)", "important");
        }
      };
      new MutationObserver(blur).observe(document, { childList: true, subtree: true, attributes: true });
      Reflect.set(window, "__videoCaptureRedacted", true);
    }
    addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.zoom = String(zoom);
      const style = document.createElement("style");
      style.textContent = "* { cursor: none !important; }";
      document.head.append(style);
      const pointer = document.createElement("div");
      pointer.id = "video-capture-pointer";
      pointer.style.cssText = `position:fixed;left:0;top:0;width:30px;height:38px;zoom:${1 / zoom};z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 2px #0008)`;
      pointer.innerHTML = '<svg width="30" height="38" viewBox="0 0 30 38"><path d="M3 2 L3 30 L10 23 L16 36 L22 33 L16 21 L27 21 Z" fill="white" stroke="#111" stroke-width="2"/></svg>';
      document.body.append(pointer);
      addEventListener("mousemove", event => { pointer.style.left = `${event.clientX}px`; pointer.style.top = `${event.clientY}px`; }, true);
      addEventListener("pointerdown", event => {
        const ripple = document.createElement("div");
        ripple.style.cssText = `position:fixed;left:${event.clientX - 22}px;top:${event.clientY - 22}px;width:44px;height:44px;box-sizing:border-box;zoom:${1 / zoom};border:4px solid #0071e3;border-radius:50%;background:#0071e322;z-index:2147483646;pointer-events:none`;
        document.body.append(ripple);
        ripple.animate([{ opacity: 1, transform: "scale(.65)" }, { opacity: 0, transform: "scale(1.6)" }], { duration: 650 }).finished.then(() => ripple.remove());
      }, true);
    });
  }, { zoom, selectors });
}
function helpers(page: Page, crop: Crop, marks: CaptureMark[], regions: Map<string, [number, number, number, number]>, ready: (position: string) => Promise<void>) {
  let recording = false;
  async function move(locator: Locator) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox(); assert(box, "The target has no visible geometry");
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y, { steps: 18 }); await page.waitForTimeout(250);
    const pointer = await page.locator("#video-capture-pointer").boundingBox();
    assert(pointer && Math.abs(pointer.x - x) < 3 && Math.abs(pointer.y - y) < 3, "Recording pointer is misaligned with the actual control");
    assert(x >= crop.x && y >= crop.y && x < crop.x + crop.width && y < crop.y + crop.height, "Action target center is outside the capture crop");
    return { x, y };
  }
  async function target(locator: Locator, says?: string) {
    const box = await locator.boundingBox(); assert(box, "The target has no visible geometry");
    const text = await locator.evaluate(element => {
      const refs = element.getAttribute("aria-labelledby")?.split(/\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ");
      const labels = "labels" in element ? Array.from((element as HTMLInputElement).labels || []).map(label => label.textContent || "").join(" ") : "";
      return (refs || element.getAttribute("aria-label") || labels || (element as HTMLElement).innerText || element.getAttribute("alt") || element.getAttribute("title") || element.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
    });
    if (says !== undefined) assert(says.trim() && text.toLocaleLowerCase().includes(says.toLocaleLowerCase()), `Spoken label ${JSON.stringify(says)} does not match DOM target ${JSON.stringify(text)}`);
    return { rect: [box.x - crop.x, box.y - crop.y, box.width, box.height] as [number, number, number, number], text };
  }
  async function stamp(name: string, captured: CaptureMark["target"], nativeMenu: boolean, event?: string) {
    assert(recording, "Marks may only be recorded during act");
    assert(id.test(name) && !marks.some(mark => mark.name === name), "Marks require unique lowercase names");
    if (!event) await ready(`mark ${name}`);
    const t = await page.evaluate(event => {
      const time = event ? window.__captureActionTime : performance.now();
      if (time === undefined || !Number.isFinite(time)) throw new Error("Action event was not observed");
      return (time - window.__captureStart) / 1000;
    }, event);
    if (captured) assertInClip(name, captured.rect, crop);
    marks.push({ name, t, target: captured, nativeMenu });
  }
  // Every action starts as a person's would: a click at the control's center. Its ripple is the kit's own visible
  // evidence of the action, so marks restamp on it; a typed glyph or a short select value can be too small to measure.
  async function action(locator: Locator, options: ActionOptions, nativeMenu: boolean, then: () => Promise<unknown>) {
    const point = await move(locator), captured = await target(locator, options.says);
    await locator.evaluate(element => {
      window.__captureActionTime = undefined;
      element.addEventListener("pointerdown", () => { window.__captureActionTime = performance.now(); }, { once: true, capture: true });
    });
    if (recording) await ready(options.mark ? `mark ${options.mark}` : "action");
    await page.mouse.down(); await page.mouse.up();
    await then();
    if (options.mark) {
      await stamp(options.mark, captured, nativeMenu, "pointerdown");
      const left = Math.max(0, Math.round(point.x - crop.x - 24)), top = Math.max(0, Math.round(point.y - crop.y - 24));
      regions.set(options.mark, [left, top, Math.min(crop.width, left + 48) - left, Math.min(crop.height, top + 48) - top]);
    }
    await page.waitForTimeout(450);
  }
  const h: Helpers = {
    page, move: async locator => { await move(locator); },
    click: (locator, options = {}) => action(locator, options, false, async () => {}),
    type: async (locator, text, options = {}) => {
      assert(text.length > 0, "type requires nonempty text");
      assert(options.delay === undefined || (Number.isFinite(options.delay) && options.delay >= 0), "type delay must be nonnegative");
      await action(locator, options, false, async () => {
        // The click placed the caret where it landed; typing appends, as before.
        await locator.evaluate(element => { try { const field = element as HTMLInputElement; field.setSelectionRange(field.value.length, field.value.length); } catch { /* no text selection on this control */ } });
        await locator.pressSequentially(text, { delay: options.delay ?? 65 });
      });
    },
    select: (locator, value, options = {}) => action(locator, options, true, async () => { assert(await locator.evaluate(el => el.tagName === "SELECT"), "select requires a genuine select element"); assert((await locator.selectOption(value)).length, "select value was not applied"); }),
    // A bare timing mark names the whole visible clip, never the full (possibly scrolled) body.
    mark: async (name, locator) => { const targetLocator = locator ?? page.locator("body"), captured = await target(targetLocator); await stamp(name, locator ? captured : { ...captured, rect: [0, 0, crop.width, crop.height] }, await targetLocator.evaluate(el => el.tagName === "SELECT")); },
    pause: ms => { assert(Number.isFinite(ms) && ms >= 0, "pause requires nonnegative milliseconds"); return page.waitForTimeout(ms); },
  };
  return { h, start: async () => {
    // A fixed corner marker under kit control: green, then magenta, removed in the same task that starts the clock.
    await page.evaluate(() => {
      const sync = document.createElement("div");
      sync.id = "video-capture-sync";
      sync.style.cssText = `position:fixed;left:0;top:0;width:24px;height:24px;zoom:${1 / (Number(document.documentElement.style.zoom) || 1)};background:#0f0;z-index:2147483647;pointer-events:none`;
      document.documentElement.append(sync);
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => { document.getElementById("video-capture-sync")!.style.background = "#f0f"; });
    await page.waitForTimeout(200);
    await ready("shot start");
    await page.evaluate(() => { document.getElementById("video-capture-sync")!.remove(); window.__captureStart = performance.now(); });
    recording = true;
  } };
}
async function navigate(page: Page, url: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try { await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 }); return; }
    catch (error) {
      if (attempt === 4) throw error;
      await page.waitForTimeout(250 * 2 ** attempt);
    }
  }
}
/** Run from a trusted project-root capture.ts. No credentials are written to disk. */
export async function capture(config: CaptureConfig) {
  let token = "", browser: Browser | undefined;
  const root = process.cwd(), output = join(root, "capture");
  const previousMask = process.umask(0o077);
  try {
    const { origin, viewport, crop, zoom } = validateCapture(config);
    const project = JSON.parse(await readFile(join(root, "video.json"), "utf8"));
    const blur = privacyGate(project, config.blur);
    const states = onlyStates(config.states, process.argv.slice(2));
    await mkdir(output, { recursive: true, mode: 0o700 }); await privateTree(output);
    for (const dir of ["raw", "clips", "stills"]) await mkdir(join(output, dir), { recursive: true, mode: 0o700 });
    if (config.auth) {
      try { token = execFileSync(config.auth.command[0]!, config.auth.command.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 }).trim(); }
      catch { throw new Error("Access token unavailable; authenticate with the configured access app before capture."); }
      assert(token && !/[\s;\x00-\x1f\x7f]/.test(token), "auth.command did not return a valid cookie token");
    }
    // Pure-parts tests run outside generated projects, where Playwright is intentionally not installed.
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    if (config.auth) await scopeProbe(browser, config, token, output);
    // Redaction must be proven before any real page loads: an invalid selector would otherwise leave the raw
    // recording and any failure still unblurred. A blank, unrecorded page parses every selector first.
    if (blur) {
      const probe = await browser.newPage();
      try { for (const selector of config.blur!) await probe.evaluate((s: string) => document.querySelectorAll(s), selector).catch(() => { throw new Error(`Capture refused: invalid blur selector ${JSON.stringify(selector)}`); }); }
      finally { await probe.close(); }
    }
    let manifest: { version: 1; states: CaptureState[] } = { version: 1, states: [] };
    try { manifest = JSON.parse(await readFile(join(output, "manifest.json"), "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    assert(manifest.version === 1 && Array.isArray(manifest.states), "Existing capture/manifest.json is invalid");
    for (const state of states) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: "block", recordVideo: { dir: join(output, "raw"), size: viewport } });
      let guardFailure = false, closed = false, phase = "setup", page: Page | undefined;
      try {
        await authenticate(context, config, token);
        await context.route("**/*", async route => {
          const request = route.request();
          if (!allowedRequest(request.method(), request.url(), origin.origin, config.writes)) { guardFailure = true; await route.abort(); }
          else await route.continue();
        });
        await installOverlay(context, zoom, blur ? config.blur! : []);
        page = await context.newPage();
        phase = "navigate"; await navigate(page, new URL(state.path, origin).href);
        const shots = (project.beats ?? []).flatMap((beat: { id: string; shots?: { layout: string; clip?: string }[] }) => (beat.shots ?? []).flatMap((shot, i) => shot.layout === "screen" && shot.clip === state.id ? [`beats.${beat.id}.shots[${i}]`] : []));
        const ready = (position: string) => assertCaptureReady(page!, crop, `capture ${state.id}, ${shots.join(", ") || "unreferenced screen shot"}, ${position}`);
        const marks: CaptureMark[] = [], regions = new Map<string, [number, number, number, number]>(), { h, start } = helpers(page, crop, marks, regions, ready);
        // Prepare runs once: its writes must never be replayed by navigation retries.
        phase = "prepare"; await state.prepare?.(h);
        // Invalid selectors throw in-page too; do not let an init-script exception silently skip redaction.
        if (blur) await page.evaluate((selectors: string[]) => { for (const selector of selectors) document.querySelectorAll(selector); }, config.blur!);
        assert(!guardFailure, "Refused a write outside configured writes during prepare");
        // Retime holds the clip's first frame until the first cue, so act must start from a settled page:
        // fonts loaded and every finite animation or transition finished. The separate readiness gate checks loading indicators.
        phase = "settle"; await page.waitForFunction(() => document.fonts.status === "loaded"
          && document.getAnimations().every(a => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity), undefined, { timeout: 10_000, polling: "raf" });
        await start(); const startTime = performance.now();
        phase = "act"; await state.act(h); await h.pause(900);
        // The clip ends here, before the still and teardown, so neither can paint into it.
        const elapsed = (performance.now() - startTime) / 1000;
        phase = "finish";
        assert(!guardFailure, "Refused a write outside configured writes during act");
        const clip = `capture/clips/${state.id}.mp4`, still = `capture/stills/${state.id}.png`;
        // Write beside the accepted files and rename only after the tail gate, so a failed recapture never replaces them.
        const pendingClip = join(output, "clips", `${state.id}.pending.mp4`), pendingStill = join(output, "stills", `${state.id}.pending.png`);
        await ready("shot end / final still");
        await page.screenshot({ path: pendingStill, clip: crop });
        const video = page.video(); assert(video, "Recording did not start");
        await context.close(); closed = true;
        assert(!guardFailure, "Refused a write outside configured writes during state");
        const raw = await video.path();
        const stats = execFileSync("ffmpeg", ["-v", "error", "-i", raw, "-vf", "crop=12:12:4:4,signalstats,metadata=mode=print:file=-", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
        // Duration and creation_time are not the frame clock; the marker frame is.
        const offset = syncOffset(stats);
        execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", offset.toFixed(6), "-i", raw, "-t", elapsed.toFixed(6), "-vf", `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`, "-an", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-r", "30", pendingClip], { stdio: ["ignore", "pipe", "pipe"] });
        assertTailMatchesStill(execFileSync("ffmpeg", ["-v", "error", "-sseof", "-0.2", "-i", pendingClip, "-loop", "1", "-i", pendingStill, "-lavfi", "[0:v]format=yuv420p[a];[1:v]format=yuv420p[b];[a][b]ssim=stats_file=-:shortest=1", "-f", "null", "-"], { encoding: "utf8" }));
        // Restamp every action mark on the frame where it first shows, so retime lands the pixels, not the DOM event, on the cue.
        // The window starts after the pointer has settled (move waits 250 ms) and before the next action (450 ms later).
        for (const mark of marks) {
          const region = regions.get(mark.name);
          if (!region) continue;
          const from = Math.max(1 / 30, mark.t - 0.12), [x, y, w, hgt] = region;
          const stats = execFileSync("ffmpeg", ["-v", "error", "-i", pendingClip, "-vf", `trim=start=${(from - 1 / 30).toFixed(6)}:end=${(mark.t + 0.3).toFixed(6)},crop=${w}:${hgt}:${x}:${y},signalstats,metadata=mode=print:file=-`, "-f", "null", "-"], { encoding: "utf8" });
          const shown = rippleOnset(stats, from);
          if (shown === undefined) throw new Error(`Mark ${mark.name}: the click ripple did not show at its target within 0.12 s before to 0.3 s after the action; check that the target is visible and not itself #0071e3 blue`);
          mark.t = shown;
        }
        // Validate the pending clip fully before touching the accepted files; the manifest is written right after the swap.
        const duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", pendingClip], { encoding: "utf8" }).trim());
        assert(duration > 0 && marks.every(mark => mark.t >= 0 && mark.t < duration), "Recorded marks fall outside the trimmed clip");
        const recorded: CaptureState = { id: state.id, clip, kit: 4, still, duration, size: [crop.width, crop.height], recordedAt: new Date().toISOString(), marks };
        manifest.states = manifest.states.filter(entry => entry.id !== state.id); manifest.states.push(recorded);
        await rename(pendingClip, join(root, clip)); await rename(pendingStill, join(root, still));
        await privateTree(output); await privateJSON(join(output, "manifest.json"), manifest);
        console.log(`${state.id}: recorded ${duration.toFixed(3)}s, ${marks.length} marks`);
      } catch (error) {
        // Name the failing state and keep what the page showed; the context closes in finally.
        const still = `capture/failures/${state.id}.png`;
        // With blur required, a still is saved only when this document proves redaction is installed (an error page may not run init scripts).
        const redacted = !blur || (page && !closed ? await page.evaluate(() => Reflect.get(window, "__videoCaptureRedacted") === true).catch(() => false) : false);
        const saved = page && !closed && redacted ? await mkdir(join(output, "failures"), { recursive: true, mode: 0o700 }).then(() => page!.screenshot({ path: join(root, still) })).then(() => true, () => false) : false;
        // Playwright messages continue with a multi-line call log, so the still goes before the message.
        throw new Error(`${state.id} ${phase}${saved ? ` (failure still ${still})` : ""}: ${error instanceof Error ? error.message : String(error)}`);
      } finally { if (!closed) await context.close(); }
    }
  } catch (error) {
    throw new Error(scrubToken(error instanceof Error ? error.message : String(error), token));
  } finally {
    try {
      await browser?.close().catch((error: unknown) => { throw new Error(scrubToken(error instanceof Error ? error.message : String(error), token)); });
    } finally { process.umask(previousMask); }
  }
}
