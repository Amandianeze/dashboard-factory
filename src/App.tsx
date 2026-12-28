import { useEffect, useState } from 'react';
import { EmptyState } from './components/ui/empty-state';
import { NavCard } from './components/ui/nav-card';
import { TitleBand } from './components/ui/title-band';
import { DashboardView } from './dashboard/DashboardView';
import { dashboards } from './dashboard/registry';
import { currentId } from './dashboard/route';
import { FoundationsPage } from './foundations/FoundationsPage';
import { loadAhead } from './renderers/loadAhead';
import { ThemePicker } from './theme/ThemePicker';

const currentPage = () => (window.location.hash === '#/foundations' ? 'foundations' : undefined);

const specs = dashboards.flatMap(({ result }) => (result.ok ? [result.spec] : []));

export function App() {
  const [id, setId] = useState(currentId);
  const [page, setPage] = useState(currentPage);
  useEffect(() => {
    const onHash = () => {
      setId(currentId());
      setPage(currentPage());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const entry = id
    ? dashboards.find((d) => (d.result.ok ? d.result.spec.id === id : d.file.startsWith(id)))
    : undefined;

  const onList = page !== 'foundations' && !entry?.result.ok;
  // Its cleanup runs before the effects of the dashboard that replaces the list.
  useEffect(() => (onList ? loadAhead(specs) : undefined), [onList]);

  if (page === 'foundations') return <FoundationsPage />;
  if (entry?.result.ok)
    return <DashboardView key={id} spec={entry.result.spec} actions={<ThemePicker />} />;

  return (
    <main className="dashboard">
      <TitleBand
        title="Dashboards"
        actions={<ThemePicker />}
        description={
          <>
            Each card is a spec in /dashboards. Invalid specs show their validation errors. Design
            tokens: <a href="#/foundations">Foundations</a>.
          </>
        }
      />
      {id && !entry && (
        <EmptyState
          variant="error"
          title={`No dashboard with id “${id}”`}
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
