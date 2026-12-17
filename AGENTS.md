# AGENTS.md

Rules for every coding agent in this repo (Codex, Claude Code, Copilot). `CLAUDE.md` points here, so this is the only rules file.

## What this is

<!-- FILL IN: one paragraph on what the system does and for whom. Copy it from docs/decisions.md. -->

See `docs/decisions.md` for the agreed scope.

## Stack

- Node 24 with TypeScript, run directly by Node (no build step); Express for the API (`src/`)
- Cucumber for BDD scenarios (`tests/features/`, steps in `tests/steps/`)
- GitHub Actions runs the type check and the scenarios on every push and pull request, with a line-coverage minimum and a Gitleaks secret scan
<!-- FILL IN: add the database and anything else the project uses. -->

Node runs TypeScript by removing the types, so use only syntax that can be erased: no `enum`, no `namespace`, no parameter properties. `npm run typecheck` enforces this. Import local files with their `.ts` extension.

## How work happens

1. A change that adds or changes behavior starts as an OpenSpec change in `openspec/changes/`. Bug fixes that change no requirement, documentation, and local tooling that the API and its tests don't use (such as the factory loop scripts) don't need one.
2. Write or update the Gherkin scenario first, tagged with its requirement ID (for example `@REQ-001`). Then write the code that makes it pass.
3. Don't edit a scenario just to make a failing test pass. If a scenario looks wrong, stop and say so.
4. Run `npm run typecheck` and `npm test` before saying a task is done, and report the actual results.
5. Work in small batches: one task at a time, each small enough to review in one sitting.
6. Keep `docs/trace-matrix.md` current: requirement → scenario → latest test result.
7. Every commit names the agent that wrote it in an `Agent:` trailer (for example `Agent: Codex`).
8. A pull request is merged only when its CI run is green (the `test` job, including the type check and the line-coverage check, and the `secrets` job, Gitleaks). The owner checks this before merging. Agents never merge; don't lower `COVERAGE_MINIMUM` to make a check pass. Any change to `.gitleaks.toml` or `.gitleaksignore` needs owner review.
9. Every OpenSpec proposal has an "Operational concerns" section covering metrics, alerts, performance and scalability. For each, it says whether the change needs it and why; when it is needed, it gives a measurable target (such as a p95 latency, a request rate, an alert condition or a metric name) and a task that verifies it. The owner confirms which are needed before any code, and confirms that each needed one was delivered before the merge.
10. When `docs/architecture.md` has a "Principles" section or `docs/adr/` holds decision records, follow them. Every OpenSpec proposal then has an "Architecture fit" section that says the change follows them, or names each departure and why it is needed, and a departure needs the owner's approval and a new decision record. Neither is required: until a project has principles or records, this rule does not apply.

## Out of scope

<!-- FILL IN: what this project will not do. -->

## Commands

```
npm ci
npm run typecheck
npm test
npm run test:coverage
openspec list
```
