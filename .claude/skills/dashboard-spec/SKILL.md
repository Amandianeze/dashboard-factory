---
name: dashboard-spec
description: Reference for writing and editing dashboard spec YAML files (dashboards/*.dashboard.yaml) — structure, renderer choice, field declarations, layout, filters and common validation errors. Use whenever creating or changing a dashboard spec.
---

# Dashboard spec reference

The authoritative definition is `src/spec/schema.ts`; this is the working guide. Specs start with
`# yaml-language-server: $schema=./dashboard.schema.json` for editor autocomplete.

## Skeleton

```yaml
version: 1
id: kebab-or_snake # must equal the file name: <id>.dashboard.yaml
title: Human title
description: Who it is for and which decisions it supports.
datasets:
  sales:
    source: fixture # fixture (public/data/<path>) | api (phase 3: endpoint)
    path: sales_daily.json
    fields: # declare EVERY field any panel or filter uses
      date: temporal
      region: nominal
      revenue: quantitative
filters:
  - id: region
    label: Region
    type: multiselect
    dataset: sales
    field: region
    appliesTo: [revenue_total]
layout:
  rows:
    - height: 132 # px; 132 for KPI rows, 300–380 for charts
      cells:
        - panel: revenue_total
          span: 4 # spans per row ≤ 12
panels:
  revenue_total:
    title: Revenue
    dataset: sales
    kind: kpi-card
    renderer: kpi
    field: revenue
    aggregate: sum
    format: '$,.0f'
```

## Kind (catalog organism)

Every panel names the catalog organism it renders as in `kind`. The allowed values are generated
from `catalog.json` (see `docs/taxonomy.md`, "Panel kinds"):

- **`kpi-card`** → `renderer: kpi`
- **`chart-panel`** → `renderer: vega-lite | flint | d3 | plotly`

Need a panel that is neither (a table, a note)? Check `catalog.json` first. If it is listed as
`proposed`, it is a known gap: say so and stop, don't improvise one from another kind.

## Renderers

- **`kpi`** — `field`, `aggregate` (sum, mean, min, max, count, distinct), `format`. sum and mean
  need a quantitative field.
- **`vega-lite`** — `spec`: a Vega-Lite spec without data, width or height. The default for
  charts; see the `vega-lite` skill.
- **`d3`** — `component` (a chart name in `src/components/d3/charts.ts`) and `props`, validated
  by that entry's propsSchema.
- **`plotly`** — `trace` with `type` (scatter or bar), `x`, `y`, and optional `groupBy`,
  `aggregate`, `mode`; optional `layout`. Basic bundle only; see the `plotly` skill.
- **`flint`** — `chart` with `chartType` (a Flint template, e.g. `Calendar Heatmap`) and
  `encodings` (channel → field or `{ field, aggregate, … }`). Reads the dataset's optional
  `semantics` map (field → Flint semantic type). See the `flint` skill for when to use it.

## Interactions (brush → filter)

`interactions` let people choose a range on one chart's x axis and filter other panels to it. They
share state with `filters`, and the filter bar gets From/To inputs for each one (the keyboard
route). Design: `docs/interactions/lld.md`.

```yaml
interactions:
  - id: weeks # unique across filters and interactions
    label: Weeks
    type: interval
    source: trend # a single-view vega-lite panel; never write its params yourself
    field: date # the source's x field; temporal or quantitative
    appliesTo: [revenue_total, by_product] # same dataset; not the source itself
```

The source's x `timeUnit` must be absent, `utcyearmonthdate`, `utcyearweek` or `utcyearmonth`.
Rows match when their value, floored to that period, lies in the range (as Vega-Lite tests a
brush).

At runtime people drag across the source to brush it. The runtime adds the brush param, keeps
the brush through other filters, and styles it from the `chart.selection.*` tokens, so the spec
only declares the interaction. `spec:validate` compiles the source with that param.

## Validation errors you will see

- `field "x" is not declared in dataset "y"` → add it to `datasets.y.fields` (check the fixture has it) or fix the typo.
- `panel "p" is not placed in layout.rows` / `unknown panel` → every panel exactly once in layout.
- `row spans must total 12 or less`.
- `kind "x" renders with …, not "y"` → the kind and renderer disagree; KPIs are `kpi-card`, charts
  are `chart-panel`. `Invalid option: expected one of …` on `kind` → not a built panel organism in `catalog.json`.
- `invalid d3-format specifier` → quote it: `format: '$,.0f'`. Unquoted commas inside `{ ... }`
  silently split the value.
- `omit data` / `omit width/height` → remove them from the Vega-Lite spec.
- `unknown D3 chart` → use a chart name from `src/components/d3/charts.ts`, or ask chart-builder
  to add one.
- `Vega-Lite compile failed` → the VL spec is invalid; read the message, check the `vega-lite` skill.
- `Vega-Lite warning` → Vega-Lite dropped or changed part of the spec, so the chart would not draw as
  written. For `sort`, `conflicting sort` and facet widths, see the `vega-lite` skill.
- `missing from fixture rows` → declared field does not exist in the data. `N rows missing the key`
  / `N values do not fit "<type>"` → some rows break the declared field; every row is checked.
  Run `pnpm run data:profile` to see the field's values.
- `can't be an interaction source` / `is not the x field` / `x timeUnit … can't be brushed` → see
  Interactions above: brush a single-view vega-lite panel on its x field.
- `Flint warning/error (code)` → the Flint panel is invalid or will draw badly; see the `flint`
  skill. `semantics: … not registered` → misspelled semantic type.

## Style

- Panel ids: snake_case nouns (`revenue_total`, `by_product`). Titles state measure + breakdown.
- Block-style YAML for anything nested deeper than one level.
- One question per panel. If a panel needs a paragraph to explain, split it.
