import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Fake data only. Never point this baseline workflow at a private --example.
// the owner approved headless_test_only on 2026-11-25: local fake baselines and
// their mutations only, fresh contexts, no profile/cookies/extensions/private data.
// From app/:
//   bunx playwright test --config scripts/playwright.config.ts
// Missing approved images deliberately FAIL and never create reference images.
// Generate review candidates, not approvals:
//   ARTIFACTS_BASELINE_REVIEW=pending bunx playwright test --config scripts/playwright.config.ts screenshots.pw.ts
// Show all four scripts/baselines/pending/*.png images to the owner. Only after his
// explicit approval, promote those exact reviewed images, then run the ordinary
// comparison command again:
//   mkdir -p scripts/baselines/approved
//   cp scripts/baselines/pending/*.png scripts/baselines/approved/
// Commit approved images deliberately. Never use --update-snapshots to approve.
const review = process.env.ARTIFACTS_BASELINE_REVIEW;
if (review !== undefined && review !== "pending") throw new Error("ARTIFACTS_BASELINE_REVIEW must be pending or unset");
if (process.argv.some((argument) => argument === "-u" || argument.startsWith("--update-snapshots"))) {
  throw new Error("Use ARTIFACTS_BASELINE_REVIEW=pending to generate review candidates; reference updates require human approval");
}
const pending = review === "pending";

export default defineConfig({
  testDir: import.meta.dirname,
  // Not .test.ts/.spec.ts: the Tools/ Bun tests must not collect Playwright tests.
  testMatch: "*.pw.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: "list",
  outputDir: join(tmpdir(), "artifacts-playwright-results"),
  snapshotPathTemplate: join(import.meta.dirname, "baselines", pending ? "pending" : "approved", "{arg}{ext}"),
  updateSnapshots: pending ? "all" : "none",
  expect: {
    toHaveScreenshot: { animations: "disabled", caret: "hide", maxDiffPixels: 0 },
  },
  use: {
    browserName: "chromium",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    trace: "retain-on-failure",
  },
});
