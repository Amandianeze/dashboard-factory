# Agent rules

Rules for every coding agent in this repository. Project architecture, renderer choice and design
rules are in `CLAUDE.md` and `DESIGN.md`.

## Commands

| Command                           | What it does                                                        |
| --------------------------------- | ------------------------------------------------------------------- |
| `pnpm run dev`                    | Vite dev server on http://localhost:5173                            |
| `pnpm run verify`                 | Typecheck, lint, tokens, specs, unit and story tests ("done")       |
| `pnpm run test:e2e`               | Build, render every dashboard in Chromium, panel screenshots        |
| `pnpm run spec:validate [file]`   | Schema, cross-references, catalog props, every fixture row, checks  |
| `pnpm run eval [spec \| run-dir]` | Rubric grader: golden cases in `evals/` (in verify), or grade specs |

Secrets: run commands that need secrets as `op run --env-file=<file> -- <command>`. Never print,
log or commit a secret.

### Coming in Phase 2

These do not exist yet. Do not run them or refer to them as available:

- `verify-<app>`
- council

## Workflow

1. Read `CLAUDE.md`, then the files the task touches.
2. State the goal, the files you will change and what is out of scope.
3. Make the change.
4. Run `pnpm run verify`. For visual changes, also run `pnpm run test:e2e` and look at the
   screenshots.
5. Report the result with evidence (see Evidence).

## Code rules

- Make the smallest change that solves the task.
- Delete dead code first, before you add code.
- Validate external data at the boundary.
- Use strict TypeScript. No `as any`. No `@ts-ignore`.
- Make operations idempotent: running one twice gives the same result.
- Tests prove user-visible behavior, not mocks.
- Before you use a library API that this repository does not use yet, check Context7.

## Evidence

- Label each claim **measured**, **inferred** or **guess**, and give the command or file path.
- Ask one question at a time.
- Keep assumptions apart from confirmed behavior.

## Stop and ask before

- `git push`
- merge
- deploy
- `git push --force`
- `git reset --hard`
- deleting data
- editing `evals/`
- any message to a customer
