# Slice 08: Tests (unit, e2e, fixtures, configs, story-test mechanism)

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

Reviewer scope: `tests/unit/` (13 files, 199 tests), `tests/e2e/` (4 specs, 14 baselines), `tests/fixtures/` (146 files), `vite.config.ts` test projects, `playwright.config.ts`, `.storybook/` as the `test:stories` mechanism. Master @ 8806742. Proofs: `proofs/08_tests/`.

## Verdict

The unit suite is better than most: no mocks, no snapshots, real Vega/Vega-Lite dataflow in `chart-data.test.ts`, independent expectations (fixture totals, hand-computed brush sums), and validator tests that assert specific negative messages. A control mutant on `applyFilters` is killed at once. The weak spots are at the edges. The Power BI goldens never look at the data the importer produces, so two data-corrupting mutants pass all 13 importer tests. A few pure helpers have untested branches that real data reaches. One catalog test passes for a reason unrelated to its name. The e2e layer gives a Linux developer no usable signal: the local failures are font drift, not a regression, and the agent commands tell Claude to run `--update-snapshots` on the host anyway, which would overwrite the CI baselines.

## Findings

### 1. The agent commands overwrite every committed Linux baseline with host renders (high, structural)

`.claude/commands/new-dashboard.md:16` and `.claude/commands/add-panel.md:14` tell the agent to run `npm run test:e2e -- --update-snapshots` with no `-g <dashboard>` filter. `.claude/agents/chart-builder.md:41-45` says the same in prose. The only caveat they give is about macOS writing gitignored `*-darwin.png`. On a Linux host the snapshot names are the committed `*-chromium-linux.png` files (`.gitignore:6` ignores only darwin).

This machine shows what happens next. Inter is not installed (`fc-match 'Inter:weight=semibold'` prints `DejaVu Sans`), so every text pixel differs (finding 3). Playwright 1.64's `--update-snapshots` rewrites every snapshot that differs, so all 14 baselines would be replaced with DejaVu renders.

`guard-paths.mjs:19` blocks the snapshot directory only for the Edit/Write tools, not for a Bash-run Playwright. `stop-verify` does not run e2e. The `visual-baselines` skill says the opposite of the commands ("never from the host", "never `--update-snapshots` across all dashboards"). The skill is guidance; the commands are what `/new-dashboard` executes.

CI would then fail against Inter renders, so the bad baselines are caught, but only after a round trip. The tempting "fix" is to regenerate again. This is also the answer to slice question 5 for screenshots.

**Remedy:** make the commands defer to the skill. Use `-g '(^| )<id> renders every panel$'`, exactly as `scripts/factory/run-brief.ts:198-203` already does, and run it in the container or not at all. Better still, have `playwright.config.ts` refuse `--update-snapshots` outside the pinned image, for example by failing in a global setup when `fc-match -f '%{family[0]}' Inter` is not `Inter`.

**Certainty:** level 3. I walked the command text, the gitignore, the guard regex and the local font resolution. I did not run the update (the brief forbids it).

### 2. The Power BI golden tests never check the data, so wrong joins and wrong values pass (high, correctness of the test)

`tests/unit/powerbi-golden.test.ts:30-41` checks four things:

- `validationErrors` is empty;
- `specPath` is defined;
- `checkSpecFile` passes, which checks only that fixture row 0 has every declared field;
- the spec YAML and report Markdown are byte-equal to the goldens.

The fixture JSON the importer writes (`scripts/powerbi/emit.ts:180`) is never compared, and the report holds only a row count. Two mutants of `scripts/powerbi/build-dataset.ts`, applied to copies, both survive all 13 importer tests (golden plus importer).

The first makes the dimension lookup never match (`dim.lookup.get(key + '\u0000')`). Every joined column then silently falls back to synthetic values: dates become `2025-01-01` and segments are drawn from a pool. That is the silent fallback at `build-dataset.ts:264-270`.

The second zeroes every quantitative fact value.

In both cases the spec and the report stay byte-identical:

```
real row 0:         {"revenue":2362.08,"start_of_month":"2023-12-01","segment":"Managed Cloud Services",...}
join-mutant row 0:  {"revenue":2362.08,"start_of_month":"2025-01-01","segment":"Enterprise",...}
zero-mutant row 0:  {"revenue":0,"start_of_month":"2023-12-01",...}
columns that differ, join mutant: [ 'start_of_month', 'segment', 'year_text', 'business_line' ]
spec YAML identical (join, zero): true true
report identical (join, zero):    true true
### powerbi-join-never-matches   SURVIVED  Tests 13 passed (13)
### powerbi-fact-values-zeroed   SURVIVED  Tests 13 passed (13)
```

This matters because the CSV hydration path is the only part of the importer that turns a customer's real numbers into a dashboard.

**Remedy:** for the one CSV-backed case (`fp-scenario-v2`), assert a few independent facts computed from the CSVs by hand: the revenue sum, the distinct `segment` values, the min and max `start_of_month`. A full JSON golden of 1,874 rows would not be reviewable. Separately (importer slice), a join miss should be counted in the report rather than silently filled.

**Certainty:** level 4. Proofs: `proofs/08_tests/mutate.mjs` (mutants `powerbi-*`), `effect.ts`, `mutate.out`, `effect.out`.

### 3. Local e2e failures are font drift, and the per-panel loop hides most of them (medium, structural)

**Slice question 1.** The diffs are not a rendering regression.

In `test-results/*/…-diff.png` every glyph is outlined and nothing else changes. The values are identical (`$3,496,113`, `7,720.39 ↓ −23.59 ↓ −0.30%`) and only the typeface differs. Expected is Inter, narrower. Actual is DejaVu Sans, wider, so the 1969 vs 1970 page height on Foundations is text reflow.

Everything else matches:

- **Chromium:** the same build on both sides. The lockfile pins `playwright` 1.64.1, `.github/workflows/ci.yml:23` uses `mcr.microsoft.com/playwright:v1.64.1-noble`, and the local run used `chromium_headless_shell-1248` for 1.64.1.
- **Device scale:** the same, the Desktop Chrome preset (DPR 1) with the same viewport.

CI installs `fonts-inter` and asserts `fc-match` resolves it (`ci.yml:44-49`). This host has no Inter.

The result also undercounts. `tests/e2e/dashboards.spec.ts:36-40` runs a plain `await expect(...).toHaveScreenshot` inside a loop, so the first mismatching panel throws and the remaining panels and the full page are never compared. Only one `-actual.png` exists per failing test (`revenue_total`, `close`). On a normal Linux machine without Inter, a developer should expect every text-bearing screenshot to fail: 12 of 12 panel baselines, both full pages, and Foundations.

Tolerance (`maxDiffPixels: 0`, `threshold: 0.05`, `playwright.config.ts:12`) is sensible for the stated model: compare only inside the pinned container, where rendering is deterministic. It is not sensible as a local signal, and nothing stops a local run from looking authoritative.

**Remedy:**

- Use `expect.soft` in the panel loop so a run reports every changed panel.
- Add an `npm run test:e2e:docker` script that wraps the documented `docker run` line from the visual-baselines skill.
- Have the config skip pixel assertions, with an explicit message, when Inter is not the resolved font. The render, console and alternative checks still run.

`package.json:67` pins `@playwright/test` as `^1.64.1`. `npm ci` honours the lock, and a drift fails loudly in CI ("executable doesn't exist"), so that is low risk.

**Certainty:** level 4. I viewed the actual, expected and diff images, ran `fc-match`, read the lock and the CI image tag, and read the artifacts in `test-results/`.

### 4. `catalog.test.ts:117` tests nothing it names (medium)

"rejects a proposed organism as a kind until it is built" sets `kind: data-table` on the vega-lite `trend` panel and matches `/kind/`. But `data-table` is now built (`beta`, in `PANEL_KINDS`). The only error produced is the renderer mismatch, already covered by `catalog.test.ts:111` and `components.test.ts:113`:

```
errors the test matches with /kind/: [ 'panels.trend.kind: kind "data-table" renders with table, not "vega-lite"' ]
errors for a genuinely proposed organism "app-header": [ "...Invalid enum value. Expected 'chart-panel' | 'data-table' | 'kpi-card', received 'app-header'" ]
```

Take the defect "a proposed organism is admitted as a panel kind", for example if `PANEL_KINDS` stopped filtering on status. The test cannot detect it: it never uses a proposed organism, and its `/kind/` pattern matches any error mentioning the word.

**Remedy:** use a proposed organism id (today `app-header` or `sidebar`, read from `catalog.json` rather than hard-coded) and match `/Invalid enum value.*received 'app-header'/`. Drop the third copy of the renderer-mismatch test. `catalog.test.ts:123` (`/kind/` for a missing kind) has the same loose pattern; match `/kind: Required/`.

**Certainty:** level 4 (`proofs/08_tests/vacuous-kind.ts`, `vacuous-kind.out`).

### 5. Untested branches in `transforms.ts` that real data reaches (medium)

The `transforms.test.ts` suite kills an off-by-one on interval bounds (control mutant). Three mutants of `src/data/transforms.ts` survive all 80 tests in `transforms`, `chart-data` and `flint`:

| Mutant                                         | Site       | Real vs mutant output                               |
| ---------------------------------------------- | ---------- | --------------------------------------------------- |
| Drop the non-finite filter in `aggregate`      | `:197`     | sum of `[10, 'n/a', 5]` = 15 vs `NaN`               |
| `distinctValues` sorted lexically              | `:187-189` | filter options `['2','9','10']` vs `['10','2','9']` |
| Quantitative `formatInterval` without grouping | `:155`     | `1,234,567 – 2,345,678` vs `1234567 – 2345678`      |

The first matters most. `KpiCard.tsx:12` passes `aggregate` straight to the displayed value, so a single blank or text cell in an `api` dataset would turn a KPI into "no data". No test pins that contract. The `trendSeries` test feeds only groups that are wholly numeric or wholly non-numeric, so it cannot tell.

**Remedy:** three one-line cases in `transforms.test.ts`:

- `aggregate([{v:10},{v:'n/a'},{v:5}],'v','sum') === 15`;
- `distinctValues` over `['10','9','2']`;
- `formatInterval` for a quantitative field.

**Certainty:** level 4 (`proofs/08_tests/mutate.mjs`, mutants `aggregate-no-finite-filter`, `distinct-values-lexical`, `format-interval-quantitative`; `mutate.out`, `effect.out`).

### 6. KPI numbers are checked by pixels only; one story asserts its own decorator (medium)

`src/stories/organisms/kpi-card.stories.tsx:32-35` (`Sum`) asserts `getByRole('region', { name: 'Revenue' })`. That region is the `<section aria-labelledby>` rendered by the story's own `PanelFrame` decorator (`panel-frame.tsx:26-31`), not by `KpiCard`. `KpiCard` could render nothing, or `NaN`, and the test would still pass. `WithComparison` has no play function at all.

In e2e, the "drew something" check for KPIs is `.kpi-value` visible (`dashboards.spec.ts:25-29`, `themes.spec.ts:26-30`). `KpiCard.tsx:20,29` always renders that element, whatever the value.

So the composed path (aggregate → format → text) for `orders_total`, `products_active` and the three sp500 KPIs is checked only by screenshot. The exception is `revenue_total`, whose text `interactions.spec.ts:24` asserts. The pixel check gives no signal locally (finding 3), and none at all for dark and hc themes, which have no baselines by design.

**Remedy:** in `Sum`, assert the formatted text, for example `getByText('$3,496,113')` from the story's own deterministic `salesRows`. In `dashboards.spec.ts`, assert `.kpi-value` does not contain `no data` or `NaN`.

**Certainty:** level 3. I read the story, the decorator and `KpiCard`. I did not run a story mutant, because the browser-project harness writes into the repo cache.

### 7. The highest-risk untested modules (medium; computed map below)

`proofs/08_tests/coverage-map.mjs` walks static runtime imports from every unit test (output in `coverage-map.out`). Of 89 non-generated modules under `src/` and `scripts/`, 36 are imported directly by a unit test, 11 are reached only transitively, and 42 are not reached at all. Slice question 2 has the full list and the ranking.

Three gaps stand out:

- **`scripts/powerbi/map-visuals.ts`:** 1,125 lines and over the 1k-line bar. It is reached only through the four goldens, although `docs/powerbi-importer/lld.md` §6.1 lists "`map-visuals`: every supported `visualType` + skipped … visuals" under unit tests. That test does not exist.
- **`scripts/inventory/code-inventory.ts`:** 360 lines, the `lint:no-raw-values` gate. It is only ever observed passing. No test feeds it a raw hex or px and expects a finding, so a regex regression would turn the gate silently green.
- **`src/data/useDatasets.ts`:** the only `api` dataset loader. Nothing serves an endpoint, and validation skips `api`.

**Certainty:** level 4 for the map (script output); level 2 for the risk of each module (unverified).

### 8. Unit tests that repeat a `verify` step buy nothing in `verify` (low)

Four unit tests rerun, on the same inputs, a check that `verify` already runs as its own step:

- `spec.test.ts:24-28` runs `checkSpecFile` on every dashboard, which is `spec:validate`;
- `registry.test.ts:62-65` ("every built item has a story and a registry entry") is the `catalog:build --check` coverage;
- `design-md.test.ts:11-17` (lint clean, front matter current) is `design:lint` and `design:check`;
- `tokens.test.ts:64-66` ("passes every validator") is `tokens:validate`.

The kind↔renderer rule is asserted three times (finding 4). Together they cost about 2 s of the roughly 6 s unit run (design-md alone is 3.0 s, `proofs/08_tests/unit-timings.json`). They detect nothing extra when run under `verify`. Their only value is in `npm run test:watch`.

Leaving them is defensible. Deleting `spec.test.ts:24-28` and the two design-md checks is the cleaner cut.

**Certainty:** level 4 (timings from a JSON reporter run; step list from `package.json:45`).

### 9. Frozen incidental constants and a one-sided contract test (low)

Several tests pin values with no user-facing contract behind them:

- `flint.test.ts:153-158` pins `{ step: 56 }` and `{ step: 51 }`. 56 is Flint 1.0.1's default band step, so a Flint upgrade fails the test with no defect.
- `chart-data.test.ts:84,93,108` pin row counts (68, 16, 1904) to the current fixtures. This is fine as characterization, but `data:fixtures` regeneration breaks it.

`factory.test.ts:150-153` checks that `COMPILE_SKIPPED` contains "compile checks did not run". It never reads `.claude/hooks/post-edit.mjs:89`, the consumer that greps for that literal. If the hook's string changes, the test stays green while telemetry's `complete` flag breaks.

**Remedy:** assert the relation (step decreases by `trim / bands`, clamped at `MIN_BAND_STEP`) instead of the literal. For the hook, import the phrase from one place, or read `post-edit.mjs` in the test.

**Certainty:** level 2 (read only; unverified).

## Checked and cleared

- **`transforms.test.ts`:** strong behavioural tests. Period maths, week splits at 1 January, brush↔interval round-trip, and announcements are asserted on exact values. The control mutant (exclusive upper bound) is killed by two tests.
- **`chart-data.test.ts`:** runs the real Vega-Lite compiler and Vega dataflow, and compares plotted totals to an independent fixture sum. This is the right way to test a text alternative. For the plotly scatter, `aggregate` is not on the plotted path (no `aggregate` on that trace), so the expectation does not confirm itself.
- **`tokens.test.ts`:** negative cases go through real validators on copied token trees (contrast, CVD, ramp, broken reference, orphan, rebrand).
- **`factory.test.ts`:** pure-function tests with fixture transcripts, and Wilson bounds checked against known values.
- **No mocks, no `vi.fn`, no snapshot matchers** anywhere in `tests/unit`. The only `toBeDefined` is followed by a stronger check (`powerbi-golden.test.ts:31` then `checkSpecFile`).
- **`interactions.spec.ts`:** asserts a hand-computed, independent value (`$483,168` for 3 to 10 May) plus brush width. This is the best e2e test in the suite.
- **Determinism:** the full unit suite passes under `TZ=UTC`, `Pacific/Kiritimati`, `America/Los_Angeles` and `Asia/Kolkata`, and under `LC_ALL=de_DE.UTF-8` (199/199 each). There is no `Date.now`, `Math.random` or network in tests or in the code they reach. Fixtures and story data are seeded or static.
- **Story mechanism:** `vite.config.ts:44-57` runs every story in headless Chromium with `a11y: { test: 'error' }` (`.storybook/preview.tsx:38`), so axe violations fail. Pre-bundling the lazy engines (`vite.config.ts:16-33`) addresses mid-run re-optimise reloads.
- **CI e2e setup:** `forbidOnly` in CI, no retries (a flake fails loudly), and the container tag equals the lockfile version.

## Slice questions

**1. e2e failures: regression or drift?** Drift, specifically fonts: Inter in the CI container versus DejaVu Sans fallback on this host. The Chromium build (1.64.1 / headless-shell 1248) and device scale are identical. The expected images were produced in `mcr.microsoft.com/playwright:v1.64.1-noble` with `fonts-inter`; commit messages such as "Baselines: … (from CI run 45300082499)" show they are taken from CI artifacts.

A developer on a normal Linux machine without Inter should expect every text-bearing screenshot to fail. Today the run shows only 3 failures because the panel loop stops at the first mismatch (finding 3).

The tolerance (`maxDiffPixels: 0`, `threshold: 0.05`) is right for container-only comparison and useless outside it. Add a container wrapper script and a font precondition, and switch to `expect.soft`. The Foundations height also changed between consecutive captures in one run (1955 → 1969). That is a layout still settling while the screenshot starts; Playwright waited it out, and with Inter it matches.

**2. Untested behaviour.** Computed by `proofs/08_tests/coverage-map.mjs` from static runtime imports (`coverage-map.out`). Modules reached by no unit test, largest first:

| Area                        | Modules (lines)                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Gates and codegen           | `scripts/inventory/code-inventory.ts` (360), `scripts/tokens/build.ts` (349)                                                                                                                                       |
| Factory and fixture scripts | `scripts/factory/run-brief.ts` (275), `scripts/powerbi/cli.ts` (112), `scripts/render-panel.ts` (112), `scripts/factory/collect.ts` (108), `scripts/generate-fixtures.ts` (102), `scripts/profile-fixture.ts` (91) |
| Dashboard views             | `src/dashboard/DashboardView.tsx` (217), `src/foundations/FoundationsPage.tsx` (206), `src/dashboard/FilterBar.tsx` (195)                                                                                          |
| Renderers                   | `src/renderers/VegaView.tsx` (143), `FlintChart.tsx` (94), `PanelRenderer.tsx` (74), `PlotlyChart.tsx`, `VegaLiteChart.tsx`, `KpiCard.tsx`, `D3Chart.tsx`                                                          |
| Components                  | `chart-panel.tsx`, `RankedBars.tsx`, `panel-frame.tsx`                                                                                                                                                             |
| Data and app                | `src/data/useDatasets.ts`, `src/App.tsx`, `src/dashboard/registry.ts`                                                                                                                                              |
| Small UI atoms              | 11 modules                                                                                                                                                                                                         |

Reached only transitively: `scripts/powerbi/map-visuals.ts` (1,125), `ThemeProvider.tsx`, `design-md/adapter.ts`, and several atoms. Many of the React modules are covered by stories (slice 5) or by e2e. The ranking below weighs a defect's blast radius against what catches it today:

1. **`map-visuals.ts`:** only via goldens, which miss data (finding 2); the LLD-promised unit tests are missing.
2. **`code-inventory.ts`:** a gate with no negative test.
3. **`VegaView.tsx` brush state machine and `DashboardView` filter wiring:** only the one e2e interaction path.
4. **`useDatasets.ts`:** the `api` path is never exercised by anything.
5. **`FilterBar` RangeFilter parsing** (`FilterBar.tsx:134`): one typed e2e path plus stories.
6. **`generate-fixtures.ts`:** no `--check`, so determinism is unasserted.
7. **`tokens/build.ts`:** protected in practice by `--check` byte comparison of its output.

The harness hooks (`.claude/hooks/*.mjs`) are outside `src/` and `scripts/` and also have no tests.

**3. Implementation instead of behaviour: the weakest five.**

| Test                                                       | Defect                                                                                     | Detected?                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `powerbi-golden.test.ts`                                   | dimension join never matches, or fact numbers zeroed                                       | No; both mutants survive (level 4)                    |
| `catalog.test.ts:117`                                      | a proposed organism accepted as a kind                                                     | No; it matches an unrelated renderer error (level 4)  |
| `transforms` aggregate path (`transforms.test.ts:156-166`) | one non-numeric cell turns a KPI into NaN                                                  | No; mutant survives (level 4)                         |
| `kpi-card.stories.tsx` `Sum`                               | KpiCard renders the wrong value or nothing                                                 | No; asserts the decorator's region (level 3)          |
| `flint.test.ts:153-158` and `factory.test.ts:150`          | a Flint default step change with no bug (false failure); hook literal changed (false pass) | Fails on non-defects / passes on a real one (level 2) |

**4. Assertions weak enough to pass on broken output.**

- There are no `toBeTruthy`, snapshot-only or mock-call tests.
- The weak ones are: `catalog.test.ts:120,126` (`/kind/`); the e2e "drew" checks (`.kpi-value` or any `svg` visible), which accept NaN KPIs and empty charts; `chart-alternatives.spec.ts:19` (`/[\d,]+ data points?/` also matches "0 data points", though `chart-data.test.ts:76` covers non-empty at unit level); and `flint.test.ts:69` (`toContain("'$'")` accepts any dollar format).
- Screenshots are the only check of displayed KPI values except `revenue_total` (finding 6), and the only check of anything in dark and hc.
- The Power BI goldens are byte-exact but blind to data (finding 2).

**5. Goldens and fixtures.**

- **Reviewable:** the 8 Power BI goldens (YAML and Markdown, 2 to 18 KB) are readable. The 146 fixtures are inputs: trimmed PBIP/TMDL JSON per `docs/powerbi-importer/lld.md` §5, 3 CSVs, and 2 factory JSONL samples. They are not outputs, so reviewability matters less.
- **What regenerates them:** nothing for the goldens. There is no update flag and no script; they were committed once (25a9085). An intended importer change means running the importer and copying its output over the golden, so whatever the importer now emits becomes truth with only the PR diff as review. That diff is readable, but finding 2 shows the data is never in it.
- **Screenshot baselines:** regenerated by `--update-snapshots`. The unnoticed-wrong-baseline path is finding 1 (host run via agent commands). CI catches it only because the container renders Inter.
- **Fixture data:** `public/data/*` has no `--check` (model Gotcha 8), and the `chart-data` counts would catch some drift.

**6. Flakiness and determinism.**

- **Unit:** clean across time zones and locale (run above), with no network or randomness.
- **Temp directories:** `flint.test.ts:34`, `tokens.test.ts:20` and `factory.test.ts:290` use `mkdtemp` without cleanup. That leaks temp directories; it does not cause flakes.
- **"Vite server did not exit":** in the baseline this appeared only when the Playwright browser was missing (`verify.log:102-147`). The unhandled launch error left the server open. With Chromium installed the run exits cleanly. The real issue is that a missing browser surfaces as "no tests" plus a hang warning rather than a clear message.
- **e2e:** `reuseExistingServer: !CI` (`playwright.config.ts:35`) means a stale `vite preview` on :4173 is silently reused locally, and the full-page Foundations capture starts before layout settles (see Q1). Animations are disabled per screenshot.
- **Locale:** a minor locale dependence outside tests: `data-table.tsx:177` uses `toLocaleString()` with the default locale, while the rest of the UI pins en-US.

**7. Speed and duplication.**

- **Timings:** unit is about 6 s, dominated by `design-md` (3.0 s, `@google/design.md` round-trips), the goldens (1.4 s) and Tailwind (1.3 s). Stories are about 34 s, which is most of `verify`'s 50 s. e2e is about 32 s, including `npm run build`.
- **Zero extra detection inside `verify`:** the four verify-duplicating unit tests (finding 8) and the triple kind↔renderer test.
- **Not duplicates:** `chart-alternatives.spec.ts` and `chart-data.test.ts`. One checks DOM wiring and keyboard; the other checks the data maths.
- **Overlap within e2e:** `dashboards.spec.ts` "drew" checks and `chart-alternatives` both load every dashboard. That is cheap and harmless.
- **Biggest win:** making the story layer faster is the largest possible gain, but that is slice 5.

## Not covered

- **Story contents** beyond the play assertions cited (slice 5).
- **Hook scripts' behaviour** (harness slice).
- **Mutation proofs in the browser layers:** none for stories or e2e (findings 1, 3 and 6 are level 3 or 4 from artifacts, not from runs). The browser-project runner writes into the repo cache, and `test:e2e` is forbidden.
- **`code-inventory.ts` negative behaviour:** not executed (finding 7, unverified).

## Note

Accidental repo write, reverted: one `vitest --reporter=json` run wrote `.vitest/json/output.json` into the repo. I moved it to `proofs/08_tests/unit-timings.json` and removed the directory. `git status` is clean again.
