/// <reference types="vitest/config" />
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, defineConfig, runnerImport, type Plugin, type Rolldown } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));

const unitTests = 'tests/unit/**/*.test.ts';
/** Only there to stop a hang: at the default 5 s, tests that compile every dashboard failed on a busy laptop. */
const unitTimeout = 20_000;
/** A module mock only reaches modules no earlier file has loaded, so these files need a fresh worker. */
const mockedTests = globSync(unitTests, { cwd: root }).filter((file) =>
  readFileSync(join(root, file), 'utf8').includes('vi.mock('),
);

/**
 * A dashboard spec imports as its finished ValidationResult, so the browser needs no YAML parser and
 * no Zod. An invalid spec is not a build error: the index page lists its messages. The validator is
 * loaded here, not imported above, so an edit to it updates the open page without a restart.
 */
function dashboardSpecs(): Plugin {
  const path = join(root, 'src/spec/validate.ts');
  const load = () => runnerImport<typeof import('./src/spec/validate')>(path);
  let validator: ReturnType<typeof load> | undefined;
  return {
    name: 'dashboard-specs',
    watchChange() {
      validator = undefined;
    },
    transform: {
      filter: { id: /\.dashboard\.yaml$/ },
      async handler(text) {
        const { module, dependencies } = await (validator ??= load());
        for (const file of [path, ...dependencies]) this.addWatchFile(file);
        const json = JSON.stringify(module.parseDashboardYaml(text));
        return { code: `export default JSON.parse(${JSON.stringify(json)});`, map: null };
      },
    },
  };
}

/** All prerendered pages together, in bytes before compression; see prerender(). */
const PAGES_BUDGET = 200_000;

/** A browser script as one inline tag, for the parts of the page that can't wait for the app. */
async function inlineScript(file: string) {
  const { output } = (await build({
    root,
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      rolldownOptions: { input: join(root, file), output: { format: 'iife' } },
    },
  })) as Rolldown.RolldownOutput;
  return `<script>${output[0].code.trim()}</script>`;
}

/**
 * index.html shows a dashboard's title, filters and KPI numbers before any JavaScript arrives: the
 * build renders them with the app's components (src/prerender/pages.tsx) into one <template> per
 * dashboard, and src/prerender/showPage.ts shows the one in the address, which only the browser
 * knows. Styles are inlined for the same reason. A dashboard that can't be rendered, or no longer
 * fits the budget, starts with the loading view instead: never a reason to fail the build.
 */
function prerender(): Plugin {
  let base = '/';
  let publicDir = '';
  return {
    name: 'prerender',
    apply: 'build',
    configResolved(config) {
      ({ base, publicDir } = config);
    },
    transformIndexHtml: {
      order: 'post',
      async handler(html, { path, bundle }) {
        // Storybook builds its own pages with this config.
        if (path !== '/index.html' || !bundle) return;
        const { module } = await runnerImport<typeof import('./src/prerender/pages')>(
          join(root, 'src/prerender/pages.tsx'),
          { root, base, plugins: [dashboardSpecs()], logLevel: 'warn' },
        );
        let pages = '';
        for (const spec of module.specs)
          try {
            const page = module.renderPage(spec, (file) =>
              JSON.parse(readFileSync(join(publicDir, 'data', file), 'utf8')),
            );
            if (!page) continue;
            if (pages.length + page.length <= PAGES_BUDGET) pages += page;
            else this.warn(`${spec.id} is not prerendered: the pages are over PAGES_BUDGET`);
          } catch (e) {
            this.warn(`${spec.id} is not prerendered: ${String(e)}`);
          }
        const styles = Object.values(bundle).find((f) => f.fileName.endsWith('.css'));
        const css = styles?.type === 'asset' ? String(styles.source) : undefined;
        if (!css) throw new Error('prerender: the build has no stylesheet');
        const [applyTheme, showPage] = await Promise.all(
          ['applyTheme', 'showPage'].map((f) => inlineScript(`src/prerender/${f}.ts`)),
        );
        return html
          .replace('<title>', (tag) => `${applyTheme}\n    ${tag}`)
          .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`)
          .replace('<div id="root"></div>', (div) => div + pages + module.startError + showPage);
      },
    },
  };
}

export default defineConfig({
  plugins: [dashboardSpecs(), react(), tailwindcss(), prerender()],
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
