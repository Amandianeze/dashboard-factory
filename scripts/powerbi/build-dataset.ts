/** Build denormalized fixture rows from exported CSVs (star-schema join) or deterministic seeded PRNG. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Row } from '../../src/data/transforms';
import { joinPaths } from './parse-tmdl';
import type { DatasetColumnSpec, JoinStep, ReportEntry, TmdlModel } from './types';

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32 — deterministic PRNG matching scripts/generate-fixtures.ts. */
function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RFC-4180-compatible CSV parser (no external runtime dependencies). */
export function parseCsv(text: string): Array<Record<string, string>> {
  const input = text
    .replace(/^\ufeff/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  const header = rows[0];
  if (!header) return [];
  const out: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const vals = rows[r]!;
    const obj: Record<string, string> = {};
    for (let c = 0; c < header.length; c++) {
      obj[header[c]!] = vals[c] ?? '';
    }
    out.push(obj);
  }
  return out;
}

/** Exports write a date as a midnight timestamp: "2023-12-01 00:00:00" is "2023-12-01". */
const dropMidnight = (s: string) =>
  s.replace(/^(\d{4}-\d{2}-\d{2})[T ]00:00(?::00(?:\.0+)?)?Z?$/, '$1');

const joinKey = (raw: string | undefined) => dropMidnight((raw ?? '').trim());

/** A CSV cell as its declared type: null when blank, undefined when it cannot be read as one. */
function coerceCsvValue(
  raw: string | undefined,
  type: DatasetColumnSpec['type'],
): string | number | null | undefined {
  const s = raw?.trim();
  if (!s) return null;
  if (type === 'quantitative') {
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
  }
  if (type === 'temporal') {
    const date = dropMidnight(s).replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T');
    return Number.isNaN(Date.parse(date)) ? undefined : date;
  }
  return s;
}

const SAMPLE_POOLS: Array<[RegExp, string[]]> = [
  [/region/i, ['North', 'South', 'East', 'West']],
  [/country/i, ['Germany', 'France', 'United Kingdom', 'United States', 'Canada', 'Spain']],
  [/business.?line|category|line/i, ['Cloud', 'Cybersecurity', 'Data & AI', 'Software']],
  [/segment/i, ['Enterprise', 'Mid-Market', 'SMB', 'Public Sector']],
  [/product/i, ['Atlas', 'Beacon', 'Cobalt', 'Drift', 'Echo']],
  [
    /customer|contractor|account/i,
    ['QuantumMatrix', 'CyberSystems', 'SkyTech', 'NeuralSync', 'TechWave', 'NovaGrid'],
  ],
  [/year/i, ['2024', '2025']],
  [/month/i, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']],
  [/mode|status|class/i, ['Selected', 'Unselected']],
];

function syntheticCategoryValues(fieldName: string): string[] {
  for (const [re, pool] of SAMPLE_POOLS) {
    if (re.test(fieldName)) return pool;
  }
  return ['Group A', 'Group B', 'Group C', 'Group D', 'Group E'];
}

function syntheticNumber(rand: () => number, col: DatasetColumnSpec): number {
  const lower = col.field.toLowerCase();
  if (
    lower.includes('margin') ||
    lower.includes('pct') ||
    lower.includes('rel') ||
    col.formatString?.includes('%')
  ) {
    const v = col.signed ? (rand() - 0.45) * 0.4 : 0.12 + rand() * 0.48;
    return Math.round(v * 1000) / 1000;
  }
  if (col.signed) {
    return Math.round((rand() - 0.45) * 8_000);
  }
  return Math.round(500 + rand() * 14_500);
}

/** Generate deterministic synthetic rows for all declared columns. */
export function generateSyntheticRows(
  seedKey: string,
  columns: Map<string, DatasetColumnSpec>,
  rowCount = 144,
): Row[] {
  const rand = mulberry32(hashString(seedKey));
  const cols = [...columns.values()];
  const startUtc = Date.UTC(2025, 0, 1);
  const pools = new Map<string, string[]>();
  for (const c of cols) {
    if (c.type === 'nominal' || c.type === 'ordinal') {
      pools.set(c.field, syntheticCategoryValues(c.field));
    }
  }

  const rows: Row[] = [];
  for (let i = 0; i < rowCount; i++) {
    const row: Row = {};
    const monthIdx = i % 12;
    const monthDate = new Date(Date.UTC(2025, monthIdx, 1)).toISOString().slice(0, 10);
    const dayDate = new Date(startUtc + i * 86_400_000).toISOString().slice(0, 10);

    for (const c of cols) {
      if (c.countsValuesOf) {
        row[c.field] = 1;
      } else if (c.type === 'temporal') {
        row[c.field] = /month/i.test(c.field) ? monthDate : dayDate;
      } else if (c.type === 'quantitative') {
        row[c.field] = syntheticNumber(rand, c);
      } else {
        const pool = pools.get(c.field) ?? ['Group A', 'Group B'];
        row[c.field] = pool[Math.floor(rand() * pool.length)]!;
      }
    }
    rows.push(row);
  }
  return rows;
}

type CsvRow = Record<string, string>;

/** Read the exported tables of one --csv-dir, each once, and index them by join key. */
function csvTables(csvDir: string) {
  const tables = new Map<string, CsvRow[] | undefined>();
  const indexes = new Map<string, Map<string, CsvRow | null>>();

  const read = (table: string): CsvRow[] | undefined => {
    if (!tables.has(table)) {
      const file = join(csvDir, `${table}.csv`);
      tables.set(table, existsSync(file) ? parseCsv(readFileSync(file, 'utf8')) : undefined);
    }
    return tables.get(table);
  };
  /** Why `table[column]` cannot be read, if it cannot. */
  const problem = (table: string, column: string): string | undefined => {
    const rows = read(table);
    if (!rows) return `"${table}.csv" not found in --csv-dir`;
    if (rows.length > 0 && !(column in rows[0]!)) return `no "${column}" column in "${table}.csv"`;
    return undefined;
  };
  /** Rows of the joined table by key; null marks a key that several rows share. */
  const index = ({ toTable, toColumn }: JoinStep) => {
    const id = JSON.stringify([toTable, toColumn]);
    let byKey = indexes.get(id);
    if (!byKey) {
      byKey = new Map();
      for (const row of read(toTable) ?? []) {
        const key = joinKey(row[toColumn]);
        if (key) byKey.set(key, byKey.has(key) ? null : row);
      }
      indexes.set(id, byKey);
    }
    return byKey;
  };
  return { read, problem, index };
}

/**
 * Build dataset rows. With `--csv-dir`: one row per primary fact row, dimensions joined along
 * active many-to-one relationships; a cell that cannot be resolved is null and reported, never
 * sampled. Without it: deterministic synthetic rows.
 */
export function buildDatasetRows(opts: {
  seedKey: string;
  model: TmdlModel;
  primaryFactTable?: string;
  columns: Map<string, DatasetColumnSpec>;
  csvDir?: string;
  mapped: ReportEntry[];
  approximated: ReportEntry[];
}): Row[] {
  const { seedKey, model, primaryFactTable, columns, csvDir, mapped, approximated } = opts;

  if (!csvDir || !primaryFactTable) {
    const rows = generateSyntheticRows(seedKey, columns);
    approximated.push({
      category: 'dataset',
      source: primaryFactTable ?? 'synthetic',
      target: `${rows.length} synthetic rows`,
      detail: 'generated deterministic fixture rows from TMDL column types (no --csv-dir supplied)',
    });
    return rows;
  }

  const csv = csvTables(csvDir);
  const factRows = csv.read(primaryFactTable);
  if (!factRows) {
    throw new Error(
      `fact table CSV "${primaryFactTable}.csv" not found in --csv-dir ${csvDir}. Export it, or omit --csv-dir for synthetic rows.`,
    );
  }

  const paths = joinPaths(model, primaryFactTable);
  const joined = new Set<string>();
  const out: Row[] = factRows.map(() => ({}));

  for (const c of columns.values()) {
    const path = paths.get(c.sourceTable);
    let from = primaryFactTable;
    const problems = (path ?? []).flatMap((step) => {
      const found = [csv.problem(from, step.fromColumn), csv.problem(step.toTable, step.toColumn)];
      from = step.toTable;
      return found;
    });
    const problem = path
      ? [...problems, csv.problem(c.sourceTable, c.sourceColumn)].find((p) => p)
      : `no active many-to-one join path from "${primaryFactTable}"`;

    let unmatched = 0;
    let blank = 0;
    const unreadable: string[] = [];
    const sourceType = c.countsValuesOf ?? c.type;
    factRows.forEach((fact, i) => {
      let row: CsvRow | null | undefined = problem ? null : fact;
      for (const step of problem ? [] : path!) {
        row = row && csv.index(step).get(joinKey(row[step.fromColumn]));
      }
      const raw = row?.[c.sourceColumn];
      const value = coerceCsvValue(raw, sourceType);
      if (!row) unmatched++;
      else if (value === null) blank++;
      else if (value === undefined) unreadable.push(raw!);
      out[i]![c.field] = c.countsValuesOf && value != null ? 1 : (value ?? null);
    });

    if (!problem && path!.length > 0) joined.add(c.sourceTable);
    const details = problem
      ? [`left empty in every row: ${problem}`]
      : [
          ...(unmatched
            ? [`left empty in ${unmatched} of ${out.length} rows: no single match for the join key`]
            : []),
          ...(unreadable.length
            ? [
                `left empty in ${unreadable.length} of ${out.length} rows: not a valid ${sourceType} value (first: "${unreadable[0]}")`,
              ]
            : []),
          ...(c.countedDistinct && unmatched + blank > 0
            ? [
                `${unmatched + blank} of ${out.length} rows are empty: charts count empty as one distinct value, KPI cards do not`,
              ]
            : []),
        ];
    for (const detail of details) {
      approximated.push({
        category: 'dataset',
        source: `${c.sourceTable}[${c.sourceColumn}]`,
        target: c.field,
        detail,
      });
    }
  }

  mapped.push({
    category: 'dataset',
    source: `${primaryFactTable}.csv (+ ${joined.size} joined dimension CSVs)`,
    target: `${out.length} rows`,
    detail: `hydrated via active TMDL relationships`,
  });
  return out;
}
