# 03 Data: detail report

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

Slice: `src/data/` (`transforms.ts`, `useDatasets.ts`, `chartData.ts`), `scripts/generate-fixtures.ts` (`data:fixtures`), `scripts/profile-fixture.ts` (`data:profile`), the fixture part of `scripts/lib/specs.ts` (`spec:validate`), the dataset blocks of `dashboards/*.dashboard.yaml`, and `tests/unit/transforms.test.ts`. Repo at master 8806742. Proofs: `proofs/03_data/`.

## Verdict

The data layer is small, readable and mostly sound. The transforms never mutate their inputs, keep no hidden state, and never read the clock. The fixtures are seeded, do not depend on the time zone, and the committed copies are byte-identical to a fresh run. The real defect is in how values are coerced to numbers. `Number(null) === 0`, so every KPI and RankedBars aggregate counts a blank cell as zero. The KPI's mean and min then disagree with Vega-Lite's answer for the same rows, and the code breaks its own documented "gap, not 0" rule. A second defect is the sparkline's "partial period" check, which drops complete edge periods: a 30-day month next to 31-day months, or a February. Neither fires on today's two fixtures, so nothing shipped is wrong today. Both are wrong numbers waiting for the first real dataset. The loader works, but its errors read poorly: in dev, a missing fixture shows up as a JSON `SyntaxError`.

## Findings

### 1. Correctness (high): null and blank measure values count as 0 in every KPI, sparkline and RankedBars aggregate

The bug is at `src/data/transforms.ts:192`: `const num = (v: unknown) => (typeof v === 'number' ? v : Number(v));`. `aggregate` (`:197`) keeps whatever `num` returns if it is finite. `Number(null)`, `Number('')`, `Number(' ')` and `Number(false)` are all `0`, so they pass the finiteness test and are summed, averaged and min'd as real zeros. Only `undefined` and non-numeric strings become NaN and are skipped.

Three places get this wrong:

- **The KPI value and its comparison** (`src/renderers/KpiCard.tsx:12,23`). The mean of `[10, 20, null, '']` comes out as 7.5 instead of 15, and the min as 0 instead of 10.
- **The sparkline** (`trendSeries`, `:296-299`). Its doc comment at `:267` promises "a group with no finite value is null (a gap, not 0)". The unit test only checks this with `'n/a'` (`tests/unit/transforms.test.ts:236`), so the null case was never exercised. In practice, a period whose values are all null draws as 0.
- **RankedBars** (`rankRows`, `src/components/d3/charts.ts:37-44`, through `groupAggregate`). A null row drags a category's mean down and can reorder the bars.

The KPI now disagrees with the Vega-Lite chart beside it. Vega skips null and blank values, so on the same four rows Vega-Lite computes `mean_v = 15` (`proofs/03_data/vega_mean.mts`, `vega_mean.out`). `data:profile` accepts nulls in a quantitative field without complaint (`scripts/profile-fixture.ts:153`, it only counts them). The Power BI importer and future `api` datasets are the most likely sources of blank cells. Today's fixtures have none: `data:profile` reports no nulls, and the generator writes `volume ?? 0` on purpose. So this is latent, not live.

`distinct` has the same flaw in a milder form: `null`, `undefined` and a missing key each count as a value (`:196`), so `[{p:'A'},{p:null},{}]` gives 3.

**Remedy.** Change one line so that only real numbers and non-blank numeric strings count:

```ts
const num = (v: unknown) =>
  typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
```

Then make `distinct` skip `v == null`. Add a unit test with `null` and `''` next to the existing `'n/a'` case.

**Certainty 4.** `npx tsx proofs/03_data/wrong_numbers.ts` (output in `wrong_numbers.out`):

```
BUG  aggregate mean of [10, 20, null, ""]: got 7.5, correct 15
BUG  aggregate min of [10, 20, null, ""]: got 0, correct 10
BUG  aggregate sum of [null, null] (KPI "no data"): got 0, correct null
BUG  trendSeries: a group with only null is a gap (its own doc comment): got [5,0,7], correct [5,null,7]
BUG  RankedBars mean per category with a null row: got [{"key":"B","value":8},{"key":"A","value":5}], correct [{"key":"A","value":10},{"key":"B","value":8}]
BUG  aggregate distinct counts null as a value: got 3, correct 1
```

### 2. Correctness (medium): the sparkline drops complete months and holiday weeks as "partial"

`trendSeries` (`src/data/transforms.ts:290-295`) takes the median day count across periods as "typical". It then drops a first or last period that has fewer distinct days than that median. Calendar periods differ in length, so this misfires on complete periods:

- Daily data from 1 Jan to 30 Apr gives `[31,28,31]`: April is complete but is dropped, because the median is 31 and April has 30 days.
- Daily data from 1 Feb to 30 Apr gives `[31,30]`: February is dropped.
- Weekday-only data whose last week has a market holiday loses that week.

The sparkline's direction and its read-out ("up x% over the period", `describeTrend`) are computed from the shortened series, so the reported number changes. `revenue-overview` uses weekly trends over exactly 17 whole weeks (the generator starts on a Sunday on purpose, `scripts/generate-fixtures.ts:25`), so the dashboards shipped today are not affected.

**Remedy.** Judge partialness against the calendar, not against the other groups. An edge period is partial when the data's first day falls after `periodStart(t, unit)`, or its last day falls before `nextPeriodStart(t, unit) - DAY_MS`. Both helpers already exist (`:247-263`). This deletes the median, the sort and the `days` sets.

Calendar coverage cannot tell a market holiday from missing data, so the weekday case needs a decision. The cleanest option is to drop a period only when the data's first or last timestamp falls inside it. That treats edge periods as partial only where the data actually starts or stops.

**Certainty 4.** Same script:

```
BUG  monthly sparkline over 1 Jan–30 Apr (4 full months): got [31,28,31], correct [31,28,31,30]
BUG  monthly sparkline over 1 Feb–30 Apr (3 full months): got [31,30], correct [28,31,30]
BUG  weekly sparkline of weekday data ending in a 4-day holiday week: got 4, correct 5
```

### 3. Correctness (medium): `orderKey` parses a temporal value differently from Vega, so a year-valued brush empties every target panel

`orderKey` (`src/data/transforms.ts:234-239`) tries `Number(v)` before `Date.parse`. A temporal string that looks like a number, such as `"2026"`, becomes 2026 ms (1970-01-01T00:00:02Z). Vega parses the same value with `Date.parse` (`node_modules/vega-util/build/toDate.js`: `isNumber(_) ? _ : isDate(_) ? _ : Date.parse(_)`), which gives 1 Jan 2026.

A brush on such a field reports epoch-ms bounds in 2025–2026, while every row's key sits near zero. `applyFilters` (`:141-147`) therefore keeps no rows, and every panel the interaction applies to shows "Nothing matches these filters". The FilterBar From/To extent has the same mix-up (`intervalExtent`, `:114`).

The root cause is that one function decides how to read a value without knowing the field's type. The type is already available, because `IntervalFilter.fieldType` exists. Year-only temporal columns are common in imported BI data.

**Remedy.** Choose the parser by type. Temporal values should use Vega's rule (a number stays a number, a `Date` gives `getTime()`, anything else goes through `Date.parse`). Quantitative values should use the `num` from finding 1. Then `intervalKey(v, f)` takes the filter, and the "numbers before dates" guess disappears. `trendSeries` can do the same with the dataset's field type.

**Certainty 4 for the key mismatch, 3 for the panel outcome.** The Vega side was read from source; the panel outcome was not tested in the browser.

```
Vega toDate("2026") = 2026-01-01T00:00:00.000Z; intervalKey("2026") = 2026 ms = 1970-01-01T00:00:02.026Z
BUG  brush over 2025–2026 keeps rows: got [], correct ["2025","2026"]
```

### 4. Correctness (low): `aggregate` min/max overflow the stack on large inputs

`Math.min(...values)` and `Math.max(...values)` (`src/data/transforms.ts:205,207`) throw `RangeError: Maximum call stack size exceeded` at 200k rows in Node 22. That is far above the documented 5,000-row budget (`scripts/profile-fixture.ts:115`), but `api` datasets have no row cap. The KPI's error boundary would show it as a panel error, not a wrong number.

**Remedy.** Use a loop, or `d3.min`/`d3.max`. d3 is already imported in this file.

**Certainty 4** (`wrong_numbers.out`, section D).

### 5. Boundary (medium): `spec:validate` checks only row 0, and nothing gates the full-row check

`scripts/lib/specs.ts:62-65` checks that `rows[0]` contains each declared field, by key presence only, not type. `data:profile` checks every row and every type, but it is not part of `verify` (`package.json:45`), CI, or any hook.

I built a variant of `sales_daily.json` with row 0 untouched and these changes:

- row 1 revenue `"1,230"` (a comma-formatted export)
- row 2 revenue `null`
- row 3 with no `region`
- row 4 date `"04/05/2026"`
- rows 5–399 revenue as numeric strings

`checkSpecFile`, which is what `spec:validate` runs, returns 0 errors on it. Rendered through the real transforms, the variant gives:

- **Revenue KPI:** 3,493,114 instead of 3,496,113. The `"1,230"` row silently vanishes.
- **Min:** 0, because of the null.
- **Region filter:** gains an `"undefined"` option (`distinctValues` stringifies missing values, `:187`).
- **Sparkline:** the first point moves.

`data:profile` on the same variant exits 1 and names all three problem fields.

**Remedy.** Delete the row-0 sample check in `checkSpecFile` and call the profile's `conforms` rule over all rows. Extract `conforms` into `scripts/lib/specs.ts` so there is one definition of "a value fits its declared type". Nulls should then be either rejected or explicitly allowed, which ties back to finding 1. This gates every path that uses `checkSpecFile` at once: verify, the post-edit hook, the factory grader and the importer. A 5,000-row check costs milliseconds.

**Certainty 4.** `npx tsx proofs/03_data/row0_only.mts` (`row0_only.out`):

```
checkSpecFile (what spec:validate runs) on the variant: 0 errors []
KPI revenue sum: committed 3496113, variant 3493114
KPI revenue min: committed 282, variant 0
Region filter options: variant ["East","North","South","undefined","West"]
```

`profile_variant.out`:

```
✗ date [temporal] ... 1 values do not fit "temporal" (e.g. "04/05/2026")
✗ region [nominal] ... 1 rows missing the key
✗ revenue [quantitative] distinct 1569, nulls 1, ... 396 values do not fit "quantitative" (e.g. "1,230")
exit=1
```

### 6. Boundary (low): transform results depend on the viewer's locale and time zone

There are two leaks.

**Locale.** `distinctValues` sorts with `localeCompare(b, undefined, …)` (`src/data/transforms.ts:187-189`). Under `sv-SE` the filter options `Äpple, Zebra, Apple` sort as `Apple, Zebra, Äpple`; under `en-US` they sort as `Apple, Äpple, Zebra`. `plotlyFigure.ts:54` (slice-adjacent) has the same default-locale sort for trace order, and trace order is also colour order.

**Time zone.** Offset-less datetime strings go through `Date.parse`, which reads them as local time. In UTC, `"2026-01-03T20:00:00"` falls in the week of 1 Jan; in Los Angeles it falls in the week of 4 Jan. The `sp500_intraday` fixture deliberately emits offset-less times (`scripts/generate-fixtures.ts:65-66`). Today they only feed a Flint chart, not a brush or a sparkline, so nothing visible changes. Vega parses these strings the same way, so brush and filter stay consistent with each other. What varies is only the result between viewers in different time zones.

**Remedy.** Pass an explicit locale (`'en'`), as `formatInterval` already does at `:155`. For temporal fields, document that offset-less datetimes are wall-clock values, and either reject them in `conforms` or keep it as a known limitation.

**Certainty 4.** `proofs/03_data/purity.ts`, run under two environments (`purity.out`).

### 7. Legibility / UX (low): load errors are raw exception strings, and a missing fixture in dev is reported as a JSON syntax error

`useDatasets` (`src/data/useDatasets.ts:25-31`) sets the error state to `String(e)`. `DashboardView.tsx:113-115` prints that string as the error description, with no retry button and no dataset name.

Vite's SPA fallback (`node_modules/vite/dist/node/chunks/*`, `htmlFallbackMiddleware`) answers a missing `/data/*.json` with `index.html` and status 200. `res.ok` is therefore true, and the user sees `SyntaxError: Unexpected token '<', "<!doctype "... is not valid JSON`. It never says which file is missing. A real 404, as on Pages, reads `Error: /data/sales_daily.json: HTTP 404`.

The design has two further weaknesses:

- One failed dataset blanks the whole dashboard. `Promise.all` fails on the first rejection, even when other panels use healthy datasets.
- `body as Row[]` (`:11`) checks only that the body is an array. An array of `null`s would reach the transforms, where `r[field]` throws. Inside `KpiCard` the panel error boundary would catch that; in `FilterBar` it would not. This part is level 2, unverified.

**Remedy.** Check `content-type` (or catch the parse error) and rethrow as `${url}: not JSON (missing file?)`. Name the dataset id in the message. Consider loading each dataset independently, so a panel fails with its own dataset and the rest still render.

**Certainty 5** for the messages: reproduced on a dev server (port 5793) with Playwright route interception.

```
missing → "The data didn't load / SyntaxError: Unexpected token '<', "<!doctype "... is not valid JSON"
malformed → "The data didn't load / SyntaxError: Expected double-quoted property name in JSON at position 22 …"
http404 → "The data didn't load / Error: /data/sales_daily.json: HTTP 404"
curl -H 'Accept: */*' /data/nope.json → HTTP 200 text/html
```

## Checked and cleared

- **Purity of `transforms.ts`.** All 12 exported functions were called on deeply frozen inputs, twice each, under two time zones and locales. None threw (which would show mutation in a frozen input). All returned identical output across calls. There is no `Date.now`, `new Date()` without an argument, `Math.random`, or mutable module state; `formatDay` is an immutable formatter. `applyFilters` returns the same `rows` reference when nothing is active, which is a correct and cheap fast path. See `purity.out`.
- **Period math** (`periodStart`, `nextPeriodStart`, `brushToInterval`, `intervalToBrush`, `normalizeInterval`). It is pure UTC arithmetic with `Date.UTC` and `getUTC*`, so DST cannot affect it. Weeks split at 1 January, matching `utcyearweek`. Bounds are inclusive on both ends and are floored before comparison, so a typed To includes its whole period, as documented. Unit tests cover the year split and the round trip. I found no off-by-one.
- **`resolveIntervals` and the select-filter path.** `String(row[field])` against string selections behaves correctly for the nominal and boolean data the schema allows.
- **`chartData.ts`.** Small and pure. It skips non-numeric values when summarising (`typeof v !== 'number'`), which is the null handling `aggregate` should copy.
- **Fixture generator determinism.** It uses a seeded mulberry32 generator, fixed `Date.UTC` starts, `toISOString` output, object-literal key order (deterministic for string keys), a committed Yahoo snapshot instead of a network call, and no filesystem listing.
- **Loader concurrency.** Loads run in parallel (`Promise.all`). An `AbortController` cancels them on unmount and on a change of `datasets`. The `aborted` check stops a stale error from overwriting newer state. Because `spec` objects are module-level, the `datasets` dependency is reference-stable and does not refetch in a loop.
- **Caching.** There is none, by design. Each visit to a dashboard refetches its fixtures, measured as 4 requests for 2 visits in dev, where StrictMode double-mounts. The browser HTTP cache absorbs this; at today's fixture sizes it is not a problem.
- **`profile-fixture.ts`.** Its type rules are sensible. The only open question is whether nulls are acceptable (finding 1).

## Slice questions

**1. Are the transforms pure?**
With respect to their inputs and module state, yes. There is no mutation, no hidden state and no clock read, all proven with frozen inputs (`purity.ts`). They are not fully independent of the environment:

- `distinctValues` sorts by the runtime's default locale (`:188`). Under `sv-SE` it gives a different option order.
- `intervalKey`, `trendSeries` and `intervalExtent` read offset-less datetime strings in the viewer's local time zone, through `Date.parse` in `orderKey`. `"2026-01-03T20:00:00"` lands in different weeks in UTC and in Los Angeles.

The DST-safe UTC period arithmetic itself is fine.

**2. Edge cases that produce a wrong number:**

- Null or blank measure values count as 0: KPI mean 7.5 instead of 15, min 0 instead of 10, a null-only sparkline group shows 0 instead of a gap, RankedBars order changes (finding 1).
- Complete edge months and holiday weeks are dropped from the sparkline (finding 2).
- Year-only temporal strings are keyed as epoch ms, so a brush filters everything out (finding 3).
- Min/max overflow above roughly 100k rows (finding 4).
- String-typed numbers work (`"250"` becomes 250), but `"1,234"` silently disappears from a sum.
- Range ends are inclusive on both sides and consistent with the brush.
- An aggregate over an empty group returns NaN, which renders as "—". For `sum` one could argue for 0, but this is consistent and documented in a test.
- DST boundaries do not affect period flooring.

**3. Are the fixtures deterministic, and are the committed ones fresh?**
Both yes. I ran a copy of the generator (only `OUT` and the snapshot path changed; diff shown in my log) twice, under `TZ=UTC`/`en_US` and `TZ=Pacific/Kiritimati`/`sv_SE`. The outputs were identical, and all three files are byte-identical to the committed `public/data/*`. Nothing gates freshness, though. The generator is not importable without writing, because the work runs at module top level. A code-judo fix is to export `buildFixtures(): Record<file, rows>` and add `--check` like the other generators. That would let `verify` catch stale fixtures in about 20 lines.

**4. Do field types drift from what the datasets declare?**
Not today: `npm run data:profile` passes every field of all three datasets (`data_profile.out`). It is confirmed that `spec:validate` checks only row 0, and only key presence (`scripts/lib/specs.ts:62-65`). A fixture whose later rows hold `"1,230"`, `null`, a missing key and a US-format date passes `checkSpecFile` with 0 errors. That fixture shifts the revenue KPI by $2,999, makes min 0, and adds an "undefined" region option. `data:profile` catches all of it (exit 1). See finding 5.

**5. Data loading:**

- Loads run in parallel with abort on unmount. There is no caching or dedup, which is fine at current sizes.
- Any single failure blanks the whole dashboard with one error message.
- A real 404 reads `Error: /data/x.json: HTTP 404`. In the Vite dev server, a missing fixture comes back as 200 HTML, so the user sees `SyntaxError: Unexpected token '<'…`, which does not name the file.
- Malformed JSON shows the raw parser message.
- There is no retry action.
- Row shape is not validated beyond "is an array".

Reproduced in the running app (finding 7).

## Not covered

- `api` datasets against a live endpoint. Nothing serves one.
- `FilterBar.tsx` interval input parsing (`Date.parse` of typed text) beyond a read.
- `scripts/fetch-yahoo-sp500.ts`, which needs the network.
- The `vegaChartData.ts` read-back. It belongs to the renderer slice.
- Whether Vega-Lite's `utcyearweek` agrees with `periodStart` for every year. It was checked only through the existing unit tests and the 2026 cases.
