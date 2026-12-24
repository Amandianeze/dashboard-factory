/**
 * Sparkline (docs/lld/sparkline.md): a word-sized trend line with no axes. React renders the SVG;
 * d3 computes the scales and the path. Size comes from the `sparkline.*` tokens, colours and mark
 * sizes from the chart tokens, so a theme switch restyles it without a re-render.
 */
import { line, scaleLinear } from 'd3';
import { useMemo } from 'react';
import type { SparklineProps } from '../../../docs/lld/sparkline.props';
import { useTheme } from '../../theme/ThemeProvider';

export type { SparklineProps };

const present = (v: number | null): v is number => v !== null && Number.isFinite(v);

/**
 * Keep at most `maxPoints` values: each bucket keeps its lowest and highest value in their
 * original order (peaks survive), and a bucket with no values keeps one null (gaps survive).
 */
export function decimate(values: (number | null)[], maxPoints: number): (number | null)[] {
  if (values.length <= maxPoints) return values;
  const size = Math.ceil(values.length / Math.max(1, Math.floor(maxPoints / 2)));
  const out: (number | null)[] = [];
  for (let i = 0; i < values.length; i += size) {
    const bucket = values.slice(i, i + size);
    let lo = -1;
    let hi = -1;
    bucket.forEach((v, j) => {
      if (!present(v)) return;
      if (lo < 0 || v < bucket[lo]!) lo = j;
      if (hi < 0 || v > bucket[hi]!) hi = j;
    });
    if (lo < 0) out.push(null);
    else if (lo === hi) out.push(bucket[lo]!);
    else out.push(bucket[Math.min(lo, hi)]!, bucket[Math.max(lo, hi)]!);
  }
  return out;
}

export interface SparklineGeometry {
  /** SVG path data; nulls split it into segments. */
  line: string;
  /** Position of the last value, when the series ends on one. */
  last: { x: number; y: number } | null;
}

/**
 * Path for `values` in a width × height box, inset so the end point isn't clipped. Fewer than two
 * values → null (the number stands alone); all equal → a flat line at mid-height.
 */
export function sparklineGeometry(
  values: (number | null)[],
  width: number,
  height: number,
  inset: number,
): SparklineGeometry | null {
  const series = decimate(values, Math.max(2, Math.floor(width)) * 2);
  const finite = series.filter(present);
  if (finite.length < 2) return null;
  const x = scaleLinear()
    .domain([0, Math.max(1, series.length - 1)])
    .range([inset, width - inset]);
  const y = scaleLinear()
    .domain([Math.min(...finite), Math.max(...finite)])
    .range([height - inset, inset]);
  const path = line<number | null>()
    .defined(present)
    .x((_, i) => x(i))
    .y((v) => y(v!))(series);
  const end = series[series.length - 1] ?? null;
  return {
    line: path ?? '',
    last: present(end) ? { x: x(series.length - 1), y: y(end) } : null,
  };
}

/**
 * Text alternative: direction and change from the first to the last value, e.g.
 * "Revenue by date: up from $1,203 to $1,480 (+23.0%)".
 */
export function describeTrend(
  subject: string,
  values: (number | null)[],
  formatValue: (n: number) => string,
  formatPct: (n: number) => string,
): string {
  const finite = values.filter(present);
  if (finite.length < 2) return `${subject}: not enough values for a trend`;
  const first = finite[0]!;
  const last = finite[finite.length - 1]!;
  if (first === last) return `${subject}: flat at ${formatValue(last)}`;
  const pct = first === 0 ? '' : ` (${formatPct((last - first) / Math.abs(first))})`;
  return `${subject}: ${last > first ? 'up' : 'down'} from ${formatValue(first)} to ${formatValue(last)}${pct}`;
}

/**
 * A word-sized trend line with no axes.
 *
 * @import import { Sparkline } from '../../components/panels/sparkline';
 */
export function Sparkline({ values, label, highlightLast = true }: SparklineProps) {
  const { tokens } = useTheme();
  const { width, height } = tokens.sparkline;
  const radius = tokens.chart.mark['point-diameter'] / 2; // raw-ok: radius is half the diameter token
  const geometry = useMemo(
    () => sparklineGeometry(values, width, height, radius),
    [values, width, height, radius],
  );
  if (!geometry) return null;
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block shrink-0"
      data-testid="sparkline"
    >
      <path
        d={geometry.line}
        fill="none"
        style={{
          stroke: 'var(--color-data-categorical-1)',
          strokeWidth: 'var(--chart-mark-line-width)',
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        }}
      />
      {highlightLast && geometry.last && (
        <circle
          cx={geometry.last.x}
          cy={geometry.last.y}
          r={radius}
          style={{ fill: 'var(--color-data-highlight)' }}
        />
      )}
    </svg>
  );
}
