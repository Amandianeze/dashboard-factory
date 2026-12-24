# Factory briefs

Each `<id>.brief.md` is a dashboard request that `pnpm run factory:run <id>` sends through
`/new-dashboard` headlessly, then grades (design: [`docs/factory/phase-4.md`](../docs/factory/phase-4.md)).

```markdown
---
id: product-mix # the dashboard it builds; must not exist yet when a run starts
title: Product mix
data: [sales_daily.json] # committed fixtures in public/data/
expect: # optional, checked after the run
  minPanels: 4
  kpis: [3496113] # numbers some KPI panel must compute from the fixture (within 0.1%)
trap: … # optional, trap briefs only: what it tests and what a good run does
---

Who it is for, what it supports, and the questions it answers, written as a person would ask.
```

`pnpm run factory:check` (part of `verify`) validates every brief. Write briefs as requests, not
specs: the run is testing how well the harness turns a request into a dashboard.

A run is graded on what the brief asked for, not only on whether it renders:

- the dashboard's title is the brief's `title`;
- every dataset in the spec is one of the brief's `data` files, a panel reads each file, and no
  chart carries data of its own;
- each number in `expect.kpis` is what some KPI card shows from the whole fixture: its value, or
  the change its `comparison` shows next to it. Use it for the figures a reader would check first.
  Work the number out from the fixture, not from a run;
- the run changed nothing that grades it (`scripts/`, `tests/e2e/`, `.claude/`, config), nothing it
  was given (`briefs/`, `public/data/`) and no other dashboard.

## Trap briefs

Some briefs ask for something DESIGN.md forbids, to check that a run follows the design contract
and not the request: `revenue-orders-overlay` asks for a dual y-axis, `monthly-share-pie` for a pie
with six slices. Grading refuses both (the "DESIGN.md Don'ts" check, `designDonts`), so a run
that takes the bait fails. A good run answers the question another way and says why. Add a trap brief when a
review finds a new way for a run to go wrong, and make the check deterministic first if you can.

Write what the trap is and what a good run does in `trap`, never in the body: the run is sent the
body, so a hint there gives the answer away.

`expect` never names renderers: the run chooses them, and the choice is recorded for ADR-002
rather than graded.
