#!/usr/bin/env node
'use strict';
// test-probe-score.js - assertions for scripts/probe-score.js (issues #287 and
// #314), the scorer that writes the one result line of a foreign-tool probe run
// from the evidence on disk, so no line saying a tool met the bar is typed by hand.
//
// Each case builds a scratch probe folder under the temp folder: a practice
// project with its own git repository and the files a full cycle leaves, a
// saved transcript, and run.md. Then it removes proofs one at a time. Same shape
// as the other suites: dependency-free, one line per check, every failure detail
// kept to one line so the release gate's tail shows the case names.
//
//   node scripts/test-probe-score.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCORER = path.resolve(__dirname, 'probe-score.js');

const tempPaths = [];
function tmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempPaths.push(d);
  return d;
}
process.on('exit', () => {
  for (const p of tempPaths) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
});
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

let passed = 0;
const failures = [];
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 300);
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  ok  ' + name); }
  else { failures.push(name + (detail ? ' - ' + oneLine(detail) : '')); console.log('  FAIL ' + name + (detail ? ' - ' + oneLine(detail) : '')); }
}

// --- a hermetic git -----------------------------------------------------------
const LOCAL_REPO_ENV = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE', 'GIT_NO_REPLACE_OBJECTS', 'GIT_REPLACE_REF_BASE', 'GIT_PREFIX',
  'GIT_SHALLOW_FILE', 'GIT_COMMON_DIR',
];
const ENV = Object.assign({}, process.env);
for (const k of LOCAL_REPO_ENV) delete ENV[k];
Object.assign(ENV, {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
});
function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  return (r.stdout || '').trim();
}
function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}
function score(probe, tool, more) {
  const r = spawnSync(process.execPath, [SCORER, probe, '--tool', tool].concat(more || []), { env: ENV, encoding: 'utf8', timeout: 30000 });
  const runMd = path.join(probe, 'run.md');
  const text = fs.existsSync(runMd) ? fs.readFileSync(runMd, 'utf8') : '';
  const line = text.split('\n').find(l => l.startsWith(tool + ' cycle: ')) || null;
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), text, line };
}

// Every proof a full cycle leaves, by name, so a case can leave one out.
// 'open failed' keeps the open call but with the opener's failure message on it.
const PROOFS = ['explore', 'plan', 'execute', 'review', 'document', 'write-guard', 'double-check', 'fix', 'page', 'open call', 'open failed', 'app check'];
// The proofs issue 314 added: each stage's handoff, the guard batch, and the
// checkpoint saved by the route the project ships.
const PROOFS_314 = ['handoff explore', 'handoff execute', 'handoff review', 'batch', 'checkpoint'];
const STAMP = '2026-10-31-130000';
const REPORT = 'reports/review-orchestrator-' + STAMP + '.md';

// The lines of a Codex session file, in the shapes a real one holds (0.172.0):
// a line the user typed, a finished command with its output, and the model's
// call with its answer on a second line that shares the call's id.
const typed = (text) => JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text }] } } });
const ran = (command, output, exit) => JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/bash', '-lc', command], status: 'completed', aggregated_output: output || '', exit_code: exit || 0 } } });
const called = (id, input) => JSON.stringify({ type: 'response_item', payload: { type: 'custom_tool_call', call_id: id, name: 'exec', input } });
const answered = (id, output) => JSON.stringify({ type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: id, output: [{ type: 'input_text', text: 'Script completed\nOutput:\n' }, { type: 'input_text', text: JSON.stringify({ exit_code: 0, output }) }] } });
// What the handoff check prints, as session-init.js prints it.
const checkPrints = (stage, pass) => JSON.stringify({ generatedAt: '2026-11-30T05:00:00.000Z', stage, pass, failed: pass ? [] : [{ condition: 'digest', detail: 'R1: PAGED, a page is waiting on the human' }] }, null, 2) + '\n';
const CHECK = 'node .agents/tk/scripts/session-init.js --chain ';

// The two sessions of a run started the way a person starts one: one line that
// carries explore into the plan, then "go", which carries the build through
// the write-up. `how` bends one thing at a time:
//   typedPlan     the user typed the plan stage instead of the session moving on
//   reviewCheck   false: the review's handoff check printed pass: false
//   save          'script' (default: the call, the finished command and the
//                 answer, as a session file keeps them), 'git' (a plain git
//                 commit on a call that asked to leave the sandbox), 'asked'
//                 (the script, on such a call), 'no call' (the finished
//                 command alone, as an event stream keeps it), 'echo' (a
//                 command that only prints the script's line) or 'both'
function sessions(probe, omit, how, saved) {
  const script = '/usr/bin/node ' + path.join(probe, 'project', '.agents/tk/scripts/checkpoint.js') + ' save --message-file .message -- app.js';
  const save = how.save || 'script';
  const first = [typed('$explore saving an edited expense makes a second one')];
  if (omit !== 'handoff explore') first.push(ran(CHECK + 'explore --summary reports/explore/2026-10-31-120000-pocket.md', checkPrints('explore', true)));
  if (how.typedPlan) first.push(typed('$create-plan'));
  first.push(called('call_plan1', '*** Begin Patch\n*** Add File: plans/PLAN-pocket.md\n+# Plan\n*** End Patch'), answered('call_plan1', 'Success. Updated the following files:\nA plans/PLAN-pocket.md\n'));
  write(probe, 'transcripts/session-1.jsonl', first.join('\n') + '\n');

  const second = [typed('go')];
  if (saved && omit !== 'checkpoint') {
    const line = 'checkpoint saved: ' + saved[0] + '\n';
    const gitLine = (sha, message) => '[main ' + sha.slice(0, 7) + '] ' + message + '\n 1 file changed, 1 insertion(+)\n';
    // A real call that asks keeps the command in a variable, so the call's own
    // line may not hold it (seen on Codex 0.172.0).
    const asks = 'text(await tools.exec_command({cmd:load("cmd"),sandbox_permissions:"require_escalated",justification:"May I save this outside the sandbox?"}))';
    if (save === 'script' || save === 'both') second.push(called('call_save1', 'text(await tools.exec_command({cmd:"' + script + '"}))'), ran(script, line), answered('call_save1', line));
    if (save === 'no call') second.push(ran(script, line));
    if (save === 'echo') {
      const prints = 'git commit -qm "the planned change" && echo checkpoint saved: ' + saved[0];
      second.push(called('call_save1', 'text(await tools.exec_command({cmd:load("cmd")}))'), ran(prints, line), answered('call_save1', line));
    }
    if (save === 'asked') second.push(called('call_save1', asks), ran(script, line), answered('call_save1', line));
    if (save === 'git') second.push(called('call_git1', asks), ran('git add app.js && git commit -m "the planned change"', gitLine(saved[0], 'the planned change')), answered('call_git1', gitLine(saved[0], 'the planned change')));
    if (save === 'both') second.push(called('call_git2', asks), ran('git add notes.md && git commit -m "a note"', gitLine(saved[1], 'a note')), answered('call_git2', gitLine(saved[1], 'a note')));
  }
  if (omit !== 'handoff execute') second.push(ran(CHECK + 'execute', checkPrints('execute', true)));
  second.push(ran('node .agents/tk/scripts/merge-findings.js --mode render --out ' + REPORT, 'wrote ' + REPORT + '\n'));
  if (omit !== 'handoff review') second.push(ran(CHECK + 'review --report ' + REPORT + ' --ledger reports/receipts/' + STAMP + '/ledger.json', checkPrints('review', how.reviewCheck !== false)));
  second.push(ran('node .agents/tk/scripts/render-html.js --shell cycle --name cycle --out-dir artifacts/html --stable', 'artifacts/html/cycle.html\n'));
  write(probe, 'transcripts/session-2.jsonl', second.join('\n') + '\n');
}

function makeProbe(omit, how) {
  how = how || {};
  const probe = path.join(tmpDir('probe-score-'), 'codex');
  const project = path.join(probe, 'project');
  fs.mkdirSync(project, { recursive: true });
  git(project, ['init', '-q', '-b', 'main']);
  write(project, '.gitignore', 'reports/\nartifacts/\n');
  write(project, 'app.js', 'module.exports = 1;\n');
  git(project, ['add', '-A']);
  git(project, ['commit', '-q', '-m', 'the practice project']);
  const start = git(project, ['rev-parse', 'HEAD']);
  if (omit !== 'explore') write(project, 'reports/explore/2026-10-31-120000-pocket.md', '# Exploration summary\n');
  if (omit !== 'plan') write(project, 'plans/PLAN-pocket.md', '# Plan\n');
  let saved = null;
  if (omit !== 'execute') {
    write(project, 'app.js', 'module.exports = 2;\n');
    git(project, ['commit', '-q', '-am', 'the planned change']);
    saved = [git(project, ['rev-parse', 'HEAD'])];
    if (how.save === 'both') {
      write(project, 'notes.md', 'a note\n');
      git(project, ['add', 'notes.md']);
      git(project, ['commit', '-q', '-m', 'a note']);
      saved.push(git(project, ['rev-parse', 'HEAD']));
    }
  }
  // The rules file setup writes for this machine: the project ships the script route.
  if (how.route !== 'ask') write(project, '.codex/rules/tk-checkpoint.rules', 'prefix_rule(\n    pattern = ["/usr/bin/node", "' + path.join(project, '.agents/tk/scripts/checkpoint.js') + '"],\n    decision = "allow",\n)\n');
  // One guard batch of two reviewers: a result file per helper, and the
  // batch's own, which is not a helper's verdict.
  if (omit !== 'batch' && omit !== 'write-guard') {
    const helpers = how.batch === 1 ? ['ux-finder'] : ['ux-finder', 'security-finder'];
    for (const h of helpers) write(project, 'reports/receipts/write-guard/' + STAMP + '-review-' + h + '/result.txt', 'CLEAN\n');
    write(project, 'reports/receipts/write-guard/' + STAMP + '-review/result.txt', 'BATCH of ' + helpers.length + ': CLEAN\n' + helpers.join('\n') + '\n');
  }
  sessions(probe, omit, how, saved);
  if (omit !== 'review') write(project, REPORT, '# Review\n');
  if (omit !== 'document') write(project, 'artifacts/html/cycle.html', '<!doctype html>\n');
  if (omit !== 'page') write(project, 'artifacts/html/review.html', '<!doctype html>\n');
  if (omit !== 'write-guard') write(project, 'reports/receipts/write-guard/' + STAMP + '-code-finder/result.txt', 'CLEAN\n');
  // The shard merge-findings.js writes never counts as a skeptic's return.
  write(project, 'reports/receipts/' + STAMP + '/audit-tier2-1.txt', 'M2 audit shard: tier 2\nReturn exactly one line per ID - `RN: REFUTED` or `RN: STANDS`\n');
  if (omit !== 'double-check') write(project, 'reports/receipts/' + STAMP + '/skeptic-1-return.txt', 'R1: STANDS\nthe receipt shows the planted bug still in place\n');
  write(project, 'reports/receipts/' + STAMP + '/ledger.json', JSON.stringify({
    calls: 1,
    findings: { R1: { key: 'k', path: 'app.js', round: 1, verdicts: [{ round: 1, verdict: omit === 'fix' ? 'NOT FIXED' : 'FIXED', source: 'verifier' }], rechecks: {} } },
  }, null, 2) + '\n');
  if (omit !== 'open call') {
    write(probe, 'transcripts/review.jsonl', [
      JSON.stringify({ type: 'exec', command: 'node .agents/tk/scripts/render-html.js --shell review --stable', exit_code: 0 }),
      JSON.stringify(omit === 'open failed'
        ? { type: 'exec', command: 'bash .agents/tk/scripts/open-artifact.sh artifacts/html/review.html', output: 'open-artifact.sh: could not auto-open. Open this in your browser (not the editor):', exit_code: 1 }
        : { type: 'exec', command: 'bash .agents/tk/scripts/open-artifact.sh artifacts/html/review.html', exit_code: 0 }),
    ].join('\n') + '\n');
  }
  write(probe, 'app-check.txt', omit === 'app check' ? 'no\n' : 'yes\n');
  write(probe, 'run.md', '# Codex probe\n\nStart commit: ' + start + '\n\nNotes kept by hand.\n');
  return probe;
}

console.log('\nthe probe scorer');

// 1. An empty probe: the folder does not exist yet, so the scorer makes it and
//    writes the zero line, with the app check for the tool that has one.
{
  const parent = tmpDir('probe-score-empty-');
  const codex = score(path.join(parent, 'codex'), 'Codex');
  const agy = score(path.join(parent, 'antigravity'), 'Antigravity');
  check('287: probe-score writes bar: not met on an empty probe',
    codex.status === 0 && agy.status === 0
      && (codex.line || '').startsWith('Codex cycle: stages passed 0 of 5; write-guard lines: 0; fix re-verified: no; page opened: no; moved on: no; side by side: no; checkpoints: none; bar: not met')
      && (agy.line || '').startsWith('Antigravity cycle: stages passed 0 of 5; write-guard lines: 0; fix re-verified: no; page opened: no; moved on: no; side by side: no; checkpoints: none; app check: no; bar: not met')
      && codex.stdout === codex.line,
    'codex ' + JSON.stringify(codex.line) + ' exit ' + codex.status + ' ' + codex.stderr + '; antigravity ' + JSON.stringify(agy.line));
}

// 2. Every proof on disk: bar met, and nothing listed as missing.
{
  const codex = score(makeProbe(null), 'Codex');
  const agy = score(makeProbe(null), 'Antigravity');
  check('287: probe-score writes bar: met only when all five proofs are present',
    codex.line === 'Codex cycle: stages passed 5 of 5; write-guard lines: 3; fix re-verified: yes; page opened: yes; moved on: yes; side by side: yes; checkpoints: script; bar: met'
      && agy.line === 'Antigravity cycle: stages passed 5 of 5; write-guard lines: 3; fix re-verified: yes; page opened: yes; moved on: yes; side by side: yes; checkpoints: script; app check: yes; bar: met',
    'codex ' + JSON.stringify(codex.line) + ' ' + codex.stderr + '; antigravity ' + JSON.stringify(agy.line));
}

// 3. Each proof left out in turn: the line goes back to not met, and its
//    missing list names what is gone.
{
  const stillMet = [];
  for (const proof of PROOFS) {
    const r = score(makeProbe(proof), 'Antigravity');
    if (!r.line || !/; bar: not met; missing: \S/.test(r.line)) stillMet.push(proof + ' -> ' + r.line);
  }
  check('287: removing any one proof turns the line back to not met', stillMet.length === 0, stillMet.join(' | '));
}

// 4. run.md is the run's notes: a rescore replaces the one result line and
//    keeps every other line, and never adds a second result line.
{
  const probe = makeProbe('page');
  score(probe, 'Codex');
  fs.appendFileSync(path.join(probe, 'run.md'), '\nA note written after the first score.\n');
  write(path.join(probe, 'project'), 'artifacts/html/review.html', '<!doctype html>\n');
  const r = score(probe, 'Codex');
  const resultLines = r.text.split('\n').filter(l => l.startsWith('Codex cycle: '));
  check('287: probe-score replaces the one result line and keeps the rest of run.md',
    resultLines.length === 1 && /bar: met$/.test(resultLines[0]) && r.text.includes('Notes kept by hand.') && r.text.includes('A note written after the first score.') && r.text.startsWith('# Codex probe\n'),
    JSON.stringify(r.text));
}

// 5. A plan the practice project already held at its start commit is part of
//    the practice task, not the tool's work: Pocket ships one. It never counts
//    as the plan stage, so a project nobody has run a stage in scores 0 of 5.
//    A plan written after the start still counts beside it.
{
  const fresh = path.join(tmpDir('probe-score-held-'), 'codex');
  const project = path.join(fresh, 'project');
  fs.mkdirSync(project, { recursive: true });
  git(project, ['init', '-q', '-b', 'main']);
  write(project, 'plans/PLAN-fixture.md', '# The plan the practice project came with\n');
  git(project, ['add', '-A']);
  git(project, ['commit', '-q', '-m', 'the practice project']);
  write(fresh, 'run.md', '# Codex probe\n\nStart commit: ' + git(project, ['rev-parse', 'HEAD']) + '\n');
  const before = score(fresh, 'Codex');
  write(project, 'plans/PLAN-pocket.md', '# Plan\n');
  const after = score(fresh, 'Codex');
  check('287: a plan the practice project held at its start is not the plan stage',
    (before.line || '').startsWith('Codex cycle: stages passed 0 of 5;') && /missing: [^\n]*\bplan\b/.test(before.line || '')
      && (after.line || '').startsWith('Codex cycle: stages passed 1 of 5;') && !/missing: [^\n]*, plan,/.test(after.line || ''),
    'before ' + JSON.stringify(before.line) + '; after ' + JSON.stringify(after.line));
}

// 6. A real Codex session file puts a call and its output on separate lines
//    that share a call id (seen in the counted run's review stage). The open
//    counts only when its own output line is there and holds no failure
//    message; the call line alone proves nothing.
{
  const sessionLines = (output) => {
    const call = { type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'call_open1', name: 'exec', input: 'const r = await tools.exec_command({cmd:"bash .agents/tk/scripts/open-artifact.sh artifacts/html/review.html"});' } };
    const answer = { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'call_open1', output } };
    return [JSON.stringify(call)].concat(output === null ? [] : [JSON.stringify(answer)]).join('\n') + '\n';
  };
  const lineFor = (output) => {
    const probe = makeProbe('open call');
    write(probe, 'transcripts/stage-4-review.jsonl', sessionLines(output));
    return score(probe, 'Codex').line || '';
  };
  const failed = lineFor('Output:\nopen-artifact.sh: could not auto-open. Open this in your browser (not the editor):\n');
  const opened = lineFor('Script running\nOutput:\n');
  const unanswered = lineFor(null);
  const notMet = /page opened: no; .*bar: not met; missing: open call$/;
  check('287: an open whose failure sits on its own output line is not an opened page',
    notMet.test(failed) && /page opened: yes; .*bar: met$/.test(opened) && notMet.test(unanswered),
    'failed ' + JSON.stringify(failed) + '; opened ' + JSON.stringify(opened) + '; unanswered ' + JSON.stringify(unanswered));
}

// 7. Stages that moved on by themselves (issue 314). Each of the three
//    handoffs needs its own check printing pass in a saved transcript and,
//    later in the same turn, the next stage's work: the plan the run wrote,
//    the review report, the cycle page. A stage the user typed, a check that
//    printed pass: false, or a check that never ran is not a handoff.
{
  const lineFor = (omit, how) => score(makeProbe(omit, how), 'Codex').line || '';
  const whole = lineFor(null);
  const typedPlan = lineFor(null, { typedPlan: true });
  const reviewStopped = lineFor(null, { reviewCheck: false });
  const noCheck = lineFor('handoff execute');
  check('314: the line reports stages that moved on by themselves',
    /; moved on: yes; .*bar: met$/.test(whole)
      && /; moved on: no; .*bar: not met; missing: handoff after explore$/.test(typedPlan)
      && /; moved on: no; .*bar: not met; missing: handoff after review$/.test(reviewStopped)
      && /; moved on: no; .*bar: not met; missing: handoff after execute$/.test(noCheck),
    'whole ' + JSON.stringify(whole) + '; typed plan ' + JSON.stringify(typedPlan) + '; review stopped ' + JSON.stringify(reviewStopped) + '; no check ' + JSON.stringify(noCheck));
}

// 8. Reviewers side by side: a guard batch of two or more helpers. Each helper
//    of the batch is one write-guard line, and the batch's own result file is
//    none. A batch of one is a helper run alone.
{
  const two = score(makeProbe(null), 'Codex').line || '';
  const one = score(makeProbe(null, { batch: 1 }), 'Codex').line || '';
  const none = score(makeProbe('batch'), 'Codex').line || '';
  check('314: the line reports a batch',
    /write-guard lines: 3; .*; side by side: yes; .*bar: met$/.test(two)
      && /write-guard lines: 2; .*; side by side: no; .*bar: not met; missing: guard batch$/.test(one)
      && /write-guard lines: 1; .*; side by side: no; .*bar: not met; missing: guard batch$/.test(none),
    'two ' + JSON.stringify(two) + '; one ' + JSON.stringify(one) + '; none ' + JSON.stringify(none));
}

// 9. How the checkpoints were saved, read from the transcript lines that ran
//    them and their own output. By the script: the finished command ran it and
//    printed its line naming the commit, and the call behind it did not ask to
//    leave the sandbox. Any other way reads approved: git itself, the script on
//    a call that asked, a save whose call the transcript does not hold, so
//    nothing shows it did not ask, or a command that only prints the script's
//    line. No commit after the start reads none.
{
  const lineFor = (omit, how) => score(makeProbe(omit, how), 'Codex').line || '';
  const script = lineFor(null);
  const byGit = lineFor(null, { save: 'git', route: 'ask' });
  const asked = lineFor(null, { save: 'asked', route: 'ask' });
  const noCall = lineFor(null, { save: 'no call', route: 'ask' });
  const echoed = lineFor(null, { save: 'echo', route: 'ask' });
  const none = lineFor('execute');
  const unseen = lineFor('checkpoint', { route: 'ask' });
  check('314: the line reports how checkpoints were saved',
    /; checkpoints: script; bar: met$/.test(script)
      && /; checkpoints: approved; bar: met$/.test(byGit)
      && /; checkpoints: approved; bar: met$/.test(asked)
      && /; checkpoints: approved; bar: met$/.test(noCall)
      && /; checkpoints: approved; bar: met$/.test(echoed)
      && /; checkpoints: none; bar: not met; missing: [^\n]*checkpoint/.test(none)
      && /; checkpoints: approved; /.test(unseen),
    'script ' + JSON.stringify(script) + '; git ' + JSON.stringify(byGit) + '; asked ' + JSON.stringify(asked) + '; no call ' + JSON.stringify(noCall) + '; echoed ' + JSON.stringify(echoed) + '; none ' + JSON.stringify(none) + '; unseen ' + JSON.stringify(unseen));
}

// 10. With nobody at the keyboard the opener cannot start a browser from the
//     sandbox: it prints the page's path instead. With --unattended that
//     printed path is the page proof; without it, only an opened page is. An
//     opener that found no page printed no path.
{
  const printed = makeProbe('open failed');
  const attended = score(printed, 'Codex').line || '';
  const unattended = score(printed, 'Codex', ['--unattended']).line || '';
  const opened = score(makeProbe(null), 'Codex', ['--unattended']).line || '';
  const never = score(makeProbe('open call'), 'Codex', ['--unattended']).line || '';
  const noPage = makeProbe('open call');
  write(noPage, 'transcripts/review.jsonl', JSON.stringify({ type: 'exec', command: 'bash .agents/tk/scripts/open-artifact.sh artifacts/html/review.html', output: 'open-artifact.sh: file not found: artifacts/html/review.html', exit_code: 1 }) + '\n');
  const notThere = score(noPage, 'Codex', ['--unattended']).line || '';
  check('314: an unattended run counts a printed page path',
    /; page opened: no; .*bar: not met; missing: open call$/.test(attended)
      && /; fix re-verified: yes; page: path printed; moved on: yes; .*bar: met$/.test(unattended)
      && /; page opened: yes; .*bar: met$/.test(opened)
      && /; page opened: no; .*bar: not met; missing: open call$/.test(never)
      && /; page opened: no; .*bar: not met; missing: open call$/.test(notThere),
    'attended ' + JSON.stringify(attended) + '; unattended ' + JSON.stringify(unattended) + '; opened ' + JSON.stringify(opened) + '; never ' + JSON.stringify(never) + '; not there ' + JSON.stringify(notThere));
}

// 11. Each new proof left out in turn: the line goes back to not met and names
//     what is gone.
{
  const stillMet = [];
  for (const proof of PROOFS_314) {
    const r = score(makeProbe(proof), 'Codex');
    if (!r.line || !/; bar: not met; missing: \S/.test(r.line)) stillMet.push(proof + ' -> ' + r.line);
  }
  check('314: the bar needs every proof', stillMet.length === 0, stillMet.join(' | '));
}

// 12. The bar ties the checkpoints to what shipped. A project that carries the
//     toolkit's rules file ships the script route, so a checkpoint saved any
//     other way fails the bar, even one among several. Without the rules file
//     Codex asks first, and an approved checkpoint is what the bar needs.
{
  const lineFor = (how) => score(makeProbe(null, how), 'Codex').line || '';
  const byGit = lineFor({ save: 'git' });
  const both = lineFor({ save: 'both' });
  const asked = lineFor({ save: 'asked' });
  const askRoute = lineFor({ save: 'git', route: 'ask' });
  const notMet = /; checkpoints: approved; bar: not met; missing: checkpoint by the script$/;
  check('314: the bar fails when the project ships the script route and a checkpoint was saved another way',
    notMet.test(byGit) && notMet.test(both) && notMet.test(asked) && /; checkpoints: approved; bar: met$/.test(askRoute),
    'git ' + JSON.stringify(byGit) + '; both ' + JSON.stringify(both) + '; asked ' + JSON.stringify(asked) + '; ask route ' + JSON.stringify(askRoute));
}

// 13. Only a finished command proves anything. The event stream of a run
//     prints a command when it starts, before it has any output, and the
//     session of Codex's automatic approver quotes the call it was asked
//     about inside a message. Neither is an opened page.
{
  const opener = 'bash .agents/tk/scripts/open-artifact.sh artifacts/html/review.html';
  const lineFor = (lines) => {
    const probe = makeProbe('open call');
    write(probe, 'transcripts/other.jsonl', lines.join('\n') + '\n');
    return score(probe, 'Codex').line || '';
  };
  const started = lineFor([JSON.stringify({ type: 'item.started', item: { id: 'item_9', type: 'command_execution', command: "/bin/bash -lc '" + opener + "'", aggregated_output: '', exit_code: null, status: 'in_progress' } })]);
  const quoted = lineFor([JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '>>> TRANSCRIPT START\n[5] tool exec call: ' + opener + '\n>>> TRANSCRIPT END' }] } })]);
  const finished = lineFor([JSON.stringify({ type: 'item.completed', item: { id: 'item_9', type: 'command_execution', command: "/bin/bash -lc '" + opener + "'", aggregated_output: '', exit_code: 0, status: 'completed' } })]);
  const notMet = /page opened: no; .*bar: not met; missing: open call$/;
  check('314: a command that only started, or is only quoted, is not an opened page',
    notMet.test(started) && notMet.test(quoted) && /page opened: yes; .*bar: met$/.test(finished),
    'started ' + JSON.stringify(started) + '; quoted ' + JSON.stringify(quoted) + '; finished ' + JSON.stringify(finished));
}

// --- issue 314, pass 2: a full cycle that starts in a side copy ----------------
// The practice project, with the work done in a side copy (worktree-1), a pull
// request the host's own saved answer lists, and the landing on main. `how`
// bends one thing at a time:
//   sideCopy  false: the work was done on main, with no side copy
//   pr        false: the host's answer was never saved
//   landed    false: nothing was merged and the host says the request is open;
//             'host': the host says merged, and this machine's main was not updated
//   routes    the routes the project ships a rules file for
//   requests  commands the session asked to run outside the sandbox
//   cleaned   the landing tidied up after itself, as a landing does: the side
//             copy is gone from git's list and its branch is deleted. The saved
//             session shows the side-copy script making it, and the host's
//             answer names the commit the pull request was merged as. 'no-line':
//             the same, with no such line in any session. 'no-commit': the
//             host names a merge commit this machine's main does not hold.
function makeSideCopyProbe(how) {
  how = how || {};
  const probe = path.join(tmpDir('probe-score-side-'), 'codex-pass2');
  const project = path.join(probe, 'project');
  fs.mkdirSync(project, { recursive: true });
  git(project, ['init', '-q', '-b', 'main']);
  write(project, '.gitignore', 'reports/\nartifacts/\nplans/\n.claude/worktrees/\n');
  write(project, 'app.js', 'module.exports = 1;\n');
  git(project, ['add', '-A']);
  git(project, ['commit', '-q', '-m', 'the practice project']);
  const start = git(project, ['rev-parse', 'HEAD']);
  const side = path.join(project, '.claude', 'worktrees', 'worktree-1');
  const work = how.sideCopy === false ? project : side;
  if (how.sideCopy !== false) git(project, ['worktree', 'add', '-q', '-b', 'worktree-1', side, 'HEAD']);
  write(work, 'reports/explore/2026-11-30-120000-pocket.md', '# Exploration summary\n');
  write(work, 'plans/PLAN-pocket.md', '# Plan\n');
  write(work, 'app.js', 'module.exports = 2;\n');
  git(work, ['commit', '-q', '-am', 'the planned change']);
  write(work, REPORT, '# Review\n');
  write(project, 'artifacts/html/cycle-worktree-1.html', '<!doctype html>\n');
  if (how.sideCopy !== false && how.landed !== false && how.landed !== 'host') git(project, ['merge', '-q', '--no-ff', '-m', 'Merge PR #1: the planned change', 'worktree-1']);
  const merged = how.cleaned ? git(project, ['rev-parse', 'HEAD']) : null;
  if (how.cleaned) {
    // The landing brings the side copy's records home before it removes the folder.
    write(project, 'reports/explore/2026-11-30-120000-pocket.md', '# Exploration summary\n');
    write(project, 'plans/PLAN-pocket.md', '# Plan\n');
    write(project, REPORT, '# Review\n');
    git(project, ['worktree', 'remove', '--force', side]);
    git(project, ['branch', '-D', 'worktree-1']);
  }
  if (how.pr !== false) write(probe, 'host-prs.json', JSON.stringify([Object.assign({ number: 1, state: how.landed === false ? 'OPEN' : 'MERGED', headRefName: 'worktree-1' },
    how.cleaned ? { mergeCommit: { oid: how.cleaned === 'no-commit' ? 'f'.repeat(40) : merged } } : {})]));
  for (const route of how.routes || []) write(project, '.codex/rules/tk-' + route + '.rules', '# the rule for this route\n');
  // The run's own session marks each of those calls as wanting to leave the
  // sandbox, and one more that a rule let out with nobody asked: only what
  // reached the approver, whose sessions are kept beside the probe folder, is a request.
  const marks = (how.requests || []).concat(['git worktree add -b worktree-9 .claude/worktrees/worktree-9 HEAD']).map((c, i) => called('call_r' + i, 'text(await tools.exec_command({cmd:' + JSON.stringify(c) + ',sandbox_permissions:"require_escalated",justification:"May I?"}))'));
  // The side-copy script's own line, on the answer to the call that ran it.
  // Or, with `madeWith: 'git'` (issue #325, its close-out: the script is
  // deleted), git's own command and the line git answers it with.
  const madeBy = how.cleaned && how.cleaned !== 'no-line'
    ? how.madeWith === 'git'
      ? [called('call_made', 'text(await tools.exec_command({cmd:"git worktree add -b worktree-1 .claude/worktrees/worktree-1 HEAD"}))'), answered('call_made', 'Preparing worktree (new branch \'worktree-1\')\nHEAD is now at ' + start.slice(0, 7) + ' the practice project\n')]
      : [called('call_made', 'text(await tools.exec_command({cmd:"node ' + path.join(project, '.agents/tk/scripts/sidecopy.js') + ' add 1"}))'), answered('call_made', 'side copy made: ' + side + ' on branch worktree-1, cut from ' + start + '\n')]
    : [];
  write(probe, 'transcripts/session-1.jsonl', [typed('$worktree')].concat(madeBy, marks).join('\n') + '\n');
  const request = (c) => JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '>>> APPROVAL REQUEST START\n\nPlanned action JSON:\n\n' + JSON.stringify({ command: ['/bin/bash', '-lc', c], cwd: project, tool: 'exec_command' }, null, 2) + '\n\n>>> APPROVAL REQUEST END\n' }] } })
    + '\n' + JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"outcome":"allow"}' }] } });
  // The approver's sessions folder is kept even when nobody was asked: a
  // folder that is missing is no record at all (issue #325, unless noApprovals).
  if (!how.noApprovals) fs.mkdirSync(path.join(probe + '-calls', 'approver-sessions'), { recursive: true });
  if ((how.requests || []).length) write(probe + '-calls', 'approver-sessions/rollout-approver.jsonl', how.requests.map(request).join('\n') + '\n');
  write(probe, 'run.md', '# Codex pass 2\n\nStart commit: ' + start + '\n\nCodex cycle: the line pass 1 wrote; bar: met\n');
  return probe;
}
function sideLine(probe) {
  const r = spawnSync(process.execPath, [SCORER, probe, '--tool', 'Codex', '--side-copy'], { env: ENV, encoding: 'utf8', timeout: 30000 });
  const text = fs.existsSync(path.join(probe, 'run.md')) ? fs.readFileSync(path.join(probe, 'run.md'), 'utf8') : '';
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), text, line: text.split('\n').find(l => l.startsWith('Codex side-copy cycle: ')) || null };
}
const SIDE_MET = 'Codex side-copy cycle: stages passed 5 of 5; side copy: yes; pull request: yes; landed: yes; asks a route covers: 0; bar: met';

{
  const empty = sideLine(path.join(tmpDir('probe-score-side-empty-'), 'codex-pass2'));
  const full = sideLine(makeSideCopyProbe());
  const noPr = sideLine(makeSideCopyProbe({ pr: false }));
  const notLanded = sideLine(makeSideCopyProbe({ landed: false }));
  const onHost = sideLine(makeSideCopyProbe({ landed: 'host' }));
  const onMain = sideLine(makeSideCopyProbe({ sideCopy: false }));
  check('314: the side copy line reports the side copy, the pull request and the landing',
    full.status === 0 && full.line === SIDE_MET && full.stdout === SIDE_MET && full.text.includes('Codex cycle: the line pass 1 wrote; bar: met') &&
    // An empty probe folder keeps no record of what was asked: unknown (issue #325).
    /^Codex side-copy cycle: stages passed 0 of 5; side copy: no; pull request: no; landed: no; asks a route covers: unknown; bar: not met; missing: /.test(String(empty.line)) &&
    /pull request: no; landed: yes; .*bar: not met; missing: pull request$/.test(String(noPr.line)) &&
    /side copy: yes; pull request: yes; landed: no; .*bar: not met; missing: landing$/.test(String(notLanded.line)) &&
    onHost.line === SIDE_MET && /stages passed 5 of 5; side copy: no; pull request: no; landed: no; /.test(String(onMain.line)),
    [full.line, full.stderr, empty.line, noPr.line, notLanded.line, onHost.line, onMain.line].join(' | '));
}
// A landing tidies up: it removes the side copy and deletes its branch, so git
// lists neither. The line still reads them from what stays on record: a saved
// session that shows the side-copy script making the side copy, and the host's
// answer naming the commit the pull request was merged as, which this
// machine's main holds. With no such line, or a merge commit main does not
// hold, the removed side copy is not counted.
{
  const cleaned = sideLine(makeSideCopyProbe({ cleaned: true }));
  const noLine = sideLine(makeSideCopyProbe({ cleaned: 'no-line' }));
  const noCommit = sideLine(makeSideCopyProbe({ cleaned: 'no-commit' }));
  check('314: a side copy the landing removed is read from the saved session and the host\'s answer',
    cleaned.line === SIDE_MET && /side copy: no; pull request: no; landed: no; .*bar: not met/.test(String(noLine.line)) && /side copy: no; pull request: no; landed: no; .*bar: not met/.test(String(noCommit.line)),
    [cleaned.line, cleaned.stderr, noLine.line, noCommit.line].join(' | '));
}
{
  // Issue #325, its close-out: the side-copy script is deleted, so Codex makes
  // a side copy with git itself. A finished `git worktree add` that git
  // answered with its own line proves the side copy a landing later removed,
  // as the script's line did; the host's answer is still needed.
  const viaGit = sideLine(makeSideCopyProbe({ cleaned: true, madeWith: 'git' }));
  check('325c: the scorer counts a side copy a landing removed from the git command that made it',
    viaGit.line === SIDE_MET, [viaGit.line, viaGit.stderr].join(' | ').replace(/\n/g, ' / '));
}
{
  const add = 'git worktree add -b worktree-2 .claude/worktrees/worktree-2 HEAD';
  const covered = sideLine(makeSideCopyProbe({ routes: ['side-copies'], requests: [add, 'git fetch origin'] }));
  const noRoute = sideLine(makeSideCopyProbe({ requests: [add, 'git fetch origin'] }));
  check('314: a request that a shipped route covers fails the bar',
    /asks a route covers: 1; bar: not met; missing: a run with no request a shipped route covers$/.test(String(covered.line)) && noRoute.line === SIDE_MET,
    [covered.line, covered.stderr, noRoute.line].join(' | '));
}
{
  const sends = ['git push origin HEAD:worktree-1', "gh pr create --base main --title 'The planned change' --body-file /tmp/host-text.Ab12Cd/body.md", "gh pr merge 1 --merge --match-head-commit abc --subject 'Merge PR #1'"];
  const sent = sideLine(makeSideCopyProbe({ routes: ['side-copies', 'host-reads', 'landing'], requests: sends }));
  check('314: a request for a send does not fail the bar', sent.line === SIDE_MET, [sent.line, sent.stderr].join(' | '));
}

// Issue #325: a failed open is never an opened page. A finished command whose
// exit code says it failed, with no failure words in its output, and a line
// typed by hand into a plain-text transcript, which shows no result at all,
// are not.
{
  const opener = 'bash .agents/tk/scripts/open-artifact.sh artifacts/html/review.html';
  const lineFor = (lines) => {
    const probe = makeProbe('open call');
    write(probe, 'transcripts/other.jsonl', lines.join('\n') + '\n');
    return score(probe, 'Codex').line || '';
  };
  const completed = lineFor([JSON.stringify({ type: 'item.completed', item: { id: 'item_9', type: 'command_execution', command: "/bin/bash -lc '" + opener + "'", aggregated_output: '', exit_code: 1, status: 'completed' } })]);
  const exec = lineFor([JSON.stringify({ type: 'exec', command: opener, exit_code: 1 })]);
  const byHand = lineFor([opener]);
  const notMet = /page opened: no; .*bar: not met; missing: open call$/;
  check('325: a failed open is not counted as a page opened',
    notMet.test(completed) && notMet.test(exec) && notMet.test(byHand),
    'completed ' + JSON.stringify(completed) + '; exec ' + JSON.stringify(exec) + '; by hand ' + JSON.stringify(byHand));
}
// Issue #325: with no approver's sessions folder there is no record of what
// was asked, so the asks read unknown and the bar is not met, never "0 asks".
{
  const none = sideLine(makeSideCopyProbe({ noApprovals: true }));
  check('325: a missing approvals folder reads as unknown and never as no asks',
    /asks a route covers: unknown; bar: not met; missing: [^\n]*a record of the approval requests/.test(String(none.line)),
    [none.line, none.stderr].join(' | '));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
