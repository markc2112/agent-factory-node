#!/usr/bin/env node
// factory-loop.mjs: the main version of the factory loop. factory-loop.ps1 is a port that
// must behave the same; change both together. Both read factory.config.json.
// The count rule lives in factory-counts.mjs, shared with factory-run.mjs.
//
// Runs one task through: implement -> test -> check -> (retry) -> review.
// The script runs the tests itself, so an agent cannot report a test run that did not happen.
// It never commits, pushes or merges. You review the result and merge.
//
// Example (from the repo root, on Windows, Mac or Linux; needs Node 18.3 or later):
//   node factory-loop.mjs --prompt prompts/readme-test.md --passed 1 --failed 0 --allow README.md
//
// Options:
//   --prompt <file>            The task prompt (keep prompt files in prompts/).
//   --passed <n> --failed <n>  The test counts you expect after this task.
//   --allow <pattern>          A path the agent may change. Repeat for more than one.
//                              In patterns, * matches any characters, including /.
//   --allow-protected          Let the agent change protected files (by default, *.feature).
//   --max-tries <n>            Overrides maxTries in factory.config.json.
//   --config <file>            Defaults to factory.config.json.

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readCounts } from './factory-counts.mjs';

const { values: args } = parseArgs({
  options: {
    prompt: { type: 'string' },
    passed: { type: 'string' },
    failed: { type: 'string' },
    allow: { type: 'string', multiple: true },
    'allow-protected': { type: 'boolean', default: false },
    'max-tries': { type: 'string' },
    config: { type: 'string', default: 'factory.config.json' },
  },
});

function fail(message) {
  console.error(message);
  process.exit(2);
}

if (!args.prompt || args.passed === undefined || args.failed === undefined || !args.allow) {
  fail('Usage: node factory-loop.mjs --prompt <file> --passed <n> --failed <n> --allow <pattern> [--allow <pattern> ...]');
}

const config = JSON.parse(readFileSync(args.config, 'utf8'));
const expectedPassed = Number(args.passed);
const expectedFailed = Number(args.failed);
const maxTries = Number(args['max-tries'] ?? config.maxTries ?? 3);
const outDir = '.factory';
mkdirSync(outDir, { recursive: true });

// Same rule as PowerShell's -like: * matches any characters (including /), ? matches one.
function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}
const matchesAny = (file, patterns) => patterns.some((p) => globToRegExp(p).test(file));

function run(command, input) {
  return spawnSync(command, {
    shell: true,
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
}

function gitLines(command) {
  const result = run(command);
  if (result.status !== 0) fail(`git failed: ${command}\n${result.stderr}`);
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

function changedFiles() {
  const files = [...gitLines('git diff --name-only'), ...gitLines('git ls-files --others --exclude-standard')];
  return [...new Set(files)].filter((f) => !matchesAny(f, config.ignoredPaths ?? [])).sort();
}

function newFiles() {
  return gitLines('git ls-files --others --exclude-standard').filter((f) => !matchesAny(f, config.ignoredPaths ?? []));
}

function implement(promptText) {
  const result = spawnSync(config.implementerCommand, {
    shell: true,
    input: promptText,
    encoding: 'utf8',
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (result.status !== 0) console.log(`(The implementer exited with code ${result.status}. The checks below still decide.)`);
}

function testCounts() {
  const log = join(outDir, 'test.log');
  const result = run(config.testCommand);
  const text = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  writeFileSync(log, text);
  // The count rule is in factory-counts.mjs, shared with factory-run.mjs.
  const counts = readCounts(text, config.countPattern);
  if (!counts) fail(`Could not read the test summary. See ${log}`);
  return counts;
}

// Extra checks from factory.config.json, such as the type check. Each must exit with 0.
function checkProblems() {
  const problems = [];
  for (const command of config.checkCommands ?? []) {
    const result = run(command);
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    writeFileSync(join(outDir, 'checks.log'), `$ ${command}\n${output}\n`, { flag: 'a' });
    if (result.status !== 0) {
      const tail = output.trim().split(/\r?\n/).slice(-15).join('\n');
      problems.push(`Check failed: ${command}\n${tail}`);
    }
  }
  return problems;
}

function scopeProblems() {
  const problems = [];
  for (const file of changedFiles()) {
    if (!matchesAny(file, args.allow)) problems.push(`Edited outside the task: ${file}`);
    if (!args['allow-protected'] && matchesAny(file, config.protectedPaths ?? [])) {
      problems.push(`Protected file changed: ${file} (AGENTS.md rule 3)`);
    }
  }
  return problems;
}

const basePrompt = readFileSync(args.prompt, 'utf8');
let prompt = basePrompt;
let counts;
let passedAll = false;

for (let attempt = 1; attempt <= maxTries; attempt++) {
  console.log(`=== Try ${attempt} of ${maxTries}: implementer ===`);
  implement(prompt);

  console.log('=== Tests (run by this script) ===');
  counts = testCounts();
  writeFileSync(join(outDir, 'checks.log'), '');
  const problems = [...scopeProblems(), ...checkProblems()];
  if (counts.passed !== expectedPassed || counts.failed !== expectedFailed) {
    problems.push(`Expected ${expectedPassed} passed and ${expectedFailed} failed. Got ${counts.passed} passed and ${counts.failed} failed.`);
  }

  if (problems.length === 0) {
    passedAll = true;
    break;
  }

  console.log('Checks failed:');
  for (const p of problems) console.log(`  - ${p}`);
  prompt = `${basePrompt}\n\nYour last attempt failed these checks. Fix only these problems and stay inside the task:\n- ${problems.join('\n- ')}`;
}

if (!passedAll) {
  console.log(`Stopped after ${maxTries} tries. Nothing was reviewed. Read ${join(outDir, 'test.log')} and decide what to do.`);
  process.exit(1);
}

console.log('=== Reviewer (read-only) ===');
writeFileSync(join(outDir, 'diff.patch'), run('git diff').stdout ?? '');
const added = newFiles();
const reviewPrompt = [
  `Review the change in .factory/diff.patch against the rules in AGENTS.md and the prompt in ${args.prompt}.`,
  added.length > 0 ? `New files, not in the diff (read each one): ${added.join(', ')}` : 'No new files.',
  'Report only: scope creep, tests that would pass for the wrong reason, claims in the diff that the code does not support, rules in AGENTS.md that were broken, code that breaks a principle in docs/architecture.md or a decision record in docs/adr/, and operational concerns (metrics, alerts, performance, scalability) that the prompt says this task must deliver but the diff does not.',
  'Do not edit any file.',
  'End with one line on its own: VERDICT: CLEAN if you found nothing to report, or VERDICT: FINDINGS if you reported anything.',
].join('\n');
const review = run(config.reviewerCommand, reviewPrompt);
const reviewText = `${review.stdout ?? ''}${review.status !== 0 ? `\n(The reviewer exited with code ${review.status}.)\n${review.stderr ?? ''}` : ''}`;
writeFileSync(join(outDir, 'review.md'), reviewText);
console.log(reviewText);

console.log('');
console.log(`Done. Tests: ${counts.passed} passed, ${counts.failed} failed (as expected).`);
console.log(`Review saved to ${join(outDir, 'review.md')}. Nothing was committed. You approve and merge.`);
