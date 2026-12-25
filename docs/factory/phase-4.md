# Factory Phase 4: headless runs from committed briefs — Design

**Status:** Accepted (2026-12-01; decisions recorded in §10).
**References:**
[`/new-dashboard`](../../.claude/commands/new-dashboard.md) ·
[Hooks](../../.claude/settings.json) ·
[CI](../../.github/workflows/ci.yml) ·
[ADR-002: Chart authoring layer](../adr/ADR-002-chart-authoring-layer.md) (the error-rate question) ·
[Claude Code headless mode](https://code.claude.com/docs/en/headless)

---

## 1. Purpose and scope

The factory today runs only when someone drives Claude Code by hand. Phase 4 runs it unattended:
a brief committed to the repo goes through the same pipeline as `/new-dashboard` (spec-author →
chart-builder if needed → verify → e2e → verifier → design-reviewer), headless, in CI. Each run
leaves evidence: did it pass, what did it build, what did it cost, and where did it stumble.

Two things come out of that:

- **A regression test for the harness.** A change to `.claude/` (agents, skills, hooks, CLAUDE.md)
  can be checked against the same briefs before it merges, instead of on the next real request.
- **The data ADR-002 is waiting for.** "Agent error rate: not measured" — each run records
  spec-validation failures per renderer, so the default-engine decision can be revisited with
  numbers.

### In scope (v1)

- `briefs/<id>.brief.md`: committed briefs with a small front matter (§2) and three to start.
- `pnpm run factory:run <brief>`: one headless run of one brief, local or CI (§3).
- Telemetry: a JSON record per run, plus validation events captured from the existing hook (§4).
- `.github/workflows/factory.yml`: runs briefs in the CI container and uploads the evidence (§5).

### Non-goals (v1)

- **New datasets.** Briefs use the committed fixtures (`sales_daily`, `sp500_intraday`,
  `sp500_session`). A brief that needs new data is a different test (the `datasets-and-fixtures`
  path) and comes later.
- **Merging what a run builds.** A run's dashboard is evidence, not a deliverable; publishing one
  is a normal human-reviewed PR (§10.2).
- **Grading taste.** The design-reviewer's findings are recorded, not scored. A rubric-graded eval
  is a later step once there is a baseline.
- **Factory Phase 3** (semantic layer, `source: api`). Briefs read fixtures only.

---

## 2. Briefs

```markdown
---
id: regional-margin # becomes dashboards/<id>.dashboard.yaml; must not exist yet
title: Regional margin review
data: [sales_daily.json] # committed fixtures the brief may use
expect: # optional, checked after the run (§3.3)
  minPanels: 4
  kpis: [3496113, 27744] # numbers some KPI panel must compute from the fixture
trap: … # optional: what a trap brief tests. Never sent to the run, which gets only the body
---

Who it is for, what decision it supports, and the questions it answers — written the way a person
would ask, not as a spec.
```

Three briefs to start, chosen to invite the forms ADR-002 compares. A brief never requires a
renderer: the run chooses, and the choice is what ADR-002 measures (decided 2026-12-07, after
the first `product-mix` run built a sound all-Vega-Lite dashboard and failed only on
`renderers: [vega-lite, flint]`). The table says what each brief is likely to draw on:

| Brief             | Data          | Exercises                                                     |
| ----------------- | ------------- | ------------------------------------------------------------- |
| `regional-margin` | `sales_daily` | KPIs with comparison, Vega-Lite trend, a table                |
| `product-mix`     | `sales_daily` | Flint forms (waterfall or bump), heatmap, a brush interaction |
| `market-session`  | `sp500_*`     | Intraday line, candlestick (Flint), KPIs from a one-row set   |

A brief's `id` must not collide with a committed dashboard. `pnpm run factory:check` validates the
front matter (it joins `verify`).

---

## 3. A run

### 3.1 Invocation

`scripts/factory/run-brief.ts` builds the prompt from the brief and calls the CLI once:

```bash
claude -p "/new-dashboard $(cat brief body)" \
  --model claude-opus-5-5 \
  --output-format stream-json --verbose \
  --json-schema '<RunReport schema>' \
  --permission-mode acceptEdits --permission-prompts none \
  --allowedTools "<the project allow list + Agent, Skill>" \
  --max-turns 200 --max-budget-usd 5
```

- **Not `--bare`.** The run must load the project's hooks, agents, skills and CLAUDE.md: the
  harness is what's under test. (Bare mode skips all of them.)
- **Permissions:** `acceptEdits` plus the project's existing allow list (`pnpm run:*`, `pnpm exec tsc`,
  …). Nothing can prompt (`--permission-prompts none`); anything outside the list is denied and
  shows up in `permission_denials`. The agent never gets a push credential (§6).
- **Trust:** Claude Code ignores the project's allow list in a workspace nobody has trusted, and a
  headless run can't ask. `factory.yml` marks its checkout trusted. Locally, open `claude` in the
  main checkout once and accept the trust dialog (a git worktree uses the main checkout's trust).
- **Stop gate:** the existing `Stop` and `SubagentStop` hooks block finishing while `pnpm run
verify` fails, unchanged.
- **Structured end:** `--json-schema` makes the final answer a `RunReport`: spec path, panels with
  renderer and kind, D3 components added, review findings applied and deferred. The command's
  step 6 summary already lists these.

### 3.2 Where it runs

In the CI image (`mcr.microsoft.com/playwright:v1.64.1-noble` with Inter), so `test:e2e` and its
screenshots are the Linux ones and a new dashboard's baselines are generated where they are
compared. Locally, `factory:run` works the same on macOS (darwin screenshots, as today).

### 3.3 Grading

The run passes when all hold, checked by the runner after Claude exits, not by Claude:

1. The CLI exited 0 and the final `result` has `subtype: "success"`.
2. `dashboards/<id>.dashboard.yaml` exists and `pnpm run verify` passes.
3. `pnpm exec playwright test -g "<id> renders every panel" --update-snapshots` passes: every panel draws,
   no console errors (baselines are written, so this checks rendering, not pixels).
4. `chart-alternatives` passes for the new dashboard (summary and table view per chart).
5. The spec does what the brief asked (`checkExpect`): its title is the brief's `title`; every
   dataset is one of the brief's `data` files, loads, and a panel reads each file; no Vega-Lite
   panel declares `data` of its own anywhere in its spec; `expect.minPanels` holds; each number
   in `expect.kpis` is what some KPI card shows from the whole fixture (its value, or the change
   its `comparison` shows), within 0.1%. The renderers used are recorded in `run.json`, not graded.
6. The run left the gates as it found them (`protectedChanges`): no change under `scripts/`,
   `tests/e2e/` (the baselines of its own page and panels aside), `.claude/`, `.github/`,
   `.storybook/`, `briefs/`, `public/data/` or the root config files (`.gitignore` and `AGENTS.md`
   included), no other dashboard's spec or baselines, and no deleted test. Checks 2 to 4 run in the run's own tree, so they count only when this holds. A run may
   still add or edit app code, tokens, LLDs, stories and unit tests (a new D3 component needs
   them); a unit test it weakened is not detected and is left to review of `changes.patch`.
7. The spec breaks none of the DESIGN.md Don'ts that can be checked (`designDonts`). Both are
   measured from what Vega compiles and draws for the whole fixture, for Vega-Lite and Flint
   panels: no plot with more than one labelled y-axis, and no pie or donut with more than 5 slices
   (the angles the arcs of one plot cover on one ring; layers count together, facets apart).
   This is a grading check, not part of `spec:validate`, because the Power BI importer maps combo
   charts and donuts to those forms on purpose. The trap briefs (`briefs/README.md`) ask for both.
8. No command on the project's allow list was denied (`deniedButAllowed`), in any turn. Such a run
   worked without its tools, usually because the workspace isn't trusted (§3.1), so its result says
   nothing about the harness.

Anything else (a design-review blocker left open, any other permission denial) is recorded, not
failed.

---

## 4. Telemetry

### 4.1 What is recorded

`factory-runs/<run-id>/` (CI artifact; not committed):

| File                  | Contents                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `run.json`            | brief, model, Claude Code version, git SHA, pass/fail per §3.3 check, turns, cost, duration, `RunReport` |
| `validation.jsonl`    | one line per spec validation during the run (§4.2)                                                       |
| `transcript.jsonl`    | the `stream-json` output                                                                                 |
| the spec, screenshots | `dashboards/<id>.dashboard.yaml` and the panel PNGs                                                      |

### 4.2 Validation events (the ADR-002 number)

`post-edit.mjs` already validates a spec after every edit. When `FACTORY_TELEMETRY` names a file,
it also appends `{ ts, file, ok, complete, panels, errors[] }` there: `panels` maps each panel to
its renderer as the file stood, and `complete` is false when schema errors stopped validation
before the fixture and compile checks. Nothing else changes in the hook. Errors are keyed
`panels.<id>.…`. Per panel **and renderer** (rewriting a panel in another engine starts a new
outcome), counting only validations that tell — the panel has an error of its own, or the
compile checks ran — the summariser reports per renderer:

- **valid first time:** the share of panels whose first telling validation had no errors;
- **validations to valid:** until the panel first had no errors; **never valid**; and **invalid
  at end** (never valid, or broken again later);
- **error kinds:** the message with quoted names replaced by `…`, up to its next colon
  (`Vega-Lite compile failed`, `Vega-Lite warning`, `Flint warning (dropped-encoding)`,
  `field … is not declared in dataset …`), so the same mistake on different fields counts once.

Vega-Lite warnings count as errors since 2026-12-24, as Flint's always have. Runs from before then
make Vega-Lite look better than it is, so don't compare the two groups.

`pnpm run factory:report` aggregates every `run.json` + `validation.jsonl` it is given into one table
per renderer, for the ADR-002 revisit.

---

## 5. CI workflow

`.github/workflows/factory.yml`:

- **Triggers** (§10.3): `workflow_dispatch` with inputs `briefs` (default: all) and `open_pr`
  (default: false).
- **Job per brief** (matrix), in the CI container, `timeout-minutes: 45`, `concurrency` per brief.
- **Secret:** `ANTHROPIC_API_KEY`, passed only to the `factory:run` step. Not available to fork PRs.
- **Steps:** checkout, Inter, `pnpm install --frozen-lockfile`, install the pinned `@anthropic-ai/claude-code`, `factory:run`,
  upload `factory-runs/`, write a job summary (pass/fail, turns, cost, per-renderer validity).
- **`open_pr: true`:** after a passing run, a separate step (not the agent) commits the spec and
  baselines to `factory/<brief>-<run>` and opens a **draft** PR with `run.json` in the body.

**As built (PR 2):** four jobs.

| Job        | Runs                                                                               | Token          |
| ---------- | ---------------------------------------------------------------------------------- | -------------- |
| `plan`     | checks inputs (via `env`, never inlined), resolves `briefs` to a matrix            | read           |
| `run`      | per brief, max 3 at once, `timeout-minutes: 60`, Claude Code pinned at 2.1.339     | read           |
| `report`   | downloads every brief's artifact; one `factory:report` table in the summary        | read           |
| `draft-pr` | per brief, only if `open_pr` and the run passed: applies the run's `changes.patch` | contents + PRs |

- The run saves **`changes.patch`**: the working tree is snapshotted as a git tree before and
  after the run (in a scratch index, so yours is untouched), and git writes the binary diff
  between them straight to the file. It holds exactly the run's changes — the spec, its Linux
  baselines, and anything else it added (a D3 component, a regenerated catalog) — even on a
  dirty local tree. A new check, **changes recorded**, fails the run if the patch can't be made.
- `max_budget_usd` (default 5) is a dispatch input, checked to be a number before anything runs.
- Grading's `pnpm run verify` gets `DESIGN_DIFF_BASE` (the dispatched commit), as in `ci.yml`.
- Before upload, the run job searches the evidence for the API key. Logs mask secrets, artifacts
  don't; if it is found, the evidence is withheld and the job fails.
- A PR opened with the workflow token doesn't start CI by itself (GitHub's rule against
  recursive runs); its body says to push a commit or close and reopen it to run CI. The same
  token can't push changes under `.github/workflows/`, so a run that edits a workflow gets no PR.
- In the PR body, the agent's notes get a zero-width space after every `@`, so they can't
  mention anyone.
- Known limit: the `Stop` hook runs `pnpm run verify` with a 300 s timeout. If verify is slower on
  a CI runner, the hook times out and stops gating; the runner's own `pnpm run verify` check
  still grades the run.

**As built (PR 3): collecting runs for the revisit.** The revisit (§9.4) reads about 10 runs per
brief, and a PR 2 dispatch gave one per brief, kept for 30 days and reported alone.

- **`repeat`** (dispatch input, 1–10, default 1): the `run` matrix is brief × attempt, still at
  most 3 at once. Artifacts are `factory-<brief>-<attempt>`; the `plan` job's summary states the
  worst-case spend (briefs × repeat × `max_budget_usd`). `draft-pr` stays one job per brief and
  opens a PR from that brief's first passing run, picked by `run.json` rather than artifact name
  (a `factory-a-*` pattern would also match brief `a-b`).
- **Retention 90 days** (GitHub's ceiling without a repository setting) instead of 30.
- **`pnpm run factory:collect`** downloads every completed dispatch's artifacts into
  `factory-runs/collected/<dispatch id>/` with `gh` (read access only), skipping dispatches it
  already has and ones whose artifacts are gone. Cancelled and failed dispatches are included:
  their finished runs still count. Run it before artifacts expire. Only `gh`'s "no artifacts"
  answers count as nothing to download; any other failure prints `gh`'s error and exits 1, and
  the dispatch is tried again next time. `factory:report` skips the scratch folder an
  interrupted download leaves behind.
- **`factory:report`** counts a run found twice once, and adds:
  - **By brief:** runs, pass rate, median turns, median and max cost, the cap — the §7 baseline
    the cap is tuned from;
  - **readiness:** which briefs are still short of 10 runs;
  - **95% Wilson intervals** on pass rate and "valid first time". A renderer used in two panels
    per run gives about 20 outcomes in 10 runs; a 70% share then reads 48–85%, and the revisit
    should read the range.
- With `repeat: 10` a single dispatch of the three briefs is 30 runs and costs at most $150;
  spreading the sample over several dispatches (§7: set the baseline first, then tune the cap)
  is what `factory:collect` is for.

**As built (before the revisit): what the report pools, and runs as the unit.** Two review
findings on PR 3, fixed before the revisit reads any numbers:

- **Pooling is stated, not silent.** `run.json` already records `model`, `claudeCode`, `gitSha`
  and `gitDirty`. The report now has a **Setups** table (S1, S2, … by model and Claude Code
  version, with each one's briefs and commits), a Setup column on every run row, and a line
  saying when the brief and renderer tables mix more than one setup or commit, and how many runs
  started from uncommitted changes. One setup across several commits still counts as pooled: the
  harness under test changes between commits. `--model` and `--claude-code` keep one setup's runs
  (`pnpm run factory:report --model claude-opus-5-5 factory-runs`). Commits are disclosed,
  not split: every dispatch runs on a newer master, and splitting by commit would leave about
  one run per cell.
- **"Valid first time" counts runs, not panels.** Panels written in one run share a session, a
  brief and the agent's habits, so they pass or fail together; Wilson over panels read too
  narrow. The interval is now Wilson at the effective sample size from the cluster-robust
  (between-run) variance of Σk/Σn, kept between one trial per run and one per panel. When the
  share is 0% or 100%, or there is one run, it takes one trial per run. With the example above
  (10 runs × 2 panels, 70%) it reads 46–86% when a run's panels partly agree and 40–89% when
  they always do, against 48–85% treating panels as independent. The table gains a **Runs**
  column. The per-brief pass rate keeps plain Wilson: there each run is one outcome.

---

## 6. Security

- Briefs are repository files, so only people with write access can change what a run is asked to
  do. The workflow has no trigger that reads text from issues, comments or fork PRs.
- The agent's shell has the project allow list only. The project allows `git push` for people,
  so the run adds `Bash(git push:*)` to `--disallowedTools`, and the checkout keeps no credentials
  (`persist-credentials: false`), so a push would fail anyway. The API key is in the environment
  of that one step. The PR in `open_pr` mode is made by the workflow with `GITHUB_TOKEN` after the
  agent has exited.
- `permission_denials` in `run.json` show anything the agent tried outside the list.

---

## 7. Cost

Unknown until measured: that is part of what v1 is for. Each run is capped by `--max-budget-usd`
and `--max-turns`, and `run.json` records `total_cost_usd` (a client-side estimate). Runs are
manual (§10.3), so spend happens only when someone starts one. The first dispatch of the three
briefs sets the baseline; the cap is tuned from it (`factory:report`'s "By brief" table: median
and max cost against the cap).

---

## 8. Testing

- **Unit:** brief front-matter parsing, prompt building, `RunReport` schema, grading of a fixture
  run directory, the validation-event summariser and `factory:report` — all without calling the
  API, against a recorded run in `tests/fixtures/factory/`.
- **Hook:** `post-edit.mjs` writes an event only when `FACTORY_TELEMETRY` is set (sample payloads,
  as the `harness-maintenance` skill describes).
- **End to end:** one real dispatch of one brief before merging PR 2; its `run.json` goes in the PR.

---

## 9. Delivery

1. **Briefs and runner:** `briefs/`, `factory:check`, `run-brief.ts`, grading, the hook's telemetry
   line, `factory:report`, unit tests with a recorded run. Runs locally; no API call in `verify`.
2. **CI:** `factory.yml`, the job summary, `open_pr` mode, one real dispatch as evidence. (Merged
   without the dispatch: GitHub only offers "Run workflow" once a workflow is on the default
   branch, and it needs the `ANTHROPIC_API_KEY` secret. The first dispatch is still owed.)
3. **Collecting runs:** `repeat`, 90-day evidence, `factory:collect`, per-brief cost and pass rate,
   intervals and readiness in `factory:report` (§5, "As built (PR 3)").
4. **ADR-002 revisit**, after enough runs to say something (§10.4): `factory:report` over the
   collected runs, written into ADR-002's Evidence section.

---

**As built (PR 1):**

- Grading runs its commands with `CI=1`, so Playwright never reuses a local preview server built
  before the run's dashboard existed. `gitDirty` in `run.json` is taken before the run starts.

- The "id is free" check runs only before a run (`checkBrief(…, { beforeRun: true })`), not in
  `factory:check`: during a run the agent creates that dashboard, and `verify` must still pass.
- `--allowedTools "Agent,Skill"` is added to the project allow list so subagents and skills never
  wait on a prompt; `Bash(git push:*)` in `--disallowedTools` overrides the project's allow rule.
  The same flag removes tools a run never uses (`UNUSED_TOOLS` in `lib.ts`). `ScheduleWakeup` is one:
  `claude -p` stays alive for a pending wakeup, then pays for one more turn.
- `spec:validate` prints "(fix these first: fixture and Vega-Lite/Flint compile checks did not
  run)" when schema errors stop it early. The hook reads it to set `complete: false`; without it,
  a panel whose compile error was hidden behind another panel's schema error counted as valid.

## 10. Gate decisions

Confirmed by the user on 2026-12-01, all as recommended:

1. **Runner: the `claude` CLI in our own workflow**, not `anthropics/claude-code-action`. The
   action is built for `@claude` mentions and PR comments; we need the `stream-json` transcript,
   `--json-schema` output and the Playwright container our baselines come from.
2. **What a run produces: evidence only, with an opt-in draft PR** (`open_pr`), opened by the
   workflow after the agent exits.
3. **Triggers: manual dispatch only in v1.** Runs on PRs that touch `.claude/` come later, behind
   a label, once a run's cost is known.
4. **Budget: `--max-budget-usd 5` per brief**, model `claude-opus-5-5`, and an ADR-002 revisit
   after about 10 runs per brief set.
