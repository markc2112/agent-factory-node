#!/usr/bin/env node
// factory-run.mjs: drives a whole OpenSpec change through the factory loop, task by task,
// and stops for the owner's decision at each gate. The gates are in this script, not in an
// agent's instructions, so no agent can skip them.
//
//   Gate 1  Plan:     a second agent reviews the change; the owner approves it, has an agent fix it
//                     (then it is reviewed again), or stops to fix it by hand,
//                     confirms which operational concerns (metrics, alerts, performance,
//                     scalability) the change needs and whether it departs from the approved
//                     architecture, then says in their own words what the change does and why.
//   Gate 2  Prompt:   an agent drafts the prompt and expected counts for the next task; the owner
//                     approves, edits or skips it. --trust-prompts skips this gate.
//   Gate 3  Result:   after factory-loop.mjs runs, the owner commits, redoes with a note,
//                     discards or stops. Committing shows a short note on what changed and why,
//                     drafted by an agent; the owner accepts it, edits it or writes their own, and it
//                     becomes the commit message body.
//   Gate 4  Pull request: the owner decides whether to push and open one. Merging is never
//                     done here.
//   Gate 5  Close-out: the script waits for the pull request's CI run and, if it passed, offers
//                     five steps, each with the owner's yes: record the run in docs/trace-matrix.md
//                     for every requirement the change adds or modifies, add a lessons section, add
//                     decision records in docs/adr/, update docs/architecture.md (the last three
//                     drafted by an agent for the owner to edit), and archive the change with OpenSpec. The owner then
//                     approves one commit for all of it, which is pushed so CI runs once more.
//                     --close-out runs only this gate, for a pull request that is already open.
//
// Usage (from the repo root, with the change's planning files committed):
//   node factory-run.mjs --change <change-name> [--auto] [--trust-prompts] [--skip-plan-review] [--no-teach-back]
//   node factory-run.mjs --change <change-name> --close-out
//
// --answers <file> takes the answers to the gates' questions from a JSON file, by key, instead of
// the terminal; factory-ci.mjs writes it from the owner's /factory comment. A question without an
// answer is saved to .factory/question.md and the driver exits with code 3. Gate 1 then runs once:
// later runs for the same change skip it.
//
// --auto keeps Gate 1 and Gate 5 with the owner and runs the rest without stopping: it uses each
// drafted prompt, commits a task (with the drafted note) only when every check passed and the
// reviewer ended with "VERDICT: CLEAN", and opens the pull request when every task is done. On a
// failed check, a review finding or a missing draft, it stops and asks as usual. Merging stays
// with the owner.
//
// Commands and agents come from factory.config.json: testCommand, countPattern,
// drafterCommand, planReviewerCommand and implementerName. Decisions are logged in
// .factory/run-<change>.log. Before the close-out, the owner confirms that each needed operational
// concern was delivered and verified; the answers are posted on the pull request.

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { readCounts } from './factory-counts.mjs';

const { values: args } = parseArgs({
  options: {
    change: { type: 'string' },
    auto: { type: 'boolean', default: false },
    answers: { type: 'string' },
    'trust-prompts': { type: 'boolean', default: false },
    'skip-plan-review': { type: 'boolean', default: false },
    'no-teach-back': { type: 'boolean', default: false },
    'close-out': { type: 'boolean', default: false },
    'record-ci': { type: 'boolean', default: false }, // older name for --close-out
    config: { type: 'string', default: 'factory.config.json' },
  },
});

if (!args.change) stop('Usage: node factory-run.mjs --change <change-name> [--auto] [--trust-prompts] [--skip-plan-review]', 2);

const config = JSON.parse(readFileSync(args.config, 'utf8'));
const change = args.change;
const changeDir = join('openspec', 'changes', change);
const tasksFile = join(changeDir, 'tasks.md');
const outDir = '.factory';
const logFile = join(outDir, `run-${change}.log`);
const summaryFile = join(outDir, `summary-${change}.md`);
const opsFile = join(outDir, `ops-${change}.json`);
const archDecisionFile = join(outDir, `architecture-${change}.json`);
const planApprovedFile = join(outDir, `plan-approved-${change}`); // with --answers, gate 1 runs once
const OPS = ['Metrics', 'Alerts', 'Performance', 'Scalability'];
mkdirSync(outDir, { recursive: true });
mkdirSync('prompts', { recursive: true });

// Answers are read one line at a time from a queue, so typed and piped answers behave the same,
// and the terminal stays in its normal mode for the editor and the loop.
const rl = createInterface({ input: process.stdin, terminal: false });
const pendingLines = [];
const waiting = [];
let inputClosed = false;
rl.on('line', (line) => (waiting.length > 0 ? waiting.shift()(line) : pendingLines.push(line)));
rl.on('close', () => {
  inputClosed = true;
  while (waiting.length > 0) waiting.shift()(null);
});

function nextLine(prompt) {
  process.stdout.write(prompt);
  const echo = (line) => {
    if (!process.stdin.isTTY && line !== null) process.stdout.write(`${line}\n`);
    return line;
  };
  if (pendingLines.length > 0) return Promise.resolve(echo(pendingLines.shift()));
  if (inputClosed) return Promise.resolve(null);
  return new Promise((resolve) => waiting.push((line) => resolve(echo(line))));
}

// ---------- answers from a file (factory-ci.mjs) ----------
// With --answers <file>, each question that has a key takes its answer from the file instead of
// the terminal, and each answer is used once. A question with no answer in the file is written to
// .factory/question.md with what the owner needs to decide it, and the driver exits with code 3,
// so factory-ci.mjs can post it on the pull request. Nothing waits for a terminal.
const answers = args.answers ? JSON.parse(readFileSync(args.answers, 'utf8')) : undefined;
let questionContext = ''; // what the owner needs to see to answer the next question

function needAnswer(key, question, choices) {
  const lines = [
    `<!-- factory-question: ${key ?? 'none'} -->`,
    `**${question}**`,
    '',
    ...(choices ? Object.entries(choices).map(([k, label]) => `- \`${k}\`: ${label}`) : ['(Write the answer in your own words.)']),
    ...(questionContext ? ['', questionContext] : []),
  ];
  writeFileSync(join(outDir, 'question.md'), `${lines.join('\n')}\n`);
  log(`Needs the owner: ${key ?? question}`);
  console.log(`\nNeeds the owner's answer (${key ?? 'no key'}): ${question}\nSaved to ${join(outDir, 'question.md')}.`);
  process.exit(3);
}

function answerFor(key, question, choices) {
  if (!key || !(key in answers)) needAnswer(key, question, choices);
  const value = String(answers[key]).trim();
  delete answers[key];
  if (choices && !(value in choices)) stop(`The answer "${value}" for ${key} is not one of: ${Object.keys(choices).join(', ')}.`);
  console.log(`\n${question}\n> ${value}   (from the owner's comment)`);
  log(`Answer for ${key} from the owner's comment: ${value}`);
  questionContext = '';
  return value;
}

// ---------- helpers ----------

function stop(message, code = 1) {
  console.log(message);
  process.exit(code);
}

function log(message) {
  appendFileSync(logFile, `${new Date().toISOString()}  ${message}\n`);
}

function run(command, input) {
  return spawnSync(command, {
    shell: true,
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
}

function git(command) {
  const result = run(`git ${command}`);
  if (result.status !== 0) stop(`git ${command} failed:\n${result.stderr}`);
  return result.stdout.trim();
}

async function ask(question, choices, key) {
  // choices: { a: 'approve', e: 'edit', ... }. Returns the chosen key.
  if (answers) return answerFor(key, question, choices);
  const menu = Object.entries(choices).map(([key, label]) => `[${key}] ${label}`).join('  ');
  for (;;) {
    const line = await nextLine(`\n${question}\n${menu}\n> `);
    if (line === null) stop('\nNo more input. Stopped; nothing else was changed.');
    const answer = line.trim().toLowerCase();
    if (answer in choices) return answer;
    console.log(`Please type one of: ${Object.keys(choices).join(', ')}`);
  }
}

async function askText(question, key) {
  if (answers) return answerFor(key, question);
  const line = await nextLine(`${question}\n> `);
  if (line === null) stop('\nNo more input. Stopped; nothing else was changed.');
  return line.trim();
}

function currentCounts() {
  const result = run(config.testCommand);
  return readCounts(`${result.stdout ?? ''}${result.stderr ?? ''}`, config.countPattern);
}

// Auto mode (--auto) goes on by itself only when every check passed and the reviewer ended with
// "VERDICT: CLEAN". Anything else, and the driver stops and asks the owner as usual.
function reviewIsClean() {
  const file = join(outDir, 'review.md');
  if (!existsSync(file)) return false;
  const verdicts = readFileSync(file, 'utf8').match(/^\s*VERDICT:\s*(CLEAN|FINDINGS)\s*$/gm) ?? [];
  return verdicts.length > 0 && /CLEAN/.test(verdicts[verdicts.length - 1]);
}

// Teach-back: the owner says it in their own words. Writing it is what makes it stick, and the
// answer goes into the record (the pull request or the commit). --no-teach-back skips it.
async function teachBack(question, key) {
  if (args['no-teach-back']) return '';
  if (answers) {
    const answer = await askText(question, key);
    if (answer.length < 15) needAnswer(key, `${question} (at least one full sentence)`);
    return answer;
  }
  for (;;) {
    const answer = await askText(`\n${question}\n(One or two sentences in your own words. If you can't write them yet, read the diff or the plan first.)`);
    if (answer.length >= 15) return answer;
    console.log('Please write at least one full sentence.');
  }
}

// Gate 3 note: an agent drafts one or two sentences on what changed and why; the owner accepts,
// edits or replaces them. Writing your own is still one key away for the tasks that matter most.
async function taskNote(task, promptFile, autoAccept = false) {
  if (args['no-teach-back']) return '';
  let draft = '';
  if (config.drafterCommand) {
    const diff = run('git diff');
    const added = run('git ls-files --others --exclude-standard').stdout.split('\n').filter((f) => f && !matchesAny(f, config.ignoredPaths ?? ['.factory/*', 'prompts/*']));
    const request = [
      `Write the body of a commit message for task ${task.id} of the OpenSpec change "${change}": one or two plain sentences saying what changed and why.`,
      `The task: ${task.text}`,
      `The prompt the implementer followed is in ${promptFile}, and the review is in ${join(outDir, 'review.md')}.`,
      added.length > 0 ? `New files (read them): ${added.join(', ')}` : '',
      'The diff of changed files:',
      (diff.stdout ?? '').slice(0, 20000),
      '',
      'Write for someone who will read the git history later: say what the code or tests now do, not how the task was carried out. No headings, no lists, no preamble; under 60 words.',
    ].join('\n');
    console.log('\nDrafting the commit note...');
    const result = run(config.drafterCommand, request);
    if (result.status === 0) draft = (result.stdout ?? '').trim().replace(/^["']|["']$/g, '');
  }
  if (!draft) return teachBack(`In your own words: what changed in task ${task.id}, and why?`, `note.${task.id}`);
  const noteFile = join(outDir, `note-${change}-task-${task.id}.md`);
  writeFileSync(noteFile, `${draft}\n`);
  if (autoAccept) {
    console.log(`\nCommit note for task ${task.id} (drafted, accepted in auto mode):\n  ${draft.split('\n').join('\n  ')}`);
    log(`Gate 3 task ${task.id}: drafted note accepted (auto)`);
    return draft;
  }
  for (;;) {
    console.log(`\nCommit note for task ${task.id}:\n  ${readFileSync(noteFile, 'utf8').trim().split('\n').join('\n  ')}`);
    const choice = await ask('Use this note?', { a: 'accept it', e: 'edit it', w: 'write my own' }, `noteChoice.${task.id}`);
    if (choice === 'a') {
      log(`Gate 3 task ${task.id}: drafted note accepted`);
      return readFileSync(noteFile, 'utf8').trim();
    }
    if (choice === 'e') {
      openEditor(noteFile);
      log(`Gate 3 task ${task.id}: drafted note edited`);
      continue;
    }
    log(`Gate 3 task ${task.id}: owner wrote the note`);
    return teachBack(`In your own words: what changed in task ${task.id}, and why?`, `note.${task.id}`);
  }
}

// ---------- operational concerns ----------

// The proposal's "## Operational concerns" section, or undefined when it has none.
function operationalSection() {
  const proposal = join(changeDir, 'proposal.md');
  if (!existsSync(proposal)) return undefined;
  const text = readFileSync(proposal, 'utf8');
  const m = /^##\s+Operational concerns\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text);
  return m ? m[1].trim() : undefined;
}

function readOps() {
  return existsSync(opsFile) ? JSON.parse(readFileSync(opsFile, 'utf8')) : undefined;
}

const neededOps = () => Object.entries(readOps() ?? {}).filter(([, v]) => v === 'needed').map(([k]) => k);

// Asks the owner which concerns the change needs. Returns true, or the name of a concern that is
// needed but missing from the plan.
async function confirmOps() {
  const section = operationalSection();
  console.log('\n=== Operational concerns ===');
  console.log(section ?? `(The proposal has no "## Operational concerns" section.)`);
  const found = {};
  for (const concern of OPS) {
    questionContext = `The plan's "Operational concerns" section:\n\n${section ?? '(missing)'}`;
    const choice = await ask(`${concern}: does this change need it?`, {
      n: 'not needed',
      y: 'needed, and the plan covers it',
      f: 'needed, but the plan misses it (stop to fix the plan)',
    }, `ops.${concern}`);
    if (choice === 'f') {
      log(`Gate 1 operational: ${concern} needed but missing from the plan`);
      return concern;
    }
    found[concern] = choice === 'y' ? 'needed' : 'not needed';
  }
  writeFileSync(opsFile, `${JSON.stringify(found, null, 2)}\n`);
  log(`Gate 1 operational: ${OPS.map((c) => `${c} ${found[c]}`).join(', ')}`);
  return true;
}

// ---------- architecture fit ----------

// The proposal's "## Architecture fit" section, or undefined when it has none.
function architectureFitSection() {
  const proposal = join(changeDir, 'proposal.md');
  if (!existsSync(proposal)) return undefined;
  const m = /^##\s+Architecture fit\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(readFileSync(proposal, 'utf8'));
  return m ? m[1].trim() : undefined;
}

const readArchDecision = () => (existsSync(archDecisionFile) ? JSON.parse(readFileSync(archDecisionFile, 'utf8')) : undefined);

// The "## Principles" section of an architecture page, or '' when it has none.
function principlesOf(text) {
  const m = /^##\s+Principles\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text);
  return m ? m[1].trim() : '';
}

// Something to respect: a "Principles" section with content (comments don't count), or at least
// one decision record. A project without either skips the architecture checks.
function hasArchitectureToRespect() {
  const archFile = join('docs', 'architecture.md');
  const principles = existsSync(archFile) ? principlesOf(readFileSync(archFile, 'utf8')).replace(/<!--[\s\S]*?-->/g, '').trim() : '';
  const adrDir = join('docs', 'adr');
  const records = existsSync(adrDir) ? readdirSync(adrDir).filter((f) => /^\d{4}-.*\.md$/.test(f)) : [];
  return principles.length > 0 || records.length > 0;
}

// Asks whether the change departs from docs/architecture.md and the decision records.
// Returns true, or 'fix' when the owner wants the departure taken out of the plan.
async function confirmArchitecture() {
  if (!hasArchitectureToRespect()) {
    log('Gate 1 architecture: no principles or decision records yet; skipped');
    return true;
  }
  console.log('\n=== Architecture fit ===');
  console.log(architectureFitSection() ?? '(The proposal has no "## Architecture fit" section.)');
  questionContext = `The plan's "Architecture fit" section:\n\n${architectureFitSection() ?? '(missing)'}`;
  const choice = await ask('Does this change depart from docs/architecture.md or a decision record in docs/adr/?', {
    n: 'no, it follows the architecture',
    y: 'yes, and I approve the departure (a decision record is drafted at the close-out)',
    f: 'yes, and it should not (have an agent take the departure out of the plan)',
  }, 'architecture');
  if (choice === 'f') {
    log('Gate 1 architecture: departure not approved; fix requested');
    return 'fix';
  }
  const decision = choice === 'y'
    ? { departs: true, reason: await askText('What is the departure, and why do you approve it?', 'architectureReason') }
    : { departs: false };
  writeFileSync(archDecisionFile, `${JSON.stringify(decision, null, 2)}\n`);
  log(`Gate 1 architecture: ${decision.departs ? `departure approved: ${decision.reason}` : 'follows the architecture'}`);
  return true;
}

function matchesAny(file, patterns) {
  return patterns.some((p) => {
    const escaped = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`, 'i').test(file);
  });
}

// Uncommitted files, leaving out the script's output and the prompt files.
function uncommittedFiles() {
  const result = run('git status --porcelain --untracked-files=all');
  if (result.status !== 0) stop(`git status failed:\n${result.stderr}`);
  // Not trimmed: each line starts with a two-letter status that may begin with a space.
  return result.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).replace(/^.* -> /, ''))
    .filter((f) => !matchesAny(f, config.ignoredPaths ?? ['.factory/*', 'prompts/*']));
}

function readTasks() {
  const lines = readFileSync(tasksFile, 'utf8').split('\n');
  return lines
    .map((line) => /^- \[( |x)\] (\d+(?:\.\d+)*) (.*)$/.exec(line))
    .filter(Boolean)
    .map((m) => ({ done: m[1] === 'x', id: m[2], text: m[3] }));
}

function tickTask(id) {
  const text = readFileSync(tasksFile, 'utf8');
  const updated = text.replace(new RegExp(`^- \\[ \\] ${id.replace(/\./g, '\\.')} `, 'm'), `- [x] ${id} `);
  writeFileSync(tasksFile, updated);
}

// The prompt file starts with one settings line that the owner can edit:
// <!-- factory: {"title": "...", "passed": 2, "failed": 2, "allow": ["src/a.ts"], "allowProtected": false} -->
function readSettings(promptFile) {
  const text = readFileSync(promptFile, 'utf8');
  const match = /<!--\s*factory:\s*(\{.*\})\s*-->/.exec(text);
  if (!match) return { error: 'The prompt file has no "<!-- factory: {...} -->" settings line.' };
  let s;
  try {
    s = JSON.parse(match[1]);
  } catch (e) {
    return { error: `The settings line is not valid JSON: ${e.message}` };
  }
  const problems = [];
  if (typeof s.title !== 'string' || !s.title.trim()) problems.push('"title" must be a commit title');
  if (!Number.isInteger(s.passed) || s.passed < 0) problems.push('"passed" must be a whole number');
  if (!Number.isInteger(s.failed) || s.failed < 0) problems.push('"failed" must be a whole number');
  if (!Array.isArray(s.allow) || s.allow.length === 0 || !s.allow.every((p) => typeof p === 'string')) {
    problems.push('"allow" must list at least one path or pattern');
  }
  if (problems.length > 0) return { error: `Fix the settings line: ${problems.join('; ')}.` };
  return { settings: { ...s, allowProtected: s.allowProtected === true } };
}

function draftPrompt(task, counts, promptFile) {
  const earlier = existsSync('prompts')
    ? readdirSync('prompts').filter((f) => f.endsWith('.md') && f !== 'readme-test.md')
    : [];
  const request = [
    `You are drafting the implementer's prompt for task ${task.id} of the OpenSpec change "${change}".`,
    `The task, as written in ${tasksFile}:`,
    `  ${task.id} ${task.text}`,
    '',
    'Read first: AGENTS.md, and every file in ' + changeDir + ' (proposal, design, the spec deltas and tasks.md). Then read the source and test files this task touches.',
    earlier.length > 0
      ? `Earlier prompts in prompts/ show the expected style and level of detail: ${earlier.join(', ')}. Read at least one.`
      : 'There are no earlier prompts. Write clear numbered sections and end with a "Rules for this task" list.',
    '',
    `Before this task, the test command reports ${counts.passed} passed and ${counts.failed} failed. "Failed" means every test or scenario that did not pass, including undefined ones.`,
    '',
    'Write a prompt for this task only. It must:',
    '- say which files to change, and tell the implementer to change no others',
    '- say what not to build yet, so the task stays small',
    '- say how many tests pass and fail after the task, and why the failing ones fail. Do not say that no step may be skipped: test runners skip the steps after a failing step',
    '- tell the implementer not to edit tasks.md, not to run the test command (the calling script runs it), and not to commit',
    '- name the principles in docs/architecture.md and the decision records in docs/adr/ that this task must respect, if any apply',
    neededOps().length > 0
      ? `- cover the operational concerns the owner confirmed as needed (${neededOps().join(', ')}) wherever this task touches them: name the metric, the alert condition or the performance or scalability target from the proposal, and say how the task verifies it. If this task touches none of them, say so in one line`
      : '- leave out metrics, alerts, performance and scalability: the owner confirmed this change needs none of them',
    '- tell the implementer not to edit scenario files unless this task is to write scenarios, and to stop and say so if a scenario looks wrong',
    '',
    'Output format. The very first line must be this settings line, filled in:',
    '<!-- factory: {"title": "<commit title, imperative, under 60 characters>", "passed": <whole-suite count after this task>, "failed": <whole-suite count after this task>, "allow": ["<each file or glob the task may change>"], "allowProtected": <true only if the task writes or changes scenario files>} -->',
    'Then a blank line, then the prompt in Markdown. Output nothing else: no preamble and no closing remarks.',
  ].join('\n');

  const result = run(config.drafterCommand, request);
  if (result.status !== 0) return { error: `The drafter exited with code ${result.status}.\n${result.stderr ?? ''}` };
  const out = result.stdout ?? '';
  const start = out.search(/<!--\s*factory:/);
  if (start < 0) return { error: 'The drafter did not return a settings line. Its output is in .factory/draft-output.md.', raw: out };
  writeFileSync(promptFile, out.slice(start).trimEnd() + '\n');
  return {};
}

function openEditor(file) {
  const editor = process.env.VISUAL || process.env.EDITOR || (process.platform === 'win32' ? 'notepad' : 'nano');
  spawnSync(`${editor} "${file}"`, { shell: true, stdio: 'inherit' });
}

function runLoop(promptFile, s) {
  const loopArgs = ['factory-loop.mjs', '--prompt', promptFile, '--passed', String(s.passed), '--failed', String(s.failed)];
  for (const p of s.allow) loopArgs.push('--allow', p);
  if (s.allowProtected) loopArgs.push('--allow-protected');
  // The loop needs no input from the terminal; its agents get their prompts on a pipe.
  const result = spawnSync(process.execPath, loopArgs, { stdio: ['ignore', 'inherit', 'inherit'] });
  return result.status;
}

function discardChanges() {
  // Puts tracked files back and removes new files, but keeps prompts/ and .factory/.
  git('checkout -- .');
  git('clean -fd -e prompts -e .factory');
}

// With --answers (run from GitHub), each commit is pushed right away, so work survives a runner
// that stops in the middle of a run: the next run starts from what is on GitHub.
function pushNow(what) {
  if (!answers) return;
  const branch = git('rev-parse --abbrev-ref HEAD');
  const pushed = spawnSync('git', ['push', '-q', '-u', 'origin', branch], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (pushed.status !== 0) stop(`git push failed after ${what}, so the run stopped:\n${pushed.stderr}`);
  log(`Pushed ${branch} after ${what}`);
}

function commitTask(task, s, ownerNote) {
  tickTask(task.id);
  git('add -A');
  const message = [
    s.title,
    '',
    ...(ownerNote ? [ownerNote, ''] : []),
    `Task ${task.id} of the OpenSpec change ${change}.`,
    '',
    `Agent: ${config.implementerName ?? 'Codex'}`,
  ].join('\n');
  const result = spawnSync('git', ['commit', '-q', '-F', '-'], { input: message, encoding: 'utf8' });
  if (result.status !== 0) stop(`git commit failed:\n${result.stderr}`);
  pushNow(`task ${task.id}`);
  return git('rev-parse --short HEAD');
}

// The repository's default branch, from the remote, so a repo that does not use "main" works.
let cachedDefaultBranch;
function defaultBranch() {
  if (cachedDefaultBranch) return cachedDefaultBranch;
  const fromRemote = run('git symbolic-ref --short refs/remotes/origin/HEAD');
  if (fromRemote.status === 0 && fromRemote.stdout.trim()) {
    cachedDefaultBranch = fromRemote.stdout.trim().replace(/^origin\//, '');
  } else {
    const fromGh = run('gh repo view --json defaultBranchRef --jq .defaultBranchRef.name');
    cachedDefaultBranch = fromGh.status === 0 && fromGh.stdout.trim() ? fromGh.stdout.trim() : 'main';
  }
  return cachedDefaultBranch;
}

// ---------- Gate 5: record the CI result ----------

// Requirement IDs that the change adds or modifies, from the headings in its spec deltas.
function changedRequirements() {
  const pattern = new RegExp(`^### Requirement: (${config.requirementPattern ?? 'REQ-\\d+'})`, 'gm');
  const ids = new Set();
  const specsDir = join(changeDir, 'specs');
  if (!existsSync(specsDir)) return [];
  for (const file of readdirSync(specsDir, { recursive: true })) {
    if (!String(file).endsWith('spec.md')) continue;
    const text = readFileSync(join(specsDir, String(file)), 'utf8');
    for (const section of text.split(/^## /m)) {
      if (!/^(ADDED|MODIFIED)\b/.test(section)) continue;
      for (const m of section.matchAll(pattern)) ids.add(m[1]);
    }
  }
  return [...ids];
}

// Sets the "Latest result" and "Date" cells of each requirement's row.
function updateTraceMatrix(file, ids, result, date) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const header = lines.findIndex((l) => l.startsWith('|') && /Latest result/.test(l) && /Date/.test(l));
  if (header < 0) return { error: `No table with "Latest result" and "Date" columns in ${file}.` };
  const names = lines[header].split('|').map((c) => c.trim());
  const resultCol = names.indexOf('Latest result');
  const dateCol = names.indexOf('Date');
  const updated = [];
  for (let i = header + 2; i < lines.length && lines[i].startsWith('|'); i++) {
    const cells = lines[i].split('|');
    const id = cells[1]?.trim();
    if (!ids.includes(id)) continue;
    cells[resultCol] = ` ${result} `;
    cells[dateCol] = ` ${date} `;
    lines[i] = cells.join('|');
    updated.push(id);
  }
  writeFileSync(file, lines.join('\n'));
  return { updated, missing: ids.filter((id) => !updated.includes(id)) };
}

function hasTool(command) {
  return spawnSync(command, ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0;
}

// Waits for the pull request's CI. Returns the passing run on the pushed commit, or undefined.
async function waitForCi(branch) {
  const head = git('rev-parse HEAD');
  const upstream = run('git rev-parse @{u}');
  if (upstream.status !== 0 || upstream.stdout.trim() !== head) {
    console.log('This branch has commits that are not pushed. Push them, then run with --close-out.');
    return undefined;
  }
  // GitHub takes a moment to register the checks of a new pull request.
  for (let i = 0; i < 20; i++) {
    const checks = run(`gh pr checks ${branch}`);
    if (!/no checks reported/i.test(`${checks.stdout}${checks.stderr}`)) break;
    await sleep(15000);
  }
  console.log('\nWaiting for CI (this can take a few minutes)...');
  const watch = spawnSync('gh', ['pr', 'checks', branch, '--watch', '--interval', '30'], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (watch.status !== 0) {
    log('Gate 5: CI did not pass; nothing done');
    console.log('CI did not pass, so nothing was closed out. Fix the failure, push, and run with --close-out.');
    return undefined;
  }
  const runs = JSON.parse(run(`gh run list --branch ${branch} --limit 20 --json databaseId,headSha,conclusion`).stdout || '[]');
  const ci = runs.find((r) => r.headSha === head && r.conclusion === 'success');
  if (!ci) console.log(`Could not find a successful CI run for ${head.slice(0, 7)}. Close out by hand.`);
  return ci ? { id: ci.databaseId, sha: head.slice(0, 7) } : undefined;
}

function draftLessons(ids) {
  const reviews = existsSync(outDir)
    ? readdirSync(outDir).filter((f) => f.startsWith(`review-${change}-`) || f === `plan-review-${change}.md`).map((f) => join(outDir, f))
    : [];
  const request = [
    `Draft the lessons-learned section for the OpenSpec change "${change}", which covers ${ids.join(', ')}.`,
    'Read: docs/lessons-learned.md (for the style), ' + changeDir + ` (proposal, design, specs, tasks), the owner's summary ${summaryFile} if it exists, the run log ${logFile}, the prompts in prompts/ for this change (an "Owner's note (redo)" marks a task that was redone), and these reviews: ${reviews.join(', ') || 'none saved'}.`,
    'Run nothing and change nothing; also read `git log` output if it is given below.',
    '',
    'Write one section that starts with "## <requirement ID>: <requirement title>" and a line naming the change.',
    'Then list each lesson as a rule to follow next time, in bold, followed by what happened and the commit or pull request it came from.',
    'Include only lessons that the logs, reviews and prompts show. Do not invent any. If there are none, write the heading and "No new lessons."',
    'Output only the section, with no preamble.',
    '',
    'git log for this branch:',
    run(`git log --format="%h %s" ${defaultBranch()}..HEAD`).stdout ?? '',
  ].join('\n');
  const result = run(config.drafterCommand, request);
  if (result.status !== 0) return undefined;
  const out = result.stdout ?? '';
  const start = out.search(/^## /m);
  return start < 0 ? undefined : out.slice(start).trim();
}

function nextAdrNumber() {
  const dir = join('docs', 'adr');
  const numbers = existsSync(dir) ? readdirSync(dir).map((f) => Number(/^(\d{4})-/.exec(f)?.[1] ?? 0)) : [];
  return Math.max(0, ...numbers) + 1;
}

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}

// Decision records: the drafter returns one or more records separated by "=====", or NO DECISIONS.
function draftDecisionRecords(ids, firstNumber) {
  const request = [
    `Draft architecture decision records for the OpenSpec change "${change}" (${ids.join(', ')}).`,
    `Read: AGENTS.md, docs/decisions.md, every file in docs/adr/ (for the style), ${changeDir} (especially design.md), the owner's summary ${summaryFile} if it exists, and the source files the change touched. Run nothing and change nothing.`,
    '',
    'Write one record for each significant design decision in this change that a future reader would need to understand the code: a choice between real options, or a rule that is easy to break by accident. Usually one or two; never more than three. Restate nothing already recorded in docs/adr/.',
    readArchDecision()?.departs
      ? `The owner approved a departure from the architecture: ${readArchDecision().reason} One record must cover it. If it overrides an earlier record, say so in its Context, and add the line "Supersedes: <earlier record number>" under its Status.`
      : '',
    `Number them from ${String(firstNumber).padStart(4, '0')}. Each record uses exactly this form:`,
    '',
    '# <number>. <short title>',
    '',
    `Date: ${new Date().toLocaleDateString('en-CA')}`,
    'Status: Accepted',
    `Change: ${change}`,
    '',
    '## Context',
    '## Options considered',
    '## Decision',
    '## Consequences',
    '',
    'Keep each record under 250 words, in plain language. Separate records with a line containing only "=====".',
    'If the change has no decision worth recording, output exactly: NO DECISIONS',
    'Output only the records, with no preamble.',
  ].join('\n');
  const result = run(config.drafterCommand, request);
  if (result.status !== 0) return undefined;
  const out = result.stdout ?? '';
  if (/^\s*NO DECISIONS\s*$/m.test(out) && !/^# \d/m.test(out)) return '';
  const start = out.search(/^# \d/m);
  return start < 0 ? undefined : out.slice(start).trim();
}

function draftArchitecture(ids) {
  const file = join('docs', 'architecture.md');
  const request = [
    `Update ${file} for the OpenSpec change "${change}" (${ids.join(', ')}). If the file does not exist, write it from the code.`,
    `Read: AGENTS.md, ${file} if it exists, every file in docs/adr/, ${changeDir}, the owner's summary ${summaryFile} if it exists, and the source files. Run nothing and change nothing.`,
    '',
    'The file describes the system as it is after this change, on one page:',
    '- "# Architecture", then a short overview of what the system does',
    '- a Mermaid diagram (```mermaid) of the main parts and how a request flows through them',
    '- each part: its responsibility and its file path',
    '- the rules that are easy to break, each pointing to its decision record in docs/adr/ when there is one',
    'Change only what this change affects, and keep the rest as it is. Use plain language.',
    readArchDecision()?.departs
      ? `The owner approved a departure from the architecture: ${readArchDecision().reason} Update the "Principles" section only as far as that departure requires.`
      : 'Keep the "Principles" section exactly as it is: this change was confirmed to follow the architecture.',
    'Output the complete file and nothing else.',
  ].join('\n');
  const result = run(config.drafterCommand, request);
  if (result.status !== 0) return undefined;
  const out = result.stdout ?? '';
  const start = out.search(/^# /m);
  return start < 0 ? undefined : `${out.slice(start).trim()}\n`;
}

// Shows a draft and lets the owner add it, edit it first, or leave it out. Returns true if added.
async function reviewDraft(draftFile, question, show, key) {
  for (;;) {
    show();
    const choice = await ask(question, { a: 'add it', e: 'edit it first', n: 'leave it out' }, key);
    if (choice === 'e') { openEditor(draftFile); continue; }
    return choice === 'a';
  }
}

// Before the merge: the owner confirms each needed concern was delivered and verified. The answers
// are posted on the pull request. Returns false if the owner stops to fix something first.
async function checkOpsDelivered(branch) {
  if (!readOps()) {
    console.log('\nThe operational concerns were not confirmed at gate 1. Confirm them now.');
    const ops = await confirmOps();
    if (ops !== true) {
      console.log(`Stopped. Add ${ops.toLowerCase()} to the change as a task, run it, push, and run with --close-out.`);
      return false;
    }
  }
  const ops = readOps();
  const lines = [];
  console.log('\n=== Operational concerns: before the merge ===');
  for (const concern of OPS) {
    if (ops[concern] !== 'needed') {
      lines.push(`- ${concern}: not needed`);
      continue;
    }
    const choice = await ask(`${concern} was confirmed as needed. Is it delivered and verified (code, test or scenario)?`, {
      y: 'yes',
      n: 'no, stop to fix it',
      x: 'no, but merge anyway with a reason',
    }, `delivered.${concern}`);
    if (choice === 'n') {
      log(`Gate 5 operational: ${concern} not delivered; stopped`);
      console.log(`Stopped. Add ${concern.toLowerCase()} as a task, run it, push, and run with --close-out.`);
      return false;
    }
    if (choice === 'x') {
      const reason = await askText(`Why merge without ${concern.toLowerCase()}?`, `deliveredReason.${concern}`);
      lines.push(`- ${concern}: needed, NOT delivered. Owner's reason: ${reason}`);
    } else {
      lines.push(`- ${concern}: needed, delivered and verified (owner confirmed)`);
    }
  }
  log(`Gate 5 operational: ${lines.map((l) => l.slice(2)).join('; ')}`);
  const comment = [
    ...(answers ? ['> Posted by the factory (factory-run.mjs) from the owner\'s /factory close-out comment.', ''] : []),
    '**Operational concerns, checked by the owner before the merge**', '', ...lines,
  ].join('\n');
  writeFileSync(join(outDir, `ops-check-${change}.md`), `${comment}\n`);
  if (spawnSync('gh', ['pr', 'comment', branch, '--body', comment], { stdio: ['ignore', 'ignore', 'inherit'] }).status !== 0) {
    console.log('Could not post the check on the pull request; it is saved in .factory/.');
  }
  return true;
}

// The pull request for this branch: { number, state, url }, or undefined.
function pullRequestFor(branch) {
  const result = run(`gh pr view ${branch} --json number,state,url`);
  if (result.status !== 0) return undefined;
  try {
    return JSON.parse(result.stdout);
  } catch {
    return undefined;
  }
}

async function closeOut(branch) {
  if (!hasTool('gh')) {
    console.log('\nThe GitHub CLI (gh) is not installed, so the close-out cannot wait for CI. Record the result, add lessons and archive by hand before merging.');
    return;
  }
  const ids = changedRequirements();
  const start = await ask(`Wait for CI on ${branch}, then close out ${change} (trace matrix, lessons, archive)?`, { y: 'yes', n: 'no' }, 'closeOut');
  log(`Gate 5: ${start === 'y' ? 'waiting for CI' : 'close-out skipped'}`);
  if (start === 'n') return;
  const pr = pullRequestFor(branch);
  const alreadyMerged = pr?.state === 'MERGED';
  if (alreadyMerged) {
    console.log(`\nPull request #${pr.number} is already merged. The close-out will go into a new pull request from ${branch}.`);
    log(`Gate 5: pull request #${pr.number} already merged; close-out goes into a new pull request`);
  }
  const ci = await waitForCi(branch);
  if (!ci) return;
  if (!(await checkOpsDelivered(branch))) return;
  const done = [];

  // 1. Trace matrix
  const traceFile = join('docs', 'trace-matrix.md');
  if (ids.length > 0 && existsSync(traceFile)) {
    const counts = currentCounts();
    if (!counts) stop('Could not read the local test counts for the result line.');
    const total = counts.passed + counts.failed;
    const result = `Pass: CI run ${ci.id} at \`${ci.sha}\`, ${counts.passed}/${total} scenarios`;
    const date = new Date().toLocaleDateString('en-CA');
    console.log(`\nTrace matrix: ${ids.join(', ')} -> ${result} (${date})`);
    if ((await ask('Record this in the trace matrix?', { y: 'yes', n: 'no' }, 'trace')) === 'y') {
      const update = updateTraceMatrix(traceFile, ids, result, date);
      if (update.error) console.log(update.error);
      else {
        if (update.missing.length > 0) console.log(`No row for ${update.missing.join(', ')}. Add those rows by hand.`);
        if (update.updated.length > 0) done.push(`CI run ${ci.id} recorded for ${update.updated.join(', ')}`);
      }
    }
  } else {
    console.log(`\nNo requirements in ${changeDir}/specs, or no ${traceFile}: nothing to record.`);
  }

  // 2. Lessons
  const lessonsFile = join('docs', 'lessons-learned.md');
  let lessonsDrafted = false;
  if (existsSync(lessonsFile) && config.drafterCommand && (await ask('Have an agent draft the lessons section?', { y: 'yes', n: 'no' }, 'lessons')) === 'y') {
    console.log('Drafting lessons...');
    const section = draftLessons(ids);
    if (!section) console.log('The drafter returned no section. Add the lessons by hand.');
    else {
      const draftFile = join(outDir, `lessons-${change}.md`);
      writeFileSync(draftFile, `${section}\n`);
      for (;;) {
        console.log(`\n${readFileSync(draftFile, 'utf8')}`);
        const choice = await ask('Add this section to the lessons?', { a: 'add it', e: 'edit it first', n: 'leave it out' }, 'lessonsAdd');
        if (choice === 'e') { openEditor(draftFile); continue; }
        if (choice === 'a') {
          const current = readFileSync(lessonsFile, 'utf8').trimEnd();
          writeFileSync(lessonsFile, `${current}\n\n${readFileSync(draftFile, 'utf8').trim()}\n`);
          done.push('lessons added');
          lessonsDrafted = true;
        }
        break;
      }
    }
  }

  // 3. Decision records
  let recordsDrafted = false;
  if (config.drafterCommand && (await ask('Have an agent draft decision records (docs/adr/) for this change?', { y: 'yes', n: 'no' }, 'adr')) === 'y') {
    console.log('Drafting decision records...');
    const first = nextAdrNumber();
    const records = draftDecisionRecords(ids, first);
    if (records === undefined) console.log('The drafter returned no records. Write them by hand if the change made a real design choice.');
    else if (records === '') console.log('The drafter found no decision worth recording.');
    else {
      const draftFile = join(outDir, `adr-${change}.md`);
      writeFileSync(draftFile, `${records}\n`);
      const added = await reviewDraft(draftFile, 'Add these decision records?', () => console.log(`\n${readFileSync(draftFile, 'utf8')}`), 'adrAdd');
      if (added) {
        mkdirSync(join('docs', 'adr'), { recursive: true });
        const parts = readFileSync(draftFile, 'utf8').split(/^=====\s*$/m).map((r) => r.trim()).filter(Boolean);
        const files = [];
        parts.forEach((record, i) => {
          const title = /^# (?:\d+\.\s*)?(.*)$/m.exec(record)?.[1] ?? `decision ${i + 1}`;
          const number = String(first + i).padStart(4, '0');
          const name = join('docs', 'adr', `${number}-${slug(title)}.md`);
          writeFileSync(name, `${record.replace(/^# \d+\./m, `# ${Number(number)}.`)}\n`);
          files.push(name);
        });
        done.push(`decision records added (${files.length})`);
        recordsDrafted = true;
      }
    }
  }

  // 4. Architecture
  let architectureDrafted = false;
  if (config.drafterCommand && (await ask('Have an agent update docs/architecture.md for this change?', { y: 'yes', n: 'no' }, 'architectureUpdate')) === 'y') {
    console.log('Drafting the architecture update...');
    const text = draftArchitecture(ids);
    if (!text) console.log('The drafter returned nothing usable. Update docs/architecture.md by hand.');
    else {
      const archFile = join('docs', 'architecture.md');
      const draftFile = join(outDir, `architecture-${change}.md`);
      writeFileSync(draftFile, text);
      const show = () => {
        if (existsSync(archFile)) {
          const diff = run(`git diff --no-index --no-color -- "${archFile}" "${draftFile}"`);
          console.log(diff.stdout ? `\n${diff.stdout}` : '\nNo changes to docs/architecture.md.');
        } else {
          console.log(`\n(new file)\n${readFileSync(draftFile, 'utf8')}`);
        }
      };
      const principlesChanged = existsSync(archFile) && principlesOf(readFileSync(archFile, 'utf8')) !== principlesOf(text);
      if (principlesChanged && !readArchDecision()?.departs) {
        console.log('\nWARNING: this draft changes the "Principles" section, but no departure from the architecture was approved at gate 1. Edit the draft or leave it out unless you mean to change the principles.');
        log('Gate 5: architecture draft changes the principles without an approved departure');
      }
      if (await reviewDraft(draftFile, 'Use this architecture update?', show, 'architectureAdd')) {
        writeFileSync(archFile, readFileSync(draftFile, 'utf8'));
        done.push('architecture updated');
        architectureDrafted = true;
      }
    }
  }

  // 5. Archive
  if (!hasTool('openspec')) {
    console.log('\nThe OpenSpec CLI is not installed, so the change was not archived. Archive it before merging.');
  } else if ((await ask(`Validate and archive ${change}?`, { y: 'yes', n: 'no' }, 'archive')) === 'y') {
    const valid = run(`openspec validate ${change} --strict`);
    if (valid.status !== 0) {
      console.log(`Validation failed, so the change was not archived:\n${valid.stdout}${valid.stderr}`);
    } else {
      const archived = run(`openspec archive ${change} --yes`);
      console.log(archived.stdout);
      if (archived.status !== 0) console.log(`Archiving failed:\n${archived.stderr}`);
      else done.push('change archived and specs updated');
    }
  }

  if (done.length === 0) {
    console.log('\nNothing to commit.');
    return;
  }
  console.log(`\nClose-out changes:\n  ${uncommittedFiles().join('\n  ')}`);
  const commit = await ask('Commit and push the close-out?', { y: 'yes', n: 'no, undo all of it' }, 'commit');
  if (commit === 'n') {
    discardChanges();
    log('Gate 5: close-out undone');
    console.log('Undone.');
    return;
  }
  git('add -A');
  const message = [
    `Close out ${change}`,
    '',
    `${done.join('; ')}. CI run ${ci.id} passed at ${ci.sha}.`,
    '',
    'Agent: factory-run.mjs',
    ...(lessonsDrafted || recordsDrafted || architectureDrafted ? [`Agent: ${config.drafterName ?? 'Claude Code'}`] : []),
  ].join('\n');
  const committed = spawnSync('git', ['commit', '-q', '-F', '-'], { input: message, encoding: 'utf8' });
  if (committed.status !== 0) {
    // Leave nothing half-done: unstage and undo the close-out, so the next run starts clean.
    run('git reset -q');
    discardChanges();
    log('Gate 5: commit failed; close-out undone');
    stop(`git commit failed, so the close-out was undone:\n${committed.stderr}`);
  }
  const pushed = spawnSync('git', ['push', '-q'], { stdio: 'inherit' });
  const sha = git('rev-parse --short HEAD');
  log(`Gate 5: close-out committed ${sha} (${done.join('; ')})`);
  if (pushed.status !== 0) {
    console.log(`Committed ${sha}, but git push failed. Push it before merging.`);
    return;
  }
  if (!alreadyMerged) {
    console.log(`Committed and pushed ${sha}. CI runs once more on this commit; merge when it is green.`);
    return;
  }
  // The change's pull request was merged before the close-out, so the close-out needs its own.
  const body = [
    `Close-out for the OpenSpec change \`${change}\`, whose pull request #${pr.number} was merged before it.`,
    '',
    `${done.join('; ')}. CI run ${ci.id} passed at ${ci.sha}.`,
    '',
    'Merge when CI is green, with a merge commit.',
  ].join('\n');
  const created = spawnSync('gh', ['pr', 'create', '--base', defaultBranch(), '--head', branch, '--title', `Close out ${change}`, '--body', body], { stdio: ['ignore', 'inherit', 'inherit'] });
  log(`Gate 5: ${created.status === 0 ? 'opened a new pull request for the close-out' : 'could not open the close-out pull request'}`);
  console.log(created.status === 0
    ? `Committed and pushed ${sha}, and opened a pull request for it. Merge it when CI is green.`
    : `Committed and pushed ${sha}, but could not open a pull request. Open one from ${branch} into ${defaultBranch()}.`);
}

// ---------- Gate 1 helpers ----------

function reviewPlan() {
  console.log('\n=== Plan review (second agent, read-only) ===');
  const review = run(config.planReviewerCommand, [
    `Review the OpenSpec change in ${changeDir} against AGENTS.md, docs/decisions.md, docs/architecture.md and the decision records in docs/adr/ (where they exist) before any code is written.`,
    'Report only problems: requirements without a scenario, scenarios that could pass for the wrong reason, tasks too large to review in one sitting, wrong expected test counts, anything out of scope, a missing or vague "Operational concerns" section (metrics, alerts, performance, scalability: each needs a yes or no with a reason, and a measurable target with a verifying task when it is needed), and any departure from docs/architecture.md or a decision record that the "Architecture fit" section does not state.',
    'Do not edit any file.',
  ].join('\n'));
  const text = `${review.stdout ?? ''}${review.status !== 0 ? `\n(The plan reviewer exited with code ${review.status}.)\n${review.stderr ?? ''}` : ''}`;
  writeFileSync(join(outDir, `plan-review-${change}.md`), text);
  console.log(text);
}

// An agent revises the planning files. Only files inside the change folder may change. The owner
// sees the result and commits it, or discards it; either way the plan is reviewed again.
async function fixPlan(note) {
  const command = config.planFixerCommand ?? 'claude -p --tools Read,Grep,Glob,Edit,Write --permission-mode acceptEdits';
  const reviewFile = join(outDir, `plan-review-${change}.md`);
  console.log('\nRevising the plan...');
  const result = run(command, [
    `Revise the planning files of the OpenSpec change in ${changeDir}: proposal.md, design.md, the spec deltas under specs/, and tasks.md.`,
    existsSync(reviewFile) ? `The plan review is in ${reviewFile}.` : 'There is no saved plan review.',
    `The owner asks: ${note}`,
    '',
    'Read AGENTS.md, openspec/config.yaml (its rules apply to these files), docs/decisions.md and the source and tests the change touches. Then edit the planning files so they address the request, and keep them consistent with each other: when a scenario changes, update the tasks that write it and the expected test counts.',
    `Edit only files inside ${changeDir}. Do not write code, do not touch any other file, and run nothing.`,
    'When you are done, list what you changed and which review findings, if any, you did not address and why.',
  ].join('\n'));
  if (result.stdout) console.log(result.stdout);
  if (result.status !== 0) console.log(`(The plan fixer exited with code ${result.status}.)\n${result.stderr ?? ''}`);

  const changed = uncommittedFiles();
  const outside = changed.filter((f) => !f.startsWith(`${changeDir}/`));
  if (outside.length > 0) {
    console.log(`The agent changed files outside the plan, so all of its changes were discarded:\n  ${outside.join('\n  ')}`);
    discardChanges();
    log(`Gate 1 plan fix discarded: files outside the plan changed (${outside.join(', ')})`);
    return;
  }
  if (changed.length === 0) {
    console.log('The agent changed nothing.');
    log('Gate 1 plan fix: no changes');
    return;
  }
  if (hasTool('openspec')) {
    const valid = run(`openspec validate ${change} --strict`);
    console.log(valid.status === 0 ? 'The revised change validates.' : `The revised change does not validate:\n${valid.stdout}${valid.stderr}`);
  }
  for (;;) {
    console.log(`\nChanged:\n  ${changed.join('\n  ')}`);
    const choice = await ask('Keep the revised plan?', {
      v: 'view the full diff',
      c: 'commit it and review the plan again',
      d: 'discard it and choose again',
    }, 'planFixKeep');
    if (choice === 'v') {
      spawnSync('git', ['--no-pager', 'diff', '--', changeDir], { stdio: ['ignore', 'inherit', 'inherit'] });
      continue;
    }
    if (choice === 'd') {
      discardChanges();
      log('Gate 1 plan fix discarded by the owner');
      return;
    }
    git(`add -- ${changeDir}`);
    const message = [
      `Revise the ${change} plan after review`,
      '',
      `Owner's request: ${note}`,
      '',
      `Agent: ${config.drafterName ?? 'Claude Code'}`,
    ].join('\n');
    const committed = spawnSync('git', ['commit', '-q', '-F', '-'], { input: message, encoding: 'utf8' });
    if (committed.status !== 0) {
      run('git reset -q');
      discardChanges();
      stop(`git commit failed, so the revision was discarded:\n${committed.stderr}`);
    }
    const sha = git('rev-parse --short HEAD');
    pushNow('the plan fix');
    log(`Gate 1 plan fix committed ${sha}: ${note}`);
    console.log(`Committed ${sha}.`);
    return;
  }
}

// ---------- main ----------

if (!existsSync(tasksFile)) {
  stop(`No ${tasksFile}. Propose the change first (the openspec-propose skill), commit the planning files, then run this again.`);
}

const dirty = uncommittedFiles();
if (dirty.length > 0) {
  stop([
    `Commit or remove these first, so the loop's scope check only sees the agent's work:\n  ${dirty.join('\n  ')}`,
    'If a run was interrupted, "git status" and "git diff" show what it left. To throw all of it away: git checkout -- . && git clean -fd -e prompts -e .factory',
  ].join('\n'));
}

if (args['close-out'] || args['record-ci']) {
  await closeOut(git('rev-parse --abbrev-ref HEAD'));
  process.exit(0);
}

const branch = git('rev-parse --abbrev-ref HEAD');
if (branch === defaultBranch()) {
  git(`checkout -q -b ${change}`);
  console.log(`Created and switched to branch ${change}.`);
  log(`Created branch ${change}`);
}

let tasks = readTasks();
if (tasks.length === 0) stop(`No tasks found in ${tasksFile}. Tasks look like: "- [ ] 1.1 Do something".`);
log(`Run started on branch ${git('rev-parse --abbrev-ref HEAD')}; ${tasks.filter((t) => !t.done).length} open tasks`);

// Gate 1: the plan. Review, then approve, have an agent fix it, or quit; after a fix, review again.
if (tasks.every((t) => !t.done) && !(answers && existsSync(planApprovedFile))) {
  for (;;) {
    console.log(`\n=== Plan: ${change} ===`);
    for (const t of tasks) console.log(`  [ ] ${t.id} ${t.text.length > 110 ? `${t.text.slice(0, 107)}...` : t.text}`);
    if (!args['skip-plan-review'] && config.planReviewerCommand) reviewPlan();
    const reviewFile = join(outDir, `plan-review-${change}.md`);
    questionContext = existsSync(reviewFile) ? `Plan review (second agent, read-only):\n\n${readFileSync(reviewFile, 'utf8').trim()}` : '';
    const choice = await ask('Approve the plan?', {
      a: 'approve and start',
      f: 'have an agent fix the plan, then review it again',
      q: 'quit to fix the plan yourself',
    }, 'plan');
    log(`Gate 1 plan: ${{ a: 'approved', f: 'fix requested', q: 'stopped to fix the plan' }[choice]}`);
    if (choice === 'q') stop('Stopped. Fix the plan, commit it, and run this again.', 0);
    if (choice === 'f') {
      const note = await askText('What should the fix cover? Press Enter to address every finding in the review.', 'planFixNote');
      await fixPlan(note || 'Address every finding in the plan review.');
      tasks = readTasks();
      continue;
    }
    const ops = await confirmOps();
    if (ops !== true) {
      const fix = await ask(`${ops} is needed but missing from the plan.`, {
        f: `have an agent add ${ops.toLowerCase()} to the plan, then review it again`,
        q: 'quit to fix the plan yourself',
      }, 'opsFix');
      if (fix === 'q') stop('Stopped. Add the missing operational concern to the plan (proposal, specs and tasks), commit it, and run this again.', 0);
      await fixPlan(`Add ${ops.toLowerCase()} to the plan: in the proposal's "Operational concerns" section mark it as needed with a measurable target, and add a task that implements it and a task or scenario that verifies it, with the expected counts updated.`);
      tasks = readTasks();
      continue;
    }
    if ((await confirmArchitecture()) === 'fix') {
      await fixPlan('Take the departure from the approved architecture out of the plan: change the design so it follows docs/architecture.md and the decision records in docs/adr/, update the "Architecture fit" section to say so, and keep the tasks and expected counts consistent.');
      tasks = readTasks();
      continue;
    }
    break;
  }
  const summary = await teachBack('In your own words: what does this change do, and why this design?', 'summary');
  if (summary) {
    writeFileSync(summaryFile, `${summary}\n`);
    log(`Gate 1 owner's summary: ${summary}`);
  }
  writeFileSync(planApprovedFile, `${new Date().toISOString()}\n`);
}

// Tasks where auto mode stopped for the owner's decision, kept across runs so the pull request
// reports them even when the decision came in a later run (a retry from GitHub, say).
const decidedFile = join(outDir, `owner-decided-${change}.json`);
const ownerDecided = existsSync(decidedFile) ? JSON.parse(readFileSync(decidedFile, 'utf8')) : [];
for (const task of tasks) {
  if (task.done) continue;

  const promptFile = join('prompts', `${change}-task-${task.id}.md`);
  console.log(`\n=== Task ${task.id} ===\n${task.text}`);

  if (!existsSync(promptFile)) {
    const counts = currentCounts();
    if (!counts) stop('Could not read the test counts before drafting. Run the test command and check its output.');
    console.log(`\nDrafting the prompt (tests now: ${counts.passed} passed, ${counts.failed} failed)...`);
    const drafted = draftPrompt(task, counts, promptFile);
    if (drafted.error) {
      if (drafted.raw) writeFileSync(join(outDir, 'draft-output.md'), drafted.raw);
      stop(drafted.error);
    }
  } else {
    console.log(`\nUsing the existing prompt ${promptFile}.`);
  }
  if (answers && answers[`retryNote.${task.id}`]) {
    const note = String(answers[`retryNote.${task.id}`]).trim();
    delete answers[`retryNote.${task.id}`];
    appendFileSync(promptFile, `\n## Owner's note (retry)\n\n${note}\n`);
    log(`Gate 3 task ${task.id}: retry with the owner's note: ${note}`);
  }

  // Gate 2: the prompt
  let settings;
  for (;;) {
    const read = readSettings(promptFile);
    if (read.error) {
      console.log(read.error);
      questionContext = read.error;
      const choice = await ask(`Fix ${promptFile}?`, { e: 'edit it', q: 'quit' }, `promptFix.${task.id}`);
      if (choice === 'q') stop('Stopped.', 0);
      openEditor(promptFile);
      continue;
    }
    settings = read.settings;
    console.log(`\nPrompt: ${promptFile}`);
    console.log(`  Commit title: ${settings.title}`);
    console.log(`  Expected after the task: ${settings.passed} passed, ${settings.failed} failed`);
    console.log(`  May change: ${settings.allow.join(', ')}${settings.allowProtected ? ' (scenario files allowed)' : ''}`);
    if (args['trust-prompts'] || args.auto) {
      log(`Gate 2 task ${task.id}: prompt used without review (${args.auto ? '--auto' : '--trust-prompts'})`);
      break;
    }
    const choice = await ask('Run this task with this prompt?', { a: 'approve', e: 'edit the prompt', s: 'skip this task', q: 'quit' }, `prompt.${task.id}`);
    if (choice === 'e') { openEditor(promptFile); continue; }
    if (choice === 'q') { log(`Gate 2 task ${task.id}: stopped`); stop('Stopped. The prompt is saved; run this again to continue.', 0); }
    if (choice === 's') { log(`Gate 2 task ${task.id}: skipped`); settings = undefined; }
    else log(`Gate 2 task ${task.id}: prompt approved`);
    break;
  }
  if (!settings) continue;

  // Run the loop, then Gate 3: the result
  for (;;) {
    const exitCode = runLoop(promptFile, settings);
    const files = uncommittedFiles();
    console.log(`\n=== Task ${task.id}: ${exitCode === 0 ? 'all checks passed' : 'checks failed after every try'} ===`);
    console.log(files.length > 0 ? `Changed files:\n  ${files.join('\n  ')}` : 'No files changed.');
    console.log(`Review: ${join(outDir, 'review.md')}   Full diff: git diff`);

    const choices = exitCode === 0
      ? { c: 'commit and go on', r: 'redo on top of these changes, with a note', f: 'discard and redo fresh, with a note', d: 'discard and stop', s: 'stop and keep the changes' }
      : { r: 'redo on top of these changes, with a note', f: 'discard and redo fresh, with a note', e: 'edit the prompt, discard and redo', d: 'discard and stop', s: 'stop and keep the changes' };
    let choice;
    const autoAccepted = args.auto && exitCode === 0 && reviewIsClean();
    if (autoAccepted) {
      console.log('Auto mode: every check passed and the review is clean, so the task is committed.');
      log(`Gate 3 task ${task.id}: accepted (auto, review clean)`);
      choice = 'c';
    } else {
      if (args.auto) {
        const reason = exitCode !== 0 ? 'the checks failed' : 'the review reported findings (or gave no verdict)';
        console.log(`Auto mode: stopping for you, because ${reason}.`);
        log(`Gate 3 task ${task.id}: auto mode stopped, ${reason}`);
        if (!ownerDecided.includes(task.id)) {
          ownerDecided.push(task.id);
          writeFileSync(decidedFile, `${JSON.stringify(ownerDecided)}\n`);
        }
      }
      if (answers) {
        const review = existsSync(join(outDir, 'review.md')) ? readFileSync(join(outDir, 'review.md'), 'utf8').trim() : '';
        const tests = existsSync(join(outDir, 'test.log')) ? readFileSync(join(outDir, 'test.log'), 'utf8').trim().split('\n').slice(-15).join('\n') : '';
        const diff = (run('git diff').stdout ?? '').slice(0, 30000);
        questionContext = [
          `Task ${task.id}: ${task.text}`,
          '',
          files.length > 0 ? `Changed files: ${files.join(', ')}` : 'No files changed.',
          ...(review ? ['', '<details><summary>Review</summary>', '', review, '', '</details>'] : []),
          ...(tests ? ['', '<details><summary>Last test output</summary>', '', '```', tests, '```', '', '</details>'] : []),
          ...(diff ? ['', '<details><summary>Diff (tracked files)</summary>', '', '```diff', diff, '```', '', '</details>'] : []),
        ].join('\n');
      }
      choice = await ask(exitCode === 0 ? 'Accept this task?' : 'What next?', choices, `task.${task.id}`);
    }

    if (choice === 'c') {
      const ownerNote = await taskNote(task, promptFile, autoAccepted);
      const sha = commitTask(task, settings, ownerNote);
      if (ownerNote) log(`Gate 3 task ${task.id} ${autoAccepted ? 'drafted' : "owner's"} note: ${ownerNote}`);
      if (existsSync(join(outDir, 'review.md'))) {
        writeFileSync(join(outDir, `review-${change}-task-${task.id}.md`), readFileSync(join(outDir, 'review.md'), 'utf8'));
      }
      log(`Gate 3 task ${task.id}: committed ${sha}`);
      console.log(`Committed ${sha} and ticked task ${task.id}.`);
      break;
    }
    if (choice === 'r' || choice === 'f') {
      const note = await askText('Note for the implementer (what to fix):', `redoNote.${task.id}`);
      appendFileSync(promptFile, `\n## Owner's note (redo)\n\n${note}\n`);
      if (choice === 'f') discardChanges();
      log(`Gate 3 task ${task.id}: redo ${choice === 'f' ? 'fresh' : 'on top'} with note: ${note}`);
      continue;
    }
    if (choice === 'e') {
      discardChanges();
      openEditor(promptFile);
      const reread = readSettings(promptFile);
      if (reread.error) stop(reread.error);
      settings = reread.settings;
      log(`Gate 3 task ${task.id}: prompt edited, redo`);
      continue;
    }
    if (choice === 'd') {
      const sure = await ask('Discard every uncommitted change except prompts/ and .factory/?', { y: 'yes, discard', n: 'no, keep them' }, `discard.${task.id}`);
      if (sure === 'y') {
        discardChanges();
        log(`Gate 3 task ${task.id}: changes discarded, stopped`);
        stop('Discarded and stopped.', 0);
      }
      continue;
    }
    log(`Gate 3 task ${task.id}: stopped with changes kept`);
    stop('Stopped. The changes are not committed; review them, then commit or discard before running this again.', 0);
  }
}

// Gate 4: the pull request
const remaining = readTasks().filter((t) => !t.done);
if (remaining.length > 0) {
  stop(`Not every task is done (open: ${remaining.map((t) => t.id).join(', ')}). Run this again to continue.`, 0);
}
const currentBranch = git('rev-parse --abbrev-ref HEAD');
const choice = args.auto
  ? 'y'
  : await ask(`Every task in ${change} is done. Push ${currentBranch} and open a pull request?`, { y: 'yes', n: 'no' }, 'pullRequest');
if (args.auto) console.log(`\nEvery task in ${change} is done. Auto mode: pushing ${currentBranch} and opening a pull request.`);
log(`Gate 4: ${choice === 'y' ? `pull request requested${args.auto ? ' (auto)' : ''}` : 'no pull request'}`);
if (choice === 'y') {
  const push = spawnSync('git', ['push', '-u', 'origin', currentBranch], { stdio: 'inherit' });
  if (push.status !== 0) stop('git push failed. Nothing else was done.');
  if (!existsSync(summaryFile)) {
    const summary = await teachBack('In your own words: what does this change do, and why this design?', 'summary');
    if (summary) writeFileSync(summaryFile, `${summary}\n`);
  }
  const ownerSummary = existsSync(summaryFile) ? readFileSync(summaryFile, 'utf8').trim() : '';
  const body = [
    `OpenSpec change \`${change}\`.`,
    '',
    ...(ownerSummary ? ["## Owner's summary", '', ownerSummary, ''] : []),
    ...(readOps() ? ['## Operational concerns (confirmed by the owner)', '', ...OPS.map((c) => `- ${c}: ${readOps()[c] ?? 'not asked'}`), ''] : []),
    ...(readArchDecision() ? ['## Architecture fit (confirmed by the owner)', '', readArchDecision().departs ? `Departs from the approved architecture, approved by the owner: ${readArchDecision().reason}` : 'Follows docs/architecture.md and the decision records.', ''] : []),
    '## Tasks',
    '',
    ...readTasks().map((t) => `- [x] ${t.id} ${t.text}`),
    '',
    args.auto
      ? `Driven by factory-run.mjs in auto mode: the owner approved the plan, and each task ran through factory-loop.mjs. ${ownerDecided.length === 0 ? 'Every task was committed without stopping, because every check passed and the review was clean.' : `Auto mode stopped for the owner's decision on task${ownerDecided.length > 1 ? 's' : ''} ${ownerDecided.join(', ')}; the others were committed without stopping, because every check passed and the review was clean.`} The owner reviews this pull request and merges when CI is green, with a merge commit.`
      : 'Driven by factory-run.mjs; each task ran through factory-loop.mjs and was approved by the owner. Merge when CI is green, with a merge commit.',
  ].join('\n');
  const open = pullRequestFor(currentBranch);
  if (open && open.state === 'OPEN') {
    // factory-ci.mjs opened a draft pull request for the plan: fill it in and mark it ready, and keep
    // its link to the issue, so merging still closes the issue.
    const oldBody = run(`gh pr view ${open.number} --json body --jq .body`).stdout ?? '';
    const closes = /Closes #\d+/.exec(oldBody)?.[0];
    spawnSync('gh', ['pr', 'edit', String(open.number), '--body', closes ? `${body}\n\n${closes}.` : body], { stdio: ['ignore', 'ignore', 'inherit'] });
    spawnSync('gh', ['pr', 'ready', String(open.number)], { stdio: ['ignore', 'ignore', 'inherit'] });
    log(`Gate 4: updated and marked ready pull request #${open.number}`);
    console.log(`Updated pull request #${open.number} and marked it ready for review.`);
    if (answers) {
      console.log('When CI is green, comment /factory close-out on the pull request.');
      process.exit(0);
    }
    await closeOut(currentBranch);
  } else {
    const pr = spawnSync('gh', ['pr', 'create', '--base', defaultBranch(), '--head', currentBranch, '--title', change, '--body', body], { stdio: 'inherit' });
    if (pr.status !== 0) console.log('Could not open the pull request with gh. Open it on GitHub instead, then run with --close-out.');
    else await closeOut(currentBranch);
  }
}
console.log('\nDone. Merging stays with you, after CI is green.');
process.exit(0);
