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
// The `git apply` a land or a pull prints (issue #318), run in the main folder
// as the agent runs it, inside the sandbox.
const NEXT = /^next, inside the sandbox: (git apply \S+)$/m;
const applyNext = (root, r) => { const m = NEXT.exec((r && r.stdout) || ''); return m ? git(root, m[1].split(' ').slice(1)) : { status: -1, out: '', err: 'no git apply line' }; };
// The line a side-copy step prints (issue #320), `git -C <side copy> apply
// <patch>`, run from the main folder as the agent runs it, inside the sandbox.
const SIDE_NEXT = /^next, inside the sandbox: (git -C \S+ apply \S+)$/m;
const applySide = (root, r) => { const m = SIDE_NEXT.exec((r && r.stdout) || ''); return m ? git(root, m[1].split(' ').slice(1)) : { status: -1, out: '', err: 'no git -C apply line' }; };
const firstLine = (r) => String((r && r.stdout) || '').split('\n')[0];
const adminOf = (root) => path.join(root, '.git', 'worktrees', 'worktree-1');
// A side copy's named files by size and time, whatever git's record holds.
const fileState = (dir, files) => files.map(f => { try { const st = fs.statSync(path.join(dir, f)); return f + ' ' + st.mtimeMs + ' ' + st.size; } catch (e) { return f + ' none'; } }).join('|');

console.log('\nthe landing script');

// 1. merge-main: main's new checkpoint arrives in the side copy's branch.
{
  const { root, side } = makeProject({ mainMoves: true });
  const before = head(side);
  const merged = run(root, ['merge-main', 'worktree-1']);
  // The files come by the line it prints (issue #320).
  const applied = applySide(root, merged);
  const parents = git(side, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ');
  check('314: merge-main merges main into the side copy\'s branch',
    merged.status === 0 && firstLine(merged) === 'merged main into worktree-1: ' + head(side) && applied.status === 0 && parents.length === 3 && parents[1] === before && parents[2] === head(root) &&
    read(side, 'b.txt') === 'b line, changed on main\n' && read(side, 'a.txt') === 'a line, changed in the side copy\n' && git(root, ['status', '--porcelain']).out === '', show(merged) + ' / apply ' + JSON.stringify(applied));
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

// 3b. An attributes file left in a working folder and never saved in git: git
//     reads it there for every file a merge writes, so it is refused as well,
//     when a branch lands in the main folder and when main comes into a side copy.
{
  const marker = path.join(tmpDir('land-marker-'), 'ran.txt');
  const plant = 'sh -c \'echo ran > "' + marker + '"; cat\'';
  const planted = (p) => { git(p.root, ['config', 'filter.plant.smudge', plant]); git(p.root, ['config', 'filter.plant.clean', plant]); return p; };
  const onMain = planted(makeProject());
  write(onMain.root, '.gitattributes', 'a.txt filter=plant\n');
  write(onMain.root, 'reports/landing-message.txt', 'Merge worktree-1: a change\n');
  const mainTip = head(onMain.root);
  const r1 = run(onMain.root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  const inSide = planted(makeProject({ mainMoves: true }));
  write(inSide.side, '.gitattributes', 'b.txt filter=plant\n');
  const sideTip = head(inSide.side);
  const r2 = run(inSide.root, ['merge-main', 'worktree-1']);
  check('314: a merge refuses a filter named by an attributes file not saved in git',
    refused(r1, /content filter/) && refused(r2, /content filter/) && head(onMain.root) === mainTip && head(inSide.side) === sideTip && !fs.existsSync(marker),
    [r1, r2].map(show).join(' / '));
}

// 4 and 5. A merge that stops on a conflict: take one side of the file, then
//    finish the merge with the message git prepared.
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  const stopped = run(root, ['merge-main', 'worktree-1']);
  // The conflict's files, markers included, come by the line it prints (issue #320).
  const appliedStop = applySide(root, stopped);
  const outside = path.join(tmpDir('land-outside-'), 'x.txt');
  fs.writeFileSync(outside, 'outside\n');
  const bad = [['take', 'worktree-1', 'theirs', outside], ['take', 'worktree-1', 'theirs', '../../../a.txt'], ['take', 'worktree-1', '--theirs', 'a.txt'], ['take', 'worktree-1', 'theirs', '-p'], ['take', 'worktree-1', 'theirs', 'a.txt', 'b.txt'], ['take', 'worktree-1', 'theirs', '.git']];
  const off = bad.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  const early = run(root, ['finish-merge', 'worktree-1']);
  const took = run(root, ['take', 'worktree-1', 'theirs', 'a.txt']);
  const appliedTake = applySide(root, took);
  check('314: take keeps one side of a named file inside the side copy',
    stopped.status === 0 && firstLine(stopped) === 'merge stopped on conflicts: a.txt' && appliedStop.status === 0 && off.length === 0 && took.status === 0 && firstLine(took) === 'kept theirs of a.txt' && appliedTake.status === 0 &&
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
  applySide(again.root, run(again.root, ['merge-main', 'worktree-1']));
  const gaveUp = run(again.root, ['abort-merge', 'worktree-1']);
  const appliedAbort = applySide(again.root, gaveUp);
  check('314: abort-merge gives a stopped merge up', gaveUp.status === 0 && appliedAbort.status === 0 && head(again.side) === tip && git(again.side, ['status', '--porcelain']).out === '', show(gaveUp) + ' / apply ' + JSON.stringify(appliedAbort));
}

// 5b. A merge stops, and then the agent adds an attributes line in the side
//     copy: taking a side, or finishing the merge, would pass the file through
//     the filter it names, so both are refused and the filter never runs.
{
  const marker = path.join(tmpDir('land-marker-'), 'ran.txt');
  const plant = 'sh -c \'echo ran > "' + marker + '"; cat\'';
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  git(root, ['config', 'filter.plant.smudge', plant]);
  git(root, ['config', 'filter.plant.clean', plant]);
  const stopped = run(root, ['merge-main', 'worktree-1']);
  write(side, '.gitattributes', 'a.txt filter=plant\n');
  const took = run(root, ['take', 'worktree-1', 'theirs', 'a.txt']);
  write(side, 'a.txt', 'a line, fixed by hand\n');
  const done = run(root, ['finish-merge', 'worktree-1', '--', 'a.txt']);
  check('314: take and finish-merge refuse a file that an attributes line added later passes through a filter',
    stopped.status === 0 && refused(took, /content filter/) && refused(done, /content filter/) && !fs.existsSync(marker), [stopped, took, done].map(show).join(' / '));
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
  applyNext(root, landed);
  const parents = git(root, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ');
  check('314: land merges a branch into main with the message file',
    off.length === 0 && unmoved && landed.status === 0 && landed.stdout.split('\n')[0] === 'landed worktree-1 on main: ' + head(root) && parents.length === 3 && parents[1] === before && parents[2] === head(side) &&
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

// 6c. A branch that changes the toolkit's own files (the scripts Codex's rules
//     let out of the sandbox, or the rules themselves) never lands from here:
//     the next call would run what the branch brought. A branch cut before
//     main's own toolkit change still lands, since that change is main's.
{
  const message = (p) => { write(p.root, 'reports/landing-message.txt', 'Merge worktree-1: a change\n'); return p; };
  const script = message(makeProject());
  write(script.side, path.join(COPY_DIR, 'land.js'), read(script.side, path.join(COPY_DIR, 'land.js')) + '\n// changed in the side copy\n');
  commit(script.side, 'change the toolkit script');
  const scriptTip = head(script.root);
  const r1 = run(script.root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  const rules = message(makeProject());
  write(rules.side, '.codex/rules/tk-extra.rules', 'prefix_rule(\n    pattern = ["sh"],\n    decision = "allow",\n)\n');
  commit(rules.side, 'add a rules file');
  const rulesTip = head(rules.root);
  const r2 = run(rules.root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  const stale = message(makeProject());
  write(stale.root, path.join(COPY_DIR, 'notes.txt'), 'main\'s own toolkit change\n');
  commit(stale.root, 'a toolkit change on main');
  const r3 = run(stale.root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  check('314: land refuses a branch that changes the toolkit\'s own files',
    refused(r1, /toolkit's own files/) && refused(r2, /toolkit's own files/) && head(script.root) === scriptTip && head(rules.root) === rulesTip &&
    read(script.root, path.join(COPY_DIR, 'land.js')) === fs.readFileSync(path.join(SCRIPTS, 'land.js'), 'utf8') && !exists(rules.root, '.codex/rules/tk-extra.rules') && r3.status === 0,
    [r1, r2, r3].map(show).join(' / '));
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
  // The folder goes by the line drop-temp prints, run inside the sandbox (issue #320).
  const line = /^next, inside the sandbox: rm -r (\S+)$/m.exec(dropped.stdout);
  if (line) fs.rmSync(path.join(root, line[1]), { recursive: true });
  check('314: temp-copy and drop-temp handle only a folder this run made',
    made.status === 0 && made.stdout === 'temporary side copy made: ' + temp + ' on branch feature' && refused(notMine) && refused(realOne) && refused(byHand, /was not made by this script/) &&
    exists(root, '.claude/worktrees/merge-own/a.txt') && exists(root, '.claude/worktrees/worktree-1/a.txt') && dropped.status === 0 && line !== null && !fs.existsSync(temp) && branches(root).includes('feature'),
    [made, notMine, realOne, byHand, dropped].map(show).join(' / '));
}

// 8. drop-branch: never main, and never a branch whose work main lacks, even a
//    pushed one, which git's own safe delete lets go because the host holds it.
{
  const { root } = makeProject();
  git(root, ['branch', 'landed', 'HEAD']);
  git(root, ['branch', 'pushed', 'worktree-1']);
  const origin = path.join(tmpDir('land-origin-'), 'origin.git');
  git(root, ['init', '-q', '--bare', origin]);
  git(root, ['remote', 'add', 'origin', origin]);
  git(root, ['push', '-q', '-u', 'origin', 'pushed']);
  const unmerged = run(root, ['drop-branch', 'worktree-1']);
  const onHost = run(root, ['drop-branch', 'pushed']);
  const mainItself = run(root, ['drop-branch', 'main']);
  const forced = run(root, ['drop-branch', '-D', 'worktree-1']);
  const merged = run(root, ['drop-branch', 'landed']);
  check('314: drop-branch never deletes an unmerged branch',
    refused(unmerged, /does not have/) && refused(onHost, /does not have/) && refused(mainItself, /never deleted/) && refused(forced) && merged.status === 0 && merged.stdout === 'branch deleted: landed' &&
    branches(root) === 'main pushed worktree-1',
    [unmerged, onHost, mainItself, forced, merged].map(show).join(' / '));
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
  applyNext(root, pulled);
  const marker = path.join(tmpDir('land-marker-'), 'ran.txt');
  git(root, ['remote', 'set-url', 'origin', 'ext::sh -c "echo ran > ' + marker + '"']);
  const program = run(root, ['pull']);
  git(root, ['remote', 'set-url', 'origin', origin]);
  git(root, ['config', 'remote.origin.uploadpack', 'sh -c "echo ran > ' + marker + '"']);
  const uploadPack = run(root, ['pull']);
  // The extra words alone are refused: the setting that names a program is gone first.
  git(root, ['config', '--unset', 'remote.origin.uploadpack']);
  const extra = run(root, ['pull', 'origin', 'other']);
  check('314: pull moves main forward from origin and refuses a remote that would run a program',
    pulled.status === 0 && pulled.stdout.split('\n')[0] === 'main moved to ' + head(clone) && read(root, 'b.txt') === 'b line, changed elsewhere\n' && refused(program, /not a plain/) && refused(uploadPack, /name a program for fetching/) && refused(extra, /takes no other word/) && !fs.existsSync(marker),
    [pulled, program, uploadPack, extra].map(show).join(' / '));
}

// 10b. pull: nothing that would change the toolkit's own files in the main
//      folder, and no filter that an attributes file there, never saved in
//      git, names for the files the pull writes.
{
  const withOrigin = () => {
    const p = makeProject();
    const origin = path.join(tmpDir('land-origin-'), 'origin.git');
    git(p.root, ['clone', '-q', '--bare', p.root, origin]);
    git(p.root, ['remote', 'add', 'origin', origin]);
    const clone = path.join(tmpDir('land-other-'), 'clone');
    git(path.dirname(clone), ['clone', '-q', origin, 'clone']);
    for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(clone, ['config', k, v]);
    return Object.assign(p, { clone });
  };
  const locked = withOrigin();
  write(locked.clone, path.join(COPY_DIR, 'land.js'), read(locked.clone, path.join(COPY_DIR, 'land.js')) + '\n// changed on the host\n');
  commit(locked.clone, 'a toolkit change on the host');
  git(locked.clone, ['push', '-q', 'origin', 'main']);
  const lockedTip = head(locked.root);
  const r1 = run(locked.root, ['pull']);
  const marker = path.join(tmpDir('land-marker-'), 'ran.txt');
  const plant = 'sh -c \'echo ran > "' + marker + '"; cat\'';
  const filtered = withOrigin();
  git(filtered.root, ['config', 'filter.plant.smudge', plant]);
  git(filtered.root, ['config', 'filter.plant.clean', plant]);
  write(filtered.clone, 'b.txt', 'b line, changed elsewhere\n');
  commit(filtered.clone, 'a landing made elsewhere');
  git(filtered.clone, ['push', '-q', 'origin', 'main']);
  write(filtered.root, '.gitattributes', 'b.txt filter=plant\n');
  const filteredTip = head(filtered.root);
  const r2 = run(filtered.root, ['pull']);
  check('314: pull refuses a change to the toolkit\'s own files and a filter named by an attributes file not saved in git',
    refused(r1, /toolkit's own files/) && head(locked.root) === lockedTip && read(locked.root, path.join(COPY_DIR, 'land.js')) === fs.readFileSync(path.join(SCRIPTS, 'land.js'), 'utf8') &&
    refused(r2, /content filter/) && head(filtered.root) === filteredTip && !fs.existsSync(marker),
    [r1, r2].map(show).join(' / '));
}

// 11. where and help.
{
  const { root } = makeProject();
  const none = run(root, ['where']);
  const script = path.join(root, COPY_DIR, 'land.js');
  write(root, '.codex/rules/tk-landing.rules', 'prefix_rule(\n    pattern = [' + JSON.stringify(process.execPath) + ', ' + JSON.stringify(script) + '],\n    decision = "allow",\n)\n');
  const printed = run(root, ['where']);
  const help = run(root, ['help']);
  check('314: where prints the full command and help lists an action for each git command of a landing',
    none.status === 3 && printed.status === 0 && printed.stdout.includes('  ' + process.execPath + ' ' + script + ' help') && help.status === 0 &&
    ['merge-main <name>', 'take <name> theirs|ours <path>', 'finish-merge <name>', 'land <branch> --message-file <file>', 'keep-note --message-file <file>', 'temp-copy <N> <branch>', 'drop-temp <N>', 'drop-branch <branch>', 'pull', 'record-cut <branch>', 'mark <commit>', 'style <style>'].every(a => help.stdout.includes(a)) &&
    refused(run(root, ['paint'])), show(none) + ' / ' + show(printed).slice(0, 200));
}

// Issue #318: the script holds a side copy in git's own folder while it works
// on it, so a link swapped in at the side copy's name gets nowhere. A stand-in
// git (scripts/standin-git.js) records every call and, at the call that
// writes, swaps the name for a link to an outside folder, as a program left
// running inside the sandbox could. Each case first requires the stand-in's
// record, so a script that never started it cannot pass.
const { standinGit } = require('./standin-git.js');
const heldAt = (root, name) => path.join(root, '.git', 'tk-held', name);
// Done (a merge stopped on conflicts included), or refused with the side copy
// named as held: either way, nothing outside.
const doneOrHeld = (r, root, name) => r.status === 0 || (refused(r, /held/) && fs.existsSync(heldAt(root, name)));
// Since #320 these three write no file of the side copy at all, so the swap
// comes at a git call each makes on the way (the merge's tree, a take's tree,
// a give-up's reset), and each ends done or refused, with nothing outside.
{
  const tries = [
    ['merge-main', { mainMoves: true }, null, ['merge-main', 'worktree-1'], 'merge-tree'],
    ['take', { mainMoves: 'conflict' }, ['merge-main', 'worktree-1'], ['take', 'worktree-1', 'ours', 'a.txt'], 'write-tree'],
    ['abort-merge', { mainMoves: 'conflict' }, ['merge-main', 'worktree-1'], ['abort-merge', 'worktree-1'], 'read-tree'],
  ].map(([label, how, first, args, trigger]) => {
    const { root, side } = makeProject(how);
    const ready = first ? run(root, first) : null;
    if (ready) applySide(root, ready);
    const outside = tmpDir('land-outside-');
    const s = standinGit({ trigger, target: side, outside });
    const r = run(root, args, { env: s.env(BASE_ENV) });
    const ok = s.calls().length > 0 && s.swapped() && fs.readdirSync(outside).length === 0 && (r.status === 0 || refused(r));
    return { label, ok, detail: label + ': ' + (ready ? 'first ' + show(ready) + ', ' : '') + show(r) + ', outside holds ' + JSON.stringify(fs.readdirSync(outside)) + ', swapped ' + s.swapped() };
  });
  check('318: merge-main, take and abort-merge write nothing outside when the side copy is swapped for a link before git runs',
    tries.every(t => t.ok), tries.filter(t => !t.ok).map(t => t.detail).join(' | '));
}
{
  const { root } = makeProject();
  git(root, ['branch', 'spare']);
  const outside = tmpDir('land-outside-');
  const s = standinGit({ trigger: 'worktree add', target: path.join(root, '.claude', 'worktrees', 'merge-7'), outside });
  const r = run(root, ['temp-copy', '7', 'spare'], { env: s.env(BASE_ENV) });
  check('318: temp-copy writes nothing outside when the new folder is swapped for a link before git runs',
    s.calls().length > 0 && s.swapped() && fs.readdirSync(outside).length === 0 && doneOrHeld(r, root, 'merge-7'),
    show(r) + ' / outside holds ' + JSON.stringify(fs.readdirSync(outside)));
}
// (The #318 case "drop-temp hands git only the held folder" is gone with the
// hold: since #320 drop-temp deletes nothing from here, which the #320 case
// further down checks against every git call the stand-in records.)

// Issue #318: the main folder cannot be held, so land and pull change only
// git's own records there (the branch and git's record of the files) and print
// one `git apply` that brings the files, run inside the sandbox. The stand-in
// git records every call: none may be a command that writes working files, and
// every tracked file must be untouched until that apply runs.
const WRITERS = ['merge', 'checkout', 'reset', 'revert', 'restore', 'stash', 'apply', 'checkout-index', 'cherry-pick', 'pull', 'rebase', 'switch', 'am'];
// The git command a call runs: its first word after the `-c <setting>` pairs
// and the options before it.
const gitCommand = (words) => { const w = words.split(' '); let i = 0; while (i < w.length && (w[i] === '-c' || w[i].startsWith('-'))) i += w[i] === '-c' ? 2 : 1; return { name: w[i] || '', rest: w.slice(i + 1) }; };
const writesFiles = (c) => { const g = gitCommand(c.words); return WRITERS.includes(g.name) || (g.name === 'read-tree' && g.rest.includes('-u')) || (g.name === 'worktree' && g.rest[0] !== 'list'); };
const trackedState = (root) => git(root, ['ls-files']).out.split('\n').filter(Boolean).map(f => { const st = fs.statSync(path.join(root, f)); return f + ' ' + st.mtimeMs + ' ' + st.size; }).join('|');
{
  const { root } = makeProject();
  write(root, 'reports/landing-message.txt', 'Land worktree-1\n');
  const before = trackedState(root);
  const s = standinGit({});
  const r = run(root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt'], { env: s.env(BASE_ENV) });
  const writers = s.calls().filter(writesFiles);
  const untouched = trackedState(root) === before;
  const applied = applyNext(root, r);
  check('318: land in the main folder starts no git command that writes files and leaves them unchanged until the git apply',
    s.calls().length > 0 && r.status === 0 && writers.length === 0 && untouched && applied.status === 0 &&
    read(root, 'a.txt') === 'a line, changed in the side copy\n' && git(root, ['status', '--porcelain']).out === '' && git(root, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ').length === 3,
    show(r) + ' / writers ' + writers.map(c => c.words).join(' | ') + ' / untouched ' + untouched + ' / apply ' + JSON.stringify(applied));
}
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
  const before = trackedState(root);
  const s = standinGit({});
  const r = run(root, ['pull'], { env: s.env(BASE_ENV) });
  const writers = s.calls().filter(writesFiles);
  const untouched = trackedState(root) === before;
  const applied = applyNext(root, r);
  check('318: pull in the main folder starts no git command that writes files and leaves them unchanged until the git apply',
    s.calls().length > 0 && r.status === 0 && writers.length === 0 && untouched && applied.status === 0 && head(root) === head(clone) &&
    read(root, 'b.txt') === 'b line, changed elsewhere\n' && git(root, ['status', '--porcelain']).out === '',
    show(r) + ' / writers ' + writers.map(c => c.words).join(' | ') + ' / untouched ' + untouched + ' / apply ' + JSON.stringify(applied));
}
// A landing that brings a binary file: the patch carries it whole.
{
  const { root, side } = makeProject();
  const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  fs.writeFileSync(path.join(side, 'logo.bin'), bytes);
  commit(side, 'a binary file');
  write(root, 'reports/landing-message.txt', 'Land worktree-1\n');
  const r = run(root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  const applied = applyNext(root, r);
  check('318: a landing that brings a binary file lands it whole after the git apply',
    r.status === 0 && applied.status === 0 && exists(root, 'logo.bin') && fs.readFileSync(path.join(root, 'logo.bin')).equals(bytes) && git(root, ['status', '--porcelain']).out === '',
    show(r) + ' / apply ' + JSON.stringify(applied));
}
// A landing partly changed by hand before its apply (review of #318): the
// files still as they were keep the next step refused, and the line it
// prints brings only those, so none is saved back over the landing.
{
  const { root, side } = makeProject();
  write(side, 'b.txt', 'b line, changed in the side copy\n');
  commit(side, 'a second file');
  write(root, 'reports/landing-message.txt', 'Land worktree-1\n');
  const landed = run(root, ['land', 'worktree-1', '--message-file', 'reports/landing-message.txt']);
  write(root, 'a.txt', 'a line, changed by hand\n');
  const r = run(root, ['pull']);
  const m = /`(git apply [^`]+)`/.exec(r.stderr);
  const applied = m ? git(root, m[1].split(' ').slice(1)) : { status: -1, out: '', err: 'no git apply line' };
  const again = run(root, ['pull']);
  check('318: a landing partly changed by hand before the apply keeps the next step refused until the rest is in place',
    landed.status === 0 && refused(r, /not in place yet/) && /b\.txt/.test(r.stderr) && !/a\.txt/.test(r.stderr) && applied.status === 0 &&
    read(root, 'b.txt') === 'b line, changed in the side copy\n' && read(root, 'a.txt') === 'a line, changed by hand\n' && !/not in place yet/.test(again.stderr),
    show(landed) + ' / ' + show(r) + ' / apply ' + JSON.stringify(applied) + ' / ' + show(again));
}
// Main ahead of origin's, with checkpoints not pushed yet (review of #318):
// pull moves nothing and succeeds, as `git pull --ff-only` does.
{
  const { root } = makeProject();
  const origin = path.join(tmpDir('land-origin-'), 'origin.git');
  git(root, ['clone', '-q', '--bare', root, origin]);
  git(root, ['remote', 'add', 'origin', origin]);
  write(root, 'b.txt', 'b line, a checkpoint not pushed yet\n');
  commit(root, 'not pushed yet');
  const before = head(root);
  const r = run(root, ['pull']);
  check('318: pull when main is ahead of origin moves nothing and succeeds',
    r.status === 0 && head(root) === before && !NEXT.test(r.stdout) && /nothing moved/.test(r.stdout) && git(root, ['status', '--porcelain']).out === '',
    show(r));
}

// Issue #320: a program already working inside a side copy keeps write access
// to it wherever it is moved (measured on Codex 0.172.0), so the side-copy
// steps of a landing work like the main folder's: merge-main, take and
// abort-merge change only git's own records and print one line, `git -C
// <side copy> apply <patch>`, run inside the sandbox from the main folder.
// The stand-in git records every call: none may write working files, and the
// side copy's files stay as they were until that line runs.
{
  const { root, side } = makeProject({ mainMoves: true });
  const before = head(side);
  const state = fileState(side, ['a.txt', 'b.txt']);
  const s = standinGit({});
  const merged = run(root, ['merge-main', 'worktree-1'], { env: s.env(BASE_ENV) });
  const writers = s.calls().filter(writesFiles);
  const untouched = fileState(side, ['a.txt', 'b.txt']) === state;
  const applied = applySide(root, merged);
  const parents = git(side, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ');
  check('320: merge-main in a side copy writes no file until the printed line runs',
    s.calls().length > 0 && merged.status === 0 && firstLine(merged) === 'merged main into worktree-1: ' + head(side) && writers.length === 0 && untouched && applied.status === 0 &&
    parents.length === 3 && parents[1] === before && parents[2] === head(root) && read(side, 'b.txt') === 'b line, changed on main\n' &&
    read(side, 'a.txt') === 'a line, changed in the side copy\n' && git(side, ['status', '--porcelain']).out === '' && !fs.existsSync(path.join(root, '.git', 'tk-held')),
    show(merged) + ' / writers ' + writers.map(c => c.words).join(' | ') + ' / untouched ' + untouched + ' / apply ' + JSON.stringify(applied));
  // Main already in the branch: nothing changes, as `git merge` says already up to date.
  const tip = head(side);
  const again = run(root, ['merge-main', 'worktree-1']);
  check('320: merge-main when the branch already holds main changes nothing',
    again.status === 0 && again.stdout === 'merged main into worktree-1: ' + tip && head(side) === tip, show(again));
}
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  const tip = head(side);
  const state = fileState(side, ['a.txt', 'b.txt']);
  const s = standinGit({});
  const stopped = run(root, ['merge-main', 'worktree-1'], { env: s.env(BASE_ENV) });
  const writers = s.calls().filter(writesFiles);
  const untouched = fileState(side, ['a.txt', 'b.txt']) === state;
  const unmerged = git(side, ['diff', '--name-only', '--diff-filter=U']).out;
  const stayed = head(side) === tip;
  const applied = applySide(root, stopped);
  const markers = exists(side, 'a.txt') ? read(side, 'a.txt') : '';
  write(side, 'a.txt', 'a line, both\n');
  const done = run(root, ['finish-merge', 'worktree-1', '--', 'a.txt']);
  const parents = git(side, ['rev-list', '--parents', '-n', '1', 'HEAD']).out.split(' ');
  check('320: a conflicted merge-main writes no file and leaves a stopped merge that finish-merge completes after the printed line runs',
    stopped.status === 0 && firstLine(stopped) === 'merge stopped on conflicts: a.txt' && writers.length === 0 && untouched && unmerged === 'a.txt' && stayed &&
    applied.status === 0 && /^<<<<<<< HEAD$/m.test(markers) && /^>>>>>>> [0-9a-f]{40}$/m.test(markers) &&
    done.status === 0 && parents.length === 3 && parents[1] === tip && parents[2] === head(root) &&
    git(side, ['log', '-1', '--format=%s']).out === 'Merge commit \'' + head(root) + '\' into worktree-1' && git(side, ['status', '--porcelain']).out === '',
    show(stopped) + ' / writers ' + writers.map(c => c.words).join(' | ') + ' / untouched ' + untouched + ' / unmerged ' + JSON.stringify(unmerged) + ' / apply ' + JSON.stringify(applied) + ' / ' + show(done));
}
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  applySide(root, run(root, ['merge-main', 'worktree-1']));
  const state = fileState(side, ['a.txt', 'b.txt']);
  const s = standinGit({});
  const took = run(root, ['take', 'worktree-1', 'theirs', 'a.txt'], { env: s.env(BASE_ENV) });
  const writers = s.calls().filter(writesFiles);
  const untouched = fileState(side, ['a.txt', 'b.txt']) === state;
  const appliedTake = applySide(root, took);
  const tookOk = took.status === 0 && firstLine(took) === 'kept theirs of a.txt' && writers.length === 0 && untouched && appliedTake.status === 0 && read(side, 'a.txt') === 'a line, changed on main\n';
  const again = makeProject({ mainMoves: 'conflict' });
  const tip = head(again.side);
  applySide(again.root, run(again.root, ['merge-main', 'worktree-1']));
  const state2 = fileState(again.side, ['a.txt', 'b.txt']);
  const s2 = standinGit({});
  const gaveUp = run(again.root, ['abort-merge', 'worktree-1'], { env: s2.env(BASE_ENV) });
  const writers2 = s2.calls().filter(writesFiles);
  const untouched2 = fileState(again.side, ['a.txt', 'b.txt']) === state2;
  const appliedAbort = applySide(again.root, gaveUp);
  const abortOk = gaveUp.status === 0 && firstLine(gaveUp) === 'merge given up' && writers2.length === 0 && untouched2 && appliedAbort.status === 0 && head(again.side) === tip &&
    read(again.side, 'a.txt') === 'a line, changed in the side copy\n' && git(again.side, ['status', '--porcelain']).out === '' && !fs.existsSync(path.join(adminOf(again.root), 'MERGE_HEAD'));
  check('320: take and abort-merge write no file and print the line that brings the files in', tookOk && abortOk,
    'take: ' + show(took) + ' writers ' + writers.map(c => c.words).join(' | ') + ' untouched ' + untouched + ' apply ' + JSON.stringify(appliedTake) +
    ' / abort: ' + show(gaveUp) + ' writers ' + writers2.map(c => c.words).join(' | ') + ' untouched ' + untouched2 + ' apply ' + JSON.stringify(appliedAbort));
}
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  applySide(root, run(root, ['merge-main', 'worktree-1']));
  const took = run(root, ['take', 'worktree-1', 'theirs', 'a.txt']);
  const tip = head(side);
  const early = run(root, ['finish-merge', 'worktree-1', '--', 'a.txt']);
  const waited = refused(early, /git -C \.claude\/worktrees\/worktree-1 apply /) && head(side) === tip;
  applySide(root, took);
  const done = run(root, ['finish-merge', 'worktree-1', '--', 'a.txt']);
  check('320: finish-merge refuses while the files of a take are waiting and prints the line again',
    took.status === 0 && waited && done.status === 0 && git(side, ['show', 'HEAD:a.txt']).out === 'a line, changed on main',
    show(took) + ' / ' + show(early) + ' / ' + show(done));
}
// Every case git's own merge refuses stays refused, with nothing changed:
// staged work, and a file sitting untracked where the merge brings one.
{
  const { root, side } = makeProject({ mainMoves: true });
  const tip = head(side);
  write(side, 'a.txt', 'staged, not saved\n');
  git(side, ['add', 'a.txt']);
  const staged = run(root, ['merge-main', 'worktree-1']);
  const other = makeProject();
  write(other.root, 'c.txt', 'a new file on main\n');
  commit(other.root, 'main adds c');
  const otherTip = head(other.side);
  write(other.side, 'c.txt', 'untracked in the side copy\n');
  const inTheWay = run(other.root, ['merge-main', 'worktree-1']);
  check('320: merge-main refuses staged work and a file sitting where the merge brings one, and changes nothing',
    refused(staged, /not saved as a checkpoint/) && head(side) === tip && refused(inTheWay, /sit in the way/) && head(other.side) === otherTip &&
    read(other.side, 'c.txt') === 'untracked in the side copy\n' && !fs.existsSync(path.join(adminOf(other.root), 'MERGE_HEAD')),
    show(staged) + ' / ' + show(inTheWay));
}
// drop-temp deletes no file of the temporary side copy from out here either:
// it clears git's records of it and prints the `rm -r` line the sandbox runs.
{
  const { root } = makeProject();
  git(root, ['branch', 'spare']);
  const made = run(root, ['temp-copy', '7', 'spare']);
  const folder = path.join(root, '.claude', 'worktrees', 'merge-7');
  write(folder, 'left-behind.txt', 'an install left this\n');
  const s = standinGit({});
  const r = run(root, ['drop-temp', '7'], { env: s.env(BASE_ENV) });
  const removers = s.calls().filter(c => / worktree remove /.test(' ' + c.words + ' '));
  const kept = exists(root, '.claude/worktrees/merge-7/a.txt') && exists(root, '.claude/worktrees/merge-7/left-behind.txt');
  const listed = git(root, ['worktree', 'list', '--porcelain']).out.includes(folder);
  const m = /^next, inside the sandbox: (rm -r \S+)$/m.exec(r.stdout);
  if (m) fs.rmSync(path.join(root, m[1].split(' ')[2]), { recursive: true });
  check('320: drop-temp deletes no file and prints the line that deletes the folder inside the sandbox',
    made.status === 0 && s.calls().length > 0 && r.status === 0 && removers.length === 0 && kept && !listed && m !== null && m[1] === 'rm -r .claude/worktrees/merge-7' &&
    !fs.existsSync(folder) && branches(root).includes('spare') && !fs.existsSync(path.join(root, '.git', 'tk-held', 'merge-7')),
    show(made) + ' / ' + show(r) + ' / removers ' + removers.map(c => c.words).join(' | ') + ' / kept ' + kept + ' / listed ' + listed);
}
// Giving up a stopped merge puts back only the files the merge brought, as
// git's own abort does: an edit made meanwhile to another file is kept.
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  applySide(root, run(root, ['merge-main', 'worktree-1']));
  write(side, 'b.txt', 'b line, edited during the merge\n');
  const gaveUp = run(root, ['abort-merge', 'worktree-1']);
  const applied = applySide(root, gaveUp);
  check('320: abort-merge keeps an edit made during the merge to a file the merge never touched',
    gaveUp.status === 0 && applied.status === 0 && read(side, 'b.txt') === 'b line, edited during the merge\n' && read(side, 'a.txt') === 'a line, changed in the side copy\n',
    show(gaveUp) + ' / apply ' + JSON.stringify(applied));
}
// While an earlier step's files are still waiting, merge-main names the line
// that brings them in, as the main folder does, rather than asking for a save:
// git's record already moved, so the waiting files read as unsaved work.
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  applySide(root, run(root, ['merge-main', 'worktree-1']));
  const gaveUp = run(root, ['abort-merge', 'worktree-1']);
  const tip = head(side);
  const again = run(root, ['merge-main', 'worktree-1']);
  check('320: merge-main while the files of an abort are waiting prints the line to run, not a save',
    gaveUp.status === 0 && refused(again, /git -C \.claude\/worktrees\/worktree-1 apply /) && !/not saved as a checkpoint/.test(again.stderr) && head(side) === tip,
    show(gaveUp) + ' / ' + show(again));
}
// A take while the merge's other files are still waiting says they are not in
// place yet: none of them was changed by hand.
{
  const { root, side } = makeProject({ mainMoves: 'conflict' });
  write(side, 'b.txt', 'b line, changed in the side copy\n');
  commit(side, 'the side copy changes b');
  write(root, 'b.txt', 'b line, changed on main\n');
  commit(root, 'main changes b');
  const stopped = run(root, ['merge-main', 'worktree-1']);
  const took = run(root, ['take', 'worktree-1', 'theirs', 'a.txt']);
  check('320: take while the other files of a stopped merge are waiting says they are waiting, not changed by hand',
    stopped.status === 0 && refused(took, /the files of the last merge are not in place yet/) && !/changed since/.test(took.stderr) && /apply --include=b\.txt /.test(took.stderr),
    show(stopped) + ' / ' + show(took));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
