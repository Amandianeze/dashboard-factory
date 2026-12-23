# Dashboard Factory — Overview

## What "spec-first dashboards" means

In most apps, building a new dashboard means writing a brand-new web page by hand: laying out
cards, wiring up filters, picking chart colors, formatting numbers, and testing every chart from
scratch.

In **Dashboard Factory**, a dashboard is **not** a hand-built page. It is a single **YAML file** (a
plain, readable text file listing settings) stored in `dashboards/`. That file — called a **spec** —
describes everything about the dashboard:

- **What data it reads** and which columns exist (dates, categories, numbers).
- **What filters sit at the top**, and which panels each filter affects.
- **How the page is arranged**, row by row, on a 12-column grid.
- **What each panel shows**: a single headline number, a sortable table, or a chart — and which
  chart tool draws it.

When you open the app, it reads those YAML files, checks every one for mistakes, and turns each
valid file into a complete dashboard page automatically. Every dashboard gets the same clean
styling, light / dark / high-contrast themes, keyboard-friendly controls, and a built-in **Table**
button on every chart that has data, so anyone (including screen-reader users) can read the
numbers behind the picture: the values the chart drew, or the panel's data rows when the chart
cannot report them.

Because the YAML file is the source of truth, changing a dashboard means editing its description,
never hand-coding a one-off page.

## Who it is for

Dashboard Factory is built for two kinds of users:

1. **Dashboard authors** — analysts, developers, or teams migrating existing Power BI reports who
   want to create or adjust dashboards quickly in one structured file, without worrying about page
   layout code, styling rules, or chart wiring.
2. **AI agents building dashboards from briefs** — coding agents (using Claude Code with this
   repo's built-in rules, tools, and checks) that turn plain-English dashboard requests into
   finished, verified YAML dashboards.

## What the factory does with a brief

A **brief** is a short plain-English request (saved under `briefs/` for automated runs, or typed
directly into `/new-dashboard`). It says who the dashboard is for, what decision it supports, which
data files to use, and what questions it should answer.

When you hand a brief to the factory, it runs a structured assembly line:

1. **Draft the dashboard file.** It turns each question from the brief into a panel in a new YAML
   file, picking the simplest visual that answers the question — headline numbers and tables first,
   standard charts next, and custom charts only when nothing simpler fits.
2. **Build missing chart pieces (only if needed).** If a brief genuinely needs a custom chart that
   the app does not already have, a builder step adds that reusable chart piece and tests it.
3. **Check everything automatically.** Right after the agent edits a file with its edit tools, the
   factory formats it (for the file types the formatter handles) and runs the checks that fit that
   file's location and type. Before the job can finish, the factory runs the full check suite
   (checking the YAML file, data columns,
   colors and contrast, component docs, and automated browser tests) and renders every panel in a
   real browser to take screenshots and make sure nothing is blank, broken, or cut off.
4. **Review the design.** A review step inspects the YAML file and the rendered screenshots like a
   visualization designer — checking chart choices, titles, number formatting, layout balance, and
   readability — and applies important fixes before re-checking.
5. **Save proof (in automated runs).** When the factory runs unattended on a saved brief, an
   independent grader checks the final dashboard after the agent stops and saves a folder of proof:
   pass/fail results, screenshots, cost, turn count, and a log of any chart errors along the way.
   In a factory run the agent is not allowed to push. When a person starts the GitHub workflow
   with `open_pr` turned on, the workflow pushes a branch and opens a draft pull request from the
   first passing run of each brief, for a human to inspect.

## What works today vs. what is not built yet

**Working today:**

- **Two example dashboards** (`revenue-overview` and `sp500-today`) powered by saved sample data
  files, plus a **Foundations** page showing every color, font size, and spacing rule across light,
  dark, and high-contrast themes.
- **Interactive filtering and chart brushing**, where dragging across a time chart narrows the
  panels that the spec names as its targets (paired with keyboard-accessible From/To boxes in the
  filter bar).
- **A Power BI importer** that converts Power BI Project pages into Dashboard Factory YAML files,
  sample data, and an honest report of what mapped cleanly, what was approximated, and what was
  skipped.
- **An automated factory runner** with five sample briefs ready to run locally or on demand on
  GitHub.

**Not built yet (on the roadmap):**

- **OpenMetadata data catalog, live open-source backends & dual-catalog assembly (Factory Phase 3):**
  connecting dashboards to live open-source data sources (**SQLite**, **DuckDB**, **PostgreSQL**,
  and **GraphQL**) via an **OpenMetadata** data catalog is not built yet; dashboards currently read
  saved sample data files. In Phase 3, the factory will read schemas, joins, lineage, and business
  terms from OpenMetadata to build its own semantic model (either an open-source **Apache Ossie**
  model or a **Power BI Semantic Model** — convertible across BI tools without Fabric lock-in), and
  then connect that model to **Storybook** to assemble the frontend via a YAML dashboard spec. It
  will also interoperate smoothly with **Power BI**, **Fabric Apps**, and **Rayfin CLI** when teams
  want Fabric hosting or Power BI integration.
- **Host app theming (Design System Phase 7):** letting an outer host application (such as a
  **Fabric App** built with **Rayfin CLI** or an internal portal) automatically restyle the
  dashboard's chrome is not built yet.
- **Clicking chart bars to filter, and brushing on scatter plots (Interactions v2):** dragging to
  filter currently works on time/number axes of standard charts only.
- **Measured chart-tool benchmarks (Factory Phase 4 in progress):** the automated runner and
  reporting tools are built, while the first batch of real benchmark runs (used to compare error
  rates across chart tools) has not been run yet.

## Where to go next

- Want to see how the pieces fit together under the hood? Read [`architecture.md`](architecture.md).
- Looking for a directory map, commands, generated files, or agent setup? Read
  [`reference.md`](reference.md).
