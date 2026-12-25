/// <reference types="vitest/config" />
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));

const unitTests = 'tests/unit/**/*.test.ts';
/** Only there to stop a hang: at the default 5 s, tests that compile every dashboard failed on a busy laptop. */
const unitTimeout = 20_000;
/** A module mock only reaches modules no earlier file has loaded, so these files need a fresh worker. */
const mockedTests = globSync(unitTests, { cwd: root }).filter((file) =>
  readFileSync(join(root, file), 'utf8').includes('vi.mock('),
);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Pre-bundle the lazily imported chart engines so Vite doesn't re-optimise (and reload) in the
  // middle of a Storybook or browser test run when a story first imports one.
  optimizeDeps: {
    include: [
      'vega-embed',
      'vega-lite',
      'flint-chart',
      'flint-chart/validate',
      'plotly.js-basic-dist-min',
      '@base-ui/react/button',
      '@base-ui/react/input',
      '@base-ui/react/tooltip',
      'lucide-react',
      'class-variance-authority',
      'clsx',
      'tailwind-merge',
      'd3',
      'zod',
    ],
  },
  build: {
    // Plotly is lazy-loaded into its own chunk; warn if the main bundle grows past budget.
    chunkSizeWarningLimit: 1500,
  },
  test: {
    projects: [
      {
        extends: true,
        // Files share a worker, so Vega, Zod and TypeScript load once per worker, not once per file.
        test: {
          name: 'unit',
          include: [unitTests],
          exclude: mockedTests,
          environment: 'node',
          testTimeout: unitTimeout,
          isolate: false,
        },
      },
      {
        extends: true,
        test: {
          name: 'unit-mocked',
          include: mockedTests,
          environment: 'node',
          testTimeout: unitTimeout,
        },
      },
      {
        // Every story is a test: it must render, pass its play function and pass axe (a11y).
        extends: true,
        plugins: [storybookTest({ configDir: join(root, '.storybook') })],
        test: {
          name: 'storybook',
          // Reuse one page per worker: a fresh page per story file cost more CPU than the tests did.
          // Storybook unmounts each story, and no story leaves state behind for the next.
          isolate: false,
          // Each worker is a Chromium page of several hundred MB; a third saves no time on 4 cores.
          maxWorkers: 2,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
