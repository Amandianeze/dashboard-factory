# ADR-004: Catalog distribution (registry, npm packages, or both)

- **Status:** Accepted (Gate 4, 2026-11-21); decision 1 reversed by the 2026-12-23 amendment
  (shadcn registry removed)
- **Deciders:** project owner, design-systems agent
- **References:**
  [shadcn registry: namespaces](https://github.com/shadcn-ui/ui/blob/shadcn@4.21.0/apps/v4/content/docs/registry/namespace.mdx) ·
  [shadcn registry: getting started](https://github.com/shadcn-ui/ui/blob/shadcn@4.21.0/apps/v4/content/docs/registry/getting-started.mdx) ·
  [components.json `registries`](<https://github.com/shadcn-ui/ui/blob/shadcn@4.21.0/apps/v4/content/docs/(root)/components-json.mdx>) ·
  [shadcn changelog, July 2026 (`registry:base`)](https://github.com/shadcn-ui/ui/blob/shadcn@4.21.0/apps/v4/content/docs/changelog/2026-07-base-ui-default.mdx) ·
  Gate 0 decision 3 (slim scope, no package split until a second app)

## Context

The brief describes two channels: a namespaced shadcn registry (`npx shadcn add @factory/<item>`,
copy-in code you own) and npm packages (`@factory/tokens`, `ui`, `panels`, `format`, `react`).
At Gate 0 we decided not to split into packages until a second app consumes the system. There is
one app today.

## Decision

1. **Registry first, packages later.** Every catalog item ships as a shadcn registry item under the
   `@factory` namespace, built with `shadcn build` from `registry/registry.json` into `public/r/`
   (Phase 5). Consumers add `"@factory": "<host>/r/{name}.json"` to `components.json` `registries`.
   The registry includes a `registry:base` config pinning Base UI (ADR-003), because items without
   one init as Base UI only by today's default.
2. **Item types:** atoms and molecules → `registry:ui`; organisms and templates → `registry:block`;
   themes → `registry:theme` (from the generated tokens); the format module and helpers →
   `registry:lib`. The LLD's `registryItem` is always `@factory/<id>`.
3. **`package` in each LLD is a boundary, not a package yet.** It records where the item will live
   when we split (`@factory/ui` for product UI, `@factory/panels` for analytics organisms,
   `@factory/format` for formatting). The split happens when the second app arrives, as its own
   ADR. Until then the code stays in `src/`, and imports must not cross a boundary backwards
   (`ui` never imports `panels`; Phase 8 adds a lint rule).
4. **Packs consume the registry.** Phase 7's `theme` pack applies a token theme and installs
   registry items with `shadcn add @factory/…`, so a pack never vendors component code itself.

## Consequences

- Copy-in means consumers own their copy and can drift. The catalog marks items with the registry
  version they came from (Phase 5), and the Advisor review (Phase 7) flags stale copies.
- Analytics organisms (KPI card, chart panel) depend on the spec runtime (`PanelSpec`, renderers).
  As registry blocks they carry those files as dependencies. That is the main argument for moving
  `panels` to npm first when a second app appears.
- No npm publishing pipeline is needed yet; `npm publish` stays denied in `.claude/settings.json`.

## Amendment, Phase 5 (2026-11-22): accepted (Gate 5a, 2026-11-22)

- **`registry:base` is not built.** The shadcn docs consulted don't show which config key pins
  Base UI. Until they do, consumers get Base UI only because it is shadcn's current default,
  which is the risk decision 1 named.

## Amendment (2026-12-23): the shadcn registry is removed; packages when a second app arrives

- **Status of decision 1:** reversed. The `@factory` shadcn registry, `registry/registry.json`,
  `scripts/registry/`, `components.json`, the `registry:build` step in `verify`, the `shadcn`
  dev dependency and the `shadcn` MCP server are deleted. Decisions 2 and 4 go with it. Decision 3
  stands: `package` in each LLD is still the boundary for the future split.
- **Why:**
  1. No one consumes the registry. There is still one app.
  2. The December 2026 review (finding 3) showed an install breaks the consumer: React moves to
     `devDependencies`, version ranges are replaced by pins, and `panel-frame` ships 51 files with
     the chart engines.
  3. The components never used shadcn at runtime. They are Base UI + `cva` + Tailwind utilities
     over token variables (ADR-003), so the registry was packaging only.
  4. `catalog.json` and the Storybook MCP already tell agents what exists. A second catalog and a
     second MCP server were duplicate surface.
- **What replaces it:** nothing today. When a second app arrives (for example a Fabric App
  scaffolded with Rayfin CLI, ADR-006), split into npm packages (`@factory/tokens`, `@factory/ui`,
  `@factory/panels`) with React as a peer dependency, as its own ADR. Phase 7's `theme` pack will
  install those packages instead of running `shadcn add`.
- **Effects on other records:**
  - ADR-001: `tokens.css` no longer emits the shadcn variable aliases (`--background`, `--primary`,
    `--chart-1`, …). No component read them.
  - ADR-003: Base UI and Lucide stand. "Under shadcn" no longer applies; components are owned code.
  - ADR-005: a `stable` or `beta` item needs an LLD, a story and tests. The registry item
    requirement is dropped, and the LLD front matter field `registryItem` is removed.
  - Gate 5 coverage (`catalog:build`) checks the story only.
