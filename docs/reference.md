# Dashboard Factory — Reference

Operational reference verified against `package.json`, `src/`, `scripts/`, `.claude/`, `.mcp.json`,
`.storybook/`, and `.github/workflows/`.

## 1. Directory map

| Path                                                               | Purpose                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dashboards/`                                                      | Committed YAML dashboard specs (`revenue-overview.dashboard.yaml`, `sp500-today.dashboard.yaml`) and generated `dashboard.schema.json`.                                                                                                                                                           |
| `briefs/`                                                          | Factory Phase 4 dashboard request briefs (`market-session`, `monthly-share-pie`, `product-mix`, `regional-margin`, `revenue-orders-overlay`).                                                                                                                                                     |
| `tokens/`                                                          | DTCG 2025.10 design tokens (`primitive/`, `dataviz/`, `motion.tokens.json`, `semantic/`, `density/`, `component/`) and `format.json`.                                                                                                                                                             |
| `src/spec/`                                                        | Zod dashboard schema (`schema.ts`), YAML + D3 validator (`validate.ts`), format validator (`d3Format.ts`), whole-number check (`wholeNumber.ts`), what the browser needs of it without Zod (`runtime.ts`), types (`types.ts`), and generated `generated/panel-kinds.ts`.                          |
| `src/dashboard/`                                                   | Spec loader (`registry.ts`), `DashboardView.tsx`, and `FilterBar.tsx`.                                                                                                                                                                                                                            |
| `src/renderers/`                                                   | `PanelRenderer.tsx` switch, `PanelErrorBoundary`, and adapters (`KpiCard`, `VegaLiteChart`, `FlintChart`, `D3Chart`, `PlotlyChart`, `VegaView`, pure `*Spec`/`*Figure` builders), and the engine loader (`engines.ts`).                                                                           |
| `src/components/ui/`                                               | Product UI atoms and molecules (14 components: Base UI + `cva` + Tailwind token utilities).                                                                                                                                                                                                       |
| `src/components/panels/`                                           | Analytics panel components (`chart-panel`, `data-table`, `filter-chip`, `kpi-value`, `panel-frame`, `sparkline`).                                                                                                                                                                                 |
| `src/components/d3/`                                               | D3 chart contract (`charts.ts`), the rows each chart draws (`chartRows.ts`), component map (`registry.tsx`), and bespoke charts (`RankedBars.tsx`).                                                                                                                                               |
| `src/data/`                                                        | Dataset loader (`useDatasets.ts`), pure filter/aggregate/interval transforms (`transforms.ts`), and chart text-alternative summaries (`chartData.ts`).                                                                                                                                            |
| `src/theme/`                                                       | `ThemeProvider.tsx`, `ThemePicker.tsx`, the theme rule (`choice.ts`), utilities-only `tailwind.css`, and `generated/` (`tokens.css`, `themes.ts`, `engines.ts`, `figma-variables.json`).                                                                                                          |
| `src/prerender/`                                                   | First screen made at build time (`pages.tsx`, chart pictures in `drawPictures.tsx`) and the two inline scripts that theme and show it (`applyTheme.ts`, `showPage.ts`).                                                                                                                           |
| `src/foundations/`                                                 | `#/foundations` page rendering all themes, palettes, type scale, and density spacing.                                                                                                                                                                                                             |
| `src/stories/`                                                     | 26 CSF Factories story files (`atoms/`, `molecules/`, `organisms/`, `templates/`), one per built catalog item; 132 stories in all.                                                                                                                                                                |
| `scripts/`                                                         | Deterministic codegen, validation, fixture generation, Power BI importer (`powerbi/`), token build (`tokens/`), catalog/LLD (`catalog/`, `lld/`), `DESIGN.md` (`design-md/`), code inventory (`inventory/`), and factory runner (`factory/`).                                                     |
| `docs/`                                                            | ADRs (`adr/`), component LLDs + `.props.ts` (`lld/`), design docs (`factory/`, `interactions/`, `powerbi-importer/`), generated `tokens/contrast-matrix.md`, `taxonomy.md`, audits (`inventory/`, `design-md/`, `reviews/`), and this doc set (`overview.md`, `architecture.md`, `reference.md`). |
| `public/`                                                          | Static assets served by Vite and Storybook: generated `data/*.json` fixtures, and generated `favicon.svg`.                                                                                                                                                                                        |
| `tests/unit/`                                                      | 19 Vitest unit test suites (Node environment).                                                                                                                                                                                                                                                    |
| `tests/e2e/`                                                       | 8 Playwright suites (`dashboards`, `chart-alternatives`, `interactions`, `loading`, `redraws`, `resize`, `revisit`, `themes`) and committed Linux screenshot baselines (`*-snapshots/`).                                                                                                          |
| `tests/fixtures/`                                                  | Fixture slices for Power BI golden tests (`powerbi/`, 4 projects) and factory runner unit tests (`factory/sample-run/`).                                                                                                                                                                          |
| `.claude/`                                                         | Claude Code harness: `settings.json`, `hooks/`, `agents/`, `commands/`, and `skills/`.                                                                                                                                                                                                            |
| `.storybook/`                                                      | Storybook 10 (`@storybook/react-vite`) config with `addon-docs`, `addon-a11y`, `addon-vitest`, and `addon-mcp`.                                                                                                                                                                                   |
| `.github/workflows/`                                               | `ci.yml` (PR merge gate), `pages.yml` (Storybook + catalog deploy), and `factory.yml` (manual headless factory runs).                                                                                                                                                                             |
| `vercel.json`                                                      | Cache header for the deployed app: hashed `/assets/` files for a year; everything else, and any 404, is checked on each visit.                                                                                                                                                                    |
| `CLAUDE.md`, `AGENTS.md`, `DESIGN.md`, `README.md`, `catalog.json` | Root workspace guide, agent rules, design contract (generated front matter + prose), project README, and generated catalog (34 items).                                                                                                                                                            |

**Gitignored build/runtime directories:** `dist/`, `storybook-static/`, `factory-runs/`,
`test-results/`, `playwright-report/`.

## 2. pnpm scripts (grouped by purpose)

All 37 scripts defined in `package.json`:

### Development and build

| Script    | Command                      | Purpose                                                                       |
| --------- | ---------------------------- | ----------------------------------------------------------------------------- |
| `dev`     | `vite`                       | Start Vite dev server (`http://localhost:5173`; `#/d/<id>`, `#/foundations`). |
| `build`   | `tsc --noEmit && vite build` | Type-check and build production bundle into `dist/`.                          |
| `preview` | `vite preview`               | Serve the `dist/` production build locally.                                   |

### Formatting, linting, and type-checking

| Script               | Command                                             | Purpose                                                                                                                                                                                                   |
| -------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typecheck`          | `tsc --noEmit`                                      | Run TypeScript strict type-checking across `src`, `scripts`, `tests`, `docs/lld`, `.storybook`, and root configs.                                                                                         |
| `lint`               | `eslint --cache … --max-warnings 0 .`               | Run ESLint with `noInlineConfig: true` (disallows `eslint-disable`), D3 DOM-mutation bans in `src/`, and `process.cwd()` bans in `scripts/`. Unchanged files are read from `node_modules/.cache/eslint/`. |
| `lint:no-raw-values` | `tsx scripts/inventory/code-inventory.ts --check`   | Fail on raw design values outside `src/theme/` unless justified with `raw-ok: <reason>` (or `raw-ok: {token.path}`).                                                                                      |
| `inventory:code`     | `tsx scripts/inventory/code-inventory.ts --summary` | Regenerate `docs/inventory/code-inventory.csv` and print category counts.                                                                                                                                 |
| `format`             | `prettier --write .`                                | Format repository files with Prettier (`.prettierrc.json`).                                                                                                                                               |
| `format:check`       | `prettier --check .`                                | Check Prettier formatting without modifying files.                                                                                                                                                        |

### Testing and verification

| Script         | Command                                           | Purpose                                                                                                                                                                                                                                                                                                                                                           |
| -------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify`       | _(16 chained checks; see §4)_                     | Fast "done" gate covering types, lint, tokens, `DESIGN.md`, LLDs, catalog, schema, specs, briefs, unit tests, and Storybook tests.                                                                                                                                                                                                                                |
| `test`         | `vitest run --project unit --project unit-mocked` | Run all 19 unit test files in `tests/unit/` (Node environment).                                                                                                                                                                                                                                                                                                   |
| `test:watch`   | `vitest --project unit --project unit-mocked`     | Watch mode for unit tests.                                                                                                                                                                                                                                                                                                                                        |
| `test:stories` | `vitest run --project storybook`                  | Run all 132 stories (26 files) in headless Playwright Chromium (render, `play` where defined, and axe a11y).                                                                                                                                                                                                                                                      |
| `test:e2e`     | `playwright test`                                 | Build app, serve on `:4173`, render every dashboard/theme in Chromium, test interactions and chart text alternatives, and diff screenshots.                                                                                                                                                                                                                       |
| `panel:render` | `tsx scripts/render-panel.ts`                     | Render one, several or all panels (`-- <dash>` then one or more panel ids or `--all`, one of the two is required; with `--filter`, `--theme`, `--viewport`, `--range`, `--brush`) in Chromium. Writes to `test-results/render-panel/`: a PNG per panel; for a Vega-Lite panel also the compiled `.vega.json`; for a Flint panel also `.vl.json` and `.vega.json`. |

### Dashboard specs and Power BI import

| Script           | Command                         | Purpose                                                                                                                                                                               |
| ---------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new:dashboard`  | `tsx scripts/new-dashboard.ts`  | Scaffold `dashboards/<id>.dashboard.yaml` (`-- <id> "<Title>" [fixture.json]`).                                                                                                       |
| `spec:validate`  | `tsx scripts/validate-specs.ts` | Validate all specs (or `-- path ...`): Zod schema, cross-refs, D3 props, every fixture row, Flint semantics/validator, and Vega-Lite compile.                                         |
| `spec:schema`    | `tsx scripts/export-schema.ts`  | Export `dashboards/dashboard.schema.json` from `src/spec/schema.ts` (`-- --check` fails if stale).                                                                                    |
| `import:powerbi` | `tsx scripts/powerbi/cli.ts`    | Convert a Power BI `.pbip` (PBIR v2.0.0 + TMDL) page into a spec, fixture JSON, and Markdown import report (`--list-pages`, `--dry-run`, `--page`, `--id`, `--csv-dir`, `--out-dir`). |

### Data fixtures

| Script          | Command                            | Purpose                                                                                                                                                                                  |
| --------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data:fixtures` | `tsx scripts/generate-fixtures.ts` | Deterministically regenerate `public/data/sales_daily.json`, `sp500_intraday.json`, `sp500_session.json`, `product_trajectories.json`, `product_monthly.json`, and `nyc_311_daily.json`. |
| `data:yahoo`    | `tsx scripts/fetch-yahoo-sp500.ts` | Fetch latest S&P 500 (`^GSPC`) 1d/5m bars into `scripts/snapshots/yahoo-gspc-1d-5m.json`.                                                                                                |
| `data:nyc311`   | `tsx scripts/fetch-nyc-311.ts`     | Fetch the last 30 complete days of NYC 311 request counts into `scripts/snapshots/nyc-311-30d.json`.                                                                                     |
| `data:profile`  | `tsx scripts/profile-fixture.ts`   | Check every row of fixture datasets against declared field types and print cardinality, nulls, ranges, and label lengths.                                                                |

### Design tokens and `DESIGN.md`

| Script            | Command                              | Purpose                                                                                                                                          |
| ----------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tokens:build`    | `tsx scripts/tokens/build.ts`        | Validate tokens and generate `src/theme/generated/*` + `public/favicon.svg` (`-- --check` fails if stale).                                       |
| `tokens:validate` | `tsx scripts/tokens/validate.ts`     | Validate parity, tiers, orphans, WCAG contrast, CVD separation, ramps, and formats; writes `docs/tokens/contrast-matrix.md` unless `-- --quiet`. |
| `design:build`    | `tsx scripts/design-md/cli.ts build` | Regenerate `DESIGN.md` YAML front matter from `tokens/`, keeping prose intact.                                                                   |
| `design:check`    | `tsx scripts/design-md/cli.ts check` | Verify `DESIGN.md` front matter freshness and DTCG export round-trip against `tokens/`.                                                          |
| `design:lint`     | `tsx scripts/design-md/cli.ts lint`  | Run `@google/design.md` linter plus required section order checks (fails on errors or warnings).                                                 |
| `design:diff`     | `tsx scripts/design-md/cli.ts diff`  | Compare `DESIGN.md` against `<ref>` (default `DESIGN_DIFF_BASE` or `master`); fail on regressions.                                               |
| `design:taste`    | `tsx scripts/design-md/cli.ts taste` | Add a `"Do ..."` or `"Don't ..."` rule to `DESIGN.md` on a new `taste/<slug>` branch and commit it for PR review.                                |

### Catalog and Storybook

| Script            | Command                                       | Purpose                                                                                                                                                      |
| ----------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lld:check`       | `tsx scripts/lld/check.ts`                    | Validate `docs/lld/*.md` front matter, cross-file references, and required `_template.md` body sections.                                                     |
| `catalog:build`   | `tsx scripts/catalog/build.ts`                | Build `catalog.json`, `src/spec/generated/panel-kinds.ts`, and the catalog block in `docs/taxonomy.md`; checks story coverage (`-- --check` fails if stale). |
| `storybook`       | `storybook dev -p 6006`                       | Start Storybook 10 dev server on `:6006` (MCP endpoint at `/mcp`).                                                                                           |
| `storybook:build` | `storybook build -o storybook-static --quiet` | Build static Storybook site into `storybook-static/`.                                                                                                        |

### Factory runs (Phase 4)

| Script            | Command                               | Purpose                                                                                                                                                                                          |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `factory:check`   | `tsx scripts/factory/check-briefs.ts` | Validate `briefs/*.brief.md` front matter, filename match, and fixture existence.                                                                                                                |
| `factory:run`     | `tsx scripts/factory/run-brief.ts`    | Run one brief headlessly through `/new-dashboard` via `claude -p`, grade it, and write evidence to `factory-runs/<runId>/` (supports `--dry-run`, `--model`, `--max-budget-usd`, `--max-turns`). |
| `factory:report`  | `tsx scripts/factory/report.ts`       | Aggregate `run.json` + validation telemetry into Markdown tables for Runs, Setups, By brief, and Spec validation by renderer (`--model`, `--claude-code`, `<dir>...`).                           |
| `factory:collect` | `tsx scripts/factory/collect.ts`      | Download completed `factory.yml` workflow artifacts via `gh` into `factory-runs/collected/<dispatchId>/` (`--limit`, `--repo`).                                                                  |

## 3. Generated files and rebuild commands

Do not hand-edit generated files. Most are write-protected by `.claude/hooks/guard-paths.mjs` and
checked for freshness by `pnpm run verify`.

| Generated path                                                                      | Source of truth                                                          | Rebuild command                                         | Committed?                                | Hook-protected?                        |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| `dashboards/dashboard.schema.json`                                                  | `src/spec/schema.ts`                                                     | `pnpm run spec:schema`                                  | Yes                                       | Yes                                    |
| `src/theme/generated/tokens.css`, `themes.ts`, `engines.ts`, `figma-variables.json` | `tokens/**`                                                              | `pnpm run tokens:build`                                 | Yes                                       | Yes                                    |
| `public/favicon.svg`                                                                | `tokens/**`                                                              | `pnpm run tokens:build`                                 | Yes                                       | Yes                                    |
| `docs/tokens/contrast-matrix.md`                                                    | `tokens/**`                                                              | `pnpm run tokens:validate`                              | Yes                                       | Yes                                    |
| `DESIGN.md` _(front matter only)_                                                   | `tokens/**`                                                              | `pnpm run design:build`                                 | Yes                                       | Do's & Don'ts only (outside `taste/*`) |
| `catalog.json`                                                                      | `docs/lld/*.md`, `src/stories/`                                          | `pnpm run catalog:build`                                | Yes                                       | Yes                                    |
| `src/spec/generated/panel-kinds.ts`                                                 | `docs/lld/*.md`                                                          | `pnpm run catalog:build`                                | Yes                                       | Yes                                    |
| `docs/taxonomy.md` _(between `catalog:begin`/`catalog:end` markers)_                | `docs/lld/*.md`                                                          | `pnpm run catalog:build`                                | Yes                                       | No (checked by `verify`)               |
| `public/data/*.json`                                                                | `scripts/generate-fixtures.ts` + `scripts/snapshots/*.json` (or `.pbip`) | `pnpm run data:fixtures` (or `pnpm run import:powerbi`) | Yes (repo fixtures)                       | Yes                                    |
| `scripts/snapshots/yahoo-gspc-1d-5m.json`                                           | Yahoo Finance (`^GSPC`)                                                  | `pnpm run data:yahoo`                                   | Yes                                       | No                                     |
| `scripts/snapshots/nyc-311-30d.json`                                                | NYC Open Data (`erm2-nwe9`)                                              | `pnpm run data:nyc311`                                  | Yes                                       | No                                     |
| `docs/inventory/code-inventory.csv`                                                 | `src/`, `index.html`, `public/favicon.svg`, `dashboards/`                | `pnpm run inventory:code`                               | Yes                                       | No                                     |
| `tests/e2e/*-snapshots/*.png`                                                       | Rendered app in Chromium                                                 | one dashboard at a time (`visual-baselines` skill)      | Linux PNGs yes; `*-darwin.png` gitignored | Yes                                    |
| `dist/`                                                                             | `src/`, `dashboards/`, `public/`                                         | `pnpm run build`                                        | No (gitignored)                           | Yes                                    |
| `storybook-static/`                                                                 | `.storybook/`, `src/`, `public/`                                         | `pnpm run storybook:build`                              | No (gitignored)                           | No                                     |
| `factory-runs/`                                                                     | Headless factory runs / CI downloads                                     | `pnpm run factory:run` / `pnpm run factory:collect`     | No (gitignored)                           | No                                     |
| `test-results/`                                                                     | Playwright diffs & single-panel renders                                  | `pnpm run test:e2e` / `pnpm run panel:render`           | No (gitignored)                           | No                                     |

## 4. Running, testing, and verifying

### Prerequisites and local run

- **Node:** version pinned in `.nvmrc` (`26`).
- **Install:** `pnpm install`, plus `pnpm exec playwright install chromium` once for browser tests
  (`test:stories`, `test:e2e`, `panel:render`). Optionally set `PW_CHROMIUM_PATH` to use a
  preinstalled Chromium binary.
- **App:** `pnpm run dev` opens the index at `http://localhost:5173`. Open `#/d/<id>` for a
  dashboard or `#/foundations` for tokens. Override theme/density via `?theme=light|dark|hc` and
  `?density=comfortable|compact`.
- **Storybook:** `pnpm run storybook` serves Storybook 10 on `http://localhost:6006` (and exposes the
  Storybook MCP server at `http://localhost:6006/mcp`).

### `pnpm run verify` (the fast "done" gate)

Runs 16 commands sequentially and stops on the first failure. The first 14 are
`pnpm run verify:static`:

1. `pnpm run typecheck`
2. `pnpm run lint`
3. `pnpm run lint:no-raw-values`
4. `pnpm run tokens:validate --quiet`
5. `pnpm run tokens:build --check`
6. `pnpm run design:check`
7. `pnpm run design:lint`
8. `pnpm run design:diff` _(compares against `DESIGN_DIFF_BASE` or `master`)_
9. `pnpm run lld:check`
10. `pnpm run catalog:build --check`
11. `pnpm run spec:schema --check`
12. `pnpm run spec:validate`
13. `pnpm run factory:check`
14. `pnpm run eval` _(the grader against its golden cases)_
15. `pnpm run test` _(unit suites under `tests/unit/`)_
16. `pnpm run test:stories` _(132 stories in 26 files, in headless Chromium)_

### `pnpm run test:stories`

Configured in `vite.config.ts` as the Vitest `storybook` project (`@storybook/addon-vitest` +
`@vitest/browser-playwright` on headless Chromium). Every story renders inside the real
`ThemeProvider` (`.storybook/preview.tsx`), executes its `play` function if it has one, and fails on any axe-core
accessibility violation (`a11y: { test: 'error' }`). Included in `pnpm run verify`.

### `pnpm run test:e2e`

Configured in `playwright.config.ts`:

- Starts `pnpm exec vite build && pnpm run preview --port 4173 --strictPort` (reused locally when not
  in `CI`), viewport `1440×1000`, `toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.05 }`.
- On Linux outside the pinned image, screenshots are not compared (the fonts differ) and the run says
  so; everything else is still checked.
- Runs 6 suites in `tests/e2e/`:
  - `dashboards.spec.ts` — loads every valid dashboard, verifies every panel draws with zero alerts
    or console errors, and compares per-panel + full-page screenshots against baselines.
  - `chart-alternatives.spec.ts` — verifies every `chart-panel` has an accessible summary and a
    keyboard-toggleable Table view that tracks filters, plus polite filter announcements.
  - `interactions.spec.ts` — tests brushing the `trend` panel on `revenue-overview`, From/To input
    sync, brush persistence across other filters, and clearing.
  - `loading.spec.ts` — drops one engine or dataset download and expects every panel to draw, hangs
    an engine, and checks which chart engines download and in what order.
  - `themes.spec.ts` — renders every dashboard in `dark` and `hc` themes, diffs `#/foundations`, and
    tests `ThemePicker` persistence and system fallback.
  - `first-paint.spec.ts` — checks the prerendered page before, while and after the app replaces it,
    in every theme, with Back and Forward, and when the app or its data fails or hangs. Also runs in
    Firefox, WebKit and emulated phones (iPhone, Pixel); a machine without one of those browsers
    skips its tests and says so, except in CI.
  - `chart-pictures.spec.ts` — compares the build's picture of each chart with the live chart, and
    checks that a picture goes when it is no longer true. Runs in the same browsers.
- **Baselines:** Committed baselines are Linux renders (`*-chromium-linux.png`), generated in CI's
  `mcr.microsoft.com/playwright:v1.64.1-noble` image with `fonts-inter` installed. On macOS,
  `--update-snapshots` writes gitignored `*-darwin.png` files; update committed Linux baselines in
  that Docker image or from CI artifacts (see `.claude/skills/visual-baselines/SKILL.md`).

### CI workflows (`.github/workflows/`)

- `ci.yml` — runs on every PR (and called by `pages.yml`). Parallel jobs: `verify:static` (with
  `DESIGN_DIFF_BASE` set), `test` and `test:stories` on plain runners, and `test:e2e` inside
  `mcr.microsoft.com/playwright:v1.64.1-noble` with `fonts-inter`, which uploads `test-results/` on
  failure. `Verify and browser tests` is the required check: it passes when every job passes.
- `pages.yml` — runs on push to `master` or manual dispatch: calls `ci.yml`, checks LLDs/catalog,
  runs `pnpm run storybook:build`, copies `catalog.json` into
  `storybook-static/`, and deploys to GitHub Pages.
- `factory.yml` — manual `workflow_dispatch` running `pnpm run factory:run` across selected briefs
  (`repeat` 1–10), checking that `ANTHROPIC_API_KEY` never leaks into artifacts before upload,
  posting a `factory:report` job summary, and optionally opening a draft PR (`open_pr: true`).

## 5. The `.claude/` harness

### Permissions (`.claude/settings.json`)

- **Allowed:** `pnpm run:*`, `pnpm test:*`, `pnpm exec tsc/eslint/prettier/vitest/playwright test`, and
  `git status/diff/push/log`. The allowlist only skips the permission prompt: `AGENTS.md` still
  requires that an agent ask before `git push`. Headless `factory:run` adds
  `--disallowedTools "Bash(git push:*)"`; it runs in the current checkout with the caller's
  environment. In `factory.yml`, the `plan`, `run` and `report` jobs check out without a git credential
  (`persist-credentials: false`).
- **Denied:** reading `.env` or `.env.*`, `git push --force` / `-f`, and `npm publish` / `pnpm publish`.

### Hooks (`.claude/hooks/`)

All hooks use shared helpers in `.claude/hooks/lib.mjs` (stdin JSON payload; exit `0` = allow, exit
`2` = block with stderr fed back to Claude):

| Hook script       | Event & matcher                                       | Timeout | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | ----------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `guard-paths.mjs` | `PreToolUse` (`Edit\|MultiEdit\|Write`)               | default | Blocks edits to generated/vendored paths (`node_modules/`, `dist/`, `pnpm-lock.yaml`, `dashboards/dashboard.schema.json`, `public/data/`, `*-snapshots/`, `src/theme/generated/`, `public/favicon.svg`, `docs/tokens/contrast-matrix.md`, `catalog.json`, `src/spec/generated/`, `.env*`) and blocks editing `DESIGN.md` › `Do's and Don'ts` unless on a `taste/*` branch.                                                                                                                    |
| `post-edit.mjs`   | `PostToolUse` (`Edit\|MultiEdit\|Write`)              | 120 s   | Formats edited files with Prettier; runs `eslint --max-warnings=0` + `tsc --noEmit` on `.ts/.tsx/.js/.mjs`; runs `spec:schema` + `spec:validate` on `src/spec*` or `src/components/d3/charts*`; validates edited `dashboards/*.dashboard.ya?ml` (and appends JSONL telemetry when `FACTORY_TELEMETRY` is set); runs `tokens:build` + `design:build` on `tokens/` or `scripts/tokens/`; runs `design:lint` + `design:check` on `DESIGN.md`; runs `lld:check` on `docs/lld/<id>.{md,props.ts}`. |
| `stop-verify.mjs` | `Stop`; `SubagentStop` (`spec-author\|chart-builder`) | 300 s   | Blocks completion while `pnpm run verify` fails. Skips when `stop_hook_active` is true, when the agent is read-only (`verifier`, `design-reviewer`), or when `git status --porcelain` shows no changes in `src`, `dashboards`, `scripts`, `tests`, `public`, `tokens`, `docs/lld`, `DESIGN.md`, `package.json`, `briefs`, or `eslint.config.js`.                                                                                                                                              |

### Subagents (`.claude/agents/`)

Each subagent names its model in YAML front matter. `inherit` follows the main session, which
`factory:run --model` sets:

| Subagent          | Model     | Access / tools                       | Role                                                                                                                          |
| ----------------- | --------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `spec-author`     | `sonnet`  | Read, Glob, Grep, Write, Edit, Bash  | Translates a brief into a validated `dashboards/<id>.dashboard.yaml`; never writes TypeScript.                                |
| `chart-builder`   | `inherit` | Read, Glob, Grep, Write, Edit, Bash  | Adds bespoke D3 components (`charts.ts`, component, `registry.tsx`, LLD, story, catalog rebuild) or updates renderers/schema. |
| `design-reviewer` | `inherit` | Read, Glob, Grep, Bash _(read-only)_ | Reviews spec and rendered screenshots against `DESIGN.md` and `chart-choice`; returns severity-ordered findings.              |
| `verifier`        | `sonnet`  | Read, Glob, Grep, Bash _(read-only)_ | Runs `pnpm run verify` and `pnpm run test:e2e`, inspects screenshots, and returns PASS/FAIL with evidence.                    |

### Slash commands (`.claude/commands/`)

| Command            | Arguments                                          | What it runs                                                                                                                                                              |
| ------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/new-dashboard`   | `<brief>`                                          | Full pipeline: `spec-author` → `chart-builder` (if needed) → `verify` → this dashboard's baselines (`visual-baselines` skill) → `verifier` → `design-reviewer` → summary. |
| `/add-panel`       | `<dashboard-id> <what>`                            | Adds a panel to an existing spec, delegates to `chart-builder` if a new D3 chart is needed, validates, verifies, and checks its screenshot.                               |
| `/import-template` | `<path-to-.pbip-or-.pbix> [--page ...] [--id ...]` | Optional `.pbix` pre-conversion, `--list-pages`, `pnpm run import:powerbi`, report review, and `pnpm run verify`.                                                         |
| `/verify`          | _(none)_                                           | Delegates read-only verification (`verify`, `test:e2e`, screenshot inspection) to `verifier`.                                                                             |
| `/catalog`         | `[need]`                                           | Read-only lookup against `catalog.json` (status, LLD, Storybook URL, source files, allowed panel renderers).                                                              |

### Skills (`.claude/skills/`)

21 skills total: 12 project skills and 9 third-party skills (from `emilkowalski/skills`, MIT, pinned
commit recorded in `.claude/skills/THIRD_PARTY.md`; project rules, `DESIGN.md`, and ADRs override
third-party skills).

| Group                             | Skills                                                                                                                                                                                                                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authoring & specs (6)             | `dashboard-spec`, `chart-choice`, `vega-lite`, `flint`, `d3-react`, `plotly`                                                                                                                                                                                            |
| Debugging, data & migrations (5)  | `debug-panel`, `visual-baselines`, `datasets-and-fixtures`, `render-performance`, `powerbi-import`                                                                                                                                                                      |
| Harness (1)                       | `harness-maintenance`                                                                                                                                                                                                                                                   |
| Third-party motion & UI craft (9) | `emil-design-eng`, `review-animations` _(user-invoked only)_, `improve-animations`, `find-animation-opportunities`, `remove-animations`, `animation-performance`, `choreograph`, `pick-ui-library` _(user-invoked only; ADR-002 overrides its chart picks)_, `break-ui` |

### MCP servers (`.mcp.json`)

| Server       | Transport / command              | Purpose                                                                 |
| ------------ | -------------------------------- | ----------------------------------------------------------------------- |
| `playwright` | `npx -y @playwright/mcp@latest`  | Inspect and interact with the running app in a browser.                 |
| `context7`   | `https://mcp.context7.com/mcp`   | Fetch current library documentation.                                    |
| `storybook`  | HTTP `http://localhost:6006/mcp` | Inspect components and stories (requires `pnpm run storybook` running). |

## 6. Roadmap status (not built yet)

- **Factory Phase 3 (not built):** **OpenMetadata** data catalog integration (`{OMURL}/mcp` + REST
  API) so the factory discovers schemas/lineage/glossary and synthesizes its own semantic model
  (open-source **Apache Ossie** over **SQLite**, **DuckDB**, **PostgreSQL**, or **GraphQL**, or a
  **Power BI Semantic Model** via bidirectional `apache/ossie-converters` with no Fabric backend
  lock-in), then pairs the semantic model with **Storybook** (`http://localhost:6006/mcp` +
  `catalog.json`) to assemble the frontend via YAML spec; plus optional **Power BI / Fabric Apps /
  Rayfin CLI** integration seam, typed API, API contract checks, and local Metric Catalog MCP server
  (`source: 'api'` is stubbed in `src/spec/schema.ts` and `src/data/useDatasets.ts`, with no backend
  yet; see [`docs/factory/phase-3.md`](factory/phase-3.md) and
  [`ADR-006`](adr/ADR-006-open-backend-and-semantic-interoperability.md)).
- **Design System Phase 7 host theming (not built):** `theme` pack and `useHostTheme()` adapter for
  embedded hosts such as **Fabric Apps (Rayfin CLI)** and portals (only `.storybook/preview.tsx`'s
  placeholder `data-host` global exists).
- **Interactions v2 (not built):** Plotly brush sources and point (click-to-pick) selections.
- **Factory Phase 4 benchmark runs (in progress):** Runner, telemetry, CI workflow, `factory:collect`,
  and `factory:report` are built; initial real runs (~10 per brief) and the ADR-002 revisit have not
  been executed yet.
