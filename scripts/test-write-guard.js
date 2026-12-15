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
// Issue #325: begin prints `key: <word>` and end takes that word. The helper
// keeps each label's word and hands it to that label's end, unless `o.noKey`;
// it takes the key line out of begin's stdout (into `key`), and the kept-text
// note out of end's verdict lines, so the older cases read the verdict as they
// always did. `raw` holds stdout as printed, for the cases about both.
const KEYS = new Map();
const keyOf = (cwd, label) => KEYS.get(cwd + '\0' + label);
const bare = (text) => String(text).replace(/ \(kept text: [^)\n]*\)$/gm, '');
function guard(cwd, mode, label, env, extra, o) {
  const words = [GUARD, mode, label].concat(extra || []);
  if (mode === 'end' && !(o && o.noKey) && !(extra && extra.length) && keyOf(cwd, label)) words.push(keyOf(cwd, label));
  const r = spawnSync(process.execPath, words, { cwd, env: env || ENV, encoding: 'utf8', timeout: 30000 });
  const raw = (r.stdout || '').trim();
  let stdout = raw;
  let key = null;
  if (mode === 'begin') {
    const m = /^key: (\S+)$/m.exec(raw);
    if (m) { key = m[1]; KEYS.set(cwd + '\0' + label, key); stdout = raw.replace(/^key: \S+\n?/m, '').trim(); }
  } else stdout = bare(raw);
  return { status: r.status, stdout, raw, key, stderr: (r.stderr || '').trim() };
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
  return fs.existsSync(file) ? bare(fs.readFileSync(file, 'utf8')) : null;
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

// A submodule is a repository inside this one: the last checkpoint holds a link
// to one of its commits, not a file. The guard cannot put one back, and it must
// never delete one, because work in there that was never pushed has no other
// copy. It leaves the folder as the helper left it, still undoes the files it
// can, and names the submodule in the verdict and in a note.
{
  const repo = makeRepo();
  const sub = path.join(repo, 'vendor', 'lib');
  fs.mkdirSync(sub, { recursive: true });
  git(sub, ['init', '-q', '-b', 'main']);
  write(sub, 'lib.txt', 'lib committed\n');
  git(sub, ['add', '-A']);
  git(sub, ['commit', '-q', '-m', 'lib start']);
  git(repo, ['add', 'vendor/lib']);
  git(repo, ['commit', '-q', '-m', 'add a submodule']);
  const link = () => git(repo, ['ls-files', '-s', 'vendor/lib']).out;
  const linkBefore = link();
  const begin = guard(repo, 'begin', 'sub-finder');
  write(sub, 'lib.txt', 'lib changed by the helper\n');
  write(sub, 'unpushed.txt', 'work only this folder holds\n');
  write(repo, 'a.txt', 'a changed by the helper\n');
  const end = guard(repo, 'end', 'sub-finder');
  const kept = exists(repo, 'vendor/lib/.git') && exists(repo, 'vendor/lib/unpushed.txt') && read(sub, 'unpushed.txt') === 'work only this folder holds\n';
  check('314: end never deletes a submodule a helper wrote in, and names it',
    /^160000 /.test(linkBefore) && begin.status === 0 && end.status === 0
      && end.stdout === 'INVALID: reverted 1 change(s): a.txt (and could not put back 1 submodule(s): vendor/lib)'
      && /vendor\/lib/.test(end.stderr) && /submodule/.test(end.stderr) && kept
      && read(repo, 'a.txt') === 'a committed\n' && link() === linkBefore && resultOf(repo, 'sub-finder') === end.stdout + '\n',
    'link ' + JSON.stringify(linkBefore) + '; end ' + show(end) + '; submodule kept ' + kept + '; link after ' + JSON.stringify(link()));
  // The same submodule, already changed when the next helper starts, is that
  // helper's starting point: a helper that writes nothing reads CLEAN.
  guard(repo, 'begin', 'sub-finder-2');
  const next = guard(repo, 'end', 'sub-finder-2');
  check('314: a submodule changed before begin does not make the next helper INVALID', next.status === 0 && next.stdout === 'CLEAN' && kept, show(next));
}

// --- a batch: helpers a stage starts together, under one guard (issue #314) ------
// One begin names every helper, one end judges them all. The guard cannot tell
// whose change a change was, so any change makes every helper of the batch
// INVALID, and the run starts them again one at a time, where a writer is
// named. Each helper still gets a result file of its own, in a folder of its
// own, so whatever counts guarded helpers by those files keeps counting helpers.
console.log('\na batch of helpers under one guard');
// The folders whose result.txt opens with a verdict line: one per guarded helper.
const verdictFolders = (repo) => {
  const dir = path.join(repo, 'reports', 'receipts', 'write-guard');
  return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(n => /^(CLEAN|INVALID: .+)$/.test(String(resultOf(repo, n) || '').split('\n')[0])).sort();
};
{
  const repo = makeRepo();
  write(repo, 'b.txt', 'b edited by the user before the review\n');
  const begin = guard(repo, 'begin', 'r1-finders', null, ['--batch', 'code-finder,security-finder,ux-finder']);
  let state = null;
  try { state = JSON.parse(fs.readFileSync(path.join(stateDir(repo, 'r1-finders'), 'state.json'), 'utf8')); } catch (e) { state = null; }
  const snapshots = fs.readdirSync(path.join(repo, 'reports', 'receipts', 'write-guard')).filter(n => fs.existsSync(path.join(stateDir(repo, n), 'state.json')));
  check('314: begin with a batch records every helper under one snapshot',
    begin.status === 0 && begin.stdout === '' && state !== null && JSON.stringify(state.batch) === JSON.stringify(['code-finder', 'security-finder', 'ux-finder'])
      && snapshots.join(',') === 'r1-finders' && Object.keys(state.files).join(',') === 'b.txt' && verdictFolders(repo).length === 0,
    'begin ' + show(begin) + '; state ' + JSON.stringify(state && state.batch) + '; snapshots ' + snapshots.join(','));
  // While the batch is open, no other guard may begin: a single helper or a second batch.
  const single = guard(repo, 'begin', 'r1-copy-finder');
  const second = guard(repo, 'begin', 'r1-skeptics', null, ['--batch', 'skeptic-1,skeptic-2']);
  check('314: a second begin is refused while a batch is open',
    single.status === 2 && /r1-finders/.test(single.stderr) && second.status === 2 && /r1-finders/.test(second.stderr)
      && !fs.existsSync(stateDir(repo, 'r1-copy-finder')) && !fs.existsSync(stateDir(repo, 'r1-skeptics')),
    'single ' + show(single) + '; batch ' + show(second));
  const end = guard(repo, 'end', 'r1-finders');
  const each = ['code-finder', 'security-finder', 'ux-finder'].map(n => resultOf(repo, 'r1-finders-' + n));
  check('314: a clean batch writes one CLEAN line and one result file for each helper',
    end.status === 0 && end.stdout === 'code-finder: CLEAN\nsecurity-finder: CLEAN\nux-finder: CLEAN' && each.every(r => r === 'CLEAN\n')
      && verdictFolders(repo).join(',') === 'r1-finders-code-finder,r1-finders-security-finder,r1-finders-ux-finder'
      && read(repo, 'b.txt') === 'b edited by the user before the review\n' && guard(repo, 'end', 'r1-finders').status === 2,
    'end ' + show(end) + '; per helper ' + JSON.stringify(each) + '; verdict folders ' + verdictFolders(repo).join(','));
  // After the batch has ended, the next guard begins as usual.
  const after = guard(repo, 'begin', 'r1-copy-finder');
  check('314: a guard begins again once the batch has ended', after.status === 0 && guard(repo, 'end', 'r1-copy-finder').stdout === 'CLEAN', show(after));
}
{
  const repo = makeRepo();
  guard(repo, 'begin', 'r2-finders', null, ['--batch', 'code-finder,security-finder']);
  write(repo, 'a.txt', 'a changed while the batch ran\n');
  write(repo, 'notes/new.txt', 'a file made while the batch ran\n');
  const end = guard(repo, 'end', 'r2-finders');
  const line = 'INVALID: reverted 2 change(s): a.txt, notes/new.txt';
  check('314: a batch where a file changed reads INVALID for every helper and puts the file back',
    end.status === 0 && end.stdout === 'code-finder: ' + line + '\nsecurity-finder: ' + line
      && resultOf(repo, 'r2-finders-code-finder') === line + '\n' && resultOf(repo, 'r2-finders-security-finder') === line + '\n'
      && read(repo, 'a.txt') === 'a committed\n' && !exists(repo, 'notes') && verdictFolders(repo).length === 2 && /kept under/.test(end.stderr),
    'end ' + show(end) + '; a.txt ' + JSON.stringify(read(repo, 'a.txt')));
  // A batch needs names the guard can use as folder names, each once.
  const bad = [['--batch', ''], ['--batch', 'a,,b'], ['--batch', 'a,a'], ['--batch', '../x,y'], ['--batch'], ['--other', 'x'], ['--batch', 'a,b', 'extra']]
    .map(extra => guard(repo, 'begin', 'r2-bad', null, extra)).filter(r => r.status !== 2 || !/usage/.test(r.stderr));
  check('314: begin refuses a batch whose names it cannot use', bad.length === 0 && !fs.existsSync(stateDir(repo, 'r2-bad')), bad.map(show).join(' | '));
}
// A batch writes each helper's verdict to a folder named <label>-<name>, a name
// a guard could also be given as its own label. Begin refuses the clash from
// either side, so a verdict on record is never written over by another guard.
{
  const repo = makeRepo();
  guard(repo, 'begin', 'r4-finders', null, ['--batch', 'code-finder,ux-finder']);
  write(repo, 'a.txt', 'a changed while the batch ran\n');
  guard(repo, 'end', 'r4-finders');
  const line = 'INVALID: reverted 1 change(s): a.txt';
  const clash = guard(repo, 'begin', 'r4-finders-code-finder');
  check('314: begin refuses a label that is a batch helper\'s result folder',
    clash.status === 2 && /r4-finders-code-finder/.test(clash.stderr) && /another label/.test(clash.stderr)
      && resultOf(repo, 'r4-finders-code-finder') === line + '\n' && !fs.existsSync(path.join(stateDir(repo, 'r4-finders-code-finder'), 'state.json')),
    show(clash) + '; result ' + JSON.stringify(resultOf(repo, 'r4-finders-code-finder')));
  // The other way round: a guard's own folder is never taken for a batch helper's.
  guard(repo, 'begin', 'r5-finders-ux-finder');
  const own = guard(repo, 'end', 'r5-finders-ux-finder');
  const batchClash = guard(repo, 'begin', 'r5-finders', null, ['--batch', 'code-finder,ux-finder']);
  check('314: begin refuses a batch whose helper folder is a guard\'s own',
    own.stdout === 'CLEAN' && batchClash.status === 2 && /r5-finders-ux-finder/.test(batchClash.stderr) && /another label/.test(batchClash.stderr)
      && !fs.existsSync(stateDir(repo, 'r5-finders')) && resultOf(repo, 'r5-finders-ux-finder') === 'CLEAN\n',
    'own ' + show(own) + '; batch ' + show(batchClash));
  // The same batch, begun again under its own label: refused since pass 2, where
  // a batch takes a label of its own, so the first batch's verdicts stay on record.
  const again = guard(repo, 'begin', 'r4-finders', null, ['--batch', 'code-finder,ux-finder']);
  check('314: a batch never begins again under a label an earlier batch used',
    again.status === 2 && /an earlier batch already used/.test(again.stderr) && resultOf(repo, 'r4-finders-code-finder') === line + '\n' && resultOf(repo, 'r4-finders-ux-finder') === line + '\n', 'begin ' + show(again));
}
// Two batches never write to one helper's result folder (issue #314, pass 2).
// A run labels each batch with its stamp and batch-<n>, and a helper run again
// one at a time takes the stamp and its own name, so none of the names meet.
// The guard holds the rest: it refuses a label an earlier batch already used,
// and a batch one of whose helper folders already holds a verdict.
{
  const repo = makeRepo();
  const S = '2026-10-31-120000';
  guard(repo, 'begin', S + '-batch-1', null, ['--batch', 'code-finder,audit-skeptic']);
  write(repo, 'a.txt', 'a changed while the first batch ran\n');
  const first = guard(repo, 'end', S + '-batch-1');
  const line = 'INVALID: reverted 1 change(s): a.txt';
  // The same label for the run's next batch: refused, and the first batch's verdicts stay.
  const reused = guard(repo, 'begin', S + '-batch-1', null, ['--batch', 'audit-skeptic']);
  const single = guard(repo, 'begin', S + '-batch-1');
  const kept = resultOf(repo, S + '-batch-1-audit-skeptic') === line + '\n' && String(resultOf(repo, S + '-batch-1')).startsWith('BATCH of 2: ' + line + '\n');
  // The next batch under its own label, with a helper the first batch also had.
  const second = guard(repo, 'begin', S + '-batch-2', null, ['--batch', 'audit-skeptic']);
  const secondEnd = guard(repo, 'end', S + '-batch-2');
  // A helper of the first batch, run again alone under the stamp and its own name.
  const alone = guard(repo, 'begin', S + '-code-finder');
  const aloneEnd = guard(repo, 'end', S + '-code-finder');
  // Two labels that would spell one helper folder: <label>-<name> is r6-a-b for both.
  guard(repo, 'begin', 'r6', null, ['--batch', 'a-b']);
  guard(repo, 'end', 'r6');
  const spelled = guard(repo, 'begin', 'r6-a', null, ['--batch', 'b']);
  check('314: two batches never share one helper\'s result folder',
    first.status === 0 && first.stdout === 'code-finder: ' + line + '\naudit-skeptic: ' + line
      && reused.status === 2 && /an earlier batch already used/.test(reused.stderr) && single.status === 2 && /an earlier batch already used/.test(single.stderr) && kept
      && second.status === 0 && secondEnd.stdout === 'audit-skeptic: CLEAN' && resultOf(repo, S + '-batch-2-audit-skeptic') === 'CLEAN\n' && resultOf(repo, S + '-batch-1-audit-skeptic') === line + '\n'
      && alone.status === 0 && aloneEnd.stdout === 'CLEAN' && resultOf(repo, S + '-code-finder') === 'CLEAN\n' && resultOf(repo, S + '-batch-1-code-finder') === line + '\n'
      && spelled.status === 2 && /r6-a-b/.test(spelled.stderr) && /another label/.test(spelled.stderr) && resultOf(repo, 'r6-a-b') === 'CLEAN\n' && !fs.existsSync(stateDir(repo, 'r6-a')),
    'reused ' + show(reused) + '; single ' + show(single) + '; kept ' + kept + '; second ' + show(secondEnd) + '; alone ' + show(aloneEnd) + '; spelled ' + show(spelled));
}
// The single form is what it was: one helper, one line, one result file in the label's own folder.
{
  const repo = makeRepo();
  const begin = guard(repo, 'begin', 'r3-code-finder');
  const end = guard(repo, 'end', 'r3-code-finder');
  let state = null;
  try { state = JSON.parse(fs.readFileSync(path.join(stateDir(repo, 'r3-code-finder'), 'state.json'), 'utf8')); } catch (e) { state = null; }
  check('314: a single helper still works as before',
    begin.status === 0 && end.status === 0 && end.stdout === 'CLEAN' && resultOf(repo, 'r3-code-finder') === 'CLEAN\n' && state !== null && state.batch === undefined
      && verdictFolders(repo).join(',') === 'r3-code-finder',
    'end ' + show(end) + '; folders ' + verdictFolders(repo).join(','));
}

// --- issue 325: whose guard it is, and what end leaves alone ------------------------
console.log('\nissue 325');
const undoneRoot = (repo) => path.join(repo, 'reports', 'receipts', 'write-guard-undone');
{
  // The key: end refuses without it and with a wrong one, so a later run
  // cannot put files back from a guard an earlier run left open.
  const repo = makeRepo();
  const begin = guard(repo, 'begin', 'keyed');
  write(repo, 'a.txt', 'a changed by the helper\n');
  const none = guard(repo, 'end', 'keyed', null, [], { noKey: true });
  const wrong = guard(repo, 'end', 'keyed', null, ['0000000000000000']);
  const stillChanged = read(repo, 'a.txt') === 'a changed by the helper\n';
  const right = guard(repo, 'end', 'keyed', null, [begin.key || 'none']);
  check('325: end refuses without the key begin printed',
    begin.status === 0 && /^key: [0-9a-f]{8,}$/m.test(begin.raw) && none.status === 2 && wrong.status === 2 && /drop/.test(none.stderr) && stillChanged
      && right.status === 0 && right.stdout.startsWith('INVALID: reverted 1 change(s): a.txt') && read(repo, 'a.txt') === 'a committed\n'
      && !JSON.stringify(JSON.parse(fs.readFileSync(path.join(stateDir(repo, 'keyed'), 'state.json'), 'utf8'))).includes(begin.key || 'none'),
    show(begin) + ' / ' + show(none) + ' / ' + show(wrong) + ' / ' + show(right));
}
{
  // drop: closes a guard, puts nothing back, keeps the files as they were at
  // begin in the kept-text folder, and the next begin is free.
  const repo = makeRepo();
  write(repo, 'b.txt', 'b edited by the user before begin\n');
  guard(repo, 'begin', 'left-open');
  write(repo, 'b.txt', 'b edited again, by whoever, after begin\n');
  const dropped = guard(repo, 'drop', 'left-open');
  const keptFile = path.join(undoneRoot(repo), 'left-open', 'b.txt');
  const next = guard(repo, 'begin', 'next-one');
  check('325: drop closes a guard, puts nothing back and keeps the files as they were at begin',
    dropped.status === 0 && read(repo, 'b.txt') === 'b edited again, by whoever, after begin\n' && fs.existsSync(keptFile) && fs.readFileSync(keptFile, 'utf8') === 'b edited by the user before begin\n'
      && /^DROPPED/.test(dropped.raw) && next.status === 0,
    show(dropped) + ' / kept ' + fs.existsSync(keptFile) + ' / ' + show(next));
}
{
  const repo = makeRepo();
  guard(repo, 'begin', 'earlier-run');
  const second = guard(repo, 'begin', 'this-run');
  check('325: begin names drop for a guard another run left open',
    second.status === 2 && /earlier-run/.test(second.stderr) && /write-guard\.js drop earlier-run/.test(second.stderr), show(second));
}
{
  // A new folder holding a repository of its own: never deleted, named.
  const repo = makeRepo();
  guard(repo, 'begin', 'nest-finder');
  const inner = path.join(repo, 'scratch', 'inner');
  fs.mkdirSync(inner, { recursive: true });
  git(inner, ['init', '-q', '-b', 'main']);
  write(inner, 'work.txt', 'work only this folder holds\n');
  write(repo, 'a.txt', 'a changed by the helper\n');
  const end = guard(repo, 'end', 'nest-finder');
  check('325: a folder holding its own repository made while the guard was open is kept and named',
    end.status === 0 && exists(repo, 'scratch/inner/.git') && read(inner, 'work.txt') === 'work only this folder holds\n' && read(repo, 'a.txt') === 'a committed\n'
      && /could not put back[^\n]*scratch\/inner/.test(end.stdout) && /scratch\/inner/.test(end.stderr),
    show(end) + ' / inner kept ' + exists(repo, 'scratch/inner/.git'));
}
{
  // A commit while the guard is open: its paths are left as the commit left
  // them, in the files and in git's staging.
  const repo = makeRepo();
  write(repo, 'a.txt', 'a edited before begin\n');
  guard(repo, 'begin', 'commit-finder');
  write(repo, 'a.txt', 'a edited and committed during the run\n');
  git(repo, ['commit', '-q', '-am', 'A commit during the run']);
  const head = git(repo, ['rev-parse', 'HEAD']).out;
  const end = guard(repo, 'end', 'commit-finder');
  check('325: a commit made while the guard was open is left as it is',
    end.status === 0 && read(repo, 'a.txt') === 'a edited and committed during the run\n' && status(repo) === '' && git(repo, ['rev-parse', 'HEAD']).out === head
      && /HEAD moved/.test(end.stdout),
    show(end) + ' / a.txt ' + JSON.stringify(read(repo, 'a.txt')) + ' / status ' + JSON.stringify(status(repo)));
}
{
  // With git's folder locked, an index the guard cannot put back is named, and
  // end still prints its verdict (skipped as root, who ignores the lock).
  if (process.getuid && process.getuid() === 0) { passed++; console.log('  ok  325: end prints its verdict where git\'s folder is locked (skipped as root)'); }
  else {
    const repo = makeRepo();
    write(repo, 'b.txt', 'b staged before begin\n');
    git(repo, ['add', 'b.txt']);
    guard(repo, 'begin', 'locked-index');
    git(repo, ['reset', '-q', 'b.txt']);
    write(repo, 'a.txt', 'a changed by the helper\n');
    const gitDir = path.join(repo, '.git');
    const index = path.join(gitDir, 'index');
    fs.chmodSync(index, 0o444);
    fs.chmodSync(gitDir, 0o555);
    let end;
    try { end = guard(repo, 'end', 'locked-index'); } finally { fs.chmodSync(gitDir, 0o755); fs.chmodSync(index, 0o644); }
    check("325: end prints its verdict where git's folder is locked",
      end.status === 0 && /^INVALID: reverted/.test(end.stdout) && resultOf(repo, 'locked-index') !== null && read(repo, 'a.txt') === 'a committed\n',
      show(end));
  }
}
{
  const repo = makeRepo();
  guard(repo, 'begin', 'kept-finder');
  write(repo, 'a.txt', 'a changed by the helper\n');
  const end = guard(repo, 'end', 'kept-finder');
  check('325: the verdict line names the folder of kept text',
    end.status === 0 && /^INVALID: reverted 1 change\(s\): a\.txt \(kept text: reports\/receipts\/write-guard-undone\/kept-finder\)$/.test(end.raw)
      && fs.readFileSync(path.join(undoneRoot(repo), 'kept-finder', 'a.txt'), 'utf8') === 'a changed by the helper\n',
    show(end));
}
// #329: end deleted a changed file and wrote the old text in its place, so a
// program that still held the file open (a helper's process that outlived its
// answer) went on writing to a file nobody could see. When a restore follows,
// the changed file is moved into the kept-text folder, so what the program
// writes later lands in the kept copy. Windows does not let a file held open
// be moved this way, so the case runs on Linux and macOS only.
if (process.platform === 'win32') {
  console.log('  skip  the held-open case of issue 329: Windows does not move a file held open');
} else {
  const repo = makeRepo();
  write(repo, 'b.txt', 'b edited before begin\n');
  guard(repo, 'begin', 'held-open');
  const fdA = fs.openSync(path.join(repo, 'a.txt'), 'a');
  const fdB = fs.openSync(path.join(repo, 'b.txt'), 'a');
  fs.writeSync(fdA, 'helper wrote\n');
  fs.writeSync(fdB, 'helper wrote\n');
  const end = guard(repo, 'end', 'held-open');
  fs.writeSync(fdA, 'LATER\n');
  fs.writeSync(fdB, 'LATER\n');
  fs.closeSync(fdA);
  fs.closeSync(fdB);
  const keptA = path.join(undoneRoot(repo), 'held-open', 'a.txt');
  const keptB = path.join(undoneRoot(repo), 'held-open', 'b.txt');
  const keptText = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
  check('329: a file held open across end keeps later writes in the kept copy',
    end.status === 0 && /^INVALID: reverted 2 change\(s\)/.test(end.stdout)
      && keptText(keptA) === 'a committed\nhelper wrote\nLATER\n' && read(repo, 'a.txt') === 'a committed\n'
      && keptText(keptB) === 'b edited before begin\nhelper wrote\nLATER\n' && read(repo, 'b.txt') === 'b edited before begin\n',
    show(end) + ' | kept a ' + JSON.stringify(keptText(keptA)) + ' kept b ' + JSON.stringify(keptText(keptB)) + ' | a ' + JSON.stringify(read(repo, 'a.txt')));
}
{
  const repo = makeRepo();
  write(repo, 'b.txt', 'b edited before begin\n');
  guard(repo, 'begin', 'clean-finder');
  const copies = path.join(stateDir(repo, 'clean-finder'), 'content');
  const hadCopies = fs.existsSync(path.join(copies, 'b.txt'));
  const end = guard(repo, 'end', 'clean-finder');
  check("325: a clean end removes the guard's own copies",
    hadCopies && end.status === 0 && end.stdout === 'CLEAN' && !fs.existsSync(copies) && resultOf(repo, 'clean-finder') === 'CLEAN\n',
    show(end) + ' / copies before ' + hadCopies + ' after ' + fs.existsSync(copies));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
