# ADR-006: Open-source backend sources, OpenMetadata data catalog, Apache Ossie semantic portability, and Power BI / Fabric synergies

- **Status:** Proposed (2026-12-23; implemented in Factory Phase 3 after Tier 0 / Phase 4 gates)
- **Deciders:** project owner
- **References:**
  [Factory Phase 3 design](../factory/phase-3.md) ·
  [Power BI importer LLD](../powerbi-importer/lld.md) ·
  [ADR-002: Chart authoring layer](ADR-002-chart-authoring-layer.md) ·
  [ADR-004: Catalog distribution](ADR-004-catalog-distribution.md) ·
  [Dashboard schema](../../src/spec/schema.ts) ·
  [OpenMetadata](https://open-metadata.org/) ·
  [Apache Ossie (incubating)](https://ossie.apache.org/) ·
  [Rayfin CLI / Microsoft Fabric Apps](https://github.com/microsoft/rayfin)

## Context

Dashboard Factory currently runs on static JSON fixtures (`source: 'fixture'`), with `source: 'api'`
reserved in `src/spec/schema.ts` for Factory Phase 3. As the factory moves to live analytical data,
three goals need to work together:

1. **Automated, catalog-driven end-to-end assembly (Data Catalog ↔ UI Catalog).** On the frontend,
   the factory already relies on `catalog.json` so agents know which UI/visualization components
   exist and how to assemble them into a YAML spec. The **Storybook** MCP endpoint
   (`http://localhost:6006/mcp`) is available while Storybook runs, but no step of today's authoring
   pipeline requires it; using it in the pipeline is part of this proposal.
   The backend needs a symmetric **Data Catalog** (**OpenMetadata**) so the factory can inspect
   real schemas, relationships, lineage, data quality, and business glossary terms, synthesize its
   own semantic model (open-source or Power BI), and then pair that semantic model with Storybook
   to build the frontend via spec.
2. **Deep synergy with Power BI and the Microsoft Fabric developer ecosystem.** Many target teams
   are heavy Power BI users and see strong overlap across **Power BI**, **Power BI Semantic Models**
   (`.pbip`/TMDL), **Fabric Apps**, and **Rayfin CLI** (Microsoft's open-source code-first CLI/BaaS
   framework for deploying TypeScript web apps into Fabric workspaces with live semantic model
   access, DAX queries, and Row-Level Security).
3. **No ecosystem lock-in at the data or semantic layer.** Adopting Fabric Apps or Power BI as the
   _only_ backend would couple Dashboard Factory to OneLake and proprietary Fabric infrastructure.
   The factory's underlying data backend must remain open-source, self-hostable, and portable, and
   its semantic definitions must be convertible to Power BI Semantic Models and other BI platforms
   without rewriting business logic.

## Decision

1. **OpenMetadata as the Data Catalog for backend discovery & semantic synthesis.**
   **OpenMetadata** (queried via its built-in MCP server at `{OMURL}/mcp` and REST API) serves as
   the factory's metadata plane across all connected databases, APIs, and BI assets:
   - Catalogs tables, columns, primary/foreign keys, column profiles, data quality assertions,
     lineage, owners, sensitivity tags, and business glossary terms across **SQLite**, **DuckDB**,
     **PostgreSQL**, **GraphQL**, and **Power BI** services.
   - Gives factory agents structured knowledge of _how to connect_ and _what the data means_ so the
     factory can automatically build its own backend semantic model — either an **open-source
     semantic model** (Apache Ossie backed by SQLite, DuckDB, PostgreSQL, or GraphQL) or a
     **Power BI Semantic Model** (`.pbip`/TMDL) — rather than guessing joins or hand-wiring SQL.

2. **Open-source backend adapters as first-class `source: 'api'` targets.**
   The Phase 3 backend service translates the canonical `DatasetQuery` IR
   ([`docs/factory/phase-3.md`](../factory/phase-3.md) §2.2) across four first-class open-source
   backend sources — none of which depend on Microsoft Fabric or proprietary cloud warehouses:
   - **SQLite** — embedded, single-file relational backend for local dev, edge/desktop deployments,
     and lightweight operational datasets.
   - **DuckDB** — embedded analytical SQL engine for fast OLAP aggregations, Parquet/CSV/Iceberg
     scans, and local/CI parity with analytical pushdown queries.
   - **PostgreSQL** — multi-user relational/analytical production database with mature SQL,
     indexing, views, and role-based access control.
   - **GraphQL** — schema-typed API gateway for federated microservices, existing application APIs,
     and operational backends that do not expose direct SQL.

3. **Apache Ossie as the vendor-neutral semantic interchange layer.**
   Semantic models built by the factory (datasets, relationships, dimensions, measures, grains, and
   format metadata) are authored and versioned in **Apache Ossie** (incubating — formerly Open
   Semantic Interchange / OSI) YAML/JSON rather than locked to a single BI vendor's format.
   - Any of the open-source backends (SQLite, DuckDB, PostgreSQL, GraphQL) can back an Apache Ossie
     semantic model.
   - Bidirectional converters (`apache/ossie-converters`) transform between Apache Ossie models and
     **Power BI Semantic Models** (`.pbip`/TMDL) as well as other Ossie-compliant BI semantic
     models (e.g., Snowflake Semantic Views, Fabric Semantic Views, and other open BI layers).
   - The Phase 3 Metric Catalog MCP server (`scripts/mcp/metrics.ts`) exposes the synthesized Apache
     Ossie semantic catalog alongside OpenMetadata lineage/glossary context.

4. **Semantic Model → Storybook → YAML Spec frontend assembly (Dual-Catalog Loop).**
   Once the factory builds or selects a semantic model (open-source Apache Ossie or Power BI), it
   connects that semantic model's measures, dimensions, temporal grains, polarity, and format
   tokens to **Storybook** (`http://localhost:6006/mcp` + `catalog.json`):
   - Storybook tells the factory which built organisms (`kpi-card`, `data-table`, `chart-panel`),
     D3 catalog charts, props contracts, and design tokens exist.
   - The factory maps each semantic question to a panel and emits a validated
     `dashboards/<id>.dashboard.yaml` spec, verified through `npm run verify` and Playwright visual
     tests.

5. **Power BI, Fabric Apps, and Rayfin CLI as optional integration & delivery targets — never a
   mandatory backend dependency.**
   - **Power BI & Power BI Semantic Models:**
     - _Inbound:_ The existing `.pbip` (PBIR v2.0.0 + TMDL) importer (`npm run import:powerbi`)
       migrates report layouts and visuals into Dashboard Factory YAML specs, while Phase 3 upgrades
       TMDL semantic extraction to target Apache Ossie models and named semantic measures.
     - _Outbound / synthesis:_ From OpenMetadata schemas and glossary terms, the factory can build
       an open-source Apache Ossie semantic model and convert/emit it to a **Power BI Semantic
       Model** (`.pbip`/TMDL, optionally via `apache/ossie-converters` or the Power BI Authoring MCP server) or
       Fabric Semantic View so Power BI Desktop and Copilot consume identical metric definitions.
     - _Optional live connector:_ When an organization already governs data in Power BI, an
       optional Power BI Semantic Model adapter can sit alongside the open-source adapters behind
       the same `source: 'api'` / `DatasetQuery` contract (preserving RLS and Entra ID auth via
       Phase 3 `auth: 'bearer'`).
   - **Fabric Apps & Rayfin CLI:**
     - Dashboard Factory shares a code-first, agent-driven philosophy with **Fabric Apps** built
       with **Rayfin CLI**.
     - Teams deploying inside Microsoft Fabric can host Dashboard Factory views inside a
       Rayfin-scaffolded Fabric App (`npx rayfin up`). Installing `@factory/*` npm packages there
       needs the package split that [ADR-004](ADR-004-catalog-distribution.md) defers until a
       second app exists; there is no distribution channel today. Either way pairs Design System Phase 7 host
       theming (`useHostTheme()`) and host bearer-token injection (`getAuthHeaders`) with either
       open-source backends or Power BI Semantic Models.
     - Outside Fabric, the exact same YAML dashboard specs, catalog components, OpenMetadata
       catalog, Apache Ossie semantic models, and SQLite / DuckDB / PostgreSQL / GraphQL backends
       run completely standalone with zero Fabric dependency.

```mermaid
flowchart LR
  subgraph OpenBackends["1. Open-Source Data Sources (No Fabric Lock-In)"]
    SQLite["SQLite"]
    DuckDB["DuckDB"]
    Postgres["PostgreSQL"]
    GraphQL["GraphQL"]
  end

  subgraph DataCatalog["2. Data Catalog"]
    OM["OpenMetadata (Schemas, Lineage, Glossary, MCP)"]
  end

  subgraph SemanticFactory["3. Factory Semantic Model Synthesis"]
    Ossie["Apache Ossie (Open-Source Semantic Model)"]
    PBIModel["Power BI Semantic Model (.pbip / TMDL)"]
    OtherBI["Other BI Semantic Models"]
    API["Factory Query API (DatasetQuery + Metrics MCP)"]
  end

  subgraph UiCatalog["4. UI & Viz Catalog"]
    SB["Storybook MCP + catalog.json"]
  end

  subgraph Frontend["5. Spec-Driven Frontend & Hosting"]
    Specs["dashboards/*.dashboard.yaml (Standalone App)"]
    FabricRayfin["Optional: Fabric Apps + Rayfin CLI (useHostTheme)"]
  end

  SQLite --> OM
  DuckDB --> OM
  Postgres --> OM
  GraphQL --> OM
  PBIModel -.->|"Cataloged assets"| OM

  OM -->|"Discover schemas, joins & glossary"| Ossie
  OM -->|"Synthesize / sync TMDL"| PBIModel
  Ossie <-->|"apache/ossie-converters"| PBIModel
  Ossie <-->|"apache/ossie-converters"| OtherBI

  SQLite --> API
  DuckDB --> API
  Postgres --> API
  GraphQL --> API
  Ossie --> API
  PBIModel -.->|"Optional live DAX / RLS adapter"| API

  Ossie -->|"Measures, grains & formats"| Specs
  PBIModel -.->|"Imported PBIR / semantic bindings"| Specs
  SB -->|"Components, renderers & tokens"| Specs
  API --> Specs
  Specs -.->|"Embed / deploy"| FabricRayfin
```

## Consequences

- **Symmetric two-catalog factory:** **OpenMetadata** governs data discovery, lineage, and
  semantics on the backend, while **Storybook** (`catalog.json` + MCP) governs components,
  renderers, and design tokens on the frontend — eliminating guesswork on both sides of the YAML
  spec.
- **Zero vendor lock-in at the data tier:** Every Dashboard Factory capability works end-to-end on
  open-source infrastructure (OpenMetadata + SQLite / DuckDB / PostgreSQL / GraphQL + Apache Ossie).
  Teams are never forced onto OneLake or Fabric capacity to run dashboards.
- **Portable semantic models:** Building business metrics in Apache Ossie lets the factory target
  either an open-source backend or a **Power BI Semantic Model** (and convert to other BI semantic
  models) from the same OpenMetadata source definitions.
- **Clean boundary with Fabric Apps / Rayfin CLI:** Dashboard Factory treats Fabric Apps and Rayfin
  CLI as a high-synergy _hosting and Power BI integration channel_ (leveraging Entra ID, RLS, and
  Fabric workspace distribution), not as the source of truth for storage or semantics.
- **Honest portability limits:** Platform-specific Power BI constructs that Apache Ossie does not
  represent natively (advanced DAX time intelligence, calculation groups, custom RLS expressions,
  visual-level hacks) must remain explicitly flagged during conversion rather than silently dropped
  or approximated.
- **Deferred implementation:** Per [`docs/factory/phase-3.md`](../factory/phase-3.md) §1, OpenMetadata
  ingestion/MCP wiring, backend adapters, Apache Ossie converters, and Power BI / Rayfin integration
  code remain deferred until Tier 0, Phase 4 calibration runs, and the Phase 3 package LLD gates are
  complete.
