# 05 Catalog and components: detail report

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

Slice: `docs/lld/` (front matter, `_template.md`, `*.props.ts`), `scripts/catalog/{build,schema}.ts`, `scripts/lld/check.ts`, `scripts/registry/build.ts`, `src/components/{ui,panels}/`, `src/stories/`, `.storybook/`, `docs/taxonomy.md` generation, ADR-003/004/005. Repo at master 8806742, read-only. Proof scripts and their captured output are in `proofs/05_catalog/`.

## Verdict

The components themselves are good: small, token-driven, accessible beyond what axe checks, with the pure logic pulled out and unit-tested. The problems are in what the catalog promises to ship. The shadcn registry is the one channel to consumers (ADR-004), and right now it is unsafe to install. Seven items pin `react@19.3.1` as a devDependency, and installing one through shadcn moves the consumer's `react` out of `dependencies` (reproduced). Entry modules come from the loose `source` list, so small atoms ship whole renderer stacks. Every item also pulls in the app's global stylesheet. The sync machinery is mostly sound today, but it holds by convention, not by construction: the regex checks are latent hazards, and the catalog's registry-coverage check repeats a predicate.

## Findings

### 1. (high, correctness) Registry items list `react` as a pinned devDependency, so `shadcn add` moves the consumer's React to devDependencies

`scripts/registry/build.ts:148` keeps `react` out of an item's `dependencies`, but `:150-154` then adds every type-only package that appears in `package.json` to `devDependencies`, at a pinned version. With the automatic JSX runtime, many components import React for types only (`import type { ReactNode } from 'react'` in `docs/lld/button.props.ts:2`). So `react` lands in `devDependencies` as `react@19.3.1` (the closure test even asserts `typePackages` is `['react']`, `tests/unit/registry.test.ts:37`). In the generated registry this affects `badge`, `button`, `empty-state`, `icon`, `input`, `label` and `title-band`.

shadcn 4.23.0, the version pinned in `package.json:87`, installs devDependencies with `npm install --no-audit --no-fund -D -- <deps>` (`node_modules/@shadcn/registry/dist/chunk-SCY2QYAU.js`, function `W`). Its filter `g()` skips an already-installed package only when the dependency has **no** version specifier (`if(n&&!s.hasSpecifier&&a.has(s.name))continue`). Our specs are always pinned, so the install runs. I ran exactly that npm command in a scratch consumer whose `dependencies` hold `react`:

```
$ npm install --no-audit --no-fund --prefer-offline --package-lock-only -D -- react@19.3.1
npm warn idealTree Removing dependencies.react in favor of devDependencies.react
--- before {"dependencies": { "react": "^19.0.0", "zod": "^3.25.0" } }
--- after  {"dependencies":{"zod":"^3.25.0"},"devDependencies":{"react":"^19.3.1"}}
```

`npx shadcn add @factory/button` therefore leaves a consumer that loses React under `npm ci --omit=dev` or any production-only install. The same mechanism hurts runtime pins more quietly. `versionOf` (`build.ts:97-101`) strips `^`/`~`, so every dependency is pinned to an exact version (`d3@7.9.0`, `zod@3.25.76`, `@base-ui/react@1.9.0`, …). shadcn does not skip pinned specs, so a consumer already on another version is moved to ours, across majors (for example zod 4 to 3.25.76). The npm semantics there are asserted, not run.

Remedy: treat `react`/`react-dom` as peers and drop them from both lists. Emit bare package names, or the original `package.json` range, instead of exact pins, which matches shadcn's own convention of letting the consumer's installed version win. Add a registry unit test: no item lists `react` in any dependency array.

Certainty **4**. Proof: `proofs/05_catalog/consumer/` (package.before.json / package.json) plus the shadcn source excerpt above. The affected item list comes from `registry/registry.json` (node one-liner in the session).

### 2. (medium, structural) Registry entries are "every `source` file", and `PanelErrorBoundary` lives in the renderer switch, so small items ship whole engine stacks

`entriesFor` (`scripts/registry/build.ts:110-114`) treats every `.ts/.tsx` in an LLD's `source` as an entry module. `source` is a loose "files that implement or touch it" list, so consumers get dragged in:

- `select` lists `src/dashboard/FilterBar.tsx`, so `@factory/select` (a 29-line native `<select>`) ships 20 files and 6 npm deps (zod, d3, cva, Base UI, …). Its own component needs 2 files and 0 deps.
- `formatted-value` lists `src/renderers/KpiCard.tsx`: 22 files instead of 3. That also means the `@factory/format` boundary item (ADR-004 decision 3) ships a panels organism.
- `data-table` lists `src/renderers/PanelRenderer.tsx`: 47 files with `vega-embed`, `plotly.js-basic-dist-min` and `flint-chart`, against 20 for `data-table.tsx` alone.
- `panel-frame` is worse because the coupling is in the code, not the list. `src/components/panels/panel-frame.tsx:8` imports `PanelErrorBoundary` from `src/renderers/PanelRenderer.tsx:56`, a file that statically imports all six adapters. A molecule (the card chrome) depends on the renderer layer, and `@factory/panel-frame` ships 51 files and every chart engine.
- Even the honest closure is heavy. `data-table.tsx` has a type-only `import type { Row } from '../../data/transforms'`, local type imports still ship (`build.ts:83`), and `transforms.ts` pulls in `src/spec/schema.ts`. So a table ships the whole dashboard Zod schema.

Measured with the real `closure()`:

```
item                 shipped files/deps   own-component files/deps   own entry
data-table            47 / 10              20 /  7                 src/components/panels/data-table.tsx
                     extra deps: flint-chart, plotly.js-basic-dist-min, vega-embed
formatted-value       22 /  5               3 /  3                 src/components/ui/formatted-value.tsx
                     extra deps: lucide-react, zod
select                20 /  6               2 /  0                 src/components/ui/select.tsx
                     extra deps: @base-ui/react, class-variance-authority, clsx, d3, tailwind-merge, zod
(panel-frame: 51 files either way, because panel-frame.tsx itself imports PanelRenderer)
```

Code-judo:

1. Move `PanelErrorBoundary` into `panel-frame.tsx`, its only real owner (the doc comment there already calls it "an error boundary"). `PanelRenderer` goes back to being a switch.
2. Derive the entry as "the source file that imports `docs/lld/<id>.props`". Today that is exactly one file for 23 of 24 React items (checked), and `ENTRY_OVERRIDES` covers the rest. `ENTRY_OVERRIDES` then becomes the only escape hatch, and `source` can stay a loose list for humans.
3. Move `Row` (and other shared row types) to a dependency-free `src/data/row.ts`.

ADR-004's consequence ("organisms carry the spec runtime") is accepted for organisms. It does not cover atoms and molecules.

Certainty **4**. Proof: `proofs/05_catalog/registry-bloat.mts` → `registry-bloat.out`, `proofs/05_catalog/dt.mts`.

### 3. (medium, boundary) `@factory/theme` ships the app's global stylesheet, and half the catalog is styled by global classes rather than by the component

`THEME_FILES` (`scripts/registry/build.ts:38`) includes `src/styles.css`, and every item depends on `@factory/theme` (`:156`). That file is the app's page stylesheet (408 lines). It carries global resets (`*` box-sizing, `body { margin:0; font; background; color }`, `a { color: inherit; text-decoration: none }`, lines 6-20), app-page and Storybook-only rules (`.index`, `.foundations-*`, `.swatch*`, `.ramp`, `.token-table`, `.sb-canvas`), and generic class names (`.row`, `.panel`, `.kpi`, `.filter`, `.chip`). A consumer who adds `@factory/badge` gets all of it.

The cause is a split styling model. CLAUDE.md says components "style with Tailwind utilities that reference token variables only". Button, Input, Badge, Tooltip, Label, DataTable and the other component files do. But `FilterChip` (`filter-chip.tsx:10`, `className="chip"`), `Select` (`select.tsx:15`, `.filter select`), `NavCard`, `TitleBand`, `PanelFrame` (`.panel`, `.panel-head`) and the skeleton shapes are styled entirely in `src/styles.css`. Those components are not self-contained, so the stylesheet has to ship. It also defeats the LLD `tokens:` lists. When I compare each built React item's listed tokens with the `--vars` its component file references, 93 listed tokens are unused in the component (for example all 23 `chip.*` tokens for filter-chip and all 17 for select), because they are consumed in `styles.css`. Only `--space-stack-2xs` in `panel-frame.tsx:43` is used but not listed.

Remedy: move the component rules for `.chip`, `.filter select/input`, `.panel*`, `.nav-card`, `.dashboard-header` and `.skeleton-*` into the components as token utilities, the same way Button is written. Then split `styles.css` into a shippable `base.css` (or none) and an app-only stylesheet that stays out of `THEME_FILES`.

Certainty **2** for the consumer collision (read, not installed). Certainty **4** for the token-list mismatch: `proofs/05_catalog/lld-token-drift.mts` → `lld-token-drift.out`.

### 4. (medium-low, missed code-judo) The catalog↔registry "cycle" is a one-way order dependency, and its check repeats a predicate

The prompt's lead says `catalog:build` reads `registry.json` while `registry:build` reads the catalog. Half of that is wrong. `registry:build` never reads `catalog.json`: it calls `loadItems()` (`scripts/registry/build.ts:172`), which parses the LLDs and runs `crossChecks` without coverage. So the dependency runs one way, registry before catalog, through the generated file read at `scripts/catalog/build.ts:173-180`. What that read buys is nothing. `coverageErrors` reports "built but not in registry.json" for `status ∈ {beta, stable}` (`catalog/build.ts:208`), and `buildRegistry` includes exactly `status ∈ {beta, stable}` (`registry/build.ts:123`). The registry half of the coverage check can only fail when `registry.json` is stale, which `registry:build --check` already reports in the same `verify` run. The only effect of the file read is the ordering trap documented in the model's Gotcha 3. I confirmed the predicate identity with the real functions: `registry items == built items (same predicate, build.ts:208 vs registry/build.ts:123): true`.

Code-judo: put `isBuilt = (i) => i.status === 'beta' || i.status === 'stable'` in `scripts/catalog/schema.ts`, set `registry: isBuilt(i) ? {name, url} : null` in `coverage()`, and delete the `registry.json` read and the registry half of `coverageErrors`. The order dependency disappears and nothing is lost. Story coverage is the half that does real work.

Certainty **4** for the predicate identity (`lld-token-drift.out`, last line). Certainty **3** for "can only fail when stale" (walked).

### 5. (low-medium, boundary) Regex stand-ins for parsers: import closure and `dataContract`

Both leads are confirmed against the code.

**Import closure** (`scripts/registry/build.ts:45-54`). I ran the real `importsOf` on sample strings. It returns `[]` for a side-effect import (`import './panel.css'`), TS `import x = require('./legacy')`, `import.meta.glob(...)`, `new URL('./worker.ts', import.meta.url)` and a template-literal dynamic import. It invents a dependency from an import written in a comment or a string literal. The invented case fails loud later, because `versionOf` throws. The missed cases are silent. Run on a real on-disk entry (`proofs/05_catalog/fixture/widget.tsx`, which does `import './widget.css'`), `closure()` returns `["dep.ts","widget.tsx"]` and `widget.css shipped? false`. Today this is latent. I compared `importsOf` with TypeScript's own `ts.preProcessFile` on every `.ts/.tsx` the registry ships, and found `74 shipped .ts/.tsx files, 0 with a different import set`. Note that `src/dashboard/registry.ts:4` (`import.meta.glob`) is already in the tree and is one `source` entry away from shipping silently broken.

**`dataContract`** (`scripts/catalog/build.ts:122-130`) is `new RegExp('export (const|type|interface) ${name}\\b')` over the file text. On a synthetic contract file it accepts `#Ghost` (the export exists only in a comment) and rejects two real exports, `export { Hidden }` and `export function Built`. It also accepts `#OnlyAType`, a type alias, even though the field is documented as "the Zod schema for bound data" (`scripts/catalog/schema.ts:95`). All six current contracts point at real `export const … = z…` schemas (checked), so nothing is wrong today.

Remedy, deleting both regexes: use `ts.preProcessFile` (TypeScript is already a dependency, and `tests/unit/tailwind-classes.test.ts` already uses the compiler API), plus a one-line AST check for `import type`. For `dataContract`, `await import(path)` and assert `mod[name] instanceof z.ZodType`. `catalog:build` already runs under tsx, so this checks the real contract instead of its spelling.

Certainty **4**. Proof: `proofs/05_catalog/sync-regex.mts` → `sync-regex.out`.

### 6. (low, modularity) Duplicate form-control systems and near-duplicate helpers

The `Input` atom (Base UI, `--input-*` tokens) and the `Field` molecule have **zero** importers outside stories. The one real text input in the app, `RangeFilter` in `src/dashboard/FilterBar.tsx:161-175`, hand-rolls `<label className="filter-range"><input>`, styled by `.filter input` in `styles.css` with the `--chip-*` tokens. `FilterChip` is a raw `<button className="chip">` rather than the Button atom or a Base UI Toggle. So the catalog has two input looks and two button implementations, and the polished atoms are the ones the product does not use. There are also smaller duplicates. `present` (`sparkline.tsx:13`) re-implements `isPresent` (`formatted-value.tsx:9`). The blank test `v === null || v === undefined || v === ''` appears three times in `data-table.tsx` (`:25`, `:51`, `:66`).

Remedy: build `RangeFilter` from `Field` + `Input`, make `FilterChip` a `Button` variant with `aria-pressed` (or Base UI Toggle), and reuse `isPresent`.

Certainty **2-3** (importer counts by grep; read).

### 7. (low, tests) Stories that only prove "something rendered"

Most stories are good. `Field`, `FilterBar`, `Tooltip` and `ChartPanel` have play functions that would fail on real defects. The weak ones assert presence, not behaviour:

- **Weakest: `Molecules/Legend` `SymbolsOnTop`** (`src/stories/molecules/legend.stories.tsx:41-45`). Its only assertion is that `canvasElement.querySelector('svg')` is not null. The catalog item it covers is the legend, but no legend element, label, position or orient is checked, so removing the legend config from `engines.ts` would still pass. `GradientBeside` has no play at all. `Molecules/Axis` `VegaLite` (`axis.stories.tsx:37-40`) is the same "an svg exists" check, and `Plotly` has none.
- `Organisms/RankedBars` `ByProduct` counts `svg rect` = 4 but checks neither order nor labels. The other three stories are render-only.
- `Organisms/DataTable` `SortsByKeyboard` asserts `aria-sort` flips but never that rows reorder, and `MissingValues` (blanks last) is render-only. The ordering is unit-tested (`tests/unit/components.test.ts:39-70`), so the gap is the wiring.
- `Atoms/Badge` `AllTones` checks that the text is visible, not that each tone gets its dot class. `Atoms/DeltaIndicator` `DownIsGood` has no play (the tone mapping is unit-tested).

Remedy, for legend and axis: assert the engine output (`.role-legend` with the expected labels; axis tick labels present) instead of `svg`.

Certainty **3** (walked: none of the named plays inspects what it claims to cover). Not mutation-tested, because running `test:stories` against a modified component would mean editing the repo.

### 8. (low, legibility/file size) `scripts/catalog/build.ts` does three jobs, and `verify` loads the catalog three times

`build.ts` (375 lines) loads and validates (`loadItems`, `crossChecks`, token tiers), measures coverage (filesystem walk plus a story-title regex at `:184`), and emits three artefacts (`catalog.json`, `panel-kinds.ts`, and the taxonomy block spliced into hand-written markdown at `:338-350`). It is well sectioned and below any size alarm, but it is also the library that `lld:check` (`scripts/lld/check.ts:184`) and `registry/build.ts:18` import. So "the LLD checker" is mostly `build.ts`, and `verify` runs `loadItems()` (with `resolveSet` token resolution) three times in sequence: `lld:check`, `catalog:build --check`, `registry:build --check`.

Remedy:

1. Split `catalog/load.ts` (load, validate, coverage) from `catalog/build.ts` (emitters).
2. Fold `sectionErrors` into `loadItems` so one function returns every LLD error. Keep `lld:check` as the fast hook entry point, but drop it from `verify`, because `catalog:build --check` would cover it.
3. Two front matter fields are fully determined by the id and can be deleted rather than validated. `registryItem` must equal `@factory/<id>` (`schema.ts:159`), and `props` must be `./<id>.props.ts` or null (`:161`), which makes it a boolean.

A small robustness note: the taxonomy splice uses `split(BEGIN)` and keeps two parts, so a duplicated begin marker would silently drop text (`:340`).

Certainty **2** (read).

### 9. (low, tests) The Tailwind dead-class unit test has blind spots

`tests/unit/tailwind-classes.test.ts` is the right idea: it compiles with the real theme-less setup and compares against full Tailwind. But it scans only `.tsx` (`:17`), only plain string literals, not template-literal pieces (`:23`), and only words that contain `-`, `:` or `[` (`:24`). Run through `candidatesToCss`, `rounded`, `shadow`, `blur` and `drop-shadow` generate nothing in our setup, and the test would never see them. My wider scan found none of these forms in the tree today, so the gap is latent.

Remedy: drop the `/[-:[]/` prefilter (the full-vs-ours comparison already rejects prose) and include `.ts` and template pieces.

Certainty **4**. Proof: `proofs/05_catalog/tw-blindspot.mts` → `tw-blindspot.out`.

## Checked and cleared

- **Dead Tailwind classes (Q2).** My scan covered every string literal and template piece in `src/components`, `src/stories`, `src/dashboard` and `src/renderers` (771 words, 209 that generate CSS in either setup), with no hyphen prefilter. None generates in full Tailwind and dies in ours. The non-token utilities in use (`w-full`, `size-full`, `rounded-full`, `w-1/2`…`w-2/3`, `max-w-full`, `inset-[0]`, layout keywords) all generate. Every `--var` a generating utility references exists in `tokens.css`/`styles.css` (the model's Gotcha 12 is clean today). Proof: `tailwind-classes.mts` → `tailwind-classes.out`.
- **`tabular-nums!` (Q2).** Every number a component prints goes through `FormattedValue` (`formatted-value.tsx:15`) or `DeltaIndicator` (`delta-indicator.tsx:43`), and both put `tabular-nums!` on the element that carries the font shorthand. The 14 font-shorthand elements without it (list in `tailwind-classes.out`, section D) hold text (labels, tooltips, badges, help, error, empty states) or wrap a `FormattedValue` (`kpi-value.tsx:42`, the `<table>` at `data-table.tsx:111`). One cosmetic exception: the "Show all 10,000 rows" button text is not tabular.
- **`cn` merge.** On the real class lists of badge, button (all variants), input, formatted-value and the table header, `tailwind-merge` drops nothing except the intended `size: sm` padding override (`cn-merge.out`). `border-(length:…)` and `border-(color:…)` coexist correctly.
- **Props interfaces.** 23 of 24 built React items have their component file import the type from `docs/lld/<id>.props.ts`. `ranked-bars.props.ts` re-exports from `charts.ts` by design, because Node validation needs the Zod schema without React. Props are in sync by construction wherever a component imports them, and `typecheck` covers `docs/lld`.
- **Base UI + cva (Q3).** `button.tsx` is a clean Base UI + cva component with only 3×2 variants. `loading` keeps focus (`focusableWhenDisabled`) and sets `aria-busy`. Input and Tooltip use Base UI correctly. There is no variant explosion anywhere.
- **Accessibility beyond axe (Q3).** `Field` wires id, `aria-describedby` order, `aria-invalid` and `aria-required`, and keeps a live region present before the error arrives. `DeltaIndicator` speaks words, not glyphs. The `ChartPanel` Table toggle has `aria-pressed` and a name that starts with its visible text. `DataTable` follows the APG sortable-table pattern with a focusable scroll region. `Tooltip` keeps its popup mounted so `aria-describedby` always resolves. `Sparkline` and the chart wrapper are `role="img"`. No interactive engine chrome sits inside the `role="img"` wrapper (`displayModeBar: false` at `PlotlyChart.tsx:47`, `actions: false` at `VegaView.tsx:89`). `useTheme` falls back to light without a provider (`ThemeProvider.tsx:93`), so registry consumers don't crash.
- **Pure logic tests.** `computeDeltas`, `deltaTone`, `sortRows`, sparkline geometry/decimation/description and `fieldIds` are all unit-tested (`tests/unit/components.test.ts`).
- **Gates pass.** `lld:check` (34 items), `catalog:build --check`, `registry:build --check`, and `vitest` on `registry`/`tailwind-classes`/`catalog` (24 tests) all pass.
- **No import cycle** through `panel-frame → PanelRenderer` (no adapter imports `panel-frame` or `chart-panel`).

## Slice questions

1. **In sync by construction, or by care?** It is mixed. The props interfaces are in sync by construction, because components import them and `typecheck` covers `docs/lld`. Story coverage is checked by file name and title regex only (`build.ts:183-184`); nothing checks that the story renders the item, and the legend/axis stories render a `PanelFrame`. The LLD `tokens:` lists are not checked against usage at all. They over-list by 93 tokens, mostly because those tokens are used in `styles.css` (finding 3). Against the three specific claims:
   - **"Circular":** partly wrong. `registry:build` reads LLDs through `loadItems`, not `catalog.json`. There is a one-way order dependency, registry then catalog, and the check behind it is a duplicated predicate (finding 4).
   - **Closure by regex:** confirmed. It misses side-effect, glob, `require`, `new URL` and template imports, and the concrete slip is a CSS side-effect import that is not shipped. Today there are no mismatches across 74 shipped files (finding 5).
   - **`dataContract` as text:** confirmed. It accepts a comment-only "export" and rejects `export {}` and `export function` (finding 5).
2. **Tailwind.** The script is `proofs/05_catalog/tailwind-classes.mts`, run against the real `src/theme/tailwind.css` via `@tailwindcss/node`. Classes that generate nothing here: `p-3`, `text-sm`, `m-0`, `top-0`, `gap-2`, `rounded-md`, `inset-0`, `font-bold`, `rounded`, `shadow`, `blur`, `drop-shadow`. Classes that do generate: `w-full`, `size-full`, `rounded-full`, fractions, `z-10`, `leading-none`, `border`, `container`. None of the dead ones is used in the tree. Every numeric font shorthand has `tabular-nums!`, via `FormattedValue`/`DeltaIndicator`. The existing unit test misses hyphen-less words (finding 9).
3. **Component quality.** Base UI + cva is used well where it is used (Button, Input, Tooltip). There is no variant explosion and no props passed through untouched in a harmful way; `kind` goes to `PanelFrame` only as `data-kind`, a test hook. The duplication is the real issue: there are two form-control systems, and the polished `Input` and `Field` are unused by the app (finding 6). There is also a layering leak, with `PanelErrorBoundary` living in the renderer switch (finding 2). Accessibility basics beyond axe are solid (cleared list).
4. **Stories.** Most exercise behaviour. The weakest is `Molecules/Legend` `SymbolsOnTop`, whose only assertion is "an `<svg>` exists". Then come `Molecules/Axis`, `Organisms/RankedBars`, and the `DataTable` sort story, which checks `aria-sort` but not row order (finding 7).
5. **Is the registry usable?** Not safely. End to end for `@factory/button`: the files (`button.props.ts`, `button.tsx`, `src/lib/cn.ts`) match its real imports, and its relative imports resolve under `~/factory/<repo path>`. But its `devDependencies: ["react@19.3.1"]` moves the consumer's React to devDependencies on install (reproduced, finding 1). Its theme dependency drags in the app's global CSS (finding 3). Other items over-ship whole engine stacks (finding 2). Token CSS is listed (`tokens.css`, `tailwind.css`, `styles.css` in `@factory/theme`), so nothing needed is missing; the problem is what ships in excess. ADR-004's `registry:lib` type for the format module is never emitted (formatted-value ships as `registry:ui`), a small ADR/code drift.
6. **`build.ts` and the LLD checker.** Yes, one script validates, generates two artefacts, and rewrites a hand-written markdown block, and the "LLD checker" is a thin wrapper over it. At 375 lines this is cohesion debt, not a crisis. The worthwhile moves are the load/emit split, folding the section check into `loadItems`, deleting the derived `registryItem`/`props` fields, and deleting the registry-coverage read (findings 4 and 8).

## Not covered

- `src/components/d3/*` beyond `ranked-bars` registry/catalog wiring, and `src/dashboard/DashboardView.tsx` internals (the dashboard-template source), which belong to the runtime slice.
- ADR-005 (versioning) was skimmed only. I did not check whether `status` transitions follow it.
- I did not run `npx shadcn build`/`add` end to end (it writes `public/r`). The consumer hazard was reproduced with the exact npm command shadcn issues, not through shadcn itself.
- I did not mutation-test the stories (that would need repo edits).
