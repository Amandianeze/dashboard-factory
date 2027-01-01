/** Factory runs as Langfuse scores (docs/factory/eval.md, "Langfuse"). */
import { describe, expect, it } from 'vitest';
import { experimentName, scoresFor } from '../../scripts/factory/langfuse';
import type { RunFile } from '../../scripts/factory/lib';

const run: RunFile = {
  runId: 'a-1',
  brief: 'a',
  passed: false,
  checks: [
    { name: 'npm run verify', ok: true },
    { name: 'every panel renders', ok: false },
  ],
  result: { numTurns: 7, costUsd: 0.9 },
  validation: {
    panels: [
      { panel: 'x', renderer: 'kpi', firstPass: true, finalValid: true, errors: [] },
      { panel: 'y', renderer: 'kpi', firstPass: false, finalValid: true, errors: [] },
    ],
  },
  model: 'claude-opus-5-5',
  gitSha: 'c1a0a67ffff',
};
const values = (...args: Parameters<typeof scoresFor>) =>
  Object.fromEntries(scoresFor(...args).map((s) => [s.name, s.value]));

describe('factory runs in Langfuse', () => {
  it('scores the verdict, each check, cost, turns and first-pass rate', () => {
    expect(values(run)).toEqual({
      passed: 0,
      'check: pnpm run verify': 1,
      'check: every panel renders': 0,
      cost_usd: 0.9,
      turns: 7,
      first_pass_panel_rate: 0.5,
    });
  });

  it('adds the rubric only when the spec could be graded', () => {
    expect(values(run, [])).toMatchObject({ rubric_pass: 1, rubric_blockers: 0 });
    expect(values(run, 'does not parse')).not.toHaveProperty('rubric_pass');
  });

  it('puts runs of one commit and model in one experiment', () => {
    expect(experimentName(run)).toBe('c1a0a67 claude-opus-5-5');
    expect(experimentName({ ...run, gitDirty: true })).toBe('c1a0a67-dirty claude-opus-5-5');
  });
});
