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
import { measureLayout } from "../sdk/layout-measure";
export { measureLayout } from "../sdk/layout-measure";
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
let starterBuilt = false;
export async function startShotsServer(example = FAKE_EXAMPLE): Promise<ShotsServer> {
  if (resolve(example).endsWith("/examples/document")) run(["bun", "../examples/document/build.ts"]);
  if (resolve(example) === resolve(APP, "../document-starter/bundle") && !starterBuilt) {
    run(["bun", "run", "build"], resolve(APP, "../document-starter"));
    starterBuilt = true;
  }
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
