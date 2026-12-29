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
 * index.html shows the list of dashboards, or a dashboard's title, filters and KPI numbers, before
 * any JavaScript arrives: the build renders them with the app's components (src/prerender/pages.tsx)
 * into a <template> for the list and one per dashboard, and src/prerender/showPage.ts shows the one in
 * the address, which only the browser knows. It also fetches the build's pictures of the charts, a
 * file per dashboard and theme (src/prerender/drawPictures.tsx). Styles are inlined for the same
 * reason. A page that can't be rendered, or no longer fits the budget, starts without this instead:
 * never a reason to fail the build.
 */
function prerender(): Plugin {
  let base = '/';
  let publicDir = '';
  let emit: (name: string, source: string) => string;
  return {
    name: 'prerender',
    apply: 'build',
    configResolved(config) {
      ({ base, publicDir } = config);
    },
    // Vite calls transformIndexHtml after this, with a context that can't emit files.
    generateBundle() {
      emit = (name, source) =>
        base + this.getFileName(this.emitFile({ type: 'asset', name, source }));
    },
    transformIndexHtml: {
      order: 'post',
      async handler(html, { path, bundle }) {
        // Storybook builds its own pages with this config.
        if (path !== '/index.html' || !bundle) return;
        const { module } = await loadModule<typeof import('./src/prerender/pages')>(
          'src/prerender/pages.tsx',
          { base, plugins: [dashboardSpecs()] },
        );
        let pages = '';
        const add = async (name: string, render: () => string | Promise<string | undefined>) => {
          try {
            const page = await render();
            if (!page) return;
            if (pages.length + page.length <= PAGES_BUDGET) pages += page;
            else this.warn(`${name} is not prerendered: the pages are over PAGES_BUDGET`);
          } catch (e) {
            this.warn(`${name} is not prerendered: ${String(e)}`);
          }
        };
        await add('the list', module.renderList);
        for (const spec of module.specs)
          await add(spec.id, () =>
            module.renderPage(
              spec,
              (file) => readFileSync(join(publicDir, 'data', file), 'utf8'),
              emit,
              (message) => this.warn(message),
            ),
          );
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

/** The modules that src/renderers/engines.ts imports for each engine. */
const ENGINES = {
  vega: /\/(vega-embed\/.*|vegaChartData\.ts)$/,
  flint: /\/flintSpec\.ts$/,
  plotly: /\/plotly\.js-basic-dist-min\/.*$/,
};

/**
 * Names each engine's files in index.html, with what they import and the app has not loaded yet, for
 * src/renderers/loadAhead.ts: only the build knows them, and the app can only `import()` an engine.
 */
function engineFiles(): Plugin {
  let base = '/';
  return {
    name: 'engine-files',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { path, bundle, chunk: app }) {
        // Storybook builds its own pages with this config.
        if (path !== '/index.html' || !bundle || !app) return;
        const chunk = (file: string) => {
          const output = bundle[file];
          return output?.type === 'chunk' ? output : undefined;
        };
        const withImports = (files: string[], found = new Set<string>()) => {
          for (const file of files) {
            if (found.has(file)) continue;
            found.add(file);
            withImports(chunk(file)?.imports ?? [], found);
          }
          return found;
        };
        const loaded = withImports([app.fileName]);
        const files = Object.entries(ENGINES).map(([engine, module]) => {
          const entries = app.dynamicImports.filter((file) =>
            module.test(chunk(file)?.facadeModuleId ?? ''),
          );
          const missing = [...withImports(entries)].filter((file) => !loaded.has(file));
          return [engine, missing.map((file) => base + file)];
        });
        return [
          {
            tag: 'script',
            attrs: { type: 'application/json', id: 'engine-files' },
            children: JSON.stringify(Object.fromEntries(files)),
            injectTo: 'body',
          },
        ];
      },
    },
  };
}

export default defineConfig({
  plugins: [dashboardSpecs(), react(), tailwindcss(), prerender(), engineFiles()],
  // Pre-bundle the lazily imported chart engines so Vite doesn't re-optimise (and reload) in the
  // middle of a Storybook or browser test run when a story first imports one.
  optimizeDeps: {
    include: [
      'vega-embed',
      'vega-lite',
      'flint-chart/vegalite',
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
