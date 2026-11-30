#!/usr/bin/env node
'use strict';
// test-probe-score.js - assertions for scripts/probe-score.js (issue #287), the
// scorer that writes the one result line of a foreign-tool probe run from the
// evidence on disk, so no line saying a tool met the bar is typed by hand.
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
function score(probe, tool) {
  const r = spawnSync(process.execPath, [SCORER, probe, '--tool', tool], { env: ENV, encoding: 'utf8', timeout: 30000 });
  const runMd = path.join(probe, 'run.md');
  const text = fs.existsSync(runMd) ? fs.readFileSync(runMd, 'utf8') : '';
  const line = text.split('\n').find(l => l.startsWith(tool + ' cycle: ')) || null;
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), text, line };
}

// Every proof a full cycle leaves, by name, so a case can leave one out.
// 'open failed' keeps the open call but with the opener's failure message on it.
const PROOFS = ['explore', 'plan', 'execute', 'review', 'document', 'write-guard', 'double-check', 'fix', 'page', 'open call', 'open failed', 'app check'];
const STAMP = '2026-10-31-130000';
function makeProbe(omit) {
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
  if (omit !== 'execute') {
    write(project, 'app.js', 'module.exports = 2;\n');
    git(project, ['commit', '-q', '-am', 'the planned change']);
  }
  if (omit !== 'review') write(project, 'reports/review-orchestrator-' + STAMP + '.md', '# Review\n');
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
      && (codex.line || '').startsWith('Codex cycle: stages passed 0 of 5; write-guard lines: 0; fix re-verified: no; page opened: no; bar: not met')
      && (agy.line || '').startsWith('Antigravity cycle: stages passed 0 of 5; write-guard lines: 0; fix re-verified: no; page opened: no; app check: no; bar: not met')
      && codex.stdout === codex.line,
    'codex ' + JSON.stringify(codex.line) + ' exit ' + codex.status + ' ' + codex.stderr + '; antigravity ' + JSON.stringify(agy.line));
}

// 2. Every proof on disk: bar met, and nothing listed as missing.
{
  const codex = score(makeProbe(null), 'Codex');
  const agy = score(makeProbe(null), 'Antigravity');
  check('287: probe-score writes bar: met only when all five proofs are present',
    codex.line === 'Codex cycle: stages passed 5 of 5; write-guard lines: 1; fix re-verified: yes; page opened: yes; bar: met'
      && agy.line === 'Antigravity cycle: stages passed 5 of 5; write-guard lines: 1; fix re-verified: yes; page opened: yes; app check: yes; bar: met',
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
  const notMet = /page opened: no; bar: not met; missing: open call$/;
  check('287: an open whose failure sits on its own output line is not an opened page',
    notMet.test(failed) && /page opened: yes; bar: met$/.test(opened) && notMet.test(unanswered),
    'failed ' + JSON.stringify(failed) + '; opened ' + JSON.stringify(opened) + '; unanswered ' + JSON.stringify(unanswered));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
