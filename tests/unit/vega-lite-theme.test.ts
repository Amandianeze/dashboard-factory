import { View, parse } from 'vega';
import { compile } from 'vega-lite';
import { describe, expect, it } from 'vitest';
import { lookup } from '../../scripts/tokens/engines';
import { resolveSet } from '../../scripts/tokens/lib';
import type { Row } from '../../src/data/transforms';
import { buildVegaLiteSpec } from '../../src/renderers/vegaLiteSpec';
import { THEMES, type ThemeName } from '../../src/theme/generated/themes';
import type { VegaLitePanel } from '../../src/spec/types';

/** One painted scenegraph item: what Vega would draw, read with `renderer: 'none'`. */
interface Ink {
  marktype: string;
  role: string;
  text?: string;
  fill?: string;
  stroke?: string;
}
interface SceneNode {
  marktype?: string;
  role?: string;
  items?: SceneItem[];
}
interface SceneItem {
  text?: unknown;
  fill?: unknown;
  stroke?: unknown;
  items?: SceneNode[];
}

const rows: Row[] = [
  { region: 'East', month: '2026-01', revenue: 10 },
  { region: 'East', month: '2026-02', revenue: 14 },
  { region: 'West', month: '2026-01', revenue: 8 },
  { region: 'West', month: '2026-02', revenue: 12 },
];

const panel = (spec: Record<string, unknown>): VegaLitePanel => ({
  title: 'Test',
  kind: 'chart-panel',
  dataset: 'test',
  renderer: 'vega-lite',
  spec,
});

const bar = {
  mark: 'bar',
  encoding: {
    x: { field: 'month', type: 'ordinal' },
    y: { field: 'revenue', type: 'quantitative', aggregate: 'sum' },
  },
};

/** Compile and run the panel as the browser does, then list every painted item. */
async function inks(spec: Record<string, unknown>, theme: ThemeName): Promise<Ink[]> {
  const vl = { ...buildVegaLiteSpec(panel(spec), rows, theme), width: 300, height: 200 };
  const view = new View(parse(compile(vl).spec), { renderer: 'none' });
  await view.runAsync();
  const out: Ink[] = [];
  const walk = (node: SceneNode) => {
    for (const item of node.items ?? []) {
      const ink = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : undefined);
      out.push({
        marktype: node.marktype ?? '',
        role: node.role ?? '',
        ...(item.text !== undefined && { text: String(item.text) }),
        ...(ink(item.fill) && { fill: ink(item.fill) }),
        ...(ink(item.stroke) && { stroke: ink(item.stroke) }),
      });
      item.items?.forEach(walk);
    }
  };
  // vega-typings types scenegraph() as the root Scene; at runtime it is the Scenegraph holding it.
  const graph: object = view.scenegraph();
  if (!('root' in graph)) throw new Error('vega: the scenegraph has no root');
  walk(graph.root as SceneNode);
  view.finalize();
  return out;
}

describe.each(THEMES)('Vega-Lite theme (%s)', (theme) => {
  const t = lookup(resolveSet(theme, 'comfortable'));
  const series = t.color('color.data.categorical.1').toLowerCase();
  const strong = t.color('chart.label.text-strong').toLowerCase();
  const muted = t.color('chart.label.text').toLowerCase();
  const tokenColors = new Set(
    [...resolveSet(theme, 'comfortable').tokens.values()]
      .map((tok) => tok.resolved)
      .filter((v): v is string => typeof v === 'string' && v.startsWith('#'))
      .map((v) => v.toLowerCase()),
  );
  /** Every fill and stroke Vega paints is a token value, never a Vega default ink. */
  const expectOnlyTokenInks = (painted: Ink[]) => {
    for (const p of painted)
      for (const c of [p.fill, p.stroke])
        if (c && c !== 'transparent') expect(tokenColors, `${p.role} ${p.marktype}`).toContain(c);
  };

  it('paints a single-series bar in categorical colour 1', async () => {
    const painted = await inks(bar, theme);
    const marks = painted.filter((p) => p.role === 'mark' && p.marktype === 'rect');
    expect(marks).toHaveLength(2);
    for (const m of marks) expect(m.fill).toBe(series);
    expectOnlyTokenInks(painted);
  });

  it('paints a single-series line in categorical colour 1', async () => {
    const painted = await inks({ ...bar, mark: 'line' }, theme);
    const marks = painted.filter((p) => p.role === 'mark' && p.marktype === 'line');
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) expect(m.stroke).toBe(series);
    expectOnlyTokenInks(painted);
  });

  it('paints text marks in the strong label colour', async () => {
    const spec = { ...bar, mark: 'text', encoding: { ...bar.encoding, text: { field: 'region' } } };
    const painted = await inks(spec, theme);
    const marks = painted.filter((p) => p.role === 'mark' && p.marktype === 'text');
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) expect(m.fill).toBe(strong);
    expectOnlyTokenInks(painted);
  });

  it('paints a bar with the neutral style in the neutral data colour', async () => {
    const painted = await inks({ ...bar, mark: { type: 'bar', style: 'neutral' } }, theme);
    const marks = painted.filter((p) => p.role === 'mark' && p.marktype === 'rect');
    expect(marks).toHaveLength(2);
    for (const m of marks) expect(m.fill).toBe(t.color('color.data.neutral').toLowerCase());
    expectOnlyTokenInks(painted);
  });

  it('paints facet header labels and titles in the label colour', async () => {
    const spec = { ...bar, encoding: { ...bar.encoding, column: { field: 'region' } } };
    const painted = await inks(spec, theme);
    const headers = painted.filter(
      (p) => p.text === 'East' || p.text === 'West' || p.text === 'region',
    );
    expect(headers.map((h) => h.text).sort()).toEqual(['East', 'West', 'region']);
    for (const h of headers) expect(h.fill).toBe(muted);
    expectOnlyTokenInks(painted);
  });

  it("keeps the themed axis when a spec's config turns the grid off", async () => {
    const painted = await inks({ ...bar, config: { axis: { grid: false } } }, theme);
    expect(painted.filter((p) => p.role === 'axis-grid')).toHaveLength(0);
    const labels = painted.filter((p) => p.role === 'axis-label');
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) expect(l.fill).toBe(muted);
    expectOnlyTokenInks(painted);
  });
});

describe('buildVegaLiteSpec config merge', () => {
  const config = (author: Record<string, unknown>) =>
    buildVegaLiteSpec(panel({ ...bar, config: author }), rows, 'dark').config as Record<
      string,
      Record<string, unknown>
    >;
  const themed = buildVegaLiteSpec(panel(bar), rows, 'dark').config as Record<
    string,
    Record<string, unknown>
  >;

  it('merges an author block into the themed block, key by key', () => {
    const axis = config({ axis: { grid: false } }).axis;
    expect(axis).toEqual({ ...themed.axis, grid: false });
  });

  it('keeps the other palettes when an author sets one', () => {
    const range = config({ range: { category: ['#000000'] } }).range;
    expect(range).toEqual({ ...themed.range, category: ['#000000'] });
  });

  it('lets an author replace a scalar and add a new block', () => {
    const merged = config({ padding: 0, area: { opacity: 0.5 } });
    expect(merged.padding).toBe(0);
    expect(merged.area).toEqual({ opacity: 0.5 });
    expect(merged.axis).toEqual(themed.axis);
  });
});
