import { test, expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { measureLayout, prepareShotPage, startShotsServer } from './shots.ts';

// Existing pending baselines cover adjudication, and decision-list.pw.ts covers
// interaction/reflow. This adds the approved cross-surface light/dark appearance
// contract and six review candidates, using only real local fabricated bundles.
const output = process.env.ARTIFACTS_DEFAULT_THEME_OUT ?? '/tmp/artifacts-default-theme';

function measureDefaultTheme() {
  const root = getComputedStyle(document.documentElement);
  const value = (key: string) => root.getPropertyValue(`--${key}`).trim();
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const drawing = canvas.getContext('2d', { willReadFrequently: true })!;
  function luminance(color: string) {
    drawing.clearRect(0, 0, 1, 1); drawing.fillStyle = color; drawing.fillRect(0, 0, 1, 1);
    return Array.from(drawing.getImageData(0, 0, 1, 1).data).slice(0, 3).reduce((sum, byte, index) => {
      const channel = byte / 255;
      return sum + (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index];
    }, 0);
  }
  function ratio(a: string, b: string) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
  function painted(element: Element | null): string {
    while (element) {
      const color = getComputedStyle(element).backgroundColor;
      if (color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color;
      element = element.parentElement;
    }
    throw new Error('No painted canvas');
  }
  const backgrounds = ['background', 'card', 'muted', 'accent'].map(value);
  const body = Math.min(...backgrounds.map(bg => ratio(value('foreground'), bg)), ratio(value('sidebar-foreground'), value('sidebar')));
  const muted = Math.min(...backgrounds.map(bg => ratio(value('muted-foreground'), bg)));
  const ring = Math.min(...backgrounds.map(bg => ratio(value('ring'), bg)));
  const cards = Array.from(document.querySelectorAll('[data-slot="card"]')).map(element => {
    const bounds = element.getBoundingClientRect();
    return { tag: element.tagName, background: painted(element), surround: painted(element.parentElement),
      localBackground: getComputedStyle(element).getPropertyValue('--background').trim(),
      width: bounds.width, height: bounds.height };
  });
  const sidebar = document.querySelector('aside[aria-label="Review queue"]');
  const selected = sidebar?.querySelector('[data-sidebar="menu-button"][data-active="true"]');
  return {
    ratios: { body, muted, primary: ratio(value('primary'), value('primary-foreground')), ring },
    canvas: painted(document.body), card: value('card'), cards,
    font: getComputedStyle(document.body).fontFamily,
    tabular: Array.from(document.querySelectorAll('.tabular-nums')).every(element => getComputedStyle(element).fontVariantNumeric.includes('tabular-nums')),
    sidebarSelection: selected ? ratio(painted(selected), painted(sidebar!)) : null,
  };
}

for (const theme of ['light', 'dark'] as const) {
  test(`default theme ${theme}: real adjudication, document and decision list`, async ({ browser }) => {
    test.setTimeout(120_000);
    await mkdir(output, { recursive: true });
    const app = await startShotsServer();
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: theme });
    try {
      const page = await context.newPage();
      await prepareShotPage(page, { ...app, theme, width: 1920, height: 1080, zoom: 1, seen: true, cite: true });
      await expect(page.getByText("Quoted passage highlighted.", { exact: true })).toBeVisible();
      await page.addScriptTag({ path: resolve(import.meta.dirname, '../node_modules/axe-core/axe.min.js') });
      const capture = async (surface: 'adjudication' | 'document' | 'decision-list') => {
        const frame = surface === 'adjudication' ? page.mainFrame() : page.frames().find(frame => frame.url().includes('/files/index.html'))!;
        await frame.evaluate(async () => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          await document.fonts.ready;
          await Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity).map(animation => animation.finished.catch(() => undefined)));
        });
        const appearance = await frame.evaluate(measureDefaultTheme);
        const report = await frame.evaluate(measureLayout, surface === 'adjudication' ? 'review' : 'document-page');
        const name = `${surface}-${theme}-1920`;
        await page.screenshot({ path: join(output, `${name}.png`), animations: 'disabled', caret: 'hide' });
        await writeFile(join(output, `${name}.json`), JSON.stringify({ appearance, report }, null, 2));
        expect.soft(report.issues, name).toEqual([]);
        expect.soft(appearance.font, name).toContain('system-ui');
        expect.soft(appearance.tabular, `${name} existing tabular numerals`).toBe(true);
        expect.soft(appearance.cards.length, `${name} content card exists`).toBeGreaterThan(0);
        for (const card of appearance.cards) {
          expect.soft(card.background, `${name} card differs from canvas`).not.toBe(appearance.canvas);
          expect.soft(card.surround, `${name} canvas surrounds the work card`).toBe(appearance.canvas);
          expect.soft(card.localBackground, `${name} opaque child surfaces stay on card`).toBe(appearance.card);
        }
        for (const [key, minimum] of Object.entries({ body: 7, muted: 4.5, primary: 4.5, ring: 3 })) {
          expect.soft(appearance.ratios[key as keyof typeof appearance.ratios], `${name} ${key} contrast`).toBeGreaterThanOrEqual(minimum);
        }
        if (surface !== 'document') {
          expect(appearance.sidebarSelection, `${name} current item is visibly distinct from the navigation surface`).toBeGreaterThan(1.05);
          const selected = frame.locator('aside[aria-label="Review queue"] [data-sidebar="menu-button"][data-active="true"]');
          await selected.evaluate(element => { (element as HTMLElement).style.backgroundColor = 'var(--sidebar)'; });
          expect((await frame.evaluate(measureDefaultTheme)).sidebarSelection, `${name} invisible-selection mutation fails the gate`).toBeLessThanOrEqual(1.05);
          await selected.evaluate(element => { (element as HTMLElement).style.removeProperty('background-color'); });
        }
      };
      await capture('adjudication');
      // Mutations prove each contrast role rejects a consumer-visible low-contrast
      // palette, not merely that the selected token strings were echoed correctly.
      for (const [token, background, role, minimum] of [
        ['foreground', 'background', 'body', 7], ['muted-foreground', 'background', 'muted', 4.5],
        ['primary-foreground', 'primary', 'primary', 4.5], ['ring', 'background', 'ring', 3],
      ] as const) {
        await page.evaluate(({ token, background }) => document.documentElement.style.setProperty(`--${token}`, `var(--${background})`), { token, background });
        expect((await page.evaluate(measureDefaultTheme)).ratios[role], `${role} mutation fails the gate`).toBeLessThan(minimum);
        await page.evaluate(token => document.documentElement.style.removeProperty(`--${token}`), token);
      }
      const documentApp = await startShotsServer(resolve(import.meta.dirname, '../../document-starter/bundle'));
      await page.goto(`${documentApp.url}?theme=${theme}`);
      const surface = page.frameLocator('iframe[title]');
      await surface.getByRole('heading', { name: "What's broken today" }).waitFor();
      const documentFrame = page.frames().find(frame => frame.url().includes('/files/index.html'))!;
      await documentFrame.evaluate(await readFile(resolve(import.meta.dirname, '../node_modules/axe-core/axe.min.js'), 'utf8'));
      await capture('document');
      await surface.getByRole('button', { name: 'Decision list demo', exact: true }).click();
      await surface.getByRole('navigation', { name: 'Decision items' }).getByRole('button', { name: /Should we replace the damaged hose/ }).click();
      await surface.getByRole('button', { name: 'No', exact: true }).click();
      await surface.getByLabel('Why no?', { exact: true }).selectOption('Repair instead');
      await surface.getByLabel('Comment (optional)').fill('Check the repair kit before replacing the hose. Fabricated example.');
      await surface.getByRole('button', { name: 'No', exact: true }).hover();
      await capture('decision-list');
    } finally {
      await context.close();
      app.close();
    }
  });
}
