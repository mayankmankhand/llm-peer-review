#!/usr/bin/env node
'use strict';
// test-write-guard.js - assertions for .claude/scripts/write-guard.js (issue #287),
// the guard the toolkit puts around a helper outside Claude Code: begin records
// the tree, end undoes whatever the helper changed and prints CLEAN or INVALID,
// the same line it writes to result.txt beside its snapshot.
//
// Every case runs in a throwaway git repository under the temp folder, with a
// hermetic git environment (no global or system config, no GIT_DIR leaking in
// from a hook), so a run never touches this repository. Same shape as the other
// suites: dependency-free, one line per check, and every failure detail kept to
// one line so the release gate's tail shows the case names.
//
//   node scripts/test-write-guard.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GUARD = path.resolve(__dirname, '..', '.claude', 'scripts', 'write-guard.js');

// Every temp path this suite creates, removed when the process exits for any reason.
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
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
function guard(cwd, mode, label, env) {
  const r = spawnSync(process.execPath, [GUARD, mode, label], { cwd, env: env || ENV, encoding: 'utf8', timeout: 30000 });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}
function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
// The status git shows, one `XY path` per line. Only trailing space is cut:
// the leading space of ` M` is what says a change is not staged.
const status = (repo) => (spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: repo, env: ENV, encoding: 'utf8' }).stdout || '').replace(/\s+$/, '');
const show = (r) => 'exit ' + r.status + ', stdout ' + JSON.stringify(r.stdout) + ', stderr ' + JSON.stringify(r.stderr);

// A repository with two committed files and reports/ ignored, as a seeded project has.
function makeRepo() {
  const repo = tmpDir('write-guard-');
  git(repo, ['init', '-q', '-b', 'main']);
  write(repo, 'a.txt', 'a committed\n');
  write(repo, 'b.txt', 'b committed\n');
  write(repo, '.gitignore', 'reports/\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'start']);
  return repo;
}
const stateDir = (repo, label) => path.join(repo, 'reports', 'receipts', 'write-guard', label);
// A label's result.txt, or null when end never wrote one.
function resultOf(repo, label) {
  const file = path.join(stateDir(repo, label), 'result.txt');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

console.log('\nthe write-guard around a helper');

// 1. A helper edits a committed file and a file that was already dirty before
//    begin: end puts back HEAD's text in the first and the pre-begin text in the
//    second, and names both.
{
  const repo = makeRepo();
  write(repo, 'b.txt', 'b edited by the user before the review\n');
  const begin = guard(repo, 'begin', 'code-finder');
  write(repo, 'a.txt', 'a changed by the helper\n');
  write(repo, 'b.txt', 'b changed again by the helper\n');
  const end = guard(repo, 'end', 'code-finder');
  check('287: end restores a file a helper changed and prints INVALID with the path',
    begin.status === 0 && end.status === 0
      && end.stdout === 'INVALID: reverted 2 change(s): a.txt, b.txt'
      && read(repo, 'a.txt') === 'a committed\n'
      && read(repo, 'b.txt') === 'b edited by the user before the review\n',
    'begin ' + show(begin) + '; end ' + show(end) + '; a.txt ' + JSON.stringify(exists(repo, 'a.txt') ? read(repo, 'a.txt') : null));
}

// 2. A helper creates a file in a new folder and stages it, and stages a change
//    the user had left unstaged: end deletes the new file (and its empty
//    folder), takes it out of the index, and puts the user's change back to
//    unstaged with its text intact.
{
  const repo = makeRepo();
  write(repo, 'b.txt', 'b edited by the user, not staged\n');
  const begin = guard(repo, 'begin', 'security-finder');
  write(repo, 'notes/new.txt', 'a file the helper made\n');
  git(repo, ['add', 'notes/new.txt', 'b.txt']);
  const end = guard(repo, 'end', 'security-finder');
  const st = status(repo);
  check('287: end deletes a file a helper created and unstages a path it staged',
    begin.status === 0 && end.status === 0
      && end.stdout === 'INVALID: reverted 2 change(s): b.txt, notes/new.txt'
      && !exists(repo, 'notes/new.txt') && !exists(repo, 'notes')
      && st === ' M b.txt' && read(repo, 'b.txt') === 'b edited by the user, not staged\n',
    'end ' + show(end) + '; status ' + JSON.stringify(st));
}

// 3. Nothing changes while the helper runs: CLEAN, and the user's own
//    uncommitted work is left exactly as it was.
{
  const repo = makeRepo();
  write(repo, 'a.txt', 'a edited by the user\n');
  write(repo, 'draft.txt', 'an untracked draft\n');
  const before = status(repo);
  const begin = guard(repo, 'begin', 'ux-finder');
  const end = guard(repo, 'end', 'ux-finder');
  check('287: end prints CLEAN when nothing changed',
    begin.status === 0 && end.status === 0 && end.stdout === 'CLEAN'
      && status(repo) === before && read(repo, 'a.txt') === 'a edited by the user\n' && read(repo, 'draft.txt') === 'an untracked draft\n',
    'end ' + show(end) + '; status ' + JSON.stringify(status(repo)));
}

// 4. The verdict line is also a file, so a scorer can count guarded helpers
//    after the run: result.txt beside the snapshot, holding the same line.
{
  const repo = makeRepo();
  guard(repo, 'begin', 'plan-finder');
  write(repo, 'a.txt', 'a changed by the helper\n');
  const end = guard(repo, 'end', 'plan-finder');
  const result = resultOf(repo, 'plan-finder');
  check('287: end writes its line to result.txt beside the snapshot',
    end.status === 0 && result === end.stdout + '\n' && /^INVALID: /.test(result) && fs.existsSync(path.join(stateDir(repo, 'plan-finder'), 'state.json')),
    'end ' + show(end) + '; result.txt ' + JSON.stringify(result));
}

// 5. Outside a git repository there is nothing to snapshot: begin refuses
//    with a reason and leaves no folder behind.
{
  const plain = tmpDir('write-guard-plain-');
  const env = Object.assign({}, ENV, { GIT_CEILING_DIRECTORIES: path.dirname(plain) });
  const begin = guard(plain, 'begin', 'code-finder', env);
  check('287: begin refuses to run outside a git repository and writes nothing',
    begin.status === 2 && /not inside a git repository/.test(begin.stderr) && begin.stdout === '' && fs.readdirSync(plain).length === 0,
    'begin ' + show(begin) + '; left ' + JSON.stringify(fs.readdirSync(plain)));
}

// 6. Two helpers one after the other, each under its own label: each end
//    judges only its own run, and the first verdict survives the second.
{
  const repo = makeRepo();
  guard(repo, 'begin', 'skeptic-1');
  write(repo, 'a.txt', 'a changed by the first helper\n');
  const endA = guard(repo, 'end', 'skeptic-1');
  const beginB = guard(repo, 'begin', 'skeptic-2');
  const endB = guard(repo, 'end', 'skeptic-2');
  const resultA = resultOf(repo, 'skeptic-1');
  const resultB = resultOf(repo, 'skeptic-2');
  check('287: two labels keep separate snapshots',
    endA.stdout === 'INVALID: reverted 1 change(s): a.txt' && beginB.status === 0 && endB.stdout === 'CLEAN'
      && resultA === endA.stdout + '\n' && resultB === 'CLEAN\n',
    'end A ' + show(endA) + '; end B ' + show(endB));
}

// 7. A snapshot cannot tell two writers apart, so guarded helpers run one at a
//    time: begin refuses while another label is still open, names it, and
//    writes nothing for the refused label.
{
  const repo = makeRepo();
  const beginA = guard(repo, 'begin', 'code-finder');
  const beginB = guard(repo, 'begin', 'copy-finder');
  const endA = guard(repo, 'end', 'code-finder');
  check('287: begin refuses while another label is still open',
    beginA.status === 0 && beginB.status === 2 && /code-finder/.test(beginB.stderr)
      && !fs.existsSync(stateDir(repo, 'copy-finder')) && endA.stdout === 'CLEAN',
    'second begin ' + show(beginB));
}

// 8. A helper that commits: the verdict is INVALID and says HEAD moved, and the
//    commit is left for the user to judge, never rewound by the guard.
{
  const repo = makeRepo();
  const head = git(repo, ['rev-parse', 'HEAD']).out;
  guard(repo, 'begin', 'deps-finder');
  write(repo, 'a.txt', 'a committed by the helper\n');
  git(repo, ['commit', '-q', '-am', 'helper commit']);
  const end = guard(repo, 'end', 'deps-finder');
  const after = git(repo, ['rev-parse', 'HEAD']).out;
  check('287: a helper commit is reported INVALID and never rewound',
    end.status === 0 && /^INVALID: reverted 0 change\(s\) \(and HEAD moved\)$/.test(end.stdout) && after !== head && /HEAD moved/.test(end.stderr),
    'end ' + show(end));
}

// What the guard undoes may have been the user's own edit, made while the
// helper ran: it cannot tell whose a change was. So end keeps a copy of each
// file's text before it puts the old one back, and says where on stderr.
{
  const repo = makeRepo();
  write(repo, 'b.txt', 'b edited by the user before the review\n');
  guard(repo, 'begin', 'keep-copy');
  write(repo, 'a.txt', 'a edited while the helper ran\n');
  write(repo, 'b.txt', 'b edited again while the helper ran\n');
  write(repo, 'notes/new.txt', 'a new file made while the helper ran\n');
  const end = guard(repo, 'end', 'keep-copy');
  const where = /kept under (\S+)/.exec(end.stderr);
  const kept = (rel) => (where && exists(repo, path.join(where[1], rel)) ? read(repo, path.join(where[1], rel)) : null);
  check('287: end keeps a copy of every file it undoes and says where',
    end.stdout.startsWith('INVALID: reverted 3 change(s)') && read(repo, 'a.txt') === 'a committed\n'
      && read(repo, 'b.txt') === 'b edited by the user before the review\n' && !exists(repo, 'notes/new.txt')
      && kept('a.txt') === 'a edited while the helper ran\n' && kept('b.txt') === 'b edited again while the helper ran\n'
      && kept('notes/new.txt') === 'a new file made while the helper ran\n',
    show(end));
  // The same label undone a second time never writes over the first copy.
  guard(repo, 'begin', 'keep-copy');
  write(repo, 'a.txt', 'a second edit\n');
  const again = guard(repo, 'end', 'keep-copy');
  const whereAgain = /kept under (\S+)/.exec(again.stderr);
  check('287: a second undo under the same label keeps the first copy',
    where && whereAgain && whereAgain[1] !== where[1] && kept('a.txt') === 'a edited while the helper ran\n'
      && read(repo, path.join(whereAgain[1], 'a.txt')) === 'a second edit\n',
    show(again));
  guard(repo, 'begin', 'keep-clean');
  const clean = guard(repo, 'end', 'keep-clean');
  check('287: a clean end keeps no copy', clean.stdout === 'CLEAN' && !/kept under/.test(clean.stderr), show(clean));
}

// Codex's sandbox keeps git's folder read-only (issue #314), so the undo may
// write nothing there: no checkout, no index update. A helper there cannot
// stage anything either, so only the working tree needs putting back: a file
// that was clean from the last checkpoint, one that was already edited from
// the copy begin kept, a deleted one with its mode, and a new one removed.
// The folder is made read-only where the system honors that, and the index
// file's bytes are compared either way, which also holds where it does not
// (as root, or on Windows).
{
  const repo = makeRepo();
  write(repo, 'tool.sh', '#!/bin/sh\necho tool\n');
  fs.chmodSync(path.join(repo, 'tool.sh'), 0o755);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'add a tool']);
  write(repo, 'b.txt', 'b edited by the user before the review\n');
  const begin = guard(repo, 'begin', 'locked');
  write(repo, 'a.txt', 'a changed by the helper\n');
  write(repo, 'b.txt', 'b changed again by the helper\n');
  write(repo, 'notes/new.txt', 'a file the helper made\n');
  fs.rmSync(path.join(repo, 'tool.sh'));
  const gitDir = path.join(repo, '.git');
  const index = path.join(gitDir, 'index');
  const indexBefore = fs.readFileSync(index);
  fs.chmodSync(index, 0o444);
  fs.chmodSync(gitDir, 0o555);
  let end;
  try { end = guard(repo, 'end', 'locked'); } finally { fs.chmodSync(gitDir, 0o755); fs.chmodSync(index, 0o644); }
  const toolBack = exists(repo, 'tool.sh') && read(repo, 'tool.sh') === '#!/bin/sh\necho tool\n'
    && (process.platform === 'win32' || (fs.statSync(path.join(repo, 'tool.sh')).mode & 0o111) !== 0);
  check('314: end undoes a helper\'s changes with git\'s folder read-only',
    begin.status === 0 && end.status === 0 && end.stdout === 'INVALID: reverted 4 change(s): a.txt, b.txt, notes/new.txt, tool.sh'
      && read(repo, 'a.txt') === 'a committed\n' && read(repo, 'b.txt') === 'b edited by the user before the review\n'
      && !exists(repo, 'notes') && toolBack && fs.readFileSync(index).equals(indexBefore) && status(repo) === ' M b.txt',
    'end ' + show(end) + '; index unchanged ' + fs.readFileSync(index).equals(indexBefore) + '; tool back ' + toolBack + '; status ' + JSON.stringify(status(repo)));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
