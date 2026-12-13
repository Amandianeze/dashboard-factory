# 06 Power BI importer: detail report

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

Slice: `scripts/powerbi/` (11 files, 3,519 lines), `tests/unit/powerbi-{golden,importer}.test.ts`, `tests/fixtures/powerbi/`, `.claude/skills/powerbi-import/SKILL.md`, `.claude/commands/import-template.md`, with `docs/powerbi-importer/lld.md` as the design contract. HEAD 8806742. Proof scripts and their captured output are in `proofs/06_powerbi/` (`p1_silent_wrong.mts` → `p1.out`, `p2_parser_edges.mts` → `p2.out`, `p3_writes_paths.mts` → `p3.out`, `p4_csv_mix.mts` → `p4.out`, helper `mkproj.mts`). Every proof writes only under that directory, and the importer runs with `--out-dir` pointing there.

> The challenge round found that Power BI Desktop disallows a legend with multiple measures. Treat that example as a synthetic case. The unit denominator example was reported as approximated. See the [final assessment](00_summary.md).

## Verdict

ISSUES. The importer's parsing and layout code is careful, deterministic and well commented. Its central promise does not hold: the LLD says complex DAX "is never executed or silently faked" and that the import report lists what was lost, but the importer produces wrong numbers that validate cleanly while the report says "Mapped". Four separate mechanisms do this, each reproduced against the real code: fabricated dimension values inside "CSV-hydrated" data, aggregates computed at the wrong grain, visual semantics dropped (100% stacking, extra measures, median), and ratios misread as unit scaling. A green `Validation: PASS` makes this worse, because it checks only that the spec compiles. Structurally, `map-visuals.ts` (1,124 lines) is a single 880-line function with a type-switch `if` chain. A visual-family table plus a mapper per family would delete about a fifth of the file, and would have made the missing cases (100% stacked, median) visible as gaps in the table. The write path overwrites existing dashboards without a check.

## Findings

Correctness bugs come first, then the thermo-nuclear order.

### 1. High (correctness): `--csv-dir` hydration fills real fact rows with invented dimension values, and the report says "hydrated"

`scripts/powerbi/build-dataset.ts:221-223` builds lookups only for relationships whose `fromTable` is the primary fact table, so the join reaches one hop. The LLD (§4.5, `docs/powerbi-importer/lld.md:275`) promises "1–2 hops". Any column the join cannot resolve falls through to `build-dataset.ts:266-272`: a dimension two hops away (snowflake), a dimension with no CSV, a column missing from a CSV, or a key with no match. That fallback writes `syntheticNumber(...)` or a random pick from `SAMPLE_POOLS` (`:105-118`, whose hard-coded vocabulary is 'Cloud', 'Cybersecurity', 'Data & AI', ...) into the row. The importer still pushes a single `mapped` entry, "hydrated via active TMDL relationships" (`:277-282`). Nothing records which columns, or how many cells, were invented. The result is a dashboard built from a real CSV export that shows real revenue split across category names that do not exist in the source, and the report gives no warning. The LLD's non-goal ("never … silently faked") is broken in exactly the mode users will trust most. The remedy has two parts. First, walk the M:1 graph from the fact table, reusing `computeConnectedTables` but keeping the path so each hop can be joined. Second, count fallback cells per field and emit one `approximated` entry per field, such as `"category: 3/3 values synthetic (no join path / no CSV)"`. Better still, refuse to mix: fail the field, or leave it null, rather than draw from a pool. **Certainty 4.** `p4_csv_mix.mts` builds Sales → Products → Categories with CSVs where every row's category is "Hardware":

```
rows: [{"revenue":100,"category":"Cybersecurity"},{"revenue":100,"category":"Cybersecurity"},{"revenue":500,"category":"Data & AI"}]
  dataset | Sales.csv (+ 1 joined dimension CSVs) | 3 rows | hydrated via active TMDL relationships
validationErrors: []
```

### 2. High (correctness): "simple" aggregates over dimension tables are computed at fact grain, so KPIs are inflated and the report says "mapped directly"

`classifyDaxMeasure` (`scripts/powerbi/parse-dax.ts:105-124`) treats `COUNTROWS(Customers)` as `{simple, table: Customers, column: <key>, aggregate: 'count'}` and `SUM(Products[ListPrice])` as a simple sum. `resolveMeasureProj` (`map-visuals.ts:316-355`) then registers that column on the single denormalised fact-grain dataset, whatever table it came from, and reports "simple DAX aggregate mapped directly". On the fact grain, `count` is `rows.length` (`src/data/transforms.ts:195`), so a dimension count becomes a fact-row count, and a sum of a dimension attribute is multiplied by its fan-out. The remedy belongs in `resolveMeasureProj`: compare `cls.table` with `primaryFactTable`. `COUNTROWS(dim)` should become `distinct` of the fact-side foreign key. `DISTINCTCOUNT` on a dimension column stays correct. `SUM`/`AVERAGE` on the one side of a relationship should be classified `complex` (grain mismatch) and reported, not mapped. **Certainty 4** (`p1.out`, 8 fact rows, 3 customers, 2 products):

```
customers            { field: 'customerkey', aggregate: 'count', value: 8 }  Power BI COUNTROWS(Customers) = 3
catalogue_list_price { field: 'listprice', aggregate: 'sum', value: 260 }  Power BI SUM(Products[ListPrice]) = 110
[mapped] measure | Sales.Customer Count | count(customerkey) | simple DAX aggregate mapped directly
```

### 3. High (correctness): the cartesian and aggregation mappers drop visual semantics and report the result as "mapped"

Several branches lose meaning without a report entry. All of the following are in `p1.out`, with `validationErrors: []`.

`hundredPercentStackedColumnChart` and `hundredPercentStackedBarChart` are listed among the cartesian types (`map-visuals.ts:787-799`), but nothing emits `stack: 'normalize'`. The 100% chart becomes an absolute stacked bar, reported as `mapped … sum(revenue) by name grouped by product`.

When a Series is present, every Y measure after the first is discarded. The final `else` (`:955-1003`) uses only `primaryY`, while the fold branch is gated on `!series` (`:912`). The case is reported as `mapped … sum(revenue) by name grouped by product`, and "Units" disappears.

`allUniqueY` deduplicates by dataset field (`:851-853`). `Total Revenue = SUM(Sales[Revenue])` and `Avg Revenue = AVERAGE(Sales[Revenue])` collapse into one, and the average vanishes.

The multi-measure fold hard-codes `aggregate: 'sum'` on `value` (`:914-918`, `:938`). An `AVERAGE` measure in a fold is summed (`average_and_units` emits `fold: [revenue, qty]` with `sum`), and the report says "multi-measure fold".

The combo branch (`:855-911`) ignores the Series bucket entirely. Its approximated note mentions only the dual axis.

`areaChart` with a Series is overlapping in Power BI, but it is emitted as a default Vega-Lite area with `color`, which stacks.

`mapPbiAggFn` (`:102-117`) maps every code outside 1–5 to `sum` through its `default` branch. A median, standard deviation or variance Aggregation projection becomes a sum (`median_revenue … value: 1900`, against a true median of 100), reported as `mapped … sum(revenue)`. I did not confirm the exact Power BI enum values for 6–8 against Microsoft source. The default branch is the defect whatever they are.

The remedy is structural (see finding 8). Make each mapper return a plan that lists what it consumed, and have the loop push an `approximated` entry for every projection that the plan did not consume. A dropped measure then cannot go unreported. Give `hundredPercent*` a `stack: 'normalize'` entry in the visual table, and make unknown aggregation codes a skip instead of a `default`.

### 4. Medium (correctness): ratio measures are misread as "unit scaling", so the KPI shows the numerator

`isUnitDenominator` (`parse-dax.ts:61-64`) accepts any denominator token that contains `unit`, `scale`, `divisor` and so on. `DIVIDE(SUM(Sales[Revenue]), [Units])` (revenue per unit) and `SUM(Sales[Revenue]) / [Unit Price]` are classified `unit-scaled`, so the emitted KPI is `sum(revenue)`. The report puts it under Approximated, but with a reason that is false and reassuring: "unit-scaling denominator [Units] dropped; use d3-format compact scaling instead". A reader is told the number is right and only the formatting changed. The heuristic exists for the `[_Denominator]` pattern in the sample templates. Resolve the referenced measure instead (`findMeasure` is already imported). Treat the denominator as unit scaling only when it resolves to a constant (`1000`, a `SWITCH` of powers of ten, or a parameter table of constants); otherwise classify it `complex`. **Certainty 4** (`p1.out`: `revenue_per_unit … aggregate: 'sum', value: 1900`, against Power BI's 100; `p2.out` shows the same for `[Unit Price]`).

### 5. Medium (correctness/ops): the write path overwrites existing dashboards without asking, and leaves invalid files behind on failure

`emit.ts:176-187` calls `writeFileSync` on the fixture and the spec unconditionally, then validates, then writes the report. No `existsSync` check, `--force` flag or backup exists anywhere in `cli.ts` or `emit.ts`. The dashboard id comes from the page display name (`emit.ts:107`), so a Power BI page titled "Revenue Overview" replaces `dashboards/revenue-overview.dashboard.yaml`. When validation then fails, the CLI exits 1 (`cli.ts:98-102`) and leaves the invalid spec in `dashboards/`, where it breaks `spec:validate` and therefore `verify` for everyone. The writes are also not atomic: the fixture is replaced before the spec, so a crash between the two leaves them out of sync. Because this runs as an npm script, the `guard-paths` hook never sees these writes. The remedy is to refuse an existing `specPath` unless `--force` is given, validate in the temp directory first (the `--dry-run` branch at `emit.ts:153-164` already does exactly this), and copy into place only on success. **Certainty 4** (`p3.out`, run against a copy of the real spec in the proofs directory):

```
dashboardId from page "Revenue Overview": revenue-overview
existing spec overwritten: true (before 4105 bytes, after 686 bytes)
```

Fixtures are safer by accident. `toDashboardId` produces only `[a-z0-9-]`, and every existing fixture uses underscores (`sales_daily.json`, `sp500_*.json`), so the importer cannot collide with today's fixtures. It does overwrite its own earlier output, and it would overwrite any future hyphenated fixture.

### 6. Medium (correctness): parser inputs outside the subset degrade silently

`parse-tmdl.ts:24-28,135` treats only tab characters as indentation. TMDL written with spaces parses to a table with zero columns and zero measures, and no error is raised. Downstream, every projection then resolves as `nominal` (`map-visuals.ts:260`) or as "measure definition not found", which sends the reader looking for the wrong cause. A measure whose expression begins on the header line and continues on deeper lines (`measure Net = SUM(..) -` followed by `SUM(..)`) is truncated to its first line (`:182-183`). I have not confirmed that this form is valid TMDL, so treat that part as unverified. `stripDaxComments` (`parse-dax.ts:16-22`) strips `--` and `//` inside string literals: `IF(SUM(Sales[A]) > 0, "--", "n/a")` becomes `IF(SUM(Sales[A]) > 0, "`, and that truncated text is what the report prints. Hierarchy levels in a visual's Category (PBIR `HierarchyLevel`) become kind `Other` and are skipped with the generic "missing mappable Category" message. Calculated tables, hierarchies, quoted names containing `.` and `''`, and inactive relationships all parse correctly (see Checked and cleared). The remedy is a parse-time warning list: unknown indentation, unknown top-level keywords and unclosed fences, surfaced in the report. **Certainty 4** (`p2.out`: `space-indented table: columns, measures {"columns":[],"measures":[]}`).

### 7. Check input paths against the selected directories

Validate input paths before reading project and CSV files. Test that files outside the selected directories are rejected. Output names already use a restricted dashboard id.

### 8. Missed code-judo and file size: `map-visuals.ts` is one 880-line closure with a visual-type `if` chain

`mapPageToDashboard` runs from `:237` to `:1124`. Inside it are three resolver closures (`:257-445`), six visual branches (`:501-1025`), slicers (`:1027-1100`) and field and layout assembly. The type knowledge is spread over four sets (`CHROME_TYPES`, `MAP_TYPES`, `SLICER_TYPES`, `KNOWN_VISUAL_TYPES`, `:23-69`), 26 `vis.visualType ===` comparisons (the 11-way `||` at `:788-799`), and three derived booleans (`isHorizontal`, `isClustered`, `isCombo`, `:824-833`). `KNOWN_VISUAL_TYPES` lists seven types (`ribbonChart`, `funnel`, `treemap`, `gauge`, `kpi`, `multiRowCard`, `decompositionTreeVisual`) whose only effect is to change the skip message from "custom visual" to "not mapped in v1". Every branch repeats the same shape: resolve buckets, skip if missing, choose a title with a fallback, `makeUniqueId`, assign `panels[id] = { title, dataset, kind, renderer, … }`, `placed.push`, then push to `report.*`. The file contains 36 `report.*.push` calls, 6 `placed.push` calls, 16 `type: 'quantitative'` literals and 17 `?? 'sum'` fallbacks. Slice question 1 gives the worked decomposition. **Certainty 2** (pointed at lines; the counts come from `grep -c`).

### 9. Boundary and type: optional aggregates and cast-parsed JSON hide the real invariants

`ResolvedField.aggregate` is optional (`map-visuals.ts:173`), yet every value role needs one, so 17 call sites write `x.aggregate ?? 'sum'`. That fallback is the same silent default as finding 3. It should be required on a `MeasureField` type and absent from a `DimensionField` type. `read-pbip.ts` parses `visual.json` through about 20 `as Record<string, unknown>` casts and silent defaults: a missing `position` becomes `0,0,0,0`, and a missing `visualType` becomes `'unknown'` and is then reported as "custom visual 'unknown'". The repo already uses Zod at every other boundary. A `PbirVisualJson` Zod schema with `.passthrough()` would delete the casts and turn shape surprises into report entries. **Certainty 2.**

### 10. Legibility and modularity: sample-template heuristics sit in general code paths

`parse-dax.ts:77` skips tables whose names start with `TBL`, `FP ` or `NR`, which are the fixture templates' helper-table prefixes. `detectPrimaryFactTable` breaks ties on `/sales/i` (`map-visuals.ts:152-155`). The placeholder `signed` flag comes from `/var|diff|delta|change/` on the measure name (`:386`). `SAMPLE_POOLS` puts fixture vocabulary into user data (finding 1). `coerceCsvValue` rounds every quantitative CSV value to two decimals (`build-dataset.ts:96`), so a ratio of 0.125 becomes 0.13, and non-numeric values become `0`. These should live in one named `heuristics.ts` with a comment naming the template each one serves, so that removing a fixture-specific rule is a visible decision. **Certainty 2.**

## Checked and cleared

The importer derives output paths from a normalized dashboard id and fixed output directories.

`parseTableColumnRef` and `splitDeclaration` handle quoted identifiers, `''` escapes and dots inside quotes correctly (`p2.out`: `["Sales.EU","Cust's Key","Dim.Cust","Key",false]`). Inactive relationships are parsed and correctly excluded from fact detection, connectivity and joins. Calculated tables and calculated columns keep their typed columns, and hierarchies are skipped harmlessly.

Unknown visual types, visuals with no projections, hidden visuals, chrome, maps and disconnected slicers all produce explicit `skipped` entries (`p2.out`). These paths are honest.

`map-layout.ts` is a clean, pure, well-commented module. The overlap/z-order handling and the span allocator are reasonable, and every split or move is reported. Leave it alone.

`map-format.ts` is small and validates every output through the real `D3FormatString` schema (`safeD3`). Its one silent gap is minor: Power BI scaling commas (`#,0,,"M"`) lose the scaling without an approximated note, but the value shown is still correct.

`--dry-run` validates in a `mkdtemp` directory and cleans up in `finally` (`emit.ts:153-164`), which is the right shape for the real write path too.

The deterministic PRNG and seeding (`mulberry32` plus an FNV hash of the dashboard id) make the goldens stable.

`npx vitest run tests/unit/powerbi-golden.test.ts tests/unit/powerbi-importer.test.ts` passes: 2 files, 13 tests.

## Slice questions

**1. Decomposing `map-visuals.ts`.** The natural seams already exist inside the function. They are hidden because everything closes over `model`, `registry`, `fieldFormats`, `report` and `loggedMeasures`.

`model-graph.ts` takes `detectPrimaryFactTable` and `computeConnectedTables` (`:120-170`). These are pure model analysis, and `build-dataset.ts` needs the same graph to fix finding 1.

`resolve-fields.ts` takes `FieldRegistry` (`:179-210`) and `resolveColumnProj`, `resolveMeasureProj` and `resolveValueProjections` (`:257-445`). Turn them into a class `FieldResolver(model, primaryFactTable, report)` whose methods return `DimensionField | MeasureField`, with `aggregate` required on `MeasureField`. This is also where the grain check from finding 2 belongs.

`encodings.ts` holds the channel builders that are now copied about ten times: `measureChannel(f)` replaces every `{ field, aggregate: f.aggregate ?? 'sum', type: 'quantitative', title }`, `tooltipFor(fields)`, and `orient(isHorizontal, cat, val)`, which replaces the duplicated horizontal/vertical encoding objects at `:919-931` and `:974-995`.

`visual-mappers.ts` holds one function per family, driven by a typed table that replaces the four sets and the `||` chain:

```ts
type Family =
  | { family: 'skip'; reason: string } // chrome, maps, unmapped built-ins
  | { family: 'slicer' }
  | { family: 'kpi' }
  | { family: 'table'; pivot: boolean }
  | { family: 'waterfall' }
  | { family: 'scatter' }
  | { family: 'arc'; innerRadius: number }
  | {
      family: 'cartesian';
      mark: 'bar' | 'line' | 'area';
      orient: 'v' | 'h';
      grouping: 'stacked' | 'clustered' | 'normalized' | 'overlap';
      combo?: boolean;
    };

const VISUALS: Record<string, Family> = {
  shape: { family: 'skip', reason: 'decorative chrome' } /* … */,
  azureMap: { family: 'skip', reason: 'map visuals are unsupported (…)' },
  funnel: { family: 'skip', reason: 'not mapped in v1' },
  card: { family: 'kpi' },
  cardVisual: { family: 'kpi' },
  tableEx: { family: 'table', pivot: false },
  pivotTable: { family: 'table', pivot: true },
  lineChart: { family: 'cartesian', mark: 'line', orient: 'v', grouping: 'overlap' },
  areaChart: { family: 'cartesian', mark: 'area', orient: 'v', grouping: 'overlap' },
  stackedAreaChart: { family: 'cartesian', mark: 'area', orient: 'v', grouping: 'stacked' },
  clusteredBarChart: { family: 'cartesian', mark: 'bar', orient: 'h', grouping: 'clustered' },
  hundredPercentStackedColumnChart: {
    family: 'cartesian',
    mark: 'bar',
    orient: 'v',
    grouping: 'normalized',
  },
  lineClusteredColumnComboChart: {
    family: 'cartesian',
    mark: 'bar',
    orient: 'v',
    grouping: 'clustered',
    combo: true,
  },
  /* … */
};

interface MapOutcome {
  // what every mapper returns; the loop does the rest
  panel: Omit<PanelSpec, 'title' | 'dataset'>;
  kind: PlacedPanel['kind'];
  defaultTitle: string;
  detail: string;
  consumed: PbirProjection[]; // anything not consumed => one approximated entry, automatically
  approximations: string[];
}
type Mapper<F> = (vis: PbirVisual, f: F, fields: FieldResolver) => MapOutcome | { skip: string };
```

The loop becomes `const fam = VISUALS[vis.visualType] ?? { family: 'skip', reason: \`custom visual "${vis.visualType}"\` }`, then `MAPPERS[fam.family](vis, fam, resolver)`. After that comes one shared block that resolves the title (one `TITLE_PLACEHOLDER`regex instead of the three variants at`:514`, `:577`, `:819`), calls `makeUniqueId`, assigns `panels[id] = { title, dataset, ...panel }`, calls `placed.push`, files `mapped`or`approximated`, and reports every projection that is not in `consumed`. `slicers.ts`takes the post-pass at`:1027-1100` unchanged.

What disappears: the four sets, the `||` chain and the three booleans (about 60 lines become a table of about 40); the per-branch skip/title/id/placement/report boilerplate (6 × 15–20 lines become about 25 in one place); the duplicated channel and tooltip literals (about 120 lines become about 30); and 17 `?? 'sum'` fallbacks. That is roughly 220–260 of 1,124 lines deleted. The resolvers (about 190 lines), slicers (about 75), model graph (about 50) and the actual encoding decisions (about 250) are moved, not deleted. The real win is the `consumed` contract and the `grouping` field: they make findings 3 and 9 impossible to write by accident, and they make "100% stacked" a one-line table entry plus `stack: 'normalize'` in one place. No file would exceed about 350 lines.

**2. What fails silently?** At least five inputs produce a wrong spec with no warning, or with a falsely reassuring one, and `validationErrors: []` every time (`p1.out`, `p4.out`):

- a snowflake or missing dimension CSV, which yields invented category values under "hydrated" (finding 1);
- `COUNTROWS(dimension)` or `SUM(dimension[col])`, which yields fan-out inflated KPIs (8 against 3, 260 against 110) under "simple DAX aggregate mapped directly" (finding 2);
- a 100%-stacked chart rendered as absolute, a second Y measure dropped when a legend is present, `AVERAGE` and `SUM` of the same column collapsed, an `AVERAGE` summed inside a fold, combo series ignored, overlapping areas stacked, and a median aggregation turned into a sum, all of them "mapped" (finding 3);
- `DIVIDE(SUM(x), [Units])`, which shows the numerator, labelled as a harmless unit-scaling approximation (finding 4);
- space-indented TMDL, which parses to an empty model with no parse error (finding 6).

Unknown visual types, missing projections, hidden visuals and disconnected slicers are reported honestly.

**3. Is the import report honest about what was lost?** Not fully. The report format can express every loss: a `ReportEntry` with category `visual` or `measure` and a free-text detail. The mapper simply does not record most of them. Code that drops or approximates without a report entry: extra Y measures (`:955`), measures deduplicated by field (`:851`), fold aggregation (`:916`), combo series, 100% normalisation, aggregation codes beyond 5 (`:102-117`), second and later Category or Series columns (`.find` at `:801-802`), slicer "edit interactions" (every filter is applied to every panel, `:1092`), CSV fallback cells (`build-dataset.ts:266`), and CSV numeric rounding and `0`-coercion (`build-dataset.ts:96`). The report also has no severity. "Row split into 2 rows" sits beside "complex DAX bound to synthetic placeholder column" in the same Approximated table, and the header's `Validation: PASS` reflects only schema and compile checks. I recommend splitting Approximated into "values may differ" and "presentation differs", and enforcing completeness with the `consumed` contract described in question 1.

**4. What stops an import from overwriting an existing dashboard or fixture?** Nothing. `emit.ts:180-181` writes unconditionally, the id defaults to a slug of the page title, and `--id` can name any existing dashboard. Because the CLI is an npm script, `guard-paths` and `post-edit` never run on these writes. Only `verify`/CI catches a broken result afterwards, and it cannot catch a valid but different overwrite at all; that only shows up in a `git diff`. A failed import still leaves its spec in `dashboards/` and exits 1 (`cli.ts:98-102`). Fixture collisions with today's files are impossible only because the existing fixtures use underscores (finding 5, certainty 4).

**5. Pie and dual-axis: recorded, and the right call?** Only half of it is recorded. Combo charts get an `approximated` entry, "combo chart mapped to dual-axis Vega-Lite bar+line layer" (`map-visuals.ts:906-911`), but the entry does not say that this breaks a DESIGN.md rule. Pie and donut charts are filed under **Mapped** (`:778-784`; golden `item-highlighting-2.import-report.md:13`, under `## Mapped (6)`). The model.md gotcha 14 is therefore wrong to say that both are emitted as "approximated". Against the contract this is the wrong call. DESIGN.md says "Don't use dual y-axes without an ADR" (`DESIGN.md:438`) and "Don't use pie or donut charts with more than 5 slices; use a sorted bar" (`:440`), and the chart-choice skill caps pies at 3 slices. Nothing in `/import-template` runs design-reviewer, so nothing ever flags these. The cheapest consistent policy is to emit what the design system prescribes and record the Power BI original. A pie or donut becomes a sorted bar (`sort: '-x'` already exists for horizontal bars), and a combo becomes either a shared-scale layer when both measures share a format, or two vertically stacked panels. Each should get an `approximated` entry naming the DESIGN.md rule. If faithful reproduction is the product goal, that is an exception to DESIGN.md and needs an ADR. It should not be a silent default inside a script.

**6. Goldens: behaviour or incidental output?** Mostly incidental, and blind to the real defects. `powerbi-golden.test.ts:39-40` compares `yamlText` and `reportMarkdown` byte for byte. Two things follow.

First, the fixture rows are never compared: `checkSpecFile` checks only that the first row has the declared fields. The CSV join, which is the subject of finding 1, has no assertion beyond the row count in the report text.

Second, the report golden freezes Prettier's column padding. Changing the wording of one detail cell rewrites every line of that table, so reviewers learn to regenerate goldens rather than read them.

The four fixtures contain no combo, pie, area, 100%-stacked or Aggregation projection, no `COUNTROWS` or dimension-side aggregate, and no snowflake (visual types counted with `grep` over `tests/fixtures/powerbi`). So the goldens would catch none of findings 1 to 4; findings 2 and 3 in particular would be frozen as "correct" the moment a fixture exercised them. The spec YAML golden is reasonable, since the spec is the product. Behavioural tests would compute KPI and grouped values from the emitted spec and fixture with `aggregate`/`groupAggregate` and assert them against hand-computed Power BI answers for a small CSV fixture, as `p1_silent_wrong.mts` does, and would assert report entries structurally (`report.approximated` contains X) rather than as Markdown bytes.

**7. Path handling.** See finding 7 for the distinction between input and output paths.

## Not covered

- `scripts/powerbi/pbix_to_pbip.py` (468 lines): not read beyond its mention in the skill, and not run (it needs `pbixray`).
- Visual rendering of imported specs: I did not run the app or e2e (both forbidden), so findings stop at certainty 4. The 100%-stacked and stacked-area claims rest on Vega-Lite's documented default stacking for `bar` and `area` with `color`, not on a render.
- The exact Power BI `QueryAggregateFunction` codes 6–8 were not confirmed against Microsoft source. The finding does not depend on them.
- Whether TMDL permits an expression that starts on the header line and continues on deeper lines (part of finding 6) is unverified.
