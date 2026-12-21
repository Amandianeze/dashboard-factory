/**
 * Eval (docs/factory/eval.md).
 *
 *   pnpm run eval                        check the grader against the golden cases in evals/ (verify)
 *   pnpm run eval <spec | run-dir> …     grade specs and print the findings; never fails on findings
 *   pnpm run eval --json <spec | run-dir> …
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Row } from '../../src/data/transforms';
import { parseDashboardYaml } from '../../src/spec/validate';
import { loadFixture } from '../lib/specs';
import { ROOT } from '../lib/root';
import { RULES, gradeSpec, summarize, type Finding, type RuleId } from './grade';

export const CASES_DIR = join(ROOT, 'evals', 'cases');
const USAGE = 'usage: pnpm run eval [--json] [<spec.dashboard.yaml | run-dir> ...]';

const key = (f: Finding) => `${f.rule}@${f.panel}`;

/** Expected `rule@panel` ids against what the grader found. */
export function diffFindings(expected: string[], got: Finding[]) {
  const found = new Set(got.map(key));
  const want = new Set(expected);
  return {
    missing: [...want].filter((k) => !found.has(k)).sort(),
    extra: [...found].filter((k) => !want.has(k)).sort(),
  };
}

/** Rules that no golden case expects to fire: each rule needs one, or it is untested. */
export function uncoveredRules(expectedPerCase: string[][]): RuleId[] {
  const fired = new Set(expectedPerCase.flat().map((k) => k.split('@')[0]));
  return (Object.keys(RULES) as RuleId[]).filter((r) => !fired.has(r));
}

export function reportMarkdown(results: { file: string; findings: Finding[] }[]): string {
  return results
    .map(({ file, findings }) => {
      const s = summarize(findings);
      const head = `${file}: ${s.pass ? 'pass' : 'fail'} (${s.blocker} blocker, ${s['should-fix']} should-fix, ${s.nit} nit)`;
      if (!findings.length) return head;
      const rows = findings.map(
        (f) => `| ${f.severity} | ${f.rule} | ${f.panel} | ${f.evidence} |`,
      );
      return [
        head,
        '',
        '| Severity | Rule | Panel | Evidence |',
        '| --- | --- | --- | --- |',
        ...rows,
      ].join('\n');
    })
    .join('\n\n');
}

/** Parse a spec file and grade it with its fixture rows. */
export function gradeFile(file: string): Finding[] | string {
  const parsed = parseDashboardYaml(readFileSync(file, 'utf8'));
  if (!parsed.ok) return `does not parse:\n  ${parsed.errors.join('\n  ')}`;
  const data: Record<string, Row[]> = {};
  for (const [id, ds] of Object.entries(parsed.spec.datasets)) {
    if (ds.source !== 'fixture') continue;
    const rows = loadFixture(ds.path);
    if (typeof rows === 'string') return rows;
    data[id] = rows;
  }
  return gradeSpec(parsed.spec, data);
}

/** A spec file, or every *.dashboard.yaml in a directory (a factory run). */
function specFiles(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path)
    .filter((f) => f.endsWith('.dashboard.yaml'))
    .map((f) => join(path, f));
}

function goldenMode(): number {
  const cases = readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.expected.json'))
    .sort();
  const problems: string[] = [];
  const expectedPerCase: string[][] = [];
  for (const c of cases) {
    const name = basename(c, '.expected.json');
    const golden = JSON.parse(readFileSync(join(CASES_DIR, c), 'utf8')) as {
      spec?: string;
      findings: string[];
    };
    expectedPerCase.push(golden.findings);
    const spec = golden.spec ? join(ROOT, golden.spec) : join(CASES_DIR, `${name}.dashboard.yaml`);
    const got = existsSync(spec) ? gradeFile(spec) : `${relative(ROOT, spec)} not found`;
    if (typeof got === 'string') {
      problems.push(`${name}: ${got}`);
      continue;
    }
    const { missing, extra } = diffFindings(golden.findings, got);
    if (missing.length || extra.length)
      problems.push(
        `${name}: ${[...missing.map((k) => `missing ${k}`), ...extra.map((k) => `unexpected ${k}`)].join(', ')}`,
      );
  }
  for (const f of readdirSync(CASES_DIR).filter((f) => f.endsWith('.dashboard.yaml')))
    if (!cases.includes(f.replace('.dashboard.yaml', '.expected.json')))
      problems.push(`${f}: no ${f.replace('.dashboard.yaml', '.expected.json')}`);
  for (const r of uncoveredRules(expectedPerCase))
    problems.push(`rule ${r}: no golden case fires it`);

  if (problems.length) {
    console.error(`✗ eval: ${problems.length} golden problem(s)\n  ${problems.join('\n  ')}`);
    return 1;
  }
  console.log(`✓ eval: ${cases.length} golden cases, ${Object.keys(RULES).length} rules covered`);
  return 0;
}

function gradeMode(paths: string[], json: boolean): number {
  const results: { file: string; findings: Finding[] }[] = [];
  let failed = false;
  for (const file of paths.flatMap((p) => specFiles(join(ROOT, relative(ROOT, p))))) {
    const got = gradeFile(file);
    if (typeof got === 'string') {
      console.error(`✗ ${relative(ROOT, file)} ${got}`);
      failed = true;
    } else results.push({ file: relative(ROOT, file), findings: got });
  }
  if (json)
    console.log(
      JSON.stringify(
        results.map((r) => ({ ...r, summary: summarize(r.findings) })),
        null,
        2,
      ),
    );
  else console.log(reportMarkdown(results));
  return failed ? 1 : 0;
}

function main(argv: string[]): number {
  const json = argv.includes('--json');
  const paths = argv.filter((a) => a !== '--json');
  const unknown = paths.find((p) => p.startsWith('-') || !existsSync(p));
  if (unknown) {
    console.error(`${USAGE}\n  not a file or directory: ${unknown}`);
    return 2;
  }
  return paths.length ? gradeMode(paths, json) : goldenMode();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  process.exitCode = main(process.argv.slice(2));
