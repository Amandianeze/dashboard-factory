# 07 Factory, harness and CI

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

## Grade the dashboard against the brief

The review found a false pass in the grading functions. A dashboard can render successfully while answering a different question. Resolve this before using the pass rate to revisit ADR-002.

**A spec the brief did not ask for passes.** `checkExpect` (`lib.ts:208-217`) checks only `minPanels` and that each
listed renderer is present. It never compares the spec's datasets with `brief.data`, or its title with
`brief.title`, and it does not check interactions (the `product-mix` brief asks for a brush). Level 4
(`proofs/07_harness/grading.mts`, calling the real `loadBrief`, `checkSpecFile` and `checkExpect`). For the
`market-session` brief I used a copy of `revenue-overview` with a new id and unrelated title:

```
A brief data: [ 'sp500_intraday.json', 'sp500_session.json' ] | spec data: [ 'sales_daily.json' ] | spec title: Totally different dashboard
A checkSpecFile errors: [] | checkExpect: []
```

**A run can finish without its report.** "run finished" (`run-brief.ts:180-184`) does not require the structured
`RunReport`. A transcript with no `structured_output` still passes (`grading.out` C: `report: undefined |
reportError: no structured output | run finished check: true`). This is minor, but `--json-schema` is described as
the run's "structured end".

The test called the real grading functions with controlled inputs. No full factory run was performed. All three challenge reviewers agreed that the grading gap matters.

### Recommended checks

- Require the dashboard title and dataset references requested in the brief. Keep renderer selection independent of those checks.
- Grade approved dashboard output against a clean copy of the project. Report out-of-scope changes separately.
- Define what qualifies as a complete run. Validate the result once and use the same record for reporting and draft selection.
- Test both a valid result and a dashboard with the correct panel count but unrelated data.

## Align local checks with CI

The review found gaps in coverage for design rules and some root configuration changes. Document which changes trigger local verification and test the checks against representative edits. Keep CI as the final check.

### Build the registry before the catalog

`.claude/agents/chart-builder.md:25-27` says to run `npm run catalog:build && npm run registry:build` after adding a
D3 chart. `catalog:build` checks coverage first: a beta or stable item missing from `registry/registry.json` makes it
exit 1 before it writes anything (`scripts/catalog/build.ts:331-335`, `coverageErrors` at `:206-222`). With `&&`,
`registry:build` never runs, and `registry:build` builds from the LLDs (`loadItems`), not from `catalog.json`. The
working order is `registry:build`, then `catalog:build`. Level 3 (walked; not run, because both commands write
generated files). The agent will burn turns on this in exactly the factory runs that add a D3 component.

### Limit snapshot updates to the intended dashboard

`.claude/commands/new-dashboard.md:16` and `add-panel.md:14` run `npm run test:e2e -- --update-snapshots` across all
specs. This conflicts with CLAUDE.md's "update baselines only for intended changes". It also leaves the verifier's
step 4 ("decide whether the change looks intended") nothing to check.

On a machine outside the container that renders slightly differently, it overwrites other dashboards' committed
Linux baselines. This machine is one: the baseline e2e run shows 3 mismatches in revenue-overview, sp500-today and
foundations. In a factory run those rewritten baselines would land in `changes.patch` too. Level 3 (from
`baseline/README.md`). CI catches it, since its pixel comparison is exact. Remedy: `-g "<id> "` on the update, as
`run-brief.ts:195-204` already does.

### Coordinate the spec author and chart builder

`spec-author.md` step 5 tells the agent to leave validation failing when a D3 component is missing ("Validation will
fail until then; say so"). The SubagentStop hook (`settings.json` matcher `spec-author|chart-builder`) then runs the
full `verify`, including `test:stories` in a browser, and blocks the agent once before letting it go. The cost is a
wasted verify (minutes) and a turn in every run that needs chart-builder. Level 3.

## Make grading testable

`scripts/factory/lib.ts` (523 lines) is well organised: clear section banners, pure helpers, and 21 unit tests that
pass (`npx vitest run tests/unit/factory.test.ts`). Its size alone is not a problem. The problem is where the
verdict lives:

- **The verdict is untestable top-level script.** The checks, their order, the `--update-snapshots` render and the
  `passed` formula are top-level script in `run-brief.ts:167-250`, with no function boundary, so the grading gaps have no test that could catch them.
- **run.json is written and read with no shared type.** `run-brief.ts:252-269` writes an untyped literal.
  `report.ts:46` and the `draft-pr` jq read it back through a hand-maintained `RunFile` interface
  (`lib.ts:340-348`) via `as RunFile`. `readEvents` likewise casts hook output (`lib.ts:242`).
- **The header is wrong.** `lib.ts:3` calls the module "pure functions; the CLIs do the I/O", yet `checkBrief`,
  `listBriefFiles`, `loadBrief` and `findRunFiles` touch the filesystem.

Move the pass criteria into a function with explicit inputs. Use one schema to write and read the result. Cover missing and older result formats in the tests.

## Checked and cleared

- **Wilson interval** (`lib.ts:357-364`) is correct. It matches the published values for 5/10, 0/10, 10/10, 8/10
  and 81/263 to 4 decimals, and the phase-4 doc's "70% of 20 reads 48–85%" (computed: 0.481–0.855).
- **Empty panel lists cannot reach grading.** The schema requires at least one layout row and one cell
  (`grading.out` B). All three committed briefs set `expect.minPanels: 4` and `renderers`.
- **The Playwright `-g` filters** are anchored; ids are `[a-z0-9_-]`, so no regex injection; a no-match makes
  Playwright exit non-zero.
- **No dangling references.** `refs-check.mjs` scanned all 24 project agent, command, skill and factory docs: every
  `npm run <x>` exists in package.json, every named skill and subagent exists, and every repo path resolves (the hits
  it printed are bare file names like `flintSpec.ts` that exist under `src/`).
- **Fixtures and the contrast matrix are fresh today.** Regenerating both in the clone (`data:fixtures`,
  `tokens:validate` without `--quiet`) left `git status` clean. `npm run data:profile` passes.
- **`snapshotTree`** (`run-brief.ts:109-120`) never touches the user's index; patch capture is sound.
- **No unused dependencies:** every dependency is imported or is a required peer or type package (grep census).

## Verification coverage

- **Not run by anything:** `data:profile`, fixture freshness (no `--check`), `contrast-matrix.md` freshness (`--quiet`
  neither writes nor compares) and `format:check`. That last one fails today on 36 files: four source files
  (`eslint.config.js`, `scripts/catalog/build.ts`, `src/components/ui/tooltip.tsx`, `src/data/chartData.ts`), plus
  the vendored skills and Power BI fixtures, which `.prettierignore` does not exclude.

The reviewed CI workflow runs `verify` and `test:e2e` on each PR. The Pages workflow also builds Storybook and the distributable registry after merge. The factory workflow runs on manual dispatch.

## Limits

The review covered grading, build order and local checks at the reviewed revision. The public report omits sensitive operational details.
