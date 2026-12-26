import type { ValidationResult } from '../spec/validate';

/** Every dashboards/*.dashboard.yaml, already parsed and validated by Vite (vite.config.ts). */
const files = import.meta.glob<ValidationResult>('/dashboards/*.dashboard.yaml', {
  import: 'default',
  eager: true,
});

export interface DashboardEntry {
  file: string;
  result: ValidationResult;
}

export const dashboards: DashboardEntry[] = Object.entries(files)
  .map(([path, result]) => ({ file: path.split('/').pop()!, result }))
  .sort((a, b) => a.file.localeCompare(b.file));
