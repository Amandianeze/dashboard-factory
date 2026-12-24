/**
 * Panel frame (docs/lld/panel-frame.md): the card every panel sits in. A named region (h2), an
 * optional description on a focusable info button (not title=), and an error boundary.
 */
import { Info } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { PanelFrameProps } from '../../../docs/lld/panel-frame.props';
import { PanelErrorBoundary } from '../../renderers/PanelRenderer';
import { Button } from '../ui/button';
import { Icon } from '../ui/icon';
import { Tooltip } from '../ui/tooltip';

export type { PanelFrameProps };

/**
 * The card a panel sits in, with its title, body and an error boundary.
 *
 * @import import { PanelFrame } from '../../components/panels/panel-frame';
 */
export function PanelFrame({
  id,
  title,
  description,
  kind,
  span,
  busy,
  actions,
  children,
  resetKey,
}: PanelFrameProps) {
  return (
    <section
      className="panel"
      style={{ '--span': span } as CSSProperties}
      data-testid={`panel-${id}`}
      data-kind={kind}
      aria-labelledby={`panel-${id}-title`}
      aria-busy={busy || undefined}
    >
      <div className="panel-head">
        <h2 id={`panel-${id}-title`}>{title}</h2>
        {description && (
          <Tooltip content={description}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`About ${title}`}
              // Square, and as quiet as the title it explains.
              className="px-(--space-stack-2xs) text-(color:--panel-title-color)"
            >
              <Icon icon={Info} />
            </Button>
          </Tooltip>
        )}
        {actions}
      </div>
      <div className="panel-body">
        <PanelErrorBoundary resetKey={resetKey}>{children}</PanelErrorBoundary>
      </div>
    </section>
  );
}
