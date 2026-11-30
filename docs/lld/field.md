---
id: field
name: Field
summary: Label, control, help text and error message as one unit.
atomicLevel: molecule
biLevel: null
status: beta
renderEngine: react
composes: [label, input, icon]
package: '@factory/ui'
registryItem: '@factory/field'
figmaNode: null
tokens:
  - field.gap
  - field.help.text
  - field.help.typography
  - field.error.text
  - field.error.typography
  - field.error.gap
props: ./field.props.ts
dataContract: null
a11y:
  {
    role: 'group of label + control; error announced',
    keyboard: 'native control behaviour',
    srSummary: n/a,
    minContrast: 4.5,
  }
motion: null
perfBudget: { renderMs: 0.5, bundleKb: 1 }
tests: [unit, interaction, a11y, visual]
references:
  - 'https://base-ui.com/react/components/field'
  - 'https://ui.shadcn.com/docs/components/field'
  - 'https://www.w3.org/WAI/tutorials/forms/notifications/'
adr: [ADR-003]
source: [src/components/ui/field.tsx]
---

# Field

## Purpose

Wires a label, a control, help and an error together so every form field is accessible the same
way. **Use it** around every form control. **Don't use it** for filter-bar controls (they have
their own compact labels).

## Anatomy

```
① Label (required)
② [ control                 ]
③ help text
④ ⚠ error message
```

## Props and variants

`FieldProps { id?, label, children, help?, error?, required? }`. `id` is generated with `useId`
when neither Field nor the control has one.

Not built on Base UI `Field`: Base UI wires ids and `aria-describedby` only into its own
`Field.Control`-based parts, and Field must also wire a native `<select>` or `<textarea>`. Field
injects the attributes itself (`cloneElement`), so any control that accepts `id` and `aria-*`
works.

## States

Default, focus (from the control), invalid (error shown, control `aria-invalid`), disabled.

## Token map

`field.gap` (→ `space.stack.xs`), `field.help.text` (→ `color.text.muted`) in
`field.help.typography` (→ `typography.caption`), `field.error.text` (→ `color.text.danger`) in
`field.error.typography` (→ `typography.caption`), with a `CircleAlert` Icon (`sm`) at
`field.error.gap`.

## Data binding and formatting

None of its own; the form owns values and validation.

## Responsive and density

Stacked; full width of its column.

## Accessibility

Control gets `id`, `aria-describedby` (its own, then help, then error), `aria-invalid` and
`aria-required`. Errors are text with a decorative icon. The error paragraph is a polite live
region that is always in the DOM (empty, it cancels the column gap so it takes no room), so a
message that appears is announced; a region created together with its message often isn't.

## Motion

None.

## Dependencies and bundle

Base UI `Field`; Label; Input or another control.

## Test plan

- **unit:** `fieldIds` order and omissions (`tests/unit/components.test.ts`).
- **a11y:** describedby includes help and error; a native select is wired too (`Molecules/Field`).
- **interaction:** `ErrorOnBlur`: the live region exists empty, then holds the message after blur.

## Open questions

None.
