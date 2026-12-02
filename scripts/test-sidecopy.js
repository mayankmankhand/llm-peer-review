#!/usr/bin/env node
'use strict';
// test-sidecopy.js - assertions for .claude/scripts/sidecopy.js (issue #314,
// pass 2), the script a Codex rules file lets out of the sandbox to make,
// rename and remove a side copy of the project.
//
// Each case builds a scratch project under the temp folder with the script's
// copy where a project holds it (.agents/tk/scripts/, beside the checkpoint
// script and the shared module it loads), and runs that copy. Same shape as
// the other suites: dependency-free, one line per check. Every case fails by
// name while the script is missing, because nothing was made.
//
//   node scripts/test-sidecopy.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.resolve(__dirname, '..', '.claude', 'scripts');
const COPY_DIR = path.join('.agents', 'tk', 'scripts');
const CARRIED = ['sidecopy.js', 'outside-git.js', 'checkpoint.js'];

const tempPaths = [];
function tmpDir(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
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

// No GIT_ variable from a parent git, and no global git settings of this
// machine's: an empty home.
const EMPTY_HOME = tmpDir('sidecopy-home-');
const BASE_ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/.test(k)) BASE_ENV[k] = v;
Object.assign(BASE_ENV, { HOME: EMPTY_HOME, XDG_CONFIG_HOME: path.join(EMPTY_HOME, 'xdg') });

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, env: BASE_ENV, encoding: 'utf8' });
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
function write(root, rel, content, mode) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  if (mode) fs.chmodSync(abs, mode);
}
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
const show = (r) => 'exit ' + r.status + ', stdout ' + JSON.stringify(r.stdout) + ', stderr ' + JSON.stringify(r.stderr);
const branches = (root) => git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']).out.split('\n').sort().join(' ');
const sideCopies = (root) => git(root, ['worktree', 'list', '--porcelain']).out.split('\n').filter(l => l.startsWith('worktree ')).length - 1;

// A project with one committed file, side copies and reports ignored as a
// seeded project has them, its own identity, and the scripts' copies.
function makeProject() {
  const root = tmpDir('sidecopy-');
  git(root, ['init', '-q', '-b', 'main']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(root, ['config', k, v]);
  write(root, 'a.txt', 'a committed\n');
  write(root, '.gitignore', 'reports/\n.claude/worktrees/\n');
  for (const name of CARRIED) if (fs.existsSync(path.join(SCRIPTS, name))) write(root, path.join(COPY_DIR, name), fs.readFileSync(path.join(SCRIPTS, name)));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'start']);
  return root;
}
function run(root, args, opts) {
  const o = opts || {};
  const r = spawnSync(process.execPath, [path.join(root, COPY_DIR, 'sidecopy.js')].concat(args), { cwd: o.cwd || root, env: o.env || BASE_ENV, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}
// The script's refusal: exit 2, its own line on stderr, and no side copy made.
const refused = (r, why) => r.status === 2 && /^sidecopy\.js: refused: /m.test(r.stderr) && (!why || why.test(r.stderr));
// A hook that leaves a marker when git runs it.
function plantHook(root, name, marker) { write(root, path.join('.git', 'hooks', name), '#!/bin/sh\necho ran > "' + marker + '"\n', 0o755); }

console.log('\nthe side-copy script');

// 1. add: the folder, the branch, the files, and the recorded cut point.
{
  const root = makeProject();
  const start = git(root, ['rev-parse', 'HEAD']).out;
  const made = run(root, ['add', '1']);
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  check('314: add makes a side copy on a new branch and records its cut',
    made.status === 0 && made.stdout === 'side copy made: ' + side + ' on branch worktree-1, cut from ' + start &&
    exists(side, 'a.txt') && git(side, ['rev-parse', '--abbrev-ref', 'HEAD']).out === 'worktree-1' && git(root, ['config', '--get', 'branch.worktree-1.tkCut']).out === start &&
    git(root, ['status', '--porcelain']).out === '', show(made));
  const again = run(root, ['add', '1']);
  check('314: add refuses a number that is taken', refused(again, /already there/) && sideCopies(root) === 1, show(again));
  const fromSide = run(side, ['add', '2']);
  check('314: the script refuses to act from a side copy\'s own copy of it', refused(fromSide, /itself a side copy/) && sideCopies(root) === 1, show(fromSide));
}

// 2. add takes a number and nothing else: no path, no option, no second word.
{
  const root = makeProject();
  const outside = tmpDir('sidecopy-outside-');
  const tries = [['add', '../../x'], ['add', path.join(outside, 'x')], ['add', '1/../../../x'], ['add', '-f'], ['add', '--detach'], ['add', '1', '--force'], ['add', '0'], ['add'], ['add', '1', path.join(outside, 'y')]];
  const off = tries.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  check('314: add refuses a folder outside the worktrees folder',
    off.length === 0 && sideCopies(root) === 0 && fs.readdirSync(outside).length === 0 && branches(root) === 'main', off.join(' | '));
  // .claude/worktrees reached through a link to a folder outside the project.
  const linked = makeProject();
  fs.mkdirSync(path.join(linked, '.claude'), { recursive: true });
  fs.symlinkSync(outside, path.join(linked, '.claude', 'worktrees'), 'dir');
  const through = run(linked, ['add', '1']);
  check('314: add refuses a worktrees folder that is a link', refused(through, /linked folder|not a plain folder/) && fs.readdirSync(outside).length === 0, show(through));
}

// 3. A hook that a checkout would run: refused, and the hook never ran.
{
  const root = makeProject();
  const marker = path.join(tmpDir('sidecopy-marker-'), 'ran.txt');
  plantHook(root, 'post-checkout', marker);
  const hooked = run(root, ['add', '1']);
  const byPath = makeProject();
  const hooks = tmpDir('sidecopy-hooks-');
  write(hooks, 'post-checkout', '#!/bin/sh\necho ran > "' + marker + '"\n', 0o755);
  git(byPath, ['config', 'core.hooksPath', hooks]);
  const pathed = run(byPath, ['add', '1']);
  check('314: add refuses when a hook would run',
    refused(hooked, /post-checkout hook/) && refused(pathed, /core\.hooksPath/) && !fs.existsSync(marker) && sideCopies(root) === 0 && sideCopies(byPath) === 0, show(hooked) + ' / ' + show(pathed));
}

// 4. A file of the commit passes through a content filter: checking it out
//    would run the filter's program, so no side copy is made.
{
  const root = makeProject();
  const marker = path.join(tmpDir('sidecopy-marker-'), 'ran.txt');
  git(root, ['config', 'filter.plant.smudge', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
  git(root, ['config', 'filter.plant.clean', 'cat']);
  write(root, '.gitattributes', 'a.txt filter=plant\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'a filter line']);
  fs.rmSync(marker, { force: true });
  const filtered = run(root, ['add', '1']);
  check('314: add refuses a tree that passes a file through a filter',
    refused(filtered, /content filter/) && !fs.existsSync(marker) && sideCopies(root) === 0 && branches(root) === 'main' &&
    fs.readdirSync(path.join(root, '.git')).every(n => !n.startsWith('tk-outside-index')), show(filtered));
  // The line only in the working tree, not in the commit, does not apply to the copy.
  const loose = makeProject();
  write(loose, '.gitattributes', 'a.txt filter=plant\n');
  const fine = run(loose, ['add', '1']);
  check('314: a filter line that is not in the commit does not stop the side copy', fine.status === 0 && sideCopies(loose) === 1, show(fine));
}

// 5. rename: only the side copy's branch, only to an issue branch name.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const start = git(root, ['config', '--get', 'branch.worktree-1.tkCut']).out;
  const bad = [['rename', '1', 'main'], ['rename', '1', '-D'], ['rename', '1', 'worktree-5'], ['rename', '1', 'feature/x'], ['rename', '1', 'worktree-5-a..b'], ['rename', '1', 'worktree-5-x', 'extra'], ['rename', '9', 'worktree-5-x'], ['rename', 'main', 'worktree-5-x']];
  const off = bad.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  const renamed = run(root, ['rename', '1', 'worktree-314-codex-pass-2']);
  check('314: rename takes only an issue branch name',
    off.length === 0 && renamed.status === 0 && renamed.stdout === 'side copy branch renamed: worktree-1 to worktree-314-codex-pass-2' && branches(root) === 'main worktree-314-codex-pass-2' &&
    git(root, ['config', '--get', 'branch.worktree-314-codex-pass-2.tkCut']).out === start, off.join(' | ') + ' / ' + show(renamed));
}

// 6. remove: never a side copy that holds unsaved work; its branch is kept.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  write(side, 'new.txt', 'not saved\n');
  const dirty = run(root, ['remove', 'worktree-1']);
  fs.rmSync(path.join(side, 'new.txt'));
  write(side, 'a.txt', 'changed\n');
  const changed = run(root, ['remove', 'worktree-1']);
  const forced = run(root, ['remove', '--force', 'worktree-1']);
  git(side, ['checkout', '--', 'a.txt']);
  const clean = run(root, ['remove', 'worktree-1']);
  // The folder goes by the line remove prints, run inside the sandbox (issue #320).
  const line = /^next, inside the sandbox: rm -r (\S+)$/m.exec(clean.stdout);
  if (line) fs.rmSync(path.join(root, line[1]), { recursive: true });
  check('314: remove refuses a side copy with unsaved work',
    refused(dirty, /unsaved work/) && refused(changed, /unsaved work/) && refused(forced) && clean.status === 0 && line !== null && !fs.existsSync(side) && branches(root) === 'main worktree-1' && sideCopies(root) === 0,
    show(dirty) + ' / ' + show(changed) + ' / ' + show(forced) + ' / ' + show(clean));
}

// 6b. remove reads the side copy's state, which rereads its kept files: a
//     filter named by an attributes file never saved in git is refused there,
//     and never runs.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  const marker = path.join(tmpDir('sidecopy-marker-'), 'ran.txt');
  git(root, ['config', 'filter.plant.clean', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
  write(side, '.gitattributes', 'a.txt filter=plant\n');
  const old = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(path.join(side, 'a.txt'), old, old);
  const removed = run(root, ['remove', 'worktree-1']);
  check('314: remove refuses a side copy whose kept file an unsaved attributes file passes through a filter',
    refused(removed, /content filter/) && !fs.existsSync(marker) && fs.existsSync(side), show(removed));
}

// 7. remove: only a folder git itself lists as this repository's side copy.
{
  const root = makeProject();
  run(root, ['add', '1']);
  // A plain folder, a side copy of another repository, and a link to outside.
  write(root, '.claude/worktrees/plain/keep.txt', 'keep\n');
  const other = makeProject();
  git(other, ['worktree', 'add', '-q', '-b', 'theirs', path.join(root, '.claude', 'worktrees', 'foreign'), 'HEAD']);
  const outside = tmpDir('sidecopy-outside-');
  write(outside, 'keep.txt', 'keep\n');
  fs.symlinkSync(outside, path.join(root, '.claude', 'worktrees', 'linked'), 'dir');
  const results = [['remove', 'plain'], ['remove', 'foreign'], ['remove', 'linked'], ['remove', '../..'], ['remove', '.'], ['remove', path.join(root, '.claude', 'worktrees', 'worktree-1')], ['remove', 'worktree-1', 'plain']].map(a => [a, run(root, a)]);
  const off = results.filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  check('314: remove refuses a folder that is not this repository\'s side copy',
    off.length === 0 && exists(root, '.claude/worktrees/plain/keep.txt') && exists(root, '.claude/worktrees/foreign/a.txt') && exists(outside, 'keep.txt') && sideCopies(root) === 1, off.join(' | '));
  // The `.git` file inside the side copy rewritten to point at another repository:
  // git is told where the side copy's records are, so the rewrite changes nothing.
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  fs.writeFileSync(path.join(side, '.git'), 'gitdir: ' + path.join(other, '.git') + '\n');
  write(side, 'new.txt', 'not saved\n');
  const tampered = run(root, ['remove', 'worktree-1']);
  check('314: a rewritten .git file inside the side copy is never trusted', refused(tampered, /unsaved work/) && fs.existsSync(side), show(tampered));
}

// 8. where: the command by the full paths the rules file names, or exit 3.
{
  const root = makeProject();
  const none = run(root, ['where']);
  const script = path.join(root, COPY_DIR, 'sidecopy.js');
  write(root, '.codex/rules/tk-side-copies.rules', 'prefix_rule(\n    pattern = [' + JSON.stringify(process.execPath) + ', ' + JSON.stringify(script) + '],\n    decision = "allow",\n)\n');
  const printed = run(root, ['where']);
  write(root, '.codex/rules/tk-side-copies.rules', 'prefix_rule(\n    pattern = [' + JSON.stringify(process.execPath) + ', "/elsewhere/.agents/tk/scripts/sidecopy.js"],\n    decision = "allow",\n)\n');
  const moved = run(root, ['where']);
  const junk = run(root, ['paint']);
  check('314: where prints the full command for this project',
    none.status === 3 && /No Codex rule names this script/.test(none.stdout) && printed.status === 0 && printed.stdout.includes('  ' + process.execPath + ' ' + script + ' add <n>') &&
    printed.stdout.includes(script + ' rename <n> <branch>') && printed.stdout.includes(script + ' remove <name>') && /--in <the side copy's folder>/.test(printed.stdout) &&
    moved.status === 3 && refused(junk), show(none) + ' / ' + show(printed).slice(0, 200) + ' / ' + show(moved) + ' / ' + show(junk));
  // A rule written under a node program that is gone since names a command
  // that cannot run: where says so and prints none (the v8.1.0 release review).
  write(root, '.codex/rules/tk-side-copies.rules', 'prefix_rule(\n    pattern = [' + JSON.stringify(path.join(root, 'node-gone', 'node')) + ', ' + JSON.stringify(script) + '],\n    decision = "allow",\n)\n');
  const stale = run(root, ['where']);
  check('release review: where says so when the rule names a node program that is gone',
    stale.status === 3 && /no longer there/.test(stale.stdout) && !stale.stdout.includes(' add <n>'), show(stale));
  // A side copy whose folder was deleted by hand leaves a record behind: prune
  // clears that record, and a live side copy stays listed with its folder.
  run(root, ['add', '2']);
  run(root, ['add', '3']);
  fs.rmSync(path.join(root, '.claude', 'worktrees', 'worktree-3'), { recursive: true, force: true });
  const listedBefore = sideCopies(root);
  const pruned = run(root, ['prune']);
  const listedAfter = sideCopies(root);
  check('314: prune clears the records and nothing else',
    pruned.status === 0 && pruned.stdout === 'side copies pruned' && listedBefore === 2 && listedAfter === 1 && fs.existsSync(path.join(root, '.claude', 'worktrees', 'worktree-2', 'a.txt')),
    show(pruned) + ' / listed before ' + listedBefore + ', after ' + listedAfter);
}

// 9. Issue #318: the script holds a side copy in git's own folder while it
//    works on it, so a link swapped in at the side copy's name gets nowhere. A
//    stand-in git (scripts/standin-git.js) records every call and, at the call
//    that writes, swaps the name for a link to an outside folder, as a program
//    left running inside the sandbox could. Each case first requires the
//    stand-in's record, so a script that never started it cannot pass.
const { standinGit } = require('./standin-git.js');
const heldAt = (root, name) => path.join(root, '.git', 'tk-held', name);
// Done, or refused with the side copy named as held: either way, nothing outside.
const doneOrHeld = (r, root, name) => r.status === 0 || (refused(r, /held/) && fs.existsSync(heldAt(root, name)));
{
  const root = makeProject();
  const outside = tmpDir('sidecopy-outside-');
  const s = standinGit({ trigger: 'worktree add', target: path.join(root, '.claude', 'worktrees', 'worktree-1'), outside });
  const r = run(root, ['add', '1'], { env: s.env(BASE_ENV) });
  check('318: add writes nothing outside when the new folder is swapped for a link before git runs',
    s.calls().length > 0 && s.swapped() && fs.readdirSync(outside).length === 0 && doneOrHeld(r, root, 'worktree-1'),
    show(r) + ' / outside holds ' + JSON.stringify(fs.readdirSync(outside)) + ' / ' + s.calls().length + ' git calls');
}
// (The #318 case "remove hands git only the held folder" is gone with the
// hold: since #320 remove deletes nothing from here, which the #320 case below
// checks against every git call the stand-in records.)
// A side copy another run is holding: its owner file names a process that is
// still running (this suite's own), so the copy is left exactly where it is.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const folder = path.join(root, '.claude', 'worktrees', 'worktree-1');
  fs.mkdirSync(path.join(root, '.git', 'tk-held'), { recursive: true });
  fs.renameSync(folder, heldAt(root, 'worktree-1'));
  fs.writeFileSync(heldAt(root, 'worktree-1') + '.owner', JSON.stringify({ pid: process.pid }) + '\n');
  const r = run(root, ['remove', 'worktree-1']);
  check('318: a second script leaves alone a side copy that a running script holds',
    refused(r, /busy/) && fs.existsSync(path.join(heldAt(root, 'worktree-1'), 'a.txt')) && !fs.existsSync(folder), show(r));
}
// A run that stopped while it held a side copy: its process is gone, so the
// next run puts the copy back first, then does its own work.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const folder = path.join(root, '.claude', 'worktrees', 'worktree-1');
  fs.mkdirSync(path.join(root, '.git', 'tk-held'), { recursive: true });
  fs.renameSync(folder, heldAt(root, 'worktree-1'));
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(heldAt(root, 'worktree-1') + '.owner', JSON.stringify({ pid: gone }) + '\n');
  const r = run(root, ['rename', '1', 'worktree-318-held']);
  check('318: a side copy left held by a stopped run is put back by the next run',
    r.status === 0 && exists(folder, 'a.txt') && !fs.existsSync(heldAt(root, 'worktree-1')) && !fs.existsSync(heldAt(root, 'worktree-1') + '.owner') &&
    git(folder, ['rev-parse', '--abbrev-ref', 'HEAD']).out === 'worktree-318-held' && sideCopies(root) === 1, show(r));
}
// A run that stopped after it claimed a side copy but before it moved it
// (review of #318): its owner file is there and no copy is held. Its process
// is gone, so the next run clears the file and does its own work; one whose
// process still runs keeps the side copy busy. Since #320 only add holds a
// side copy (the new one), so add is the run these cases drive.
{
  const root = makeProject();
  fs.mkdirSync(path.join(root, '.git', 'tk-held'), { recursive: true });
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(heldAt(root, 'worktree-1') + '.owner', JSON.stringify({ pid: gone }) + '\n');
  const r = run(root, ['add', '1']);
  check('318: an owner file left by a stopped run with no copy held does not keep the side copy busy',
    r.status === 0 && exists(root, '.claude/worktrees/worktree-1/a.txt') && !fs.existsSync(heldAt(root, 'worktree-1') + '.owner') && sideCopies(root) === 1, show(r));
}
{
  const root = makeProject();
  fs.mkdirSync(path.join(root, '.git', 'tk-held'), { recursive: true });
  fs.writeFileSync(heldAt(root, 'worktree-1') + '.owner', JSON.stringify({ pid: process.pid }) + '\n');
  const r = run(root, ['add', '1']);
  check('318: an owner file whose process still runs keeps the side copy busy even with no copy held',
    refused(r, /busy/) && !fs.existsSync(path.join(root, '.claude', 'worktrees', 'worktree-1')) && sideCopies(root) === 0, show(r));
}
// The holding folder cannot be made (a file sits where it goes), as when a
// program on Windows has a folder open there: no side copy is made.
{
  const root = makeProject();
  write(root, '.git/tk-held', 'in the way\n');
  const r = run(root, ['add', '1']);
  check('318: a side copy that cannot be held is not made and the action refuses',
    refused(r, /could not be moved/) && !fs.existsSync(path.join(root, '.claude', 'worktrees', 'worktree-1')) && sideCopies(root) === 0, show(r));
}

// Issue #320: a program already working inside a side copy keeps write access
// to it wherever it is moved (measured on Codex 0.172.0), so remove deletes no
// file of the side copy from out here: it clears git's own records of it and
// prints one line, `rm -r .claude/worktrees/<name>`, run inside the sandbox,
// where Codex runs it without asking. The stand-in git records every call.
const DELETE_NEXT = /^next, inside the sandbox: (rm -r \S+)$/m;
const runDelete = (root, r) => { const m = DELETE_NEXT.exec((r && r.stdout) || ''); if (!m) return false; fs.rmSync(path.join(root, m[1].split(' ')[2]), { recursive: true }); return true; };
{
  const root = makeProject();
  run(root, ['add', '1']);
  const folder = path.join(root, '.claude', 'worktrees', 'worktree-1');
  const s = standinGit({});
  const r = run(root, ['remove', 'worktree-1'], { env: s.env(BASE_ENV) });
  const removers = s.calls().filter(c => / worktree remove /.test(' ' + c.words + ' ') || / (rm|clean) /.test(' ' + c.words + ' '));
  const kept = exists(root, '.claude/worktrees/worktree-1/a.txt');
  const unlisted = sideCopies(root) === 0;
  const deleted = runDelete(root, r);
  check('320: remove deletes no file and prints the line that deletes the folder inside the sandbox',
    s.calls().length > 0 && r.status === 0 && removers.length === 0 && kept && unlisted && /^side copy removed: /.test(r.stdout) &&
    /next, inside the sandbox: rm -r \.claude\/worktrees\/worktree-1$/m.test(r.stdout) && deleted && !fs.existsSync(folder) &&
    / worktree-1( |$)/.test(' ' + branches(root)) && !fs.existsSync(heldAt(root, 'worktree-1')) && git(root, ['worktree', 'prune']).status === 0 && sideCopies(root) === 0,
    show(r) + ' / removers ' + removers.map(c => c.words).join(' | ') + ' / kept ' + kept + ' / unlisted ' + unlisted);
}
// While the folder of a removed side copy is still there, making one of that
// name refuses and prints the line again; once it is gone, the name is free.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const removed = run(root, ['remove', 'worktree-1']);
  git(root, ['branch', '-D', 'worktree-1']);
  const waiting = run(root, ['add', '1']);
  const deleted = runDelete(root, removed);
  const after = run(root, ['add', '1']);
  check('320: add refuses a name whose folder is still waiting to be deleted and prints the line again',
    removed.status === 0 && refused(waiting, /rm -r \.claude\/worktrees\/worktree-1/) && deleted && after.status === 0 && sideCopies(root) === 1,
    show(removed) + ' / ' + show(waiting) + ' / ' + show(after));
}
// As `git worktree remove` does, a side copy that holds a submodule, or that
// git keeps locked, is left alone: its records cannot be cleared by hand.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  const sub = makeProject();
  git(side, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub']);
  git(side, ['commit', '-q', '-m', 'a submodule']);
  const withSub = run(root, ['remove', 'worktree-1']);
  const other = makeProject();
  run(other, ['add', '2']);
  git(other, ['worktree', 'lock', path.join(other, '.claude', 'worktrees', 'worktree-2')]);
  const locked = run(other, ['remove', 'worktree-2']);
  check('320: remove leaves alone a side copy that holds a submodule or is locked',
    refused(withSub, /submodule/) && sideCopies(root) === 1 && exists(root, '.claude/worktrees/worktree-1/a.txt') &&
    refused(locked, /locked/) && sideCopies(other) === 1 && exists(other, '.claude/worktrees/worktree-2/a.txt'),
    show(withSub) + ' / ' + show(locked));
}
// A side copy that keeps a repository of its own (the v8.1.0 release review):
// git checks that link by starting git inside it, under settings the agent can
// write, so remove refuses before git reads the side copy and the filter named
// there never runs.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  const marker = path.join(tmpDir('sidecopy-marker-'), 'nested-ran.txt');
  const sub = path.join(side, 'sub');
  fs.mkdirSync(sub);
  git(sub, ['init', '-q']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(sub, ['config', k, v]);
  write(sub, 'f.txt', 'one\n');
  git(sub, ['add', 'f.txt']);
  git(sub, ['commit', '-q', '-m', 'inner']);
  git(side, ['add', 'sub']);
  git(side, ['commit', '-q', '-m', 'Keep sub']);
  git(sub, ['config', 'filter.probe.clean', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
  write(sub, path.join('.git', 'info', 'attributes'), 'f.txt filter=probe\n');
  write(sub, 'f.txt', 'two\n');
  const r = run(root, ['remove', 'worktree-1']);
  check('release review: remove refuses a side copy that keeps a repository of its own, whose filter never runs',
    refused(r, /repository of its own/) && sideCopies(root) === 1 && !fs.existsSync(marker),
    show(r) + '; filter ran ' + fs.existsSync(marker));
}
// While the files of an undo in the side copy are still waiting, remove names
// the line that brings them in rather than asking for a save: git's record
// already moved, so the waiting files read as unsaved work.
{
  const root = makeProject();
  run(root, ['add', '1']);
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  write(side, 'a.txt', 'a changed in the side copy\n');
  git(side, ['commit', '-q', '-am', 'Change a in the side copy']);
  const undo = spawnSync(process.execPath, [path.join(root, COPY_DIR, 'checkpoint.js'), '--in', '.claude/worktrees/worktree-1', 'undo', git(side, ['rev-parse', 'HEAD']).out], { cwd: root, env: BASE_ENV, encoding: 'utf8', timeout: 60000 });
  const r = run(root, ['remove', 'worktree-1']);
  check('320: remove while the files of an undo are waiting prints the line to run, not a save',
    undo.status === 0 && refused(r, /git -C \.claude\/worktrees\/worktree-1 apply /) && !/save it as a checkpoint/.test(r.stderr) && sideCopies(root) === 1,
    'undo exit ' + undo.status + ' ' + JSON.stringify(undo.stderr) + ' / ' + show(r));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
