# 01 Spec contract: detail report

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

Slice: `src/spec/` (schema.ts, validate.ts, d3Format.ts, types.ts), `dashboards/*.dashboard.yaml`, `scripts/validate-specs.ts`, `scripts/lib/specs.ts` (`checkSpecFile`), `scripts/export-schema.ts`, `scripts/new-dashboard.ts`. Reviewed at master 8806742. Proofs: `proofs/01_spec/` (run from the repo root with `npx tsx <abs path>`; each `.out` file holds the output pasted below). The repo was not modified (`git status --short` is empty after every run).

## Verdict

The spec contract is compact and mostly well made: one Zod schema, one cross-reference pass, one entry point that both the browser and Node share, and a strict, typed shape. It has one real correctness bug. Every cross-reference lookup uses `in` or a truthy index on plain objects, so prototype names (`constructor`, `toString`) either crash the validator or pass as valid references. A crash at browser module load takes down every dashboard. Beyond that, the Vega-Lite panel is a large unchecked escape hatch: nested `data`, remote URLs, format strings and expression field references all pass both validators and then render wrong data, render blank, or error at run time. The D3 props pass sits outside the schema and depends on a mutation that rendering needs. Most of the work is fixable in a few small changes inside `schema.ts`.

## Findings

### 1. Prototype keys crash the validator or pass as real references (correctness, high)

Every reference check in `crossReferences` looks names up on the plain objects Zod returns, using `in` or a truthy index: `d.panels[cell.panel]` (`src/spec/schema.ts:319`), `d.datasets[p.dataset]` (`:338`), `has = (f) => f in ds.fields` (`:343`), `d.datasets[f.dataset]` and `f.field in ds.fields` (`:416-418`), `d.panels[pid]` (`:421`, `:436`, `:474`) and `d.datasets[src.dataset]?.fields[x.field]` (`:443`). The D3 pass does the same thing: `isD3ChartName = name in d3Charts` (`src/components/d3/charts.ts:72`, used at `src/spec/validate.ts:21`) and `!(f in fields)` (`validate.ts:37`). `Id` allows `constructor`, and field names are any string, so these lookups resolve to `Object.prototype` members. The failures split two ways.

First, the validator throws instead of returning errors. A panel or filter with `dataset: constructor` makes `ds` the `Object` function, `ds.fields` is `undefined`, and `in` throws. `component: toString` passes `isD3ChartName`, and then `d3Charts.toString.propsSchema` is `undefined`. In the browser, `parseDashboardYaml` runs at module top level for every spec (`src/dashboard/registry.ts:15-17`, imported by `src/App.tsx:6`) with no try/catch. One bad spec therefore throws during module evaluation and the whole app fails to mount, index included. That breaks the documented behaviour that invalid specs appear on the index with their errors. In Node, `scripts/validate-specs.ts:114-116` has no try/catch either, so the first throwing file prints a stack trace and the remaining specs are never checked. The post-edit hook, the factory grader and the importer all call the same `checkSpecFile`.

Second, the validator passes references that do not exist. `layout.rows[].cells[].panel: constructor` passes. At run time `spec.panels['constructor']` is the `Object` function, so `DashboardView.tsx:132-152` renders an untitled `ChartPanel` whose `PanelRenderer` switch matches no case, which leaves an empty cell. `field: constructor` on a KPI, and `field: toString` on a filter, also pass.

Remedy: one helper, `const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined)`, used at all nine lookups, and `has = (f) => Object.hasOwn(ds.fields, f)`. `isD3ChartName` should use `Object.hasOwn(d3Charts, name)`. Add a unit test that feeds `constructor`/`toString` into each reference slot and asserts that `validateDashboard` returns errors and does not throw. `validate-specs.ts` should also catch per file, so that one crash cannot hide the other specs' results.

Certainty: **4** for the throws and the passes, **3** for the whole-app crash in the browser (walked: `registry.ts:15` runs at import and `App.tsx:6` imports it; not reproduced in a running app because that would need a spec in the repo). Proof: `proofs/01_spec/validate-variants.mts` → `validate-variants.out`:

```
d3_component_toString        browser: THROWS TypeError: Cannot read properties of undefined (reading 'safeParse')
                             cli:     THROWS TypeError: Cannot read properties of undefined (reading 'safeParse')
panel_dataset_constructor    browser: THROWS TypeError: Cannot use 'in' operator to search for 'product' in undefined
filter_dataset_constructor   browser: THROWS TypeError: Cannot use 'in' operator to search for 'region' in undefined
layout_cell_constructor      browser: pass   cli: pass
kpi_field_constructor        browser: pass   cli: pass
filter_field_toString        browser: pass   cli: pass
```

and the real CLI, with a valid second spec after the bad one:

```
$ npm run spec:validate -- proofs/01_spec/variants/panel_dataset_constructor/revenue-overview.dashboard.yaml dashboards/sp500-today.dashboard.yaml
src/spec/schema.ts:343
    const has = (f: string) => f in ds.fields;
TypeError: Cannot use 'in' operator to search for 'product' in undefined
exit=1          (sp500-today never reported)
```

### 2. Vega-Lite panels pass both validators and still render the wrong data, a blank chart, or an engine error (correctness, medium)

The only structural rules on a Vega-Lite `spec` are "no top-level `data`, `width`, `height`" (`schema.ts:152-158`). Field checking is the heuristic `vegaLiteFieldRefs` walker (`schema.ts:271-289`), which only sees keys literally named `field`. The CLI adds `compile()` (`scripts/lib/specs.ts:77`), and compile never evaluates data, expressions or formats. Four realistic authoring mistakes get through:

- **Nested `data` replaces the dataset.** `layer: [{ data: { values: [...] }, ... }]` passes. At run time the injected rows, every filter and the brush are ignored, and the chart draws the inline values. The panel's Table view then reports those inline values as if they were the dataset.
- **Remote data.** `transform: [{ lookup, from: { data: { url: 'https://…' } } }]` passes, so a spec can make the dashboard fetch an arbitrary URL. That contradicts "the runtime injects data".
- **Format strings.** The same invalid d3-format string (`'$,.0ff'`) is rejected on a KPI by `D3FormatString` but accepted in a Vega-Lite `axis.format`. There Vega logs `invalid format` during the dataflow run and the view's render fails.
- **Expression and `groupby` field refs.** `filter: "datum.regoin === 'North'"` and `groupby: [regoin]` pass. The first draws no line at all.

Remedy (code-judo: one walker, one runtime check). Generalise `vegaLiteFieldRefs` into a single `vegaLiteRefs(spec)` walk that returns `{ fields, derived, dataNodes, formats }`. Have `crossReferences` reject `data` and `url` at any depth and `width`/`height` inside composite children, and run every `format` whose `formatType` is not `time` through `D3FormatString`. That deletes the two top-level `.refine` calls, because the walker covers them. Then, in `checkSpecFile` only, run the compiled spec headlessly: `new vega.View(vega.parse(compiled), { renderer: 'none' }).runAsync()` on the fixture rows, and fail on logged errors or on an empty primary mark. The proof below does exactly that in about 15 lines, and it would have caught the typo, the bad format and (by comparing `source_0` size against the fixture) the inline data. Expression field refs stay heuristic, and the headless run is the honest safety net for them.

Certainty: **4**. Proofs: `validate-variants.out` (all four pass both validators) and `proofs/01_spec/vl-runtime.mts` → `vl-runtime.out`, which builds each variant with the app's own `buildVegaLiteSpec`, compiles it, and runs Vega headless on `public/data/sales_daily.json`:

```
baseline                 validate=pass marks=117 datasets={"source_0":1904} toSVG=ok
vl_filter_expr_typo      validate=pass marks=5   datasets={"source_0":1904} toSVG=ok      (axes only, no line)
ERROR Error: invalid format: $,.0ff   at formatSpecifier … at AxisTicks.transform …
vl_bad_axis_format       validate=pass marks=49  toSVG THROWS: Cannot read properties of undefined (reading 'marktype')
vl_layer_inline_data     validate=pass marks=26  datasets={"source_0":1}                  (dataset ignored)
```

(`kpi_bad_format_rejected` in `validate-variants.out` shows the KPI path rejecting the same string.) How the browser's `VegaView` surfaces the format error (panel error state or a silently broken chart) was not checked in a running app.

### 3. The D3 props contract lives outside the schema, depends on a mutation, and is parsed twice (structural / code-judo, medium)

`validateDashboard` (`src/spec/validate.ts:19-42`) is a second validation pass bolted onto the schema. It re-implements the "field is declared" check with its own `fields ?? {}` silent fallback (`:34`) instead of the schema's `need()`, and it writes `panel.props = props.data` (`:33`) to apply defaults. `D3Chart` then checks the component name again (`src/renderers/D3Chart.tsx:19`), re-parses the props for `chartData` (`:24`), and passes the _unparsed_ `panel.props` to the component (`:29`). The component therefore gets its defaults only because of the mutation. Remove line 33 and `RankedBars` silently draws every category instead of the top 10. The same props are validated in two layers, with two different results depending on which path you read.

Remedy: delete the second pass. Add `case 'd3'` to the existing `switch` in `crossReferences` (`schema.ts:396`, which today is an empty `break` with a comment pointing to validate.ts): look up the entry with `Object.hasOwn`, `safeParse` the props, report issues under `['panels', id, 'props', ...]`, and run `entry.fieldProps` through `need()`. `schema.ts` already imports LLD props contracts, and `charts.ts` is pure data documented as importable by Node, so no new layering problem arises. `validateDashboard` collapses to `safeParse` + `formatZod`. `D3Chart` parses once (`useMemo(() => entry.propsSchema.parse(panel.props), …)`) and hands the parsed props to both `chartData` and `<Chart>`. That deletes the mutation, the duplicate name check, the duplicate field check and the `fields ?? {}` fallback.

Certainty: **4**. `proofs/01_spec/mutation-and-fixtures.mts` (a) shows that the mutation touches only Zod's fresh output (input unchanged, output gains `limit: 10`). `proofs/01_spec/mutation-loadbearing.mts` shows that the default is load-bearing:

```
bars with raw props (no mutation): 119
bars with parsed props (limit 10): 10
```

### 4. Fixture checks read row 0 only, and dataset coverage has holes that blank the whole dashboard (correctness, medium)

`checkSpecFile` checks declared fields against `rows[0]` only (`scripts/lib/specs.ts:62-65`), checks presence but not type, and skips `api` datasets entirely (`:55`). A fixture where 1,903 of 1,904 rows lack `revenue` and have `orders: "n/a"` passes `spec:validate`. `data:profile` does check every row against types, but it is not in `verify`. Separately, nothing flags a declared dataset that no panel, filter or interaction uses. `useDatasets` (`src/data/useDatasets.ts:25-33`) fetches every declared dataset with `Promise.all`, so an unused dataset, or an `api` dataset whose endpoint does not exist (it passes both validators: `unused_dataset_missing_fixture_api` in `validate-variants.out`), puts the entire dashboard into "The data didn't load".

Remedy: fold the per-row type check from `scripts/profile-fixture.ts` into `checkSpecFile` (one shared function, so it does not grow a second copy), or add `data:profile` to `verify`. Add an "unused dataset" issue in `crossReferences`, since it already walks every reference. Certainty: **4** for the row-0 check (`mutation-and-fixtures.out` (b): `spec:validate errors: []`), **3** for the dashboard-wide failure (walked through `useDatasets.ts:25-32` → `DashboardView.tsx:113-115`).

### 5. Hand-rolled id checks, casts and uneven type rules in `crossReferences` (boundary/legibility, low)

`crossReferences` checks dataset and panel keys against `ID_PATTERN` by hand (`schema.ts:306-307`, `:312-313`). `z.record(Id, DatasetSpec)` and `z.record(Id, PanelSpec)` enforce the same rule in the type, and they also export it to `dashboard.schema.json` as `propertyNames.pattern`, so editors would see it. Today the JSON Schema has nothing (`mutation-and-fixtures.out` (c)). This is also the shape Zod 4 requires (see question 5). `src.spec as Record<string, unknown>` (`:447`) casts a value that is already that type, and the `xEnc` double cast (`:461-462`) would be clearer as a two-line Zod parse of `encoding.x`. Field-type rules are applied unevenly: KPI `sum`/`mean` require quantitative, but KPI `min`/`max`, Plotly `aggregate: sum|mean` on `y` and table `format` on a nominal column are unchecked, and KPI `aggregate: count` skips the field-declared check entirely (`:350`; `kpi_count_undeclared_field` passes). A small per-renderer table of `{ path, field, needs?: FieldType[] }` would make those rules uniform and shrink the `switch`. Certainty: **2–4** (the id export is proven in (c); the type gaps were read from `schema.ts:348-407` and one was run).

## Checked and cleared

- **`validate.ts:33` "mutates the parsed spec"** (Gotcha 4). It mutates Zod's freshly built output, never the caller's input (proof 03a: input unchanged, `r.spec !== input`). When a later panel fails, the result is `ok:false` and the mutated object is discarded. This is not a bug. It is a design smell, covered in finding 3.
- **Layout placement** (exactly once, unknown cells), **kind ↔ renderer**, **filter and interaction shared id namespace**, **interaction source rules** (non-composite, no `params`, x field equals interaction field, UTC `timeUnit` whitelist) and **appliesTo dataset agreement** are correct apart from the prototype hole. `tests/unit/spec.test.ts` covers them (17 tests pass).
- **`.strict()` everywhere** and the discriminated unions are tight and give good error paths. `D3FormatString` is a good reusable contract. `types.ts` correctly derives types from the schema.
- **`export-schema.ts`** is a clean generator with a byte-compare `--check`. Its weakness (refinements are not exported) is inherent to JSON Schema. Finding 5 recovers the part that can be exported.
- **`new-dashboard.ts`**. A copy pointed at the proofs directory produced specs that pass `checkSpecFile` for the default and an alternative fixture (`proofs/01_spec/scaffold/check.out`). The fixture argument is pasted into YAML unescaped (`a: b.json` gives a YAML error and `nope.csv` a schema error), and the script does not validate what it writes. That is a nit, not a finding, because the next `spec:validate` reports it.
- **Both repo specs** validate and render (baseline). Nothing in them relies on the holes above.

## Slice questions

**1. Can a spec pass validation and still render wrong, blank or throw?** Yes. With proofs run through the real `validateDashboard` and `checkSpecFile`: an extra layout cell `constructor` renders an empty untitled panel, a Vega-Lite `layer` with inline `data` draws fake data and ignores filters and the brush, a `datum.<typo>` filter draws no line, an invalid Vega-Lite `axis.format` makes Vega error at run time, a `lookup` with a remote `url` makes the dashboard fetch an arbitrary URL, a fixture whose later rows lack a declared field passes, and an unused or unreachable dataset blanks the whole dashboard. Worse, some specs make the validator itself throw (`dataset: constructor`, `component: toString`), which kills the browser app at module load. See findings 1, 2 and 4 and `proofs/01_spec/*.out`.

**2. Are the cross-reference checks complete?** The intended references are covered: panel → dataset, panel fields per renderer, D3 fieldProps (in validate.ts), filter → dataset/field/panels, interaction → source/field/panels, layout ↔ panels, semantics → fields. Never checked: (a) any reference whose name is an `Object.prototype` key (finding 1); (b) datasets that nothing references (finding 4); (c) Vega-Lite field references outside `field` keys (expressions, `groupby`, `fold`), plus nested `data`/`url`/`width`/`height` (finding 2); (d) field _types_ for KPI min/max, Plotly aggregates and table formats, and the field at all for KPI `count` (finding 5); (e) declared field types against fixture values, and every row after the first (finding 4); (f) the interaction source's x encoding `type`: an `ordinal` x on a temporal field passes and compiles without warnings, and its run-time brush behaviour was not checked; (g) duplicate entries inside `appliesTo` lists, which are harmless.

**3. Validated twice, or only on one side?** Twice: the D3 component name and props (`validate.ts:21,28` and again in `D3Chart.tsx:19,24`). The two copies disagree in effect, because the component renders from the mutated props and not from the re-parse (finding 3). Node-only: id equals file name, fixture existence and row-0 fields, Flint semantic types, the Vega-Lite compile, and Flint validate+compile (`scripts/lib/specs.ts:50-99`). The browser therefore opens specs that `spec:validate` rejects. That is by design and gated by `verify`, but it means dev-server feedback and CI disagree. Flint's check runs at a fixed 560×300 (`specs.ts:20`) and the Vega-Lite compile at light theme with 50 rows, while the browser uses the real cell size and theme, so Flint layout warnings can differ between the two. Nothing is checked in the browser but not in Node. The prototype bug hits both sides identically.

**4. Gotcha "`validate.ts:33` mutation".** Confirmed that it mutates, but it is not a bug. It writes only to Zod's freshly cloned output, never the caller's input, and the write is discarded when validation fails (proof 03a). It is load-bearing, though: `D3Chart.tsx:29` passes `panel.props` unparsed, so `RankedBars` gets its `limit: 10` default only through this mutation (119 bars without it, 10 with it). The re-parse at `D3Chart.tsx:24` feeds only the Table view. Fix it structurally (finding 3), not by deleting the line.

**5. zod advisory GHSA-mrhx-c7xc-m3w5.** Installed: root `zod@3.25.76` (used by the app, `@google/design.md@0.4.0`, `eslint-plugin-react-hooks` and `zod-to-json-schema`). shadcn's tree already has a nested `zod@4.6.7`. The advisory text targets Zod 4 core's `$ZodArray` issue accumulation. npm's range `<4.6.6` also covers every 3.x release. Zod 3's `ZodArray` also collects one issue per failing element, so treat 3.x as affected. **Reachable here? No, not by an outside attacker.** The schema has array schemas on author input (`appliesTo`, `cells`, `rows`, `columns`, `show`, Flint encoding arrays, all `.min(1)` with no `.max`), but the only input is YAML. In the browser that YAML is bundled from the repo at build time (`registry.ts:4`, eager `import.meta.glob`), and dataset rows (fixture or `api`) are never Zod-parsed (`useDatasets.ts:9-11` casts). In Node the inputs are repo files, model-written specs in factory runs, and importer output from a local `.pbip`. The worst case is an author running their own CLI out of memory. (`RunReport.safeParse` in `scripts/factory/lib.ts:189` parses model output, but that is outside this slice.) **Upgrade effort: moderate and mechanical, roughly half a day, and semver-major.** 12 files import zod. 9 single-argument `z.record(X)` calls still run in Zod 4 but no longer type-check without a key schema, which is a natural moment to adopt `z.record(Id, X)` from finding 5. There is 1 `.passthrough()` (`schema.ts:42`, deprecated, use `.loose()`), 2 `z.ZodIssueCode.custom` (`schema.ts:304`, `scripts/catalog/schema.ts:127`, deprecated, use the string `'custom'`), `z.ZodTypeAny` in `charts.ts:15,23`, and the function-as-second-argument `refine` message in `d3Format.ts:14`, which becomes `{ error: (iss) => … }`. The larger piece is `zod-to-json-schema` (`scripts/export-schema.ts:11`, `scripts/factory/lib.ts:105`): it is built on Zod 3 internals and would be replaced by Zod 4's `z.toJSONSchema`. That changes `dashboard.schema.json` (regenerate) and the factory's `--json-schema` payload. I did not run that incompatibility; it comes from the library docs and my own knowledge. Built-in error message text changes in Zod 4, so tests that match messages need a pass, though the repo's custom messages carry over. Upgrading root zod does not clear the audit on its own: `@google/design.md` (itself flagged high, fix 0.5.0) and the eslint plugin would keep nested 3.x copies.

## Not covered

- The running-app behaviour of findings 1 to 3 (level 5). Reproducing them needs a spec inside `dashboards/`, which the rules forbid. The browser crash is walked (level 3), not observed.
- How `VegaView` surfaces a Vega run-time error (the panel error boundary or a silently broken chart), and the run-time brush on an `ordinal` x.
- Flint-side gaps (`chartProperties` is free-form and covered only by Flint's validator in Node) and Plotly `layout` passthrough (it can set sizes and colours that bypass tokens). I only noted them.
- `scripts/profile-fixture.ts` beyond confirming that it is the per-row checker that `verify` does not run.
