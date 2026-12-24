/**
 * Run every check that makes a task "done". Usage: pnpm run verify
 *
 * The checks only read the repository, so they run side by side. The story tests run after them, on
 * their own: they drive a real browser, and time out when the machine is short of CPU.
 * Every check runs even when one fails, and the output of failed checks comes last.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { ROOT } from './lib/root';

// Longest first, so a long check doesn't start last and run alone.
const CHECKS = [
  'test',
  'lint',
  'typecheck',
  'spec:validate',
  'eval',
  'design:lint',
  'design:diff',
  'design:check',
  'lint:no-raw-values',
  'tokens:validate --quiet',
  'tokens:build --check',
  'lld:check',
  'catalog:build --check',
  'spec:schema --check',
  'factory:check',
];
const ALONE = ['test:stories'];

const failures: string[] = [];

function runCheck(check: string): Promise<void> {
  const started = performance.now();
  return new Promise((done) => {
    const child = spawn('pnpm', ['run', '--silent', ...check.split(' ')], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk));
    child.on('error', (error) => (output += error.message));
    child.on('close', (code) => {
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const report = `${code === 0 ? '✓' : '✗'} ${check} (${seconds} s)\n${output.trimEnd()}\n`;
      if (code === 0) console.log(report);
      else failures.push(report);
      done();
    });
  });
}

const queue = [...CHECKS];
await Promise.all(
  Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (let check = queue.shift(); check; check = queue.shift()) await runCheck(check);
  }),
);
for (const check of ALONE) await runCheck(check);

for (const report of failures) console.error(report);
console.log(
  failures.length
    ? `✗ ${failures.length} of ${CHECKS.length + ALONE.length} checks failed`
    : `✓ all ${CHECKS.length + ALONE.length} checks passed`,
);
process.exit(failures.length ? 1 : 0);
