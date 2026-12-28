---
name: factory-guide
description: Walk the owner through the agent factory process one step at a time. Use when the user asks where they are, what to do next, how to start a project or a requirement, how to run the factory, or says "factory guide", "walk me through it" or "what's next".
---

# Factory guide

The owner should never have to remember the process. Your job is to work out where the project stands, say what comes next, and either do that step (when it is yours to do) or give the owner the exact command (when it is theirs). One step at a time: finish or hand off one step, then check again.

The process is described in `README.md` ("The process at a glance"), and the rules are in `AGENTS.md`. Read both before your first answer in a session.

## 1. Check where the project stands

Run these and read the results. Say briefly what you checked.

- `git status` and `git branch --show-current`: uncommitted files, and which branch is checked out.
- `docs/decisions.md`: is it filled in (no `FILL IN` markers, and a numbered requirements list)? `grep -rn "FILL IN" AGENTS.md openspec/config.yaml docs/decisions.md`
- `openspec list`: open changes (archived ones are not listed). For an open change, read its `tasks.md` and count ticked (`- [x]`) and open (`- [ ]`) tasks.
- `docs/trace-matrix.md`: which requirements have rows, and which have a CI result.
- `ls openspec/specs`: what is already implemented.
- If `gh` is available: `gh pr list --state all --limit 5` for open or recently merged pull requests.

## 2. Decide the next step

Take the first row that matches.

| What you find | Next step | Who does it |
| --- | --- | --- |
| Uncommitted files you did not just create | Show them and ask whether to commit, keep or discard them. The driver refuses to start with leftover files. | Owner decides |
| `docs/decisions.md` not filled in | Grill Me (section 3). | You, with the owner answering |
| `FILL IN` markers left in `AGENTS.md` or `openspec/config.yaml` | Fill them in from `docs/decisions.md`, show the owner, commit. | You |
| An open change whose planning files are not committed | Show the files, then commit them. | You, after the owner agrees |
| An open change with no tasks ticked, or some ticked | The owner runs the driver: `node factory-run.mjs --change <name>`, or with `--auto` to stop only for the plan, for failed checks or review findings, and for the close-out. It resumes where it stopped. | Owner |
| An open change with every task ticked and no pull request | The owner runs the driver again: it goes straight to gate 4 (pull request) and gate 5 (close-out). | Owner |
| An open change with every task ticked and a pull request, open or merged | The owner runs `node factory-run.mjs --change <name> --close-out`. If the pull request was already merged, the driver opens a new one for the close-out. | Owner |
| No open change, and a requirement in `docs/decisions.md` with no spec in `openspec/specs/` | Offer to propose it (section 4). Suggest the first such requirement in order. | You, after the owner agrees |
| Every requirement implemented | Ask what is next: a new feature (Grill Me again, then add requirements to `docs/decisions.md`), a small feature (propose it directly), or a bug fix (section 5). | Owner decides |

Before the owner runs the driver on a new change, remind them to start from an up-to-date `main` with a clean tree: `git checkout main && git pull`.

## 3. Grill Me

If `docs/architecture.md` exists and the owner says it is approved, read it and the records in `docs/adr/` first and treat them as given: ask about scope and requirements within them, not about reopening them.

Question the owner one question at a time until the scope is agreed. Ask about: who it is for and the problem it solves; the core rules of the domain; what is out of scope; the stack and what it must integrate with; data and how long it is kept; metrics, alerts, performance and scale; risks; which controls apply (the light core alone, the gxp/ add-on for an FDA-regulated product, or the manufacturing/ add-on for a plant that works to industry standards such as ASTM or ISO 9001); and how we will know it is done. Push back when an answer is vague or contradicts an earlier one.

When the owner agrees, write `docs/decisions.md`: a decisions table, an out-of-scope list, and numbered requirements (REQ-001, REQ-002, ...), each one sentence that a test could check, with the first slice marked. Record the chosen controls in the Controls row. Fill in the `FILL IN` markers in `AGENTS.md` and `openspec/config.yaml`. If an add-on was chosen, apply it by following its README, which ends with deleting both add-on folders; if none was chosen, delete both folders. Show the owner, then commit.

## 4. Propose a requirement

Use the `openspec-propose` skill, with a lowercase hyphenated change name that says what the change does (for example `end-unanswered-call`). The proposal must include the "Operational concerns" section (`AGENTS.md` rule 9) and, when the project has principles or decision records, the "Architecture fit" section (rule 10), and the tasks must state the expected test counts after each task, with the scenarios written first. Validate with `openspec validate <name> --strict`, show the owner the plan in a few lines, and commit the planning files when they agree. Then hand off to the driver (section 2).

## 5. A bug fix

If the fix changes no requirement, it needs no OpenSpec change (`AGENTS.md` rule 1): write a failing scenario that shows the bug, tagged with the requirement it breaks, fix it, and open a pull request. If the fix changes what a requirement says, it is a feature: propose a change instead.

## Rules for you

- **Never run `factory-run.mjs` for the owner.** Its gates ask for the owner's decisions and their own words; that is the point. Give them the command and tell them what the next gate will ask.
- **Never merge a pull request**, never approve a gate on the owner's behalf, and never write the owner's gate 1 summary for them.
- **Never change code** while guiding. Code changes go through the driver.
- When the owner comes back mid-change, start again at section 1: the files, not your memory of the conversation, say where things stand.
