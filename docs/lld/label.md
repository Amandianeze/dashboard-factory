---
id: label
name: Label
summary: Text that names a control.
atomicLevel: atom
biLevel: null
status: beta
renderEngine: react
package: '@factory/ui'
registryItem: '@factory/label'
figmaNode: null
tokens:
  - label.text
  - label.typography
  - label.required.text
  - label.required.typography
  - label.disabled.text
  - label.gap
props: ./label.props.ts
dataContract: null
a11y:
  {
    role: 'label (native)',
    keyboard: 'clicking focuses the control',
    srSummary: n/a,
    minContrast: 4.5,
  }
motion: null
perfBudget: { renderMs: 0.1, bundleKb: 0.2 }
tests: [unit, a11y]
references:
  - 'https://www.w3.org/WAI/tutorials/forms/labels/'
  - 'https://ui.shadcn.com/docs/components/label'
adr: [ADR-003]
source: [src/components/ui/label.tsx]
---

# Label

## Purpose

Names a form control. **Use it** through Field. **Don't** use placeholder text as a label.

## Anatomy

```
① Email  ② (required)
```

## Props and variants

`LabelProps { htmlFor, required?, disabled?, children }`.

## States

Default; disabled follows the control (muted).

## Token map

`label.typography` (→ `typography.body-strong`, 13px medium), `label.text` (→ `color.text.primary`),
`label.required.text` (→ `color.text.muted`) in `label.required.typography` (→ `typography.body`),
`label.disabled.text` (→ `color.text.muted`), `label.gap` between the name and "(required)".

The draft pointed `label.typography` at `typography.label`, but that style is the 11px chart
axis and legend text; a form label sits on top of 13px input text and needs to be at least as
large, so it uses `body-strong`.

## Data binding and formatting

None.

## Responsive and density

Above the control; wraps.

## Accessibility

Native `label for`. "Required" is text, not only an asterisk.

## Motion

None.

## Dependencies and bundle

None.

## Test plan

- **a11y:** stories check the control's accessible name, including "Email (required)".

## Open questions

None.
