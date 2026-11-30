---
id: icon
name: Icon
summary: One glyph from the icon set.
atomicLevel: atom
biLevel: object
status: beta
renderEngine: react
package: '@factory/ui'
registryItem: '@factory/icon'
figmaNode: null
tokens:
  - icon.size.sm
  - icon.size.md
  - icon.size.lg
  - icon.stroke-width
props: ./icon.props.ts
dataContract: null
a11y:
  {
    role: 'img with aria-label when meaningful; aria-hidden when decorative',
    keyboard: 'n/a',
    srSummary: n/a,
    minContrast: 3,
  }
motion: null
perfBudget: { renderMs: 0.1, bundleKb: 0.5 }
tests: [unit, a11y, visual]
references:
  - 'https://lucide.dev/guide/packages/lucide-react'
  - 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html'
adr: [ADR-003]
source: [src/components/ui/icon.tsx]
---

# Icon

## Purpose

The one wrapper around the icon set (Lucide, ADR-003), so sizing, colour and accessibility are
consistent and the set can be swapped in one place. **Don't** import `lucide-react` directly in
components.

## Anatomy

```
① svg (currentColor, stroke icon.stroke-width) sized icon.size.*
```

## Props and variants

`IconProps { icon, size?, label? }`. `size`: sm · md · lg, for caption (12px), body (13px) and
heading (15px) text: 14, 16 and 20px. Pass the Lucide component itself
(`<Icon icon={CircleAlert} size="sm" />`).

## States

Default only.

## Token map

| Part   | Property | Token                                                                                  |
| ------ | -------- | -------------------------------------------------------------------------------------- |
| Glyph  | size     | `icon.size.sm/md/lg` (→ new primitives `dimension.14`, `dimension.16`, `dimension.20`) |
| Stroke | width    | `icon.stroke-width` (2, Lucide's default, in its 24-unit viewBox)                      |
| Glyph  | colour   | `currentColor`: the text token around it                                               |

Size and stroke are CSS, so they override Lucide's `width`, `height` and `stroke-width`
attributes.

## Data binding and formatting

None.

## Responsive and density

Fixed by size; compact density keeps icon sizes.

## Accessibility

Decorative by default (`aria-hidden`); with `label` it becomes `role="img"` + `aria-label`.
Meaningful icons need 3:1 against their background.

## Motion

None.

## Dependencies and bundle

`lucide-react`, imported per icon (tree-shaken, ~0.3–0.5 kB each).

## Test plan

- **a11y:** stories check `aria-hidden` (decorative) and `role="img"` with a name (labelled).
  **visual:** `SizesWithText` puts each size beside the text style it matches.

## Open questions

None.
