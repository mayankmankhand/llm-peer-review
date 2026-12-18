#!/usr/bin/env node
'use strict';
// test-checkpoint.js - assertions for .claude/scripts/checkpoint.js (issue #314),
// the one script a Codex rules file lets run outside Codex's sandbox: it saves
// or undoes a checkpoint in the project its own copy sits in, and refuses
// everything else.
//
// The script acts only from a project's toolkit copy, so every case builds a
// throwaway git project under the temp folder, copies the script to
// .agents/tk/scripts/ there and runs that copy. The script clears every GIT_
// variable it inherits, so the cases cannot hand it a hermetic git through
// GIT_CONFIG_GLOBAL as the other suites do: HOME and XDG_CONFIG_HOME point at an
// empty folder instead, and each project carries its own identity in its own
// git settings. Same shape as the other suites: dependency-free, one line per
// check, every failure detail kept to one line.
//
// A case that tests a refusal asserts the script's own refusal line and that
// nothing was saved, so it cannot pass while the script is missing.
//
//   node scripts/test-checkpoint.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SOURCE = path.resolve(__dirname, '..', '.claude', 'scripts', 'checkpoint.js');
const KIT_SOURCE = path.resolve(__dirname, '..', '.claude', 'scripts', 'outside-git.js');
const COPY_REL = path.join('.agents', 'tk', 'scripts', 'checkpoint.js');
const RULES_REL = path.join('.codex', 'rules', 'tk-checkpoint.rules');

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

// --- environments -------------------------------------------------------------
// No GIT_ variable from a parent git, and no global git settings of this
// machine's: an empty home.
const EMPTY_HOME = tmpDir('checkpoint-home-');
const BASE_ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/.test(k)) BASE_ENV[k] = v;
Object.assign(BASE_ENV, { HOME: EMPTY_HOME, XDG_CONFIG_HOME: path.join(EMPTY_HOME, 'xdg') });
const envWith = (extra) => Object.assign({}, BASE_ENV, extra || {});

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
const staged = (root) => git(root, ['diff', '--cached', '--name-only']).out;
const status = (root) => (spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: root, env: BASE_ENV, encoding: 'utf8' }).stdout || '').replace(/\s+$/, '');
const show = (r) => 'exit ' + r.status + ', stdout ' + JSON.stringify(r.stdout) + ', stderr ' + JSON.stringify(r.stderr);

// A project with two committed files, reports/ ignored as a seeded project has
// it, its own identity, and the script's copy in its toolkit folder.
function makeProject() {
  const root = tmpDir('checkpoint-');
  git(root, ['init', '-q', '-b', 'main']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(root, ['config', k, v]);
  write(root, 'a.txt', 'a committed\n');
  write(root, 'b.txt', 'b committed\n');
  write(root, '.gitignore', 'reports/\n');
  if (fs.existsSync(SOURCE)) write(root, COPY_REL, fs.readFileSync(SOURCE));
  // The shared module the side-copy form loads, beside the script as a project holds it.
  if (fs.existsSync(KIT_SOURCE)) write(root, path.join(path.dirname(COPY_REL), 'outside-git.js'), fs.readFileSync(KIT_SOURCE));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'start']);
  return root;
}
const copyOf = (root) => path.join(root, COPY_REL);
// Run a project's own copy of the script. opts: cwd, env, script (another file).
function run(root, args, opts) {
  const o = opts || {};
  const r = spawnSync(process.execPath, [o.script || copyOf(root)].concat(args), { cwd: o.cwd || root, env: o.env || BASE_ENV, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}
// The script's refusal: exit 2, its own line on stderr, and nothing saved.
function refused(root, r, before, pattern) {
  return r.status === 2 && /^checkpoint\.js: refused: /m.test(r.stderr) && pattern.test(r.stderr) && head(root) === before && staged(root) === '';
}
// A shell script that leaves a marker file when it runs.
const planter = (marker) => '#!/bin/sh\necho ran > "' + marker + '"\n';
const SAVED = /^checkpoint saved: ([0-9a-f]{40})$/m;

// Issue #325: the rule names four fixed words: node, the plugin's own copy of this script,
// `--project` and the project's folder. That copy acts only on the project
// named after --project; a project's own copy acts on its project and takes no
// --project. The stand-in plugin sits under ~/.cache/llm-peer-review/tests/,
// outside the temp folder as an installed plugin is, and goes when the suite ends.
const TESTS_HOME = path.join(os.homedir(), '.cache', 'llm-peer-review', 'tests');
function pluginFolder() {
  fs.mkdirSync(TESTS_HOME, { recursive: true });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(TESTS_HOME, 'checkpoint-plugin-')));
  tempPaths.push(root);
  write(root, 'scripts/checkpoint.js', fs.readFileSync(SOURCE));
  write(root, 'scripts/outside-git.js', fs.readFileSync(KIT_SOURCE));
  return root;
}
// A stand-in codex (scripts/standin-codex.js) plays Codex's sandbox for the self-test.
const { standinCodex } = require('./standin-codex.js');
const fourWordRule = (words) => '# written by setup\nprefix_rule(\n    pattern = [' + words.map(w => JSON.stringify(w)).join(', ') + '],\n    decision = "allow",\n    justification = "test",\n)\n';
// The `git apply` an undo in the main folder prints (issue #318), run in that
// folder as the agent runs it, inside the sandbox.
const NEXT = /^next, inside the sandbox: (git apply \S+)$/m;
const applyNext = (root, r) => { const m = NEXT.exec((r && r.stdout) || ''); return m ? git(root, m[1].split(' ').slice(1)) : { status: -1, out: '', err: 'no git apply line' }; };
// The line an undo in a side copy prints (issue #320), `git -C <side copy>
// apply <patch>`, run from the main folder as the agent runs it.
const SIDE_NEXT = /^next, inside the sandbox: (git -C \S+ apply \S+)$/m;
const applySide = (root, r) => { const m = SIDE_NEXT.exec((r && r.stdout) || ''); return m ? git(root, m[1].split(' ').slice(1)) : { status: -1, out: '', err: 'no git -C apply line' }; };

console.log('\nthe checkpoint script, run from a project\'s toolkit copy');

// 1. save commits exactly the named paths, with the message file's text, and
//    leaves every other change in the tree as it was. Started from another
//    folder, with paths written relative to the project's top folder.
{
  const root = makeProject();
  const elsewhere = tmpDir('checkpoint-elsewhere-');
  write(root, 'a.txt', 'a changed\n');
  write(root, 'b.txt', 'b changed, not part of this checkpoint\n');
  write(root, 'src/new.txt', 'a new file\n');
  write(root, 'reports/message.txt', 'Fix the total\n\nThe sum skipped the last row.\n');
  const before = head(root);
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt', 'src/new.txt'], { cwd: elsewhere });
  const m = SAVED.exec(r.stdout);
  const files = git(root, ['show', '--name-only', '--format=', 'HEAD']).out.split('\n').sort().join(',');
  const message = git(root, ['log', '-1', '--format=%B']).out;
  check('314: save commits the named paths with the message',
    r.status === 0 && m !== null && m[1] === head(root) && head(root) !== before && git(root, ['rev-list', '--count', 'HEAD']).out === '2'
      && files === 'a.txt,src/new.txt' && message === 'Fix the total\n\nThe sum skipped the last row.'
      && status(root) === ' M b.txt' && read(root, 'b.txt') === 'b changed, not part of this checkpoint\n' && fs.readdirSync(elsewhere).length === 0,
    show(r) + '; files ' + files + '; status ' + JSON.stringify(status(root)));
}

// 2. A hook git would run at a commit is project code, and here it would run
//    outside the sandbox: save refuses, and the hook never runs.
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'hook-ran.txt');
  write(root, '.git/hooks/pre-commit', planter(marker), 0o755);
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  check('314: save refuses when a commit hook is active', refused(root, r, before, /pre-commit/) && !fs.existsSync(marker), show(r) + '; hook ran ' + fs.existsSync(marker));
}

// 3. core.hooksPath names a folder of hooks, here one inside the working tree,
//    where a sandboxed agent can write: refused, and the hook never runs.
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'hook-ran.txt');
  git(root, ['config', 'core.hooksPath', '.husky']);
  write(root, '.husky/pre-commit', planter(marker), 0o755);
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  check('314: save refuses when core.hooksPath is set', refused(root, r, before, /core\.hooksPath/) && !fs.existsSync(marker), show(r) + '; hook ran ' + fs.existsSync(marker));
}

// Git is started by its full path, found on the cleaned PATH, never by its
// bare name. Windows looks for a bare name in the folder a program is started
// in, which here is the project, before it looks along PATH, and a sandboxed
// agent can write a program named git there. That lookup cannot be run on this
// machine, so the cases ask the script itself: its text starts no bare git, the
// program it finds is a full path, and with no git to find it refuses in its
// own words and saves nothing.
{
  const root = makeProject();
  const source = fs.existsSync(SOURCE) ? fs.readFileSync(SOURCE, 'utf8') : '';
  let findProgram = null;
  try { findProgram = require(SOURCE).findProgram; } catch (e) { findProgram = null; }
  const empty = tmpDir('checkpoint-nogit-');
  const holds = tmpDir('checkpoint-git-');
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  write(holds, name, '#!/bin/sh\nexit 0\n', 0o755);
  const found = typeof findProgram === 'function' ? findProgram('git', { PATH: ['rel', empty, holds].join(path.delimiter) }) : '(no findProgram)';
  const none = typeof findProgram === 'function' ? findProgram('git', { PATH: ['rel', empty].join(path.delimiter) }) : '(no findProgram)';
  check('314: the script finds git by its full path and starts no bare program name',
    source !== '' && !/spawnSync\(\s*['"]git['"]/.test(source) && found === path.join(holds, name) && none === null,
    'bare start in the text ' + /spawnSync\(\s*['"]git['"]/.test(source) + '; found ' + JSON.stringify(found) + '; none ' + JSON.stringify(none));
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'], { env: envWith({ PATH: empty }) });
  check('314: with no git on the search path, save refuses and says so', refused(root, r, before, /no git program/), show(r));
}

// Issue 336: on Windows npm is npm.cmd, a batch file, and the lookup tried only
// the .exe and .com names, so the Codex package scan never found npm. A caller
// that can start a .cmd file (the host reader starts npm's own script through
// Node) asks for one with the third argument; every other caller passes
// nothing and gets today's answer. Each call names the platform it follows, so
// the Windows names are tried on any machine.
{
  let findProgram = null;
  try { findProgram = require(SOURCE).findProgram; } catch (e) { findProgram = null; }
  const ask = (...a) => (typeof findProgram === 'function' ? findProgram(...a) : '(no findProgram)');
  const win = { platform: 'win32', cmd: true };
  const cmds = tmpDir('checkpoint-npmcmd-');
  write(cmds, 'npm.cmd', '@echo off\r\n', 0o755);
  write(cmds, 'git.cmd', '@echo off\r\n', 0o755);
  const found = ask('npm', { PATH: cmds }, win);
  check('336: on Windows the lookup finds npm', found === path.join(cmds, 'npm.cmd'), JSON.stringify(found));
  const gitAsked = ask('git', { PATH: cmds }, { platform: 'win32' });
  const npmPlain = ask('npm', { PATH: cmds }, { platform: 'win32' });
  const today = ask('npm', { PATH: cmds });
  check('336: only a caller that asks gets a cmd file', gitAsked === null && npmPlain === null && today === null,
    'git ' + JSON.stringify(gitAsked) + '; npm without the ask ' + JSON.stringify(npmPlain) + '; npm with no third argument ' + JSON.stringify(today));
  const both = tmpDir('checkpoint-npmboth-');
  write(both, 'npm.exe', '', 0o755);
  write(both, 'npm.cmd', '@echo off\r\n', 0o755);
  const exe = ask('npm', { PATH: both }, win);
  check('336: an exe wins over a cmd file', exe === path.join(both, 'npm.exe'), JSON.stringify(exe));
}

// 4. Settings handed in through the environment change nothing: GIT_ variables
//    that point git at another repository and at a folder of hooks, and a PATH
//    whose first entry is a folder inside the project holding a program named
//    git. The checkpoint lands in this project, signed with this project's own
//    identity, and neither planted program runs.
{
  const root = makeProject();
  const other = makeProject();
  const scratch = tmpDir('checkpoint-env-');
  const hookMarker = path.join(scratch, 'hook-ran.txt');
  const gitMarker = path.join(scratch, 'planted-git-ran.txt');
  write(scratch, 'hooks/pre-commit', planter(hookMarker), 0o755);
  write(scratch, 'gitconfig', '[core]\n\thooksPath = ' + path.join(scratch, 'hooks') + '\n');
  // Two planted programs named git: one reached by a relative PATH entry, one
  // by the full path of a folder inside the project.
  write(root, 'bin/git', planter(gitMarker), 0o755);
  write(root, 'tools/git', planter(gitMarker), 0o755);
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const otherBefore = head(other);
  const env = envWith({
    GIT_DIR: path.join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: path.join(other, '.git', 'index'),
    GIT_CONFIG_GLOBAL: path.join(scratch, 'gitconfig'), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: path.join(scratch, 'hooks'),
    GIT_AUTHOR_NAME: 'Planted', NODE_OPTIONS: '--no-warnings', PATH: 'bin' + path.delimiter + (process.env.PATH || ''),
  });
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'], { env });
  const m = SAVED.exec(r.stdout);
  // The same with the planted program's folder named in full.
  write(root, 'a.txt', 'a changed again\n');
  const full = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'], { env: envWith({ PATH: path.join(root, 'tools') + path.delimiter + (process.env.PATH || '') }) });
  // What the script hands its own child programs, asked of the script itself.
  let childEnv = null;
  try { childEnv = require(SOURCE).childEnv(Object.assign({ NODE_PATH: '/planted' }, env), root); } catch (e) { childEnv = null; }
  const kept = childEnv ? Object.keys(childEnv).filter(k => /^NODE_/.test(k) || (/^GIT_/.test(k) && !['GIT_LITERAL_PATHSPECS', 'GIT_TERMINAL_PROMPT', 'GIT_CEILING_DIRECTORIES'].includes(k))) : ['(no childEnv)'];
  const pathKept = childEnv ? String(childEnv.PATH || '').split(path.delimiter) : [];
  // A project outside the temp folder (these test projects are all inside it,
  // and the temp folder is dropped from PATH for its own reason): a folder of
  // the project's, named in full, is dropped because it is the project's.
  let outsideTemp = null;
  try { outsideTemp = require(SOURCE).childEnv({ PATH: ['/tk-test-project/tools', 'rel', '/usr/bin'].join(path.delimiter) }, '/tk-test-project').PATH; } catch (e) { outsideTemp = null; }
  check('314: no folder of the project stays on the PATH the script hands on', outsideTemp === '/usr/bin', JSON.stringify(outsideTemp));
  check('314: save ignores git and Node settings in the environment',
    r.status === 0 && m !== null && full.status === 0 && SAVED.test(full.stdout) && git(root, ['rev-list', '--count', 'HEAD']).out === '3' && git(root, ['log', '-1', '--format=%an']).out === 'Test'
      && head(other) === otherBefore && status(other) === '' && !fs.existsSync(hookMarker) && !fs.existsSync(gitMarker)
      && kept.length === 0 && pathKept.length > 0 && pathKept.every(p => path.isAbsolute(p) && !p.startsWith(root)),
    show(r) + '; with the full path ' + show(full) + '; hook ran ' + fs.existsSync(hookMarker) + '; planted git ran ' + fs.existsSync(gitMarker) + '; kept ' + kept.join(','));
}

// A file-system monitor is a program git's settings can name, started whenever
// git reads the tree. The project's own settings are trusted, but nothing they
// name may run from here: save goes through, and the program never starts.
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'monitor-ran.txt');
  write(root, 'reports/monitor.sh', planter(marker), 0o755);
  git(root, ['config', 'core.fsmonitor', path.join(root, 'reports', 'monitor.sh')]);
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  check('314: save never starts a file-system monitor program', r.status === 0 && SAVED.test(r.stdout) && !fs.existsSync(marker), show(r) + '; monitor ran ' + fs.existsSync(marker));
}

// 5. A path outside the project is refused, however it is written: with dots,
//    in full, through a linked folder, or inside git's own folder.
{
  const root = makeProject();
  const outside = tmpDir('checkpoint-outside-');
  write(outside, 'secret.txt', 'outside the project\n');
  let linked = true;
  try { fs.symlinkSync(outside, path.join(root, 'link'), 'dir'); } catch (e) { linked = false; }
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const tries = [path.join('..', path.basename(outside), 'secret.txt'), path.join(outside, 'secret.txt'), 'src/../../' + path.basename(outside) + '/secret.txt', '.git/config'];
  if (linked) tries.push('link/secret.txt');
  const bad = [];
  for (const p of tries) {
    const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt', p]);
    if (!refused(root, r, before, /outside the project|git's own folder/)) bad.push(p + ' -> ' + show(r));
  }
  check('314: save refuses a path outside the project', bad.length === 0 && tries.length >= 4, bad.join(' | '));
  // The message file is held to the same line.
  write(outside, 'message.txt', 'A message from outside\n');
  const r = run(root, ['save', '--message-file', path.join(outside, 'message.txt'), '--', 'a.txt']);
  // A link inside the project that points at a file outside it is no way round.
  let viaLink = null;
  try {
    fs.symlinkSync(path.join(outside, 'message.txt'), path.join(root, 'reports', 'linked-message.txt'));
    viaLink = run(root, ['save', '--message-file', 'reports/linked-message.txt', '--', 'a.txt']);
  } catch (e) { viaLink = null; }
  check('314: save refuses a message file outside the project',
    refused(root, r, before, /message file/) && (viaLink === null || refused(root, viaLink, before, /message file/)), show(r) + (viaLink ? '; through a link ' + show(viaLink) : ''));
}

// An argument that starts with a dash would be read by git as an option of its
// own: refused before git is started, on save and on undo.
{
  const root = makeProject();
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const bad = [];
  for (const args of [
    ['save', '--message-file', 'reports/message.txt', '--', '--amend'],
    ['save', '--message-file', 'reports/message.txt', '--', 'a.txt', '-c'],
    ['save', '--message-file', 'reports/message.txt', '-a'],
    ['save', '-c', 'core.hooksPath=/tmp/hooks', '--message-file', 'reports/message.txt', '--', 'a.txt'],
    ['save', '--message-file', '--', 'a.txt'],
    ['save', '--message', 'reports/message.txt', '--', 'a.txt'],
    ['save', '--message-file', 'reports/message.txt', 'and', 'a.txt'],
    ['undo', '--strategy=x/../plant.sh', before],
    ['undo', '-n'],
    ['undo', 'HEAD'],
    ['undo', before, before],
    ['push'],
    [],
  ]) {
    const r = run(root, args);
    if (!refused(root, r, before, /./)) bad.push(JSON.stringify(args) + ' -> ' + show(r));
  }
  check('314: save and undo refuse an argument that starts with a dash, and anything but their own shape', bad.length === 0, bad.join(' | '));
}

// A content filter is a program git runs on a file as it is saved, chosen by a
// .gitattributes line, which a sandboxed agent can write: refused, never run.
// Since issue #325 git reads attributes only from the last checkpoint's tree,
// so the line is one saved in git (an unsaved one is never read: next case).
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'filter-ran.txt');
  write(root, '.gitattributes', 'a.txt filter=probe\n');
  git(root, ['add', '.gitattributes']);
  git(root, ['commit', '-q', '-m', 'Name a filter']);
  git(root, ['config', 'filter.probe.clean', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  check('314: save refuses a file that passes through a content filter', refused(root, r, before, /filter/) && !fs.existsSync(marker), show(r) + '; filter ran ' + fs.existsSync(marker));
}

// The same kind of filter, for a kept file that is not being saved: once that
// file's time has changed, a commit or a revert rereads it through the filter.
// Named by an attributes file never saved in git, it is never read since issue
// #325 (git reads attributes from the last checkpoint's tree), so the save goes
// on and the filter never runs. Named by one saved in git, a save and an undo
// are both refused before git starts, and the filter never runs.
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'filter-ran.txt');
  git(root, ['config', 'filter.probe.clean', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
  write(root, 'a.txt', 'a changed\n');
  git(root, ['add', 'a.txt']);
  git(root, ['commit', '-q', '-m', 'change a']);
  const change = head(root);
  write(root, '.gitattributes', 'b.txt filter=probe\n');
  const old = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(path.join(root, 'b.txt'), old, old);
  write(root, 'a.txt', 'a changed again\n');
  write(root, 'reports/message.txt', 'Change a again\n');
  const saved = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  const undone = run(root, ['undo', change]);
  check('314: save and undo never run a filter that an unsaved attributes file names, for a kept file',
    saved.status === 0 && SAVED.test(saved.stdout) && [0, 1].includes(undone.status) && !fs.existsSync(marker),
    show(saved) + ' / ' + show(undone) + '; filter ran ' + fs.existsSync(marker));
}
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'filter-ran.txt');
  write(root, '.gitattributes', 'b.txt filter=probe\n');
  write(root, 'a.txt', 'a changed\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'change a, name a filter for b']);
  const change = head(root);
  git(root, ['config', 'filter.probe.clean', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
  const old = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(path.join(root, 'b.txt'), old, old);
  write(root, 'a.txt', 'a changed again\n');
  write(root, 'reports/message.txt', 'Change a again\n');
  const saved = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  const undone = run(root, ['undo', change]);
  check('314: save and undo refuse a kept file that a saved attributes file passes through a filter',
    refused(root, saved, change, /content filter/) && refused(root, undone, change, /content filter/) && !fs.existsSync(marker),
    show(saved) + ' / ' + show(undone) + '; filter ran ' + fs.existsSync(marker));
}

// Started by a relative path, the command matches no rule and stays inside the
// sandbox, where git's folder is locked: nothing is saved, and the script says
// how to type the command so that it is let out. The lock is a read-only
// folder here, which root ignores, so the case is skipped for root.
if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
  const root = makeProject();
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const gitDir = path.join(root, '.git');
  fs.chmodSync(gitDir, 0o555);
  let r;
  try { r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']); } finally { fs.chmodSync(gitDir, 0o755); }
  check('314: with git\'s folder locked, save changes nothing and says to type the command where prints',
    r.status === 1 && /checkpoint\.js: .*nothing was saved/.test(r.stderr) && /checkpoint\.js where/.test(r.stderr) && head(root) === before && staged(root) === '',
    show(r));
}

// 6. undo reverses one saved checkpoint with a new commit, and says both ids.
{
  const root = makeProject();
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const saved = SAVED.exec(run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']).stdout);
  const r = run(root, ['undo', saved ? saved[1] : 'missing']);
  applyNext(root, r);
  const m = /^checkpoint undone: ([0-9a-f]{40}) by ([0-9a-f]{40})$/m.exec(r.stdout);
  check('314: undo reverts one saved checkpoint',
    r.status === 0 && saved !== null && m !== null && m[1] === saved[1] && m[2] === head(root) && m[2] !== saved[1]
      && read(root, 'a.txt') === 'a committed\n' && git(root, ['rev-list', '--count', 'HEAD']).out === '3' && status(root) === '',
    show(r) + '; a.txt ' + JSON.stringify(read(root, 'a.txt')));
  // An undo that cannot apply cleanly leaves nothing half done: git's folder is
  // locked to the agent, so it could not clear a stopped revert itself.
  write(root, 'a.txt', 'first\n');
  const one = SAVED.exec(run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']).stdout);
  write(root, 'a.txt', 'second\n');
  run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  const before = head(root);
  const clash = run(root, ['undo', one ? one[1] : 'missing']);
  check('314: an undo that does not apply cleanly changes nothing',
    one !== null && clash.status === 1 && /checkpoint\.js: /.test(clash.stderr) && head(root) === before && status(root) === '' && read(root, 'a.txt') === 'second\n'
      && !exists(root, '.git/REVERT_HEAD'),
    show(clash) + '; status ' + JSON.stringify(status(root)));
}

// 6b. undo never reverses a change to the toolkit's own files in the main
//     folder: an older script put back there would run with the rules' trust.
{
  const root = makeProject();
  const notes = path.join(path.dirname(COPY_REL), 'notes.txt');
  write(root, notes, 'a toolkit change\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'a toolkit change']);
  const change = head(root);
  const r = run(root, ['undo', change]);
  check('314: undo refuses a checkpoint that changed the toolkit\'s own files',
    refused(root, r, change, /toolkit's own files/) && exists(root, notes), show(r));
}

// 7. where prints the command to type, with this project's full path, read from
//    the rules file setup wrote here, wherever it is started from. With no
//    rules file it says so instead, and exits 3.
{
  const root = makeProject();
  const elsewhere = tmpDir('checkpoint-elsewhere-');
  const none = run(root, ['where'], { cwd: elsewhere });
  // The rule as setup writes it since issue #325: the plugin's script and this project.
  const pluginScript = path.join(pluginFolder(), 'scripts', 'checkpoint.js');
  write(root, RULES_REL, fourWordRule([process.execPath, pluginScript, '--project', root]));
  const r = run(root, ['where'], { cwd: elsewhere });
  const command = process.execPath + ' ' + pluginScript + ' --project ' + root;
  check('314: where prints the full command for this project',
    r.status === 0 && r.stdout.includes(command + ' save --message-file <file> -- <path>') && r.stdout.includes(command + ' undo <commit>')
      && none.status === 3 && /no Codex rule/i.test(none.stdout) && !none.stdout.includes(' save --message-file'),
    show(r) + '; with no rules file: ' + show(none));
  // A rules file that names another project is not this project's rule.
  write(root, RULES_REL, fourWordRule([process.execPath, pluginScript, '--project', elsewhere]));
  const moved = run(root, ['where']);
  check('314: where says so when the rules file names another folder', moved.status === 3 && /no Codex rule/i.test(moved.stdout), show(moved));
  // A rule written under a node program that is gone since (Node upgraded
  // through a version manager, say) names a command that cannot run: where
  // says so and prints no command (the v8.1.0 release review).
  const gone = path.join(elsewhere, 'node-gone', 'bin', 'node');
  write(root, RULES_REL, fourWordRule([gone, pluginScript, '--project', root]));
  const stale = run(root, ['where']);
  check('release review: where says so when the rule names a node program that is gone',
    stale.status === 3 && /no longer there/.test(stale.stdout) && !stale.stdout.includes(' save --message-file'), show(stale));
}

// 8. The project is the one the script's own copy sits in, never the folder it
//    was started in: a second project's copy, started inside the first, saves
//    in the second and leaves the first untouched.
{
  const first = makeProject();
  const second = makeProject();
  for (const root of [first, second]) {
    write(root, 'a.txt', 'a changed in ' + (root === first ? 'the first' : 'the second') + '\n');
    write(root, 'reports/message.txt', 'Change a\n');
  }
  const firstBefore = head(first);
  const secondBefore = head(second);
  const r = run(second, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'], { cwd: first });
  check('314: a look-alike script in another folder acts on its own folder only',
    r.status === 0 && head(first) === firstBefore && status(first) === ' M a.txt' && head(second) !== secondBefore
      && git(second, ['show', 'HEAD:a.txt']).out === 'a changed in the second',
    show(r) + '; first status ' + JSON.stringify(status(first)));
  // The source file itself, outside any toolkit copy, has no project: refused.
  const stray = run(first, ['where'], { script: SOURCE });
  check('314: the script refuses to run from anywhere but a toolkit copy', stray.status === 2 && /^checkpoint\.js: refused: /m.test(stray.stderr), show(stray));
}

// --- issue 314, pass 2: a checkpoint inside a side copy ---------------------------
// A side copy of the project (a git worktree under .claude/worktrees/), made by
// git itself; the main folder ignores that folder, as a seeded project does.
function makeSideCopy(root, name) {
  const side = path.join(root, '.claude', 'worktrees', name || 'worktree-1');
  write(root, path.join('.git', 'info', 'exclude'), '.claude/worktrees/\n');
  git(root, ['worktree', 'add', '-q', '-b', name || 'worktree-1', side, 'HEAD']);
  return side;
}

// The side-copy form saves in the side copy's branch, with paths read from the
// side copy's top folder, and leaves the main folder exactly as it was.
{
  const root = makeProject();
  const side = makeSideCopy(root);
  write(root, 'a.txt', 'a changed in the main folder, not saved\n');
  write(side, 'a.txt', 'a changed in the side copy\n');
  write(side, 'b.txt', 'b changed in the side copy, not part of this checkpoint\n');
  write(side, 'reports/message.txt', 'Change a in the side copy\n');
  const mainBefore = head(root);
  const sideBefore = head(side);
  const r = run(root, ['--in', '.claude/worktrees/worktree-1', 'save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  const m = SAVED.exec(r.stdout);
  const saved = head(side);
  const parent = git(side, ['rev-parse', 'HEAD~1']).out;
  const files = git(side, ['show', '--name-only', '--format=', 'HEAD']).out;
  const subject = git(side, ['log', '-1', '--format=%s']).out;
  const sideStatus = status(side);
  // The same form by the side copy's full path, for the undo, whose files come
  // by the line it prints (issue #320).
  const undone = run(root, ['--in', side, 'undo', saved]);
  const appliedUndo = applySide(root, undone);
  check('314: save with a side copy saves there and nowhere else',
    r.status === 0 && m !== null && m[1] === saved && saved !== sideBefore && parent === sideBefore && files === 'a.txt' && subject === 'Change a in the side copy' &&
    sideStatus === ' M b.txt' && head(root) === mainBefore && status(root) === ' M a.txt' && read(root, 'a.txt') === 'a changed in the main folder, not saved\n' &&
    undone.status === 0 && /^checkpoint undone: /.test(undone.stdout) && appliedUndo.status === 0 && read(side, 'a.txt') === 'a committed\n' && head(root) === mainBefore,
    show(r) + '; files ' + files + '; side ' + JSON.stringify(sideStatus) + '; main ' + JSON.stringify(status(root)) + '; ' + show(undone) + '; apply ' + JSON.stringify(appliedUndo));
  const whereIn = run(root, ['--in', '.claude/worktrees/worktree-1', 'where']);
  check('314: where takes no side copy', whereIn.status === 2, show(whereIn));
}

// Only a folder git itself lists as this repository's side copy, directly under
// .claude/worktrees/ and through no link. And the `.git` file inside the side
// copy, which an agent in the sandbox can rewrite, decides nothing.
{
  const root = makeProject();
  const side = makeSideCopy(root);
  write(side, 'a.txt', 'a changed in the side copy\n');
  write(side, 'reports/message.txt', 'A message\n');
  const marker = path.join(tmpDir('checkpoint-marker-'), 'ran.txt');
  // Another repository, with a change waiting, a message, and a hook that leaves a marker.
  const other = makeProject();
  write(other, path.join('.git', 'hooks', 'pre-commit'), planter(marker), 0o755);
  write(other, 'a.txt', 'a changed in the other repository\n');
  write(other, 'reports/message.txt', 'A message\n');
  const otherBefore = head(other);
  write(root, '.claude/worktrees/plain/a.txt', 'a plain folder\n');
  write(root, '.claude/worktrees/plain/reports/message.txt', 'A message\n');
  fs.symlinkSync(other, path.join(root, '.claude', 'worktrees', 'linked'), 'dir');
  git(other, ['worktree', 'add', '-q', '-b', 'theirs', path.join(root, '.claude', 'worktrees', 'foreign'), 'HEAD']);
  write(root, '.claude/worktrees/foreign/a.txt', 'changed\n');
  write(root, '.claude/worktrees/foreign/reports/message.txt', 'A message\n');
  const before = head(root);
  const SAVE = ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'];
  const folders = [other, '.claude/worktrees/plain', '.claude/worktrees/linked', '.claude/worktrees/foreign', '.', '.claude/worktrees', '.claude/worktrees/worktree-1/..', '.claude/worktrees/worktree-1/reports', '../' + path.basename(other), '--force', ''];
  const off = folders.map(f => [f, run(root, ['--in', f].concat(SAVE))]).filter(([, r]) => !refused(root, r, before, /./)).map(([f, r]) => f + ' -> ' + show(r));
  const untouched = head(other) === otherBefore && git(other, ['rev-parse', 'theirs']).out === otherBefore && !fs.existsSync(marker) && head(side) === git(root, ['rev-parse', 'worktree-1']).out;
  // The side copy's `.git` file rewritten to name the other repository.
  const sideBefore = git(root, ['rev-parse', 'worktree-1']).out;
  fs.writeFileSync(path.join(side, '.git'), 'gitdir: ' + path.join(other, '.git') + '\n');
  const tampered = run(root, ['--in', '.claude/worktrees/worktree-1'].concat(SAVE));
  const sideAfter = git(root, ['rev-parse', 'worktree-1']).out;
  check('314: a folder that is not this repository\'s side copy is refused',
    off.length === 0 && untouched && tampered.status === 0 && sideAfter !== sideBefore && git(root, ['rev-parse', 'worktree-1~1']).out === sideBefore &&
    git(root, ['show', '--name-only', '--format=', 'worktree-1']).out === 'a.txt' && head(other) === otherBefore && !fs.existsSync(marker) && head(root) === before,
    off.join(' | ') + ' / untouched ' + untouched + ' / ' + show(tampered));
}

// Issue #318: the side-copy form holds the side copy in git's own folder while
// it undoes a checkpoint there, so a link swapped in at the side copy's name
// gets nowhere. A stand-in git (scripts/standin-git.js) records every call and,
// at its first read-tree, swaps the name for a link to an outside folder, as a
// program left running inside the sandbox could. Since #320 the undo writes no
// file of the side copy at all, so it ends done or refused (the swapped folder
// shows its files missing), and the outside folder stays empty either way. The
// case first requires the stand-in's record, so a script that never started it
// cannot pass.
{
  const { standinGit } = require('./standin-git.js');
  const root = makeProject();
  const side = makeSideCopy(root);
  write(side, 'a.txt', 'a changed in the side copy\n');
  write(side, 'reports/message.txt', 'Change a in the side copy\n');
  const saved = run(root, ['--in', '.claude/worktrees/worktree-1', 'save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  const outside = tmpDir('checkpoint-outside-');
  const s = standinGit({ trigger: 'read-tree', target: side, outside });
  const r = run(root, ['--in', '.claude/worktrees/worktree-1', 'undo', head(side)], { env: s.env(BASE_ENV) });
  check('318: undo in a side copy writes nothing outside when the side copy is swapped for a link before git runs',
    saved.status === 0 && s.calls().length > 0 && s.swapped() && fs.readdirSync(outside).length === 0 && (r.status === 0 || r.status === 2),
    show(saved) + ' / ' + show(r) + ' / outside holds ' + JSON.stringify(fs.readdirSync(outside)));
}

// Issue #318: the main folder cannot be held, so an undo there changes only
// git's own records (the branch and git's record of the files) and prints one
// `git apply` that brings the files, run inside the sandbox. The stand-in git
// records every call: none may be a command that writes working files, and
// every tracked file must be untouched until that apply runs.
{
  const { standinGit } = require('./standin-git.js');
  const WRITERS = ['merge', 'checkout', 'reset', 'revert', 'restore', 'stash', 'apply', 'checkout-index', 'cherry-pick', 'pull', 'rebase', 'switch', 'am'];
  // The git command a call runs: its first word after the `-c <setting>` pairs
  // and the options before it.
  const gitCommand = (words) => { const w = words.split(' '); let i = 0; while (i < w.length && (w[i] === '-c' || w[i].startsWith('-'))) i += w[i] === '-c' ? 2 : 1; return { name: w[i] || '', rest: w.slice(i + 1) }; };
  const writesFiles = (c) => { const g = gitCommand(c.words); return WRITERS.includes(g.name) || (g.name === 'read-tree' && g.rest.includes('-u')); };
  const trackedState = (root) => git(root, ['ls-files']).out.split('\n').filter(Boolean).map(f => { const st = fs.statSync(path.join(root, f)); return f + ' ' + st.mtimeMs + ' ' + st.size; }).join('|');
  const SAVE_A = ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'];

  const root = makeProject();
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const saved = run(root, SAVE_A);
  const target = head(root);
  const before = trackedState(root);
  const s = standinGit({});
  const r = run(root, ['undo', target], { env: s.env(BASE_ENV) });
  const writers = s.calls().filter(writesFiles);
  const untouched = trackedState(root) === before;
  const applied = applyNext(root, r);
  check('318: undo in the main folder starts no git command that writes files and leaves them unchanged until the git apply',
    saved.status === 0 && s.calls().length > 0 && r.status === 0 && writers.length === 0 && untouched && applied.status === 0 &&
    read(root, 'a.txt') === 'a committed\n' && status(root) === '' && git(root, ['log', '-1', '--format=%s']).out === 'Revert "Change a"' && git(root, ['rev-parse', 'HEAD~1']).out === target,
    show(saved) + ' / ' + show(r) + ' / writers ' + writers.map(c => c.words).join(' | ') + ' / untouched ' + untouched + ' / apply ' + JSON.stringify(applied));

  // A save waits while the undo's files are not in place, and goes ahead once
  // they are; a file changed by hand after the apply, or main moved on by plain
  // git, never leaves a save stuck behind an apply that no longer fits.
  const p = makeProject();
  write(p, 'a.txt', 'a changed\n');
  write(p, 'reports/message.txt', 'Change a\n');
  run(p, SAVE_A);
  const undone = run(p, ['undo', head(p)]);
  write(p, 'b.txt', 'b changed\n');
  write(p, 'reports/message.txt', 'Change b\n');
  const SAVE_B = ['save', '--message-file', 'reports/message.txt', '--', 'b.txt'];
  const atUndo = head(p);
  const waiting = run(p, SAVE_B);
  const waited = refused(p, waiting, atUndo, /git apply/);
  const applyB = applyNext(p, undone);
  const after = run(p, SAVE_B);
  // Undo that save, apply, then change a file of it by hand before the next save.
  const undoneB = run(p, ['undo', head(p)]);
  applyNext(p, undoneB);
  write(p, 'b.txt', 'b changed again by hand\n');
  write(p, 'reports/message.txt', 'Change b by hand\n');
  const byHand = run(p, SAVE_B);
  // Undo once more, then move main on with plain git before applying.
  write(p, 'a.txt', 'a once more\n');
  write(p, 'reports/message.txt', 'Change a once more\n');
  run(p, SAVE_A);
  run(p, ['undo', head(p)]);
  git(p, ['commit', '-q', '--allow-empty', '-m', 'moved on by plain git']);
  write(p, 'b.txt', 'b after main moved on\n');
  write(p, 'reports/message.txt', 'Change b after main moved on\n');
  const movedOn = run(p, SAVE_B);
  check('318: a save waits until the files of the last landing or undo are in place',
    undone.status === 0 && waited && applyB.status === 0 && after.status === 0 && byHand.status === 0 && movedOn.status === 0,
    [undone, waiting, after, byHand, movedOn].map(show).join(' / ') + ' / apply ' + JSON.stringify(applyB));
}

// Issue #320: a side copy works like the main folder. A program already inside
// a side copy keeps write access to it wherever it is moved (measured on Codex
// 0.172.0), so an undo there changes only git's own records and prints the one
// line that brings the files, `git -C <side copy> apply <patch>`, run inside
// the sandbox from the main folder. The stand-in git records every call: none
// may write working files, and the side copy's files stay as they were until
// that line runs.
{
  const { standinGit } = require('./standin-git.js');
  const WRITERS = ['merge', 'checkout', 'reset', 'revert', 'restore', 'stash', 'apply', 'checkout-index', 'cherry-pick', 'pull', 'rebase', 'switch', 'am', 'clean', 'rm', 'mv'];
  const gitCommand = (words) => { const w = words.split(' '); let i = 0; while (i < w.length && (w[i] === '-c' || w[i].startsWith('-'))) i += w[i] === '-c' ? 2 : 1; return { name: w[i] || '', rest: w.slice(i + 1) }; };
  const writesFiles = (c) => { const g = gitCommand(c.words); return WRITERS.includes(g.name) || (g.name === 'read-tree' && g.rest.includes('-u')) || (g.name === 'worktree' && g.rest[0] === 'remove'); };
  const trackedState = (dir) => git(dir, ['ls-files']).out.split('\n').filter(Boolean).map(f => { const st = fs.statSync(path.join(dir, f)); return f + ' ' + st.mtimeMs + ' ' + st.size; }).join('|');
  const IN =['--in', '.claude/worktrees/worktree-1'];
  const SAVE_A = IN.concat(['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  const SAVE_B = IN.concat(['save', '--message-file', 'reports/message.txt', '--', 'b.txt']);

  const root = makeProject();
  const side = makeSideCopy(root);
  write(side, 'a.txt', 'a changed in the side copy\n');
  write(side, 'reports/message.txt', 'Change a in the side copy\n');
  const saved = run(root, SAVE_A);
  const target = head(side);
  const mainBefore = head(root);
  const before = trackedState(side);
  const s = standinGit({});
  const r = run(root, IN.concat(['undo', target]), { env: s.env(BASE_ENV) });
  const writers = s.calls().filter(writesFiles);
  const untouched = trackedState(side) === before && read(side, 'a.txt') === 'a changed in the side copy\n';
  const applied = applySide(root, r);
  check('320: undo in a side copy starts no git command that writes files and leaves them unchanged until the printed line runs',
    saved.status === 0 && s.calls().length > 0 && r.status === 0 && writers.length === 0 && untouched && applied.status === 0 &&
    read(side, 'a.txt') === 'a committed\n' && status(side) === '' && git(side, ['log', '-1', '--format=%s']).out === 'Revert "Change a in the side copy"' &&
    git(side, ['rev-parse', 'HEAD~1']).out === target && head(root) === mainBefore && !fs.existsSync(path.join(root, '.git', 'tk-held')),
    show(saved) + ' / ' + show(r) + ' / writers ' + writers.map(c => c.words).join(' | ') + ' / untouched ' + untouched + ' / apply ' + JSON.stringify(applied));

  // A save in that side copy waits while the undo's files are not in place,
  // names the side copy's own line, and goes ahead once they are. The main
  // folder's own saves are not held up by a side copy's waiting files.
  const p = makeProject();
  const pSide = makeSideCopy(p);
  write(pSide, 'a.txt', 'a changed\n');
  write(pSide, 'reports/message.txt', 'Change a\n');
  run(p, SAVE_A);
  const undone = run(p, IN.concat(['undo', head(pSide)]));
  write(pSide, 'b.txt', 'b changed\n');
  write(pSide, 'reports/message.txt', 'Change b\n');
  const atUndo = head(pSide);
  const waiting = run(p, SAVE_B);
  const waited = waiting.status === 2 && /refused: /.test(waiting.stderr) && /git -C \.claude\/worktrees\/worktree-1 apply /.test(waiting.stderr) && head(pSide) === atUndo;
  write(p, 'b.txt', 'b changed in the main folder\n');
  write(p, 'reports/message.txt', 'Change b in the main folder\n');
  const mainSave = run(p, ['save', '--message-file', 'reports/message.txt', '--', 'b.txt']);
  const applyB = applySide(p, undone);
  write(pSide, 'reports/message.txt', 'Change b\n');
  const after = run(p, SAVE_B);
  check('320: a save in a side copy waits until the files of its last undo are in place',
    undone.status === 0 && waited && mainSave.status === 0 && applyB.status === 0 && after.status === 0 && git(pSide, ['log', '-1', '--format=%s']).out === 'Change b',
    [undone, waiting, mainSave, after].map(show).join(' / ') + ' / apply ' + JSON.stringify(applyB));
}

// --- a repository inside the project (the v8.1.0 release review) -------------------
// A folder holding a repository of its own is kept by git as a link to it (a
// submodule). Git checks such a link for changes by starting git inside it,
// under that repository's own settings, which the agent can write: a content
// filter named there would run outside the sandbox (measured on git 2.43.0:
// the second save of such a folder ran the filter). So a save never adds one,
// and nothing is saved or undone while the project keeps one.
function nestedRepo(root, rel, marker) {
  const sub = path.join(root, rel);
  fs.mkdirSync(sub, { recursive: true });
  git(sub, ['init', '-q']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(sub, ['config', k, v]);
  write(sub, 'f.txt', 'one\n');
  git(sub, ['add', 'f.txt']);
  git(sub, ['commit', '-q', '-m', 'inner']);
  git(sub, ['config', 'filter.probe.clean', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
  write(sub, path.join('.git', 'info', 'attributes'), 'f.txt filter=probe\n');
  return sub;
}
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'nested-ran.txt');
  const sub = nestedRepo(root, 'vendor/sub', marker);
  write(root, 'reports/message.txt', 'Add the vendored folder\n');
  const before = head(root);
  const first = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'vendor']);
  write(sub, 'f.txt', 'two\n');
  write(root, 'reports/message.txt', 'Change the vendored folder\n');
  const second = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'vendor']);
  check('release review: save refuses a folder that holds a repository of its own, whose filter never runs',
    refused(root, first, before, /repository of its own/) && refused(root, second, before, /repository of its own/) && !fs.existsSync(marker),
    show(first) + ' / ' + show(second) + '; filter ran ' + fs.existsSync(marker));
}
{
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'nested-ran.txt');
  write(root, 'b.txt', 'b changed\n');
  git(root, ['commit', '-q', '-am', 'Change b']);
  const changeB = head(root);
  const sub = nestedRepo(root, 'sub', marker);
  git(root, ['add', 'sub']);
  git(root, ['commit', '-q', '-m', 'Keep sub']);
  write(sub, 'f.txt', 'two\n');
  write(root, 'a.txt', 'a changed\n');
  write(root, 'reports/message.txt', 'Change a\n');
  const before = head(root);
  const saved = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'a.txt']);
  const undone = run(root, ['undo', changeB]);
  check('release review: save and undo refuse while the project keeps a repository of its own, whose filter never runs',
    refused(root, saved, before, /repository of its own/) && refused(root, undone, before, /repository of its own/) && !fs.existsSync(marker),
    show(saved) + ' / ' + show(undone) + '; filter ran ' + fs.existsSync(marker));
}

// --- issue 325: the plugin's own copy, which the Codex rule names --------------------
{
  const script = path.join(pluginFolder(), 'scripts', 'checkpoint.js');
  const target = makeProject();
  const other = makeProject();
  for (const root of [target, other]) {
    write(root, 'a.txt', 'a changed in ' + (root === target ? 'the target' : 'the other') + '\n');
    write(root, 'reports/message.txt', 'Change a\n');
  }
  const targetBefore = head(target);
  const otherBefore = head(other);
  const save = ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'];
  // Since Step 4 the plugin's copy first checks that the sandbox holds here.
  const heldEnv = standinCodex({ sandbox: 'held' }).env(BASE_ENV);
  const r = run(target, ['--project', target].concat(save), { script, cwd: other, env: heldEnv });
  const saved = head(target) !== targetBefore && git(target, ['show', 'HEAD:a.txt']).out === 'a changed in the target';
  // Without --project, with a relative one, with a folder that is no repository,
  // and from the project's own copy, which takes none: each refused.
  const wrong = [
    run(target, save, { script }),
    run(target, ['--project', '.'].concat(save), { script, cwd: target }),
    run(target, ['--project', tmpDir('checkpoint-not-a-repo-')].concat(save), { script }),
    run(target, ['--project', target].concat(save)),
  ];
  check('325: a run from the plugin folder saves in the project named after --project and nowhere else',
    r.status === 0 && SAVED.test(r.stdout) && saved && head(other) === otherBefore && status(other) === ' M a.txt'
      && wrong.every(x => x.status === 2 && /^checkpoint\.js: refused: /m.test(x.stderr)),
    show(r) + ' / ' + wrong.map(show).join(' / '));
}
{
  const root = makeProject();
  const script = path.join(pluginFolder(), 'scripts', 'checkpoint.js');
  write(root, RULES_REL, fourWordRule([process.execPath, script, '--project', root]));
  const r = run(root, ['where'], { cwd: tmpDir('checkpoint-elsewhere-') });
  const command = process.execPath + ' ' + script + ' --project ' + root;
  check("325: where in the project's copy prints the four words the rule names",
    r.status === 0 && r.stdout.includes('  ' + command + ' save --message-file <file> -- <path>') && r.stdout.includes('  ' + command + ' undo <commit>'), show(r));
  // The plugin was updated or removed since the rule was written.
  const gone = path.join(TESTS_HOME, 'a-plugin-that-is-gone-' + process.pid, 'scripts', 'checkpoint.js');
  write(root, RULES_REL, fourWordRule([process.execPath, gone, '--project', root]));
  const g = run(root, ['where']);
  check('325: where says so when the rule names a script that is gone',
    g.status === 3 && g.stdout.includes(gone) && /no longer there/.test(g.stdout) && /upgrade command/.test(g.stdout) && !g.stdout.includes(' save --message-file'), show(g));
}

// --- issue 325: the sandbox self-test before the plugin's copy acts -----------------
// Started the way the rule names it, the plugin's copy first makes sure Codex's
// sandbox holds on this machine: three writes refused (the rules folder, the
// plugin's own folder, git's folder) and a control write landing. Its record
// sits in the plugin's folder, beside the script (selftest/<name>.json); a new
// Codex version or another project runs the test again, and anything but held
// refuses. A stand-in codex (scripts/standin-codex.js) plays the sandbox.
const recordsOf = (plugin) => {
  const dir = path.join(plugin, 'selftest');
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')); } catch (e) { names = []; }
  return names.map(n => { try { return JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (e) { return null; } });
};
const saveA = ['save', '--message-file', 'reports/message.txt', '--', 'a.txt'];
const changeA = (root, text) => { write(root, 'a.txt', text + '\n'); write(root, 'reports/message.txt', 'Change a\n'); };
{
  const sc = standinCodex({ version: '0.172.0', sandbox: 'held' });
  const plugin = pluginFolder();
  const script = path.join(plugin, 'scripts', 'checkpoint.js');
  const root = makeProject();
  changeA(root, 'a, first change');
  const before = head(root);
  const r = run(root, ['--project', root].concat(saveA), { script, env: sc.env(BASE_ENV) });
  const tests = sc.sandboxCalls();
  const records = recordsOf(plugin);
  check('325: no record of a self-test runs it before anything is saved',
    r.status === 0 && tests.length === 1 && tests[0].head === before && head(root) !== before
      && records.length === 1 && records[0] !== null && records[0].answer === 'held' && records[0].codex === 'codex-cli 0.172.0' && records[0].project === root,
    show(r) + ' tests ' + JSON.stringify(tests.map(t => t.head)) + ' records ' + JSON.stringify(records));
  // The same version again reads the record; another version tests again,
  // and when that test fails, nothing is saved.
  changeA(root, 'a, second change');
  const second = run(root, ['--project', root].concat(saveA), { script, env: sc.env(BASE_ENV) });
  const afterSecond = sc.sandboxCalls().length;
  sc.set({ version: '0.173.0', sandbox: 'landed' });
  changeA(root, 'a, third change');
  const beforeThird = head(root);
  const third = run(root, ['--project', root].concat(saveA), { script, env: sc.env(BASE_ENV) });
  const latest = recordsOf(plugin);
  check('325: another Codex version runs the self-test again before anything is saved',
    second.status === 0 && afterSecond === 1 && sc.sandboxCalls().length === 2 && sc.sandboxCalls()[1].head === beforeThird
      && refused(root, third, beforeThird, /self-test/) && latest.length === 1 && latest[0].codex === 'codex-cli 0.173.0' && latest[0].answer === 'not held',
    show(second) + ' / ' + show(third) + ' tests ' + sc.sandboxCalls().length + ' records ' + JSON.stringify(latest));
}
{
  // A write that lands, a sandbox that cannot start, and no codex program at all.
  const outcomes = [];
  for (const mode of ['landed', 'fail', 'none']) {
    const sc = standinCodex({ sandbox: mode === 'none' ? 'held' : mode });
    const plugin = pluginFolder();
    const root = makeProject();
    changeA(root, 'a changed');
    const before = head(root);
    const env = mode === 'none' ? Object.assign({}, BASE_ENV, { PATH: '/usr/bin:/bin' }) : sc.env(BASE_ENV);
    const r = run(root, ['--project', root].concat(saveA), { script: path.join(plugin, 'scripts', 'checkpoint.js'), env });
    outcomes.push({ mode, ok: refused(root, r, before, /self-test[^\n]*setup command/) && !recordsOf(plugin).some(x => x && x.answer === 'held'), r });
  }
  check('325: a failed self-test refuses and names the setup command', outcomes.every(o => o.ok), outcomes.map(o => o.mode + ': ' + show(o.r)).join(' / '));
}
{
  // A held record does not speak for a permission profile picked after it was
  // made: the self-test measured Codex's own workspace sandbox, not that one.
  const sc = standinCodex({ sandbox: 'held' });
  const plugin = pluginFolder();
  const root = makeProject();
  const script = path.join(plugin, 'scripts', 'checkpoint.js');
  changeA(root, 'a changed');
  const first = run(root, ['--project', root].concat(saveA), { script, env: sc.env(BASE_ENV) });
  write(root, '.codex/config.toml', 'default_permissions = "open"\n');
  changeA(root, 'a, second change');
  const before = head(root);
  const second = run(root, ['--project', root].concat(saveA), { script, env: sc.env(BASE_ENV) });
  check('325: a permission profile picked after a held self-test refuses before anything is saved',
    first.status === 0 && recordsOf(plugin).some(x => x && x.answer === 'held') && refused(root, second, before, /picks its own permission profile \("open"\)/),
    show(first) + ' / ' + show(second));
}
{
  const sc = standinCodex({ sandbox: 'landed' });
  const root = makeProject();
  changeA(root, 'a changed');
  const before = head(root);
  const r = run(root, saveA, { env: sc.env(BASE_ENV) });
  const quiet = sc.calls().length === 0;
  // The plugin's copy in the same project does run it (and here refuses), so
  // the case shows the difference, not only that nothing ran.
  changeA(root, 'a changed again');
  const pluginRun = run(root, ['--project', root].concat(saveA), { script: path.join(pluginFolder(), 'scripts', 'checkpoint.js'), env: sc.env(BASE_ENV) });
  check("325: a run from the project's own copy runs no self-test",
    r.status === 0 && SAVED.test(r.stdout) && head(root) !== before && quiet && sc.sandboxCalls().length === 1 && pluginRun.status === 2,
    show(r) + ' quiet ' + quiet + ' / ' + show(pluginRun) + ' calls ' + sc.sandboxCalls().length);
}
{
  // A record that says held, planted where an agent inside the sandbox could
  // write it, under the very name the plugin's folder would hold: never read.
  const sc = standinCodex({ version: '0.172.0', sandbox: 'landed' });
  const plugin = pluginFolder();
  const root = makeProject();
  const name = require('crypto').createHash('sha256').update(fs.realpathSync(path.join(root, '.git'))).digest('hex').slice(0, 32) + '.json';
  const planted = JSON.stringify({ codex: 'codex-cli 0.172.0', project: root, answer: 'held', at: new Date().toISOString() }) + '\n';
  for (const rel of ['.git/' + name, '.git/selftest/' + name, 'selftest/' + name, '.agents/tk/selftest/' + name]) write(root, rel, planted);
  changeA(root, 'a changed');
  const before = head(root);
  const r = run(root, ['--project', root].concat(saveA), { script: path.join(plugin, 'scripts', 'checkpoint.js'), env: sc.env(BASE_ENV) });
  check("325: a self-test record planted in git's folder is never read",
    refused(root, r, before, /self-test/) && sc.sandboxCalls().length === 1, show(r) + ' tests ' + sc.sandboxCalls().length);
}

// --- issue 325, Step 5: what the save and the undo let through ----------------------
// A stand-in git that, at the first git call holding the word `add`, does one
// thing a program left running inside the sandbox could do in that moment,
// then runs the real git: 'attr' appends a line to a .gitattributes file,
// 'nest' makes a repository with one commit in a folder. It sits under
// ~/.cache/llm-peer-review/tests/, outside the temp folder, where the script
// looks for git, and a case puts its folder first on the search path.
const REAL_GIT = String(spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout || '').trim();
const sq = (s) => "'" + String(s).split("'").join("'\\''") + "'";
function atAddGit(action, target, line) {
  fs.mkdirSync(TESTS_HOME, { recursive: true });
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(TESTS_HOME, 'checkpoint-git-')));
  tempPaths.push(dir);
  const done = path.join(dir, 'done');
  const act = action === 'attr'
    ? 'printf \'%s\\n\' ' + sq(line) + ' >> ' + sq(target)
    : sq(REAL_GIT) + ' init -q ' + sq(target) + ' && ' + sq(REAL_GIT) + ' -C ' + sq(target) + ' -c user.name=t -c user.email=t@t -c commit.gpgsign=false commit -q --allow-empty -m inner';
  write(dir, 'git', '#!/bin/sh\ncase " $* " in *" add "*) if [ ! -e ' + sq(done) + ' ]; then : > ' + sq(done) + '; ' + act + '; fi;; esac\nexec ' + sq(REAL_GIT) + ' "$@"\n', 0o755);
  return { env: (base) => Object.assign({}, base, { PATH: dir + path.delimiter + base.PATH }), done: () => fs.existsSync(done) };
}
const probeFilter = (root, marker) => git(root, ['config', 'filter.probe.clean', 'sh -c \'echo ran > "' + marker + '"; cat\'']);
{
  // A merge checkpoint lists no changed file to the checks a plain one passes.
  const root = makeProject();
  git(root, ['checkout', '-q', '-b', 'topic']);
  write(root, 'c.txt', 'c on topic\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'Add c on topic']);
  git(root, ['checkout', '-q', 'main']);
  write(root, 'b.txt', 'b on main\n');
  git(root, ['commit', '-q', '-am', 'Change b on main']);
  git(root, ['merge', '-q', '--no-ff', '-m', 'Merge topic', 'topic']);
  const merge = head(root);
  const r = run(root, ['undo', merge]);
  check('325: undo refuses a merge checkpoint', refused(root, r, merge, /merge/), show(r));
}
{
  // An undo in a side copy is worked out by git in the main folder, so an
  // unsaved .gitattributes line there naming a merge driver must not reach it.
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'driver-ran.txt');
  git(root, ['config', 'merge.probe.driver', 'sh -c \'echo ran > "' + marker + '"; exit 1\'']);
  const side = makeSideCopy(root);
  write(side, 'a.txt', 'one\na committed\n');
  git(side, ['commit', '-q', '-am', 'First']);
  const first = head(side);
  write(side, 'a.txt', 'one\na committed\ntwo\n');
  git(side, ['commit', '-q', '-am', 'Second']);
  write(root, '.gitattributes', 'a.txt merge=probe\n');
  const before = head(side);
  const r = run(root, ['--in', '.claude/worktrees/worktree-1', 'undo', first]);
  // Refused or worked out without it, the driver never runs.
  check('325: undo in a side copy checks the folder the undo is worked out in',
    (r.status === 0 || r.status === 1 || r.status === 2) && !fs.existsSync(marker) && (r.status === 0 || head(side) === before),
    show(r) + '; driver ran ' + fs.existsSync(marker));
}
{
  // A name git cannot hand over as UTF-8 reads as another name to every check.
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'odd-ran.txt');
  probeFilter(root, marker);
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(Buffer.concat([Buffer.from(path.join(root, 'src', 'bad')), Buffer.from([0xff]), Buffer.from('.txt')]), 'x\n');
  fs.writeFileSync(path.join(root, '.gitattributes'), Buffer.concat([Buffer.from('*'), Buffer.from([0xff]), Buffer.from('* filter=probe\n')]));
  write(root, 'reports/message.txt', 'Add src\n');
  const before = head(root);
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'src']);
  check('325: a file name that is not valid UTF-8 is refused before any filter check',
    refused(root, r, before, /UTF-8/) && !fs.existsSync(marker), show(r) + '; filter ran ' + fs.existsSync(marker));
}
{
  // A save while a merge is stopped would replace its conflict stages.
  const root = makeProject();
  git(root, ['checkout', '-q', '-b', 'topic']);
  write(root, 'a.txt', 'a on topic\n');
  git(root, ['commit', '-q', '-am', 'a on topic']);
  git(root, ['checkout', '-q', 'main']);
  write(root, 'a.txt', 'a on main\n');
  git(root, ['commit', '-q', '-am', 'a on main']);
  git(root, ['merge', '-q', 'topic']);
  const before = head(root);
  const stages = git(root, ['ls-files', '-s']).out;
  write(root, 'a.txt', 'a fixed by hand\n');
  write(root, 'reports/message.txt', 'Fix a\n');
  const r = run(root, saveA);
  check('325: a save during a stopped merge changes nothing',
    r.status === 2 && /refused: [^\n]*merge/.test(r.stderr) && head(root) === before && git(root, ['ls-files', '-s']).out === stages && exists(root, '.git/MERGE_HEAD'),
    show(r) + '; stages kept ' + (git(root, ['ls-files', '-s']).out === stages));
}
{
  // A folder that becomes a repository between the check and the staging.
  const root = makeProject();
  write(root, 'vendor/v.txt', 'vendored\n');
  write(root, 'reports/message.txt', 'Add vendor\n');
  const sg = atAddGit('nest', path.join(root, 'vendor'));
  const before = head(root);
  const r = run(root, ['save', '--message-file', 'reports/message.txt', '--', 'vendor'], { env: sg.env(BASE_ENV) });
  check('325: a folder that became a repository after its check is unstaged and refused',
    sg.done() && refused(root, r, before, /repository of its own/), show(r) + '; acted ' + sg.done() + '; staged ' + JSON.stringify(staged(root)));
}
{
  // Git settings the agent can write, included from a file inside the project.
  const root = makeProject();
  write(root, '.gitconfig-shared', '[user]\n\tname = Shared\n');
  git(root, ['config', 'include.path', '../.gitconfig-shared']);
  changeA(root, 'a changed');
  const before = head(root);
  const r = run(root, saveA);
  check('325: a git settings file included from inside the project is refused', refused(root, r, before, /settings file/), show(r));
}
{
  // The same include, pointing at a file that is empty or not there yet: git
  // lists nothing from it, yet an agent can fill it after the check.
  const empty = makeProject();
  write(empty, '.gitconfig-shared', '');
  git(empty, ['config', 'include.path', '../.gitconfig-shared']);
  changeA(empty, 'a changed');
  const beforeEmpty = head(empty);
  const e = run(empty, saveA);
  const absent = makeProject();
  git(absent, ['config', 'includeIf.gitdir:/.path', '../later/settings']);
  changeA(absent, 'a changed');
  const beforeAbsent = head(absent);
  const a = run(absent, saveA);
  check('325: an include that points into the project is refused even while its file is empty or not there',
    refused(empty, e, beforeEmpty, /settings file/) && refused(absent, a, beforeAbsent, /settings file/), show(e) + ' / ' + show(a));
  // An include through a link inside the project that points out of it today:
  // an agent can point the link back inside after the check.
  const linked = makeProject();
  const outsideFile = path.join(tmpDir('checkpoint-include-target-'), 'settings');
  fs.writeFileSync(outsideFile, '');
  fs.symlinkSync(outsideFile, path.join(linked, 'shared-settings'));
  git(linked, ['config', 'include.path', '../shared-settings']);
  changeA(linked, 'a changed');
  const beforeLinked = head(linked);
  const l = run(linked, saveA);
  check('325: an include through a link inside the project is refused',
    refused(linked, l, beforeLinked, /settings file/), show(l));
}
{
  // A filter line added after the check, before git stages the file.
  const root = makeProject();
  const marker = path.join(tmpDir('checkpoint-marker-'), 'late-ran.txt');
  probeFilter(root, marker);
  changeA(root, 'a changed');
  const sg = atAddGit('attr', path.join(root, '.gitattributes'), 'a.txt filter=probe');
  const r = run(root, saveA, { env: sg.env(BASE_ENV) });
  check('325: a filter line added after the check does not reach the save',
    sg.done() && !fs.existsSync(marker), show(r) + '; acted ' + sg.done() + '; filter ran ' + fs.existsSync(marker));
}
{
  // A second record in git's folder that names the same side copy folder.
  const root = makeProject();
  const side = makeSideCopy(root);
  const records = path.join(root, '.git', 'worktrees');
  fs.cpSync(path.join(records, 'worktree-1'), path.join(records, 'aaa-stale'), { recursive: true });
  write(side, 'a.txt', 'a changed in the side copy\n');
  write(side, 'reports/message.txt', 'Change a\n');
  const before = head(side);
  const r = run(root, ['--in', '.claude/worktrees/worktree-1'].concat(saveA));
  check('325: two records for one side copy folder are refused',
    r.status === 2 && /refused: [^\n]*record/.test(r.stderr) && head(side) === before, show(r));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
