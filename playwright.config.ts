import { defineConfig, devices } from '@playwright/test';
import { UI_EXPECT_TIMEOUT, UI_TEST_TIMEOUT } from './e2e/timeouts';

// Override with E2E_PORT to run two checkouts side by side.
const port = Number(process.env.E2E_PORT ?? 5199);

// PROTOTYPE: the browser tests describe main's continuous beams, so the server they start runs
// with the charged-shot prototype off (see src/sim/chargedShotPrototype.ts).
process.env.VITE_PROTO_CHARGED ??= '0';

export default defineConfig({
  testDir: 'e2e',
  timeout: UI_TEST_TIMEOUT,
  expect: { timeout: UI_EXPECT_TIMEOUT },
  // Bounds the entire browser suite, including the campaign's longer safety limit.
  globalTimeout: 20 * 60_000,
  // Every test opens its own page, so tests in one file can run on different workers.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Stop at the first failure in CI only; local runs report every failure.
  maxFailures: process.env.CI ? 1 : 0,
  retries: 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'firefox-1080p',
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
        launchOptions: {
          // CI runners have no GPU, so Firefox blocklists WebGL there; force its software path.
          firefoxUserPrefs: { 'webgl.force-enabled': true, 'webgl.enable-webgl2': true },
        },
      },
    },
  ],
  webServer: {
    timeout: 120_000,
    command: `npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
  },
});
