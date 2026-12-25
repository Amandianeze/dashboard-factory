---
name: d3-react
description: How to build a bespoke D3 chart component for the D3 chart registry — React renders SVG, D3 computes — including chart registration, props schema, sizing, accessibility and testing. Use when adding or changing anything in src/components/d3/.
---

# D3 + React components

Reference implementation: `src/components/d3/RankedBars.tsx`. Copy its shape.

## The pattern

- **React owns the DOM.** Render `<svg>`, `<g>`, `<rect>`, `<path>`, `<text>` in JSX.
- **D3 does math only.** `scaleLinear`, `scaleBand`, `scaleTime`, `line`, `area`, `arc`, `stack`,
  `pie`, `hierarchy`, `format`, `rollups`. Use `path` generators to produce `d` strings.
- **No `d3.select(...)` mutations** inside React components; lint fails on `select`, `selectAll`,
  `create`, `transition` and `axis*`. The only acceptable exceptions are `d3-zoom`/`d3-brush`
  behaviors attached in a `useEffect` to a ref, cleaned up on unmount; list that file in the
  `ignores` of the d3 block in `eslint.config.js`.
- Memoize data shaping with `useMemo`; keep the shaping itself in a pure, tested function.

## Contract

```ts
// chartRows.ts (no Zod value import — the browser loads this)
export const d3ChartData = { ..., MyChart: (rows: Row[], props: MyChartProps): ChartData => ({ from: 'plotted', columns, rows: shapeRows(rows, props) }) };

// charts.ts (no React import — Node scripts and the build load this; the browser takes types only)
export const MyChartProps = z.object({ x: z.string(), y: z.string(), valueFormat: D3FormatString.default(',.0f') }).strict();
export type MyChartProps = z.infer<typeof MyChartProps>;
export const d3Charts = { ..., MyChart: define({ description, propsSchema: MyChartProps, fieldProps: ['x', 'y'], chartData: d3ChartData.MyChart }) };

// MyChart.tsx
export function MyChart({ data, props, width, height }: D3ChartProps<MyChartProps>) { ... }

// registry.tsx
export const d3Registry = { ..., MyChart };
```

`fieldProps` lets validation reject specs that point props at undeclared fields.
`chartData` is the chart's table view and screen-reader summary: return exactly the rows drawn,
from the same pure function the component uses (see `rankRows`).

## Requirements

- Size to the given `width`/`height` (the container is measured by ResizeObserver). Reserve label
  space with constants; never overflow the box.
- Empty data → render `<p className="panel-empty">No data</p>`.
- Colors and type from CSS variables (`style={{ fill: 'var(--chart-label-text)' }}`), so a theme
  switch restyles without a re-render; numeric sizes from `useTheme().tokens.chart`. Never raw values
  (`pnpm run lint:no-raw-values`). See `RankedBars.tsx`.
- `<svg role="img" aria-label="...">` and a `<title>` per mark for hover/screen readers.
- Format numbers with `d3.format(props.valueFormat)`.
- Add a unit test for the data shaping, run `pnpm run test:e2e`, and look at the panel screenshot.
