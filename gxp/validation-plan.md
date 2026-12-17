# Validation plan: <!-- FILL IN: system name -->

This plan states how the system is validated as a GxP computerized system, using the evidence in this repository, and names what a full validation would add.

## 1. Intended use and scope

<!-- FILL IN: who uses the system and for what decision. -->

| In scope | Out of scope |
| --- | --- |
| <!-- REQ-001 to REQ-00n --> | <!-- For example: real login, a user interface, deployment --> |

**GAMP 5 category:** <!-- FILL IN: usually Category 5, custom application -->

## 2. Risk assessment

Each OpenSpec proposal rates the risk to the patient. Test depth follows that rating.

| Requirement | Patient risk | Reason | Test depth |
| --- | --- | --- | --- |
| <!-- REQ-001 --> | <!-- High / Medium / Low --> | | |

## 3. Test approach

- **Acceptance tests:** Gherkin scenarios, copied unchanged from each approved spec and tagged with their requirement ID. Scenarios are written before the code and shown to fail first.
- **Database rules:** scenarios run direct SQL to prove that triggers and constraints refuse changes, and check the exact error number.
- **Regression:** every change re-runs the full suite.
- **Environment:** <!-- FILL IN: where CI and developers run the suite -->
- **Coverage:** CI fails below the line-coverage minimum. Coverage is supporting information only; the scenarios are the acceptance evidence.

## 4. Traceability and evidence

`docs/trace-matrix.md` links each requirement to its scenarios and to the CI run, commit and date of its latest result. CI keeps the test results (TRX) and the coverage report as run artifacts. Approved specs are in `openspec/specs/`, and each change's proposal, design and tasks are in `openspec/changes/archive/`.

## 5. Change control

1. An OpenSpec change states the proposal, impact assessment, patient risk, spec delta with scenarios, design and tasks.
2. A second agent reviews the plan; the owner approves it before any code.
3. An agent implements the tasks; the factory loop runs the tests and checks the counts and scope.
4. A reviewer checks the diff against the task scope.
5. CI must pass, including the coverage check. The owner merges; agents never merge.
6. The trace matrix is updated and the change is archived, which merges its spec into `openspec/specs/`.

## 6. Acceptance criteria

The system is fit for its intended use when every in-scope requirement traces to passing scenarios in a CI run on the merged code, the coverage check passes, and every open risk below is recorded and accepted.

## 7. Known gaps and residual risks

| Item | Status |
| --- | --- |
| GitHub Free cannot block a merge on a private repository | Mitigated by the written merge rule in `AGENTS.md` |
| One person writes, reviews and approves; there is no independent QA approval | A real validation needs QA sign-off |
| <!-- FILL IN --> | |
