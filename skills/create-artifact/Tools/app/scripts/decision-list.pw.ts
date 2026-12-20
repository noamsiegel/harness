import { test, expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { decisionChecks } from '../../document-starter/scripts/decision-check.ts';
import { measureLayout, startShotsServer, type ShotsServer } from './shots.ts';

// Fabricated local bundle only. Every matrix cell owns a fresh browser context.
let app: ShotsServer;
const output = process.env.ARTIFACTS_SHOTS ?? '/tmp/artifacts-decision-list-shots';
test.beforeAll(async () => { app = await startShotsServer(resolve(import.meta.dirname, '../../document-starter/bundle')); await mkdir(output, { recursive: true }); });
test.afterAll(async () => {
  app?.close();
  const reports = [];
  for (const width of [1280, 1920, 2560]) for (const zoom of [100, 150]) for (const body of ['options', 'binary', 'confirm', 'field', 'readback']) {
    try { reports.push(JSON.parse(await readFile(join(output, `${body}-${width}-${zoom}.json`), 'utf8'))); } catch { /* A failed test may not have reached its captures. */ }
  }
  await writeFile(join(output, 'gates.json'), JSON.stringify({ pass: reports.length === 30 && reports.every(value => !value.report.issues.length && !value.hostReport?.issues.length && value.rowAlignment?.length > 0 && value.rowAlignment.every((row: { spread: number }) => row.spread <= 1)), reports }, null, 2));
});
for (const width of [1280, 1920, 2560]) for (const zoom of [1, 1.5]) {
  test(`decision list ${width} at ${zoom * 100}%`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(app.url);
    const surface = page.frameLocator('iframe[title]');
    await surface.getByRole('button', { name: 'Decision list demo', exact: true }).waitFor();
    const frame = page.frames().find(frame => frame.url().includes('/files/'))!;
    const axe = await readFile(resolve(import.meta.dirname, '../node_modules/axe-core/axe.min.js'), 'utf8');
    await frame.evaluate(axe);
    await page.evaluate(axe);
    const encoded = await decisionChecks(page, true, output, measureLayout, [[width, width === 1280 ? 800 : width === 1920 ? 1080 : 1440, zoom]]);
    const reports = JSON.parse(Buffer.from(encoded.slice('DECISION_GATES:'.length), 'base64').toString('utf8')) as { name: string; report: { issues: unknown[] }; hostReport: { issues: unknown[] } | null }[];
    for (const report of reports) {
      await writeFile(join(output, `${report.name}.json`), JSON.stringify(report, null, 2));
      expect(report.report.issues, report.name).toEqual([]);
      expect(report.hostReport?.issues, `${report.name} host`).toEqual([]);
    }
    expect(reports).toHaveLength(5);
    await page.reload();
    await surface.getByRole('button', { name: 'Decision list demo', exact: true }).click();
    await expect(surface.locator('article').getByText('Decided: By bed', { exact: true })).toBeVisible();
    await expect(surface.locator('article').getByLabel('Comment (optional)')).toHaveValue('Synthetic recorded note');
    await expect(surface.locator('article').getByText(/Unsaved change/)).toHaveCount(0);
  });
}
