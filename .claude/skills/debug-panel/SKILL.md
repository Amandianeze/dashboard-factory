---
name: debug-panel
description: Triage for a dashboard panel that renders blank, collapsed, clipped, shows NaN or an error box, or looks wrong. Renders one panel in a real browser and maps the symptom to a cause. Use before editing a spec "to see if it helps".
---

# Debug a panel

Look first, then change one thing. Do not edit the spec at random until validation passes.

## 1. Reproduce one or more panels

```
npm run panel:render -- <dashboard-id> [<panel-id> ... | --all]
  [--filter <filter-id>=<v1,v2>]...
  [--theme light|dark|hc]
  [--viewport <WxH>]
  [--range <[id=]from,to>]
  [--brush [x0,x1]]
```

Boots one Vite server and one Chromium browser for all requested panels (`--all` renders every panel
in spec order), prints the panel/body/svg boxes, any `role="alert"` text and console errors, and
writes to `test-results/render-panel/`:

- `<id>--<panel>.png` for the default viewport/theme (`light`, `1440x1000`), or
  `<id>--<panel>--<theme>-<WxH>.png` when `--theme` or `--viewport` is non-default (Read it to see
  the panel);
- `<id>--<panel>.vega.json` (the compiled Vega spec for Vega-Lite and Flint) and `<id>--<panel>.vl.json`
  (the Vega-Lite spec compiled from Flint).

Exit code 1 when there are alerts, console/page errors, or filter/range/brush/draw failures.
`--filter` is repeatable and supports both multiselect chip buttons and `<select>` controls;
`--range` fills the interval `From`/`To` inputs; `--brush` drags across the source panel's `<svg>`
using normalized fractions `0..1` (default `0.35,0.6`).

Also run `npm run spec:validate -- dashboards/<id>.dashboard.yaml` and `npm run data:profile`.

## 2. Symptom → cause

| Symptom                                       | Likely cause                                                                          | Fix                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Panel box fine, svg height 0 or tiny          | Row `height` too small for title + chart, or `autosize` / `width`/`height` overridden | Raise `layout.rows[].height`; remove `width`/`height`/`autosize` from the panel spec     |
| Alert "Panel failed to render: …"             | Error thrown in the renderer; text is the real message                                | Read the message; for VL, search it in the compiled `.vega.json`                         |
| Alert mentioning a field / `Infinite extent`  | Field not in the data, or all values null/strings                                     | `npm run data:profile`; fix `fields` type or the fixture                                 |
| KPI shows `—`                                 | `aggregate` returned NaN: no rows (filter excludes everything) or non-numeric values  | Check `--filter`; profile the field                                                      |
| Buckets look shifted by a day, odd first/last | Local `timeUnit` on UTC date strings, or partial weeks                                | Use `utc*` units; make fixture cover whole Sunday-start weeks                            |
| Legend/axis title overlaps the plot (Plotly)  | Spec `layout` override replaced themed axes (shallow merge)                           | Override only leaf keys you must; remember `xaxis: {…}` replaces the whole themed object |
| Bars/labels collide (D3 RankedBars)           | Long category names vs fixed `LABEL_W`; negative values                               | Shorten labels or fix the component; add a test for the case                             |
| Chart blank only after a filter change        | Panel got zero rows, or the error boundary kept an old error                          | Reload; if it recovers, the boundary is not resetting (a runtime bug, not a spec bug)    |
| Works in dev, blank in `test:e2e`             | Screenshot taken before draw, or console error                                        | Run `panel:render` (it waits for the drawn element); read the console output             |
| Colors look wrong / default Vega palette      | Inline `scale.range` or `config` override beating the theme                           | Remove the override; colors come from `src/theme/`                                       |

## 3. Close out

- Fix the cause (spec, fixture, or renderer code). Never loosen the schema or a test.
- Re-run `npm run panel:render` and Read the new screenshot; do not assume it is fixed.
- Then `npm run verify`. If a baseline legitimately changes, see the `visual-baselines` skill.
