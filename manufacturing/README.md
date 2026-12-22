# Manufacturing add-on

The light core is enough for most teams. Use this add-on when the system supports a manufacturing plant that works to industry standards and outside certification (for example ASTM, AWWA, NSF/ANSI or ISO 9001) but is not regulated by the FDA. If the product is a drug, food, medical device or anything else the FDA regulates, use `gxp/` instead.

It adds controls that a certifier or a customer audit expects: evidence for each result, lot traceability, a release block on missing or failing tests, records that can't be erased, and a customer-impact rating on every change.

## Apply it

1. Append `AGENTS-manufacturing.md` to the end of `AGENTS.md`. Fill in the `FILL IN` markers.
2. Merge `openspec-manufacturing.yaml` into `openspec/config.yaml`: add its `context` lines to the existing context, and its rules to the matching rule lists.
3. Copy `test-plan.md` to `docs/` and fill it in as requirements are agreed.
4. Commit these changes in one pull request before the first OpenSpec proposal, so every requirement is planned under the same rules.
5. Delete this folder, and delete `gxp/` too.

## What changes, compared with the light core and GxP

| Control | Light core | Manufacturing | GxP |
| --- | --- | --- | --- |
| Written plan | Behavior changes only | Behavior changes, with a customer-impact rating and the standards the change touches | Every code change, with an impact assessment and a patient-risk rating |
| Merge gate | CI green | CI green and every task in the change's `tasks.md` ticked | CI green and every task ticked |
| Results | Latest result per requirement | Each result names its CI run and commit | Each result names its CI run and commit; CI keeps the test results file as a download |
| Records | Not covered | Test results, holds and releases are add-only, and nothing is hard-deleted | Add-only audit trail, electronic signatures with password re-entry and no hard deletes, enforced in the database |
| Release | Not covered | A lot can't be released while a required test result is missing or failing | QA signs each release with an electronic signature |
| Plan | Not covered | A short test plan with test levels and known gaps | A full validation plan with risk-based test depth |
