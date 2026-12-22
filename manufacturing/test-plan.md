# Test plan: <!-- FILL IN: system name -->

This plan states how the system is tested, using the evidence in this repository, and names what it does not cover yet.

## 1. Intended use and scope

<!-- FILL IN: who uses the system and for what decision, for example "QC releases or holds production lots". -->

| In scope | Out of scope |
| --- | --- |
| <!-- REQ-001 to REQ-00n --> | <!-- For example: real login, a user interface, deployment --> |

**Standards the system supports:** <!-- FILL IN: for example ASTM D2241, AWWA C900, ISO 9001 -->

## 2. Customer impact and test depth

Each OpenSpec proposal rates the impact on the customer. Test depth follows that rating.

| Rating | Example | Test depth |
| --- | --- | --- |
| High | A failing lot could ship | Scenarios for every rule, including each way a release must be refused |
| Medium | A report shows a wrong total | Scenarios for the main path and the main failure |
| Low | A label or log message changes | A scenario for the main path |

| Requirement | Impact | Reason |
| --- | --- | --- |
| <!-- REQ-001 --> | <!-- High / Medium / Low --> | |

## 3. Test levels

- **Acceptance tests:** Gherkin scenarios, copied unchanged from each approved spec and tagged with their requirement ID. Scenarios are written before the code and shown to fail first.
- **Record rules:** scenarios prove that a release is refused when a required test result is missing or failing, and that test results and release decisions can't be changed in place or deleted.
- **Regression:** every change re-runs the full suite.
- **Coverage:** CI fails below the line-coverage minimum. Coverage is supporting information only; the scenarios are the acceptance evidence.

## 4. Traceability and evidence

`docs/trace-matrix.md` links each requirement to its scenarios and to the CI run, commit and date of its latest result. Approved specs are in `openspec/specs/`, and each change's proposal, design and tasks are in `openspec/changes/archive/`.

## 5. Known gaps

| Item | Status |
| --- | --- |
| One person writes, reviews and approves; there is no independent quality review | A real plant needs sign-off from its quality team |
| <!-- FILL IN --> | |
