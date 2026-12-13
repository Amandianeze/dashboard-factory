# dashboard-factory codebase review

Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) on 13 December 2026. File references, test counts and findings refer to that revision. The summary incorporates the challenge round and takes precedence over the original area assessments.

[Spec contract](01_spec-contract.md) · [Renderers and runtime](02_renderers.md) · [Data](03_data.md) · [Design system](04_design-system.md) · [Catalog and components](05_catalog-components.md) · [Power BI importer](06_powerbi-importer.md) · [Factory, harness and CI](07_factory-harness-ci.md) · [Tests](08_tests.md)

[Remediation sequence](#remediation-sequence) · [Review limits](#gaps)

This public edition omits sensitive operational details and local working files. References to proof scripts and logs identify evidence from the original review.

## Verdict

The core of the app is sound. The spec schema, the transforms, the renderer switch, the token build and the components all hold up, and the unit suite tests real behaviour with independent expected values. The serious problems sit at the edges, where data or artifacts leave the well-tested core:

1. The Power BI importer produces wrong numbers that pass validation and that its own report lists as mapped. This is the only finding all three challenge reviewers rated critical.
2. The app's own aggregates count blank cells as zero. No shipped fixture has blanks, so this waits for the first real or imported dataset.
3. The `@factory` registry breaks a consumer's project on first install. Nobody consumes it yet.
4. The factory's grading can pass a run that did not do what the brief asked.
5. One bad panel blanks its whole dashboard page. CI checks the initial render, but some failures depend on filters or refreshed data.

Several gates are weaker than the docs say (findings 9 to 12). None of them hides a defect in what ships today: every "is it fresh" check the reviewers ran by hand came back clean.

## How the review ran

Three explorers traced the code and one agent combined their notes into `how/model.md`. Eight reviewers then took one area each, applied the thermo-nuclear rubric to the code as it stands, and had to prove their top finding by running real code. Three models (Opus, Fable, Sonnet) independently tried to knock down the five most serious findings. Certainty levels follow the blast-radius ladder: 2 is "pointed at the line", 3 is "walked the failure path", 4 is "ran a script against the real code", 5 is "reproduced in the running app". Anything below 3 is marked unverified.

## Architecture in brief

Vite bundles every `dashboards/*.dashboard.yaml` as text. `parseDashboardYaml` validates each one when the module loads (Zod schema, one `crossReferences` pass, D3 props). `npm run spec:validate` adds Node-only checks: fixture fields and a compile of every Vega-Lite and Flint panel. `DashboardView` loads datasets in parallel, filters rows per panel with the pure `applyFilters`, and hands them to `PanelRenderer`, one `switch` over six adapters. Flint compiles to Vega-Lite and shares `VegaView`. Themes reach components through CSS variables and reach the chart engines through generated `engines.ts`.

Two codegen chains feed this. Tokens (`tokens/`) become `tokens.css`, `themes.ts`, `engines.ts` and DESIGN.md front matter. LLD front matter (`docs/lld/`) becomes `catalog.json`, the panel `kind` enum and the registry. `npm run verify` runs every `--check`. The registry reads the LLDs directly. Build the registry before the catalog so the catalog can check registry coverage.

## Baseline on clean master

`npm run verify` passes every step: typecheck, lint, all `--check` generators, 2 specs, 3 briefs, 199 unit tests and 129 story tests. `npm run test:e2e` fails 3 of 13 on this machine, all screenshot comparisons. The cause is that this machine has no Inter font (`fc-list` finds none), so text falls back to DejaVu Sans. The tests reviewer found the Chromium build and Playwright 1.64.1 match the CI container. Font substitution is the likely cause. The review did not repeat the run in the CI container. `npm audit` reports one high advisory, zod below 4.6.6 (GHSA-mrhx-c7xc-m3w5).

## Findings

### 1. The Power BI importer emits wrong numbers and reports them as mapped (critical)

Certainty 4. Challenge round: survives 3 of 3, critical 3 of 3; Opus and Fable re-ran the proofs with identical output.

With `--csv-dir`, `scripts/powerbi/build-dataset.ts:221-223, 266-282` joins only dimensions one hop from the fact table. Columns it cannot fill get random sample values mixed into real rows, and the report says "hydrated via active TMDL relationships". The importer's own sample model has the two-hop chains that trigger this. Opus found a second trigger: a fact row whose key matches no dimension row also gets a random category. `coerceCsvValue` (`build-dataset.ts:94-97`) turns an unparseable number into 0 and rounds to two decimals (0.125 becomes 0.13).

Aggregates over dimension tables are computed once per fact row (`parse-dax.ts:113-124`, `map-visuals.ts:316-355`), so `COUNTROWS(Customers)` shows 8 where Power BI shows 3. Fable points out this is what the LLD specifies (`docs/powerbi-importer/lld.md:193`), so the design is wrong, not just the code. `map-visuals.ts:102-117, 851, 912-1003` turns 100%-stacked charts into plain stacked charts, sums averages inside multi-measure charts, and maps aggregation codes above 5 (median and others) to sum, all reported as mapped.

Two corrections from the challenge round. "Extra measures vanish when a legend is present" is not reachable from Power BI Desktop, which does not allow a legend with multiple measures. The "unit" denominator case (`parse-dax.ts:61-64`) is listed under Approximated in the report, not Mapped. The committed golden fixtures contain no fabricated cells.

Remedy: fail or mark the column as unresolved instead of sampling; follow relationships to any depth or refuse; evaluate dimension aggregates on the dimension table; make every mapper declare the inputs it consumed, so anything dropped becomes a report entry by construction. Detail: [Power BI importer](06_powerbi-importer.md).

### 2. Blank cells count as zero in the app's own aggregates (high)

Certainty 4; I re-ran the proof. Not in the challenge round, but Fable raised it independently as feeding finding 1.

`src/data/transforms.ts:192` converts with `Number(v)`, and `Number(null)` and `Number('')` are 0. On `[10, 20, null, '']` the KPI mean is 7.5 where Vega-Lite gives 15 for the same rows, the min is 0, and a null-only sparkline group draws as 0 despite the code's own comment that it is a gap. `distinct` counts null as a value. A KPI and a chart on the same dataset would disagree. The importer writes blank CSV cells as `null`, so the two findings compound. Remedy: treat null, undefined and empty string as missing in `num`, and add the cases to `transforms.test.ts`. Detail: [Data](03_data.md).

### 3. Installing from the `@factory` registry breaks the consumer's dependencies (high, no consumer yet)

Certainty 4 to 5. Challenge round: survives 3 of 3; Opus and Fable rate it worse than stated, Sonnet rates only part (a) as real damage.

Seven registry items list `react@19.3.1` under `devDependencies` (`scripts/registry/build.ts:150-154`). Fable ran a real `shadcn add @factory/button` in a scratch app on React 19.2.0. It moved `react` to devDependencies at 19.3.1 and left `react-dom` at 19.2.0, and react-dom then threw "Incompatible React versions". `versionOf` (`build.ts:97-101`) replaces the consumer's version range, even across majors: `@factory/sparkline` moved a zod 4.1.0 project to 3.25.76. ADR-004 says there is one app today, so nobody has hit this.

Items also ship every file in their `source` list (`build.ts:110-114`). `panel-frame` ships 51 files including the Vega, Plotly and Flint engines, because `PanelErrorBoundary` lives in the renderer switch (`src/components/panels/panel-frame.tsx:8`). `select` ships 20 files and 6 packages where it needs 2 and none. `@factory/theme` ships the whole app stylesheet with global `body` and `a` rules; its effect on a consumer is unverified (certainty 2) and applies only if imported.

Remedy: declare React as a peer, keep ranges as ranges, move `PanelErrorBoundary` out of the renderer module, and derive each item's file list from its real import closure. Detail: [Catalog and components](05_catalog-components.md).

### 4. Factory grading can pass a run that did not meet the brief (medium)

Certainty 3 to 4. All three challenge reviewers confirmed the grading gaps.

At the reviewed revision, `checkExpect` (`scripts/factory/lib.ts:208`) checks panel count and renderers. A copy of `revenue-overview` with a new id passes the `market-session` checks even though the title and data differ. This can inflate the pass rate used to revisit ADR-002.

The review tested the grading functions directly. It did not run the full factory workflow.

Grade approved outputs in a clean checkout. Check the datasets and title against the brief and use the grading result for reporting. See [Factory, harness and CI](07_factory-harness-ci.md).

### 5. One panel can blank its dashboard page, and Vega errors are swallowed (medium)

Certainty 5. Challenge round: survives 3 of 3, softened to warning 3 of 3.

`ChartPanel` calls `summarize` during render (`src/components/panels/chart-panel.tsx:26`), above the per-panel boundary (`panel-frame.tsx:52`), and `src/main.tsx` has no root boundary. Fable found a correct-looking spec that triggers it: `aggregate: max` on a temporal field with a `'%b %d, %Y'` tooltip passes `checkSpecFile` and empties `#root`. Scope is that dashboard's page until reload, not the whole app. CI's e2e test fails on any page or console error, so a committed spec cannot merge this way; failures that depend on refreshed data or a filter state can.

Separately, `src/renderers/VegaView.tsx:109` only logs Vega runtime errors. The chart is blank while the hidden text alternative describes data it never drew (`vegaChartData.ts:212-213`), which misleads screen-reader users. The panel boundary has no reset (`PanelRenderer.tsx:57-73`), so a failed panel stays broken after the user filters to rows it can draw. Remedy: compute the summary inside the boundary, add a root boundary, surface Vega errors through the boundary, and key the boundary on the panel's rows. Detail: [Renderers and runtime](02_renderers.md).

### 6. The Vega-Lite theme sets no mark, text or facet-header colour (high per reviewer, not challenged)

Certainty 4: rendered headless with real Vega and the generated config. `scripts/tokens/engines.ts:66-121` leaves these out, so a single-series bar or line paints Vega's default `#4c78a8` instead of the palette's first colour, and text marks and facet headers paint black, 1.35:1 on the dark surface. The reviewer says the axis story and importer-produced bars already hit it. This was the sixth-ranked candidate and did not go through the challenge round. The adapters also map roles by hand and have drifted: axis title weight is 500 in Vega-Lite and 400 in Flint (`engines.ts:180`). Detail: [Design system](04_design-system.md).

### 7. Two commands tell the agent to overwrite every screenshot baseline (medium)

Certainty 3; I confirmed the text. `.claude/commands/new-dashboard.md:16` and `add-panel.md:14` run `npm run test:e2e -- --update-snapshots` with no filter, against the project's own `visual-baselines` skill (line 51), which forbids it. On a Linux host without Inter this rewrites all 14 committed `-chromium-linux.png` baselines with wrong-font images. Related: `tests/e2e/dashboards.spec.ts:36-40` stops at the first failing panel, so local failure counts understate, and local e2e gives no signal without Inter. Remedy: use the container command from the skill with `-g <dashboard-id>` in both commands. Detail: [Tests](08_tests.md).

### 8. The importer's tests cannot see its data, and an import overwrites without asking (medium)

Certainty 4. `tests/unit/powerbi-golden.test.ts:30-41` never compares generated rows. Two mutants, one where the join never matches and one that zeroes every fact value, pass all 13 importer tests with byte-identical output. The goldens freeze the report's table padding instead. `map-visuals.ts` (1,125 lines) has no unit tests, although `docs/powerbi-importer/lld.md` §6.1 promises them. `scripts/powerbi/emit.ts:176-187` overwrites an existing dashboard of the same slug with no check, and a failed import leaves its invalid spec in `dashboards/`. Detail: [Power BI importer](06_powerbi-importer.md), [Tests](08_tests.md).

### 9. Fixture and spec validation check less than they appear to (medium)

Certainty 4, found independently by two reviewers. `scripts/lib/specs.ts:62-65` checks only that row 0 has each declared key. A fixture with 1,903 of 1,904 rows bad passes; `data:profile` catches it but is not in `verify`. Vega-Lite panels that pass both validators can still ignore the dataset through a nested `data` block, fetch a remote `lookup.from.data.url`, or fail on an `axis.format` that the KPI path rejects (`src/spec/schema.ts:152-158, 271-289`). Two interactions on one source pass validation but only the first gets a brush. Detail: [Spec contract](01_spec-contract.md), [Data](03_data.md).

### 10. Token gates have holes (medium)

Certainty 4, each shown by running the real validator or linter on a scratch copy. The contrast check pairs only component tokens ending in `.text` (`scripts/tokens/validate.ts:143-150`); an error-text colour at 1.18:1 passed. The ADR-001 "references only" rule skips every `number` token and 13 literals exist (`validate.ts:86-93`). `lint:no-raw-values` misses Tailwind arbitrary values such as `p-[13px]`, `oklch()`, named colours and multi-line CSS (`scripts/inventory/code-inventory.ts:53, 111, 238`), and that script has no tests. Palette sizes are hard-coded, so an 11th categorical colour ships without the colour-blind check. Detail: [Design system](04_design-system.md).

### 11. Local checks and build instructions need updates (medium)

The local checks do not consistently cover changes to project configuration and design rules. CI remains the final check. The build instructions in `chart-builder.md:26` also put catalog generation before the registry it needs. See [Factory, harness and CI](07_factory-harness-ci.md).

### 12. A spec's Vega-Lite `config` replaces theme settings wholesale (medium)

Certainty 5. `src/renderers/vegaLiteSpec.ts:31` merges shallowly. `config.axis.grid: false` drops all 10 token axis properties and leaves `#000` labels on the dark surface. With a select filter active, each brush release also re-embeds the source chart, which the interactions LLD says never happens (`src/dashboard/DashboardView.tsx:55-63`). The Flint fit loop embeds the sp500 candlestick three times per theme switch (`FlintChart.tsx:32-85`). Detail: [Renderers and runtime](02_renderers.md).

### 13. Smaller correctness issues in `transforms.ts` (medium to low)

Certainty 4; I re-ran the proof. The sparkline's partial-period check compares edge periods with the median, so a complete 30-day April next to 31-day months is dropped (`:290-295`). `orderKey` reads `"2026"` as 2026 ms while Vega reads 1 January 2026, so a brush over year-only dates empties its targets (`:234-239`). `Math.min(...values)` overflows the stack at 200k rows. Three mutants survive all 80 related tests ([Tests](08_tests.md) finding 5).

### 14. Prototype property names in specs (low after challenge)

Certainty 4 to 5. `src/spec/schema.ts:338, 343, 416-418` and `src/components/d3/charts.ts:72` look names up on plain objects, so `dataset: constructor` makes the validator throw. All three challenge reviewers rated it a nit: only `constructor` is a valid spec id, the CLI exits 1 so CI catches it, and nobody names a dataset that. A `try/catch` around each spec in `src/dashboard/registry.ts` and `Object.hasOwn` in the lookups close it.

### 15. `map-visuals.ts` should be a table of visual families (structural, unverified)

Certainty 2. One 880-line function (`:237-1124`) picks a mapping through a chain of visual-type checks. The reviewer's sketch, a typed table with one mapper per family, deletes an estimated 220 to 260 lines and is the same change that makes finding 1's dropped inputs reportable. `scripts/factory/lib.ts` (523 lines) mixes brief parsing, process spawning, grading and reporting. Sketches: [Power BI importer](06_powerbi-importer.md) slice question 1.

### 16. The review found no external input path to the Zod advisory

Root zod is 3.25.76. Specs are bundled from the repo at build time and dataset rows never pass through zod, so only a committer could trigger it. The upgrade is a major version, estimated at half a day, mostly replacing `zod-to-json-schema` (that last claim was not run).

## What is good and should be left alone

The transforms are pure (proven on frozen inputs). Fixtures are deterministic and byte-identical to a fresh generator run. There is no D3 DOM mutation anywhere. Listener cleanup and brush state logic hold. The Flint post-processing in `flintSpec.ts` is principled. No Tailwind class silently generates nothing, every referenced CSS variable exists, and every numeric element has `tabular-nums!`. The committed contrast matrix matches a fresh render. The Wilson intervals are correct. No workflow interpolates untrusted input into a shell. No agent, command or skill references a missing file. The unit suite uses no mocks or snapshots and passes under four time zones and a German locale.

## Remediation sequence

Each numbered item is a proposed pull request. Start with missing values because the importer produces nulls.

1. Null handling in `transforms.ts` plus the three surviving mutants as tests (findings 2, 13). Small, and everything downstream depends on it.
2. Importer correctness: stop sampling into real rows, fix dimension aggregates and the LLD, refuse to overwrite without `--force`, compare rows in the golden tests (findings 1, 8). Until this lands, treat `--csv-dir` imports as untrusted.
3. Renderer failure handling: summary inside the boundary, root boundary, surfaced Vega errors, boundary reset (finding 5).
4. Vega-Lite theme colours and a deep merge for author `config` (findings 6, 12).
5. Grade approved output in a clean checkout and compare the spec with the brief (finding 4). Land before collecting runs for the ADR-002 revisit.
6. Fix the two commands' snapshot instruction and the `chart-builder` build order (findings 7, 11). Doc-only.
7. Validate all fixture rows, run `data:profile` in `verify`, cover contrast pairs and raw values, and test design rule checks (findings 9, 10, 11).
8. Registry: peer React, ranges preserved, per-item import closure, `PanelErrorBoundary` moved (finding 3). Must land before the first external consumer.
9. `map-visuals.ts` as a mapper table (finding 15), after the tests in step 2 land.
10. `Object.hasOwn` and per-spec `try/catch` (finding 14); zod 4 upgrade (finding 16).

## Gaps

- The factory checks used crafted inputs. No end-to-end factory run was performed.
- e2e was not run in the CI container; the font-drift conclusion rests on the missing font and matching versions.
- `scripts/powerbi/pbix_to_pbip.py` was not reviewed. Power BI's aggregation codes 6 to 8 were not checked against Power BI.
- The `source: api` dataset path in `src/data/useDatasets.ts` is untested and was not traced.
- Findings 6 to 13 did not go through the challenge round. Finding 15 and the `@factory/theme` consumer impact are unverified.
- 42 of 89 non-generated modules are reached by no unit test (`proofs/08_tests/coverage-map.out`).
