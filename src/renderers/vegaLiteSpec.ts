import type { Config, TopLevelSpec } from 'vega-lite';
import type { Row } from '../data/transforms';
import type { VegaLitePanel } from '../spec/types';
import { vegaLiteConfig } from '../theme/generated/engines';
import type { ThemeName } from '../theme/generated/themes';

/**
 * Build the full Vega-Lite spec for a panel: inject data, container sizing and the token theme.
 * `brush` names the interval selection the runtime adds when the panel is an interaction source
 * (docs/interactions/lld.md §4); its look comes from the theme's `selection.interval` config.
 * Shared by the runtime renderer and by `pnpm run spec:validate` (which compiles every panel).
 */
export function buildVegaLiteSpec(
  panel: VegaLitePanel,
  rows: Row[],
  theme: ThemeName = 'light',
  brush?: string,
): TopLevelSpec {
  const { config, ...rest } = panel.spec as { config?: Record<string, unknown> };
  return {
    $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
    ...rest,
    ...(brush && {
      // No wheel zoom: over the plot it would take the page's scroll.
      params: [{ name: brush, select: { type: 'interval', encodings: ['x'], zoom: false } }],
    }),
    data: { values: rows },
    width: 'container',
    height: 'container',
    autosize: { type: 'fit', contains: 'padding' },
    config: mergeConfig(vegaLiteConfig[theme], config ?? {}),
  } as TopLevelSpec;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The theme config with a spec's `config` over it, one level deep: Vega-Lite config is a set of
 * blocks (`axis`, `legend`, `range`, …), so `{ axis: { grid: false } }` changes the grid and keeps
 * the themed axis colours and fonts. Arrays and scalars replace.
 */
function mergeConfig(theme: Config, author: Record<string, unknown>): Config {
  const merged: Record<string, unknown> = { ...theme };
  for (const [key, value] of Object.entries(author)) {
    const base = merged[key];
    merged[key] = isPlainObject(base) && isPlainObject(value) ? { ...base, ...value } : value;
  }
  return merged as Config;
}

/** The spec with brush `name` drawn over `range` (x data units), or as built when no range. */
export function withBrushRange(
  spec: TopLevelSpec,
  name: string,
  range: readonly [number, number] | undefined,
): TopLevelSpec {
  const params = (spec as { params?: { name: string }[] }).params;
  if (!range || !params?.some((p) => p.name === name)) return spec;
  return {
    ...spec,
    params: params.map((p) => (p.name === name ? { ...p, value: { x: [...range] } } : p)),
  } as TopLevelSpec;
}

/**
 * The range in an interval selection's signal, `{ <x field>: [lo, hi] }` (Dates on a time scale),
 * as numbers; undefined when the brush is cleared.
 */
export function brushRange(signal: unknown): [number, number] | undefined {
  if (!signal || typeof signal !== 'object') return undefined;
  const span = Object.values(signal)[0];
  if (!Array.isArray(span) || span.length !== 2) return undefined;
  const [lo, hi] = span.map(Number) as [number, number];
  return Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : undefined;
}

type VegaMark = { name?: string; aria?: boolean; marks?: VegaMark[] };

/**
 * The compiled Vega spec with brush `name`'s marks hidden from assistive technology (Vega names
 * them `<name>_brush` and `<name>_brush_bg`). They are unlabelled shapes; the selection they draw
 * is announced and shown in the filter bar's From/To inputs (docs/interactions/lld.md §5).
 */
export function hideBrushMarks<T extends { marks?: VegaMark[] }>(vgSpec: T, name: string): T {
  const brush = new Set([`${name}_brush`, `${name}_brush_bg`]);
  const walk = (marks: VegaMark[] | undefined): VegaMark[] | undefined =>
    marks?.map((m) => ({
      ...m,
      ...(m.name && brush.has(m.name) && { aria: false }),
      ...(m.marks && { marks: walk(m.marks) }),
    }));
  return { ...vgSpec, ...(vgSpec.marks && { marks: walk(vgSpec.marks) }) };
}
