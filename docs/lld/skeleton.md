---
id: skeleton
name: Skeleton
summary: Placeholder shape shown while data loads.
atomicLevel: atom
biLevel: null
status: beta
renderEngine: react
package: '@factory/ui'
registryItem: '@factory/skeleton'
figmaNode: null
tokens:
  - skeleton.bg
  - skeleton.radius
  - skeleton.line-height
  - skeleton.kpi-width
  - skeleton.chip-width
  - skeleton.pulse-opacity
  - motion.duration.slow
  - motion.easing.in-out
  - kpi.value.typography
  - table.cell.padding.x
  - table.cell.padding.y
  - table.row.border
  - space.stack.xs
  - border-width.hairline
  - chip.typography
  - chip.padding.y
  - chip.radius
  - panel.border.width
  - filter.gap
props: ./skeleton.props.ts
dataContract: null
a11y:
  {
    role: 'presentation inside a container with aria-busy=true',
    keyboard: 'n/a',
    srSummary: n/a,
    minContrast: 3,
  }
motion:
  {
    enter: 'opacity pulse, motion.duration.slow, motion.easing.in-out, infinite',
    reducedMotion: 'static shape, no pulse',
  }
perfBudget: { renderMs: 0.3, bundleKb: 0.3 }
tests: [unit, a11y, visual]
references:
  - 'https://ui.shadcn.com/docs/components/skeleton'
  - 'https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html'
adr: [ADR-003]
source: [src/components/ui/skeleton.tsx]
---

# Skeleton

## Purpose

Holds the shape of content while it loads, so the page doesn't jump. **Use it** per panel while
its dataset or engine chunk loads. **Don't use it** for under ~300 ms waits (show nothing) or for
errors.

## Anatomy

```
kpi:   ▭▭▭▭▭▭        chart: ▭▭▭▭▭▭▭▭▭▭▭▭ (body-sized block)
text:  ▭▭▭▭▭▭▭▭▭       table: ▭▭▭ ▭▭▭▭▭ ▭▭  × count
```

## Props and variants

`SkeletonProps { variant, count? }`. Presets only, so callers never pass raw sizes. The dashboard
picks the preset from the panel's renderer: `kpi` → `kpi`, `table` → `table` (5 rows), every chart
engine → `chart`. `chip` stands in for a multiselect filter's chips while their options load
(filter-bar `loading`). `text` is for prose and descriptions.

## States

Loading only.

## Token map

| Part           | Property     | Token                                                                                                                                                                       |
| -------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shape          | background   | `skeleton.bg` (→ `color.bg.pressed`)                                                                                                                                        |
| Shape          | radius       | `skeleton.radius` (→ `radius.mark`)                                                                                                                                         |
| Text/table bar | height       | `skeleton.line-height` (→ `dimension.12`)                                                                                                                                   |
| KPI block      | width/height | `skeleton.kpi-width` (→ `dimension.160`) × one line of `kpi.value.typography`                                                                                               |
| Table row      | padding      | `table.cell.padding.x/y`, divider `table.row.border`                                                                                                                        |
| Chip           | size         | `skeleton.chip-width` (→ `dimension.64`) × a real chip's height (`chip.typography` line + 2 × `chip.padding.y` + 2 × `panel.border.width`), `chip.radius`, gap `filter.gap` |
| Pulse          | timing       | `motion.duration.slow`, `motion.easing.in-out`                                                                                                                              |
| Pulse          | low point    | `skeleton.pulse-opacity` (0.55)                                                                                                                                             |

## Data binding and formatting

None.

## Responsive and density

Fills the panel body; table rows follow the density row height.

## Accessibility

Shapes are `aria-hidden`; the panel frame sets `aria-busy="true"` (`busy` prop) while loading and
a polite status says "Loading Revenue overview" once for the page. The shapes are decorative, so
WCAG 1.4.11's 3:1 doesn't apply to them; `skeleton.bg` only needs to be visible on `panel.bg`.

## Motion

Pure CSS (`.skeleton-shape` in `src/styles.css`). Nothing shows for the first
`motion.duration.slow` (320 ms), so fast loads never flash a placeholder. Then three opacity
pulses of 4 × `slow` (1.28 s) each and it stops: about 4.2 s in all, under WCAG 2.2.2's 5 s.
Reduced motion sets every duration to 0 ms, so the shape shows at once and stays still.

## Dependencies and bundle

None.

## Test plan

- **a11y:** the story checks `aria-busy` on the frame and `aria-hidden` on the shapes; axe on
  every story. **visual:** one story per preset (`Atoms/Skeleton`). **layout:** panel and filter-bar
  positions are the same during loading and after it, at 1440, 1024, 760 and 480px.

## Open questions

None.
