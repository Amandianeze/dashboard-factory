# 04 Design system: detail report

[Review summary](00_summary.md) · Reviewed [8806742](https://github.com/Amandianeze/dashboard-factory/tree/8806742dd56cc76157f213e41e93152bcc4f4c08) · 13 December 2026

Slice: `tokens/**`, `scripts/tokens/`, `src/theme/` (not `generated/`), `scripts/design-md/`, `DESIGN.md`,
`docs/design-md/`, ADR-001, `lint:no-raw-values` (`scripts/inventory/code-inventory.ts`), `src/styles.css`.
Repo at master 8806742, read-only. Proof scripts and their outputs are in
`proofs/04_design/`. `git status --porcelain` was empty after every proof run.

## Verdict

The token pipeline is small and direct. The resolver, mode parity and the generated-file `--check` are solid, and
every gate passes on master. The weak spots are where a check stands in for a rule it only partly enforces. The
Vega-Lite adapter leaves Vega's default inks in place, so single-series marks, text marks and facet headers paint
colours that are not tokens; in dark, text marks and facet headers are black on the dark surface (1.35:1). The
`tier`, contrast-pair, variation and `raw-ok` checks each have a proven blind spot. Hand-written palette sizes and
per-engine role mappings have already drifted once: the axis title is weight 500 in Vega-Lite and 400 in Flint.
None of the files is large. The fixes are short and mostly delete special cases.

## Findings

### 1. Vega-Lite theme leaves Vega's default inks: single-series marks are off-palette, and text and facet headers are black in dark (correctness, high)

`scripts/tokens/engines.ts:66-121` (`vegaLiteConfig`) sets axis, legend, title, range, line, bar, point, rule and
selection. It sets no `mark.color`, no text-mark colour and no `header` (facet) colours. Vega-Lite then falls back to
its own defaults: `#4c78a8` for any mark without a `color` encoding, `black` for text marks, and `#000` for facet
header titles and labels. `buildVegaLiteSpec` (`src/renderers/vegaLiteSpec.ts:31`) passes this config as is, so the
app renders exactly what the proof renders.

The rules make these the normal case. DESIGN.md › Data Visualization says "A single series is one colour
(`chart-bar`, series 1)". The `vega-lite` skill says "Never set colors inline… the theme provides". CLAUDE.md names
faceting as a Vega-Lite job. Real specs already hit it: the catalog story `src/stories/molecules/axis.stories.tsx:27`
(single-series bar), and the Power BI importer's single-series bars, for example
`tests/fixtures/powerbi/golden/minimal-sales.dashboard.yaml:112`.

Flint and Plotly both use token categorical.1 for a single series: `#2f5bea` in light and `#4c6cff` in dark.
Vega-Lite paints `#4c78a8` in every theme. Black text on the dark surface `#242422` is 1.35:1, far below the 4.5:1
that `tokens:validate` enforces for every other text colour. The unit test `tests/unit/tokens.test.ts:188` checks
that no Datawrapper ink reaches the Flint theme. Vega-Lite has no equivalent test, and that gap is how this shipped.

**Remedy.** Add the missing roles to `vegaLiteConfig`:

- `mark: { color: categorical.1 }`
- `text: { color: chart.label.text-strong, font, fontSize }`
- `header: { labelColor, titleColor, labelFont, titleFont, labelFontSize, titleFontSize }`

Then add a test that compiles and renders a single-series bar, line and text mark and a faceted bar with Vega
(`renderer: 'none'`) in every theme. It should assert that every painted fill and stroke is a token value. The proof
script already does this and can become the test.

**Certainty 4.** Proofs: `proofs/04_design/q2-vl-render.mts` and `q2-vl-facet.mts`. Both compile with the generated
`vegaLiteConfig`, run the real Vega View headless and read the scenegraph.

```
== light: token categorical.1=#2f5bea surface=#ffffff
  bar : rect fill=#4c78a8 ...   line: line stroke=#4c78a8   text: text fill=black
== dark: token categorical.1=#4c6cff surface=#242422
  bar : rect fill=#4c78a8 ...   line: line stroke=#4c78a8   text: text fill=black
== hc:  bar fill=#4c78a8, line stroke=#4c78a8, text fill=black
black on dark surface 1.35 | #4c78a8 on dark surface 3.38
facet (dark): f:#000  East:#000  West:#000   (axis labels correctly #a3a39d)
```

### 2. The contrast check misses text tokens unless their name ends in `.text`, so a failing pair passes (correctness, medium)

`scripts/tokens/validate.ts:119-150` checks a hand-written list of semantic pairs, plus every component colour whose
path matches `/(^|\.)text$/`. The project's own component tokens also use other names for text colours:

- `panel.status.error`, rendered as text at `src/styles.css:217`
- `panel.title.color` (`src/styles.css:91`)
- `page.title.color` (`src/styles.css:46`)
- `page.description.color` (`src/styles.css:51`)
- `chart.label.text-strong` (`src/components/d3/RankedBars.tsx:75`)

None of these ever appears as a foreground in the contrast matrix. Today each one aliases a semantic token that is
checked, so nothing fails yet. But the rule is a naming convention, not a property of how the token is used.

To prove it, I pointed `panel.status.error` and `panel.title.color` at the near-white primitive `color.neutral.100`
in a copy of `tokens/`. That makes the error text 1.18:1. `validate()` returned zero errors.

**Remedy.** Make "is this a foreground" a declared property, not a suffix. Two options:

- Require component colour leaves to be named `text`, `bg`, `border` or `fill`, and fail validation on any other leaf
  name. Then `panel.status.error` becomes `panel.status.error.text`, and the existing rule covers it.
- Have the LLD front matter say which tokens a component paints as text.

The first option deletes the hand-written list's blind spot without adding a list.

**Certainty 4.** Proofs: `q5-unlisted-pairs.mts` lists the 6 unchecked text tokens and their ratios in each theme.
`q5-pair-hole.mts` runs against `tokens-pair-hole/`:

```
light panel.status.error #ececea on surface #ffffff: 1.18:1
errors: []
```

### 3. The `tier` rule accepts literal values in semantic and component tokens (ADR-001 item 4 is not enforced) (correctness, medium)

ADR-001 says "Semantic, component and density tokens may only reference other tokens (validator rule `tier`)". The
rule at `validate.ts:86-93` only asks whether a token has any reference (`t.refs.length`), and it skips every
`$type: number`. The ADR does not mention that exemption. The unit test `tests/unit/tokens.test.ts:68-72` copies the
same heuristic, so it cannot catch the gap.

There are 13 literals in the semantic and component tiers today:

- the 8 `lineHeight` values in `tokens/semantic/base.tokens.json` (typography.display through label)
- `layout.grid.columns`
- `chart.mark.point-opacity`
- `chart.selection.fill-opacity`
- `icon.stroke-width`
- `skeleton.pulse-opacity`

These are plausible design policy, but a rebrand that changes line height has to edit the semantic tier, which is
the thing the ADR promises never happens.

The heuristic also lets a typography token carry a literal `fontSize` and `fontFamily`, as long as one other field
is a reference. I proved this by setting `typography.body` to `fontSize 14px` and `fontFamily "Comic Sans MS"`: zero
findings.

The loop at `validate.ts:87` (`sets.slice(0, 1).concat(compact sets)`) picks an odd mix of resolved sets to reach each
file once. The rule is about source literals, so it should read the source files, not resolved sets.

**Remedy (code judo).** Run the rule over `flattenFile` output for the semantic, component and density files.
Require `isRef(value)`, or for typography `Object.values(value).every(isRef)`. That deletes the set-selection trick.
Then either add `line-height.*` and `opacity.*` primitives, or write the `number` exemption into ADR-001 explicitly.

**Certainty 4.** Proofs: `q1-literal-tokens.ts` gives the census (output `q1-output.txt`, total 13).
`q1-tier-hole.ts` runs against `tokens-tier-hole/`:

```
typography.body = {"fontFamily":"\"Comic Sans MS\"","fontSize":14,...}
tier findings: []
all errors: 0 []
```

### 4. `lint:no-raw-values` can be evaded in six ways, and one `raw-ok` is dead because the scanner never reads its line (correctness/tooling, medium)

`scripts/inventory/code-inventory.ts` takes no path argument, but it scans relative to `process.cwd()`. I ran the
real linter, unmodified, from a scratch root under the proofs directory. That root held sample files plus a symlink
to `tokens/`. A positive control (`color: '#ff0000'`, `padding: '13px'`) was flagged.

These were not flagged:

1. **Tailwind arbitrary values** such as `p-[13px] w-[217px] rounded-[7px] text-[15px]`. A string literal is flagged
   only if the whole string is a length (`:238` `/^\d+(\.\d+)?(px|em|rem|ms|s)$/`). The components style through
   Tailwind, so this is the main styling path.
2. **Colours that are not hex, `rgb()` or `hsl()`**: `oklch(…)`, named colours (`rebeccapurple`), and by the same
   regex `lab()`, `lch()`, `hwb()` and `color-mix()`. `COLOR_RE` is at `:53`.
3. **Numbers under properties `PROP_RULES` doesn't know**: `top: 13`, `left: 22`. The rule `^[lrtb]$` matches single
   letters only.
4. **Template literals and compound strings**: `` `${n}px` ``, `'opacity 250ms'`.
5. **Multi-line CSS declarations.** `scanCss` matches `prop: value` on one line only (`:111`).
6. **Custom properties whose name matches no rule**, such as `--x: 13px`. (`--my-gap` is caught, but only because
   the name contains "gap".)

Item 5 already affects a real file. In `src/styles.css:233-237` the multi-line `animation:` declaration is never
scanned. So its `raw-ok` at `:235` does nothing, and the `calc(4 * …)` and iteration count `3` are unchecked by
accident, not by exemption. With every `raw-ok` stripped from the real files, 11 of 12 escapes are load-bearing.
`:235` is the one that is not.

**Remedy.**

- Scan className strings for arbitrary values: `/-\[[^\]]*\d[^\]]*\]/` minus `var(` and `0`.
- Widen `COLOR_RE` to the CSS colour functions plus the CSS named-colour list.
- Parse CSS with `postcss` (already in `node_modules` through Tailwind) instead of matching lines.
- Visit `TemplateExpression` spans.

Each one is a few lines, and none adds a new concept.

**Certainty 4.** Proofs: `proofs/04_design/lint-evasion/` (output `output.txt`: only the control, `borderRadius: 6`
and `--my-gap` are flagged). `proofs/04_design/raw-ok-loadbearing/output.txt` shows 11 problems with `raw-ok`
stripped, none at `styles.css:235`.

### 5. Using light/comfortable as the only reference set hides two real holes (correctness, low-medium)

**(a) Build variation guard.** `scripts/tokens/build.ts:72-79` (`variation`) decides whether a token varies by
theme or by density. It only looks at the comfortable column for theme and the light row for density. It is meant
to throw when a token varies by both ("split it into two tokens"), but it misses a token that varies by density
only inside a non-light theme.

I built from a scratch copy of `tokens/` with an added `focus.width`: `{dimension.2}` in light and hc, and the
density token `{space.stack.2xs}` in dark. The resolver gives dark/comfortable = 4 and dark/compact = 2. The real
`build.ts` emitted `[data-theme="dark"] { --focus-width: 4px }`, so dark/compact silently gets 4px, and the build
reported success. I ran it with cwd set to the proofs directory, so it wrote only there.

**Remedy:**

```ts
const byTheme = DENSITIES.some((d) => new Set(THEMES.map((t) => key(setOf(t, d)))).size > 1);
const byDensity = THEMES.some((t) => new Set(DENSITIES.map((d) => key(setOf(t, d)))).size > 1);
```

**(b) `raw-ok` drift guard.** The guard (`code-inventory.ts:289-316`) compares against `resolveSet('light',
'comfortable')` only. `/* raw-ok: {space.inset.panel} */ padding: 16px;` passes, although the token is 12 in compact.
The file header claims "so it can't drift". The guard should reject a `raw-ok` that names a token whose value
differs across the six sets.

**Certainty 4.** Proofs:

- `q6-variation-probe.mts` against `build-variation/`. Output: resolver dark/compact = 2, emitted dark = 4px.
- `raw-ok-reference-set/output.txt`: `✓ no raw design values`.

### 6. Hand-written palette sizes and per-engine role mappings that could be derived, two of them already drifted (structure, low-medium)

**Palette sizes.** These are hard-coded in four places:

- `scripts/design-md/frontmatter.ts:34-45` and `:206-217`: `range(10)`, `range(9)` and a literal `DIV` list
- `validate.ts:26`: `categorical.count: 10`
- `validate.ts:235`: diverging arms `[1, 2, 3, 4]`

`engines.ts:54-58` instead derives the palettes from the tokens with `list(prefix)`. Adding an eleventh categorical
colour, identical to colour 1, gives an 11-colour Vega-Lite palette, zero validation errors (the CVD check never sees
colour 11), and a DESIGN.md that doesn't list it.

**Remedy.** Export one `palette(set, prefix)` helper from `lib.ts` (the current `lookup().list`). Use it in the
validator, the front matter and the engines, and delete `RULES.categorical.count` and the `DIV` and `range` constants.

**Per-engine role mappings.** The three adapters each map tokens to roles on their own:

- the point-area formula appears at both `engines.ts:108` and `:189`
- the label typography is spread into each engine by hand
- the "legends on top" policy is written three times

They have already diverged. The Vega-Lite axis title uses `chart.axis.title-weight` (500, the CSS value), while the
Flint axis title uses the label weight (400, `engines.ts:180`). The parity script found 2 real disagreements in all
6 theme × density cells: single-series colour (finding 1) and axis title weight. It also reported a font-family
difference that is only Prettier's quote style.

**Remedy (code judo).** One pure `chartRoles(t: Lookup)` that returns ink, type, palette, mark and legend values once.
Make the three adapters thin schema mappings over it, and run the parity script as a unit test. Then a missing role,
like `mark.color`, is one omission visible in one object, not three adapters to diff by eye.

**Certainty 4.** Proofs: `q7-cat11.mts` against `tokens-cat11/` (`VL palette length 11; colour 11 = #2f5bea;
validate errors: []; DESIGN.md has data-categorical-11: false`). `q2-engine-parity.mts` (output
`q2-engine-parity-output.txt`).

### 7. `build.ts` cannot be imported, so its logic has no tests, and the contrast matrix freshness is not gated (modularity, low)

`build.ts:41-45` resolves every set at import time, and `:348` calls `void main()` unconditionally. Importing the
module therefore writes the generated files. That is why `variation()` and `buildCss()` have no unit tests, and how
the guard gap in finding 5a went unseen. `validate.ts:283` already uses the `import.meta.url` main guard; `build.ts`
should do the same, and export its pure builders.

There are also three ad-hoc ways of detecting typography values: `build.ts:49-50`, `build.ts:145` and
`engines.ts:53` each check `'fontSize' in v`. One more copy of the reference regex sits at `build.ts:248`
(`/^\{.+\}$/`, unlike `lib.ts:94`'s `/^\{[^{}]+\}$/`). Both would be simpler as `token.type === 'typography'` and an
exported `isRef`.

`writeMatrix` (`validate.ts:259`) is not exported, and `--quiet` neither writes nor compares the matrix, so
`docs/tokens/contrast-matrix.md` can go stale without failing anything. It is fresh today: my in-memory re-render
gives 240 rows, byte-identical. Make `--quiet` a `--check` that compares the matrix, the way `tokens:build --check`
does for its outputs.

**Certainty:** 3 for the import side effect (read; not run, because running it would write into the repo).
4 for matrix freshness (`q4-matrix-fresh.mts`: `pairs now: 240; committed rows: 240; identical: true`).

### 8. Small items (low)

**`design:taste` is not atomic.** `scripts/design-md/cli.ts:170-181` switches to a new `taste/*` branch and writes
DESIGN.md before it lints. When lint fails, it throws and leaves the user on the new branch with a modified file.
The fix is to lint `next` before `git switch` and `writeFileSync`. Certainty 3: I read the order of the steps; I did
not run it, because it commits.

**Duplicated typography export.** `cli.ts:113-118` repeats the expected-typography rules from
`frontmatter.ts:254-258` (first family name, px suffixes). It should reuse `buildFrontMatter().typography`.
Certainty 2.

**Possible theme flash on load.** `ThemeProvider.tsx:111-115` sets `data-theme` in `useEffect`, which runs after the
first paint. A stored non-system theme may therefore show one frame of the system theme. `useLayoutEffect` would
avoid it. Certainty 2, unverified in a browser.

## Checked and cleared

- **`scripts/tokens/lib.ts` resolver.** The code is good. It is clear and the only module that knows DTCG. It throws
  on duplicate paths across files, unknown references, cycles, `$type` mismatches with the target, hex values that
  disagree with their components, and unsupported types. It should stay one module.
- **Mode parity** (`validate.ts:60-84`). It is sound: identical key sets per theme file and per density file. That is
  also why the catalog's existence-only token check (light/comfortable) is safe for dark, hc and compact.
- **Engines built from comfortable only** (`build.ts:203`). This is correct today: none of the 35 tokens
  `engines.ts` reads varies by density (`q2-engine-parity-output.txt`). Apart from findings 1 and 6, the engines
  match each other and the CSS variables in all 6 theme × density cells, for every role checked:
  - axis label, axis title and legend inks
  - grid and domain
  - label font size and family (up to quote style)
  - categorical order (10 colours)
  - sequential and diverging ramps
  - point size
  - number format
  - baseline
- **CSS variable references (slice question 4).** There are 261 `var(--…)` and `(--…)` references to 174 distinct
  properties in 83 files under `src/`. All are defined in `tokens.css` or set locally (`--row-h`, `--span`). The one
  dynamic reference, `` `var(--typography-${k}-font)` `` in `FoundationsPage.tsx:155`, resolves for all 8 `TYPE_SCALE`
  keys. Nothing is missing today; the check just isn't gated.
- **Theme precedence.** JS `systemTheme()` (hc before dark, `ThemeProvider.tsx:63-68`) agrees with the CSS: the
  `prefers-contrast` block is emitted after the `prefers-color-scheme` block (`build.ts:105-106`), so it wins at equal
  specificity.
- **Thresholds.** `RULES` (`validate.ts:23-30`) match ADR-001 and WCAG 2.2: 4.5 and 7 for text, 3 for non-text. The
  CVD separability rule (ΔE₀₀ 10/8, normal, deuteranopia, protanopia) is argued in the ADR. The hand-written pair list
  covers every semantic text-on-background pair the UI uses. The gap is only the component naming (finding 2).
- **`raw-ok` escapes.** Every current justification holds (slice question 3).
- **Gates on master.** All of these pass: `tokens:validate --quiet` (240 pairs, 0 errors), `tokens:build --check`,
  `lint:no-raw-values`, `design:check`, and the 23 tests in `tests/unit/tokens.test.ts` and
  `tests/unit/design-md.test.ts`.
- **File sizes.** Every file is under 350 lines; none needs splitting.

## Slice questions

1. **Do semantic and component tokens only reference other tokens?** No. 13 carry literals:
   - 5 `number` tokens: `layout.grid.columns`, `chart.mark.point-opacity`, `chart.selection.fill-opacity`,
     `icon.stroke-width`, `skeleton.pulse-opacity`
   - 8 typography tokens with a literal `lineHeight`, all in `semantic/base.tokens.json`

   The validator allows all 13: numbers are exempt, and typography passes on any one reference. It would also allow
   a literal font size or family (finding 3). Script: `proofs/04_design/q1-literal-tokens.ts`.

2. **Do the engine adapters agree with each other and with the CSS?** Mostly. They agree on 13 roles in every theme
   and density. They disagree on two:
   - Single-series colour: Vega-Lite paints the Vega default `#4c78a8`, while Flint, Plotly and the CSS use
     categorical.1.
   - Axis title weight: Vega-Lite and the CSS use 500, Flint uses 400.

   Vega-Lite also leaves text marks and facet headers black (finding 1). Density doesn't matter today: no engine
   token varies by density. Script: `q2-engine-parity.mts`.

3. **`raw-ok` escapes, and can the linter be evaded?** There are 12:
   - `styles.css` lines 80, 82, 84, 223 and 243 (calc negations and line-box sizes)
   - `styles.css` 267 and 330 (grid structure)
   - `styles.css` 393 (breakpoint, token-checked)
   - `styles.css` 235 (skeleton pulse)
   - `flintSpec.ts` 28 and 30 (Flint's own hex values, matched and replaced)
   - `sparkline.tsx` 98 (`/ 2`)

   All the justifications hold. `:235` is dead: the multi-line declaration it sits in is never scanned, so it
   suppresses nothing. The 4× and 3 pulse values are design choices that could be motion tokens.

   The linter can be evaded in six ways (finding 4), proven against the real linter run from a scratch root under
   `proofs/04_design/lint-evasion/`.

4. **Undefined CSS variables, and the contrast matrix.** No reference lacks a definition today (script
   `q4-undefined-vars.mts`). Nothing gates it, though. The committed contrast matrix matches what the validator
   produces now: 240 rows, byte-identical (`q4-matrix-fresh.mts`, re-rendered in memory, nothing written to the
   repo). Nothing gates that either.
5. **Are the validator thresholds and the contrast-pair list sound?** The thresholds are sound. The pair list can miss
   a failing pair: any component text colour not named `*.text` is never paired, and I proved a 1.18:1 error text
   passing (finding 2). Smaller gaps:
   - The diverging check hard-codes arms ±1…4.
   - The CVD check reads exactly 10 categorical colours, so an 11th is ignored (finding 6).
   - Categorical, status and data colours are checked on the surface only. That is fine, since charts sit in panels.
6. **Is light/comfortable as the only reference a real hole?** Yes, in two places, both proven (finding 5):
   - the build's theme-versus-density variation guard
   - the `raw-ok` drift guard

   It is not a hole for catalog token existence (mode parity covers it) or for `ResolvedTheme` (typecheck catches
   shape differences). The DESIGN.md front matter holds light values only. That is a limit of the format; dark and hc
   colours are protected by `tokens:validate`, but agents reading DESIGN.md never see them.

7. **The resolver and build code against the rubric.** No file is over 350 lines. The duplication that matters:
   - three adapters mapping the same roles by hand (finding 6; it already drifted on title weight and missed
     `mark.color`)
   - palette sizes hard-coded in the front matter and the validator (finding 6)
   - three typography detectors and two reference regexes (finding 7)
   - typography expectations repeated in `cli.ts` (finding 8)

   Lists that can be derived: the categorical, sequential and diverging ranges in `frontmatter.ts` and `validate.ts`,
   and the tier rule's set selection (finding 3). The shadcn alias list (`build.ts:112-128`) is a deliberate public
   mapping and fine as written. The `COMPONENTS` map in `frontmatter.ts` is a DESIGN.md naming choice, not derivable,
   and its `reference()` walk keeps it honest.

## Not covered

- Whether the CVD simulation in `scripts/tokens/color-math.ts` (Machado 2009) and the CIEDE2000 code are correct
  against reference values. I did not check them.
- The `figma-variables.json` payload's shape against Figma's Variables API.
- The `docs/design-md/` samples (prose and images).
- Correctness of `scripts/design-md/adapter.ts` against `@google/design.md` 0.4.0 beyond reading it.
- Browser-level reproduction (level 5) of finding 1. Level 4 is from a headless Vega render of the exact generated
  config.
