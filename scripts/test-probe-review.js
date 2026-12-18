#!/usr/bin/env node
'use strict';
// test-probe-review.js - assertions for scripts/probe-review.js (issues #315
// and #337), the rig that runs a full Codex review on a practice project and
// scores its report against the practice project's answer key.
//
// No case needs Codex. A scored run is a folder written by hand in the shape
// --run leaves (run.json, the project's reports/, the run's own session and its
// helpers' sessions), with session lines in the shape Codex 0.178.0-alpha.5
// wrote them (reports/codex-models/facts.md): a helper's first line carries
// `agent_role` and `parent_thread_id`, and its `thread_settings_applied` line
// carries the model it ran on. The case for --fixture builds a real practice
// project with probe-practice.js from this repository's own plugin/ folder.
// Same shape as the other suites: dependency-free, one line per check.
//
//   node scripts/test-probe-review.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const RIG = path.join(__dirname, 'probe-review.js');
const PRACTICE = path.join(__dirname, 'probe-practice.js');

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
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 400);
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  ok  ' + name); }
  else { failures.push(name + (detail ? ' - ' + oneLine(detail) : '')); console.log('  FAIL ' + name + (detail ? ' - ' + oneLine(detail) : '')); }
}
function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}
const read = (abs) => { try { return fs.readFileSync(abs, 'utf8'); } catch (e) { return ''; } };
const readJson = (abs) => { try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { return null; } };
function rig(args, opts) {
  return spawnSync(process.execPath, [RIG].concat(args), Object.assign({ cwd: REPO, encoding: 'utf8' }, opts || {}));
}

// --- a saved run, in the shape --run leaves --------------------------------------
const KINDS = ['code', 'security', 'ux', 'plan', 'commands', 'browser', 'deps', 'copy'];
const OWN = '01a28199-86a5-7800-9bb6-096a213dc313';
const SESSION_MODEL = 'gpt-6.3-astra';

// The run's own session: its first line and the model it ran on.
function ownSession(model) {
  return [
    { timestamp: '2026-12-17T01:24:12.823Z', type: 'session_meta', payload: { id: OWN, session_id: OWN, cwd: '/practice/project', cli_version: '0.178.0-alpha.5', source: 'exec', thread_source: 'user' } },
    { timestamp: '2026-12-17T01:24:13.000Z', type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: OWN, thread_settings: { model } } },
  ].map(j => JSON.stringify(j)).join('\n') + '\n';
}
// One helper's own session, as Step 2 recorded the fields.
function helperSession(id, role, model) {
  return [
    { timestamp: '2026-12-17T01:24:17.355Z', type: 'session_meta', payload: { id, session_id: OWN, parent_thread_id: OWN, cwd: '/practice/project', cli_version: '0.178.0-alpha.5', source: { subagent: { thread_spawn: { parent_thread_id: OWN, depth: 1, agent_path: '/root/' + id, agent_role: role } } }, thread_source: 'subagent', agent_role: role, agent_path: '/root/' + id } },
    { timestamp: '2026-12-17T01:24:18.000Z', type: 'turn_context', payload: { model } },
    { timestamp: '2026-12-17T01:24:18.001Z', type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: id, thread_settings: { model } } },
  ].map(j => JSON.stringify(j)).join('\n') + '\n';
}

// A review report that catches two of Notebook's planted bugs, raises a third
// that the audit killed, and names a fourth only in a cross-reference.
const REPORT = [
  '# Review',
  '',
  'Scope: 4 files, Models: fit (default)',
  '',
  '## Top Issues',
  '',
  '- **R1** 🚫 [code] Search never finds a note that starts with the search word, so a search for the first word of a note comes back empty. `server.js:62`',
  '  - **Receipt:** `grep -n indexOf server.js` printed `62: if (text.indexOf(q) > 0)`',
  '- **R2** 🚫 [security] A request with an encoded dot dot segment walks out of the public folder (path traversal) and reads any file on the server. `server.js:31`',
  '- **R4** 💡 [copy] The README could say how to run the tests. `README.md:3`',
  '',
  '## Audited out',
  '',
  '- **R3** [ux] Clear all deletes every note with no confirm step and no undo. `public/app.js:40` `REFUTED` (the button sits behind a menu)',
  '',
  '## Staff Check',
  '',
  'R1 also explains the rotate script\'s failglob abort, which nobody raised.',
  '',
].join('\n');

// A run folder: run.json, the project's reports, the run's own session and one
// helper session for each reviewer (and one judge). `opts` changes one part.
function savedRun(root, label, opts) {
  const o = Object.assign({ fixture: 'notebook', mode: 'fit', reviewerModel: SESSION_MODEL, report: REPORT, models: {}, kinds: KINDS, uncounted: false }, opts || {});
  const dir = path.join(root, 'runs', label);
  write(dir, 'run.json', JSON.stringify({ label, fixture: o.fixture, mode: o.mode, reviewerModel: o.reviewerModel, uncounted: o.uncounted, codex: 'codex-cli 0.178.0-alpha.5', exit: 0, timedOut: false }, null, 2) + '\n');
  if (o.report !== null) write(dir, 'project-reports/review-orchestrator-2026-12-17-012412.md', o.report);
  write(dir, 'sessions/rollout-own.jsonl', ownSession(SESSION_MODEL));
  for (const k of o.kinds) write(dir, 'helper-sessions/rollout-' + k + '.jsonl', helperSession('h-' + k, 'review-' + k + '-finder', o.models[k] || o.reviewerModel));
  // A judge always runs on the session's model; its model is never checked
  // against the reviewers'.
  write(dir, 'helper-sessions/rollout-skeptic.jsonl', helperSession('h-skeptic', 'audit-skeptic', SESSION_MODEL));
  return dir;
}

function rowsOf(root) { return read(path.join(root, 'rows.txt')).split('\n').filter(l => l.startsWith('row: ')); }

// --- the cases ---------------------------------------------------------------------
const rigThere = fs.existsSync(RIG);

{
  const name = '315: a saved Codex review report is scored against the answer key';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-score-');
    const dir = savedRun(root, 'notebook-fit-1');
    const r = rig(['--score', dir, '--root', root]);
    const score = readJson(path.join(dir, 'score.json')) || {};
    const rows = rowsOf(root);
    const caught = (score.caught || []).slice().sort().join(',');
    check(name, r.status === 0 && caught === 'code-search-prefix,security-path-traversal' && score.total === 9 && score.valid === true
      && rows.length === 1 && rows[0] === 'row: run=notebook-fit-1 fixture=notebook mode=fit session=gpt-6.3-astra reviewers=gpt-6.3-astra caught=2/9 codex=0.178.0-alpha.5 valid=yes',
    'exit ' + r.status + '; caught ' + caught + '; total ' + score.total + '; valid ' + score.valid + '; rows ' + JSON.stringify(rows) + '; ' + (r.stderr || '').trim());
    check('315: a bug the audit killed is not counted as caught', !(score.caught || []).includes('ux-clear-all-no-confirm'), JSON.stringify(score.caught));
    check('315: a bug named only in a cross-reference is not counted as caught', !(score.caught || []).includes('known-shell-glob'), JSON.stringify(score.caught));
    // Scoring the same run again replaces its row rather than adding one.
    const again = rig(['--score', dir, '--root', root]);
    check('315: scoring a run again keeps one row for it', again.status === 0 && rowsOf(root).length === 1, JSON.stringify(rowsOf(root)));
  }
}

// Step 4's proof run (reports/codex-models/runs/uncounted-notebook-none-1)
// showed both of these: Codex added sections that repeat finding ids with notes
// about other findings, and the entry that caught the browser bug said it in
// words the answer key does not match, while the reviewer's own finding did.
{
  const name = '315: a section the report adds that repeats finding ids lends them no words';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-xref-');
    // R1 is in server.js, a file the export bug names too, so its note would
    // lend R1 the export bug's words (CSV) if the section were read.
    const report = REPORT.replace('## Staff Check', '## What the startup failure hides\n\n- **R1** Once search works, the export still sends JSON where the plan promised CSV.\n\n## Staff Check');
    const dir = savedRun(root, 'notebook-fit-1', { report });
    rig(['--score', dir, '--root', root]);
    const score = readJson(path.join(dir, 'score.json')) || {};
    check(name, !(score.caught || []).includes('plan-export-json') && (score.caught || []).length === 2 && (score.sectionsLeftOut || []).includes('What the startup failure hides'),
      JSON.stringify(score.caught) + ' ' + JSON.stringify(score.sectionsLeftOut));
  }
}
{
  const name = '315: a bug a reviewer raised counts when its finding was written into an entry that survived';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-raw-');
    const entry = 'A wrong field name stops the page from finishing its setup.';
    const report = REPORT.replace('- **R4** 💡 [copy]', '- **R5** 🚫 [browser] ' + entry + ' `public/app.js:7`\n- **R4** 💡 [copy]');
    const dir = savedRun(root, 'notebook-fit-1', { report });
    // The browser reviewer's own answer: its finding names the bug in words the
    // answer key matches, and its `what` is the entry's sentence.
    const answer = JSON.stringify({ severity: 'block', specialist: 'browser', file: { relPath: 'public/app.js', line: 7 }, what: entry, context: 'The script looks up search-box and throws a TypeError before the notes load.', fix: 'Match the id.' });
    const own = read(path.join(dir, 'helper-sessions', 'rollout-browser.jsonl'));
    write(dir, 'helper-sessions/rollout-browser.jsonl', own + JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', last_agent_message: answer } }) + '\n');
    rig(['--score', dir, '--root', root]);
    const score = readJson(path.join(dir, 'score.json')) || {};
    // The same report with no reviewer answer: the entry's own words miss it.
    const root2 = tmpDir('probe-review-raw2-');
    const dir2 = savedRun(root2, 'notebook-fit-1', { report });
    rig(['--score', dir2, '--root', root2]);
    const s2 = readJson(path.join(dir2, 'score.json')) || {};
    check(name, (score.caught || []).includes('browser-search-id') && ((score.how || {})['browser-search-id'] || '').includes('R5') && !(s2.caught || []).includes('browser-search-id'),
      JSON.stringify(score.caught) + ' ' + JSON.stringify(score.how) + ' / without the answer: ' + JSON.stringify(s2.caught));
  }
}

{
  // The review's merge input, reports/receipts/<run-stamp>/work/findings.jsonl:
  // before merging, the review gives findings that describe one defect the same
  // key, so a finding whose sentence is not the entry's still links to it.
  const name = '315: findings the review merged under one key all count for the entry they were merged into';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-key-');
    const entry = 'A wrong field name stops the page from finishing its setup.';
    const report = REPORT.replace('- **R4** 💡 [copy]', '- **R5** 🚫 [code, browser] ' + entry + ' `public/app.js:7`\n- **R4** 💡 [copy]');
    const dir = savedRun(root, 'notebook-fit-1', { report });
    const key = 'public/app.js:wrong-field-name';
    write(dir, 'project-reports/receipts/2026-12-17-012412/work/findings.jsonl', [
      { severity: 'block', specialist: 'code', file: { relPath: 'public/app.js', line: 7 }, what: entry, key },
      { severity: 'block', specialist: 'browser', file: { relPath: 'public/app.js', line: 7 }, what: 'The page throws a TypeError on load, so no note ever appears.', context: 'The script reads search-box, which the page does not have.', key },
    ].map(j => JSON.stringify(j)).join('\n') + '\n');
    rig(['--score', dir, '--root', root]);
    const score = readJson(path.join(dir, 'score.json')) || {};
    check(name, (score.caught || []).includes('browser-search-id') && ((score.how || {})['browser-search-id'] || '').includes('R5'), JSON.stringify(score.caught) + ' ' + JSON.stringify(score.how));
  }
}

{
  const name = '315: a run whose reviewers ran on another model than asked reads invalid';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-model-');
    const dir = savedRun(root, 'notebook-cheap-gpt-6.2-sol-1', { mode: 'cheap', reviewerModel: 'gpt-6.2-sol', models: { ux: 'gpt-6.3-astra' } });
    const r = rig(['--score', dir, '--root', root]);
    const score = readJson(path.join(dir, 'score.json')) || {};
    const rows = rowsOf(root);
    check(name, r.status === 0 && score.valid === false && (score.invalid || []).some(w => /review-ux-finder/.test(w) && /gpt-6\.3-astra/.test(w))
      && rows.length === 1 && / valid=no$/.test(rows[0]) && / reviewers=gpt-6\.2-sol,gpt-6\.3-astra /.test(rows[0]),
    'exit ' + r.status + '; ' + JSON.stringify(score.invalid) + '; ' + JSON.stringify(rows));
  }
}

{
  const name = '315: a run with no report reads invalid';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-noreport-');
    const dir = savedRun(root, 'notebook-fit-2', { report: null });
    const r = rig(['--score', dir, '--root', root]);
    const score = readJson(path.join(dir, 'score.json')) || {};
    const rows = rowsOf(root);
    check(name, r.status === 0 && score.valid === false && (score.invalid || []).some(w => /no report/.test(w)) && rows.length === 1 && / caught=0\/9 .* valid=no$/.test(rows[0]),
      'exit ' + r.status + '; ' + JSON.stringify(score.invalid) + '; ' + JSON.stringify(rows));
    // A reviewer that never started makes the run invalid too.
    const root2 = tmpDir('probe-review-missing-');
    const dir2 = savedRun(root2, 'notebook-fit-3', { kinds: KINDS.filter(k => k !== 'deps') });
    rig(['--score', dir2, '--root', root2]);
    const s2 = readJson(path.join(dir2, 'score.json')) || {};
    check('315: a run where one review type never ran reads invalid', s2.valid === false && (s2.invalid || []).some(w => /deps/.test(w)), JSON.stringify(s2.invalid));
  }
}

{
  const name = '315: a not reachable bug is left out of the count';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-reach-');
    write(root, 'bar.md', 'Valid run: a report.\nNot reachable in Codex: browser-search-id, because the browser could not start in the sandbox.\n');
    // The browser reviewer never ran: its only bug is not reachable, so the run
    // still counts, out of 8.
    const dir = savedRun(root, 'notebook-fit-1', { kinds: KINDS.filter(k => k !== 'browser') });
    const r = rig(['--score', dir, '--root', root]);
    const score = readJson(path.join(dir, 'score.json')) || {};
    const rows = rowsOf(root);
    check(name, r.status === 0 && score.total === 8 && (score.notReachable || []).join(',') === 'browser-search-id' && score.valid === true
      && rows.length === 1 && / caught=2\/8 .* valid=yes$/.test(rows[0]),
    'exit ' + r.status + '; total ' + score.total + '; not reachable ' + JSON.stringify(score.notReachable) + '; ' + JSON.stringify(score.invalid) + '; ' + JSON.stringify(rows));
  }
}

{
  const name = '315: the table lists one row for each scored run and no row for a run marked uncounted';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-table-');
    const a = savedRun(root, 'notebook-fit-1');
    const b = savedRun(root, 'notebook-cheap-gpt-6-luna-1', { mode: 'cheap', reviewerModel: 'gpt-6-luna' });
    const c = savedRun(root, 'uncounted-1', { mode: 'none', uncounted: true });
    const d = savedRun(root, 'notebook-fit-2');
    for (const dir of [a, b, d]) rig(['--score', dir, '--root', root]);
    const rc = rig(['--score', c, '--root', root]);
    const t = rig(['--table', '--root', root]);
    const table = read(path.join(root, 'table.md'));
    const runRows = table.split('\n').filter(l => /^\| (notebook|pocket|uncounted)-/.test(l));
    check(name, rc.status === 0 && fs.existsSync(path.join(c, 'score.json')) && rowsOf(root).length === 3 && t.status === 0 && runRows.length === 3 && !/uncounted-1/.test(table),
      'rows ' + rowsOf(root).length + '; table rows ' + runRows.length + '; table exit ' + t.status + ' ' + (t.stderr || '').trim() + '\n' + table.slice(0, 600));
    check('315: the table gives each setting a line per planted bug, from its valid runs', /\| code-search-prefix \|[^\n]*2 of 2/.test(table) && /\| known-shell-glob \|[^\n]*0 of 2/.test(table), table.slice(0, 1200));
  }
}

{
  const name = '315: probe-practice builds Notebook with --fixture notebook and refuses a fixture it does not know';
  const root = tmpDir('probe-review-practice-');
  const r = spawnSync(process.execPath, [PRACTICE, path.join(root, 'nb'), '--agents', 'codex', '--fixture', 'notebook'], { cwd: REPO, encoding: 'utf8' });
  const nb = path.join(root, 'nb', 'project');
  const bad = spawnSync(process.execPath, [PRACTICE, path.join(root, 'bad'), '--agents', 'codex', '--fixture', 'nosuch'], { cwd: REPO, encoding: 'utf8' });
  const log = spawnSync('git', ['log', '--format=%s'], { cwd: nb, encoding: 'utf8' }).stdout || '';
  check(name, r.status === 0 && fs.existsSync(path.join(nb, 'plans', 'PLAN-fixture.md')) && fs.existsSync(path.join(nb, '.claude', 'commands', 'reset-notes.md')) && /^Notebook: the prepared change$/m.test(log)
    && bad.status === 1 && /fixture/.test(bad.stderr || ''),
  'exit ' + r.status + ' ' + (r.stderr || '').trim() + '; log ' + JSON.stringify(log) + '; bad exit ' + bad.status + ' ' + (bad.stderr || '').trim());
}

{
  // Issue #337: the copy's page about models maps each of Claude Code's tiers to
  // a Codex model (the owner's tier map). A practice run of a candidate writes it
  // in the place of the tier its mode puts the reviewers on (cheap: sonnet), in
  // the toolkit copy's own commit, so the review's range never shows the change.
  const name = '337: a candidate model is written onto the practice copy\'s tier map';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const root = tmpDir('probe-review-cheap-');
    const r = rig(['--prepare', '--fixture', 'notebook', '--mode', 'cheap', '--reviewer-model', 'gpt-made-up-1', '--root', root]);
    const project = path.join(root, 'practice', 'project');
    const page = read(path.join(project, '.agents', 'tk', 'skills', 'shared', 'model-routing.md'));
    const lines = page.split('\n');
    const copyCommit = (/^Toolkit copy commit: ([0-9a-f]{40})$/m.exec(r.stdout || '') || [])[1];
    const inRange = copyCommit ? (spawnSync('git', ['diff', '--name-only', copyCommit + '..HEAD'], { cwd: project, encoding: 'utf8' }).stdout || '') : '';
    const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: project, encoding: 'utf8' }).stdout || '';
    const parts = {
      exit: r.status === 0,
      tierMap: lines.some(l => l.startsWith('**The tier map in Codex, strongest first:** `fable` is `gpt-6.3-astra`, `opus` is `gpt-6.2-sol`, `sonnet` is `gpt-made-up-1`, `haiku` is `gpt-6-luna`.')),
      notInRange: !!copyCommit && inRange.trim() !== '' && !/\.agents\//.test(inRange),
      clean: dirty.trim() === '',
    };
    // With no candidate the map is left as the copy ships it.
    const root2 = tmpDir('probe-review-nocheap-');
    const r2 = rig(['--prepare', '--fixture', 'pocket', '--root', root2]);
    const page2 = read(path.join(root2, 'practice', 'project', '.agents', 'tk', 'skills', 'shared', 'model-routing.md'));
    parts.leftAlone = r2.status === 0 && page2.split('\n').some(l => l.startsWith('**The tier map in Codex, strongest first:** `fable` is `gpt-6.3-astra`, `opus` is `gpt-6.2-sol`, `sonnet` is `gpt-6.1-terra`,'));
    // A candidate needs a mode that puts the reviewers on a tier.
    parts.needsMode = rig(['--prepare', '--fixture', 'pocket', '--reviewer-model', 'gpt-x', '--root', tmpDir('probe-review-nomode-')]).status === 2;
    check(name, Object.values(parts).every(Boolean), JSON.stringify(parts) + ' ' + (r.stderr || '').trim() + ' ' + (r2.stderr || '').trim());
  }
}

{
  // With no mode word the copy's startup script picks fit (a practice project
  // has no plan), so the scorer must expect the reviewers on fit's tier, not on
  // the session's model, or every such run reads invalid (review of 4d001ea..e7d453d, R1).
  const name = '337: a run with no mode word expects the reviewers on fit\'s model';
  if (!rigThere) check(name, false, 'scripts/probe-review.js is not there');
  else {
    const { reviewerModelFor } = require(RIG);
    const project = tmpDir('probe-review-nomodeword-');
    write(project, '.agents/tk/skills/shared/model-routing.md', '**The tier map in Codex, strongest first:** `fable` is `gpt-6.3-astra`, `opus` is `gpt-6.2-sol`, `sonnet` is `gpt-6.1-terra`, `haiku` is `gpt-6-luna`.\n');
    const got = { none: reviewerModelFor(project, undefined), fit: reviewerModelFor(project, 'fit'), cheap: reviewerModelFor(project, 'cheap'), best: reviewerModelFor(project, 'best') };
    check(name, got.none === 'gpt-6.2-sol' && got.fit === 'gpt-6.2-sol' && got.cheap === 'gpt-6.1-terra' && got.best === null, JSON.stringify(got));
  }
}

console.log('\n' + passed + ' passed, ' + failures.length + ' failed');
if (failures.length) {
  for (const f of failures) console.log('FAIL ' + f);
  process.exit(1);
}
