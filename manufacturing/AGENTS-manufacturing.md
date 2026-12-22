## Manufacturing rules (these add to the rules above; don't relax them)

- **Merge gate:** in addition to green CI, every task box in the change's `tasks.md` is ticked. The pull request description lists each task as done or open.
- **Evidence:** each result in `docs/trace-matrix.md` names the CI run, the commit and the scenario counts. A claim without a run is not evidence.
- **Customer impact:** every OpenSpec proposal rates the change's impact on the customer (low, medium or high) and names the standards it touches. Test depth follows the rating, as `docs/test-plan.md` describes.

## Quality records (don't relax these)

<!-- FILL IN: keep the rules that apply to this system's records, and name its tables. -->

- **Traceability.** Each lot records what it was made from and where: <!-- FILL IN: for example the resin batch, the production line and the shift -->. A lot can be traced back to those inputs, and an input forward to every lot that used it.
- **Release block.** A lot can't be released while any test result its product requires is missing or failing. The list of required tests for each product lives in the database, not only in code.
- **Add-only records.** Test results, holds and release decisions are never changed in place. A correction is a new entry that names the entry it corrects and who made it. Each entry records who, what and when (UTC).
- **No hard deletes** of <!-- FILL IN: the quality records, for example lots, test results, holds and release decisions -->.
