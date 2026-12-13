# 02 Renderers and runtime: detail report

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

Slice: `src/renderers/`, `src/components/d3/`, `src/dashboard/`, `src/main.tsx`, `src/App.tsx`, `src/hooks/`, `src/lib/`,
plus the brush → filter code in `docs/interactions/lld.md` (`src/data/transforms.ts` interval helpers,
`src/components/panels/chart-panel.tsx`, `panel-frame.tsx`). Master @ 8806742. Nothing in the repo was changed;
`git status --short` is empty after every run. Proofs: `proofs/02_renderers/`. Level-5
probes ran against `npx vite --port 5272 --strictPort` (stopped afterwards). Spec variants were injected by
intercepting the YAML module Vite serves (`page.route('**/dashboards/revenue-overview.dashboard.yaml?*')`), so no repo
file was touched.

## Verdict

The adapter layer is small, readable and mostly well built: one exhaustive `switch`, pure builders, lazy engines,
careful listener cleanup and no D3 DOM mutation. Its weakest property is failure isolation. The error boundary sits
one level too low, so a spec that passes `spec:validate` can blank the whole app. Vega runtime errors go only to the
console, which leaves a blank chart whose hidden summary describes 68 points that were never drawn. A failed panel
also never recovers. Two smaller design leaks are proven in the running app. The author's Vega-Lite `config` merges
shallowly, which gives black axis labels on the dark theme. Every filter change hands every filtered panel new row
arrays, so the brush source re-embeds itself, which the LLD says never happens.

## Findings

### 1. High, correctness. One chart panel's text alternative can unmount the whole app (level 5)

`PanelErrorBoundary` is created inside `PanelFrame` (`src/components/panels/panel-frame.tsx:52`) and wraps only the
frame's children. `ChartPanel` renders `PanelFrame`, but it computes its text alternative in its own render, above
that boundary: `sourceData(...)` at `chart-panel.tsx:23` and `summarize(data)` at `chart-panel.tsx:26`. `summarize`
calls `d3.format(spec)` (`src/data/chartData.ts:71`) with a format that `vegaChartData` copied from the spec
(`formatOf`, `src/renderers/vegaChartData.ts:181-193`; `exactFormat` passes any string that doesn't end in s/g/e
through unchanged). `main.tsx` has no root boundary. A Vega-Lite tooltip `format` that d3 rejects passes
`spec:validate`, because Vega formats tooltips only on hover and the chart compiles. The engine draws and reports
its data, `summarize` throws during `ChartPanel`'s render, and React unmounts the whole root.

Verified (proof `l5_tooltip_format.mjs`, `q5_summarize_throw.mts`). The variant changes only the `trend` tooltip's
`format: '$,.0f'` to `'abc'`:

```
$ npm run -s spec:validate -- …/variants/tooltipformat/revenue-overview.dashboard.yaml
✓ …/variants/tooltipformat/revenue-overview.dashboard.yaml          (exit 0)
$ npx tsx q5_summarize_throw.mts
vega logged errors during run: [ 'Error: invalid format: abc' ]
reader ok; revenue column format = abc | rows 68
summarize THREW: Error: invalid format: abc
$ node l5_tooltip_format.mjs          (running app)
panels on page: 0 | #root innerHTML length: 0 | errors: [ …, 'pageerror: invalid format: abc' ]
```

So one panel's mistake gives a white page, which is the outcome the comment at `PanelRenderer.tsx:56` ("one broken
panel never takes down the dashboard") rules out. The remedy is to move the boundary up to the unit that owns the
panel. `DashboardView` should wrap each layout cell, meaning the whole `ChartPanel` or `PanelFrame`, in
`PanelErrorBoundary`, and its fallback should render the frame with the title and the error state. `PanelFrame` then
stops owning the boundary, and `ChartPanel`'s summary and `sourceData` sit inside it. Add a root boundary in
`main.tsx` for everything else (`FilterBar`, `filterAnnouncement`). Separately, a cross-slice fix for 01: validate
Vega-Lite `format` strings (where `formatType` is absent or `number`) with the existing `D3FormatString`, and have
`exactFormat` refuse a specifier that `formatSpecifier` rejects.

### 2. High, correctness. Vega runtime errors are swallowed: blank charts with a confident summary, or a misleading error (level 5)

`VegaView` turns only a rejected `embed()` into an error (`VegaView.tsx:109`). Vega reports dataflow and encode
errors through its logger and still resolves `runAsync()`. `q5_vega_runtime_error.mts` shows this against the shipped
`vega`: `runAsync rejected? false | logged: [ "error: TypeError: Cannot read properties of undefined (reading
'value')" ]`. Two outcomes follow, and both were observed in the app.

1. **Silent blank.** An axis `format: 'abc'` on the `trend` y channel passes `spec:validate` (exit 0). In the app the
   panel draws an x axis and gridlines with no lines and no y labels, shows no error state, and its hidden summary
   reads "68 data points by Week, Region. Revenue ranges from $29,836 (2026 W27, South) to $82,459 (2026 W18,
   West)." (`l5_whitescreen.out`, screenshot `L5_whitescreen.png`). Screen-reader users and the Table view are told
   about a chart that sighted users can't see.
2. **Accidental error with the wrong message.** A transform `calculate: datum.meta.value` makes the panel show "This
   panel failed to render: TypeError: Cannot read properties of null (reading '0')" (`l5_runtime.out`, T2). The Vega
   error didn't cause this. The text-alternative reader dereferences a dataset that never got values:
   `const rows = data(name); const sample = rows[0];` (`vegaChartData.ts:212-213`; `view.data()` returns null).

The remedy is to give `embed` a logger (`opts.logger` is honoured, `vega-embed/build/embed.js:2763`) whose `error`
records the first message, and treat a recorded error after `embed` resolves the same as a rejection
(`setError(message)`). Make the reader null-safe (`const rows = data(name) ?? []`). This also covers Flint panels,
which share `VegaView`.

### 3. Medium, correctness. A failed panel never recovers (level 5)

`PanelErrorBoundary` (`PanelRenderer.tsx:57-73`) sets `error` once and has no reset, and `PanelFrame` stays mounted
across filter, theme and data changes. A panel that fails for one filter state stays failed after the user picks
rows it can draw. Proof `l5_boundary_sticky.mjs` uses a `trend` variant whose calculate fails only on North rows:

```
load (North rows present)                       | failed: 1 | line paths: 0
region = South only (no North rows reach chart)  | failed: 1 | line paths: 0
control (failing branch never taken)             | failed: 0 | line paths: 4
```

A lazy chunk that fails once (a network blip on `import('vega-embed')`) has the same effect: the panel stays dead
until reload. The remedy is to give the boundary a `resetKey` (the panel's `rows` reference plus `theme`) and clear
`error` in `componentDidUpdate` when the key changes. Since finding 1 moves the boundary into `DashboardView`, the key
is at hand there.

### 4. Medium, spec fidelity. Author Vega-Lite `config` replaces whole theme blocks (level 5)

`buildVegaLiteSpec` merges `config: { ...vegaLiteConfig[theme], ...(config ?? {}) }` (`vegaLiteSpec.ts:31`), so any
top-level key the author sets (`axis`, `legend`, `range`, `view`, `title`) replaces the token block for that key
outright. The `vega-lite` skill invites "optional `config` overrides" (`.claude/skills/vega-lite/SKILL.md:11`).
`spec:validate` accepts them: a variant of `revenue-overview` with `config: { axis: { grid: false } }` on `trend`
passes. What the author loses is proven by `q1_config_merge.mts` against the real builder and compiler:

```
[light] token config.axis keys: 10; kept after author {axis:{grid:false}}: 0 { grid: false }
[light] compiled Vega config.axis WITHOUT author config: { labelColor: '#6b6b66', …, tickColor: '#e4e4e0' }
[light] compiled Vega config.axis WITH {axis:{grid:false}}: { grid: false }
[light] config.range keys before: category,ramp,heatmap,diverging after: category
[light] author autosize {type:'pad'} -> built autosize { type: 'fit', contains: 'padding' }
(same for dark)
```

In the running app on `?theme=dark` (`l5_runtime.out`, T3), axis label fill goes from `#a3a39d` to `#000` on the
`rgb(36, 36, 34)` panel, which is unreadable (`T3_dark_axis_author_config.png`). Setting one axis property drops all
ten token axis properties: label/title colour, font, size, weight, grid and domain colour. Overriding
`range.category` drops `ramp`, `heatmap` and `diverging`. The schema doesn't forbid `autosize`, so an author's value
is silently overwritten too. No test covers the merge (`grep buildVegaLiteSpec tests/` finds only
`chart-data.test.ts`, which passes no config). The remedy is a per-key merge one level deep, which is how Vega-Lite
config blocks are shaped:

```ts
const merged = Object.fromEntries(
  [...new Set([...Object.keys(theme), ...Object.keys(author)])].map((k) => [
    k,
    isPlainObject(theme[k]) && isPlainObject(author[k])
      ? { ...theme[k], ...author[k] }
      : (author[k] ?? theme[k]),
  ]),
);
```

Add a unit test that `{ axis: { grid: false } }` keeps `labelColor`. Either forbid `autosize` in `VegaLitePanel` like
`width`/`height`, or drop it from the injected keys. `buildPlotlyFigure` already deep-merges axes for the same reason
(`plotlyFigure.ts:75-81`), so the two engines currently disagree on override semantics.

### 5. Medium, structural. Filter state recomputes every panel's rows, so the brush source re-embeds itself (level 5)

`panelRows` (`DashboardView.tsx:55-63`) re-runs `applyFilters` for every panel whenever `filterState` changes, and
`applyFilters` returns a new array whenever any filter applying to that panel is active (`transforms.ts:141`).
Each chart memoises its engine spec on `rows` (`VegaLiteChart.tsx:29-32`; `FlintChart` and `PlotlyChart` likewise),
so a new array means a re-embed or re-react, even when the change that caused it doesn't apply to the panel. The
clearest case is the one the LLD promises can't happen: "the brush itself never triggers a re-embed of its own chart"
(`docs/interactions/lld.md` §4). With a Region chip selected, the region filter applies to `trend`, and each brush
release changes `filterState.weeks`. `trend` then gets a new (identical) row array and re-embeds. Proof
`l5_runtime.mjs` T4 counts `svg` insertions in the source panel:

```
T4 brush on trend, region not selected -> range 2026-05-10..2026-06-07 | source svg kept: true  | svg inserted: 0
T4 brush on trend, region SELECTED     -> range 2026-05-10..2026-06-07 | source svg kept: false | svg inserted: 1
```

The brush survives because it is restored from `brushRef`, but the chart flashes, hover and tooltip state reset, and
the compiled data is read again. The same mechanism re-embeds every other filtered chart on unrelated changes. The
code-judo move is to make row identity a function of the selections that actually apply. In `DashboardView`, keep a
`useRef<Map<panelId, { key: string; rows: Row[] }>>` and compute `key` from the panel's applicable selections (the
active filters and intervals whose `appliesTo` includes it). Reuse the cached array when the key is unchanged. That
deletes the class of spurious re-embeds without touching any adapter and makes the LLD's invariant true by
construction.

### 6. Low/medium, spaghetti. Flint's fit loop is a React state machine that over-renders (level 5)

The post-processing in `flintSpec.ts` is principled (see slice question 4). The orchestration in `FlintChart.tsx` is
not. It holds `built` (spec tagged with box and fit), `state` (fit, tries, box), `error`, a `latest` ref written
during render (`:40-41`), a reset effect (`:42`), a derived `current` that ignores fits made for another box
(`:45`), and a measuring callback that feeds the loop through `VegaView.onRendered`. The reset runs as an effect, so
after any input change the first build still uses the previous fit. The reset then forces a build at `NO_FIT`, and
the measurement refits back. Proof `l5_flint_theme.mjs` counts embeds of the sp500 candlestick:

```
load -> 2 | theme Dark -> 3 | theme High contrast -> 3 | theme Light -> 3 | resize 1400->1200 -> 2
```

A theme switch, which doesn't change the box, costs three Flint compiles, Vega parses and SVG swaps where one would
do. (The heatmap at 1400 px needs no refit and embeds once per change, per `l5_flint_embeds.out`.) The simpler shape
is to make fitting one async, pure-ish step with no React state:

```ts
async function fitFlint(input): Promise<TopLevelSpec> {
  let fit = NO_FIT;
  for (let i = 0; i <= MAX_FITS; i++) {
    const spec = buildFlintSpec(panel, rows, semantics, box, theme, fit);
    const drawn = await measure(spec); // headless vega View (renderer 'none'), root bounds
    const next = adjust(fit, spec, drawn, box); // today's onRendered arithmetic, pure
    if (!next) return spec;
    fit = next;
  }
}
```

`FlintChart` becomes "load, `fitFlint`, set spec" with one cancelled flag. `VegaView` loses `onRendered` and
`RenderedSize`, and `state`, `tries`, `latest`, `NO_STATE` and the reset effect disappear. Whether headless bounds
match the SVG renderer's in the browser (both use canvas text metrics) is **unverified**. If they don't, the same loop
can measure an offscreen `embed` instead, which still collapses the state machine. The minimal fix is to keep the fit
across theme and rows changes and reset only on a box change, which removes the third embed.

### 7. Low, boundary/type. `D3Chart` draws with unparsed props but tabulates with parsed ones (level 4)

`D3Chart` casts the component to `ComponentType<D3ChartProps<unknown>>` and passes it `panel.props` as is
(`D3Chart.tsx:21,29`). For the text alternative it calls `entry.propsSchema.parse(panel.props)` (`:24`). The two
agree only because `validateDashboard` mutates the parsed spec with defaults (`src/spec/validate.ts:33`, Gotcha 4).
`D3Panel.props` is `Record<string, unknown>` (`schema.ts:169`), so any direct caller type-checks with a partial
props object. The catalog component is used directly in stories (`src/stories/organisms/ranked-bars.stories.tsx`).
Proof `q6_d3_props.mts`, with `{ category, value }`, which is valid because everything else has a default:

```
bars drawn (raw props): 0 []
table rows (parsed props): 4 [ { key: 'Cobalt', value: 1502487 }, … ]
```

The chart says "No values to rank" while its Table lists four bars. The remedy is to parse once in `D3Chart`
(`const props = useMemo(() => entry.propsSchema.parse(panel.props), …)`) and pass the same value to both. After that
the mutation in `validateDashboard` can go (cross-slice with 01), and the comment "Props were validated … in
validateDashboard()" stops carrying an invariant.

### 8. Low, correctness. Two interactions on one source: the second never gets a brush (level 4)

`crossReferences` doesn't forbid two interval interactions with the same `source`. `DashboardView.brushFor` wires only
the first (`intervals.find`, `DashboardView.tsx:37`), and `buildVegaLiteSpec` adds a single param. Proof
`q3_two_interactions.mts`: `valid: true [] | intervals on trend: [ 'weeks', 'weeks_b' ] | brushFor("trend") wires:
weeks`. The second interaction becomes a From/To control with no brush, and the spec is silently half-honoured.
Remedy: add an "at most one interaction per source" rule beside the existing `params` rule (`schema.ts:456`).

### 9. Low, design. One dataset's failure blanks every panel (level 5)

`useDatasets` uses `Promise.all`, so any dataset error makes the dashboard state `error` (`src/data/useDatasets.ts:25-33`,
`DashboardView.tsx:113-115`). On `sp500-today`, making `sp500_session.json` return 404 removes all four panels,
including `intraday`, which reads the other dataset (`l5_runtime.out` T1: `panels rendered: 0 | … The data didn't
load Error: /data/sp500_session.json: HTTP 404`). A per-dataset status (`Record<id, {status, rows|error}>`) would let
`DashboardView` show the error in only the panels whose dataset failed, matching the per-panel isolation the rest of
the runtime aims for. Low today, because both fixtures are local and ship together. It matters once `source: api`
datasets (Phase 3) exist.

## Checked and cleared

- **No D3 DOM mutation anywhere in the slice.** `grep -rnE "d3\.select|\bselect\(|selectAll|\.append\(|\.attr\(|d3-selection"`
  over `src` and `docs/lld` returns nothing. D3 imports are `format`, `scale*`, `line` and `utcFormat`/`timeFormat`
  only. `RankedBars` is a clean example of the rule: React renders the SVG, D3 computes scales and the formatter, and
  `rankRows` is shared with `chartData`.
- **`VegaView` lifecycle.** The `cancelled` flag guards both awaits, a late embed is finalised, and the pointer
  listeners and the signal listener (via `finalize`) are removed on every re-run. Overlapping embeds can't leave two
  SVGs, because `vega-embed` clears `innerHTML` and appends its renderer synchronously, before its first post-parse
  await (`node_modules/vega-embed/build/embed.js:2798-2878`). Embeds start in effect order, so the newest one always
  clears last. StrictMode's double effect exits before the lazy import resolves.
- **`useVegaBrush` sent/seen/redraw.** I walked brush → typed range → Clear → rebrush to the same range → empty-state
  "Clear filters" (which clears `weeks` only for target panels, since the source isn't in `appliesTo`). Each step
  re-embeds exactly when the range came from outside the brush. Setting state during render on an identity change is
  a legitimate React pattern here. `DashboardView`'s brush `onChange` uses functional `setFilterState`, so there is no
  stale-closure write.
- **Dataset/filter races.** Specs are parsed once at module load (`src/dashboard/registry.ts`), so `spec.datasets` is
  stable and `useDatasets` runs once per dashboard (`App` keys `DashboardView` by id). Filter controls are disabled
  while loading. The `AbortController` covers navigation away.
- **`PlotlyChart`.** Lazy load, `cancelled` guard, `Plotly.react` keyed on figure and size, purge on unmount.
  `buildPlotlyFigure` is pure and deep-merges author axis overrides on purpose.
- **`PanelRenderer`.** The exhaustive `switch` on the discriminated union is the right shape: TypeScript fails on a
  missing renderer, and there's nothing to simplify.
- **`useElementSize`.** The rounding guard prevents sub-pixel resize loops.
- **Theme flow.** `theme` is a memo dependency in each engine adapter, CSS-var styled parts restyle without React
  work, and `RankedBars` reads only layout numbers from `useTheme().tokens`.
- **Brush mark accessibility** (`hideBrushMarks`) and `withBrushRange` are pure and small.
- **Unverified, possibly fine.** The `snapBrush` round trip ends because the second report's `sameInterval(next,
value)` sees the updated `value`. That depends on React 18 flushing passive effects synchronously after a
  discrete-event render, before Vega's `runAsync` listener fires. If it didn't, the cost would be one redundant
  identical `setFilterState` per gesture, not a wrong range. Level 3, not instrumented.

## Slice questions

**1. Does each adapter respect "the spec is the source of truth"?** Mostly, with three silent overrides. (a) Vega-Lite
`config` merges shallowly. That is proven at level 5: an author who sets one axis property loses all ten token axis
properties, including colours, which gives black labels on the dark theme. Overriding `range.category` loses the
ramp, heatmap and diverging ranges (finding 4). (b) Vega-Lite `autosize` is silently overwritten (finding 4). (c) A
second interaction on the same source is silently not wired (finding 8). Flint drops the chart title and forces
`mark.tooltip: { content: 'encoding' }` (`flintSpec.ts:135,144`). Both are documented design decisions, and the
schema already says Flint specs omit the title. The ink remap would also rewrite an author's own `#06982d`/`#ae1325`
literal anywhere in the chart spec; low impact. `kpi` and `table` pass spec fields through unchanged. `d3` relies on
the validator's mutation for its defaults (finding 7).

**2. D3 code that mutates the DOM inside React?** None. The grep found zero `select`, `append` or `attr` calls, and
the only D3 component (`RankedBars`) renders SVG through React and uses D3 for scales and format. Level 4 (grep run).

**3. Does brush → filter hold under change?** The core round trip is sound. Listeners are cleaned up, re-embeds
restore the range from a ref, typed and cleared ranges force exactly one redraw, `onChange` is never stale, and
dataset loads can't race filter state because controls are disabled until ready. Two real defects, both level 5:
(a) with any select filter applied to the source, each brush release re-embeds the source chart, which contradicts
LLD §4 (finding 5); (b) a source that errors once stays errored even after a filter change (finding 3). One schema
gap, level 4: a second interaction on the same source silently has no brush (finding 8). The round trip's
termination relies on React's effect timing (cleared above as level 3, unverified).

**4. Flint post-processing: principled or accumulated special cases?** The compile-time pass in `flintSpec.ts` is
principled. Each step is a pure, documented transform of the compiled spec, pinned to flint-chart 1.0.1 with a
"re-check on upgrade" note: ink remap to sign tokens, font floor from `type.minSize` with `labelOverlap` re-enabled
only where it raised a size, title drop, tooltip/numberFormat. I'd keep it. The runtime fit loop in `FlintChart.tsx`
is the accumulated part: four pieces of state plus a render-time ref write and a reset effect. It does three embeds
per theme switch on the sp500 candlestick (finding 6, level 5). The simpler shape is one async `fitFlint` loop
(build, measure, adjust, at most 3 times) that returns a single spec, which also removes `onRendered` from
`VegaView`. Headless measurement fidelity is unverified.

**5. Can one panel's failure take down the page, or fail silently?** Both, level 5. A spec that passes
`spec:validate` (invalid tooltip `format`) blanks the entire app, because `ChartPanel`'s summary runs above the
boundary and there is no root boundary (finding 1). Vega runtime errors are logged and never surfaced, which gives a
blank chart with a summary describing undrawn data. When an error state does appear, its message comes from the
text-alternative reader crashing on a null dataset (finding 2). A failed panel never recovers (finding 3). One
failing dataset blanks every panel, including ones on other datasets (finding 9).

**6. React correctness.** No missing effect dependencies were found. `VegaView`'s deps are deliberate (the brush is
read through a ref, and `redraw` forces the re-embed). The issues are identity and derived state. `panelRows` hands
out fresh arrays for unrelated filter changes, which re-embeds charts, the brush source included (finding 5).
`FlintChart` resets its fit state in an effect instead of keying it on its inputs, which costs one wasted build per
input change, and it writes `latest.current` during render (finding 6). `D3Chart` parses props in an effect for the
table but not for the chart (finding 7). `ChartPanel`'s `drawn` is stale for one engine round trip after `rows`
change, so the hidden summary briefly describes the previous rows. That is minor, level 2, unverified in the app.
`brushFor` and `changeFilters` are recreated each render, but nothing memoises on them, so they are harmless.

## Not covered

- `src/renderers/vegaChartData.ts` column/format inference was read for findings 1–2 but not audited across
  composite specs (facet, concat, repeat).
- Storybook stories in this slice's components and `scripts/render-panel.ts` (which reuses `buildVegaLiteSpec`).
- Plotly behaviour with `layout` overrides beyond axes (`margin`, `legend` shallow-replace like Vega-Lite) is noted
  but not run.
- Mobile/narrow layouts and `ResizeObserver` behaviour under rapid resizes. I didn't observe the refit loop beyond
  one resize.
