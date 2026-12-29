/**
 * The index page: a card for every dashboard. The build draws it too (src/prerender/pages.tsx), so
 * its cards are plain links that work before the app is there.
 */
import type { ReactNode } from 'react';
import { EmptyState } from '../components/ui/empty-state';
import { NavCard } from '../components/ui/nav-card';
import { TitleBand } from '../components/ui/title-band';
import { dashboards } from './registry';

export function DashboardList({
  actions,
  unknownId,
}: {
  actions: ReactNode;
  /** The id in the address, when no dashboard has it. */
  unknownId?: string;
}) {
  return (
    <main className="dashboard">
      <TitleBand
        title="Dashboards"
        actions={actions}
        description={
          <>
            Each card is a spec in /dashboards. Invalid specs show their validation errors. Design
            tokens: <a href="#/foundations">Foundations</a>.
          </>
        }
      />
      {unknownId && (
        <EmptyState
          variant="error"
          title={`No dashboard with id “${unknownId}”`}
          description="Pick one of the dashboards below."
          size="compact"
        />
      )}
      <ul className="index">
        {dashboards.map(({ file, result }) => (
          <NavCard
            key={file}
            file={file}
            href={result.ok ? `#/d/${result.spec.id}` : undefined}
            title={result.ok ? result.spec.title : file}
            description={result.ok ? result.spec.description : undefined}
            errors={result.ok ? undefined : result.errors}
          />
        ))}
      </ul>
    </main>
  );
}
