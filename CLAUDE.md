Agent rules: see AGENTS.md.

# Dashboard Factory

Spec-first dashboards. Every dashboard is a YAML spec in `dashboards/` validated by a Zod schema;
the React app renders specs with Vega-Lite, Flint, D3 or Plotly. **The spec is the source of truth.**
Never build a dashboard by hand-writing a page; write or change its spec.

## Commands

| Command                                     | What it does                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm run dev`                              | Vite dev server (index lists every dashboard; `#/d/<id>` opens one)                            |
| `pnpm run verify`                           | typecheck, lint, no-raw-values, tokens, specs, unit tests ("done")                             |
| `pnpm run spec:validate [file]`             | Schema, cross-refs, catalog props, every fixture row, VL + Flint checks                        |
| `pnpm run test:e2e`                         | Builds, renders every dashboard in Chromium, per-panel screenshots                             |
| `pnpm run new:dashboard <id> "<Title>"`     | Scaffold a new spec (always use this; never start from a blank)                                |
| `pnpm run import:powerbi <pbip>`            | Convert a Power BI `.pbip` (PBIR v2 + TMDL) page into a spec + import report                   |
| `pnpm run factory:run <brief>`              | Headless `/new-dashboard` run of `briefs/<id>.brief.md`, graded; evidence → `factory-runs/`    |
| `pnpm run factory:check` / `factory:report` | Validate briefs (in `verify`) / per-brief cost and per-renderer tables from runs               |
| `pnpm run factory:collect`                  | Download past `factory.yml` dispatches' evidence to `factory-runs/collected/` (`gh`)           |
| `pnpm run eval [spec\|run-dir]`             | Rubric grader (`docs/factory/eval.md`): golden cases in `evals/` (in `verify`), or grade specs |
| `pnpm run spec:schema`                      | Regenerate `dashboards/dashboard.schema.json` after schema changes                             |
| `pnpm run catalog:build [--check]`          | LLD front matter → `catalog.json`, panel `kind` enum, taxonomy tables                          |
| `pnpm run lld:check`                        | LLD front matter (tokens, files, ADRs) and template sections, all items                        |
| `pnpm run storybook` / `storybook:build`    | Storybook 10 on :6006 (MCP at `/mcp`) / static build in `storybook-static/`                    |
| `pnpm run test:stories`                     | Every story as a browser test: renders, play function, axe (in `verify`)                       |
| `pnpm run data:fixtures`                    | Regenerate deterministic fixture data in `public/data/`                                        |
| `pnpm run data:profile [spec\|json]`        | Check every fixture row against declared/inferred types, distincts, partial periods            |
| `pnpm run panel:render <dash> [panels]`     | Render panels in Chromium (`--all`, `--theme`, `--viewport`, `--range`, `--brush`)             |
| `pnpm run tokens:build [--check]`           | DTCG `tokens/` → `src/theme/generated/` (CSS vars, themes, engines)                            |
| `pnpm run tokens:validate`                  | Contrast, CVD separability, ramps, references; writes contrast matrix                          |
| `pnpm run lint:no-raw-values`               | Fail on colours/lengths outside `src/theme/` (`raw-ok:` to justify)                            |
| `pnpm run design:build` / `design:check`    | DESIGN.md front matter from tokens / fresh + DTCG round-trip                                   |
| `pnpm run design:lint` / `design:diff`      | @google/design.md lint + section order / regressions vs `master`                               |
| `pnpm run design:taste "Do …"`              | Add a reviewed rule to Do's and Don'ts on a taste/* branch, for a PR                           |

## Architecture

    dashboards/*.dashboard.yaml   ← specs (source of truth)
    src/spec/schema.ts            ← Zod schema + cross-reference checks (the contract)
    src/spec/validate.ts          ← schema + D3 chart props validation, YAML parsing (run by Vite at build time)
    src/spec/runtime.ts           ← what the browser needs of the contract (no Zod in the bundle)
    docs/lld/<id>.md              ← catalog items: front matter is the contract; body per _template.md
    docs/lld/<id>.props.ts        ← the item's props interface (components import it)
    docs/adr/                     ← ADR-001 tokens · 002 chart layer · 003 primitives/icons · 004 distribution · 005 versioning · 006 backend/semantic
    catalog.json                  ← generated: every catalog item (agents read this before building)
    src/components/{ui,panels}/   ← catalog components (Base UI + cva; Tailwind utilities over token vars; no shadcn)
    src/stories/<level>/<id>.stories.tsx ← one story file per built item (CSF Factories); coverage-checked
    docs/taxonomy.md              ← UI ladder × BI ladder, panel kinds, gap and deprecation lists
    src/components/d3/charts.ts   ← D3 chart contracts (props schema, field props), no React, not in the bundle
    src/components/d3/chartRows.ts← the rows each D3 chart draws (chartData), no Zod
    src/components/d3/registry.tsx← chart name → React component (TS enforces completeness)
    src/renderers/                ← PanelRenderer switch; one adapter per renderer
    DESIGN.md                     ← design contract: generated front matter + curated prose
    tokens/**/*.tokens.json       ← design tokens (DTCG): primitive → semantic → component (ADR-001)
    scripts/tokens/               ← resolver, validators, build, engine adapters (VL/Flint/Plotly)
    src/theme/generated/          ← generated: tokens.css, themes.ts, engines.ts (never edit)
    src/prerender/                ← first screen made at build time (vite.config.ts prerender()); shown until live data is here
    src/theme/ThemeProvider.tsx   ← active theme/density (?theme=dark|hc, system preference)
    src/data/transforms.ts        ← pure filter/aggregate helpers (unit-tested)
    scripts/                      ← deterministic codegen + validation (no model judgment)
    briefs/<id>.brief.md          ← factory requests; scripts/factory/ runs and grades them headlessly

## Choosing a renderer (in this order)

1. **kpi** for single numbers (`comparison` adds the change against another field); **table** for
   exact values people look up.
2. **vega-lite** for anything the grammar expresses: line, bar, area, scatter, heatmap.
   Default choice. Specs omit `data`, `width`, `height`; the runtime injects them.
3. **flint** for forms in Flint's chart catalog that are long or fiddly in Vega-Lite (calendar
   heatmap, bullet, waterfall, bump, slope, ridgeline, …). Compiles to Vega-Lite; formats come
   from the dataset's `semantics`. Read the `flint` skill's known limits first.
4. **d3** only for bespoke visuals Vega-Lite and Flint can't express. Must be a catalog component.
   Adding one = catalog entry (propsSchema + fieldProps) + chartData in `chartRows.ts` + component + registry entry + test.
5. **plotly** only for scientific/interactive needs (zoom/pan on dense scatter). Limited to the
   basic bundle (`scatter`, `bar`); asking for more trace types is an architecture decision.

## Rules

- Read `DESIGN.md` before any UI or chart work; it is the design contract (values, rationale,
  Do's and Don'ts). Its front matter is generated: change `tokens/`, then `pnpm run design:build`.
  Do's and Don'ts change only via `pnpm run design:taste` and a PR (a hook blocks direct edits).
- Look before you build: check `catalog.json` before creating any component or panel type. A
  panel's `kind` must be a built organism there; a new item needs an LLD and an approval gate.
- Components style with Tailwind utilities that reference token variables only
  (`bg-(--button-primary-bg)`, `[font:var(--x-typography-font)]`); Tailwind's default theme is not
  loaded, so `p-3`, `text-sm` and even `m-0` or `top-0` generate nothing (write `m-[0]`, `top-[0]`). Put `tabular-nums!` (important) next to a font
  shorthand: the shorthand resets `font-variant-numeric`.
- A built catalog item needs an LLD and a story; `catalog:build` fails otherwise.
- Every field a panel references must be declared in its dataset's `fields`. Validation enforces it.
- Quote every d3-format string in YAML (`format: '$,.0f'`): commas split flow mappings.
- Prefer block-style YAML for nested Vega-Lite specs; Prettier mangles long flow mappings.
- No hard-coded colors, fonts or spacing outside `src/theme/`. Use CSS variables from
  `src/theme/generated/tokens.css` or `useTheme().tokens`; add a token in `tokens/` if one is
  missing. Semantic and component tokens only reference other tokens; a rebrand edits primitives.
- D3 pattern: React renders the SVG; D3 only computes (scales, formats, layouts). No `d3.select`
  DOM mutation inside React components (lint fails on it).
- Keep `src/data/transforms.ts` and `*Figure.ts` / `*Spec.ts` builders pure and unit-tested.
- Scripts locate the repo with `ROOT` from `scripts/lib/root.ts`, never `process.cwd()` (lint fails on it).
- Never edit generated files (`dashboard.schema.json`, `public/data/*`, `src/theme/generated/*`,
  `catalog.json`, `src/spec/generated/*`, `public/favicon.svg`, `docs/tokens/contrast-matrix.md`,
  screenshot baselines, `dist/`).
  A hook blocks it and names the right command.
- Never weaken a test, the schema, or a validation rule to make checks pass. Fix the cause.
- No `eslint-disable` comments: `noInlineConfig` makes them inert and `pnpm run lint` fails on them. Fix the code.
- A task is done when `pnpm run verify` passes. For visual changes also run `pnpm run test:e2e`
  and look at the panel screenshots; update baselines only for intended changes.

## Harness

- Hooks (`.claude/settings.json`): after each `Edit`, `MultiEdit` or `Write`, the file is formatted
  (the file types Prettier handles) and gets the lint, type, LLD, token and spec checks that fit its
  path and type; finishing (and mutating subagents `spec-author` / `chart-builder`)
  is blocked while `pnpm run verify` fails; generated paths are write-protected.
- Subagents (`.claude/agents/`): `spec-author` (brief → spec), `chart-builder` (implements panels
  and D3 components), `design-reviewer` (chart choice, tokens, layout), `verifier` (runs everything,
  inspects screenshots, reports). `spec-author` and `verifier` pin `model: sonnet`; `chart-builder`
  and `design-reviewer` use `model: inherit` (following `factory:run --model`), and `run.json` /
  `factory:report` record `agentModels` provenance.
- Skills (`.claude/skills/`): `dashboard-spec`, `vega-lite`, `flint`, `d3-react`, `plotly` (how to write);
  `chart-choice` (what to build); `debug-panel`, `visual-baselines` (when it breaks);
  `datasets-and-fixtures`, `render-performance` (data); `powerbi-import` (PBIP/PBIX migration);
  `harness-maintenance` (changing `.claude/`).
  Third-party (Emil Kowalski, MIT; see `.claude/skills/THIRD_PARTY.md`): motion and polish
  (`emil-design-eng`, `review-animations`, `improve-animations`, …), `pick-ui-library`, `break-ui`.
  Project rules, `DESIGN.md` and the ADRs override them.
- Commands: `/new-dashboard <brief>`, `/add-panel <dashboard-id> <what>`, `/import-template <pbip|pbix>`,
  `/verify`, `/catalog [need]`.
- MCP (`.mcp.json`): Playwright (look at the running app), Context7 (current library docs),
  Storybook (components and stories, needs `pnpm run storybook`).
  claude.ai connectors and plugin MCP servers are off in this repository (`.claude/settings.json`);
  after you install a plugin, add its server to `deniedMcpServers`.

## Roadmap (not built yet)

- Design system Phase 7: `theme` pack & `useHostTheme()` host theming (e.g. Fabric Apps via Rayfin CLI / portals), and ADR-002 engine
  error-rate telemetry (needs Factory Phase 4 runs). Interactions v2: Plotly brush sources and
  point (click-to-pick) selections. (Phases 0–6, Gate 5a chart text alternatives, the Power BI
  importer, the P2 catalog gaps, and brush → filter v1 (`docs/interactions/lld.md`) are complete.)
- Factory Phase 3 (`docs/factory/phase-3.md`, `ADR-006`): **OpenMetadata** data catalog (MCP/REST)
  for backend discovery & semantic synthesis (open-source Apache Ossie over SQLite, DuckDB,
  PostgreSQL, or GraphQL, or Power BI Semantic Models via `apache/ossie-converters`, no Fabric
  lock-in) paired with **Storybook** (`catalog.json` / MCP) to assemble the frontend via YAML spec;
  typed `source: api` datasets, optional Power BI / Fabric Apps / Rayfin CLI synergies, and local
  metric catalog over MCP.
- Factory Phase 4 (in progress, `docs/factory/phase-4.md`): briefs, `factory:run`, telemetry and
  the manual `factory.yml` workflow (with `repeat`) and `factory:collect` are built; first real
  runs, then the ADR-002 revisit at about 10 runs per brief.
