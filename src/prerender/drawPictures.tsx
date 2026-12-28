/**
 * Draws each chart as an SVG at build time, with the code that draws the live one: the same spec
 * builders, engine and D3 components. Only the letter widths differ (see `letterWidth`). Plotly
 * can't draw without a browser, so its panels keep the placeholder.
 */
import { gzipSync } from 'node:zlib';
import { renderToStaticMarkup } from 'react-dom/server';
import * as vega from 'vega';
import { compile, type TopLevelSpec } from 'vega-lite';
import type { Row } from '../data/transforms';
import { D3Drawing } from '../renderers/D3Chart';
import { MAX_FITS, nextFit, NO_FIT } from '../renderers/flintFit';
import { buildFlintSpec, type Size } from '../renderers/flintSpec';
import { buildVegaLiteSpec } from '../renderers/vegaLiteSpec';
import type { DashboardSpec, DatasetSpec, PanelSpec } from '../spec/types';
import { densities, themes, type ThemeName } from '../theme/generated/themes';
import { ThemeProvider } from '../theme/ThemeProvider';

/** The screens to draw for: the full page, and a phone, where panels stack. */
const SCREENS = [
  // raw-ok: {layout.container.max}
  { width: 1440, stacked: false },
  // raw-ok: tablets on their side and small laptop windows, 945 to 1215 px
  { width: 1080, stacked: false },
  // raw-ok: the middle of the usual phones, 360 to 440 px
  { width: 400, stacked: true },
];
type Screen = (typeof SCREENS)[number];
/** How far a picture may be stretched, each way, to fill a panel of another size. */
const STRETCH = 0.15;
/** The pictures of one dashboard in one theme, in gzipped bytes. */
const PICTURES_BUDGET = 20_000;

/**
 * Without a canvas, Vega takes 0.8 em for every letter, which moves the axes and drops labels. These
 * are averages of Inter, the first font of the chart labels.
 */
const letterWidth = (c: string) => {
  if (/[ .,:;'|!ijlIftr()-]/.test(c)) return 0.31;
  if (/[mwMW%@]/.test(c)) return 0.92;
  if (/\d/.test(c)) return 0.59;
  return /[A-Z$]/.test(c) ? 0.67 : 0.57;
};
// Missing from Vega's types.
const { textMetrics } = vega as unknown as {
  textMetrics: { width: (item: { fontSize?: number }, text: unknown) => number };
};
const textWidth = (text: string, fontSize: number) =>
  [...text].reduce((em, c) => em + letterWidth(c), 0) * fontSize;
textMetrics.width = ({ fontSize = 11 }, text) => textWidth(String(text ?? ''), fontSize);

/** Flint chooses the time labels that fit with a canvas, and without one also takes 0.8 em. */
function withCanvas<T>(build: () => T): T {
  const canvas = {
    font: '',
    measureText: (text: string) => ({
      width: textWidth(text, parseFloat(/\S+px/.exec(canvas.font)![0])),
    }),
  };
  const page = globalThis as { document?: unknown };
  page.document = { createElement: () => ({ getContext: () => canvas }) };
  try {
    return build();
  } finally {
    delete page.document;
  }
}

const vegaSvg = (spec: TopLevelSpec) =>
  new vega.View(vega.parse(compile(spec).spec), { renderer: 'none' }).toSVG();

function sizeOf(svg: string): Size {
  const [, width, height] = /^<svg[^>]* width="([\d.]+)" height="([\d.]+)"/.exec(svg)!;
  return { width: Number(width), height: Number(height) };
}

async function draw(
  panel: PanelSpec,
  rows: Row[],
  semantics: DatasetSpec['semantics'],
  box: Size,
  theme: ThemeName,
) {
  if (panel.renderer === 'vega-lite')
    return vegaSvg({ ...buildVegaLiteSpec(panel, rows, theme), ...box } as TopLevelSpec);
  if (panel.renderer === 'd3')
    return renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <D3Drawing panel={panel} rows={rows} {...box} />
      </ThemeProvider>,
    );
  if (panel.renderer !== 'flint') return undefined;
  let fit = NO_FIT;
  for (let tries = 0; ; tries++) {
    const spec = withCanvas(() => buildFlintSpec(panel, rows, semantics, box, theme, fit));
    const svg = await vegaSvg(spec);
    const next = tries < MAX_FITS ? nextFit(spec, fit, sizeOf(svg), box) : undefined;
    if (!next) return svg;
    fit = next;
  }
}

/** The inside of a panel, as styles.css lays it out in comfortable density. */
function panelBody(span: number, rowHeight: number, { width, stacked }: Screen) {
  const { inset, grid } = densities.comfortable.space;
  const { panel, layout } = themes.light;
  const { fontSize, lineHeight } = panel.title.typography;
  const frame = 2 * (panel.padding + panel.border.width);
  const page = width - 2 * inset.page;
  const height = stacked ? Math.min(rowHeight, layout.panel['stacked-min-height']) : rowHeight;
  return {
    width: (stacked ? page : ((page + grid.gap) * span) / 12 - grid.gap) - frame,
    height: height - frame - fontSize * lineHeight - panel.title.gap,
  };
}

/** A picture that fills its slot, and shows only if that is about the size it was drawn for. */
function picture(svg: string, id: string, box: Size, { stacked }: Screen) {
  const { width, height } = sizeOf(svg);
  const near = (side: 'width' | 'height') =>
    `(min-${side}:${box[side] * (1 - STRETCH)}px) and (max-${side}:${box[side] * (1 + STRETCH)}px)`;
  const scaled = `viewBox="0 0 ${width} ${height}" width="${(100 * width) / box.width}%" height="${(100 * height) / box.height}%" preserveAspectRatio="none"`;
  const body = svg
    .replace(/^<svg[^>]*>/, `<svg ${scaled}>`)
    .replace(/ (aria-[\w-]+|role)="[^"]*"/g, '')
    // Ids are per page, and the live charts number theirs the same way.
    .replace(/( id="|url\(#)/g, `$1${id}-`);
  const layout = `${stacked ? 'all' : 'not all'} and (max-width:${themes.light.layout.breakpoint.stack}px)`;
  const show = `@media ${layout}{@container ${near('width')} and ${near('height')}{#${id}{display:block}}}`;
  return `<style>${show}</style><div id="${id}">${body}</div>`;
}

/** HTML by panel id. A chart that can't be drawn, or doesn't fit the budget, has no picture. */
export async function drawPictures(
  spec: DashboardSpec,
  data: Record<string, Row[]>,
  theme: ThemeName,
  warn: (message: string) => void,
) {
  const charts: Record<string, string> = {};
  let bytes = 0;
  for (const { height, cells } of spec.layout.rows)
    for (const { panel: id, span } of cells)
      try {
        const panel = spec.panels[id]!;
        let html = '';
        for (const [i, screen] of SCREENS.entries()) {
          const box = panelBody(span, height, screen);
          const { semantics } = spec.datasets[panel.dataset]!;
          const svg = await draw(panel, data[panel.dataset]!, semantics, box, theme);
          if (svg?.startsWith('<svg')) html += picture(svg, `picture-${id}-${i}`, box, screen);
        }
        if (!html) continue;
        const size = gzipSync(html).length;
        if (bytes + size > PICTURES_BUDGET)
          throw new Error(`its ${size} bytes go over PICTURES_BUDGET`);
        bytes += size;
        charts[id] = html;
      } catch (e) {
        warn(`${spec.id}: no ${theme} picture of ${id}: ${String(e)}`);
      }
  return charts;
}
