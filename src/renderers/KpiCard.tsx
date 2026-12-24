import { format } from 'd3';
import type { KpiCardProps } from '../../docs/lld/kpi-card.props';
import { KpiValue } from '../components/panels/kpi-value';
import { describeTrend, Sparkline } from '../components/panels/sparkline';
import { FormattedValue } from '../components/ui/formatted-value';
import { aggregate, trendSeries } from '../data/transforms';
import { formats } from '../theme/generated/themes';

export type { KpiCardProps };

/**
 * One headline number in a panel.
 *
 * @import import { KpiCard } from '../../renderers/KpiCard';
 */
export function KpiCard({ panel, rows }: KpiCardProps) {
  const value = aggregate(rows, panel.field, panel.aggregate);
  const { comparison, trend } = panel;
  const series = trend
    ? trendSeries(rows, trend.x, panel.field, panel.aggregate, trend.timeUnit)
    : [];
  return (
    <div className="kpi">
      {comparison ? (
        <div className="kpi-value">
          <KpiValue
            current={value}
            previous={aggregate(rows, comparison.compareTo.field, panel.aggregate)}
            format={panel.format}
            comparison={comparison}
          />
        </div>
      ) : (
        <span className="kpi-value">
          <FormattedValue value={value} format={panel.format} size="kpi" />
        </span>
      )}
      {trend && (
        <Sparkline
          values={series}
          label={describeTrend(
            trend.label ?? `${panel.title} by ${trend.x}`,
            series,
            format(panel.format),
            format(formats.number['delta-percent']),
          )}
        />
      )}
    </div>
  );
}
