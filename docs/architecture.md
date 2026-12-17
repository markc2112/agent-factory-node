# Architecture

An empty Express API in TypeScript, ready for the first requirement. It has one endpoint, `GET /health`, which proves the pipeline works from request to CI.

```mermaid
flowchart LR
  Client -->|GET /health| App["createApp() in src/app.ts"]
  Server["src/server.ts"] -->|listens on PORT| App
  Specs["Cucumber scenarios<br/>tests/features/"] -->|steps start the app<br/>on a free port| App
```

## Principles

<!-- FILL IN: the rules every change must follow, each specific enough to check, with a link to its decision record in docs/adr/. Changes are checked against this section (AGENTS.md rule 10). For example:
- Event sourcing: domain state whose history matters (audit-relevant changes, anything we need to replay) is stored as events in the event store; reference data and caches stay in ordinary tables. See docs/adr/0001-....
- Domain-driven design: one bounded context per module; aggregates change state only through their own methods; the domain layer imports no infrastructure (database, HTTP, event store client); names follow the glossary in docs/glossary.md.
Delete this comment when the section is filled in. -->

## Parts

- **App** (`src/app.ts`): `createApp()` builds the Express app without starting a server, so tests can start it on any port.
- **Server** (`src/server.ts`): starts the app on `PORT` (default 3000). Left out of coverage, because tests never run it.
- **Scenarios** (`tests/features/`, steps in `tests/steps/`): each scenario starts its own server in a `Before` hook and closes it in `After`.

## Rules that are easy to break

- Node runs the TypeScript directly by removing the types, so use only syntax that can be erased: no `enum`, no `namespace`, no parameter properties. `npm run typecheck` catches it.
- Import local files with their `.ts` extension.

The factory's close-out updates this page as requirements are added. Design decisions are recorded in `docs/adr/`.
