# Factory briefs

Each `<id>.brief.md` is a dashboard request that `npm run factory:run -- <id>` sends through
`/new-dashboard` headlessly, then grades (design: [`docs/factory/phase-4.md`](../docs/factory/phase-4.md)).

```markdown
---
id: product-mix # the dashboard it builds; must not exist yet when a run starts
title: Product mix
data: [sales_daily.json] # committed fixtures in public/data/
expect: # optional, checked after the run
  minPanels: 4
---

Who it is for, what it supports, and the questions it answers, written as a person would ask.
```

`npm run factory:check` (part of `verify`) validates every brief. Write briefs as requests, not
specs: the run is testing how well the harness turns a request into a dashboard.

`expect` never names renderers: the run chooses them, and the choice is recorded for ADR-002
rather than graded.
