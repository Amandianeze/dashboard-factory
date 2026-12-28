---
id: filter-bar
name: Filter bar
summary: The dashboard filters, as chip groups, selects and From/To ranges.
atomicLevel: organism
biLevel: pattern
status: beta
renderEngine: react
composes: [filter-chip, select, skeleton]
source: [src/dashboard/FilterBar.tsx]
package: '@factory/panels'
figmaNode: null
tokens: [filter.gap, filter.label.text, filter.label.gap, space.grid.gap, chip.typography]
newTokens: []
props: ./filter-bar.props.ts
dataContract: src/spec/schema.ts#FilterSpec
a11y:
  {
    role: 'group "Filters"; each filter a fieldset/legend or labelled select',
    keyboard: 'Tab between controls; Space/Enter toggles a chip; arrows in a select; Enter commits a range',
    srSummary: n/a,
    minContrast: 4.5,
  }
motion: null
perfBudget: { renderMs: 2, bundleKb: 1 }
tests: [unit, interaction, a11y, visual, break-ui]
references:
  - 'https://www.w3.org/WAI/ARIA/apg/patterns/button/'
  - 'https://www.w3.org/WAI/tutorials/forms/grouping/'
adr: [ADR-003]
---

# Filter bar

## Purpose

The slicer pattern: lets people narrow every panel a filter applies to. **Use it** for
dashboard-level filters declared in the spec, and as the keyboard route to a cross-panel brush
(an interval interaction's From/To inputs, [interactions LLD](../interactions/lld.md) §5).
**Don't use it** for a filter inside one panel.

## Anatomy

```
[Region: (North) (South)● (East) (Clear)]   [Product: ▾ All      ]   [Weeks: From [2026-01-11] To [2026-02-22] (Clear)]
 ① legend  ② filter-chip …       ③ clear     ④ select                     ⑤ range: From and To inputs, ③ clear
```

## Props and variants

`FilterBarProps { filters, intervals?, data, state, onChange, loading? }`. Per filter `type`:
`multiselect` → chip group; `select` → native select with an "All" option. Each interval
interaction (`intervals`, from `resolveIntervals`) → a range: native `date` inputs for a temporal
field, `number` inputs for a quantitative one. Renders nothing when there are no filters or
intervals.

## States

- Chip states (default, hover, pressed, selected, focus, disabled): see [filter-chip](filter-chip.md).
- **Loading:** `loading` keeps the bar at its final height while the options load, so the panels
  below never move: a select filter is a disabled select (only "All"), a multiselect shows its
  legend and Skeleton `chip` placeholders, a range shows disabled inputs. The group is `aria-busy`.
  When `data` already has the options (the prerendered page), they show, disabled.
- **Range editing:** typing changes only the input; the range commits on blur or Enter, so a
  half-typed date never filters the dashboard. Bounds are put in order and floored to the source's
  period (a From of Wed 14 Jan with weekly bins becomes Sun 11 Jan), and the inputs show the result.
  A bound left empty means the first or last value in the data; both empty clears the range.
- **Empty options:** a filter whose field has no values renders only its legend. Should hide or say so.
- **Overflow:** chips wrap; 200 distinct values would produce 200 chips (needs a select or search).

## Token map

| Part            | Property    | Token                                   |
| --------------- | ----------- | --------------------------------------- |
| Between filters | gap         | `space.grid.gap`                        |
| Between chips   | gap         | `filter.gap`                            |
| Legend / label  | colour, gap | `filter.label.text`, `filter.label.gap` |
| Text            | font        | `chip.typography`                       |
| Range inputs    | all         | the select's chip tokens (`chip.*`)     |

## Data binding and formatting

Options are `distinctValues(data[dataset], field)` from **unfiltered** rows, in first-seen order.
State is `{ [filterId]: string[] }` (empty means all) and `{ [intervalId]: { from, to } }` (epoch
ms for dates; missing means no range). Values show raw (no formats); range inputs use ISO dates,
and their `min`/`max` are the data's extent.

## Responsive and density

Wraps; below the stack breakpoint each filter takes a line.

## Accessibility

`role="group"` with `aria-label="Filters"`; multiselects are `fieldset` + `legend`; chips are
toggle buttons (`aria-pressed`). Clear is a ghost button named "Clear {label}", so several Clear
buttons stay distinguishable. A range is a `fieldset` + `legend` with labelled From and To inputs.

## Motion

None.

## Dependencies and bundle

None beyond React.

## Test plan

- **interaction:** toggle, clear, select All; state shape; type a From date, Enter, check the
  floored bounds, Clear (story `Range`).
- **a11y:** names, pressed state, keyboard toggling.
- **break-ui:** 200 options, 60-character values, a filter with no values.

## Open questions

1. Above how many options does a multiselect switch to a searchable select? Owner: design review.
