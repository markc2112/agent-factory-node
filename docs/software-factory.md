# Software factory

How work moves through this repository, from request to archived change. AI agents do the implementation. A person sets the intent and approves every merge.

```
Intake -> Spec -> Agent -> Automated tests -> Review -> Human approval -> Change control
```

| Stage | What happens | Where the evidence is |
| --- | --- | --- |
| 1. Intake | A Grill Me session sets the scope and the first requirement (REQ-001). Each later requirement gets its ID in its OpenSpec proposal. | `docs/decisions.md`, `openspec/changes/*/proposal.md` |
| 2. Spec | An OpenSpec change holds the proposal, the design, the tasks and the spec deltas. A different agent reviews the plan before any code exists. | `openspec/changes/` |
| 3. Agent | An agent implements in small batches under the rules in `AGENTS.md`. Each batch has expected pass and fail counts, so the review is a comparison. | `AGENTS.md`, `Agent:` commit trailers |
| 4. Automated tests | Cucumber scenarios tagged with the requirement ID run in GitHub Actions, with a type check, a line-coverage minimum and a Gitleaks secret scan. | `.github/workflows/ci.yml`, `tests/features/` |
| 5. Review | A second agent reviews the diff against the task and `AGENTS.md` with read-only tools. | `.factory/review.md` (local), pull request comments |
| 6. Human approval | The owner merges only when CI is green. Agents never merge. | `AGENTS.md`, rule 8 |
| 7. Change control | The OpenSpec change is archived and its deltas merge into the main specs. The trace matrix and lessons learned are updated. | `openspec/changes/archive/`, `openspec/specs/`, `docs/trace-matrix.md` |

## Automated loop

`factory-loop.mjs` (or its PowerShell port, `factory-loop.ps1`) runs stages 3 to 5 for one task, with the commands and test settings in `factory.config.json`. It calls Codex to implement, runs the test suite itself, compares the counts with the expected pass and fail numbers, checks that only the allowed files changed and that no protected file (by default, `.feature` files) changed, and retries up to three times with the failures fed back. When every check passes, Claude reviews the diff with read-only tools. The script never commits or merges, so stage 6 stays with the owner. Because the script runs the tests, an agent cannot report a test run that did not happen.

## Driver

`factory-run.mjs` runs the loop for every task in a change and adds the owner's gates: approve the plan, approve each drafted prompt, accept each result, decide on the pull request, and close out the change before the merge: record its CI result in the trace matrix, add the lessons, decision records and an architecture update, and archive it. At gates 1 and 3 the owner writes, in their own words, what the change does and why; those sentences go into the pull request and the commit messages. Stage 6 still belongs to the owner, because the script never merges.

## Limit to state plainly

GitHub Free cannot enforce the merge gate on a private repository. The coverage check fails CI, but "merge only on green" is a written rule that the owner checks. A paid plan or a public repository would let GitHub enforce it.
