---
id: input
name: Input
summary: Single-line text entry.
atomicLevel: atom
biLevel: null
status: beta
renderEngine: react
package: '@factory/ui'
registryItem: '@factory/input'
figmaNode: null
tokens:
  - input.bg
  - input.text
  - input.placeholder.text
  - input.border.default
  - input.border.hover
  - input.border.invalid
  - input.border-width
  - input.radius
  - input.padding.x
  - input.padding.y
  - input.typography
  - input.typography-touch
  - input.focus.ring
  - input.focus.width
  - input.focus.offset
  - input.disabled.bg
  - input.disabled.text
  - input.disabled.border
props: ./input.props.ts
dataContract: null
a11y: { role: 'textbox (native input)', keyboard: native, srSummary: n/a, minContrast: 4.5 }
motion: null
perfBudget: { renderMs: 0.3, bundleKb: 0.8 }
tests: [unit, interaction, a11y, visual]
references:
  - 'https://base-ui.com/react/components/input'
  - 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html'
adr: [ADR-003]
source: [src/components/ui/input.tsx]
---

# Input

## Purpose

Free text entry. **Use it** inside a [field](field.md) (which supplies the label and errors).
**Don't use it** alone without a label, or for choices from a known list (select).

## Anatomy

```
[ ① placeholder / value                ]
```

## Props and variants

`InputProps` extends the native input attributes with `invalid?`. `type`: text, search, email,
number, url, tel, password (default text). `inputClasses` is exported for controls that need the
same box (a future textarea).

## States

Default, hover, focus-visible, disabled, read-only, invalid (`aria-invalid`, danger border).
Placeholder is a hint, never the label.

## Token map

| Part        | Property     | Token                                                                                                                                                |
| ----------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Box         | background   | `input.bg` (→ `color.bg.surface`)                                                                                                                    |
| Box         | border       | `input.border.default` (→ `color.border.control`), `.hover` (→ `color.text.muted`), `.invalid` (→ `color.status.danger`); width `input.border-width` |
| Box         | radius       | `input.radius` (→ new `radius.control` → `dimension.6`)                                                                                              |
| Box         | padding      | `input.padding.x/y` (→ `space.inset.control-x/y`)                                                                                                    |
| Value       | colour, font | `input.text`, `input.typography` (→ `typography.body`)                                                                                               |
| Value       | touch font   | `input.typography-touch` (→ `typography.body-large`, 16px) on coarse pointers                                                                        |
| Placeholder | colour       | `input.placeholder.text` (→ `color.text.muted`)                                                                                                      |
| Focus       | outline      | `input.focus.ring/width/offset`                                                                                                                      |
| Disabled    | all          | `input.disabled.bg/text/border`; read-only keeps the default border (it is still focusable) and takes `input.disabled.bg`                            |

`tokens:validate` checks the three borders against `input.bg` at 3:1 and the text and placeholder
at 4.5:1, in every theme.

## Data binding and formatting

Controlled or uncontrolled; number inputs keep the raw string until submit.

## Responsive and density

Fills its field. `typography.body` is 13px, so on coarse pointers (`pointer-coarse:`) the input
switches to `input.typography-touch` (16px); below 16px iOS zooms into the field on focus.

## Accessibility

Native input via Base UI `Input`; name from the Field label; `aria-invalid`,
`aria-describedby` and `aria-required` set by Field. `invalid` sets `aria-invalid` when used alone.

## Motion

None.

## Dependencies and bundle

`@base-ui/react`.

## Test plan

- **interaction:** typing, disabled (`Atoms/Input`). **a11y:** labelled through Field (`Molecules/Field`).
  **visual:** one story per state.

## Open questions

None.
