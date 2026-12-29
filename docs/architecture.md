# Dashboard Factory — Architecture

This document describes how the workspace works today, verified against `package.json`, `src/`,
`scripts/`, `.claude/`, and `.github/workflows/`. Key design decisions link to the ADRs under
[`docs/adr/`](adr/) rather than restating their full rationale.

## 1. Spec-to-screen flow

Every dashboard starts as a YAML file in `dashboards/<id>.dashboard.yaml`. Vite parses and
validates every spec when it builds the app (or serves it in dev) and bundles the results, which
`src/dashboard/registry.ts` lists. The dashboard view loads datasets, holds the shared filter
state, and renders each panel through a single renderer switch. `pnpm run spec:validate` is a
separate, deeper CLI gate inside `verify`.

```mermaid
flowchart LR
  YAML["dashboards/*.dashboard.yaml"] --> Plugin["vite.config.ts dashboardSpecs() (build and dev server)"]
  Plugin --> Parse["src/spec/validate.ts parseDashboardYaml()"]
  Parse --> Zod["src/spec/schema.ts DashboardSpec + crossReferences"]
  Parse --> D3Check["src/components/d3/charts.ts D3 propsSchema + fieldProps"]
  Kinds["src/spec/generated/panel-kinds.ts (catalog:build)"] --> Zod
  Parse -->|"ValidationResult as JSON"| Glob["src/dashboard/registry.ts (glob)"]
  Glob --> App["src/App.tsx (#/d/:id, #/foundations)"]
  App --> View["src/dashboard/DashboardView.tsx (useDatasets + FilterState)"]
  View --> Frame["PanelFrame (kpi, table) / ChartPanel (charts + Table view)"]
  Frame --> Switch["src/renderers/PanelRenderer.tsx"]
  Switch --> Kpi["KpiCard (kpi)"]
  Switch --> Table["DataTable (table)"]
  Switch --> VL["VegaLiteChart -> VegaView (lazy vega-embed)"]
  Switch --> Flint["FlintChart -> flintSpec -> VegaView (lazy flint-chart)"]
  Switch --> D3["D3Chart -> d3Registry (React SVG + D3 math)"]
  Switch --> Plotly["PlotlyChart -> plotlyFigure (lazy plotly basic)"]
```

### Spec contract and validation (`src/spec/`)

- **Schema (`src/spec/schema.ts`):** `DashboardSpec` is a strict Zod schema (`version: 1`)
  defining `datasets`, `filters`, `interactions`, 12-column `layout.rows` (row height `80–900` px,
  cell spans summing to `<= 12`), and `panels` (a discriminated union on `renderer`: `kpi`,
  `table`, `vega-lite`, `flint`, `d3`, `plotly`).
- **Generated panel kinds (`src/spec/generated/panel-kinds.ts`):** `PanelKind` is generated from
  built panel organisms in `docs/lld/*.md` via `pnpm run catalog:build`. Today it allows three kinds:
  `kpi-card` (`kpi`), `data-table` (`table`), and `chart-panel`
  (`vega-lite | flint | d3 | plotly`).
- **Cross-reference checks (`crossReferences` in `src/spec/schema.ts`):** Enforces valid IDs,
  exact-once placement of every panel in `layout.rows`, `kind` ↔ `renderer` compatibility,
  declared dataset fields for every panel (walking Vega-Lite specs while ignoring `transform[].as`
  derived fields, Flint encodings, KPI `comparison`/`trend` fields, Plotly traces, and Table
  columns; a KPI with `aggregate: count` still names a `field`, which the dataset need not declare, and a Table `sort.field` must
  be one of its columns), valid `d3-format` strings (`src/spec/d3Format.ts`), shared dataset between filters
  and their `appliesTo` targets, and interaction constraints (single-view `vega-lite` source, no
  hand-written `params`, UTC-only `timeUnit` allowlist, targets share dataset and exclude source).
- **D3 catalog prop checks (`src/spec/validate.ts`):** After `DashboardSpec.safeParse()`,
  `validateDashboard()` checks each `d3` panel against `src/components/d3/charts.ts` (validating
  `props` with `propsSchema`, applying defaults, and confirming every `fieldProps` entry is declared
  on the panel's dataset). `parseDashboardYaml()` also rejects values JSON would change (`.inf`,
  `.nan`), because the browser gets each result as JSON.
- **No validator in the browser:** the `dashboardSpecs()` plugin in `vite.config.ts` turns each spec
  into its `ValidationResult`, so Zod and the YAML parser stay out of the bundle (checked in
  `tests/e2e/dashboards.spec.ts`). Code the browser needs from the contract lives in
  `src/spec/runtime.ts` and `src/components/d3/chartRows.ts`; from `schema.ts`, `validate.ts` and
  `charts.ts` it imports types only.
- **CLI deep validation (`scripts/validate-specs.ts` / `scripts/lib/specs.ts`):** Extends
  `parseDashboardYaml()` with filename-to-`id` checks, fixture existence and a check of every fixture row against
  the declared fields (`public/data/`), Flint `validateSemanticTypes()`, Vega-Lite `compile()`, and Flint
  `validateChart()` + `compile()`.
- **JSON Schema export (`scripts/export-schema.ts`):** `pnpm run spec:schema` writes
  `dashboards/dashboard.schema.json` via Zod's `z.toJSONSchema` for YAML editor autocomplete.

### Runtime orchestration (`src/App.tsx`, `src/dashboard/`)

- `src/dashboard/registry.ts` eagerly imports the validated result of every
  `dashboards/*.dashboard.yaml` via Vite's `import.meta.glob`. Invalid specs don't fail
  the build; they stay visible on the index page (`NavCard`) with their validation errors.
- `src/App.tsx` handles hash routing: `#/` (`DashboardList`), `#/d/<id>` (`DashboardView`), and
  `#/foundations` (`FoundationsPage`, displaying all themes, type scale, and density spacing).
- **First screen without JavaScript:** the `prerender()` plugin in `vite.config.ts` renders the
  dashboard index, and each dashboard's title, filters and KPI numbers, with the app's components
  (`src/prerender/pages.tsx`) into one `<template>` per page in `index.html`. An inline script
  (`src/prerender/showPage.ts`) shows the one named in the hash and requests its data, which the
  app takes over (`src/data/earlyRequests.ts`). The cards on the index are plain links, so they work
  before the app, and a link that has the focus keeps it when the app takes over. `#/foundations` and
  an unknown dashboard id stay empty until the app starts. Controls stay disabled until
  `src/main.tsx` has the live data and replaces the page in one step (no hydration). If the app's
  script fails, the page becomes an error. If the data takes half as long again as the page took to
  start (at least a second), the built numbers go and the app shows its loading view. Only builds do
  this, not `pnpm run dev`; without `prerender()` in `plugins`, the page starts empty, as before. A
  dashboard with a `source: 'api'` dataset is skipped, because its numbers would be stale. Each page
  adds about 1 kB (gzip) to `index.html`; past `PAGES_BUDGET` the build warns and the rest start
  with the loading view.
- **Chart pictures:** `src/prerender/drawPictures.tsx` also draws each Vega-Lite, Flint and D3 chart as
  an SVG, with the live charts' own spec builders and components, for a full page, a tablet and a phone. They
  go in one file per dashboard and theme (5–13 kB gzip), which `showPage.ts` fetches at low priority and
  puts over the placeholders. The app keeps them until its own charts are drawn, unless the data
  changed since the build (`src/data/chartPictures.ts`). A chart past `PICTURES_BUDGET` has no picture
  and the build warns. `tests/e2e/chart-pictures.spec.ts` compares every picture with its live chart.
- `src/data/useDatasets.ts` loads every declared dataset in parallel (`${BASE_URL}data/<path>` for
  `source: 'fixture'`, or `ds.endpoint` for the Phase 3 `source: 'api'` stub). A dropped connection
  or a 5xx is tried again twice (`retry()` in `src/lib/loading.ts`) before the page shows an error.
  Fixture rows stay in memory until the page reloads, so going back to a dashboard draws at once;
  `api` rows are always asked for again. Each visit gets its own copy of the rows, because Vega
  writes on the ones it draws.
- **Loading ahead:** while the visitor reads the index page, `src/renderers/loadAhead.ts` loads the
  fixture rows of the listed dashboards, then their chart engines, one at a time and only when the
  browser is idle. Opening a dashboard stops it. Engines only go into the browser's cache and do not
  run, so the page never blocks and Safari has no failed `import()` to remember. The `engineFiles()`
  plugin in `vite.config.ts` names their files in `index.html`; the dev server loads only rows ahead.
  Nothing is loaded with data saver on or on a 2G connection, and `api` rows never are.
- `src/dashboard/DashboardView.tsx` owns one `FilterState` (`Record<string, string[] | IntervalValue>`)
  shared across `filters` and `interactions`. `applyFilters()` (`src/data/transforms.ts`) filters
  rows per panel before rendering, so any panel on the same dataset can be filtered regardless of
  engine. `FilterBar` renders multiselect chip groups (`FilterChip`), native `<select>` dropdowns,
  and From/To `<input>` controls for interval interactions (providing keyboard parity for pointer
  brushes, per [`docs/interactions/lld.md`](interactions/lld.md)).
- Non-chart panels (`kpi`, `table`) render inside `PanelFrame` (heading, tooltip description,
  `PanelErrorBoundary`). Chart panels (`vega-lite`, `flint`, `d3`, `plotly`) render inside
  `ChartPanel` (`src/components/panels/chart-panel.tsx`), which wraps `PanelFrame` and adds a
  generated screen-reader summary plus, when the panel has rows, a **Table** toggle. The table
  shows the rows the engine drew, or the panel's source rows when the engine cannot report them
  (`src/data/chartData.ts`).

### `PanelRenderer` and the four chart engines

`src/renderers/PanelRenderer.tsx` switches on `panel.renderer`:

| `renderer`  | `kind`        | Runtime path                                          | Bundle & rendering notes                                                                                                                                                                                                                                                                        |
| ----------- | ------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kpi`       | `kpi-card`    | `KpiCard` (`KpiValue`, `FormattedValue`, `Sparkline`) | Pure React + D3 math for formatting and optional sparkline (`trend`); optional period `comparison` against another field.                                                                                                                                                                       |
| `table`     | `data-table`  | `DataTable`                                           | Sortable React table with `d3-format` columns, optional `conditional: sign` coloring, and `limit`.                                                                                                                                                                                              |
| `vega-lite` | `chart-panel` | `VegaLiteChart` → `buildVegaLiteSpec()` → `VegaView`  | Lazy-loads `vega-embed` + `vegaChartData`. Injects `data`, container sizing, `vegaLiteConfig[theme]`, and (when an interaction source) an `x` interval brush param (`zoom: false`).                                                                                                             |
| `flint`     | `chart-panel` | `FlintChart` → `buildFlintSpec()` → `VegaView`        | Lazy-loads `flintSpec.ts` (`flint-chart`). Compiles chart templates + dataset `semantics` + `flintTheme[theme]` into Vega-Lite, remaps hardcoded candlestick hexes (1.0.1), enforces minimum font size, and runs up to 3 measured `flintFit` sizing passes before rendering through `VegaView`. |
| `d3`        | `chart-panel` | `D3Chart` → `src/components/d3/registry.tsx`          | Component looked up by `panel.component` (currently `RankedBars`). React renders SVG JSX; D3 only computes scales/formats (enforced by ESLint). Styling reads CSS vars + `useTheme()`.                                                                                                          |
| `plotly`    | `chart-panel` | `PlotlyChart` → `buildPlotlyFigure()`                 | Lazy-loads `plotly.js-basic-dist-min` (`scatter` and `bar` only). Applies `plotlyTheme[theme]` and adds direct series labels when `<= 4` grouped scatter series.                                                                                                                                |

### How the app picks a renderer

`src/renderers/engines.ts` downloads the engines. `DashboardView` starts the ones its spec uses
while the data loads: first the engine of the first chart, then the others together when it has
arrived or takes too long for the connection. A failed download is tried again twice and is not
kept, so a later draw asks for it again (Safari needs a reload: it remembers a failed `import()`).

The runtime does **not** guess or auto-select an engine; each panel spec declares both `kind` and
`renderer`, and schema validation checks that `kind` allows `renderer`. Engine choice happens at
**authoring time**. People and agents (`spec-author`) follow the order in `CLAUDE.md` ("Choosing a
renderer"), shown below. [ADR-002](adr/ADR-002-chart-authoring-layer.md) records the default engine
per chart family and the reasons; its table has no Table row and lists Plotly before D3. The Power
BI importer does not use this order: `scripts/powerbi/map-visuals.ts` uses a fixed renderer for each
visual type it converts to a panel (eligible slicers become filters, and unsupported types such as
maps are skipped).

The order in `CLAUDE.md`:

1. `kpi` for single headline numbers (with optional comparison/sparkline) and `table` for exact
   lookups.
2. `vega-lite` as the default chart engine (line, bar, area, scatter, faceting, `timeUnit` binning,
   and cross-panel brush sources).
3. `flint` for chart forms in Flint's catalog that are verbose or awkward in raw Vega-Lite
   (candlestick, heatmap, waterfall, calendar, bullet, bump, slope, ridgeline).
4. `d3` only as a governed escape hatch for reusable bespoke visuals that neither Vega-Lite nor
   Flint can express (requires a catalog LLD, story, `charts.ts` entry, React SVG
   component, `registry.tsx` entry, and unit tests).
5. `plotly` only for dense interactive scatter/bar plots needing built-in zoom and pan (basic bundle
   only).

## 2. Token pipeline (`tokens/` → `src/theme/generated/`)

Code is the design-token source of truth ([ADR-001](adr/ADR-001-token-source-of-truth.md)). Tokens
live under `tokens/` in DTCG 2025.10 JSON across six sets (`light | dark | hc` ×
`comfortable | compact`), plus non-DTCG number/date specifiers in `tokens/format.json`:

```mermaid
flowchart LR
  Src["tokens/ (DTCG tiers + format.json)"] --> Lib["scripts/tokens/lib.ts (DTCG resolver)"]
  Lib --> Val["scripts/tokens/validate.ts (contrast, CVD, ramps, tiers)"]
  Val --> Matrix["docs/tokens/contrast-matrix.md"]
  Lib --> Build["scripts/tokens/build.ts (+ engines.ts)"]
  Build --> Css["src/theme/generated/tokens.css"]
  Build --> Themes["src/theme/generated/themes.ts"]
  Build --> Engines["src/theme/generated/engines.ts"]
  Build --> Figma["src/theme/generated/figma-variables.json"]
  Build --> Fav["public/favicon.svg"]
  Lib --> Design["scripts/design-md/cli.ts (design:build)"]
  Design --> DesignMd["DESIGN.md front matter"]
```

- **Tier enforcement:** `scripts/tokens/validate.ts` verifies mode parity across themes and
  densities, requires every semantic/component/density token to contain at least one reference (a
  composite such as typography can mix references and literals; literal `number` tokens are exempt;
  the design rule is that these tiers reference a lower tier, so a rebrand edits primitives only), rejects orphan primitives, enforces WCAG contrast (`4.5:1` text, `7:1` in `hc`,
  `3:1` non-text), checks color-vision-deficiency (CVD) separability via CIEDE2000, validates
  sequential/diverging lightness ramps, and checks `tokens/format.json` with `d3-format` /
  `d3-time-format`.
- **Build outputs:** `pnpm run tokens:build` refuses to write if validation has errors. It emits CSS
  custom properties (`tokens.css`, including `[data-theme]`, `[data-density]`, system media queries,
  `prefers-reduced-motion`), typed JS token trees (`themes.ts`), chart
  engine themes (`engines.ts` for Vega-Lite, Flint, and Plotly), a one-way Figma Variables payload
  (`figma-variables.json`), and `public/favicon.svg`.
- **Runtime theming and Tailwind:** `ThemeProvider` (`src/theme/ThemeProvider.tsx`) sets
  `data-theme` and `data-density` on `<html>` and exposes resolved values via `useTheme()`. Theme
  precedence: `?theme=` URL query → saved `localStorage` choice from `ThemePicker` → system
  `prefers-contrast` / `prefers-color-scheme` → `light`. Density: `?density=` URL query →
  `comfortable`. The rule is in `src/theme/choice.ts`; a build also inlines it in `<head>`, so the
  first paint has the right theme. `theme` and `density` props on the provider override both (Storybook uses them). Tailwind v4
  (`src/theme/tailwind.css`) loads **utilities only** with no default theme or preflight
  ([ADR-003](adr/ADR-003-primitives-and-icons.md), Phase 5 amendment); components reference CSS
  variables directly, verified by `tests/unit/tailwind-classes.test.ts` and
  `pnpm run lint:no-raw-values` (`scripts/inventory/code-inventory.ts --check`).
- **`DESIGN.md` sync:** `scripts/design-md/cli.ts` generates `DESIGN.md` front matter from `tokens/`
  while preserving curated prose, verifies DTCG round-trip (`design:check`), runs `@google/design.md`
  linting plus section-order checks (`design:lint`), guards against regressions vs. `master`
  (`design:diff`), and gates `Do's and Don'ts` edits through `design:taste` on `taste/*` branches.

## 3. Catalog pipeline (`docs/lld/` → `catalog.json`)

Every reusable UI or BI component is defined by a low-level design file in `docs/lld/<id>.md`
(YAML front matter + body following `docs/lld/_template.md`) and, for React/D3 items, a companion
`docs/lld/<id>.props.ts` interface that `src/components/` imports directly and `tsc` checks.

```mermaid
flowchart LR
  Lld["docs/lld/<id>.md + <id>.props.ts"] --> Check["scripts/lld/check.ts (lld:check)"]
  Lld --> Cat["scripts/catalog/build.ts (catalog:build)"]
  Stories["src/stories/<level>/<id>.stories.tsx"] --> Cat
  Cat --> CatJson["catalog.json (34 items: 26 beta, 8 proposed)"]
  Cat --> PanelKinds["src/spec/generated/panel-kinds.ts"]
  Cat --> Tax["docs/taxonomy.md (generated block)"]
```

- **Two-ladder taxonomy:** `scripts/catalog/schema.ts` places every item on Frost's UI ladder
  (`atom`, `molecule`, `organism`, `template`) and SQLBI's BI ladder (`object`, `pattern`, `visual`,
  `page-template`, `report-template`, or `null` for UI-only chrome). `crossChecks()` in
  `scripts/catalog/build.ts` enforces downward-only composition (organisms may compose organisms).
- **Coverage gate:** `pnpm run catalog:build` fails unless every built (`beta` or `stable`) item has
  valid front matter, existing source/props/token/ADR links, and a story file
  named after the item id (`<id>.stories.tsx`, anywhere under `src/stories/`) whose `title` starts
  with a Storybook section (`Foundations`, `Atoms`, `Molecules`, `Organisms`, `Templates`, `Pages`
  or `BI Patterns`) followed by `/` and a name (`coverage()` in `scripts/catalog/build.ts`; 26 story files today, kept in `src/stories/<level>/` by convention).
- **Distribution:** none today. The `@factory` shadcn registry was removed (ADR-004 amendment,
  2026-12-23); components stay in `src/` until a second app arrives, then split into npm packages
  (`@factory/tokens`, `ui`, `panels`). `.github/workflows/pages.yml` publishes Storybook and
  `catalog.json` to GitHub Pages ([ADR-004](adr/ADR-004-catalog-distribution.md)).

## 4. Power BI importer (`scripts/powerbi/`)

The importer translates a single Power BI Project (`.pbip`, PBIR v2.0.0 + TMDL) page into a
validated Dashboard Factory spec, fixture data, and an import report (full design in
[`docs/powerbi-importer/lld.md`](powerbi-importer/lld.md)). An optional Python helper
(`scripts/powerbi/pbix_to_pbip.py`, requiring `pbixray`, excluded from `verify` and CI) pre-converts
`.pbix` files to `.pbip` folders and optional table CSVs.

1. **Read PBIR v2.0.0 (`read-pbip.ts`):** Resolves `<Name>.pbip` → `.Report` (`definition.pbir`
   v4.x; rejects PBIR-Legacy v1.0) and `.SemanticModel`. `--list-pages` lists the visible non-tooltip
   pages. `--page` selects any page by id or name; without it the importer takes the first visible
   non-tooltip page, or the first page when there is none. Reads `visual.json` projections, and strips invisible
   Unicode padding from Power BI titles.
2. **Parse TMDL & classify DAX (`parse-tmdl.ts`, `parse-dax.ts`):** Parses tables, columns, active
   relationships, and measures. Classifies DAX expressions into four buckets: `placeholder`
   (blank/SVG/color hacks → skipped), `simple` (`SUM`/`AVERAGE`/`MIN`/`MAX`/`COUNT`/`DISTINCTCOUNT`
   → mapped directly), `unit-scaled` (e.g. `DIVIDE(SUM(...), [_Denominator])` → unwrapped and logged
   as approximated), and `complex` (never executed; dropped when simpler measures exist on the
   visual, or bound to a traced synthetic placeholder column and flagged as approximated when all
   measures on a visual are complex).
3. **Map visuals, formats, slicers, and layout (`map-visuals.ts`, `map-format.ts`,
   `map-layout.ts`):** Maps visuals following ADR-002 (`card`/`cardVisual` → `kpi`,
   `tableEx`/`pivotTable` → `table`, line/area/column/bar/combo/scatter/donut/pie → `vega-lite`,
   `waterfallChart` → `flint`; skips decorative chrome, maps, and custom visuals). Maps slicers on
   tables connected to the primary fact table into `filters[]`, translates .NET format strings into
   `D3FormatString` + Flint `semantics`, and clusters canvas pixels into 12-column `LayoutRow[]`.
4. **Assemble data and emit (`build-dataset.ts`, `emit.ts`):** Builds one denormalized fixture by
   left-joining exported `--csv-dir` CSVs along TMDL relationships or generating deterministic
   `mulberry32` synthetic rows. Validates the spec and fixture through `checkSpecFile()` in a
   temporary folder first; only when that passes, and not with `--dry-run`, writes
   `dashboards/<id>.dashboard.yaml`, `public/data/<id>.json`, and
   `docs/powerbi-importer/reports/<id>.import-report.md` (Mapped / Approximated / Skipped tables).

_(Phase 3 forward direction: [ADR-006](adr/ADR-006-open-backend-and-semantic-interoperability.md)
and [`docs/factory/phase-3.md`](factory/phase-3.md) extend this into bidirectional **Apache Ossie**
conversion between open-source backends and **Power BI Semantic Models**, plus optional hosting
synergies with **Fabric Apps** and **Rayfin CLI** while keeping the core data backend open-source.)_

## 5. Factory loop (`briefs/` → `factory:run` → `factory-runs/`)

Phase 4 runs the `/new-dashboard` harness headlessly on committed briefs to regression-test
`.claude/` and collect per-renderer validation telemetry (full design in
[`docs/factory/phase-4.md`](factory/phase-4.md)):

```mermaid
flowchart LR
  Brief["briefs/<id>.brief.md"] --> Runner["scripts/factory/run-brief.ts (factory:run)"]
  Runner --> Claude["claude -p '/new-dashboard ...' (hooks + agents + skills)"]
  Claude --> Hook[".claude/hooks/post-edit.mjs (FACTORY_TELEMETRY)"]
  Hook --> Tel["validation.jsonl"]
  Claude --> Grade["Independent grading (CI=1: verify, e2e, alts, expect, Don'ts, protected paths, patch)"]
  Grade --> Out["factory-runs/<runId>/ (run.json, transcript, telemetry, patch, PNGs)"]
  Out --> Report["scripts/factory/report.ts (factory:report)"]
  GH[".github/workflows/factory.yml (manual, repeat 1-10)"] --> Collect["scripts/factory/collect.ts (factory:collect)"]
  Collect --> Report
```

- **Brief validation:** `briefs/<id>.brief.md` holds YAML front matter (`id`, `title`, `data`,
  optional `expect: { minPanels, kpis }`) and prose. `pnpm run factory:check` validates briefs
  inside `verify`; `factory:run` adds a `beforeRun` check requiring `dashboards/<id>.dashboard.yaml`
  not to exist yet.
- **Headless invocation:** `scripts/factory/run-brief.ts` snapshots the git working tree in a
  scratch index, then spawns `claude -p` (not `--bare`, so project hooks, agents, skills, and
  `CLAUDE.md` remain active) with `--output-format stream-json`, `--json-schema` (`RunReport`),
  `--permission-mode acceptEdits`, `--permission-prompts none`, `--allowedTools Agent,Skill`,
  `--disallowedTools "Bash(git push:*)"`, default model `claude-opus-5-5`, `--max-budget-usd 5`,
  `--max-turns 200`, and `FACTORY_TELEMETRY` set to `<runDir>/validation.jsonl`.
- **Independent grading and evidence:** After Claude exits, `run-brief.ts` grades with `CI=1`: CLI
  success, spec validation, `pnpm run verify`, Playwright panel rendering (`dashboards.spec.ts` with
  `--update-snapshots`), `chart-alternatives.spec.ts`, brief fidelity (`checkExpect`: title, data, panel count, KPI
  numbers), the DESIGN.md Don'ts that can be measured (`designDonts`: dual y-axes, a pie or donut
  with more than 5 slices), protected paths (`protectedChanges`), and `changes.patch` capture
  (binary git diff between pre- and post-run tree snapshots). All evidence lands under
  gitignored `factory-runs/<runId>/`.
- **CI workflow and reporting:** `.github/workflows/factory.yml` is manual `workflow_dispatch` only
  (inputs: `briefs`, `repeat` 1–10, `max_budget_usd`, `open_pr`). It runs `plan` → `run` (matrix of
  brief × attempt, max 3 parallel, pinned `@anthropic-ai/claude-code@2.1.339`, Playwright container
  with Inter, API-key leak scan before uploading 90-day artifacts). `report` and the optional `draft-pr`
  (applies `changes.patch` from the first passing run per brief) both follow the run matrix;
  `draft-pr` does not wait for `report`. `pnpm run factory:collect`
  downloads past CI artifacts into `factory-runs/collected/` via `gh`, and `pnpm run factory:report`
  produces Markdown tables (Runs, Setups, By brief with Wilson intervals, and Spec validation by
  renderer with cluster-robust Wilson intervals).

## 6. Key architectural decisions

| Decision area                   | Summary of choice                                                                                                                                                                                                                                                                                                                                                                                               | Source                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Token source of truth & sync    | DTCG 2025.10 JSON in `tokens/` (primitive → semantic → component + density); custom resolver (no Style Dictionary); one-way code → Figma payload (`figma-variables.json`); rebrand edits primitives only.                                                                                                                                                                                                       | [ADR-001](adr/ADR-001-token-source-of-truth.md)                      |
| Chart authoring layer           | `kpi`/`table` → `vega-lite` (default) → `flint`, then the two last resorts: `d3` (catalog escape hatch) and `plotly` (basic bundle only).                                                                                                                                                                                                                                                                       | [ADR-002](adr/ADR-002-chart-authoring-layer.md)                      |
| UI primitives, icons & Tailwind | Base UI (`@base-ui/react`), owned components (no shadcn); Lucide (`lucide-react`) behind the `Icon` atom; native `<select>` for filters; Phase 5 amendment makes Tailwind v4 utilities-only (no default theme/preflight).                                                                                                                                                                                       | [ADR-003](adr/ADR-003-primitives-and-icons.md)                       |
| Catalog distribution            | No distribution channel today: the `@factory` shadcn registry was removed (amendment, 2026-12-23). npm package split (`@factory/tokens`, `ui`, `panels`) when a second app arrives.                                                                                                                                                                                                                             | [ADR-004](adr/ADR-004-catalog-distribution.md)                       |
| Versioning & contribution       | Single SemVer version until package split; `proposed → beta → stable → deprecated` lifecycle; owner-approved LLDs; taste rules change via `design:taste` PRs.                                                                                                                                                                                                                                                   | [ADR-005](adr/ADR-005-versioning-and-contribution.md)                |
| Open backends, catalog & BI     | _(Proposed)_ **OpenMetadata** data catalog (MCP/REST) drives factory synthesis of open-source **Apache Ossie** semantic models (backed by **SQLite**, **DuckDB**, **PostgreSQL**, **GraphQL**) or **Power BI Semantic Models** (bidirectional via `apache/ossie-converters`, no Fabric lock-in), paired with **Storybook** to assemble YAML frontend specs, plus optional **Fabric Apps / Rayfin CLI** hosting. | [ADR-006](adr/ADR-006-open-backend-and-semantic-interoperability.md) |
| Cross-panel interactions        | Declarative `interactions[]` sharing `FilterState` with `filters[]`; v1 supports single-view Vega-Lite `interval` brushes paired with From/To inputs in `FilterBar`; source panel does not filter itself.                                                                                                                                                                                                       | [Interactions LLD](interactions/lld.md)                              |

## 7. Roadmap (not built yet)

The following items are documented on the roadmap or in ADRs, and are **not built** in the codebase
today:

- **Factory Phase 3 (not built):** **OpenMetadata** data catalog (`{OMURL}/mcp` + REST API) so the
  factory discovers schemas, lineage, and glossary terms and synthesizes its own semantic model —
  either an open-source **Apache Ossie** model over **SQLite**, **DuckDB**, **PostgreSQL**, or
  **GraphQL**, or a **Power BI Semantic Model** (convertible bidirectionally via
  `apache/ossie-converters` without Fabric lock-in) — then connects that model to **Storybook**
  (`http://localhost:6006/mcp` + `catalog.json`) to assemble the frontend via YAML spec; plus typed
  backend API (`DatasetQuery` pushdown), optional live Power BI Semantic Model adapter and
  **Fabric Apps / Rayfin CLI** integration seam, API contract validation (`checkSpecFile` in
  `scripts/lib/specs.ts` skips fixture loading and row checks for `source: 'api'` datasets), and a local metric catalog exposed over MCP
  ([`docs/factory/phase-3.md`](factory/phase-3.md),
  [ADR-006](adr/ADR-006-open-backend-and-semantic-interoperability.md)). _(Note: `DatasetSpec` in
  `src/spec/schema.ts` and `loadDataset()` in `src/data/useDatasets.ts` already include a
  `source: 'api'` / `endpoint` stub, but no backend server or `source: api` dashboard exists.)_
- **Design System Phase 7 host theming (not built):** `theme` pack and `useHostTheme()` adapter for
  embedded hosts (including **Microsoft Fabric Apps** built with **Rayfin CLI** and external
  portals). _(Only a placeholder `host` toolbar global setting `data-host` exists in
  `.storybook/preview.tsx`; nothing in `src/` consumes it.)_
- **Interactions v2 (not built):** Plotly brush sources and point (click-to-pick) selections (e.g.,
  on D3 `RankedBars`). `InteractionSpec` currently permits only `type: 'interval'` on `vega-lite`
  sources.
- **Factory Phase 4 benchmark runs & ADR-002 revisit (in progress, not run yet):** Briefs,
  `factory:run`, `FACTORY_TELEMETRY`, `factory.yml`, `factory:collect`, and `factory:report` are
  built, but no real runs have been collected into ADR-002 yet (~10 runs per brief planned) and
  PR-triggered factory runs are not enabled.
- **Deferred ADR items (not built):** Figma Variables sync and Code Connect ([ADR-001](adr/ADR-001-token-source-of-truth.md)),
  npm package split ([ADR-004](adr/ADR-004-catalog-distribution.md)),
  root `CHANGELOG.md` and Phase 8 deprecation/semver automation ([ADR-005](adr/ADR-005-versioning-and-contribution.md)).
