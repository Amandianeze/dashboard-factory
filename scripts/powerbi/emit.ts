/** Orchestrate PBIP -> DashboardSpec YAML, fixture JSON, Markdown import report, and validation. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { format, resolveConfig } from 'prettier';
import { stringify } from 'yaml';
import type { DashboardSpecInput } from '../../src/spec/types';
import { ROOT } from '../lib/root';
import { checkSpecFile } from '../lib/specs';
import { buildDatasetRows } from './build-dataset';
import { mapPageToDashboard, toDashboardId } from './map-visuals';
import { readTmdlModel } from './parse-tmdl';
import { readPbirPages, resolvePbipPaths, selectPbirPage } from './read-pbip';
import type { ImportReport, ReportEntry } from './types';

export interface ImportOptions {
  pbipPath: string;
  page?: string;
  id?: string;
  csvDir?: string;
  outDir?: string;
  dryRun?: boolean;
  /** Replace an existing spec, fixture or report of the same id. */
  force?: boolean;
}

export interface ImportResult {
  dashboardId: string;
  spec: DashboardSpecInput;
  yamlText: string;
  reportMarkdown: string;
  report: ImportReport;
  rowsCount: number;
  /** Empty on a dry run and when validation failed: nothing was written. */
  writtenFiles: {
    specPath?: string;
    fixturePath?: string;
    reportPath?: string;
  };
}

function renderSection(title: string, entries: ReportEntry[]): string[] {
  const lines = [`## ${title} (${entries.length})`, ''];
  if (entries.length === 0) {
    lines.push('_None._', '');
    return lines;
  }
  lines.push('| Category | Source | Target | Detail |', '| --- | --- | --- | --- |');
  for (const e of entries) {
    const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    lines.push(
      `| ${esc(e.category)} | ${esc(e.source)} | ${esc(e.target ?? '—')} | ${esc(e.detail)} |`,
    );
  }
  lines.push('');
  return lines;
}

/** Format an ImportReport as deterministic Markdown (omits wall-clock timestamps for golden tests). */
export function renderImportReport(report: ImportReport): string {
  const lines: string[] = [
    `# Power BI Import Report — \`${report.dashboardId}\``,
    '',
    `- **Source PBIP:** \`${report.sourcePbip}\``,
    `- **Page:** ${report.pageName} (\`${report.pageId}\`, ${report.canvas.width}×${report.canvas.height})`,
    `- **Validation:** ${report.validationErrors.length === 0 ? 'PASS (0 errors)' : `FAIL (${report.validationErrors.length} error(s))`}`,
    '',
    ...renderSection('Mapped', report.mapped),
    ...renderSection('Approximated', report.approximated),
    ...renderSection('Skipped', report.skipped),
  ];

  if (report.validationErrors.length > 0) {
    lines.push('## Validation errors', '');
    for (const err of report.validationErrors) lines.push(`- ${err}`);
    lines.push('');
  }
  return lines.join('\n');
}

async function formatYaml(raw: string, outPath: string): Promise<string> {
  const cfg = (await resolveConfig(outPath)) ?? {};
  return format(raw, { ...cfg, parser: 'yaml' });
}

async function formatMarkdown(raw: string, outPath: string): Promise<string> {
  const cfg = (await resolveConfig(outPath)) ?? {};
  return format(raw, { ...cfg, parser: 'markdown' });
}

/** Write every file or none: on failure, files already replaced get their old content back. */
function writeAll(files: Array<[path: string, text: string]>): void {
  const before = files.map(([path]) => (existsSync(path) ? readFileSync(path) : undefined));
  const staged = files.map(([path]) => `${path}.importing`);
  let replaced = 0;
  try {
    files.forEach(([path, text], i) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(staged[i]!, text, 'utf8');
    });
    for (const [path] of files) {
      renameSync(staged[replaced]!, path);
      replaced++;
    }
  } catch (err) {
    files.slice(0, replaced).forEach(([path], i) => {
      const old = before[i];
      if (old) writeFileSync(path, old);
      else rmSync(path, { force: true });
    });
    throw err;
  } finally {
    for (const path of staged) rmSync(path, { force: true });
  }
}

/** Run the full PBIP import pipeline for one page. */
export async function importPowerBiPage(opts: ImportOptions): Promise<ImportResult> {
  const paths = resolvePbipPaths(opts.pbipPath);
  const pages = readPbirPages(paths.reportDir);
  const page = selectPbirPage(pages, opts.page);
  const model = readTmdlModel(paths.semanticModelDir);

  const dashboardId = opts.id ? toDashboardId(opts.id) : toDashboardId(page.displayName);
  const fixtureName = `${dashboardId}.json`;
  const outRoot = opts.outDir ?? ROOT;
  const specPath = join(outRoot, 'dashboards', `${dashboardId}.dashboard.yaml`);
  const fixturePath = join(outRoot, 'public', 'data', fixtureName);
  const reportPath = join(
    outRoot,
    'docs',
    'powerbi-importer',
    'reports',
    `${dashboardId}.import-report.md`,
  );
  const existing = [specPath, fixturePath, reportPath].filter((p) => existsSync(p));
  if (existing.length > 0 && !opts.dryRun && !opts.force) {
    throw new Error(
      `"${dashboardId}" already exists: ${existing.map((p) => relative(outRoot, p)).join(', ')}. Pass --id for a new dashboard, or --force to replace these files.`,
    );
  }

  const mapped = mapPageToDashboard(page, model, {
    sourcePbip: basename(paths.pbipFile),
    dashboardId,
    hasCsv: opts.csvDir !== undefined,
  });

  if (Object.keys(mapped.panels).length === 0) {
    throw new Error(
      `Page "${page.displayName}" produced 0 mappable panels (skipped ${mapped.report.skipped.length} items).`,
    );
  }

  const rows = buildDatasetRows({
    seedKey: dashboardId,
    model,
    primaryFactTable: mapped.primaryFactTable,
    columns: mapped.columns,
    csvDir: opts.csvDir,
    mapped: mapped.report.mapped,
    approximated: mapped.report.approximated,
  });

  const spec: DashboardSpecInput = {
    version: 1,
    id: dashboardId,
    title: page.displayName,
    description: `Imported from Power BI (${paths.projectName} · ${page.displayName}).`,
    datasets: {
      [mapped.datasetId]: {
        source: 'fixture',
        path: fixtureName,
        description: mapped.primaryFactTable
          ? `Denormalized from ${mapped.primaryFactTable} via TMDL relationships.`
          : 'Generated fixture dataset from TMDL schema.',
        fields: mapped.fields,
        semantics: mapped.semantics,
      },
    },
    filters: mapped.filters,
    layout: mapped.layout,
    panels: mapped.panels,
  };

  const rawYaml = `# yaml-language-server: $schema=./dashboard.schema.json\n${stringify(spec, { lineWidth: 100 })}`;
  const yamlText = await formatYaml(rawYaml, specPath);

  // Validate with the exact repo validator (checkSpecFile) before any output path is touched
  const fixtureText = JSON.stringify(rows);
  const tmp = mkdtempSync(join(tmpdir(), 'pbi-import-'));
  try {
    const tmpSpec = join(tmp, basename(specPath));
    writeFileSync(tmpSpec, yamlText, 'utf8');
    writeFileSync(join(tmp, fixtureName), fixtureText, 'utf8');
    mapped.report.validationErrors = checkSpecFile(tmpSpec, tmp).errors;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const reportMarkdown = await formatMarkdown(renderImportReport(mapped.report), reportPath);

  const writes = !opts.dryRun && mapped.report.validationErrors.length === 0;
  if (writes) {
    writeAll([
      [fixturePath, fixtureText],
      [specPath, yamlText],
      [reportPath, reportMarkdown],
    ]);
  }

  return {
    dashboardId,
    spec,
    yamlText,
    reportMarkdown,
    report: mapped.report,
    rowsCount: rows.length,
    writtenFiles: writes ? { specPath, fixturePath, reportPath } : {},
  };
}
