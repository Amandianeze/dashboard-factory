import { userInfo } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

// On Linux only the pinned image, which sets this path, has the fonts of the committed baselines:
// anywhere else every screenshot with text fails, whatever the code does. Workers load this file too
// but never see the command line, so the first load leaves the answer in the environment.
if (!process.env.SCREENSHOTS) {
  const compare =
    process.platform !== 'linux' ||
    !!process.env.CI ||
    process.env.PLAYWRIGHT_BROWSERS_PATH === '/ms-playwright' ||
    process.argv.some((a) => a.startsWith('--update-snapshots'));
  process.env.SCREENSHOTS = compare ? 'compare' : 'skip';
  if (!compare)
    console.log('Screenshots are NOT compared here: see the visual-baselines skill for Docker.');
}

// The first screen depends on what a browser does by itself (inline script, history, error events),
// and loading ahead on what it keeps of a download, so those tests also run in the other engines and
// on emulated phones. Everything else: Chromium only.
const EVERY_BROWSER = ['first-paint.spec.ts', 'chart-pictures.spec.ts', 'load-ahead.spec.ts'];

// Optional: point at a preinstalled Chromium (sandboxed CI, offline machines).
const CHROMIUM = process.env.PW_CHROMIUM_PATH
  ? { executablePath: process.env.PW_CHROMIUM_PATH }
  : {};

// Firefox refuses to start as root when $HOME is another user's, as in GitHub's containers.
const FIREFOX =
  process.getuid?.() === 0 ? { env: { ...process.env, HOME: userInfo().homedir } } : {};

export default defineConfig({
  testDir: 'tests/e2e',
  // Every test opens its own page and shares nothing, so tests of one file can run side by side.
  fullyParallel: true,
  // CI has the machine to itself; Playwright's default leaves half the cores idle.
  workers: process.env.CI ? '100%' : undefined,
  // A committed test.only would otherwise pass CI while skipping every other test.
  forbidOnly: !!process.env.CI,
  timeout: 30_000,
  ignoreSnapshots: process.env.SCREENSHOTS === 'skip',
  // Baselines are only compared inside the pinned Playwright container, where rendering is
  // deterministic, so any changed pixel is a real change: a one-letter typo or a slightly different
  // colour used to fit inside the old 0.2% / 1% allowances. threshold is the per-pixel colour
  // tolerance (0–1, YIQ); 0.05 still ignores sub-visible antialiasing jitter.
  expect: { toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.05 } },
  use: { baseURL: 'http://localhost:4173' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // After the spread: the device preset brings its own 1280x720 viewport.
        viewport: { width: 1440, height: 1000 },
        launchOptions: CHROMIUM,
      },
    },
    {
      name: 'firefox',
      testMatch: EVERY_BROWSER,
      use: { ...devices['Desktop Firefox'], launchOptions: FIREFOX },
    },
    { name: 'webkit', testMatch: EVERY_BROWSER, use: devices['Desktop Safari'] },
    { name: 'iphone', testMatch: EVERY_BROWSER, use: devices['iPhone 17'] },
    {
      name: 'pixel',
      testMatch: EVERY_BROWSER,
      use: { ...devices['Pixel 8'], launchOptions: CHROMIUM },
    },
  ],
  webServer: {
    // Not `pnpm run build`: that typechecks first, which `pnpm run verify` already did.
    command: 'pnpm exec vite build && pnpm run preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
