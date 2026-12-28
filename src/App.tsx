import { useEffect, useState } from 'react';
import { DashboardList } from './dashboard/DashboardList';
import { DashboardView } from './dashboard/DashboardView';
import { dashboards } from './dashboard/registry';
import { currentId, isFoundations } from './dashboard/route';
import { FoundationsPage } from './foundations/FoundationsPage';
import { ThemePicker } from './theme/ThemePicker';

export function App() {
  const [id, setId] = useState(currentId);
  const [foundations, setFoundations] = useState(isFoundations);
  useEffect(() => {
    const onHash = () => {
      setId(currentId());
      setFoundations(isFoundations());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const entry = id
    ? dashboards.find((d) => (d.result.ok ? d.result.spec.id === id : d.file.startsWith(id)))
    : undefined;

  if (foundations) return <FoundationsPage />;
  if (entry?.result.ok)
    return <DashboardView key={id} spec={entry.result.spec} actions={<ThemePicker />} />;

  return <DashboardList actions={<ThemePicker />} unknownId={entry ? undefined : id} />;
}
