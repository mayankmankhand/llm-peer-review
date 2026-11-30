#!/usr/bin/env node
'use strict';
// test-land.js - assertions for .claude/scripts/land.js (issue #314, pass 2),
// the script a Codex rules file lets out of the sandbox for the local part of a
// landing: merging main into a branch's side copy, fixing what conflicts,
// merging the branch into main, and recording the landing.
//
// Each case builds a scratch project under the temp folder with the script's
// copy where a project holds it (.agents/tk/scripts/, beside the scripts it
// loads) and a side copy of it, and runs that copy. Same shape as the other
// suites: dependency-free, one line per check. Every case fails by name while
// the script is missing, because nothing was merged.
//
//   node scripts/test-land.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.resolve(__dirname, '..', '.claude', 'scripts');
const COPY_DIR = path.join('.agents', 'tk', 'scripts');
const CARRIED = ['land.js', 'outside-git.js', 'checkpoint.js', 'merge-check.js'];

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

const EMPTY_HOME = tmpDir('land-home-');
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
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
const head = (root) => git(root, ['rev-parse', 'HEAD']).out;
const show = (r) => 'exit ' + r.status + ', stdout ' + JSON.stringify(r.stdout) + ', stderr ' + JSON.stringify(r.stderr);
const commit = (root, message) => { git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', message]); return head(root); };
const branches = (root) => git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']).out.split('\n').sort().join(' ');

// A project on main with two files, and a side copy worktree-1 cut from it that
// holds one checkpoint of its own. `how.mainMoves` gives main a checkpoint after
// the cut: a change to b.txt, or with 'conflict' to the line the side copy changed.
function makeProject(how) {
  how = how || {};
  const root = tmpDir('land-');
  git(root, ['init', '-q', '-b', 'main']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(root, ['config', k, v]);
  write(root, 'a.txt', 'a line\n');
  write(root, 'b.txt', 'b line\n');
  write(root, '.gitignore', 'reports/\n.claude/worktrees/\n');
  for (const name of CARRIED) if (fs.existsSync(path.join(SCRIPTS, name))) write(root, path.join(COPY_DIR, name), fs.readFileSync(path.join(SCRIPTS, name)));
  commit(root, 'start');
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  git(root, ['worktree', 'add', '-q', '-b', 'worktree-1', side, 'HEAD']);
  write(side, 'a.txt', 'a line, changed in the side copy\n');
  commit(side, 'the side copy\'s change');
  if (how.mainMoves) {
    if (how.mainMoves === 'conflict') write(root, 'a.txt', 'a line, changed on main\n'); else write(root, 'b.txt', 'b line, changed on main\n');
    commit(root, 'main moved');
  }
  return { root, side };
}
function run(root, args, opts) {
  const o = opts || {};
  const r = spawnSync(process.execPath, [path.join(root, COPY_DIR, 'land.js')].concat(args), { cwd: o.cwd || root, env: o.env || BASE_ENV, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}
const refused = (r, why) => r.status === 2 && /^land\.js: refused: /m.test(r.stderr) && (!why || why.test(r.stderr));

console.log('\nthe landing script');

// 1. merge-main: main's new checkpoint arrives in the side copy's branch.
{
  const { root, side } = makeProject({ mainMoves: true });
  const before = head(side);
  const merged = run(root, ['merge-main', 'worktree-1']);
  const parents = git(side, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ');
  check('314: merge-main merges main into the side copy\'s branch',
    merged.status === 0 && merged.stdout === 'merged main into worktree-1: ' + head(side) && parents.length === 3 && parents[1] === before && parents[2] === head(root) &&
    read(side, 'b.txt') === 'b line, changed on main\n' && read(side, 'a.txt') === 'a line, changed in the side copy\n' && git(root, ['status', '--porcelain']).out === '', show(merged));
  const shapes = [['merge-main', '../..'], ['merge-main', 'worktree-1', '--no-verify'], ['merge-main', '-X', 'theirs'], ['merge-main', 'worktree-1', 'origin', 'x'], ['merge-main', 'worktree-9'], ['merge-main']];
  const off = shapes.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  check('314: merge-main takes a side copy\'s folder name and nothing git could read as an option', off.length === 0, off.join(' | '));
  write(side, 'b.txt', 'not saved\n');
  const dirty = run(root, ['merge-main', 'worktree-1']);
  check('314: merge-main refuses a side copy with unsaved changes', refused(dirty, /not saved as a checkpoint/), show(dirty));
}

// 2. A hook a merge would run: refused, and the hook never ran.
{
  const { root, side } = makeProject({ mainMoves: true });
  const marker = path.join(tmpDir('land-marker-'), 'ran.txt');
  const before = head(side);
  write(root, path.join('.git', 'hooks', 'post-merge'), '#!/bin/sh\necho ran > "' + marker + '"\n', 0o755);
  const hooked = run(root, ['merge-main', 'worktree-1']);
  fs.rmSync(path.join(root, '.git', 'hooks', 'post-merge'));
  const hooks = tmpDir('land-hooks-');
  write(hooks, 'post-merge', '#!/bin/sh\necho ran > "' + marker + '"\n', 0o755);
  git(root, ['config', 'core.hooksPath', hooks]);
  const pathed = run(root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  check('314: a merge that would run a hook is refused',
    refused(hooked, /post-merge hook/) && refused(pathed, /core\.hooksPath/) && !fs.existsSync(marker) && head(side) === before, show(hooked) + ' / ' + show(pathed));
}

// 3. A filter or a merge driver of the project's own on either side: refused.
{
  const marker = path.join(tmpDir('land-marker-'), 'ran.txt');
  const plant = 'sh -c \'echo ran > "' + marker + '"; cat\'';
  const withLine = (line, where) => {
    const p = makeProject({ mainMoves: true });
    git(p.root, ['config', 'filter.plant.smudge', plant]);
    git(p.root, ['config', 'filter.plant.clean', plant]);
    git(p.root, ['config', 'merge.plant.driver', 'sh -c \'echo ran > "' + marker + '"; exit 1\'']);
    write(where === 'side' ? p.side : p.root, '.gitattributes', line + '\n');
    commit(where === 'side' ? p.side : p.root, 'an attribute line');
    fs.rmSync(marker, { force: true });
    return p;
  };
  const filterOnMain = withLine('b.txt filter=plant', 'main');
  const driverOnSide = withLine('a.txt merge=plant', 'side');
  const union = withLine('a.txt merge=union', 'side');
  const r1 = run(filterOnMain.root, ['merge-main', 'worktree-1']);
  const r2 = run(driverOnSide.root, ['merge-main', 'worktree-1']);
  write(driverOnSide.root, 'reports/landing-message.txt', 'Merge worktree-1: a change\n');
  const r3 = run(driverOnSide.root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  const r4 = run(union.root, ['merge-main', 'worktree-1']);
  check('314: a merge that passes a file through a filter or a merge driver is refused',
    refused(r1, /content filter/) && refused(r2, /merge driver/) && refused(r3, /merge driver/) && r4.status === 0 && !fs.existsSync(marker), [r1, r2, r3, r4].map(show).join(' / '));
}

// 4 and 5. A merge that stops on a conflict: take one side of the file, then
//    finish the merge with the message git prepared.
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  const stopped = run(root, ['merge-main', 'worktree-1']);
  const outside = path.join(tmpDir('land-outside-'), 'x.txt');
  fs.writeFileSync(outside, 'outside\n');
  const bad = [['take', 'worktree-1', 'theirs', outside], ['take', 'worktree-1', 'theirs', '../../../a.txt'], ['take', 'worktree-1', '--theirs', 'a.txt'], ['take', 'worktree-1', 'theirs', '-p'], ['take', 'worktree-1', 'theirs', 'a.txt', 'b.txt'], ['take', 'worktree-1', 'theirs', '.git']];
  const off = bad.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  const early = run(root, ['finish-merge', 'worktree-1']);
  const took = run(root, ['take', 'worktree-1', 'theirs', 'a.txt']);
  check('314: take keeps one side of a named file inside the side copy',
    stopped.status === 0 && stopped.stdout === 'merge stopped on conflicts: a.txt' && off.length === 0 && took.status === 0 && took.stdout === 'kept theirs of a.txt' &&
    read(side, 'a.txt') === 'a line, changed on main\n' && fs.readFileSync(outside, 'utf8') === 'outside\n' && read(root, 'a.txt') === 'a line, changed on main\n',
    show(stopped) + ' / ' + off.join(' | ') + ' / ' + show(took));
  const done = run(root, ['finish-merge', 'worktree-1', '--', 'a.txt']);
  const subject = git(side, ['log', '-1', '--format=%s']).out;
  check('314: finish-merge commits a merge with its prepared message',
    refused(early, /still hold a conflict/) && done.status === 0 && done.stdout === 'merge finished: ' + head(side) && /^Merge /.test(subject) &&
    git(side, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ').length === 3 && git(side, ['status', '--porcelain']).out === '' && refused(run(root, ['finish-merge', 'worktree-1']), /no merge is stopped/),
    show(early) + ' / ' + show(done) + ' / ' + subject);
  // A stopped merge can be given up, back to the branch as it was.
  const again = makeProject({ mainMoves: 'conflict' });
  const tip = head(again.side);
  run(again.root, ['merge-main', 'worktree-1']);
  const gaveUp = run(again.root, ['abort-merge', 'worktree-1']);
  check('314: abort-merge gives a stopped merge up', gaveUp.status === 0 && head(again.side) === tip && git(again.side, ['status', '--porcelain']).out === '', show(gaveUp));
}

// 6. land: the branch merges into main with the landing message the file holds.
{
  const { root, side } = makeProject();
  write(root, 'reports/landing-message.txt', 'Merge worktree-1: the side copy\'s change\n\nThe side copy\'s change\n\nDecisions:\n- None recorded\n\nCut from: ' + head(root) + '\n');
  const outside = path.join(tmpDir('land-outside-'), 'message.txt');
  fs.writeFileSync(outside, 'A message from outside\n');
  const before = head(root);
  const bad = [['land', 'worktree-1', '--message-file', outside], ['land', 'worktree-1', '--message-file', '../message.txt'], ['land', '--squash', '--message-file', 'reports/landing-message.txt'],
    ['land', 'main', '--message-file', 'reports/landing-message.txt'], ['land', 'no-such-branch', '--message-file', 'reports/landing-message.txt'], ['land', 'worktree-1', '-m', 'x'], ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt', '--no-verify']];
  const off = bad.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  const unmoved = head(root) === before;
  const landed = run(root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  const parents = git(root, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ');
  check('314: land merges a branch into main with the message file',
    off.length === 0 && unmoved && landed.status === 0 && landed.stdout === 'landed worktree-1 on main: ' + head(root) && parents.length === 3 && parents[1] === before && parents[2] === head(side) &&
    git(root, ['log', '-1', '--format=%B']).out.startsWith('Merge worktree-1: the side copy\'s change\n\nThe side copy\'s change\n\nDecisions:\n- None recorded') && read(root, 'a.txt') === 'a line, changed in the side copy\n',
    off.join(' | ') + ' / ' + show(landed));
  // A branch that does not merge cleanly lands nothing and leaves main as it was.
  const apart = makeProject({ mainMoves: 'conflict' });
  write(apart.root, 'reports/landing-message.txt', 'Merge worktree-1: a change\n');
  const tip = head(apart.root);
  const stuck = run(apart.root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  check('314: a landing that does not merge cleanly leaves main as it was', stuck.status === 1 && head(apart.root) === tip && git(apart.root, ['status', '--porcelain', '--untracked-files=no']).out === '', show(stuck));
  // The main folder on another branch: nothing lands there.
  const elsewhere = makeProject();
  git(elsewhere.root, ['checkout', '-q', '-b', 'other']);
  write(elsewhere.root, 'reports/landing-message.txt', 'Merge worktree-1: a change\n');
  const wrong = run(elsewhere.root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  check('314: land refuses when the main folder is not on main', refused(wrong, /not on main/), show(wrong));
}

// 6b. keep-note: an empty commit on main that carries the lines kept on purpose.
{
  const { root } = makeProject();
  write(root, 'reports/kept.txt', 'Record lines kept on purpose\n\nKept on purpose: a.txt: a line\n');
  const outside = path.join(tmpDir('land-outside-'), 'kept.txt');
  fs.writeFileSync(outside, 'A note from outside\n');
  const before = head(root);
  const tree = git(root, ['rev-parse', 'HEAD^{tree}']).out;
  const bad = [['keep-note', '--message-file', outside], ['keep-note', '-m', 'x'], ['keep-note', '--message-file', 'reports/kept.txt', '--amend'], ['keep-note']];
  const off = bad.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  const unmoved = head(root) === before;
  write(root, 'a.txt', 'a line, changed and not saved\n');
  const dirty = run(root, ['keep-note', '--message-file', 'reports/kept.txt']);
  write(root, 'a.txt', 'a line\n');
  const noted = run(root, ['keep-note', '--message-file', 'reports/kept.txt']);
  check('314: keep-note records the kept lines in an empty commit on main',
    off.length === 0 && unmoved && refused(dirty, /not saved as a checkpoint/) && noted.status === 0 && noted.stdout === 'note recorded on main: ' + head(root) && git(root, ['rev-parse', 'HEAD~1']).out === before &&
    git(root, ['rev-parse', 'HEAD^{tree}']).out === tree && git(root, ['log', '-1', '--format=%B']).out === 'Record lines kept on purpose\n\nKept on purpose: a.txt: a line',
    off.join(' | ') + ' / ' + [dirty, noted].map(show).join(' / '));
}

// 7. temp-copy and drop-temp: a temporary side copy of this script's own making.
{
  const { root } = makeProject();
  git(root, ['branch', 'feature', 'HEAD']);
  const made = run(root, ['temp-copy', '241', 'feature']);
  const temp = path.join(root, '.claude', 'worktrees', 'merge-241');
  write(temp, 'left-behind.txt', 'an install left this\n');
  const notMine = run(root, ['drop-temp', '1']);
  const realOne = run(root, ['temp-copy', '..', 'feature']);
  git(root, ['worktree', 'add', '-q', '-b', 'mine', path.join(root, '.claude', 'worktrees', 'merge-own'), 'HEAD']);
  const byHand = run(root, ['drop-temp', 'own']);
  const dropped = run(root, ['drop-temp', '241']);
  check('314: temp-copy and drop-temp handle only a folder this run made',
    made.status === 0 && made.stdout === 'temporary side copy made: ' + temp + ' on branch feature' && refused(notMine) && refused(realOne) && refused(byHand, /was not made by this script/) &&
    exists(root, '.claude/worktrees/merge-own/a.txt') && exists(root, '.claude/worktrees/worktree-1/a.txt') && dropped.status === 0 && !fs.existsSync(temp) && branches(root).includes('feature'),
    [made, notMine, realOne, byHand, dropped].map(show).join(' / '));
}

// 8. drop-branch: git's own safe delete, and never main.
{
  const { root } = makeProject();
  git(root, ['branch', 'landed', 'HEAD']);
  const unmerged = run(root, ['drop-branch', 'worktree-1']);
  const mainItself = run(root, ['drop-branch', 'main']);
  const forced = run(root, ['drop-branch', '-D', 'worktree-1']);
  const merged = run(root, ['drop-branch', 'landed']);
  check('314: drop-branch never deletes an unmerged branch',
    unmerged.status === 1 && refused(mainItself, /never deleted/) && refused(forced) && merged.status === 0 && merged.stdout === 'branch deleted: landed' && branches(root) === 'main worktree-1',
    [unmerged, mainItself, forced, merged].map(show).join(' / '));
}

// 9. The three records: one git setting each, and nothing else.
{
  const { root } = makeProject();
  const config = () => git(root, ['config', '--local', '--list']).out.split('\n').sort();
  const before = config();
  const style = run(root, ['style', 'local-merge']);
  const mark = run(root, ['mark', 'main']);
  const cut = run(root, ['record-cut', 'worktree-1']);
  const added = config().filter(l => !before.includes(l));
  const bad = [['style', 'whatever'], ['style', 'local-merge', 'x'], ['mark', '--global'], ['mark', 'worktree-1'], ['mark', 'HEAD~1'], ['record-cut', '-x'], ['record-cut', 'no-such-branch'], ['style']];
  const off = bad.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  check('314: record-cut, mark and style write only their own settings',
    style.status === 0 && style.stdout === 'landing style: local-merge' && mark.status === 0 && mark.stdout === 'landing mark: ' + head(root) && cut.status === 0 && /^cut point: [0-9a-f]{40}/.test(cut.stdout) &&
    added.length === 3 && added.includes('tk.mergestyle=local-merge') && added.includes('tk.landingchecked=' + head(root)) && added.some(l => /^branch\.worktree-1\.tkcut=[0-9a-f]{40}$/.test(l)) && off.length === 0 &&
    config().length === before.length + 3, [style, mark, cut].map(show).join(' / ') + ' / added ' + JSON.stringify(added) + ' / ' + off.join(' | '));
}

// 10. pull: main moves forward to origin's, from a plain address only.
{
  const { root } = makeProject();
  const origin = path.join(tmpDir('land-origin-'), 'origin.git');
  git(root, ['clone', '-q', '--bare', root, origin]);
  git(root, ['remote', 'add', 'origin', origin]);
  const other = tmpDir('land-other-');
  git(other, ['clone', '-q', origin, 'clone']);
  const clone = path.join(other, 'clone');
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(clone, ['config', k, v]);
  write(clone, 'b.txt', 'b line, changed elsewhere\n');
  commit(clone, 'a landing made elsewhere');
  git(clone, ['push', '-q', 'origin', 'main']);
  const pulled = run(root, ['pull']);
  const marker = path.join(tmpDir('land-marker-'), 'ran.txt');
  git(root, ['remote', 'set-url', 'origin', 'ext::sh -c "echo ran > ' + marker + '"']);
  const program = run(root, ['pull']);
  git(root, ['remote', 'set-url', 'origin', origin]);
  git(root, ['config', 'remote.origin.uploadpack', 'sh -c "echo ran > ' + marker + '"']);
  const uploadPack = run(root, ['pull']);
  const extra = run(root, ['pull', 'origin', 'other']);
  check('314: pull moves main forward from origin and refuses a remote that would run a program',
    pulled.status === 0 && pulled.stdout === 'main moved to ' + head(clone) && read(root, 'b.txt') === 'b line, changed elsewhere\n' && refused(program, /not a plain/) && refused(uploadPack, /name a program for fetching/) && refused(extra) && !fs.existsSync(marker),
    [pulled, program, uploadPack, extra].map(show).join(' / '));
}

// 11. where and help.
{
  const { root } = makeProject();
  const none = run(root, ['where']);
  const script = path.join(root, COPY_DIR, 'land.js');
  write(root, '.codex/rules/tk-landing.rules', 'prefix_rule(\n    pattern = ["/usr/bin/node", ' + JSON.stringify(script) + '],\n    decision = "allow",\n)\n');
  const printed = run(root, ['where']);
  const help = run(root, ['help']);
  check('314: where prints the full command and help lists an action for each git command of a landing',
    none.status === 3 && printed.status === 0 && printed.stdout.includes('  /usr/bin/node ' + script + ' help') && help.status === 0 &&
    ['merge-main <name>', 'take <name> theirs|ours <path>', 'finish-merge <name>', 'land <branch> --message-file <file>', 'keep-note --message-file <file>', 'temp-copy <N> <branch>', 'drop-temp <N>', 'drop-branch <branch>', 'pull', 'record-cut <branch>', 'mark <commit>', 'style <style>'].every(a => help.stdout.includes(a)) &&
    refused(run(root, ['paint'])), show(none) + ' / ' + show(printed).slice(0, 200));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
