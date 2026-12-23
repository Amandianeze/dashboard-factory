// PostToolUse (Edit|MultiEdit|Write): format, lint, typecheck and validate specs right after each
// edit, so mistakes surface while Claude still has the context to fix them.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { block, readInput, rel, run, tail } from './lib.mjs';

const input = await readInput();
const file = input.tool_input?.file_path;
if (!file || !existsSync(file)) process.exit(0);
const path = rel(file);
if (path.startsWith('..') || path.startsWith('node_modules/')) process.exit(0);

const problems = [];
const isCode = /\.(ts|tsx|js|mjs)$/.test(path);
const isSpec = /^dashboards\/.+\.dashboard\.ya?ml$/.test(path);
const isSchemaSource = /^src\/(spec|components\/d3\/charts)/.test(path);
const isLld = /^docs\/lld\/(?!_|gate-).+\.(md|props\.ts)$/.test(path);

if (/\.(ts|tsx|js|mjs|json|css|md|ya?ml|html)$/.test(path))
  run('pnpm', ['exec', 'prettier', '--write', path]);

if (isCode) {
  const lint = run('pnpm', ['exec', 'eslint', '--max-warnings=0', path]);
  if (!lint.ok) problems.push(`ESLint (${path}):\n${tail(lint.output)}`);
  const tsc = run('pnpm', ['exec', 'tsc', '--noEmit']);
  if (!tsc.ok) problems.push(`TypeScript:\n${tail(tsc.output)}`);
}

if (isSchemaSource) {
  // Schema or catalog changed: regenerate JSON Schema and re-validate every spec.
  run('pnpm', ['run', '--silent', 'spec:schema']);
  const v = run('pnpm', ['run', '--silent', 'spec:validate']);
  if (!v.ok) problems.push(`Spec validation after schema change:\n${tail(v.output)}`);
} else if (isSpec) {
  const v = run('pnpm', ['run', '--silent', 'spec:validate', path]);
  if (!v.ok) problems.push(`Spec validation:\n${tail(v.output)}`);
  if (process.env.FACTORY_TELEMETRY) recordValidation(path, file, v);
}

if (/^tokens\//.test(path) || /^scripts\/tokens\//.test(path)) {
  // Token source or token tooling changed: validate and regenerate src/theme/generated.
  const b = run('pnpm', ['run', '--silent', 'tokens:build']);
  if (!b.ok) problems.push(`Token build:\n${tail(b.output)}`);
  else {
    // DESIGN.md's front matter is generated from the same tokens.
    const d = run('pnpm', ['run', '--silent', 'design:build']);
    if (!d.ok) problems.push(`DESIGN.md build:\n${tail(d.output)}`);
  }
}

if (path === 'DESIGN.md') {
  const l = run('pnpm', ['run', '--silent', 'design:lint']);
  if (!l.ok) problems.push(`DESIGN.md lint:\n${tail(l.output)}`);
  const c = run('pnpm', ['run', '--silent', 'design:check']);
  if (!c.ok) problems.push(`DESIGN.md check:\n${tail(c.output)}`);
}

if (isLld) {
  const lld = run('pnpm', ['run', '--silent', 'lld:check']);
  if (!lld.ok) problems.push(`LLD check (${path}):\n${tail(lld.output)}`);
}

if (problems.length)
  block(
    `Checks failed after editing ${path}. Fix these before continuing:\n\n${problems.join('\n\n')}`,
  );

/**
 * Factory runs (docs/factory/phase-4.md §4.2) set FACTORY_TELEMETRY to a JSONL file: one line per
 * spec validation, with each panel's renderer as the file stood, for the per-renderer error rate.
 */
function recordValidation(path, file, v) {
  let panels;
  try {
    const doc = parseYaml(readFileSync(file, 'utf8'));
    panels = Object.fromEntries(
      Object.entries(doc?.panels ?? {}).map(([id, p]) => [id, String(p?.renderer ?? 'unknown')]),
    );
  } catch {
    // Unparseable YAML: the event still records the failure, with no panels.
  }
  const errors = v.ok
    ? []
    : v.output
        .split('\n')
        .filter((l) => /^ {4}\S/.test(l))
        .map((l) => l.trim());
  // spec:validate stops at schema errors before compiling panels (scripts/lib/specs.ts).
  const complete = !v.output.includes('compile checks did not run');
  const event = { ts: new Date().toISOString(), file: path, ok: v.ok, complete, panels, errors };
  try {
    appendFileSync(process.env.FACTORY_TELEMETRY, JSON.stringify(event) + '\n');
  } catch {
    // Telemetry never blocks an edit.
  }
}
