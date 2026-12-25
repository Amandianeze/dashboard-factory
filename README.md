# Dashboard Factory

Spec-first dashboards with React, TypeScript, Vite, Vega-Lite, D3 and Plotly, built to be driven
by Claude Code. Phase 1 of the harness/software-factory design.

## Quick start

```bash
pnpm install
pnpm exec playwright install chromium   # once, for browser render tests
pnpm run dev                            # http://localhost:5173 → open "Revenue overview"
pnpm run verify                         # typecheck + lint + spec validation + unit tests
pnpm run test:e2e                       # build, render every dashboard, per-panel screenshot diffs
```

Screenshot baselines are per-OS (`*-chromium-linux.png` ships with the repo for Linux CI). On
macOS, create local `*-darwin.png` baselines one dashboard at a time:
`pnpm exec playwright test -g '(^| )<dashboard-id> renders every panel$' --update-snapshots`. They are
gitignored; compare and update the committed ones in Docker (see the `visual-baselines` skill).
Never run `--update-snapshots` without the `-g` pattern: an unscoped run can create or replace
baselines across the whole suite.
The Linux baselines need Inter: in that container, run
`apt-get update && apt-get install -y fonts-inter` before Playwright, as CI does.

## How it works

1. A dashboard is a YAML file in `dashboards/` (see `revenue-overview.dashboard.yaml`).
2. `src/spec/schema.ts` (Zod) validates it, including cross-references: panels exist and are
   placed, every referenced field is declared, filters target panels on the same dataset, D3 props
   match the component catalog, format strings are valid.
3. `pnpm run spec:validate` also checks fixture data has the declared fields and compiles every
   Vega-Lite panel.
4. Vite validates every spec when it bundles the app, which renders each panel through
   `PanelRenderer` (kpi / vega-lite / d3 / plotly). Vega and Plotly are lazy-loaded chunks.
5. All styling derives from the DTCG tokens in `tokens/` (generated into `src/theme/generated/`).

## Using it with Claude Code

Open the folder in Claude Code. `CLAUDE.md` explains the architecture and rules; the harness lives
in `.claude/`:

| Piece                                        | What it does                                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hooks/guard-paths.mjs` (PreToolUse)         | Blocks edits to generated files and names the right command                                                                                                                           |
| `hooks/post-edit.mjs` (PostToolUse)          | After each `Edit`, `MultiEdit` or `Write`: Prettier (the file types it handles), then ESLint, `tsc`, spec, token and LLD checks by path and type; failures go straight back to Claude |
| `hooks/stop-verify.mjs` (Stop, SubagentStop) | Claude can't finish while `pnpm run verify` fails                                                                                                                                     |
| `agents/spec-author.md`                      | Brief → validated spec                                                                                                                                                                |
| `agents/chart-builder.md`                    | New D3 charts, renderer/schema changes                                                                                                                                                |
| `agents/design-reviewer.md`                  | Chart choice, layout, formatting, honesty review from screenshots                                                                                                                     |
| `agents/verifier.md`                         | Independent PASS/FAIL with screenshot evidence                                                                                                                                        |
| `skills/`                                    | `dashboard-spec`, `vega-lite`, `d3-react`, `plotly` reference                                                                                                                         |
| `commands/`                                  | `/new-dashboard <brief>`, `/add-panel <id> <what>`, `/verify`                                                                                                                         |
| `.mcp.json`                                  | Playwright MCP (look at the running app) and Context7 (current library docs)                                                                                                          |

Try: `/new-dashboard A product-mix dashboard for the merchandising team: which products drive
revenue in each region, and how has the mix shifted week over week?`

## Next phases

- **2 — Design language:** DTCG tokens → custom resolver (ADR-001) → CSS vars, Vega-Lite config, Plotly
  template; chart-grammar rules; cross-panel interactions.
- **3 — Data catalog, backend & semantic portability:** **OpenMetadata** data catalog (MCP/REST)
  so the factory discovers data and synthesizes its own semantic model — either open-source
  (**Apache Ossie** over SQLite, DuckDB, PostgreSQL, or GraphQL) or a **Power BI Semantic Model**
  (bidirectional conversion via `apache/ossie-converters`, no Fabric lock-in) — then connects to
  **Storybook** (`catalog.json` / MCP) to assemble the frontend via YAML spec, plus optional
  Power BI / Fabric Apps / Rayfin CLI integration, typed `source: api` datasets, and metric catalog
  over MCP (`docs/factory/phase-3.md`,
  `docs/adr/ADR-006-open-backend-and-semantic-interoperability.md`).
- **4 — Factory automation:** headless `claude -p` runs in CI from committed briefs, PR per dashboard.
