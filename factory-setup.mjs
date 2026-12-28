#!/usr/bin/env node
// factory-setup.mjs: sets up a GitHub repository for the factory in one command, with the gh CLI.
//
//   1. Creates the repository from this template (private unless --public) and clones it.
//   2. Adds the "protect_main" branch ruleset on the default branch: a pull request is required
//      (0 approvals, because GitHub never lets authors approve their own pull requests), the
//      "test" and "secrets" checks must pass, and the branch can't be deleted or force-pushed.
//   3. With --as-template, ticks "Template repository" (for a new template, not a project).
//
// Usage (run it from a clone of the template, or pass --template):
//   node factory-setup.mjs --repo <owner/name> [--public] [--template <owner/name>] [--dir <folder>]
//   node factory-setup.mjs --repo <owner/name> --existing       # only add the ruleset
//   node factory-setup.mjs --repo <owner/name> --dry-run        # show what it would do
//
// It never deletes anything, and running it again is safe: it updates the ruleset if it exists.

import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    repo: { type: 'string' },
    template: { type: 'string' },
    public: { type: 'boolean', default: false },
    existing: { type: 'boolean', default: false },
    'as-template': { type: 'boolean', default: false },
    dir: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});

const RULESET_NAME = 'protect_main';
const GITHUB_ACTIONS_APP = 15368; // only checks reported by GitHub Actions count
const ruleset = {
  name: RULESET_NAME,
  target: 'branch',
  enforcement: 'active',
  bypass_actors: [],
  conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
  rules: [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    {
      type: 'pull_request',
      parameters: {
        required_approving_review_count: 0,
        dismiss_stale_reviews_on_push: false,
        require_code_owner_review: false,
        require_last_push_approval: false,
        required_review_thread_resolution: false,
      },
    },
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: false,
        required_status_checks: [
          { context: 'test', integration_id: GITHUB_ACTIONS_APP },
          { context: 'secrets', integration_id: GITHUB_ACTIONS_APP },
        ],
      },
    },
  ],
};

function stop(message, code = 1) {
  console.log(message);
  process.exit(code);
}

function gh(argv, input) {
  return spawnSync('gh', argv, { input, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
}

// Runs a gh command that changes something, or only prints it with --dry-run.
function change(argv, input, what) {
  console.log(`\n${what}\n  gh ${argv.join(' ')}`);
  if (args['dry-run']) {
    if (input) console.log(`  with this body:\n${input.replace(/^/gm, '    ')}`);
    return { status: 0, stdout: '', stderr: '' };
  }
  return gh(argv, input);
}

if (!args.repo || !/^[\w.-]+\/[\w.-]+$/.test(args.repo)) {
  stop('Usage: node factory-setup.mjs --repo <owner/name> [--public] [--existing] [--as-template] [--template <owner/name>] [--dir <folder>] [--dry-run]', 2);
}
const repo = args.repo;

if (gh(['--version']).status !== 0) stop('The gh CLI is not installed. See "Before you start" in the README.');
if (gh(['auth', 'status']).status !== 0) stop('gh is not signed in. Run "gh auth login" first.');

// 1. Create and clone
if (!args.existing) {
  const template = args.template ?? gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).stdout.trim();
  if (!template) stop('Could not tell which template to use. Run this from a clone of the template, or pass --template <owner/name>.');
  if (gh(['repo', 'view', repo, '--json', 'name']).status === 0) {
    stop(`${repo} already exists. To add only the ruleset to it, run this again with --existing.`);
  }
  const created = change(
    ['repo', 'create', repo, '--template', template, args.public ? '--public' : '--private'],
    undefined,
    `Creating ${repo} (${args.public ? 'public' : 'private'}) from ${template}:`,
  );
  if (created.status !== 0) stop(`gh repo create failed:\n${created.stderr}`);
  if (!args['dry-run']) {
    // GitHub copies the template's files a moment after the repository exists.
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      ready = Number(gh(['api', `repos/${repo}/branches`, '--jq', 'length']).stdout.trim()) > 0;
      if (!ready) await sleep(2000);
    }
    if (!ready) stop(`${repo} was created, but its files have not arrived yet. Wait a minute, then run this again with --existing, and clone it with: gh repo clone ${repo}`);
  }
  const cloneArgs = ['repo', 'clone', repo, ...(args.dir ? [args.dir] : [])];
  const cloned = change(cloneArgs, undefined, 'Cloning it:');
  if (cloned.status !== 0) console.log(`Could not clone it:\n${cloned.stderr}\nClone it later with: gh ${cloneArgs.join(' ')}`);
}

// 2. The ruleset
const listed = args['dry-run'] && !args.existing ? { status: 0, stdout: '' } : gh(['api', `repos/${repo}/rulesets`, '--jq', `.[] | select(.name == "${RULESET_NAME}") | .id`]);
if (listed.status !== 0) stop(`Could not read the rulesets of ${repo}:\n${listed.stderr}`);
const existingId = listed.stdout.trim().split('\n')[0];
const body = JSON.stringify(ruleset, null, 2);
const saved = existingId
  ? change(['api', '-X', 'PUT', `repos/${repo}/rulesets/${existingId}`, '--input', '-'], body, `Updating the ${RULESET_NAME} ruleset on the default branch:`)
  : change(['api', '-X', 'POST', `repos/${repo}/rulesets`, '--input', '-'], body, `Adding the ${RULESET_NAME} ruleset on the default branch:`);
let rulesetOk = saved.status === 0;
if (!rulesetOk) {
  const why = `${saved.stdout}${saved.stderr}`;
  if (/upgrade|GitHub Pro|not available|403/i.test(why)) {
    console.log([
      'GitHub refused the ruleset. On the free plan, rulesets only work on public repositories.',
      'Either make the repository public, or keep it private and check CI yourself before every merge (rule 8 in AGENTS.md).',
    ].join('\n'));
  } else {
    console.log(`Could not save the ruleset:\n${why}`);
  }
}

// 3. Template repository
if (args['as-template']) {
  const t = change(['api', '-X', 'PATCH', `repos/${repo}`, '-F', 'is_template=true'], undefined, 'Ticking "Template repository":');
  if (t.status !== 0) console.log(`Could not tick "Template repository":\n${t.stderr}`);
}

// Check what GitHub now has, so the summary reports facts, not intentions.
if (!args['dry-run']) {
  const check = gh(['api', `repos/${repo}/rulesets`, '--jq', `[.[] | select(.name == "${RULESET_NAME}" and .enforcement == "active")] | length`]);
  rulesetOk = check.status === 0 && check.stdout.trim() === '1';
  console.log(`\n${repo}: ruleset ${RULESET_NAME} ${rulesetOk ? 'is active' : 'is NOT active'}.`);
}

const folder = args.dir ?? repo.split('/')[1];
console.log([
  '',
  args['dry-run'] ? 'Dry run: nothing was changed.' : 'Next steps:',
  ...(args.existing ? [] : [`  cd ${folder}`, '  npm ci && npm test        # 1 of 1 scenarios should pass']),
  '  Open Claude Code there and say "Grill me on a new project".',
].join('\n'));
process.exit(rulesetOk || args['dry-run'] ? 0 : 1);
