# Factory Phase 3: universal transform & semantic layer — Design

**Status:** Proposed (2026-12-09; Horizon 1 blueprint — implementation deferred pending §1 gates).
**References:**
[Phase 4: headless runs](./phase-4.md) ·
[Dashboard schema](../../src/spec/schema.ts) ·
[Transforms](../../src/data/transforms.ts) ·
[Dataset loader](../../src/data/useDatasets.ts) ·
[ADR-002: Chart authoring layer](../adr/ADR-002-chart-authoring-layer.md) ·
[ADR-006: Open backend & semantic interoperability](../adr/ADR-006-open-backend-and-semantic-interoperability.md) ·
[Gate 1: token architecture](../tokens/gate-1.md) ·
[Gate 4: LLD system](../lld/gate-4.md) ·
[Interactions LLD](../interactions/lld.md) ·
[Power BI importer LLD](../powerbi-importer/lld.md)

---

## 1. Purpose, scope, and deferral boundaries

Today every dashboard reads a static JSON fixture (`source: 'fixture'`) into browser memory via `loadDataset` (`src/data/useDatasets.ts`), runs client-side filters, intervals, and rollups in `src/data/transforms.ts`, and duplicates formatting across raw `D3FormatString` specifiers and Flint `DatasetCommon.semantics`. That keeps v1 deterministic, but leaves four architectural debts called out across earlier gates:

1. **No server-side pushdown for `source: 'api'`:** `DatasetSpec` (`src/spec/schema.ts`) already reserves `source: 'api'` with an `endpoint` path, yet `loadDataset` simply fetches a full row array and `checkSpecFile` (`scripts/lib/specs.ts`) skips fixture loading and row checks for API datasets (schema, semantic-type and panel compile checks still run).
2. **Duplicated format and semantic definitions:** Per `docs/tokens/gate-1.md` (§ Not done / deferred #4) and `docs/adr/ADR-002-chart-authoring-layer.md` (§ Consequences), `tokens/format.json` exists, yet panel specs still repeat raw d3-format strings while Flint reads `datasets.<id>.semantics` (`DatasetCommon.semantics`).
3. **Field-only KPI comparisons:** Per `docs/lld/gate-4.md` (§ Open questions #2 & Decisions #2), `KpiComparison` (`docs/lld/kpi-value.props.ts`) only supports `compareTo.field` (e.g. `previous_close`), deferring calendar period offsets (YoY, MoM, WoW, YTD) to the semantic layer.
4. **Complex DAX gaps in Power BI imports:** Per `docs/powerbi-importer/lld.md` (§1 Non-goals, §4.2) and `scripts/powerbi/parse-dax.ts` (`classifyDaxMeasure`), unit-scaled wrappers and complex DAX (`SAMEPERIODLASTYEAR`, `DATEADD`, `TOTALYTD`, `CALCULATE`, `VAR ... RETURN`, `DIVIDE`) are logged as approximated or skipped rather than bound to named semantic measures.

### Explicit gate & deferral boundaries

**No runtime, schema, or build-script code is modified in this milestone.** Implementing Phase 3 (`src/spec/schema.ts`, `dashboards/dashboard.schema.json`, `src/data/transforms.ts`, `src/data/useDatasets.ts`, `src/renderers/KpiCard.tsx`, `scripts/lib/specs.ts`, or MCP servers) is **explicitly deferred** until all four prerequisites are satisfied:

1. **Tier 0 harness stabilization is complete** (`scripts/factory/lib.ts` telemetry, `profile-fixture.ts` / `render-panel.ts` headless tooling, model-pinning confound fixes, and ADR-002 benchmark fixtures).
2. **`factory.yml` calibration runs and the ADR-002 revisit complete** (`docs/factory/phase-4.md` §9.4), so the harness and schema surface under test are not mutated mid-benchmark.
3. **A formal Phase 3 package LLD gate is approved** (`docs/lld/gate-4.md` § Not done / deferred), adding package LLDs for the `format` module and semantic layer outside `docs/lld/` (e.g. `docs/format/lld.md`, `docs/semantic/lld.md`, following `docs/interactions/lld.md` and `docs/powerbi-importer/lld.md`) so `scripts/catalog/build.ts` and `pnpm run lld:check` (`scripts/lld/check.ts`) remain strictly clean and unaffected.
4. **Zod 4 upgrade** (§4.5): done (2026-12-23).

---

## 2. Universal transform & aggregation pipeline

### 2.1 Current client-side contract (`src/data/transforms.ts`)

Every renderer currently consumes filtered `Row[]` produced in the browser by `applyFilters` and pure aggregation helpers in `src/data/transforms.ts`:

| Helper / symbol                                          | Current behavior                                                                                                                                                                                                                                                                                                | Callers                                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `applyFilters(rows, panelId, filters, state, intervals)` | Exact string match on `FilterSpec.field` (`selectedValues`) + inclusive `IntervalValue` bounds via `intervalKey`                                                                                                                                                                                                | `Dashboard` page / panel wiring                                                                      |
| `resolveIntervals` & `INTERVAL_TIME_UNITS`               | Maps Vega-Lite `x.timeUnit` (`utcyearmonthdate` → `day`, `utcyearweek` → `week`, `utcyearmonth` → `month`) to `Period`                                                                                                                                                                                          | `src/spec/schema.ts`, `src/data/transforms.ts`                                                       |
| `periodStart(t, unit)` & `nextPeriodStart(t, unit)`      | UTC calendar bucketing; weeks start Sunday and split at `Date.UTC(y, 0, 1)` to match Vega-Lite `utcyearweek`                                                                                                                                                                                                    | `intervalKey`, `normalizeInterval`, `brushToInterval`, `intervalToBrush`, `trendSeries`              |
| `aggregate(rows, field, op)`                             | Scalar `sum`, `mean`, `min`, `max` (`NaN` when no finite value); `count` and `distinct` (`0` when empty)                                                                                                                                                                                                        | `KpiCard` (`src/renderers/KpiCard.tsx`), `groupAggregate`                                            |
| `groupAggregate(rows, keys, field, op)`                  | Preserves first-seen group order; supports `sum`, `mean`, `count`                                                                                                                                                                                                                                               | `rankRows` (`src/components/d3/chartRows.ts`), `buildPlotlyFigure` (`src/renderers/plotlyFigure.ts`) |
| `trendSeries(rows, x, field, op, timeUnit)`              | Without `timeUnit`, groups and orders by `orderKey(x)`. With `timeUnit`, buckets dates by `periodStart`, orders by UTC bucket start, and with more than 2 buckets drops a first/last bucket with fewer distinct days than `min(upper-middle observed day count, calendar length)`. Returns `(number \| null)[]` | `KpiCard` → `Sparkline`                                                                              |

### 2.2 Server pushdown vs client parity for `source: 'api'`

When a dataset declares `source: 'api'`, shipping 100k+ raw rows to the browser defeats the endpoint contract, while letting the server invent its own rounding, timezone, or week-boundary rules would cause silent drift between fixture dashboards and API dashboards. Phase 3 resolves this with a **canonical Query IR** shared between client execution (`transforms.ts`) and API request serialization (`useDatasets.ts`):

```ts
export interface DatasetQuery {
  /** Select / multiselect predicates (AND across filters, IN within a filter). */
  where: Array<{ field: string; in: string[] }>;
  /** Inclusive interval predicates aligned to UTC calendar grains. */
  intervals: Array<{ field: string; unit?: Period; from: number; to: number }>;
  /** Optional group-by dimensions + measure/aggregate requests (for server pushdown). */
  groupBy?: Array<{ field: string; timeUnit?: Period }>;
  measures?: Array<{ id: string; field?: string; op: AggregateOp }>;
  /** Optional deterministic sort & row cap (matching DataTable / RankedBars limits). */
  orderBy?: Array<{ field: string; dir: 'asc' | 'desc' }>;
  limit?: number;
}
```

#### Parity invariants (client fixture mode == server `source: 'api'` mode)

1. **UTC calendar-period parity:** Server endpoints implementing `timeUnit: 'day' | 'week' | 'month'` **must** match `periodStart` / `nextPeriodStart` in `src/data/transforms.ts` — specifically UTC boundaries, Sunday-start weeks, and the 1 January year split matching Vega-Lite's `utcyearweek`. Endpoints that cannot emit Vega-Lite-compatible Sunday-split weeks must pre-bucket or declare `granularity` in the dataset contract rather than silently shifting week labels.
2. **Interval bound flooring:** Just like `normalizeInterval` and `applyFilters`, an interval `{ from, to, unit }` matches a row iff `periodStart(row[field], unit)` lies in `[from, to]` inclusive.
3. **Partial-period flagging:** With `timeUnit`, `trendSeries` currently drops a leading or trailing period only when there are more than two buckets and its distinct-day count is below the smaller of the upper-middle observed day count (`sizes[floor(n/2)]` of the sorted per-bucket counts) and the calendar length of the period. Without `timeUnit`, it keeps every group it forms. In either mode, it skips rows with a missing, empty or unorderable `x` value. Under server pushdown, pre-aggregated rows lose daily cardinality, so the API response envelope (§4.1) carries `meta.partialPeriods?: Record<string, boolean>` (or `dayCount` per bucket) so `Sparkline` (`KpiCard.tsx`) and `scripts/profile-fixture.ts` preserve the exact partial-period guard without dropping valid pre-aggregated months.
4. **Empty & null semantics:** `aggregate` returns `NaN` (`null` over JSON) for `sum`, `mean`, `min` and `max` over empty sets or missing numeric values — never `0` (`count` and `distinct` return `0` when empty) — so `FormattedValue` renders `—` and `computeDeltas` (`src/components/panels/kpi-value.tsx`) suppresses misleading `-100%` deltas.
5. **Two-tier execution mode (`mode`):**
   - `raw`: Endpoint returns `Row[]` (filtered or full); client executes `transforms.ts` identically to fixtures (smallest step for initial API endpoints).
   - `pushdown`: Endpoint accepts `DatasetQuery` (`POST` or canonical query params) per panel or batched per dashboard and returns pre-aggregated `Row[]` keyed by the panel's requested `measures` and `groupBy`. Panels whose engine still computes transforms natively (e.g. Vega-Lite `transform` / `bin` / `timeUnit`, or Flint templates) receive the lowest common grain declared by the panel rather than double-aggregating.

### 2.3 Open-source backend sources (`SQLite`, `DuckDB`, `PostgreSQL`, `GraphQL`)

A core architectural boundary of Dashboard Factory ([ADR-006](../adr/ADR-006-open-backend-and-semantic-interoperability.md)) is that the **underlying data backend stays open-source and self-hostable** — never locked into Microsoft Fabric or any single cloud BI ecosystem. The Phase 3 backend query layer compiles `DatasetQuery` against four first-class open-source backend adapters:

| Backend source | Role & sweet spot                                                                                   | `DatasetQuery` execution strategy                                                                                                                       | Parity notes                                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SQLite**     | Embedded, single-file relational store for local dev, edge/desktop apps, and small operational data | Parameterized SQL builder (`WHERE IN`, `GROUP BY`, `ORDER BY`, `LIMIT`) over `raw` or `pushdown` mode                                                   | Express UTC day/week/month bucketing with explicit UTC date expressions matching `periodStart` / Sunday-split `utcyearweek`; preserve `NULL` aggregates (never `0`) |
| **DuckDB**     | Embedded analytical OLAP engine for fast aggregations, Parquet/CSV/Iceberg files, and CI parity     | Columnar SQL pushdown (`GROUP BY`, window/period-offset CTEs, ratio aggregates after grouping); ideal reference engine for offline contract tests       | Align `date_trunc` / Sunday-split week logic to `periodStart` (`src/data/transforms.ts`); supports high-cardinality scans without shipping raw rows to browser      |
| **PostgreSQL** | Production multi-user relational/analytical database with indexing, views, and RBAC/RLS             | Parameterized SQL pushdown with CTEs for `PeriodOffsetExpr` and `RatioMeasureExpr`; supports connection pooling and role-scoped queries                 | Enforce `AT TIME ZONE 'UTC'` on all temporal bucketing and interval predicates; return `meta.partialPeriods` / `meta.asOf` from query metadata                      |
| **GraphQL**    | Schema-typed API gateway for federated services and operational backends without direct SQL         | Typed GraphQL query/variable compiler mapping `where`, `intervals`, `groupBy`, `measures`, `orderBy`, and `limit` onto declared schema fields/resolvers | Supports `raw` mode (fetch typed nodes + client `transforms.ts`) when a GraphQL server lacks server-side group-by, and `pushdown` mode for analytical resolvers     |

```mermaid
flowchart LR
  subgraph Sources["Open-Source Data Sources"]
    SQLite["SQLite"]
    DuckDB["DuckDB"]
    Postgres["PostgreSQL"]
    GraphQL["GraphQL"]
  end

  OM["OpenMetadata Data Catalog (MCP + REST)"]
  Ossie["Apache Ossie Semantic Model (YAML/JSON)"]
  PBIModel["Power BI Semantic Model (.pbip / TMDL)"]
  OtherBI["Other BI Semantic Models"]
  Compiler["Semantic & Query Compiler (DatasetQuery)"]
  SB["Storybook UI/Viz Catalog (MCP + catalog.json)"]
  Spec["DashboardSpec (dashboards/*.dashboard.yaml)"]

  SQLite & DuckDB & Postgres & GraphQL --> OM
  OM -->|"Schemas, lineage & glossary"| Ossie
  OM -->|"Synthesize / sync"| PBIModel
  Ossie <-->|"apache/ossie-converters"| PBIModel
  Ossie <-->|"apache/ossie-converters"| OtherBI

  Ossie --> Compiler
  Compiler --> SQLite & DuckDB & Postgres & GraphQL
  Compiler -.->|"Optional live DAX / RLS"| PBIModel

  Ossie -->|"Measures, grains & formats"| Spec
  SB -->|"Components, renderers & tokens"| Spec
  Spec -->|"source: api"| Compiler
```

Backend connection details and credentials live **only** in server configuration / environment variables — never inside `dashboards/*.dashboard.yaml` specs, `catalog.json`, or `run.json`. Dashboard specs reference only relative `/api/...` endpoints and declared semantic dataset/measure IDs.

### 2.4 Data catalog discovery & dual-catalog factory loop (`OpenMetadata` ↔ `Storybook`)

In Phase 3, Dashboard Factory will operate as a **two-catalog assembly line** (proposed; today `.mcp.json` registers only `playwright`, `context7` and `storybook`) ([ADR-006](../adr/ADR-006-open-backend-and-semantic-interoperability.md)):

1. **Discover via OpenMetadata (Data Catalog):** The factory connects to **OpenMetadata** (via its MCP server `{OMURL}/mcp` or REST API) to inspect database/API services (**SQLite**, **DuckDB**, **PostgreSQL**, **GraphQL**, and cataloged **Power BI** assets): table schemas, primary/foreign-key joins, column profiles, data quality checks, lineage, and business glossary terms.
2. **Synthesize the backend semantic model:** From that catalog metadata plus a dashboard brief, the factory builds its own governed semantic model targeting either:
   - **Open-source semantic model:** an **Apache Ossie** YAML/JSON model backed by SQLite, DuckDB, PostgreSQL, or GraphQL (executed via the `DatasetQuery` compiler), **or**
   - **Power BI Semantic Model:** a `.pbip`/TMDL semantic model emitted via `apache/ossie-converters` (or authored via the Power BI Authoring MCP server) for teams standardizing on Power BI / Fabric.
3. **Connect to Storybook (UI & Visualization Catalog) to build the frontend via spec:** Once the semantic model defines the available measures, dimensions, temporal grains, polarity, and format tokens, the factory queries **Storybook** (`http://localhost:6006/mcp`) and `catalog.json` to select the right built panel organisms (`kpi-card`, `data-table`, `chart-panel`), chart engines ([ADR-002](../adr/ADR-002-chart-authoring-layer.md)), and DTCG tokens, then emits a validated `dashboards/<id>.dashboard.yaml` spec.

---

## 3. Semantic measure & format catalog

### 3.1 Retiring duplicated format strings and Flint `semantics`

Today format intent is fragmented across five places:

- `tokens/format.json` → compiled to `formats` in `src/theme/generated/themes.ts` (`currency: '$,.0f'`, `currency-2: '$,.2f'`, `currency-compact: '$~s'`, `percent: '.1%'`, `delta: '+,.2f'`, `delta-percent: '+.2%'`, `integer: ',.0f'`, `axis: ',.12~g'`, and date patterns).
- `KpiPanel.format` (`D3FormatString`), `KpiComparison.deltaFormat` / `deltaPctFormat`, `TableColumn.format`, and `RankedBarsProps.valueFormat` (`src/components/d3/charts.ts`).
- Raw `axis.format` / `tooltip.format` in `VegaLitePanel.spec` and `layout.yaxis.tickformat` in `PlotlyPanel`.
- Flint `DatasetCommon.semantics` (`Amount`, `Count`, `Date`, `Region`, `Category` in `src/spec/schema.ts`), validated by `validateSemanticTypes` in `scripts/lib/specs.ts`.
- `exactFormat()` and `formatOf()` heuristics in `src/data/chartData.ts` and `src/renderers/vegaChartData.ts` (including the `labelExpr` `'$' +` fallback for Flint).

Phase 3 introduces a **single semantic measure & format layer** shared across all renderers:

1. **Named format token references (`FormatRef`):** Extend `D3FormatString` (`src/spec/d3Format.ts`) or add a `FormatSpec` union allowing either a token key from `tokens/format.json` (e.g. `format: '@currency'`, `'@currency-compact'`, `'@percent'`, `'@delta-percent'`) or an explicit `D3FormatString` during a deprecation window.
   - `buildVegaLiteSpec` (`src/renderers/vegaLiteSpec.ts`), `buildPlotlyFigure` (`src/renderers/plotlyFigure.ts`), `KpiCard`, `DataTable`, and `d3Charts` resolve `@<token>` through `formats` in `src/theme/generated/themes.ts`.
   - `vegaChartData` (`src/renderers/vegaChartData.ts`) reads the resolved measure format directly instead of sniffing `tooltip.format` or Flint's `labelExpr`.
2. **Dataset-level `measures` + unified `fields` metadata:** Extend `DatasetCommon` (`src/spec/schema.ts`) with optional `measures` (named calculations and default formats) and a unified field descriptor that compiles down to Flint's `semantic_types` inside `buildFlintInput` (`src/renderers/flintSpec.ts`):

```ts
// Proposed Phase 3 extension to DatasetCommon (deferred; schema unchanged in Tier 0)
export const FormatTokenRef = z.enum([
  '@axis',
  '@integer',
  '@decimal-2',
  '@percent',
  '@delta',
  '@delta-percent',
  '@currency',
  '@currency-2',
  '@currency-compact',
  '@compact',
]);

export const SemanticMeasure = z
  .object({
    label: z.string().min(1).optional(),
    /** Base column + simple op, OR named server/D3 expression id. */
    field: z.string().min(1).optional(),
    aggregate: z.enum(['sum', 'mean', 'min', 'max', 'count', 'distinct']).optional(),
    /** Ratio numerator/denominator or time-intelligence expression (§3.2, §3.3). */
    expression: z.union([RatioMeasureExpr, PeriodOffsetExpr]).optional(),
    format: z.union([FormatTokenRef, D3FormatString]),
    axisFormat: z.union([FormatTokenRef, D3FormatString]).optional(),
    polarity: z.enum(['up-is-good', 'down-is-good', 'neutral']).default('up-is-good'),
    /** Optional Flint semantic mapping generated for buildFlintInput. */
    flintSemantic: z
      .union([
        z.string().min(1),
        z.object({ semanticType: z.string(), unit: z.string().optional() }),
      ])
      .optional(),
  })
  .strict();
```

**Backward compatibility:** Existing `DatasetCommon.semantics` and panel-level `D3FormatString` strings remain valid for at least two minor releases (per [ADR-005](../adr/ADR-005-versioning-and-contribution.md) lifecycle recorded in `docs/lld/gate-4.md`), with `pnpm run spec:validate` emitting non-breaking deprecation notices only after the `format` package LLD is approved.

### 3.2 Period-over-period `KpiComparison` offsets (`docs/lld/gate-4.md`)

Currently `KpiComparison` (`docs/lld/kpi-value.props.ts`) only accepts:

```ts
compareTo: z.object({ field: z.string().min(1) }).strict();
```

This forces dashboards to either pre-materialize a `previous_close` column (as `sp500_session.json` does) or omit YoY/MoM/WoW comparisons altogether. In Phase 3, `compareTo` becomes a discriminated union supporting both field-based and calendar-offset comparisons:

```ts
export const KpiCompareTo = z.union([
  z.object({ field: z.string().min(1) }).strict(),
  z
    .object({
      /** Temporal field on the same dataset used to align current vs prior windows. */
      timeField: z.string().min(1),
      /** Calendar shift applied to the active window (or latest full period when unfiltered). */
      offset: z.enum(['prior-period', 'wow', 'mom', 'qoq', 'yoy']),
      /** How the current window is bounded when no interval filter is active. */
      window: z.enum(['latest-period', 'period-to-date', 'rolling']).default('latest-period'),
      /** Grain used for latest-period / period-to-date alignment. */
      grain: z.enum(['day', 'week', 'month', 'quarter', 'year']).default('month'),
    })
    .strict(),
]);
```

- **Evaluation semantics:**
  1. When an active `IntervalValue` exists on `timeField` (e.g. user brushed `2026-05-03` to `2026-05-10`), `current` aggregates `[from, to]` and `previous` aggregates `[shift(from, offset), shift(to, offset)]` using UTC calendar math (`periodStart` / `Date.UTC` month/year shifts, handling leap years and unequal month lengths cleanly).
  2. When no interval filter is active, `latest-period` selects the latest complete `grain` period in the filtered dataset (using the same partial-period rule as `trendSeries` / `profile-fixture.ts`) vs the `offset`-shifted prior period; `period-to-date` matches elapsed days within the current `grain` against the same elapsed day count in the shifted period (e.g. `2026-08-01..2026-08-01` vs `2025-08-01..2025-08-01`).
  3. On `source: 'api'` pushdown endpoints, `KpiComparison` compiles into two `measures` / window queries in a single `DatasetQuery` batch; on `source: 'fixture'`, a pure helper `comparePeriod(rows, field, op, compareTo, activeInterval?)` in `src/data/transforms.ts` computes `{ current, previous }` deterministically.
  4. `KpiValueProps` (`docs/lld/kpi-value.props.ts`) stays unchanged (`current: number | null`, `previous: number | null`, `format`, `comparison`) — UI atoms/molecules remain purely presentational.

### 3.3 Power BI complex DAX bridge (`docs/powerbi-importer/lld.md` & `scripts/powerbi/parse-dax.ts`)

`classifyDaxMeasure` in `scripts/powerbi/parse-dax.ts` currently classifies measures into `'placeholder' | 'simple' | 'unit-scaled' | 'complex'` and captures `tracedTable`, `tracedColumn`, `reason`, and `expression`. Phase 3 bridges the gap between Power BI TMDL imports and runtime semantic measures without building an arbitrary client-side DAX VM:

| `parse-dax.ts` classification                                                                                         | Current v1 importer behavior (`docs/powerbi-importer/lld.md` §4.2)              | Phase 3 semantic bridge                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `simple` (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `DISTINCTCOUNT`, `COUNTROWS`)                            | Emitted as `{ field, aggregate }` on each panel                                 | Promoted to a reusable `datasets.<id>.measures.<slug>` entry carrying its translated format (`map-format.ts`) and `flintSemantic`                                                         |
| `unit-scaled` (`DIVIDE(SUM(T[C]), [_Denominator])` or `/ 1000`)                                                       | Unwrapped to `{ field, aggregate }` with compact format, logged as approximated | Emits `format: '@currency-compact'` or `'@compact'` (or explicit `scaleFactor`) on the semantic measure with exact semantics                                                              |
| `complex` — **ratio** (`DIVIDE(SUM(A), SUM(B))`, margins)                                                             | Dropped or traced to placeholder numeric field                                  | Mapped to `RatioMeasureExpr` (`{ op: 'divide', numerator, denominator, zeroFallback: null }`), evaluated after group aggregation (never `SUM` of row ratios!)                             |
| `complex` — **time intelligence** (`SAMEPERIODLASTYEAR`, `DATEADD(..., -1, YEAR\|MONTH)`, `TOTALYTD`, `PREVIOUSYEAR`) | Dropped or traced to placeholder numeric field                                  | Mapped to `PeriodOffsetExpr` / `KpiComparison` (`offset: 'yoy' \| 'mom'`, `window: 'period-to-date' \| 'latest-period'`) bound to the TMDL active date relationship (`Dim Calendar.Date`) |
| `complex` — **filtered `CALCULATE` / `SWITCH` / `VAR ... RETURN` / calculation groups**                               | Dropped or traced with full DAX logged in `*.import-report.md`                  | Declared as `source: 'api'` server-backed `measures` (`expressionRef: <tmdl-measure-name>`) or flagged as unsupported-in-fixture mode with an explicit `import-report.md` checklist       |

This ensures Power BI pages like `fp-scenario-v2` and `variance-waterfall-extended` (`docs/powerbi-importer/lld.md` §5) retain genuine YoY/margin semantics once Phase 3 lands, while keeping client-side evaluation strictly limited to safe, deterministic declarative ASTs (never `eval` or arbitrary DAX).

### 3.4 Apache Ossie semantic interchange & Power BI / Fabric synergies

To keep Dashboard Factory's semantic layer vendor-neutral while maximizing synergy with Power BI and Microsoft Fabric ([ADR-006](../adr/ADR-006-open-backend-and-semantic-interoperability.md)), Phase 3 adopts **Apache Ossie** (incubating — formerly Open Semantic Interchange / OSI) as the canonical interchange format for repository semantic models:

1. **One open semantic definition, any backend or BI tool:**
   - Datasets, relationships, dimensions, `SemanticMeasure` definitions, grains, and format metadata can be authored or exported as **Apache Ossie** YAML/JSON alongside the open-source backend adapters (**SQLite**, **DuckDB**, **PostgreSQL**, **GraphQL**).
   - Using `apache/ossie-converters` (and thin factory adapters), any backend-backed semantic model in Dashboard Factory can be converted to or from **Power BI Semantic Models** (`.pbip`/TMDL), Fabric Semantic Views, and other Ossie-compliant BI semantic layers (e.g., Snowflake Semantic Views) without re-implementing metric definitions.
   - Constructs outside Apache Ossie's portable core (advanced DAX calculation groups, custom visual-level hacks, engine-specific RLS scripts) are preserved as explicit extensions or flagged in conversion reports rather than silently lost.
2. **Synergies with Power BI, Fabric Apps, and Rayfin CLI (without Fabric lock-in):**
   - **Power BI & Power BI Semantic Models:**
     - _Migrate in:_ `pnpm run import:powerbi` imports `.pbip` (PBIR v2.0.0 + TMDL) layouts and visuals; in Phase 3, TMDL tables, relationships, and supported measures also convert into Apache Ossie definitions so the imported dashboard can immediately run on DuckDB, PostgreSQL, SQLite, or GraphQL.
     - _Export out:_ Teams who author open semantic models in Dashboard Factory can emit `.pbip`/TMDL Power BI Semantic Models via Apache Ossie so Power BI Desktop and self-service analysts share identical metrics.
     - _Optional live Power BI query adapter:_ Organizations already running governed Power BI Semantic Models may optionally wire a Power BI DAX/RLS adapter behind `/api/...` (using Phase 3 `auth: 'bearer'` for Entra ID tokens) while keeping the dashboard spec completely agnostic to whether rows come from DuckDB, PostgreSQL, GraphQL, or Power BI.
   - **Fabric Apps & Rayfin CLI:**
     - **Fabric Apps** scaffolded and deployed via Microsoft's **Rayfin CLI** (`@microsoft/rayfin-cli`, `npx rayfin up`) share Dashboard Factory's code-first, AI-agent-friendly architecture.
     - Dashboard Factory's spec-driven panels, the `@factory/*` npm packages (once the package split that [ADR-004](../adr/ADR-004-catalog-distribution.md) defers to a second app exists), Phase 7 host theming (`useHostTheme()`), and host auth hook (`getAuthHeaders` in §4.2) are designed to drop cleanly into a Rayfin-managed Fabric App when teams want Fabric workspace hosting, Entra ID auth, or transactional write-back workflows.
     - **Architectural boundary:** Unlike native Fabric Apps—which default to Fabric-managed BaaS, OneLake, and Power BI Semantic Models—Dashboard Factory keeps its core data storage (**SQLite**, **DuckDB**, **PostgreSQL**, **GraphQL**) and semantic contract (**Apache Ossie**) 100% open-source and runnable outside Microsoft Fabric.

---

## 4. Typed API dataset contract (`source: 'api'`)

### 4.1 `DatasetSpec` schema extension (`src/spec/schema.ts`)

`DatasetSpec` currently defines:

```ts
z.object({
  source: z.literal('api'),
  endpoint: z.string().startsWith('/'),
  ...DatasetCommon,
}).strict();
```

Phase 3 extends the `source: 'api'` branch (keeping `source: 'fixture'` unchanged) with typed transport, capability, and contract metadata:

```ts
// Proposed Phase 3 extension to DatasetSpec (source: 'api' branch)
z.object({
  source: z.literal('api'),
  /** Relative app-origin route ("/api/...") or named service route; never arbitrary external URLs. */
  endpoint: z.string().regex(/^\/[a-zA-Z0-9/_-]+$/),
  /** `raw`: returns Row[]; `pushdown`: accepts DatasetQuery POST and returns envelope { rows, meta }. */
  mode: z.enum(['raw', 'pushdown']).default('raw'),
  /** Auth mode injected by host/fetch wrapper; specs never embed secrets or tokens. */
  auth: z.enum(['none', 'cookie', 'bearer']).default('cookie'),
  /** Stale-while-revalidate / cache TTL in seconds (0 disables caching). */
  cacheTtlSeconds: z.number().int().min(0).max(86_400).default(60),
  /** Optional schema/contract fixture path used by offline CI verification (`spec:validate`). */
  contractFixture: z.string().endsWith('.json').optional(),
  ...DatasetCommon,
}).strict();
```

Response envelope for `mode: 'pushdown'` (and optional for `mode: 'raw'`, normalized in `loadDataset`):

```ts
export interface ApiDatasetResponse {
  rows: Row[];
  meta?: {
    totalRows?: number;
    truncated?: boolean;
    /** UTC ISO timestamp of underlying warehouse refresh, shown in dashboard metadata if desired. */
    asOf?: string;
    /** Per-field or per-bucket flags for partial calendar periods (§2.2). */
    partialPeriods?: Record<string, boolean>;
  };
}
```

### 4.2 Caching, auth, and abort semantics (`src/data/useDatasets.ts`)

Currently `useDatasets.ts` creates a single `AbortController` per `datasets` reference and calls `fetch(url, { signal })` with no auth hook, no response caching for `api` datasets, and no runtime row-type validation. Phase 3 upgrades `loadDataset` and `useDatasets` with:

1. **Abort & race safety:**
   - Keep `AbortController` per effect run in `useDatasets` (and per filter/query key change in `pushdown` mode so superseded slow queries abort cleanly and never overwrite newer filter results).
   - Treat `DOMException('AbortError')` / `ctrl.signal.aborted` as silent cancellation rather than setting `{ status: 'error' }`.
2. **Auth injection without secrets in specs:**
   - `auth: 'cookie'` sends `credentials: 'same-origin'`.
   - `auth: 'bearer'` delegates to an optional host-provided `getAuthHeaders?: () => Promise<Record<string, string>>` context (aligning with Design System Phase 7's host integration seam alongside `useHostTheme()`), failing with a clear typed `AuthRequiredError` if unconfigured rather than leaking credentials into YAML specs or `run.json`.
3. **In-memory bounded cache (LRU + TTL):**
   - Keyed by stable canonical JSON of `{ datasetId, endpoint, query }` (for `raw`, `{ datasetId, endpoint }` only).
   - Bounded LRU capacity (e.g. max `64` query entries per session, respecting `cacheTtlSeconds`) so long-lived interactive brushing sessions never retain unbounded memory.
   - Deduplicates concurrent in-flight requests for the same key by sharing the pending `Promise` (and cancelling the underlying `fetch` only when all subscribers abort).
4. **Runtime response validation:**
   - Validate response rows against the declared `DatasetSpec.fields` (`temporal` parseable via `Date.parse`, `quantitative` finite number or `null`) in dev/test and sample-check in production, surfacing schema drift in the panel/dataset `EmptyState` (`variant="error"`).

### 4.3 Contract tests & `spec:validate` (`scripts/lib/specs.ts`)

`checkSpecFile` in `scripts/lib/specs.ts` notes:

```ts
if (ds.source !== 'fixture') continue; // api datasets are checked by contract tests (phase 3)
```

Phase 3 fulfills that comment without requiring a live backend during `pnpm run verify`:

1. **Offline contract fixture validation:** When a `source: 'api'` dataset declares `contractFixture` (stored under `tests/fixtures/api/` or `public/data/`), `checkSpecFile` validates `contractFixture` rows against `ds.fields`, `ds.semantics` / `ds.measures`, and compiles Vega-Lite / Flint panels against that sample just like `source: 'fixture'`.
2. **Schema & endpoint contract tests (`tests/unit/api-datasets.test.ts`):**
   - Validates `DatasetQuery` serialization, response envelope parsing, `AbortError` suppression, TTL cache hits/evictions, auth header injection, and parity between `transforms.ts` client execution and mock `pushdown` endpoint responses.
   - Ensures `source: 'api'` specs without `contractFixture` still pass cross-reference validation (`fields`, `measures`, `filters`, `interactions`) while emitting a clear contract-test requirement in CI when live endpoints are registered.

### 4.4 MCP data & metric catalog exposure (`.mcp.json`)

Today `.mcp.json` configures three MCP servers: `playwright`, `context7`, and `storybook` (`http://localhost:6006/mcp`). When agents author dashboards (`/new-dashboard`, `spec-author`), they discover UI and visualization components via `catalog.json` (the **Storybook MCP** is available while Storybook runs, and no pipeline step requires it today), but have no structured catalog for upstream data sources, table joins, or approved business metrics.

Phase 3 completes the **two-catalog MCP topology** by pairing **OpenMetadata MCP** (upstream data catalog) with a read-only **Metric Catalog MCP server** (`scripts/mcp/metrics.ts`) alongside **Storybook MCP**:

1. **OpenMetadata MCP (`{OMURL}/mcp`, configured in `.mcp.json` via env-backed URL/token when connected):**
   - Exposes OpenMetadata's unified metadata graph (tables, columns, PK/FK relationships, data quality/profiles, lineage, glossary terms, and service metadata for SQLite, DuckDB, PostgreSQL, GraphQL, and Power BI).
   - Used by the factory during discovery to understand how to connect to backend sources and synthesize a new Apache Ossie or Power BI semantic model.
2. **Factory Metric Catalog MCP (`scripts/mcp/metrics.ts`, registered in `.mcp.json` under `metrics` using stdio transport):**
   - Strictly read-only over committed repository files (Apache Ossie semantic models + `dashboards/*.dashboard.yaml`), so offline CI and deterministic `factory:run` benchmarks work without live database or OpenMetadata credentials.

| MCP primitive | Name / URI                  | Payload & grounding                                                                                                                                                                                                                                         |
| ------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resource      | `factory://metrics/catalog` | Generated metric & dataset index compiled from `dashboards/*.dashboard.yaml` + Apache Ossie semantic catalog definitions (names, descriptions, OpenMetadata FQNs, `fields`, `measures`, `format` tokens, `grain`, `polarity`, backend adapter capabilities) |
| Tool          | `list_datasets`             | Lists available fixture and `source: 'api'` datasets, declared fields, semantic types, OpenMetadata lineage references, and supported query mode (`raw` \| `pushdown`)                                                                                      |
| Tool          | `get_metric_definition`     | Returns exact field/measure ID, `FormatTokenRef`, `KpiCompareTo` defaults, valid grains (`day` \| `week` \| `month`), and Flint `semanticType` so agents pair metrics with Storybook components without guessing                                            |
| Tool          | `validate_query_plan`       | Dry-runs a `DatasetQuery` against the semantic catalog (checking field existence, valid grain, and `sum`/`mean` quantitative constraints) before writing YAML                                                                                               |

Security & determinism rules: the local `metrics` MCP server is strictly read-only, reads only committed repository files (no live database credentials, no network calls), and will get a `--check` build target (a proposed `pnpm run metrics:build --check`; the script does not exist yet) mirroring `catalog:build -- --check`. Live OpenMetadata MCP access is opt-in via host environment variables and never embeds credentials in `.mcp.json` or dashboard specs.

### 4.5 Zod 4 upgrade readiness

**Done (2026-12-23).** `package.json` pins `"zod": "^4.6.7"` and `zod-to-json-schema` is removed. `scripts/export-schema.ts` emits `dashboards/dashboard.schema.json` with `z.toJSONSchema(DashboardSpec, { target: 'draft-07', io: 'input' })`, and every `z.record` takes an explicit key schema.

For the new Phase 3 unions (`FormatSpec`, `KpiCompareTo`, `SemanticMeasure`, extended `DatasetSpec`) in `src/spec/schema.ts`:

- Use two-argument `z.record(z.string(), valueSchema)`.
- Prefer `z.discriminatedUnion` with `.strict()` objects over nested `.superRefine` transforms where JSON Schema needs clean `oneOf` / `anyOf` branches.
- `z.ZodIssueCode.custom` is deprecated but still works in Zod 4. Replace it when `crossReferences` or `formatZod` next change.
- After a schema change, run `pnpm run spec:schema` and confirm editor YAML autocomplete (`yaml-language-server`) still accepts the committed specs.

---

## 5. Phased delivery plan (post-gate)

Once the §1 deferral gates are cleared, Phase 3 lands in four incremental, independently verifiable PRs:

| Step   | Scope                                                                                                                                                                    | Primary files touched                                                                                                                                           | Gate / check                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **3A** | Package LLDs for `format` and `semantic-layer` (including Apache Ossie mapping) + `FormatTokenRef` resolution                                                            | `docs/format/lld.md`, `docs/semantic/lld.md`, `src/spec/d3Format.ts`, `src/theme/generated/themes.ts` consumers                                                 | Package LLD gate + `pnpm run lld:check` + `pnpm run verify`             |
| **3B** | Semantic measures + `KpiCompareTo` period offsets + client `transforms.ts` parity                                                                                        | `src/spec/schema.ts`, `docs/lld/kpi-value.props.ts`, `src/data/transforms.ts`, `src/renderers/{KpiCard,FlintChart,VegaLiteChart,PlotlyChart,vegaChartData}.ts*` | `pnpm run spec:schema` + unit & e2e invariance tests                    |
| **3C** | Typed `source: 'api'` contract + open-source backend adapters (SQLite, DuckDB, PostgreSQL, GraphQL) + auth/cache/abort/contracts                                         | `src/spec/schema.ts`, `src/data/useDatasets.ts`, `scripts/lib/specs.ts`, backend adapters, `tests/unit/api-datasets.test.ts`                                    | Mock & embedded (SQLite/DuckDB) contract suite + `verify`               |
| **3D** | OpenMetadata catalog discovery & semantic synthesis, Apache Ossie ↔ Power BI TMDL converters, complex DAX bridge, Metric Catalog MCP, optional Power BI/Rayfin host seam | `scripts/powerbi/parse-dax.ts`, `scripts/powerbi/map-visuals.ts`, OpenMetadata/Ossie synthesis CLI, `scripts/mcp/metrics.ts`, `.mcp.json`                       | Power BI, OpenMetadata & Ossie golden tests + MCP smoke test + `verify` |

---

## 6. Verification criteria (when implemented)

When Phase 3 steps 3A–3D are eventually built, acceptance requires:

1. **Zero regressions on existing dashboards:** `revenue-overview` and `sp500-today` render byte-identical numbers, KPI deltas, and Playwright Linux screenshot baselines (`tests/e2e/interactions.spec.ts` and `dashboards.spec.ts`).
2. **Transform parity:** Property/unit tests confirm `DatasetQuery` pushdown and client `transforms.ts` produce identical groups, aggregates, UTC Sunday-split weeks, and partial-period filtering.
3. **LLD & catalog integrity:** `pnpm run lld:check`, `pnpm run catalog:build --check`, `pnpm run spec:schema --check`, `pnpm run spec:validate`, and `pnpm run verify` all pass with zero warnings.
4. **Power BI bridge honesty:** Any DAX construct outside `simple`, `unit-scaled`, `RatioMeasureExpr`, or `PeriodOffsetExpr` continues to be logged verbatim in `docs/powerbi-importer/reports/<id>.import-report.md` and is never silently approximated.
