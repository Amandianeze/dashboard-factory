# Cross-panel interactions (brush → filter) — Low-Level Design (LLD)

**Status:** Accepted (2026-11-30; decisions recorded in §9). v1 built: PR 1 (#22) state and
controls, PR 2 brushing.
**References:**
[Dashboard schema](../../src/spec/schema.ts) ·
[Filter bar LLD](../lld/filter-bar.md) ·
[Chart panel LLD](../lld/chart-panel.md) ·
[ADR-002: Chart authoring layer](../adr/ADR-002-chart-authoring-layer.md) ·
[ADR-001: Tokens](../adr/ADR-001-token-source-of-truth.md)

---

## 1. Purpose and scope

Let people select a range in one chart and have the other panels show only the rows in that range.
For example, brushing weeks on "Weekly revenue by region" narrows the KPIs, the product bars, the
scatter and the heatmap to those weeks.

The interaction is declared in the spec, like filters, and shares their state. It is never written
as engine code in a panel.

### In scope (v1)

- **Interval selections** on a continuous or temporal field: a brush along the x axis.
- **Sources:** `vega-lite` panels (any x-encoded field, including a `timeUnit`). Plotly sources
  are designed in §4 but deferred (§9.3).
- **Targets:** any panel on the same dataset, whatever its renderer (kpi, table, vega-lite, flint,
  d3, plotly), because filtering happens on rows before a panel renders.
- **Keyboard and screen-reader parity:** each interaction also gets a From/To control in the filter
  bar, which shares the brush's state (§5). An active selection is announced like a filter change.
- **Demo:** `revenue-overview` gets a week brush on `trend`.

### Non-goals (v1)

- **Point selections** (click a bar or legend entry to pick categories). The first natural source is
  the D3 `RankedBars` chart, which needs its own keyboard design. That's v2.
- **Flint sources.** Flint has no interaction wiring here (ADR-002). Flint panels can be targets.
- **Plotly sources** (§9.3). Plotly panels can be targets.
- **Two-dimensional brushes** (x and y).
- **Cross-dataset links.** As with filters, a source and its targets share one dataset.
- **Selection in the URL** (deep links). Filters aren't in the URL either; a later change adds both
  together.

---

## 2. Spec contract

A new top-level `interactions` array, beside `filters`:

```yaml
interactions:
  - id: weeks
    label: Weeks
    type: interval
    source: trend # the panel people brush
    field: date # must be the source panel's x field
    appliesTo:
      [revenue_total, orders_total, products_active, by_product, orders_vs_revenue, heatmap]
```

```ts
export const InteractionSpec = z
  .object({
    id: Id,
    label: z.string().min(1),
    type: z.enum(['interval']), // 'point' arrives in v2
    source: Id,
    field: z.string().min(1),
    appliesTo: z.array(Id).min(1),
  })
  .strict();
// DashboardObject: interactions: z.array(InteractionSpec).default([])
```

### Validation (`crossReferences`)

| Rule                                                                                         | Message                                                                         |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `id` is unique across **filters and interactions** (they share one state object)             | `duplicate filter or interaction id "weeks"`                                    |
| `source` is a panel whose renderer is `vega-lite`                                            | `panel "heatmap" (flint) can't be an interaction source; use a vega-lite panel` |
| `field` is declared in the source panel's dataset and is `temporal` or `quantitative`        | `interval field "region" must be temporal or quantitative`                      |
| `field` is the source's x field (`spec.encoding.x.field`)                                    | `"date" is not the x field of panel "trend"`                                    |
| The vega-lite source is a single view (no `layer`, `facet`, `concat` or `repeat` at the top) | `panel "x" is a composite view; brushing needs a single view in v1`             |
| The source's x `timeUnit` is absent, `utcyearmonthdate`, `utcyearweek` or `utcyearmonth`     | `panel "x" x timeUnit "yearweek" can't be brushed; use …`                       |
| The vega-lite source doesn't already declare `params`                                        | `panel "x" declares its own params; remove them or drop the interaction`        |
| Every `appliesTo` panel exists, shares the dataset, and isn't the `source`                   | `panel "trend" is the source; a chart doesn't filter itself`                    |

`pnpm run spec:schema` regenerates `dashboard.schema.json`. The `dashboard-spec` skill gets a short
section on `interactions`.

---

## 3. State

`FilterState` today is `Record<id, string[]>`. It becomes a union so the bar, the brush and
`applyFilters` share one object:

```ts
export type IntervalValue = { from: number; to: number }; // epoch ms for temporal fields
export type FilterState = Record<string, string[] | IntervalValue>;
```

- `resolveIntervals(spec)` pairs each interaction with its field type and period.
  `applyFilters(rows, panelId, filters, state, intervals)` keeps a row when every active filter
  **and** every active interval that applies to `panelId` matches.
- **Interval matching follows the source's binning.** If the source x has a `timeUnit`, the row's
  value is floored to the same period before comparing, so the rows kept are exactly the points the
  brush covers on screen: a week counts when its start lies in the range, as Vega-Lite's own
  selection test does. Supported units: none, `utcyearmonthdate`, `utcyearweek`, `utcyearmonth`
  (UTC only, so every viewer bins alike).
- Clearing a brush, the bar's Clear button and the empty state's "Clear filters" button all delete
  the id from state.
- The pure pieces are unit-tested in `tests/unit/transforms.test.ts`: interval matching, flooring,
  extent, and (PR 2) the brush signal → interval mapping.

---

## 4. Engine wiring

The runtime adds the selection. Spec authors never write `params`.

### Vega-Lite (`buildVegaLiteSpec`, `VegaView`)

- When a panel is an interaction source, `buildVegaLiteSpec` adds
  `params: [{ name: <id>, select: { type: 'interval', encodings: ['x'] }, mark: <tokens>, value? }]`.
- `VegaView` gains an `onSelect` prop. It listens with `view.addSignalListener(<id>, …)` (verified
  on vega-lite 6.5: the signal resolves to `{ utcyearweek_date: [lo, hi] }`, keyed by the time-unit
  field). Updates are debounced to the end of the drag (pointer up), so targets re-render once per
  brush, not on every pointer move.
- **Re-embeds keep the brush.** A change to the source's rows (another filter, a theme switch)
  re-embeds the view. The current interval goes back in as the param's `value`. It is read from a
  ref, so the brush itself never triggers a re-embed of its own chart.
- `vegaChartData` (the chart's text alternative) is unchanged; the selection is described by the
  announcement and the filter bar.

**As built (PR 2):**

- The param is `select: { type: 'interval', encodings: ['x'], zoom: false }`: wheel zoom would
  take the page's scroll whenever the pointer crosses the plot.
- A brushed range becomes the periods it covers (`brushToInterval`): From is the first period
  start inside it, To the last. A brush that covers no point clears the interaction and vanishes.
- A stored range is drawn halfway to the neighbouring points (`intervalToBrush`), so the selected
  points sit inside the brush and the excluded ones visibly don't; Vega-Lite's own test still
  excludes those neighbours. A released brush snaps to the same place by setting its pixel
  signal (`<id>_x`), not by re-embedding, so a later redraw doesn't move it.
- `VegaLiteChart` remembers the last range the brush reported; a `value` equal to it is already
  drawn, so only changes from elsewhere (typed bounds, Clear) re-embed the source.
- The brush marks (`<id>_brush`, `<id>_brush_bg`) are compiled with `aria: false`: Vega gives them
  an unlabelled `graphics-symbol` role, and the range is already in the From/To inputs.

### Plotly (deferred, §9.3)

Recorded so the later change starts from a design:

- Source panels get `layout.dragmode: 'select'` and `layout.selectdirection: 'h'`.
- `plotly_selected` → `event.range.x` → interval; `plotly_deselect` (double-click) → clear.
- Re-renders restore the box through `layout.selections` (Plotly 4.2).

### Selection style

New component tokens in `tokens/` (`chart.selection.fill`, `.fill-opacity`, `.stroke`), passed
through the engine adapter in `scripts/tokens/engines.ts` to the Vega-Lite param `mark` (and
later to Plotly's `newselection` and `activeselection`). `tokens:validate` checks the stroke against the plot
background at 3:1 (WCAG 1.4.11) in every theme.

---

## 5. Filter bar and accessibility

A brush is a pointer gesture. WCAG 2.1.1 requires the same result by keyboard, and the endpoints of
a range can't be entered by keyboard on a Vega or Plotly canvas. Each interaction therefore also
appears in the filter bar as a range control:

```
[Region: (North) (South)● (East) (Clear)]   [Weeks: From [2026-01-05] To [2026-02-02] (Clear)]
```

- Native inputs, `type="date"` for temporal fields and `type="number"` for quantitative ones,
  each labelled From or To, inside a `fieldset` with the interaction's `label` as the legend. They
  take the bar's select styling (chip tokens) rather than the `Input` atom, whose box is sized for
  forms and would make the bar taller; this matches the native-select decision (ADR-003).
- **Brushing fills in the inputs, and typing in them moves the brush:** both read and write the
  same `state[id]`.
- Inputs commit on blur or Enter, never per keystroke, and an inverted range (From after To) is
  swapped rather than rejected. Bounds are floored to the source's period, so a typed From names
  its whole week; a bound left empty is the data's first or last value.
- Each Clear button is named "Clear {label}", so the bar's several Clear buttons are distinct.
- The polite announcement (`filterAnnouncement`) gains intervals:
  "Filtered by Region: South; Weeks: 5 Jan 2026 – 2 Feb 2026. 1 panel has no matching data."
  Dates use the dashboard's existing d3 time format; numbers use the field's format.
- The filter-bar LLD drops "Don't use it for cross-panel brushing" and documents the range control.
  The props interface gains `intervals` (resolved interactions).
- Reduced motion: none of this animates.

---

## 6. Catalog and design-system impact

| Item                      | Change                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| `filter-bar` (LLD, props) | Range control; `interactions` prop; anatomy, states and accessibility updated                  |
| `chart-panel` (LLD)       | States: "brushable" (crosshair cursor over the plot) and "selected" (brush drawn)              |
| Tokens                    | `chart.selection.*` component tokens; engine adapters; contrast check                          |
| `DESIGN.md`               | Front matter regenerated by `design:build`; no Do's and Don'ts change                          |
| `catalog.json`            | Regenerated by `catalog:build`; no new catalog item                                            |
| Stories                   | `filter-bar` story with a range control; `chart-panel` story with a brushable Vega-Lite source |

---

## 7. Testing

- **Unit** (`pnpm run verify`): schema rules in §2 (one failing fixture per rule), interval
  matching, time-unit truncation, engine value → interval mapping, the announcement text.
- **Stories** (`test:stories`): the range control's play function types a range and checks
  `onChange`; axe passes.
- **E2E** (`tests/e2e`): on `revenue-overview`, drag across part of `trend` and check that the
  Revenue KPI value drops and the Weeks inputs fill in. Type a range into the inputs and check that
  the brush is drawn. Clear it and check that the values return.
- **Baselines:** the filter bar gains the Weeks control, so the `revenue-overview` full-page
  screenshot and any panels that move change. Linux baselines come from CI artifacts as usual.

---

## 8. Delivery

Two PRs, each passing `pnpm run verify` and CI:

1. **State and controls:** schema, validation, `FilterState` union, `applyFilters`, the announcement,
   the filter-bar range control and its story, plus `dashboard.schema.json`. Typing a range
   filters the targets. There is no brush yet; the demo interaction goes into `revenue-overview`
   here.
2. **Brushing:** the selection tokens, Vega-Lite wiring, brush restore on re-embed,
   the chart-panel story, the E2E tests and the baselines.

---

## 9. Gate decisions

Confirmed by the user on 2026-11-30, all as recommended:

1. **Keyboard parity through From/To inputs in the filter bar** (§5). The alternative, a chip that
   can only clear the brush, would leave keyboard users unable to choose a range.
2. **The source panel doesn't filter itself.** The chart keeps its full context and the brush stays
   visible over it. Dimming unselected marks in the source can come later as a style.
3. **Vega-Lite only in v1.** The revenue scatter's x axis (orders per day) is a weak thing to brush,
   and Plotly's selection restore adds risk. Plotly follows when a dashboard needs it.
4. **Point selections (click to pick categories) are v2,** starting with `RankedBars`.
