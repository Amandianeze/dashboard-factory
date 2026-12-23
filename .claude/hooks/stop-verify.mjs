// Stop / SubagentStop: Claude cannot call a task done while the fast verification suite fails.
// (Browser render + screenshot tests are slower; the verifier agent and /verify run those.)
import { block, readInput, run, tail } from './lib.mjs';

const input = await readInput();
// Already continuing because of this hook: don't loop forever. Claude will still see failures
// from post-edit checks, and /verify reports them explicitly.
if (input.stop_hook_active) process.exit(0);

// Read-only subagents cannot fix failures; let them report findings without running verify twice.
const READ_ONLY_AGENTS = new Set(['verifier', 'design-reviewer']);
const agentName = input.agent_type ?? input.agent_name;
if (agentName && READ_ONLY_AGENTS.has(agentName)) process.exit(0);

// Skip when nothing verifiable changed (pure conversation turns).
const status = run('git', [
  'status',
  '--porcelain',
  '--',
  'src',
  'dashboards',
  'scripts',
  'tests',
  'public',
  'tokens',
  'docs/lld',
  'DESIGN.md',
  'package.json',
  'briefs',
  'evals',
  'eslint.config.js',
]);
if (status.ok && status.output === '') process.exit(0);

const verify = run('pnpm', ['run', '--silent', 'verify']);
if (!verify.ok)
  block(
    `\`pnpm run verify\` is failing, so the task is not done yet. Fix the cause (do not weaken tests or the schema to make it pass):\n\n${tail(verify.output, 60)}`,
  );
