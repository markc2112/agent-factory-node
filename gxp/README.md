# GxP add-on

The light core is enough for most teams. Use this add-on when the system is GxP-regulated, or when you want to practice working as if it were. It adds the controls that the light core leaves out: a change record for every change, a patient-risk rating, electronic records and signatures rules, evidence for each result, and a validation plan.

## Apply it

1. Append `AGENTS-gxp.md` to the end of `AGENTS.md`. Fill in the `FILL IN` markers.
2. Merge `openspec-gxp.yaml` into `openspec/config.yaml`: add its `context` lines to the existing context, and its rules to the matching rule lists.
3. Copy `validation-plan.md` to `docs/` and fill it in as requirements are agreed.
4. Commit these changes in one pull request before the first OpenSpec proposal, so every requirement is planned under the same rules.
5. Delete this folder, and delete `manufacturing/` too.

## What changes, compared with the light core

| Control | Light core | With the add-on |
| --- | --- | --- |
| Written plan | Behavior changes only | Every code change, with an impact assessment and a patient-risk rating |
| Merge gate | CI green | CI green and every task in the change's `tasks.md` ticked |
| Results | Latest result per requirement | Each result names its CI run and commit; CI keeps the test results file as a download |
| Records | Not covered | Add-only audit trail, electronic signatures and no hard deletes, enforced in the database |
| Validation | Not covered | A validation plan with risk-based test depth and a list of known gaps |
