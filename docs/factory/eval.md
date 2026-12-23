# Eval: rubric grader for dashboard specs — Design

**Status:** Accepted (2026-12-21).
**References:** [`chart-choice` skill](../../.claude/skills/chart-choice/SKILL.md) ·
[`design-reviewer` agent](../../.claude/agents/design-reviewer.md) ·
[Phase 4 §1 non-goals](./phase-4.md) ("a rubric-graded eval is a later step")

---

## 1. Purpose and scope

`pnpm run eval` grades dashboard specs against the chart-choice rubric with deterministic checks.
It costs nothing to run and gives the same result every time. It does not replace the
design-reviewer, which still judges what a rule cannot (purpose, label overlap, clipping).

- `pnpm run eval` checks the grader against the golden cases in `evals/` and fails on any
  mismatch. It is part of `pnpm run verify`.
- `pnpm run eval <spec | run-dir> …` grades specs, including a factory run's
  `factory-runs/<run>/<id>.dashboard.yaml`, and prints the findings. `--json` prints JSON. Grading
  never fails the command; only a spec that does not parse does.

- `pnpm run factory:run` grades the spec a run built and records the result in `run.json`;
  `pnpm run factory:report` shows it (§5).

Out of scope for v1: screenshots, an LLM judge, and rules that `spec:validate`,
`lint:no-raw-values` or the e2e tests already enforce (§3).

## 2. Rules

Each finding names the rule, its severity, the panel (or `dashboard`) and the evidence. A spec
**passes** when it has no blocker. There is no weighted score: counts per severity are reported.

Vega-Lite rules look at every unit view, including views nested in `layer`. Distinct values are
counted in the dataset's fixture rows; a field made by a transform has no count, so count rules
skip it.

| Rule                     | Severity   | Fires when                                                                             | Source (`chart-choice`)               |
| ------------------------ | ---------- | -------------------------------------------------------------------------------------- | ------------------------------------- |
| `choice.pie-slices`      | blocker    | An `arc` mark (or Flint pie/donut) splits a field with more than 3 distinct values     | Never: pie/donut beyond 3 slices      |
| `choice.dual-axis`       | blocker    | A layered view sets `resolve.scale.y: independent`                                     | Never: dual y-axes                    |
| `choice.bar-zero`        | blocker    | A bar's quantitative axis sets `scale.zero: false` or a `scale.domain` that excludes 0 | Bars start at 0                       |
| `choice.sorted-bars`     | should-fix | A bar has a nominal axis with no `sort`                                                | Never: unsorted categorical bars      |
| `encoding.max-series`    | should-fix | A colour (or Plotly `groupBy`) field has more than 8 distinct values                   | ≤ 8 coloured series                   |
| `encoding.utc-time`      | should-fix | A Vega-Lite `timeUnit` (encoding or transform) is not a `utc…` unit                    | Time axes use UTC units               |
| `text.tooltip-format`    | should-fix | A quantitative Vega-Lite tooltip field has no `format`                                 | Tooltips with formatted numbers       |
| `text.title-specific`    | nit        | A panel title uses "chart", "graph", "plot" or "visualization"                         | Titles state what is shown            |
| `layout.kpis-first`      | should-fix | A KPI panel sits in a row below a row with a non-KPI panel                             | KPIs first                            |
| `layout.kpi-row-max`     | should-fix | A row holds more than 3 KPI panels                                                     | At most 3 KPIs per row                |
| `layout.panel-count`     | should-fix | The dashboard has more than 8 panels                                                   | More than ~8 panels means two         |
| `filters.applies-to-all` | should-fix | A filter leaves out a panel that uses its dataset                                      | List every panel a filter affects     |
| `tokens.no-config`       | should-fix | A Vega-Lite spec sets `config` (it overrides the theme's token-derived config)         | DESIGN.md: tokens, not literal values |

## 3. Already enforced elsewhere (not eval rules)

- Row spans total ≤ 12: `LayoutRow` in `src/spec/schema.ts`.
- Referenced fields are declared, and filter targets share the filter's dataset: `crossReferences`
  in `src/spec/schema.ts`.
- UTC units on a brushed axis: interactions in `src/spec/schema.ts`.
- Raw colours in `dashboards/*.dashboard.yaml`: `pnpm run lint:no-raw-values`.
- Every chart has a summary and a table view: `tests/e2e/chart-alternatives.spec.ts`.

## 4. Golden cases (`evals/`)

`evals/cases/<name>.expected.json` lists the exact findings (`rule@panel`) a case must produce:
missing and extra findings both fail. The spec is `evals/cases/<name>.dashboard.yaml`, or the file
named in `"spec"` (the committed dashboards are graded in place, so they cannot drift).

Each rule has a case that fires it and stays clean otherwise. Agents must not edit `evals/` to make
a check pass (`AGENTS.md`, "Stop and ask before"): a golden case changes only when a rule changes.

## 5. In factory runs

`pnpm run factory:run` grades the spec once it exists and validates, and writes the result to
`run.json` as `eval`: `pass`, the `blocker`, `should-fix` and `nit` counts, and the `findings`. When
the spec cannot be graded (a fixture does not load, or the grader throws), `eval` is
`{ "error": … }`, never a clean grade. A run that built no valid spec has no `eval`.

The grade is **recorded, not a check**: it does not change a run's `passed`, so a rule that is
wrong cannot lower the pass rates the ADR-002 revisit reads. Revisit this once each brief has about
10 graded runs.

`pnpm run factory:report` adds an Eval column to the runs table (`pass (0/1/0)` is no blocker, one
should-fix, no nit; `error` is a spec that could not be graded; `–` is a run with no eval record)
and an "Eval findings by rule" table: findings per rule and the number of graded runs that break
it, blockers first.

Two eval blockers overlap a check that does fail a run, the DESIGN.md Don'ts
([phase-4.md §3.3](./phase-4.md), check 7): dual y-axes, and a pie or donut with more than 5
slices. `choice.pie-slices` is stricter (more than 3, from the `chart-choice` skill), so a pie with
4 or 5 slices is an eval blocker on a run that passes.
