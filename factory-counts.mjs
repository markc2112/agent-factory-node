// factory-counts.mjs: the one rule for reading test counts, shared by factory-loop.mjs and
// factory-run.mjs. factory-loop.ps1 has its own copy of this rule; change both together.
//
// The count pattern from factory.config.json names a 'passed' group and either a 'failed' or a
// 'total' group. A group that did not match counts as 0. With 'total', every test that did not
// pass (failed, undefined, pending or skipped) counts as failed.
// Returns { passed, failed }, or undefined when the pattern does not match the output.
export function readCounts(text, countPattern) {
  const match = new RegExp(countPattern).exec(text);
  if (!match?.groups) return undefined;
  const passed = Number(match.groups.passed ?? 0);
  const failed = match.groups.failed !== undefined
    ? Number(match.groups.failed)
    : Number(match.groups.total ?? 0) - passed;
  return { passed, failed };
}
