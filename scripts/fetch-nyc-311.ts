/**
 * Snapshot the last 30 complete days of NYC 311 service requests from NYC Open Data, counted by
 * day × borough × complaint type. The snapshot is committed; `pnpm run data:fixtures` derives the
 * fixture from it, so renders stay reproducible until the snapshot is refreshed on purpose.
 * Usage: pnpm run data:nyc311
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SNAPSHOT = join(import.meta.dirname, 'snapshots', 'nyc-311-30d.json');

const URL = 'https://data.cityofnewyork.us/resource/erm2-nwe9.json';
const DAYS = 30;
const LIMIT = 50_000;

async function query<T>(params: Record<string, string>): Promise<T[]> {
  const res = await fetch(`${URL}?${new URLSearchParams(params)}`);
  if (!res.ok) throw new Error(`NYC Open Data responded ${res.status} ${res.statusText}`);
  return (await res.json()) as T[];
}

const addDays = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

// The feed stops partway through its newest day, so that day is the exclusive end of the window.
const [latest] = await query<{ latest?: string }>({ $select: 'max(created_date) as latest' });
if (!latest?.latest) throw new Error('NYC Open Data returned no 311 requests');
const end = latest.latest.slice(0, 10);
const start = addDays(end, -DAYS);

// The API sends counts as strings and omits null fields.
const groups = await query<{
  day: string;
  borough?: string;
  complaint_type?: string;
  requests: string;
}>({
  $select: 'date_trunc_ymd(created_date) as day,borough,complaint_type,count(*) as requests',
  $where: `created_date >= '${start}' and created_date < '${end}'`,
  $group: 'day,borough,complaint_type',
  $order: 'borough,complaint_type,day',
  $limit: String(LIMIT),
});
if (groups.length >= LIMIT) throw new Error(`NYC Open Data hit the ${LIMIT}-row limit`);

const days = Array.from({ length: DAYS }, (_, i) => addDays(start, i));
const counts: Record<string, Record<string, number[]>> = {};
for (const g of groups) {
  const types = (counts[g.borough ?? 'Unspecified'] ??= {});
  const daily = (types[g.complaint_type ?? 'Unspecified'] ??= days.map(() => 0));
  const i = days.indexOf(g.day.slice(0, 10));
  daily[i] = (daily[i] ?? 0) + Number(g.requests);
}
const empty = days.filter((day) => !groups.some((g) => g.day.startsWith(day)));
if (empty.length > 0) throw new Error(`NYC Open Data has no requests for ${empty.join(', ')}`);

mkdirSync(join(SNAPSHOT, '..'), { recursive: true });
// counts[borough][complaint type][i] is the number of requests on days[i].
writeFileSync(SNAPSHOT, `${JSON.stringify({ source: URL, days, counts })}\n`);
console.log(`wrote ${start} to ${days.at(-1)} → scripts/snapshots/nyc-311-30d.json`);
