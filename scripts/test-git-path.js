#!/usr/bin/env node
'use strict';
// test-git-path.js - assertions for the program lookup block (issue #329).
//
// Windows looks for a bare program name in the folder a program is started in
// before it looks along PATH, so a project could ship its own git.exe and any
// helper script started there would run it. macOS and Linux do the same
// through a PATH entry that is empty, relative or inside the project. The fix
// is one marked block, byte-identical in every script that starts git, gh,
// glab or bash, whose programPath finds a program by its full path and never
// in the project; the scripts start those programs only through it.
//
// What is asserted here:
//   - the lookup's rules, with the block cut out of the reference script by its
//     markers and evaluated with stand-ins for the platform and the file
//     system, so the Windows rules run on Linux too;
//   - a git planted in a project never runs when two real scripts start git
//     there, over three search paths a bare start does reach (a control in the
//     same case shows each one can);
//   - each script that carries the block carries it byte for byte as the
//     reference script does, and starts no program by a quoted bare name.
//
// A missing block fails each case by name; nothing here crashes the suite.
// Same shape as the other suites: dependency-free, one line per check, every
// failure detail kept to one line.
//
//   node scripts/test-git-path.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS_DIR = path.resolve(__dirname, '..', '.claude', 'scripts');
const REFERENCE = 'folder-guard.js';
const OPEN = '// >>> program lookup (issue #329) >>>';
const CLOSE = '// <<< program lookup <<<';
// The scripts that carry the block (issue #329's plan adds them step by step).
const CARRIERS = [
  'folder-guard.js', 'push-guard.js', 'session-start.js', 'write-guard.js',
  'correction-ledger.js', 'doc-check.js', 'generate-index.js', 'render-html.js', 'session-init.js', 'env-local.js',
  'pre-push-check.js', 'merge-check.js',
  'setup-project.js', 'upgrade-audit.js',
  'run-checks.js', 'merge-findings.js',
];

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
// A case whose body throws fails by name with the error, never crashes the run.
function guarded(name, body) {
  let result;
  try { result = body(); } catch (e) { check(name, false, 'threw: ' + (e && e.message || e)); return; }
  check(name, result.ok, result.detail);
}
// The POSIX cases use real folders and links; the suites run on Linux and macOS.
const POSIX = process.platform !== 'win32';

function read(name) {
  try { return fs.readFileSync(path.join(SCRIPTS_DIR, name), 'utf8'); } catch (e) { return null; }
}
// The block's text, from its opening marker line to the end of its closing
// marker line, or null when either marker is missing.
function blockOf(text) {
  if (typeof text !== 'string') return null;
  const at = text.indexOf(OPEN);
  const end = at === -1 ? -1 : text.indexOf(CLOSE, at);
  return end === -1 ? null : text.slice(at, end + CLOSE.length);
}
// Each start of a program by a quoted bare name, as "line:name": a
// child_process start whose first argument is a quoted name with no folder in
// it, or a quoted `file:` name followed by `args:`, the program-and-arguments
// shape run-checks.js hands to spawnSync. A regular expression's .exec is not
// a start. Comment lines are skipped.
function bareStarts(text) {
  const out = [];
  String(text).split('\n').forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith('//') || t.startsWith('*')) return;
    const re = /(?:^|[^\w$])(?:spawn|spawnSync|execFile|execFileSync|execSync)\(\s*(['"`])([^'"`/\\]+)\1|(?:^|[^\w$.])exec\(\s*(['"`])([^'"`/\\]+)\3|\bfile:\s*(['"])([A-Za-z][\w-]*)\5\s*,\s*args:/g;
    let m;
    while ((m = re.exec(line)) !== null) out.push((i + 1) + ':' + (m[2] || m[4] || m[6]));
  });
  return out;
}

// The block, evaluated on its own with the `require` and `process` given. It
// may use nothing else, which is what lets a script start git while it loads.
function evalBlock(fakeRequire, fakeProcess) {
  const block = blockOf(read(REFERENCE));
  if (block === null) throw new Error('no lookup block in ' + REFERENCE);
  const make = new Function('require', 'process', block + '\nreturn { programPath, spawnProgram, execProgram };');
  return make(fakeRequire, fakeProcess);
}
// The block on this machine, as a script sees it.
const realBlock = () => evalBlock(require, process);
function program(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body || '#!/bin/sh\nexit 0\n', { mode: 0o755 });
}

// --- the lookup's rules -----------------------------------------------------
console.log('the lookup\'s rules');

const T = tmpDir('git-path-');
const P = path.join(T, 'proj');            // a project: it holds .git
const O = path.join(T, 'out');             // a folder outside every project
const LOOSE = path.join(T, 'loose');       // no .git at or above it
fs.mkdirSync(path.join(P, '.git'), { recursive: true });
fs.mkdirSync(path.join(P, 'sub'), { recursive: true });
program(path.join(P, 'bin', 'git'));
program(path.join(P, 'git'));
program(path.join(O, 'git'));
program(path.join(O, 'gh'));
program(path.join(LOOSE, 'bin', 'git'));

if (POSIX) guarded('329: the lookup skips empty, relative and project folders on the search path', () => {
  const { programPath } = realBlock();
  const want = path.join(O, 'git');
  const all = programPath('git', P, { PATH: ['', 'bin', path.join(P, 'bin'), O].join(':') });
  const sub = programPath('git', path.join(P, 'sub'), { PATH: [path.join(P, 'bin'), O].join(':') });
  const loose = programPath('git', LOOSE, { PATH: [path.join(LOOSE, 'bin'), O].join(':') });
  const elsewhere = programPath('git', O, { PATH: path.join(P, 'bin') });
  return {
    ok: all === want && sub === want && loose === want && elsewhere === path.join(P, 'bin', 'git'),
    detail: JSON.stringify({ all, sub, loose, elsewhere }),
  };
});

if (POSIX) guarded('329: the lookup reads the search path under any letter case of its name', () => {
  const { programPath } = realBlock();
  const upper = programPath('git', P, { PATH: O });
  const mixed = programPath('git', P, { Path: O });
  const lower = programPath('git', P, { path: O });
  const none = programPath('git', P, {});
  const want = path.join(O, 'git');
  return { ok: upper === want && mixed === want && lower === want && none === null, detail: JSON.stringify({ upper, mixed, lower, none }) };
});

if (POSIX) guarded('329: the lookup skips a linked folder whose real path is inside the project', () => {
  const { programPath } = realBlock();
  const linkToBin = path.join(T, 'link-to-bin');
  const linkToProject = path.join(T, 'link-to-project');
  if (!fs.existsSync(linkToBin)) fs.symlinkSync(path.join(P, 'bin'), linkToBin);
  if (!fs.existsSync(linkToProject)) fs.symlinkSync(P, linkToProject);
  const want = path.join(O, 'git');
  const viaLink = programPath('git', P, { PATH: [linkToBin, O].join(':') });
  const fromLinkedProject = programPath('git', linkToProject, { PATH: [path.join(P, 'bin'), O].join(':') });
  const bothLinked = programPath('git', linkToProject, { PATH: [path.join(linkToProject, 'bin'), O].join(':') });
  return { ok: viaLink === want && fromLinkedProject === want && bothLinked === want, detail: JSON.stringify({ viaLink, fromLinkedProject, bothLinked }) };
});

// The home folder and a file-system root are never a project, so a git installed
// under either is found from anywhere: a home folder kept in git (a dotfiles
// setup), a home folder with no git, and the root. A real project below the
// home folder still counts. The block sees a stand-in home folder.
if (POSIX) guarded('329: the home folder and a file-system root never count as the project', () => {
  const H = path.join(T, 'home');
  fs.mkdirSync(path.join(H, '.git'), { recursive: true });
  fs.mkdirSync(path.join(H, 'work'), { recursive: true });
  fs.mkdirSync(path.join(H, 'proj', '.git'), { recursive: true });
  program(path.join(H, 'bin', 'git'));
  program(path.join(H, 'proj', 'bin', 'git'));
  const os2 = Object.assign({}, os, { homedir: () => H });
  const { programPath } = evalBlock((m) => (m === 'os' ? os2 : require(m)), process);
  const homeGit = path.join(H, 'bin', 'git');
  const underHome = programPath('git', path.join(H, 'work'), { PATH: path.join(H, 'bin') });
  const inHome = programPath('git', H, { PATH: path.join(H, 'bin') });
  const fromRoot = programPath('git', '/', { PATH: O });
  const project = programPath('git', path.join(H, 'proj'), { PATH: [path.join(H, 'proj', 'bin'), O].join(':') });
  return {
    ok: underHome === homeGit && inHome === homeGit && fromRoot === path.join(O, 'git') && project === path.join(O, 'git'),
    detail: JSON.stringify({ underHome, inHome, fromRoot, project }),
  };
});

if (POSIX) guarded('329: the lookup caches its answer per name, project and search path', () => {
  let calls = 0;
  const counted = {};
  for (const k of ['existsSync', 'statSync', 'accessSync', 'realpathSync']) counted[k] = (...a) => { calls++; return fs[k](...a); };
  counted.constants = fs.constants;
  const { programPath } = evalBlock((m) => (m === 'fs' ? counted : require(m)), process);
  const env = { PATH: [path.join(P, 'bin'), O].join(':') };
  const first = programPath('git', P, env);
  const afterFirst = calls;
  const again = programPath('git', P, env);
  const afterAgain = calls;
  programPath('git', P, { PATH: O });
  const otherPath = calls;
  programPath('git', LOOSE, env);
  const otherProject = calls;
  programPath('gh', P, env);
  const otherName = calls;
  return {
    ok: afterFirst > 0 && afterAgain === afterFirst && again === first && otherPath > afterAgain && otherProject > otherPath && otherName > otherProject,
    detail: JSON.stringify({ afterFirst, afterAgain, otherPath, otherProject, otherName, first, again }),
  };
});

// Windows, simulated: a file system of Windows paths, matched without letter
// case as Windows does, and a realpath that hands back what it is given, so
// the block's own case-blind comparison is what is tested. A relative path
// always "exists", so an entry the block failed to skip would be found.
guarded('329: on Windows the lookup strips quotes, tries .com before .exe and ignores letter case', () => {
  const w = path.win32;
  const tree = {};
  for (const [p, kind] of [
    ['D:\\Proj', 'dir'], ['D:\\Proj\\.git', 'dir'], ['D:\\Proj\\bin', 'dir'], ['D:\\Proj\\bin\\git.exe', 'file'],
    ['C:\\Tools', 'dir'], ['C:\\Tools\\git.com', 'file'], ['C:\\Tools\\git.exe', 'file'],
    ['C:\\Q R', 'dir'], ['C:\\Q R\\gh.exe', 'file'], ['C:\\Only', 'dir'], ['C:\\Only\\glab.exe', 'file'],
  ]) tree[p.toLowerCase()] = kind;
  const kindOf = (p) => (w.isAbsolute(p) ? tree[w.resolve(p).toLowerCase()] : 'file');
  const missing = (p) => Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' });
  const winFs = {
    existsSync: (p) => kindOf(p) !== undefined,
    statSync: (p) => { const k = kindOf(p); if (!k) throw missing(p); return { isFile: () => k === 'file', isDirectory: () => k === 'dir' }; },
    accessSync: (p) => { if (!kindOf(p)) throw missing(p); },
    realpathSync: (p) => { if (!kindOf(p)) throw missing(p); return p; },
    constants: { F_OK: 0, X_OK: 1 },
  };
  const winProcess = { platform: 'win32', env: {}, cwd: () => 'D:\\Proj' };
  const { programPath } = evalBlock((m) => (m === 'fs' ? winFs : require(m)), winProcess);
  const order = programPath('git', 'd:\\proj', { Path: 'd:\\PROJ\\bin;C:\\Tools' });
  const quoted = programPath('gh', 'D:\\Proj', { PATH: '"C:\\Q R";C:\\Tools' });
  const skipped = programPath('glab', 'D:\\Proj', { PATH: 'tools;C:only;;C:\\Only' });
  const own = programPath('git', 'D:\\Proj', { PATH: 'D:\\Proj\\bin' });
  return {
    ok: order === 'C:\\Tools\\git.com' && quoted === 'C:\\Q R\\gh.exe' && skipped === 'C:\\Only\\glab.exe' && own === null,
    detail: JSON.stringify({ order, quoted, skipped, own }),
  };
});

guarded('329: a program the lookup cannot find fails with ENOENT, as a bare start does', () => {
  const { spawnProgram, execProgram } = realBlock();
  const empty = tmpDir('git-path-empty-');
  const name = 'tk-no-such-program-329';
  const opts = { cwd: T, env: { PATH: empty }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const shape = (r) => JSON.stringify({
    keys: Object.keys(r), status: r.status, signal: r.signal, output: r.output, pid: r.pid,
    stdout: String(r.stdout), stderr: String(r.stderr),
    error: r.error && { message: r.error.message, code: r.error.code, errno: r.error.errno, syscall: r.error.syscall, path: r.error.path, spawnargs: r.error.spawnargs },
  });
  const ours = shape(spawnProgram(name, ['a'], opts));
  const node = shape(spawnSync(name, ['a'], opts));
  const thrown = (f) => { try { f(); return null; } catch (e) { return JSON.stringify({ message: e.message, code: e.code, self: e.error === e, status: e.status, keys: Object.keys(e) }); } };
  const oursThrown = thrown(() => execProgram(name, ['a'], opts));
  const nodeThrown = thrown(() => require('child_process').execFileSync(name, ['a'], opts));
  return { ok: ours === node && oursThrown !== null && oursThrown === nodeThrown, detail: 'spawn ' + ours + ' vs ' + node + '; exec ' + oursThrown + ' vs ' + nodeThrown };
});

// --- a planted git, end to end ----------------------------------------------
// A project holds bin/git and git at its root, each leaving a marker when it
// runs; a stand-in git outside the project, last on the search path, records
// each call and runs the real git. Two scripts that start git run from the
// project root: write-guard.js, which starts git while it loads, and
// session-start.js, which starts git at every session open (from a plugin
// folder of its own, since it acts only there). A control starts git by its
// bare name over the same search path and must reach a plant, so no search
// path here is one that could never fail.
if (POSIX) guarded('329: a git planted in the project never runs on macOS and Linux', () => {
  const { standinGit } = require('./standin-git.js');
  const project = tmpDir('git-path-planted-');
  const marker = path.join(T, 'planted-ran');
  const plant = '#!/bin/sh\necho ran >> \'' + marker + '\'\nexit 0\n';
  const init = spawnSync('git', ['init', '-q'], { cwd: project, encoding: 'utf8' });
  if (init.status !== 0) return { ok: false, detail: 'git init failed: ' + init.stderr };
  program(path.join(project, 'bin', 'git'), plant);
  program(path.join(project, 'git'), plant);
  const plugin = tmpDir('git-path-plugin-');
  fs.mkdirSync(path.join(plugin, 'scripts'));
  fs.mkdirSync(path.join(plugin, '.claude-plugin'));
  fs.writeFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), '{"name":"tk","version":"9.9.9"}\n');
  fs.copyFileSync(path.join(SCRIPTS_DIR, 'session-start.js'), path.join(plugin, 'scripts', 'session-start.js'));
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|CLAUDE_)/.test(k)) base[k] = v;
  const s = standinGit({});
  const problems = [];
  for (const [label, first] of [['the project bin first', path.join(project, 'bin')], ['a relative entry first', 'bin'], ['an empty entry first', '']]) {
    const env = Object.assign({}, base, { PATH: first + ':' + s.dir, CLAUDE_PROJECT_DIR: project });
    fs.rmSync(marker, { force: true });
    spawnSync('git', ['rev-parse'], { cwd: project, env, stdio: 'ignore' });
    if (!fs.existsSync(marker)) { problems.push(label + ': the control never reached a plant (broken setup)'); continue; }
    fs.rmSync(marker, { force: true });
    const runs = [
      ['write-guard.js', [path.join(SCRIPTS_DIR, 'write-guard.js'), 'drop', 'probe'], ''],
      ['session-start.js', [path.join(plugin, 'scripts', 'session-start.js')], '{"source":"startup"}'],
    ];
    for (const [name, args, input] of runs) {
      const before = s.calls().length;
      spawnSync(process.execPath, args, { cwd: project, env, input, encoding: 'utf8', timeout: 20000 });
      if (s.calls().length === before) problems.push(label + ': ' + name + ' started no git from outside the project');
    }
    if (fs.existsSync(marker)) problems.push(label + ': a planted git ran');
  }
  return { ok: problems.length === 0, detail: problems.join('; ') };
});

// --- the scripts that carry the block ---------------------------------------
console.log('the scripts');

const reference = blockOf(read(REFERENCE));
for (const name of CARRIERS) {
  const text = read(name);
  const block = blockOf(text);
  const starts = text === null ? [] : bareStarts(text);
  const why = text === null ? 'no such script'
    : block === null ? 'no lookup block'
    : reference === null ? 'no lookup block in ' + REFERENCE
    : block !== reference ? 'its block differs from the one in ' + REFERENCE
    : starts.length ? 'starts by a bare name at ' + starts.join(', ') : '';
  check('329: ' + name + ' finds its programs through the lookup block', why === '', why);
}

// merge-check.js picks the host program by whether gh or glab is installed.
// Its old test joined the bare name to each search path folder, which never
// finds gh.exe on Windows and reads folders inside the project.
{
  const text = read('merge-check.js');
  const onPath = text !== null && /function onPath\b/.test(text);
  const lookup = text !== null && /\['gh', 'glab'\]\.filter\([^\n]*\bprogramPath\(/.test(text);
  check('329: merge-check.js looks for gh and glab through the lookup, not by bare file name', !onPath && lookup,
    text === null ? 'no such script' : 'its own onPath: ' + onPath + '; gh and glab through programPath: ' + lookup);
}

// browse.js stops a dev server on Windows with taskkill, a Windows program that
// always sits in the system folder, so it is started by that full path rather
// than through a copy of the block.
{
  const text = read('browse.js');
  const bare = text === null ? [] : bareStarts(text);
  const system = text !== null && /\.join\(process\.env\.SystemRoot[^\n]*'System32', 'taskkill\.exe'\)/.test(text);
  check('329: browse.js starts taskkill by its Windows system path', text !== null && bare.length === 0 && system,
    text === null ? 'no such script' : 'bare starts: ' + (bare.join(', ') || 'none') + '; system path: ' + system);
}

// --- a program the lookup cannot find ---------------------------------------
console.log('a program the lookup cannot find');

// With neither gh nor glab to find, merge-check.js says neither is installed, as
// it did when none was on the search path, even with a gh planted inside the
// project on the search path. (The checks runner's and the upgrade's answers
// with no bash to find are cases in their own suites.)
if (POSIX) guarded('329: merge-check.js says neither gh nor glab is installed when the lookup finds neither', () => {
  const repo = tmpDir('git-path-merge-');
  const init = spawnSync('git', ['init', '-q'], { cwd: repo, encoding: 'utf8' });
  if (init.status !== 0) return { ok: false, detail: 'git init failed: ' + init.stderr };
  spawnSync('git', ['remote', 'add', 'origin', 'https://example.com/x/y.git'], { cwd: repo });
  const marker = path.join(T, 'planted-gh-ran');
  program(path.join(repo, 'tools', 'gh'), '#!/bin/sh\necho ran >> \'' + marker + '\'\nexit 0\n');
  const realGit = realBlock().programPath('git', T, process.env);
  if (realGit === null) return { ok: false, detail: 'no git on this machine' };
  const gitOnly = path.join(T, 'git-only');
  fs.mkdirSync(gitOnly, { recursive: true });
  if (!fs.existsSync(path.join(gitOnly, 'git'))) fs.symlinkSync(realGit, path.join(gitOnly, 'git'));
  const env = Object.assign({}, process.env, { PATH: [path.join(repo, 'tools'), gitOnly].join(':') });
  const r = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'merge-check.js'), '--pr', '7'], { cwd: repo, env, encoding: 'utf8', timeout: 20000 });
  const said = /neither gh nor glab is installed/.test(String(r.stdout) + String(r.stderr));
  return {
    ok: r.status === 2 && said && !fs.existsSync(marker),
    detail: 'exit ' + r.status + '; ' + String(r.stderr).trim().slice(0, 200) + (fs.existsSync(marker) ? '; the planted gh ran' : ''),
  };
});

// --- the whole folder --------------------------------------------------------
console.log('the whole folder');

// No script in the folder starts a program by a quoted bare name, the block's
// carriers and every other script alike, with no exceptions list.
{
  const found = [];
  for (const name of fs.readdirSync(SCRIPTS_DIR).filter((n) => n.endsWith('.js')).sort()) {
    for (const s of bareStarts(read(name))) found.push(name + ':' + s);
  }
  check('329: no script starts a program by a bare name', found.length === 0, found.join(', '));
}

// The block sits in exactly the 16 scripts named above, each copy the same.
{
  const carriers = fs.readdirSync(SCRIPTS_DIR).filter((n) => n.endsWith('.js') && blockOf(read(n)) !== null).sort();
  const differ = carriers.filter((n) => blockOf(read(n)) !== reference);
  const named = CARRIERS.slice().sort();
  check('329: the lookup block is byte-identical in all 16 scripts',
    CARRIERS.length === 16 && JSON.stringify(carriers) === JSON.stringify(named) && reference !== null && differ.length === 0,
    'named ' + CARRIERS.length + ', carrying ' + carriers.length + ' (' + carriers.join(', ') + '), differing: ' + (differ.join(', ') || 'none'));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
