/// <reference types="vitest/config" />
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { randomUUID } from 'node:crypto';
import { globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, defineConfig, type InlineConfig, type Plugin, type Rolldown } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));

const unitTests = 'tests/unit/**/*.test.ts';
/** Only there to stop a hang: at the default 5 s, tests that compile every dashboard failed on a busy laptop. */
const unitTimeout = 20_000;
/** A module mock only reaches modules no earlier file has loaded, so these files need a fresh worker. */
const mockedTests = globSync(unitTests, { cwd: root }).filter((file) =>
  readFileSync(join(root, file), 'utf8').includes('vi.mock('),
);

/**
 * Run a module of the app here, in Node: bundle it with Vite, then import the bundle. `files` are the
 * sources in it. An import at the top of this file would run it too, but then every edit to it
 * restarts the dev server. The bundle goes under node_modules so that it finds the packages it uses.
 */
async function loadModule<T>(file: string, config: InlineConfig = {}) {
  const { output } = (await build({
    root,
    configFile: false,
    logLevel: 'warn',
    ...config,
    build: { ssr: file, write: false, rolldownOptions: { output: { codeSplitting: false } } },
  })) as Rolldown.RolldownOutput;
  const dir = join(root, 'node_modules/.cache/vite-config');
  const bundle = join(dir, `${randomUUID()}.mjs`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(bundle, output[0].code);
  try {
    return { module: (await import(pathToFileURL(bundle).href)) as T, files: output[0].moduleIds };
  } finally {
    rmSync(bundle);
  }
}

/**
 * A dashboard spec imports as its finished ValidationResult, so the browser needs no YAML parser and
 * no Zod. An invalid spec is not a build error: the index page lists its messages. The sources of
 * the validator are watched, so an edit to the schema updates the open page.
 */
function dashboardSpecs(): Plugin {
  const load = () => loadModule<typeof import('./src/spec/validate')>('src/spec/validate.ts');
  let validator: ReturnType<typeof load> | undefined;
  return {
    name: 'dashboard-specs',
    watchChange() {
      validator = undefined;
    },
    transform: {
      filter: { id: /\.dashboard\.yaml$/ },
      async handler(text) {
        const { module, files } = await (validator ??= load());
        for (const file of files) this.addWatchFile(file);
        const json = JSON.stringify(module.parseDashboardYaml(text));
        return { code: `export default JSON.parse(${JSON.stringify(json)});`, map: null };
      },
    },
  };
}

export default defineConfig({
  plugins: [dashboardSpecs(), react(), tailwindcss()],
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
