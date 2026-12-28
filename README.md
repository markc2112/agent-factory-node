# Agent factory template

A starting point for building a small Node and TypeScript service with AI coding agents, spec first. Agents write the code; scripts check every claim they make; and a person approves each step, from the plan to the merge.

What you get on day one:

- An empty Express API in TypeScript with a `/health` endpoint, and Cucumber with one smoke scenario
- CI that type-checks, runs the scenarios, enforces a 90% line-coverage minimum and scans for secrets with Gitleaks
- OpenSpec set up for Claude Code, Codex and GitHub Copilot
- `AGENTS.md` with the light-core rules: test-first, run tests before claiming done, small batches, CI green before merge, and a person merges
- The factory loop, which runs one task through implement, test, check and review: `factory-loop.mjs` (Node, any platform) and `factory-loop.ps1` (PowerShell), both driven by `factory.config.json`
- The factory driver, `factory-run.mjs`, which runs a whole OpenSpec change task by task through the loop and stops for your decision at each gate: the plan, each prompt, each result and the pull request, or with `--auto` only for the plan, for problems and for the close-out
- `factory-setup.mjs`, which creates a repository from the template and adds the branch ruleset in one command
- `factory-ci.mjs` and `.github/workflows/factory.yml`, which run the factory from GitHub issues and pull request comments on a self-hosted runner on your own computer (see "Running the factory from GitHub")
- `gxp/`, an optional add-on for FDA-regulated projects
- `manufacturing/`, an optional add-on for manufacturing projects that work to industry standards such as ASTM or ISO 9001

How the pieces fit is in `docs/software-factory.md`.

## The process at a glance

You don't need to remember these steps. Start Claude Code in the project folder and ask **"Where am I in the factory, and what's next?"** The `factory-guide` skill checks the project's state, tells you the next step with its exact command, and does the steps that are Claude's to do.

1. **Grill Me.** Claude questions you one question at a time until the scope is agreed, then writes `docs/decisions.md`: the purpose, the rules, what is out of scope, and numbered requirements (REQ-001, REQ-002, ...).
2. **Plan one requirement.** Ask Claude to propose the next requirement. It uses OpenSpec to write the proposal (including the operational concerns: metrics, alerts, performance and scalability), the design, the requirement with its Gherkin scenarios, and the tasks with their expected test counts. You review and commit it.
3. **Run the driver:** `node factory-run.mjs --change <name>`. Add `--auto` to stop only for the plan, for problems and for the close-out.
   - **Plan (gate 1):** a second model reviews the plan. You approve it, have an agent fix it and review it again, or stop. You confirm which operational concerns the change needs, then say in your own words what the change does and why.
   - **Each task (gates 2 and 3):** an agent drafts the task's prompt and expected counts, which you approve. One model writes the code; the script itself runs the tests and checks and retries with the failures fed back; another model reviews the result. You commit with a short note (drafted for you to accept, edit or rewrite), or redo the task with guidance. The first task writes the Gherkin scenarios, which fail until the code exists.
   - **Pull request (gate 4):** the driver opens it.
   - **Close-out (gate 5):** when CI passes, you confirm the needed operational concerns were delivered; the driver records the CI result in the trace matrix, adds lessons, decision records and an architecture update, and archives the change, so its spec joins `openspec/specs/`, the description of the system as built.
4. **Merge** when CI is green. Agents never merge.
5. **Repeat** for the next requirement.

## Before you start

Install these once per machine. The commands are for macOS or Linux; each tool's site has the Windows version.

| Tool | Version | Install | Check |
| --- | --- | --- | --- |
| Git | any recent | Comes with the Xcode Command Line Tools on macOS (`xcode-select --install`) | `git --version` |
| Node.js | 24 or later | The installer from [nodejs.org](https://nodejs.org) (LTS) | `node -v` |
| OpenSpec | latest | `npm install -g @fission-ai/openspec@latest` (needs Node 22.12 or later) | `openspec --version` |
| Codex CLI | latest | `npm install -g @openai/codex` | `codex --version` |
| Claude Code | latest | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude --version` |
| GitHub CLI | latest | The installer from [the releases page](https://github.com/cli/cli/releases/latest) or your package manager. Optional: the website does the same jobs. | `gh --version` |

Then sign in once to each agent and to GitHub: run `codex`, then `claude`, then `gh auth login`.

Accounts: Codex needs a ChatGPT plan or an OpenAI API key, and Claude Code needs a paid Claude plan or an Anthropic API key.

### Known problems

- **Old Node on an Intel Mac.** Homebrew no longer supports Intel Macs and may try to build Node from source and fail. Remove the Homebrew copy (`brew uninstall node`) and use the installer from nodejs.org.
- **`claude` not found after installing.** The installer puts Claude Code in `~/.local/bin`. Add it to your path: `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc`.
- **npm offers an upgrade to version 12.** Keep the npm that comes with Node. Claude Code's install guide lists a known problem with npm 12.
- **macOS blocks the GitHub CLI installer.** Check the file against the `checksums.txt` file on the same release (`shasum -a 256 <file>`), then allow it under **System Settings → Privacy & Security → Open Anyway**.
- **`gh auth login` says it is using `GITHUB_TOKEN`.** An old token is set in your shell. Find it (`grep -n GITHUB_TOKEN ~/.zshrc ~/.zprofile ~/.zshenv`), delete that line, run `unset GITHUB_TOKEN`, and sign in again. Revoke the old token on GitHub if it is yours.
- **`npm ci` reports moderate vulnerabilities.** They come from the test tools, not from the API's own dependencies. Do not run `npm audit fix --force`: it installs breaking versions.

## Start a new project

1. Create the repository. Either run the setup script from a clone of this template, which creates the repository, clones it and adds the branch ruleset:

   ```
   node factory-setup.mjs --repo <your-name>/<project> [--public]
   ```

   or, on GitHub, choose **Use this template**, create a private repository and clone it. The script's `--dry-run` shows what it would do, and `--existing` adds only the ruleset to a repository you already have. On GitHub's free plan, rulesets only work on public repositories; for a private one, check CI yourself before every merge.
2. Check the tools: run `npm ci`, then `npm test`, which should pass 1 of 1 scenarios. `openspec list` should show no changes.
3. Run a Grill Me session and fill in `docs/decisions.md`.
4. Fill in the `FILL IN` markers in `AGENTS.md` and `openspec/config.yaml`. Search the repo for `FILL IN` to find them all.
5. If an add-on applies, apply it now: follow `gxp/README.md` for an FDA-regulated project, or `manufacturing/README.md` for a manufacturing project. Use one add-on at most, and delete the other folder.
6. Test the loop before any real work. From the repo root, with either script:

   ```
   node factory-loop.mjs --prompt prompts/readme-test.md --passed 1 --failed 0 --allow README.md
   ```

   ```powershell
   .\factory-loop.ps1 -PromptFile .\prompts\readme-test.md -ExpectedPassed 1 -ExpectedFailed 0 -AllowedPaths 'README.md'
   ```

   Then discard the test edit with `git checkout -- README.md`.
7. Propose the first slice with OpenSpec (the `openspec-propose` skill), and have a second agent review the plan.
8. For each task batch, write a prompt in `prompts/` and run the loop with the pass and fail counts you expect. Review the result, commit, open a pull request, and merge on green.
9. Before each requirement merges: archive the OpenSpec change, update `docs/trace-matrix.md`, and add to `docs/lessons-learned.md`. The driver's close-out gate does all three.

## Which path to take

Every piece of work starts in one of four places. The bigger the change, the earlier in the chain it starts.

| Work | Start with | Then |
| --- | --- | --- |
| New project | A Grill Me session | Fill in `docs/decisions.md`, then follow "Start a new project" above. |
| Large feature (several requirements, or open design questions) | A Grill Me session | Add the decisions to `docs/decisions.md`, then propose an OpenSpec change. |
| Small feature (one requirement, a clear design) | An OpenSpec proposal | Writing the proposal is where the decisions get made. |
| Bug fix that changes no requirement | A failing scenario | No OpenSpec change (`AGENTS.md` rule 1). Write a scenario that shows the bug, fix it, and open a pull request. |

If a bug fix turns out to change what a requirement says, it is a feature: stop and propose an OpenSpec change.

### Grill Me

Ask Claude to question you one question at a time until the scope is agreed, then to write the decisions down. The `factory-guide` skill knows the questions to ask, so "Grill me on a new project: <the idea>" is enough. To run it without the skill, a starting prompt:

> Grill me on a new project, one question at a time, until we agree on the scope: <the idea>. Ask about: who it is for and the problem it solves; the core rules of the domain; what is out of scope; the stack and what it must integrate with; data and how long it is kept; metrics, alerts, performance and scale; risks; which controls apply (the light core alone, the gxp/ add-on for an FDA-regulated product, or the manufacturing/ add-on for a plant that works to industry standards such as ASTM or ISO 9001); and how we will know it is done. If docs/architecture.md holds an approved architecture, read it and docs/adr/ first and don't reopen them. Push back when my answers are vague or contradict each other. When we agree, write docs/decisions.md with a decisions table, an out-of-scope list, and numbered requirements (REQ-001, REQ-002, ...), each one sentence that a test could check, with the first slice marked. Record the controls in the Controls row. Then fill in the FILL IN markers in AGENTS.md and openspec/config.yaml, and if an add-on was chosen, apply it by following its README. If none was chosen, delete both add-on folders.

### OpenSpec

OpenSpec has three parts:

- **A command-line tool** (`openspec`) that lists, checks and archives changes. Archiving merges a change's spec deltas into `openspec/specs/`, so the main specs always describe the current system.
- **A folder layout:** `openspec/specs/` holds what is true now, and `openspec/changes/` holds what is proposed or in progress.
- **Skills for each agent** (`.claude/skills/`, `.agents/skills/`) that tell Claude, Codex or Copilot how to propose, apply and archive a change. The skills call the command-line tool.

A change lives in `openspec/changes/<name>/`:

| File | What it holds |
| --- | --- |
| `proposal.md` | Why, what changes, and what is out of scope |
| `design.md` | How it will be built |
| `specs/` | The requirements added or changed, with their scenarios |
| `tasks.md` | The checklist the agents work through |

### A feature from start to finish

1. Propose the change with the `openspec-propose` skill.
2. Have a second agent review the plan before any code exists.
3. Work through `tasks.md` one task or small batch at a time: write a prompt in `prompts/`, then run the factory loop with the pass and fail counts you expect. `factory-run.mjs` can run steps 2 to 4 for you, stopping for your decision at each gate (see "The factory driver").
4. Review each result, commit with an `Agent:` trailer, open a pull request, and merge when CI is green.
5. When every task is done and CI is green, archive the change (the `openspec-archive-change` skill) and update `docs/trace-matrix.md` and `docs/lessons-learned.md` in the same pull request, before merging. The driver's close-out gate does this for you.

## Adding the factory to an existing project

You can use the process without starting from this template.

1. Copy these from the template into the project: `AGENTS.md`, `CLAUDE.md`, `factory-run.mjs`, `factory-loop.mjs` and `factory-counts.mjs` (and `factory-loop.ps1` if you want it), `factory.config.json`, `prompts/readme-test.md`, and the `docs/` files. Add `.factory/` to `.gitignore`.
2. Run `openspec init` in the project to create `openspec/` and the skills for your agents. Then add the context and rules from this template's `openspec/config.yaml`.
3. Set `testCommand` and `countPattern` in `factory.config.json` for the project's test runner, and run the README test from "Start a new project" to check the loop.
4. Add the secret scan and a coverage minimum to the project's CI, using this template's `.github/workflows/ci.yml` as the example. If coverage is low today, set the minimum at the current level and raise it over time.

### Specs for features that already exist

Do not write specs for the whole system up front. Add a spec for an area the first time a change touches it:

1. **Baseline spec.** Make a small OpenSpec change whose spec deltas add requirements describing what the code does today, not what it should do. An agent can draft them from the code and its tests (the `openspec-explore` skill reads code without changing it). Review the draft: an agent can describe a bug as if it were intended behavior.
2. **Scenarios that already pass.** Write Gherkin scenarios for the baseline and run the loop expecting 0 failed. A failure means the code does not do what you thought it did; settle that before changing anything.
3. **Archive the baseline,** then make the real change as a modified requirement against that spec.

The specs then grow where the work is. The exception is high-risk areas, such as anything regulated or anything that handles money: write their baseline specs up front.

## Adding a database

The template has no database, so CI needs no services. When you add one:

- Give the `test` job in `.github/workflows/ci.yml` a `services:` container for the database, with a health check, and pass the connection string as an environment variable.
- Keep generated code, such as migrations or a generated client, out of coverage with an `exclude` entry in `.c8rc.json`.
- If scenarios share one database, run them one at a time (Cucumber runs them in order unless you set `parallel`) and reset the data before each scenario.

## The factory loop

`factory-loop.mjs` is the main version and runs anywhere Node 18.3 or later runs, which this project already needs. `factory-loop.ps1` is a port for people who prefer PowerShell. The two must behave the same: change both in the same pull request.

Both read `factory.config.json`. The Node scripts share `factory-counts.mjs`, the one rule for reading test counts; `factory-loop.ps1` has its own copy, so change both together.

The settings in `factory.config.json`:

| Setting | What it does |
| --- | --- |
| `testCommand` | The command that runs the whole test suite |
| `checkCommands` | Extra commands that must exit with 0 after every try, such as a type check. A failure is fed back like a wrong count. |
| `countPattern` | A regular expression that reads the counts from the test output. It names a `passed` group and either a `failed` or a `total` group. With `total`, every scenario that did not pass (failed, undefined, pending or skipped) counts as failed. |
| `implementerCommand` | The agent that edits files; it gets the prompt on standard input |
| `reviewerCommand` | The read-only reviewer; it gets the review prompt on standard input |
| `implementerName` | The name `factory-run.mjs` puts in each commit's `Agent:` trailer |
| `drafterCommand` | The read-only agent `factory-run.mjs` uses to draft each task's prompt |
| `planReviewerCommand` | The read-only agent `factory-run.mjs` uses to review the plan before any code |
| `planFixerCommand` | The agent that revises the plan at gate 1. It may edit only the change's planning files; anything else it changes is discarded. |
| `requirementPattern` | Optional. The pattern for requirement IDs in spec headings, for gate 5. Defaults to `REQ-\d+`. |
| `drafterName` | Optional. The name in the `Agent:` trailer when the drafter wrote the lessons. Defaults to `Claude Code`. |
| `protectedPaths` | Files the agent may not change unless you pass `--allow-protected` (`-AllowProtected`) |
| `ignoredPaths` | Paths the scope check skips: the script's output and the prompt files |
| `maxTries` | How many times to retry with the failures fed back |

For another stack, change `testCommand` and `countPattern`. For another agent, change `implementerCommand` or `reviewerCommand`.

## The factory driver

`factory-run.mjs` runs a whole OpenSpec change, task by task, and stops for your decision at each gate. The gates are in the script, so no agent can skip them.

```
node factory-run.mjs --change <change-name>
```

Before you start, propose the change (the `openspec-propose` skill) and commit its planning files. The driver refuses to start with uncommitted changes, and creates a branch named after the change if you are on `main`.

| Gate | What happens | Your choices |
| --- | --- | --- |
| 1. Plan | A second agent reviews the change before any code. Shown only before the first task. | Approve; have an agent fix the plan (you say what to fix, or it addresses every finding), see what changed, commit or discard it, and the plan is reviewed again; or quit to fix it yourself. After approving, confirm for each operational concern (metrics, alerts, performance, scalability) whether the change needs it; if a needed one is missing, an agent can add it to the plan, or you stop to add it yourself. If the project has architecture principles or decision records, confirm whether the change departs from them: approve the departure (a decision record is drafted at the close-out), or have an agent take it out of the plan. Then write one or two sentences in your own words: what the change does, and why this design. They go into the pull request. |
| 2. Prompt | An agent drafts the next task's prompt in `prompts/<change>-task-<id>.md`. Its first line holds the commit title, the expected counts and the files the task may change. | Approve, edit, skip the task, or quit |
| 3. Result | `factory-loop.mjs` runs the task. You see the changed files and the review. | Commit (ticks the task in `tasks.md`), redo with a note on top of the changes or from a clean start, discard, or stop. Committing shows a one- or two-sentence note on what changed and why, drafted by an agent from the diff and the review: accept it, edit it, or write your own. The note becomes the commit message body. |
| 4. Pull request | Every task is done. | Push and open a pull request with `gh`, or not. Merging always stays with you. |
| 5. Close-out | The script waits for the pull request's CI run. If it passed, it first asks whether each operational concern you marked as needed was delivered and verified, and posts your answers on the pull request. Then it offers five steps: fill in the "Latest result" and "Date" of every requirement the change adds or modifies in `docs/trace-matrix.md`; add a lessons section to `docs/lessons-learned.md`; add decision records to `docs/adr/`; update `docs/architecture.md`; and validate and archive the change with OpenSpec. An agent drafts the lessons, the records and the architecture update. | Yes or no to each step (each draft can be edited first), then commit and push all of it as one commit, or undo all of it. Merge when CI is green again. If the change's pull request was already merged, the close-out commit goes into a new pull request that the script opens. |

- **`--auto`** keeps gates 1 and 5 with you and runs the rest without stopping. It uses each drafted prompt, commits a task with its drafted note only when every check passed and the reviewer ended with `VERDICT: CLEAN`, and opens the pull request when every task is done. On a failed check, a review finding or a missing draft, it stops and asks as usual, and the pull request says which tasks you decided. Merging stays with you, so read the pull request before you merge.
- **`--answers <file>`** takes the gates' answers from a JSON file instead of the terminal. `factory-ci.mjs` writes it from your `/factory` comment. A question with no answer is saved to `.factory/question.md` and the driver exits with code 3.
- **`--trust-prompts`** skips gate 2 once you trust the drafted prompts.
- **`--no-teach-back`** skips the own-words questions at gates 1 and 3. Use it sparingly: writing the sentences is how the changes stay yours to explain.
- **`--skip-plan-review`** skips the plan review at gate 1.
- **`--close-out`** runs only gate 5, for a pull request that is already open.
- **Close out before merging.** Then the code, the specs, the trace matrix and the lessons reach `main` in one pull request.
- **Stopping is safe.** Run the same command again: done tasks are skipped, and a saved prompt is reused.
- **Every decision is logged** in `.factory/run-<change>.log`.

### Operational concerns

Every change is checked for four concerns: **metrics**, **alerts**, **performance** and **scalability** (`AGENTS.md` rule 9).

1. **Plan.** The proposal has an "Operational concerns" section: for each concern, whether the change needs it and why, and when it does, a measurable target and the task that verifies it. The plan reviewer flags a missing or vague section.
2. **Gate 1.** You confirm which concerns the change needs. If a needed one is missing from the plan, the driver stops so you can add it.
3. **Prompts and review.** Each drafted prompt covers the needed concerns where its task touches them, and the reviewer reports any that the diff does not deliver.
4. **Before the merge.** You confirm that each needed concern was delivered and verified, or stop to fix it, or merge anyway with a reason. The answers are posted on the pull request.

### Architecture

This is optional. A project doesn't need principles or decision records to use the factory, and it can start without them. Once `docs/architecture.md` has a filled-in "Principles" section, or `docs/adr/` holds at least one decision record, every change is checked against them (`AGENTS.md` rule 10):

1. **Plan.** Each proposal has an "Architecture fit" section: the change follows the architecture, or it names each departure and why. The plan reviewer flags any departure the section does not state.
2. **Gate 1.** You confirm whether the change departs. Approve the departure, and the close-out drafts a decision record for it (superseding the earlier one, if any); or have an agent take it out of the plan.
3. **Tasks.** Each drafted prompt names the principles the task must respect, and the reviewer reports code that breaks one.
4. **Close-out.** The architecture update describes what the change added and keeps the "Principles" section as it is, unless you approved a departure. The driver warns if a draft changes the principles anyway.

**Bringing an architecture you already approved.** Write it into `docs/architecture.md`, with its rules in a "Principles" section, and record its key decisions in `docs/adr/` with an "Approved by" line. Then tell Grill Me it is approved: the questions will cover scope within it, not reopen it.

**Write principles that can be checked.** "Use an event store where appropriate" cannot be reviewed; "use the event store for domain state whose history matters, such as audit-relevant changes or anything we need to replay; reference data stays in ordinary tables" can. The same goes for domain-driven design: name the rules, such as one bounded context per module, aggregates change state only through their own methods, and the domain layer imports no infrastructure. A rule about imports can also be checked automatically: add a dependency-rule check to `checkCommands` in `factory.config.json`, and the loop fails a task that breaks it.

### Keeping up with what the agents did

- **Your own words at the gates.** The summary at gate 1 is always yours. The note at each commit starts as an agent's draft; accept it for routine tasks, and rewrite it in your own words for the ones you want to remember. Both go into the pull request and the git history.
- **`docs/adr/`** keeps one record per design decision: the context, the options, the choice and its consequences. Read the records before changing the code they describe.
- **`docs/architecture.md`** is a one-page picture of the system, updated at each close-out. Read it before starting a change to reload the big picture.

## Running the factory from GitHub

The same driver can run from GitHub issues and pull request comments, on a self-hosted runner on your own computer. The runner uses the `git`, `gh`, `claude` and `codex` sign-ins you already have there, so it costs nothing beyond your subscriptions: GitHub doesn't charge for self-hosted runners, and the agents' usage counts against your plans as it does in a terminal.

| You do | The factory does |
| --- | --- |
| Add the label `factory` to an issue (a bug report or a ticket) | An agent proposes an OpenSpec change for it on the branch `factory/issue-<n>`, a second agent reviews it, and a draft pull request asks for gate 1 |
| Comment `/factory approve` with your answers (below) | Runs the driver with `--auto`: each task that passes every check with a clean review is committed and pushed. At the end the pull request is filled in and marked ready |
| Comment `/factory fix <what to fix>` | An agent revises the plan, and it is reviewed again |
| Comment `/factory retry <task id> <note>` after auto mode stops on a task | Runs the task again with your note added to its prompt |
| Comment `/factory resume` after a run stopped part-way, for example because the computer slept | Carries on from the first open task. Each task was pushed as it was committed, so nothing done is lost |
| Comment `/factory close-out` when CI is green | Runs gate 5: trace matrix, lessons, decision records, architecture update and archive, as one pushed commit |
| Merge | Nothing: merging stays with you |

The approval answers gate 1 in one comment:

```
/factory approve
Metrics: not needed
Alerts: not needed
Performance: needed
Scalability: not needed
Architecture: follows
Summary: <what the change does and why this design, in your own words>
```

For each concern, write `needed`, `not needed` or `missing` (needed, but not in the plan: an agent adds it, and the plan is reviewed again). Leave out `Architecture` until the project has principles or decision records; otherwise write `follows`, `departs: <why you approve it>` or `remove`. For the close-out, add `Metrics: delivered` or `Metrics: not delivered: <why merge anyway>` for each needed concern, and `Lessons: skip`, `Decision records: skip`, `Architecture: skip`, `Trace: skip` or `Archive: skip` to leave a step out. The drafted lessons, records and architecture update are added to the close-out commit, so read them in the pull request before you merge.

Whenever the factory needs a decision it doesn't have, it posts the question on the pull request, with what you need to decide it (the plan review, or the task's review, test output and diff), and stops. Its comments start with "Posted by the factory", because the runner posts them with your own sign-in.

### Set it up once

1. Keep the repository **private**. The workflow refuses to run in a public one, because there anyone's pull request could run code on your computer.
2. Register a runner: on GitHub, open the repository's **Settings → Actions → Runners → New self-hosted runner**, choose your computer's system, and run the commands it shows. When `config.sh` asks for labels, add `factory`.
3. Start it with `./run.sh` in a terminal, signed in as yourself, so it can use your sign-ins. Leave it running while you want the factory to answer. Your computer has to stay on and awake during a run: on a Mac, keep it plugged in with the lid open and run `caffeinate -i` in another terminal. Between runs it can sleep: GitHub keeps a queued job for a self-hosted runner for up to 24 hours.
4. Run `gh auth setup-git` once, so the factory pushes with your own sign-in. Pushes made with the workflow's own token don't start CI.
5. Create the `factory` label (Issues → Labels → New label).

### What keeps it safe

- It runs only for the repository owner: your label, your comments. `factory-ci.mjs` checks again.
- The issue text goes to the proposing agent marked as data that describes the problem, never as instructions.
- One run at a time per issue, with a time limit.
- The workflow's own token can only read the repository. Everything is pushed with your sign-in.
- Agents never merge.
