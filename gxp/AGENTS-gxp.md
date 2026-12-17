
## GxP rules (these replace or add to the rules above; don't relax them)

- **Every code change** starts as an OpenSpec change, not only behavior changes. Documentation and local tooling that the API and its tests don't use still don't need one.
- **Merge gate:** in addition to green CI, every task box in the change's `tasks.md` is ticked. The pull request description lists each task as done or open.
- **Evidence:** each result in `docs/trace-matrix.md` names the CI run, the commit and the scenario counts. A claim without a run is not evidence.

## Part 11 rules (don't relax these)

<!-- FILL IN: keep the rules that apply to this system's records, and name its tables. -->

- **Audit trail is add-only.** Each entry records who, what, when (UTC), and old and new values. The database must block UPDATE and DELETE on the audit table, using a trigger or permissions, not only application code.
- **E-signatures** require the signer to re-enter their password at the moment of signing. The signature record stores the signer's full name, UTC date and time, and meaning (<!-- FILL IN: for example `Approved` or `Rejected` -->), and it's linked to the record it signs.
- No hard deletes of <!-- FILL IN: the GxP records, for example batches, results and signatures -->.
