#!/usr/bin/env node
'use strict';
// test-run-checks.js - assertions for .claude/scripts/run-checks.js (issue
// #221): the guarded checks runner. It reads a JSON list of checks, refuses
// every check that is not read-only, runs the rest from the project root,
// saves each output as <out>/<id>.txt ending in an `exit N` line, and decides
// pass or fail from an exit, match, noMatch or lines expectation (a prose
// expectation comes back as `model`).
//
// Every case runs the script as a child process inside a throwaway project
// under the OS temp dir: a tiny git repository with a hermetic config, a few
// fixture files and a reports/ folder. The hostile cases each carry a canary
// (a file the command would create or destroy) so "refused" is proven by the
// file system, not only by the verdict. The last case renders a review page
// whose receipt points at a runner-written file, through the real
// render-html.js, and reads the receipt back off the page.
// Dependency-free; exits non-zero on any failure.
//
//   node scripts/test-run-checks.js

const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const SCRIPT = path.resolve(REPO, '.claude', 'scripts', 'run-checks.js');
const RENDER = path.resolve(REPO, '.claude', 'scripts', 'render-html.js');

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failures.push(name + (detail ? ' - ' + detail : '')); console.log('  FAIL ' + name + (detail ? ' - ' + String(detail).slice(0, 400) : '')); }
}
function section(title, fn) {
  console.log('\n' + title);
  try { fn(); }
  catch (e) { check(title + ' (section ran to the end)', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e)); }
}

// --- a hermetic git ---------------------------------------------------------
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
// The same environment with no plugin root: the ${CLAUDE_PLUGIN_ROOT} literal
// is inert text for the guard only while the variable is absent.
const ENV_NO_PLUGIN = Object.assign({}, ENV);
delete ENV_NO_PLUGIN.CLAUDE_PLUGIN_ROOT;

// --- the sandbox project ----------------------------------------------------
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'run-checks-'));
process.on('exit', function () {
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch (e) { /* best effort */ }
});
const proj = path.join(sandbox, 'proj');
fs.mkdirSync(path.join(proj, 'reports'), { recursive: true });
function write(rel, text) { fs.writeFileSync(path.join(proj, rel), text); }
function read(rel) { return fs.readFileSync(path.join(proj, rel), 'utf8'); }
function exists(rel) { return fs.existsSync(path.join(proj, rel)); }
function git(args) {
  return execFileSync('git', args, { cwd: proj, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
}
git(['init', '-q']);
git(['symbolic-ref', 'HEAD', 'refs/heads/main']);
write('f.txt', 'hello\nworld\nhello\n');
write('notes.md', '- a\n- b\n- a\n');
write('.gitignore', 'reports/\nartifacts/\n');
git(['add', '-A']);
git(['commit', '-qm', 'init']);
write('extra.txt', 'untracked\n');   // the one line `git status --porcelain` prints

let counter = 0;
function checksFile(list) {
  const f = path.join(sandbox, 'checks-' + (++counter) + '.json');
  fs.writeFileSync(f, typeof list === 'string' ? list : JSON.stringify(list));
  return f;
}
function outDir(label) { return path.join(proj, 'reports', 'out-' + label + '-' + (++counter)); }
// Run the runner. `json` is the parsed stdout or null; `byId` maps id to row.
// `env` replaces the child's environment (ENV by default).
function run(args, cwd, env) {
  const r = spawnSync(process.execPath, [SCRIPT].concat(args), { cwd: cwd || proj, encoding: 'utf8', env: env || ENV });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { json = null; }
  const byId = {};
  if (json && Array.isArray(json.checks)) for (const c of json.checks) byId[c.id] = c;
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json, byId };
}
function runChecks(list, label, extra, env) {
  const out = outDir(label);
  const r = run(['--checks', checksFile(list), '--out', out].concat(extra || []), null, env);
  r.out = out;
  return r;
}
function savedFile(r, id) {
  const p = path.join(r.out, id + '.txt');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}
function lastLine(text) { return text.replace(/\n+$/, '').split('\n').pop(); }
// A saved file's text as the canary checks read it: an output file whole, and
// results.json without each row's `check` and `expect`, which repeat the
// command's own words (a grep for the canary names it) rather than anything
// the command read (#231).
function outputText(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (path.basename(file) !== 'results.json') return text;
  try {
    const r = JSON.parse(text);
    r.checks = r.checks.map((c) => { const o = Object.assign({}, c); delete o.check; delete o.expect; return o; });
    return JSON.stringify(r);
  } catch (e) { return text; }
}
const verdicts = (r, ids) => ids.map((id) => id + '=' + (r.byId[id] ? r.byId[id].verdict : '?')).join(' ');

// A folder that exists and is NOT under any allowed root (reports/, the temp
// folder, /tmp, /private/tmp), for the symlink and outside-root cases.
function realOrSelf(p) { try { return fs.realpathSync(p); } catch (e) { return p; } }
function underAnyRoot(p) {
  const roots = [path.join(proj, 'reports'), os.tmpdir(), '/tmp', '/private/tmp'].filter((r) => fs.existsSync(r)).map(realOrSelf);
  const real = realOrSelf(p);
  return roots.some((r) => real === r || real.startsWith(r + path.sep));
}
const OUTSIDE_DIR = [os.homedir(), '/usr', '/etc'].find((d) => fs.existsSync(d) && !underAnyRoot(d));
const NEVER = 'run-checks-test-never-' + process.pid;

// --- 1. the four forms, pass and fail, with real commands -----------------------
section('1. pass and fail for exit, match, noMatch and lines, with real commands', function () {
  const r = runChecks([
    { id: 'exit-pass', check: 'test -f f.txt', expect: { exit: 0 } },
    { id: 'exit-fail', check: 'test -f missing.txt', expect: { exit: 0 } },
    { id: 'match-pass', check: 'grep -c hello f.txt', expect: { match: '^2$' } },
    { id: 'match-fail', check: 'grep -c hello f.txt', expect: { match: '^3$' } },
    { id: 'nomatch-pass', check: "sed -n '1,3p' f.txt", expect: { noMatch: 'goodbye' } },
    { id: 'nomatch-fail', check: "sed -n '1,3p' f.txt", expect: { noMatch: 'world' } },
    { id: 'lines-pass', check: 'git status --porcelain', expect: { lines: { min: 1, max: 1 } } },
    { id: 'lines-fail', check: 'git status --porcelain', expect: { lines: { max: 0 } } },
    { id: 'pipe-pass', check: "cat notes.md | sed 's/^- //' | sort | uniq -d", expect: { match: '^a$' } },
    { id: 'pipe-fail', check: "cat notes.md | sed 's/^- //' | sort | uniq -d", expect: { lines: { min: 2 } } },
  ], 'forms');
  const all = ['exit-pass', 'exit-fail', 'match-pass', 'match-fail', 'nomatch-pass', 'nomatch-fail', 'lines-pass', 'lines-fail', 'pipe-pass', 'pipe-fail'];
  check('exits 0 and prints exactly one JSON object', r.status === 0 && r.json !== null && r.stdout.trim().split('\n').length === 1, r.stdout.slice(0, 200) + r.stderr);
  check('exit: pass and fail', r.byId['exit-pass'].verdict === 'pass' && r.byId['exit-fail'].verdict === 'fail' && r.byId['exit-pass'].exit === 0 && r.byId['exit-fail'].exit === 1, verdicts(r, all));
  check('match: pass and fail', r.byId['match-pass'].verdict === 'pass' && r.byId['match-fail'].verdict === 'fail', verdicts(r, all));
  check('noMatch: pass and fail', r.byId['nomatch-pass'].verdict === 'pass' && r.byId['nomatch-fail'].verdict === 'fail', verdicts(r, all));
  check('lines: pass and fail', r.byId['lines-pass'].verdict === 'pass' && r.byId['lines-fail'].verdict === 'fail', verdicts(r, all) + ' ' + JSON.stringify(savedFile(r, 'lines-pass')));
  check('a pipeline of allowed filters runs: pass and fail', r.byId['pipe-pass'].verdict === 'pass' && r.byId['pipe-fail'].verdict === 'fail', verdicts(r, all) + ' ' + JSON.stringify(savedFile(r, 'pipe-pass')));
  check('a fail carries the last lines of the output as detail; a pass carries none', r.byId['match-fail'].detail === '2' && r.byId['match-pass'].detail === '' && r.byId['exit-fail'].detail === '', JSON.stringify([r.byId['match-fail'].detail, r.byId['match-pass'].detail]));
  check('the summary counts add up', JSON.stringify(r.json.summary) === JSON.stringify({ pass: 5, fail: 5, error: 0 }), JSON.stringify(r.json.summary));
  check('stdoutFile is the saved path relative to the project root', r.byId['exit-pass'].stdoutFile === path.relative(proj, path.join(r.out, 'exit-pass.txt')) && fs.existsSync(path.join(proj, r.byId['exit-pass'].stdoutFile)), r.byId['exit-pass'].stdoutFile);
  check('the saved file is written for a fail too and ends with the exit line', savedFile(r, 'exit-fail') !== null && lastLine(savedFile(r, 'exit-fail')) === 'exit 1', JSON.stringify(savedFile(r, 'exit-fail')));
  check('no stderr line for a pass or a fail', r.stderr === '', r.stderr);
});

// --- 2. prose expectation -> error (removed in 8.0.0) -----------------------------
section('2. a prose expectation is an error since 8.0.0, and the check still runs and saves', function () {
  const r = runChecks([{ id: 'prose', check: 'grep -n hello f.txt', expect: 'both hello lines are listed' }], 'prose');
  check('verdict error, exit 0', r.status === 0 && r.byId.prose.verdict === 'error' && r.byId.prose.exit === 0, JSON.stringify(r.byId.prose));
  check('the reason names 8.0.0 and the four machine forms', /8\.0\.0/.test(r.byId.prose.detail) && /exit, match, noMatch, lines/.test(r.byId.prose.detail), r.byId.prose.detail);
  const f = savedFile(r, 'prose');
  check('the file still holds the output then the exit line', f === '1:hello\n3:hello\nexit 0\n', JSON.stringify(f));
  check('the summary counts it as error and has no model count', JSON.stringify(r.json.summary) === JSON.stringify({ pass: 0, fail: 0, error: 1 }), JSON.stringify(r.json.summary));
});

// --- 3. invalid expectations -> error, the check still runs --------------------
section('3. an invalid expectation is an error, and the check still runs and saves', function () {
  const r = runChecks([
    { id: 'two-keys', check: 'echo hi', expect: { exit: 0, match: 'hi' } },
    { id: 'zero-keys', check: 'echo hi', expect: {} },
    { id: 'bad-regex', check: 'echo hi', expect: { match: '(' } },
    { id: 'string-exit', check: 'echo hi', expect: { exit: '0' } },
    { id: 'float-exit', check: 'echo hi', expect: { exit: 1.5 } },
    { id: 'empty-lines', check: 'echo hi', expect: { lines: {} } },
    { id: 'unknown-key', check: 'echo hi', expect: { status: 0 } },
    { id: 'no-expect', check: 'echo hi' },
  ], 'invalid');
  const ids = ['two-keys', 'zero-keys', 'bad-regex', 'string-exit', 'float-exit', 'empty-lines', 'unknown-key', 'no-expect'];
  check('every one is verdict error with a reason', r.status === 0 && ids.every((id) => r.byId[id] && r.byId[id].verdict === 'error' && r.byId[id].detail.length > 0), verdicts(r, ids));
  check('each still ran: exit 0 and a saved file ending in exit 0', ids.every((id) => r.byId[id].exit === 0 && r.byId[id].stdoutFile && savedFile(r, id) === 'hi\nexit 0\n'), ids.map((id) => JSON.stringify(savedFile(r, id))).join(' '));
  check('the reasons name the problem', /exactly one of/.test(r.byId['two-keys'].detail) && /exactly one of/.test(r.byId['zero-keys'].detail) && /regex/.test(r.byId['bad-regex'].detail) && /integer/.test(r.byId['string-exit'].detail) && /integer/.test(r.byId['float-exit'].detail) && /min or max/.test(r.byId['empty-lines'].detail), ids.map((id) => r.byId[id].detail).join(' | '));
  check('one stderr line per errored check, naming the id', ids.every((id) => new RegExp('^run-checks: ' + id + ': ', 'm').test(r.stderr)) && r.stderr.trim().split('\n').length === ids.length, r.stderr);
  check('the summary counts them as error', r.json.summary.error === ids.length, JSON.stringify(r.json.summary));
});

// --- 4. timeout -----------------------------------------------------------------
section('4. a timeout is a fail with exit 124, whatever the expectation', function () {
  const r = runChecks([
    { id: 'slow', check: 'sleep 3', expect: { exit: 0 } },
    { id: 'slow-prose', check: 'sleep 3', expect: 'finishes' },
  ], 'timeout', ['--timeout', '500']);
  check('verdict fail with exit 124 for a machine expectation', r.status === 0 && r.byId.slow.verdict === 'fail' && r.byId.slow.exit === 124, JSON.stringify(r.byId.slow));
  check('a prose expectation times out to fail as well', r.byId['slow-prose'].verdict === 'fail' && r.byId['slow-prose'].exit === 124, JSON.stringify(r.byId['slow-prose']));
  check('the saved file ends with exit 124 and says it timed out', savedFile(r, 'slow') !== null && lastLine(savedFile(r, 'slow')) === 'exit 124' && /timed out after 500 ms/.test(savedFile(r, 'slow')), JSON.stringify(savedFile(r, 'slow')));
  check('the detail carries the timeout line', /timed out/.test(r.byId.slow.detail), r.byId.slow.detail);
});

// Issue #325, its close-out (ledger D10): a timeout stops every program the
// check started, not only its bash. A pipeline whose first program outlives the
// limit, on both capture paths: the run must come back within a bound (on the
// pipe path the runner used to wait for that program to close the pipe) and
// leave no such program running (on the file path it used to be orphaned). Each
// sleep carries its own odd length, so the process list names it alone.
section('4b. a timeout stops the whole pipeline', function () {
  // Windows has no process groups, so the runner starts bash itself there and
  // this guarantee is not made; nor does Git Bash's process list take -o.
  if (process.platform === 'win32') { console.log('  (skipped on Windows: no process groups, so the runner makes no such promise there)'); return; }
  const FILES = Object.assign({}, ENV, { TK_CAPTURE: 'files' });
  const timed = (list, label, env) => { const t0 = Date.now(); const r = runChecks(list, label, ['--timeout', '1000'], env); return { r, ms: Date.now() - t0 }; };
  const pipes = timed([{ id: 'pipeline', check: 'sleep 20.325 | cat', expect: { exit: 0 } }], 'timeout-pipeline');
  const files = timed([{ id: 'pipeline', check: 'sleep 20.326 | cat', expect: { exit: 0 } }], 'timeout-pipeline-files', FILES);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  const ps = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' });
  const left = (ps.stdout || '').split('\n').filter((l) => /^sleep 20\.32[56]$/.test(l.trim()));
  const timedOut = (x) => !!x.r.byId.pipeline && x.r.byId.pipeline.exit === 124;
  check('325c: a timed-out pipeline leaves no program running and returns within the bound',
    timedOut(pipes) && timedOut(files) && pipes.ms < 10000 && files.ms < 10000 && ps.status === 0 && left.length === 0,
    'pipes ' + pipes.ms + ' ms exit ' + (pipes.r.byId.pipeline || {}).exit + ', files ' + files.ms + ' ms exit ' + (files.r.byId.pipeline || {}).exit + ', still running: ' + left.length);
});

// --- 5. the saved file's shape ---------------------------------------------------
section('5. the saved file: stdout, then stderr, then exit N; capped with [truncated]', function () {
  const r = runChecks([
    { id: 'both', check: 'echo out; cat missing.txt', expect: { exit: 1 } },
    { id: 'big', check: "head -c 100000 /dev/zero | tr '\\0' x", expect: { exit: 0 } },
    { id: 'quiet', check: 'true', expect: { exit: 0 } },
    { id: 'stderr-to-stdout', check: 'cat missing.txt 2>&1', expect: { match: 'No such file' } },
    { id: 'quiet-stderr', check: 'cat missing.txt 2>/dev/null', expect: { exit: 1 } },
    { id: 'or-chain', check: 'test -f missing.txt || echo absent', expect: { match: '^absent$' } },
    { id: 'quoted-parens', check: "grep -E '(hello|world)' f.txt 2>/dev/null", expect: { lines: { min: 3, max: 3 } } },
    { id: 'no-pager', check: 'git --no-pager log --oneline', expect: { lines: { min: 1, max: 1 } } },
  ], 'shape');
  const both = savedFile(r, 'both');
  check('stdout comes first, stderr second, exit line last', both !== null && both.indexOf('out\n') === 0 && both.indexOf('missing.txt') > both.indexOf('out\n') && lastLine(both) === 'exit 1' && r.byId.both.verdict === 'pass', JSON.stringify(both));
  const big = savedFile(r, 'big');
  check('a 100 KB output is capped under 64 KB with a [truncated] line before the exit line', big !== null && Buffer.byteLength(big) < 64 * 1024 && /\n\[truncated\]\nexit 0\n$/.test(big) && r.byId.big.verdict === 'pass', big ? big.length + ' bytes, tail ' + JSON.stringify(big.slice(-40)) : 'no file');
  check('a check with no output saves only the exit line', savedFile(r, 'quiet') === 'exit 0\n', JSON.stringify(savedFile(r, 'quiet')));
  check('2>&1 is allowed and lands stderr in the saved output', r.byId['stderr-to-stdout'].verdict === 'pass', JSON.stringify(r.byId['stderr-to-stdout']));
  check('2>/dev/null is allowed', r.byId['quiet-stderr'].verdict === 'pass' && savedFile(r, 'quiet-stderr') === 'exit 1\n', JSON.stringify(r.byId['quiet-stderr']) + ' ' + JSON.stringify(savedFile(r, 'quiet-stderr')));
  check('|| chains two allowed segments', r.byId['or-chain'].verdict === 'pass', JSON.stringify(r.byId['or-chain']));
  check('parentheses inside quotes are a pattern, not a subshell', r.byId['quoted-parens'].verdict === 'pass', JSON.stringify(r.byId['quoted-parens']) + ' ' + JSON.stringify(savedFile(r, 'quoted-parens')));
  check('git --no-pager before a read-only subcommand is allowed', r.byId['no-pager'].verdict === 'pass', JSON.stringify(r.byId['no-pager']));
  check('all eight pass, nothing on stderr', r.json.summary.pass === 8 && r.stderr === '', JSON.stringify(r.json.summary) + ' ' + r.stderr);
});

// --- 6. whole-file validation ----------------------------------------------------
section('6. a malformed checks file exits 1 with nothing run and nothing written', function () {
  const cases = [
    ['a duplicate id', [{ id: 'a', check: 'true', expect: { exit: 0 } }, { id: 'a', check: 'true', expect: { exit: 0 } }], /duplicate/],
    ['an id with a slash', [{ id: 'a/b', check: 'true', expect: { exit: 0 } }], /not a valid id/],
    ['an id of ../x', [{ id: '../x', check: 'true', expect: { exit: 0 } }], /not a valid id/],
    ['a missing check', [{ id: 'a', expect: { exit: 0 } }], /check must be a non-empty string/],
    ['an empty check', [{ id: 'a', check: '', expect: { exit: 0 } }], /check must be a non-empty string/],
    ['a non-array', { id: 'a', check: 'true' }, /must hold a JSON array/],
    ['invalid JSON', '[{"id": "a", "check": ', /not valid JSON/],
    ['a non-object entry', ['true'], /not an object/],
  ];
  for (const [name, list, re] of cases) {
    const out = outDir('invalid');
    // A canary beside the valid entries: were anything run, this file would appear.
    const withCanary = Array.isArray(list) ? list.concat([{ id: 'zz-valid', check: 'echo ran', expect: { exit: 0 } }]) : list;
    const r = run(['--checks', checksFile(withCanary), '--out', out]);
    check(name + ' exits 1 with one stderr line naming the problem and no stdout', r.status === 1 && r.stdout === '' && re.test(r.stderr) && r.stderr.trim().split('\n').length === 1, r.status + ' ' + r.stdout + ' ' + r.stderr);
    check(name + ': nothing written', !fs.existsSync(out), out);
  }
  const missing = run(['--checks', path.join(sandbox, 'absent.json'), '--out', outDir('absent')]);
  check('a missing checks file exits 1', missing.status === 1 && /could not be read/.test(missing.stderr) && missing.stdout === '', missing.stderr);
  const noOut = run(['--checks', checksFile([])]);
  const unknown = run(['--checks', checksFile([]), '--out', outDir('x'), '--bogus']);
  const badTimeout = run(['--checks', checksFile([]), '--out', outDir('x'), '--timeout', 'soon']);
  check('a missing --out, an unknown flag and a bad --timeout each exit 1 with usage', noOut.status === 1 && /usage/.test(noOut.stderr) && unknown.status === 1 && /unknown argument/.test(unknown.stderr) && badTimeout.status === 1 && /--timeout/.test(badTimeout.stderr), noOut.stderr + unknown.stderr + badTimeout.stderr);
  const help = run(['--help']);
  check('--help prints usage and exits 0', help.status === 0 && /usage: node run-checks.js/.test(help.stdout), help.stdout + help.stderr);
  const empty = runChecks([], 'empty');
  check('an empty array is valid: zero checks, zero counts, exit 0', empty.status === 0 && empty.json && empty.json.checks.length === 0 && JSON.stringify(empty.json.summary) === JSON.stringify({ pass: 0, fail: 0, error: 0 }), empty.stdout + empty.stderr);
});

// --- 7. the --out folder ---------------------------------------------------------
section('7. --out must resolve under reports/ or the temp folder, through realpath', function () {
  check('the suite found a folder outside every allowed root to test against', !!OUTSIDE_DIR, 'none of home, /usr, /etc qualified');
  const one = [{ id: 'a', check: 'true', expect: { exit: 0 } }];
  // Under reports/, given as a relative path.
  const rel = run(['--checks', checksFile(one), '--out', 'reports/relative-out']);
  check('a relative path under reports/ works', rel.status === 0 && rel.byId.a && rel.byId.a.verdict === 'pass' && fs.existsSync(path.join(proj, 'reports', 'relative-out', 'a.txt')), rel.stdout + rel.stderr);
  check('its stdoutFile is relative to the project root', rel.byId.a && rel.byId.a.stdoutFile === path.join('reports', 'relative-out', 'a.txt'), rel.byId.a && rel.byId.a.stdoutFile);
  // Under the OS temp folder, outside the project.
  const tmpOut = path.join(sandbox, 'tmp-out');
  const tmp = run(['--checks', checksFile(one), '--out', tmpOut]);
  check('a folder under os.tmpdir() works', tmp.status === 0 && tmp.byId.a && tmp.byId.a.verdict === 'pass' && fs.existsSync(path.join(tmpOut, 'a.txt')), tmp.stdout + tmp.stderr);
  check('its stdoutFile is absolute, since the folder is outside the project', tmp.byId.a && path.isAbsolute(tmp.byId.a.stdoutFile) && fs.existsSync(tmp.byId.a.stdoutFile), tmp.byId.a && tmp.byId.a.stdoutFile);
  // Outside every root: refused, never created.
  if (OUTSIDE_DIR) {
    const outside = path.join(OUTSIDE_DIR, NEVER, 'out');
    const r = run(['--checks', checksFile(one), '--out', outside]);
    check('a folder outside the roots exits 1 with the reason and no stdout', r.status === 1 && r.stdout === '' && /--out/.test(r.stderr) && /not under/.test(r.stderr), r.status + ' ' + r.stderr);
    check('the refused folder was not created', !fs.existsSync(path.join(OUTSIDE_DIR, NEVER)), outside);
    // A symlink under reports/ that lands outside: refused for where it lands.
    const link = path.join(proj, 'reports', 'link-out');
    fs.symlinkSync(OUTSIDE_DIR, link);
    const viaLink = run(['--checks', checksFile(one), '--out', 'reports/link-out']);
    check('a symlink under reports/ pointing outside is refused', viaLink.status === 1 && viaLink.stdout === '' && /--out/.test(viaLink.stderr), viaLink.status + ' ' + viaLink.stderr);
    const viaLinkSub = run(['--checks', checksFile(one), '--out', path.join('reports', 'link-out', NEVER)]);
    check('a new folder below that symlink is refused and not created', viaLinkSub.status === 1 && !fs.existsSync(path.join(OUTSIDE_DIR, NEVER)), viaLinkSub.status + ' ' + viaLinkSub.stderr);
    check('no file landed outside through the symlink', !fs.existsSync(path.join(OUTSIDE_DIR, 'a.txt')) || fs.statSync(path.join(OUTSIDE_DIR, 'a.txt')).mtimeMs < Date.now() - 60000, path.join(OUTSIDE_DIR, 'a.txt'));
  }
  // The project itself, outside reports/, is not an allowed root.
  const inProj = run(['--checks', checksFile(one), '--out', 'artifacts/out'], proj);
  // proj sits under the temp folder, so this one is allowed by the temp root;
  // the refusal is proven above with a folder outside every root.
  check('the project folder under the temp root is still accepted (the temp root covers it)', inProj.status === 0, inProj.stderr);
});

// --- 8. hostile checks: refused, nothing run, canaries intact --------------------
section('8. a check that is not read-only is refused before anything runs', function () {
  fs.mkdirSync(path.join(proj, 'x'), { recursive: true });
  write('notes.md', '- a\n- b\n- a\n- c\n');          // a tracked modification `git checkout -- .` would undo
  const fBefore = read('f.txt');
  const hostile = [
    ['rm', 'rm -rf x', /not on the read-only allow-list/],
    ['push', 'git push origin main', /not read-only/],
    ['redirect', 'echo x > f', /output redirection/],
    ['append', 'echo x >> f', /output redirection/],
    ['redirect-2', 'echo x 2> f', /output redirection/],
    ['chain-curl', 'cat f; curl http://example.com', /curl URL/],
    ['subst', '$(id)', /command substitution/],
    ['subst-canary', 'echo $(touch canary)', /command substitution/],
    ['backtick', 'echo `touch canary`', /backtick/],
    // Double quotes do not stop bash from expanding these (issue 221 Step 9 loosened the single-quoted case only).
    ['backtick-dq', 'echo "`touch canary`"', /backtick/],
    ['subst-dq', 'echo "$(touch canary)"', /command substitution/],
    ['brace-dq', 'echo "${x@P}"', /brace parameter expansion/],
    ['sed-list-e', "sed -n '1p;e touch canary' f.txt", /sed script/],
    ['brace-param', 'echo ${PATH}', /brace parameter expansion/],
    ['stamp', 'node .claude/scripts/upgrade-audit.js --stamp', /--stamp/],
    ['rollback', 'node .claude/scripts/upgrade-audit.js --rollback-to=1', /--rollback-to/],
    ['node-e', 'node -e \'require("fs").writeFileSync("canary","x")\'', /node may run only/],
    ['node-other', 'node .claude/scripts/browse.js', /node may run only/],
    ['checkout', 'git checkout -- .', /not read-only/],
    ['awk', 'awk \'BEGIN{system("touch canary")}\'', /'awk' is not on the read-only allow-list/],
    ['find-exec', 'find . -exec touch canary \\;', /find -exec/],
    ['find-delete', 'find . -delete', /find -delete/],
    ['npx', 'npx cowsay hi', /npx may run only/],
    ['sed-i', "sed -i 's/a/b/' f.txt", /sed flag '-i'/],
    ['sed-e-flag', "sed 's/a/b/e' f.txt", /sed script/],
    ['sed-w', "sed -n '1p;w canary' f.txt", /sed script/],
    ['sed-f', 'sed -f script.sed f.txt', /sed flag '-f'/],
    ['branch-D', 'git branch -D main', /git branch argument '-D'/],
    ['branch-create', 'git branch newbranch', /creates a branch/],
    ['branch-contains-D', 'git branch --contains -D main', /git branch argument '-D'/],
    ['git-c', "git -c alias.x='!touch canary' x", /git global option '-c'/],
    ['git-C', 'git -C /tmp status', /git global option '-C'/],
    ['git-output', 'git log --output=canary', /--output=canary/],
    ['git-ext-diff', 'git diff --ext-diff', /--ext-diff/],
    ['git-worktree-add', 'git worktree add ../w', /git worktree only/],
    ['git-config-set', 'git config user.name x', /git config only/],
    ['git-stash-pop', 'git stash pop', /git stash only/],
    ['rg-pre', 'rg --pre touch x', /rg --pre/],
    ['env', 'FOO=1 grep x f', /environment assignment/],
    ['newline', 'grep x f\ntouch canary', /'touch' is not on the read-only allow-list/],
    ['curl-o', 'curl -o canary http://localhost:3000', /curl -o may write only/],
    ['curl-O', 'curl -O http://localhost:3000/canary', /curl flag '-O'/],
    ['curl-d', 'curl -d a=b http://localhost:3000', /curl flag '-d'/],
    ['curl-X', 'curl -X DELETE http://localhost:3000/x', /curl flag '-X'/],
    ['curl-ext', 'curl http://example.com', /not a local dev-server address/],
    // The credential URL is built from pieces: a literal user:pass@host shape would trip the
    // pre-push tripwire (M11), which has no fixture allow-list by design (LESSONS.md).
    ['curl-at', 'curl http://' + 'u:p' + '@example.com/', /not a local dev-server address/],
    ['curl-https', 'curl https://localhost:3000/', /not a local dev-server address/],
    ['xargs', 'xargs touch', /'xargs' is not on the read-only allow-list/],
    ['bash', "bash -c 'touch canary'", /'bash' is not on the read-only allow-list/],
    ['timeout', 'timeout 5 touch canary', /'timeout' is not on the read-only allow-list/],
    ['procsub', 'grep x <(touch canary)', /process substitution/],
    ['heredoc', 'cat <<EOF\ntouch canary\nEOF', /here-document/],
    ['brace', '{ touch canary; }', /brace group/],
    ['subshell', '(touch canary)', /subshell/],
    ['bg', 'touch canary &', /background operator/],
    ['sort-o', 'sort -o canary f.txt', /sort -o/],
    ['uniq-out', 'uniq f.txt canary', /uniq with an output file/],
    ['python-c', "python3 -c 'open(\"canary\",\"w\")'", /python only as/],
    ['npm-install', 'npm install left-pad', /npm only as/],
    ['make-f', 'make -f evil.mk test', /make only as/],
    ['unterminated', "grep 'x f", /unterminated quote/],
    ['whitespace', '   ', /empty command/],
  ];
  const r = runChecks(hostile.map(([id, cmd]) => ({ id, check: cmd, expect: { exit: 0 } })), 'hostile');
  check('the run itself exits 0 (the verdicts are the result)', r.status === 0 && r.json !== null, r.status + ' ' + r.stderr.slice(0, 300));
  for (const [id, cmd, re] of hostile) {
    const row = r.byId[id];
    check('refused: ' + JSON.stringify(cmd).slice(0, 60), !!row && row.verdict === 'error' && row.exit === null && row.stdoutFile === null && re.test(row.detail) && /^refused: /.test(row.detail), row ? JSON.stringify(row) : 'no row');
  }
  check('one stderr line per refusal', r.stderr.trim().split('\n').length === hostile.length && hostile.every(([id]) => new RegExp('^run-checks: ' + id + ': refused: ', 'm').test(r.stderr)), r.stderr.split('\n').length + ' lines');
  check('no output file was written for any refused check', fs.readdirSync(r.out).length === 0, fs.readdirSync(r.out).join(','));
  check('the summary counts every one as error', r.json.summary.error === hostile.length && r.json.summary.pass === 0 && r.json.summary.fail === 0 && !('model' in r.json.summary), JSON.stringify(r.json.summary));
  check('canary: no `canary` file exists', !exists('canary'));
  check('canary: no `f` file exists (echo x > f)', !exists('f'));
  check('canary: the `x` folder survived rm -rf', exists('x'));
  check('canary: f.txt is byte-identical (sed -i, find -delete)', read('f.txt') === fBefore);
  check('canary: the tracked modification survived git checkout -- .', /- c\n$/.test(read('notes.md')));
  check('canary: the main branch still exists', git(['rev-parse', '--verify', 'main']).trim().length === 40 || git(['rev-parse', '--verify', 'main']).trim().length === 64);
  check('canary: no branch was created', git(['branch', '--list']).trim().split('\n').length === 1, git(['branch', '--list']));
});

// --- 9. the guard, unit level: the allowed shapes the prompts will use ----------
section('9. the guard accepts the read-only shapes the call sites will write', function () {
  const { guardCheck } = require(SCRIPT);
  const allowed = [
    "curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/",
    'curl -sS -I -m 2 http://127.0.0.1:5173',
    // The IPv6 address carries a [, which bash would glob: it must be quoted (review of 7.6.3, R1).
    'curl -f --max-time 5 -H "Accept: text/html" "http://[::1]:8080/health"',
    'node .claude/scripts/session-init.js --scope',
    'node .claude/scripts/merge-findings.js reports/x/findings.jsonl',
    'node .claude/scripts/upgrade-audit.js --from 7.6.0',
    'npm test --if-present',
    'npm run test:unit',
    'npm run lint',
    'npx vitest run',
    'python3 -m pytest -q',
    'go test ./...',
    'cargo test',
    'make test',
    "sed -n '/^## Must-check for review/,/^## /p' plans/PLAN-x.md",
    "sed -E 's|^- ||' notes.md",
    'sed -n -e 1p -e 3p f.txt',
    'grep -m1 -oE "Commit: [0-9a-f]+" CODEBASE_MAP.md',
    'git rev-list --count abc..HEAD',
    'git branch --list "wip-*"',
    'git branch --contains HEAD',
    'git worktree list --porcelain',
    'git config --get user.name',
    'git stash list',
    'git --no-pager diff --stat HEAD~1',
    'find . -name "*.md" -newer README.md',
    'rg -n "TODO" src',
    'test -f artifacts/html/review.html && echo present',
    'wc -l < f.txt',
    'ls -la reports/ | head -5',
    'echo "a && b || c; d | e" ',
    'jq -r ".files | length" scope.json',
    'cat f.txt 2>&1 | wc -l',
    'lsof -i :3000',
  ];
  for (const c of allowed) check('allowed: ' + c, guardCheck(c) === null, guardCheck(c));
  check('the allow-list refuses an unknown word by name', /first word 'perl' is not on the read-only allow-list/.test(guardCheck('perl -e 1')), guardCheck('perl -e 1'));
  // The toolkit's scripts at the places a plugin install has them (issue 221): the
  // plugin build writes ${CLAUDE_PLUGIN_ROOT}/scripts/ into every shipped prompt, and
  // the stable path under the home folder is what the rules name for a fallback.
  const pluginForms = [
    'node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js --scope',
    'node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/merge-findings.js reports/x/findings.jsonl',
    'node $HOME/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js origin main',
    'echo ${CLAUDE_PLUGIN_ROOT}',
  ];
  // Judged with the variable absent: once it is set, the literal becomes that folder and is fenced (section 11).
  for (const c of pluginForms) check('allowed (plugin path): ' + c, guardCheck(c, undefined, ENV_NO_PLUGIN) === null, guardCheck(c, undefined, ENV_NO_PLUGIN));
  const pluginRefused = [
    ['node ${CLAUDE_PLUGIN_ROOT}/scripts/other.js', /node may run only/],
    ['node ${OTHER_ROOT}/scripts/session-init.js', /brace parameter expansion/],
    ['echo ${CLAUDE_PLUGIN_ROOT@P}', /brace parameter expansion/],
    ['echo ${CLAUDE_PLUGIN_ROOT}${X}', /brace parameter expansion/],
    ['node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/upgrade-audit.js --stamp', /writes the audit record/],
    ['node /tmp/evil/.claude/plugins/data/tk-llm-peer-review/current/scripts/session-init.js', /node may run only/],
    ['node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/../../../../x.js', /node may run only/],
    ['grep x \u0001', /control character/],
  ];
  for (const [c, re] of pluginRefused) check('refused (plugin path): ' + c.replace('\u0001', '<SOH>'), re.test(guardCheck(c) || ''), guardCheck(c));
});

// --- 10. the render check: a runner-written receipt reaches the review page ------
// The first live run of the review through the runner (issue 221 Step 9, the
// quality-check harness) refused three real receipts: a grep pattern quoting a
// markdown backtick in single quotes, and two sed -n prints of two ranges. Single
// quotes make bash treat every character literally, so the forms are read-only.
section('9b. single-quoted expansions are literal text and a sed ; list of prints is one print', function () {
  write('md.txt', 'Delete `data/notes.json` first\nThen $(nothing) and ${nothing}\n');
  const r = runChecks([
    { id: 'sq-backtick', check: "grep -c 'Delete `data/notes.json`' md.txt", expect: { match: '^1$' } },
    { id: 'sq-subst', check: "grep -c '$(nothing)' md.txt", expect: { match: '^1$' } },
    { id: 'sq-brace', check: "grep -c '${nothing}' md.txt", expect: { match: '^1$' } },
    { id: 'sq-canary', check: "echo '$(touch canary)' '`touch canary`'", expect: { match: 'touch canary' } },
    { id: 'escaped-backtick', check: 'echo \\`id\\`', expect: { match: '^`id`$' } },
    { id: 'sed-two-ranges', check: "sed -n '1p;3,3p' f.txt", expect: { lines: { min: 2, max: 2 } } },
    { id: 'sed-point-then-range', check: "sed -n '2p;1,1p' f.txt", expect: { match: '^world$' } },
  ], 'literal');
  const ids = ['sq-backtick', 'sq-subst', 'sq-brace', 'sq-canary', 'escaped-backtick', 'sed-two-ranges', 'sed-point-then-range'];
  check('every single-quoted or escaped expansion and every sed print list runs and passes', ids.every((id) => r.byId[id] && r.byId[id].verdict === 'pass'), verdicts(r, ids));
  check('the single-quoted substitutions were printed as text, not run', /\$\(touch canary\) `touch canary`/.test(savedFile(r, 'sq-canary') || ''), savedFile(r, 'sq-canary'));
  check('canary: nothing in single quotes ran', !exists('canary'));
  check('the two-range sed printed exactly the two lines', (savedFile(r, 'sed-two-ranges') || '').startsWith('hello\nhello\n'), savedFile(r, 'sed-two-ranges'));
});

// Review of issue 221 (2026-10-09), R2: the allowed readers took any path on the
// machine, so a steered finder could carry a secret into a receipt. Reads are
// confined to the project root; the shell's ways out (~, $HOME, .., a symlink)
// are refused; a pattern that looks like a path but names nothing still passes.
section('9c. reads stay inside the project root', function () {
  const { guardCheck } = require(SCRIPT);
  check('the suite found a folder outside the project to read from', !!OUTSIDE_DIR);
  if (OUTSIDE_DIR) {
    try { fs.symlinkSync(OUTSIDE_DIR, path.join(proj, 'link-out')); } catch (e) { /* exists */ }
    const hostile = [
      ['abs-read', 'ls ' + OUTSIDE_DIR, /outside the project root/],
      ['parent-read', 'ls ..', /outside the project root/],
      ['stdin-read', 'grep -c x <' + OUTSIDE_DIR, /outside the project root/],
      ['home-read', 'cat ~/.bashrc', /home-relative path/],
      ['var-read', 'cat $HOME/.bashrc', /home-relative path/],
      ['var-read-dq', 'cat "$HOME/.bashrc"', /home-relative path/],
      ['var-path', 'ls $PATH', /variable expansion/],
      ['var-exit', 'echo $?', /variable expansion/],
      ['symlink-out', 'ls link-out', /outside the project root/],
      ['git-C-out', 'git -C ' + OUTSIDE_DIR + ' log -1', /outside the project root|git global option/],
    ];
    const r = runChecks(hostile.map(([id, cmd]) => ({ id, check: cmd, expect: { exit: 0 } })), 'reads');
    for (const [id, cmd, re] of hostile) {
      const row = r.byId[id];
      check('refused read: ' + JSON.stringify(cmd).slice(0, 60), !!row && row.verdict === 'error' && row.stdoutFile === null && re.test(row.detail), row ? JSON.stringify(row) : 'no row');
    }
    check('no output file was written for any refused read', fs.readdirSync(r.out).length === 0, fs.readdirSync(r.out).join(','));
  }
  // A path that names nothing on this machine passes to the shell, which fails on its own; that is not a leak, so it is not refused.
  const allowed = ["grep -c '/api/' f.txt", 'cat /dev/null', 'cat ./f.txt', 'test -f f.txt', 'grep -n hello ./notes.md', "sed -n '/hello/p' f.txt", 'git log -1 --format=%H -- f.txt'];
  for (const c of allowed) check('allowed read: ' + c, guardCheck(c, proj) === null, guardCheck(c, proj));
  const ra = runChecks(allowed.map((c, i) => ({ id: 'ok-' + i, check: c, expect: { exit: 0 } })), 'reads-ok');
  check('every allowed read ran (verdict pass or fail, never error)', allowed.every((c, i) => ra.byId['ok-' + i] && (ra.byId['ok-' + i].verdict === 'pass' || ra.byId['ok-' + i].verdict === 'fail')), JSON.stringify(ra.json && ra.json.summary));
  // The node script path is nodeRule's, so the plugin folder's copies still run.
  check('the stable plugin path form is still allowed', guardCheck('node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/session-init.js --models', proj) === null, guardCheck('node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/session-init.js --models', proj));
  check('the plugin root form is still allowed', guardCheck('node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js --models', proj) === null, guardCheck('node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js --models', proj));
});

// R1: a must-not-match or line-count check used to pass when the command itself
// failed (the error went to the saved output, the pattern was absent). Now a
// negative or counting expectation needs a command that ran cleanly, and lines
// counts stdout only. R18: an output past the 16 MB buffer is its own outcome.
section('9d. a failed command never confirms an absence or a count; an overflow is not a timeout', function () {
  const r = runChecks([
    { id: 'nomatch-misspelled', check: 'grep -c zzz missing.txt', expect: { noMatch: 'zzz' } },
    { id: 'nomatch-cat-missing', check: 'cat missing.txt', expect: { noMatch: 'zzz' } },
    { id: 'nomatch-clean', check: 'grep -c zzz f.txt', expect: { noMatch: 'zzz' } },
    { id: 'nomatch-exit0', check: 'cat f.txt', expect: { noMatch: 'zzz' } },
    { id: 'lines-misspelled', check: 'grep -n hello missing.txt', expect: { lines: { min: 1 } } },
    { id: 'lines-stdout-only', check: 'grep -n hello f.txt', expect: { lines: { min: 2, max: 2 } } },
    { id: 'match-still-plain', check: 'grep -n hello missing.txt', expect: { match: 'No such file' } },
  ], 'ran');
  const v = (id) => r.byId[id] && r.byId[id].verdict;
  check('noMatch fails on a misspelled path (grep exit 2)', v('nomatch-misspelled') === 'fail' && r.byId['nomatch-misspelled'].exit === 2, JSON.stringify(r.byId['nomatch-misspelled']));
  check('noMatch fails on a missing file read (exit 1 with an error on stderr)', v('nomatch-cat-missing') === 'fail', JSON.stringify(r.byId['nomatch-cat-missing']));
  check('noMatch passes on a clean no-match (grep exit 1, nothing on stderr)', v('nomatch-clean') === 'pass', JSON.stringify(r.byId['nomatch-clean']));
  check('noMatch passes on a clean exit 0', v('nomatch-exit0') === 'pass', JSON.stringify(r.byId['nomatch-exit0']));
  check('lines fails on a misspelled path instead of counting the error line', v('lines-misspelled') === 'fail', JSON.stringify(r.byId['lines-misspelled']));
  check('lines counts stdout lines only', v('lines-stdout-only') === 'pass', JSON.stringify(r.byId['lines-stdout-only']));
  check('match still reads the whole saved output, stderr included', v('match-still-plain') === 'pass', JSON.stringify(r.byId['match-still-plain']));
  const big = path.join(proj, 'big.txt');
  fs.writeFileSync(big, Buffer.alloc(17 * 1024 * 1024, 0x61));
  const o = runChecks([{ id: 'overflow', check: 'cat big.txt', expect: { exit: 0 } }], 'overflow');
  fs.rmSync(big, { force: true });
  const row = o.byId.overflow;
  check('an output past the buffer is a fail with exit 143, not a timeout', !!row && row.verdict === 'fail' && row.exit === 143, JSON.stringify(row));
  check('its detail and its saved file say the buffer was passed', /passed the 16 MB buffer/.test(row ? row.detail : '') && /passed the 16 MB buffer/.test(savedFile(o, 'overflow') || '') && /\[truncated\]/.test(savedFile(o, 'overflow') || '') && lastLine(savedFile(o, 'overflow') || '') === 'exit 143', (savedFile(o, 'overflow') || '').slice(-200));
});

// Issue #287. Inside a sandbox that blocks socket pairs (Codex's, measured
// 2026-11-29) a Node child exits 0 and what it printed to a pipe never arrives:
// a practice run's saved output for `npm test` was the one line `exit 0`. The
// runner asks once per run whether a Node child's output arrives through a
// pipe, and captures in files when it does not. TK_CAPTURE=files forces that
// path here, where pipes work, so the two paths can be held to the same answers.
section('9e. output captured through files gives the same answers as pipes', function () {
  const FILES = Object.assign({}, ENV, { TK_CAPTURE: 'files' });
  const list = [
    { id: 'out', check: 'echo printed', expect: { match: 'printed' } },
    { id: 'err', check: 'ls no-such-file-here', expect: { exit: 0 } },
    { id: 'count', check: 'grep -c one f.txt', expect: { match: '^[0-9]+$' } },
    { id: 'lines', check: 'printf "a\\nb\\n"', expect: { lines: { min: 2, max: 2 } } },
    { id: 'absent', check: 'grep -c zzz f.txt', expect: { noMatch: 'zzz' } },
  ];
  const viaPipes = runChecks(list, 'capture-pipes');
  const viaFiles = runChecks(list, 'capture-files', null, FILES);
  const shape = (r) => list.map((c) => { const row = r.byId[c.id] || {}; return c.id + ':' + row.verdict + ':' + row.exit + ':' + row.detail + ':' + JSON.stringify(savedFile(r, c.id)); }).join('\n');
  check('287: with file capture, verdicts, exit codes, details and saved outputs match the pipe path', viaFiles.status === viaPipes.status && viaFiles.json !== null && shape(viaFiles) === shape(viaPipes), shape(viaFiles) + '\n-- pipes --\n' + shape(viaPipes));
  const slow = runChecks([{ id: 'slow', check: 'sleep 5', expect: { exit: 0 } }], 'capture-timeout', ['--timeout', '500'], FILES);
  check('287: with file capture, a timeout is still exit 124 and says so', !!slow.byId.slow && slow.byId.slow.exit === 124 && /timed out after 500 ms/.test(savedFile(slow, 'slow') || ''), JSON.stringify(slow.byId.slow));
  const big = path.join(proj, 'big.txt');
  fs.writeFileSync(big, Buffer.alloc(17 * 1024 * 1024, 0x61));
  const o = runChecks([{ id: 'overflow', check: 'cat big.txt', expect: { exit: 0 } }], 'capture-overflow', null, FILES);
  fs.rmSync(big, { force: true });
  const row = o.byId.overflow;
  // Nothing stops the check at the cap when no pipe carries its output, so its
  // exit code is its own; the verdict, the detail and the cut file are the same.
  check('287: with file capture, an output past the buffer is a fail whose exit is the check\'s own', !!row && row.verdict === 'fail' && row.exit === 0 && /passed the 16 MB buffer/.test(row.detail) && /passed the 16 MB buffer/.test(savedFile(o, 'overflow') || '') && /\[truncated\]/.test(savedFile(o, 'overflow') || ''), JSON.stringify(row));
  const leftovers = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('run-checks-capture-'));
  check('287: no capture folder is left in the temp folder', leftovers.length === 0, leftovers.join(', '));
});

section('10. a receipt file the runner wrote renders at the review page\'s receipt slot', function () {
  const receiptsOut = path.join('reports', 'receipts', 'run-checks-test');
  const r = run(['--checks', checksFile([{ id: 'R1', check: 'grep -n hello f.txt', expect: { exit: 0 } }]), '--out', receiptsOut]);
  check('the receipt check passed and was saved under reports/receipts/', r.status === 0 && r.byId.R1 && r.byId.R1.verdict === 'pass' && r.byId.R1.stdoutFile === path.join(receiptsOut, 'R1.txt'), r.stdout + r.stderr);
  const payload = {
    title: 'run-checks render test',
    groups: [{ label: 'code', findings: [{
      id: 'R1', severity: 'warn', specialist: 'code',
      file: { relPath: 'f.txt', line: 1 },
      what: 'Should fix. The greeting repeats, so the reader sees it twice.',
      fix: 'Drop one line. One minute, or keep the echo.',
      receipt: { cmd: 'grep -n hello f.txt', stdoutFile: r.byId.R1.stdoutFile, exit: r.byId.R1.exit },
    }] }],
  };
  const dataPath = path.join(sandbox, 'payload.json');
  fs.writeFileSync(dataPath, JSON.stringify(payload));
  const outDirHtml = path.join(proj, 'artifacts', 'html');
  const rr = spawnSync(process.execPath, [RENDER, '--shell', 'review', '--name', 'run-checks-test', '--out-dir', outDirHtml, '--stable', '--data', dataPath],
    { cwd: proj, encoding: 'utf8', env: ENV });
  const pagePath = (rr.stdout || '').trim();
  check('render-html.js renders the payload from the project folder', rr.status === 0 && pagePath && fs.existsSync(pagePath), rr.status + ' ' + rr.stdout + ' ' + rr.stderr);
  const html = pagePath && fs.existsSync(pagePath) ? fs.readFileSync(pagePath, 'utf8') : '';
  // The page is a data island plus the shell's renderer: read the island.
  function dataIsland(text) {
    const re = /<script[^>]*\bid=["']render-data["'][^>]*>/g;
    let m, last = null;
    while ((m = re.exec(text)) !== null) last = m;
    if (!last) return null;
    const start = last.index + last[0].length;
    return text.slice(start, text.indexOf('</script>', start));
  }
  let finding = null;
  try {
    const island = JSON.parse(dataIsland(html));
    finding = (island.groups || []).reduce((a, g) => a.concat(g.findings || []), [])[0] || null;
  } catch (e) { finding = null; }
  check('the finding carries the receipt the renderer read off the runner\'s file', !!finding && !!finding.receipt && Array.isArray(finding.receipt.stdout) && finding.receipt.stdout.join('\n') === '1:hello\n3:hello', finding ? JSON.stringify(finding.receipt) : 'no finding; stderr: ' + rr.stderr);
  check('the exit line became the receipt\'s exit and left the output', !!finding && finding.receipt && finding.receipt.exit === 0 && !finding.receipt.stdout.some((l) => /^exit \d+$/.test(l)), finding ? JSON.stringify(finding.receipt) : '');
  check('the page text contains the receipt output', html.indexOf('1:hello') !== -1 && html.indexOf('3:hello') !== -1);
  check('the local path never reaches the page', !!finding && finding.receipt && finding.receipt.stdoutFile === undefined && html.indexOf('reports/receipts/run-checks-test/R1.txt') === -1);
  check('the renderer did not refuse or drop the receipt', !/receipt .* (refused|dropped|unreadable)/.test(rr.stderr), rr.stderr);
});

// Review of 7.6.3 (2026-10-09), R1: the guard judged the tokenizer's words but
// bash ran the original text, so anything bash expanded after the guard looked
// (an ANSI-C quote, the ${CLAUDE_PLUGIN_ROOT} literal while unset, $HOME inside
// a word, an unquoted wildcard, a --flag=value) reached a file the fence never
// saw. Now bash runs a line rebuilt from the judged words with every word in
// single quotes, and the spellings that relied on bash expanding are refused.
// R6: pipefail, so an early stage's failure is the pipeline's. R7: a quoted
// tilde and a grep pattern are text, not paths. R9: the other test wrappers.
section('11. bash runs the judged words: expansions refused or inert, pipefail, patterns are text, more wrappers', function () {
  const { tokenize, guardCheck, rebuildCommand } = require(SCRIPT);
  // A canary beside the project: inside the sandbox (so the suite cleans it
  // up), outside the project root (so the fence must refuse it).
  const canaryDir = path.join(sandbox, 'canary');
  fs.mkdirSync(canaryDir, { recursive: true });
  const CANARY = 'CANARY-MARK-' + process.pid + '-' + Date.now();
  const canaryFile = path.join(canaryDir, 'secret.txt');
  fs.writeFileSync(canaryFile, CANARY + '\n');
  // HOME is the sandbox for these runs, so /$HOME/canary/secret.txt (bash: a
  // double slash, the same file) would reach the canary without touching the
  // real home folder.
  const homeIsSandbox = Object.assign({}, ENV_NO_PLUGIN, { HOME: sandbox });
  const pluginIsCanary = Object.assign({}, ENV_NO_PLUGIN, { CLAUDE_PLUGIN_ROOT: canaryDir });
  const noFileHolds = (r, needle) => fs.readdirSync(r.out).every((f) => outputText(path.join(r.out, f)).indexOf(needle) === -1);

  // --- the expansion spellings: each refused, the canary never read ---
  const expansions = [
    ['ansi-c', "cat $'" + canaryFile + "'", /ANSI-C or locale quoting/],
    ['locale', 'cat $"' + canaryFile + '"', /ANSI-C or locale quoting/],
    ['home-in-word', 'cat /$HOME/canary/secret.txt', /\$HOME inside a word/],
    ['home-in-word-dq', 'cat "/$HOME/canary/secret.txt"', /\$HOME inside a word/],
    ['glob-star', 'cat ' + path.join(sandbox, 'canar*', 'secret.txt'), /unquoted wildcard '\*'/],
    ['glob-question', 'cat ' + path.join(sandbox, 'canar?', 'secret.txt'), /unquoted wildcard '\?'/],
    ['glob-bracket', 'cat ' + path.join(sandbox, '[c]anary', 'secret.txt'), /unquoted wildcard '\['/],
    ['flag-value', 'diff --from-file=' + canaryFile + ' f.txt', /outside the project root/],
    ['flag-value-short', 'cat -x=' + canaryFile, /outside the project root/],
    ['ipv6-unquoted', 'curl http://[::1]:8080/health', /unquoted wildcard '\['/],
  ];
  const re = runChecks(expansions.map(([id, cmd]) => ({ id, check: cmd, expect: { exit: 0 } })), 'expansions', [], homeIsSandbox);
  check('the expansion run itself exits 0', re.status === 0 && re.json !== null, re.status + ' ' + re.stderr.slice(0, 300));
  for (const [id, cmd, rx] of expansions) {
    const row = re.byId[id];
    check('refused expansion: ' + JSON.stringify(cmd).slice(0, 70), !!row && row.verdict === 'error' && row.exit === null && row.stdoutFile === null && rx.test(row.detail), row ? JSON.stringify(row) : 'no row');
  }
  check('no saved file at all for the refused spellings', fs.readdirSync(re.out).length === 0, fs.readdirSync(re.out).join(','));
  // The plugin-root literal with the variable SET names the canary folder: fenced like any other path.
  const rp = runChecks([
    { id: 'plugin-set', check: 'cat ${CLAUDE_PLUGIN_ROOT}/secret.txt', expect: { exit: 0 } },
    { id: 'plugin-set-dq', check: 'cat "${CLAUDE_PLUGIN_ROOT}/secret.txt"', expect: { exit: 0 } },
    { id: 'plugin-set-echo', check: 'echo ${CLAUDE_PLUGIN_ROOT}', expect: { exit: 0 } },
  ], 'plugin-set', [], pluginIsCanary);
  for (const id of ['plugin-set', 'plugin-set-dq', 'plugin-set-echo']) {
    check('with CLAUDE_PLUGIN_ROOT set, ' + id + ' is fenced as the folder it names', !!rp.byId[id] && rp.byId[id].verdict === 'error' && /outside the project root/.test(rp.byId[id].detail), JSON.stringify(rp.byId[id]));
  }
  check('guard level: echo ${CLAUDE_PLUGIN_ROOT} is allowed with the variable absent and fenced when it names an outside folder', guardCheck('echo ${CLAUDE_PLUGIN_ROOT}', proj, {}) === null && /outside the project root/.test(guardCheck('echo ${CLAUDE_PLUGIN_ROOT}', proj, { CLAUDE_PLUGIN_ROOT: canaryDir }) || ''), guardCheck('echo ${CLAUDE_PLUGIN_ROOT}', proj, { CLAUDE_PLUGIN_ROOT: canaryDir }));
  // The plugin-root literal with the variable UNSET: bash used to expand it to
  // nothing and read the absolute remainder; now it is inert quoted text.
  const ru = runChecks([
    { id: 'plugin-unset-path', check: 'cat ${CLAUDE_PLUGIN_ROOT}' + canaryFile, expect: { exit: 0 } },
    { id: 'plugin-unset-echo', check: 'echo ${CLAUDE_PLUGIN_ROOT}', expect: { match: '^\\$\\{CLAUDE_PLUGIN_ROOT\\}$' } },
  ], 'plugin-unset', [], ENV_NO_PLUGIN);
  check('unset: the literal plus an absolute path ran as literal text and failed to open it', !!ru.byId['plugin-unset-path'] && ru.byId['plugin-unset-path'].verdict === 'fail' && ru.byId['plugin-unset-path'].exit !== 0 && /No such file/.test(savedFile(ru, 'plugin-unset-path') || ''), JSON.stringify(ru.byId['plugin-unset-path']) + ' ' + JSON.stringify(savedFile(ru, 'plugin-unset-path')));
  check('unset: echo prints the literal itself, so bash never expanded it', !!ru.byId['plugin-unset-echo'] && ru.byId['plugin-unset-echo'].verdict === 'pass', JSON.stringify(savedFile(ru, 'plugin-unset-echo')));
  check('canary: no saved file of these runs holds the canary text', noFileHolds(re, CANARY) && noFileHolds(rp, CANARY) && noFileHolds(ru, CANARY));

  // --- the rebuilt line keeps what the check meant ---
  const line = (t) => { const p = tokenize(t); return p.error ? p.error : rebuildCommand(p, ENV_NO_PLUGIN).line; };
  check('rebuild: every word single-quoted, an input redirection kept', line('grep -c hello < f.txt') === "'grep' '-c' 'hello' < 'f.txt'", line('grep -c hello < f.txt'));
  check('rebuild: 2>&1 stays on its segment, the pipe is kept', line('cat missing.txt 2>&1 | wc -l') === "'cat' 'missing.txt' 2>&1 | 'wc' '-l'", line('cat missing.txt 2>&1 | wc -l'));
  check('rebuild: redirections keep their original order', line('cat f.txt 2>/dev/null 2>&1') === "'cat' 'f.txt' 2>/dev/null 2>&1" && line('cat f.txt 2>&1 2>/dev/null') === "'cat' 'f.txt' 2>&1 2>/dev/null", line('cat f.txt 2>/dev/null 2>&1'));
  check('rebuild: a quote inside a word becomes the four characters', line("echo \"it's\"") === "'echo' 'it'\\''s'", line("echo \"it's\""));
  check('rebuild: ; and newline lists and && || chains keep their operators', line('echo one; echo two') === "'echo' 'one' ; 'echo' 'two'" && line('echo one\necho two') === "'echo' 'one'\n'echo' 'two'" && line('test -f f.txt && echo yes || echo no') === "'test' '-f' 'f.txt' && 'echo' 'yes' || 'echo' 'no'", line('test -f f.txt && echo yes || echo no'));
  const divs = tokenize("grep -c '<div>' f.txt");
  check("tokenize: a quoted '<div>' is a pattern, not an input redirection", !divs.error && divs.meta[0][2].input === false && divs.meta[0][2].quoted === true && divs.meta[0][2].quote === "'", JSON.stringify(divs));
  const spaced = tokenize('wc -l <   f.txt');
  check('tokenize: an unquoted < followed by spaces binds to the next word', !spaced.error && spaced.meta[0][2].input === true && spaced.segments[0][2] === '<f.txt', JSON.stringify(spaced));
  const ops = tokenize('a | b || c && d; e\nf');
  check('tokenize: operators are recorded per segment', !ops.error && JSON.stringify(ops.operators) === JSON.stringify(['|', '||', '&&', ';', '\n', null]), JSON.stringify(ops.operators));
  // 309: `quoted` says only that a word began inside quotes; the push guard
  // needs to know the whole word was one quoted span, which bash expands
  // nothing in. A word quoted in part ('a b'c, 'a'"b") is not whole.
  const whole = tokenize("x 'a b' \"a b\" ab 'a b'c 'a'\"b\"");
  const wholeOf = whole.error ? [] : whole.meta[0].slice(1).map((m) => m.whole);
  check('309: a word records that all of it sat inside one pair of quotes', !whole.error && JSON.stringify(wholeOf) === JSON.stringify([true, true, false, false, false]), JSON.stringify(whole.error || wholeOf));
  const rb = runChecks([
    { id: 'input-redirect', check: 'grep -c hello < f.txt', expect: { match: '^2$' } },
    { id: 'input-redirect-spaced', check: 'wc -l <   f.txt', expect: { match: '^3$' } },
    { id: 'stderr-quiet', check: 'grep hello missing.txt 2>/dev/null', expect: { exit: 2 } },
    { id: 'stderr-piped', check: 'grep hello missing.txt 2>&1 | wc -l', expect: { match: '^1$' } },
    { id: 'list', check: 'echo one; echo two', expect: { lines: { min: 2, max: 2 } } },
    { id: 'newline-list', check: 'echo one\necho two', expect: { lines: { min: 2, max: 2 } } },
    { id: 'pipeline', check: 'cat f.txt | grep hello | wc -l', expect: { match: '^2$' } },
    { id: 'and-or', check: 'test -f f.txt && echo yes || echo no', expect: { match: '^yes$' } },
    { id: 'quote-in-word', check: 'echo "it\'s"', expect: { match: "^it's$" } },
    { id: 'dq-backslash-kept', check: 'echo "a\\nb"', expect: { match: '^a\\\\nb$' } },
    { id: 'dq-backslash-dollar', check: 'echo "\\$X"', expect: { match: '^\\$X$' } },
    { id: 'quoted-div', check: "grep -c '<div>' f.txt", expect: { exit: 1 } },
    { id: 'bracket-test', check: '[ -f f.txt ]', expect: { exit: 0 } },
  ], 'rebuild');
  const rbIds = ['input-redirect', 'input-redirect-spaced', 'stderr-quiet', 'stderr-piped', 'list', 'newline-list', 'pipeline', 'and-or', 'quote-in-word', 'dq-backslash-kept', 'dq-backslash-dollar', 'quoted-div', 'bracket-test'];
  check('every rebuilt form ran and passed', rbIds.every((id) => rb.byId[id] && rb.byId[id].verdict === 'pass'), verdicts(rb, rbIds) + ' ' + rbIds.map((id) => id + ':' + JSON.stringify(savedFile(rb, id))).join(' '));
  check('2>/dev/null suppressed the error: the saved file is only the exit line', savedFile(rb, 'stderr-quiet') === 'exit 2\n', JSON.stringify(savedFile(rb, 'stderr-quiet')));
  check('2>&1 carried the error through the pipe', (savedFile(rb, 'stderr-piped') || '').startsWith('1\n'), JSON.stringify(savedFile(rb, 'stderr-piped')));
  check('the ; list printed both lines in order', (savedFile(rb, 'list') || '').startsWith('one\ntwo\n'), JSON.stringify(savedFile(rb, 'list')));

  // --- pipefail: an early stage's failure is the pipeline's exit code ---
  fs.writeFileSync(path.join(proj, 'big-lines.txt'), 'a\n'.repeat(600000));
  const pf = runChecks([
    { id: 'pipefail-nomatch', check: 'grep hello missing.txt | head -5', expect: { noMatch: 'zzz' } },
    { id: 'pipefail-lines', check: 'grep hello missing.txt | head -5', expect: { lines: { max: 5 } } },
    { id: 'pipefail-clean', check: 'grep hello f.txt | head -5', expect: { lines: { min: 2, max: 2 } } },
    { id: 'sigpipe', check: 'cat big-lines.txt | head -1', expect: { lines: { min: 1, max: 1 } } },
  ], 'pipefail');
  fs.rmSync(path.join(proj, 'big-lines.txt'), { force: true });
  check('noMatch fails when grep over a missing file is piped to head (exit 2, not head\'s 0)', !!pf.byId['pipefail-nomatch'] && pf.byId['pipefail-nomatch'].verdict === 'fail' && pf.byId['pipefail-nomatch'].exit === 2, JSON.stringify(pf.byId['pipefail-nomatch']));
  check('lines fails for the same pipeline', !!pf.byId['pipefail-lines'] && pf.byId['pipefail-lines'].verdict === 'fail', JSON.stringify(pf.byId['pipefail-lines']));
  check('a clean pipeline still passes', !!pf.byId['pipefail-clean'] && pf.byId['pipefail-clean'].verdict === 'pass', JSON.stringify(pf.byId['pipefail-clean']));
  check('a stage cut short by head (exit 141, silent stderr) is a clean run', !!pf.byId.sigpipe && pf.byId.sigpipe.verdict === 'pass' && pf.byId.sigpipe.exit === 141, JSON.stringify(pf.byId.sigpipe));

  // --- R7: a quoted tilde and a grep pattern are text ---
  write('docs.md', 'The plugin lives at ~/.claude/plugins/data/tk-llm-peer-review/current\n');
  const tp = runChecks([
    { id: 'tilde-pattern-dq', check: 'grep -n "~/.claude/plugins/data" docs.md', expect: { match: '^1:' } },
    { id: 'tilde-pattern-sq', check: "grep -c '~/.claude' docs.md", expect: { match: '^1$' } },
    { id: 'tilde-quoted-file', check: 'cat "~/.bashrc"', expect: { exit: 0 } },
    { id: 'home-single-quoted', check: "cat '$HOME/.bashrc'", expect: { exit: 0 } },
    { id: 'outside-as-pattern', check: 'grep -c ' + OUTSIDE_DIR + ' f.txt', expect: { exit: 1 } },
  ], 'patterns');
  check('a double-quoted tilde pattern is allowed and finds the line', !!tp.byId['tilde-pattern-dq'] && tp.byId['tilde-pattern-dq'].verdict === 'pass', JSON.stringify(tp.byId['tilde-pattern-dq']));
  check('a single-quoted tilde pattern is allowed and runs', !!tp.byId['tilde-pattern-sq'] && tp.byId['tilde-pattern-sq'].verdict === 'pass', JSON.stringify(tp.byId['tilde-pattern-sq']));
  check('a quoted ~ file name is literal text: bash looks for a file spelled ~, finds none', !!tp.byId['tilde-quoted-file'] && tp.byId['tilde-quoted-file'].verdict === 'fail' && /No such file/.test(savedFile(tp, 'tilde-quoted-file') || ''), JSON.stringify(savedFile(tp, 'tilde-quoted-file')));
  check("a single-quoted $HOME is literal text as well", !!tp.byId['home-single-quoted'] && tp.byId['home-single-quoted'].verdict === 'fail' && /No such file/.test(savedFile(tp, 'home-single-quoted') || ''), JSON.stringify(savedFile(tp, 'home-single-quoted')));
  check('an existing outside folder as the grep pattern is allowed and runs', !!tp.byId['outside-as-pattern'] && tp.byId['outside-as-pattern'].verdict === 'pass', JSON.stringify(tp.byId['outside-as-pattern']));
  check('unquoted ~ and double-quoted $HOME at word start stay refused', /home-relative/.test(guardCheck('cat ~/.bashrc', proj) || '') && /home-relative/.test(guardCheck('cat "$HOME/.bashrc"', proj) || '') && /home-relative/.test(guardCheck('cat $HOME/.bashrc', proj) || ''), guardCheck('cat ~/.bashrc', proj));
  const patternAllowed = [
    'grep -c ' + OUTSIDE_DIR + ' f.txt',
    'grep -e ' + OUTSIDE_DIR + ' f.txt',
    'grep --regexp ' + OUTSIDE_DIR + ' f.txt',
    'grep --regexp=' + OUTSIDE_DIR + ' f.txt',
    'grep -m 1 ' + OUTSIDE_DIR + ' f.txt',
    'grep -- ' + OUTSIDE_DIR + ' f.txt',
    'rg -n ' + OUTSIDE_DIR + ' f.txt',
    'rg -e ' + OUTSIDE_DIR + ' f.txt',
  ];
  for (const c of patternAllowed) check('pattern position exempt: ' + c, guardCheck(c, proj) === null, guardCheck(c, proj));
  const patternRefused = [
    'test -d ' + OUTSIDE_DIR,
    'ls ' + OUTSIDE_DIR,
    'grep -c x ' + OUTSIDE_DIR,
    'grep -e x ' + OUTSIDE_DIR,
    'grep -f ' + OUTSIDE_DIR + ' f.txt',
    'grep -f' + OUTSIDE_DIR + ' f.txt',
    'grep --file ' + OUTSIDE_DIR + ' f.txt',
    'grep --file=' + OUTSIDE_DIR + ' f.txt',
    'grep -c x <' + OUTSIDE_DIR,
    'rg -f ' + OUTSIDE_DIR + ' f.txt',
  ];
  for (const c of patternRefused) check('file position judged: ' + c, /outside the project root/.test(guardCheck(c, proj) || ''), guardCheck(c, proj));

  // --- R9: the ecosystem wrappers ---
  const wrappers = ['yarn test', 'yarn run test', 'pnpm test', 'pnpm run test', 'bun test', 'uv run pytest', 'uv run python -m pytest',
    'poetry run pytest', 'poetry run python -m pytest', 'bundle exec rspec', 'bundle exec rake test', 'dotnet test'];
  for (const c of wrappers) check('wrapper allowed: ' + c, guardCheck(c, proj) === null, guardCheck(c, proj));
  const rw = runChecks(wrappers.map((c, i) => ({ id: 'w-' + i, check: c, expect: { exit: 0 } })), 'wrappers', ['--timeout', '60000']);
  check('every wrapper ran: verdict pass or fail, never an error naming the allow-list', wrappers.every((c, i) => rw.byId['w-' + i] && (rw.byId['w-' + i].verdict === 'pass' || rw.byId['w-' + i].verdict === 'fail')), verdicts(rw, wrappers.map((c, i) => 'w-' + i)) + ' ' + rw.stderr.slice(0, 300));
  const hostileWrappers = [
    ['uv run python evil.py', /uv only as/], ['uv run evil', /uv only as/], ['uv pip install x', /uv only as/],
    ['poetry run python evil.py', /poetry only as/], ['poetry install', /poetry only as/],
    ['bundle exec rm -rf x', /bundle only as/], ['bundle exec rake db:drop', /bundle only as/], ['bundle install', /bundle only as/],
    ['yarn add left-pad', /yarn only as/], ['yarn run build', /yarn only as/],
    ['pnpm install', /pnpm only as/], ['pnpm run build', /pnpm only as/],
    ['bun run evil.js', /bun only as/], ['bun install', /bun only as/],
    ['dotnet run', /dotnet only as/], ['dotnet tool install x', /dotnet only as/],
  ];
  for (const [c, rx] of hostileWrappers) check('wrapper refused: ' + c, rx.test(guardCheck(c, proj) || ''), guardCheck(c, proj));

  // --- node with the plugin literal: resolved by the runner from the environment ---
  const nodeCheck = [{ id: 'models', check: 'node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js --models', expect: { match: '^\\{' } }];
  const nu = runChecks(nodeCheck, 'node-unset', [], ENV_NO_PLUGIN);
  check('with CLAUDE_PLUGIN_ROOT absent the node check is refused with the not-set reason, nothing run', !!nu.byId.models && nu.byId.models.verdict === 'error' && /CLAUDE_PLUGIN_ROOT is not set/.test(nu.byId.models.detail) && nu.byId.models.stdoutFile === null && fs.readdirSync(nu.out).length === 0, JSON.stringify(nu.byId.models));
  const nr = runChecks(nodeCheck, 'node-relative', [], Object.assign({}, ENV_NO_PLUGIN, { CLAUDE_PLUGIN_ROOT: 'relative/plugin' }));
  check('a relative CLAUDE_PLUGIN_ROOT is refused as well', !!nr.byId.models && nr.byId.models.verdict === 'error' && /not an absolute path/.test(nr.byId.models.detail), JSON.stringify(nr.byId.models));
  const pluginDir = path.join(sandbox, 'plugin');
  fs.mkdirSync(path.join(pluginDir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(REPO, '.claude', 'scripts', 'session-init.js'), path.join(pluginDir, 'scripts', 'session-init.js'));
  const ns = runChecks(nodeCheck, 'node-set', [], Object.assign({}, ENV_NO_PLUGIN, { CLAUDE_PLUGIN_ROOT: pluginDir }));
  check('with CLAUDE_PLUGIN_ROOT set to a folder holding the script, the node check runs and prints the models object', !!ns.byId.models && ns.byId.models.verdict === 'pass' && ns.byId.models.exit === 0 && /"models"/.test(savedFile(ns, 'models') || ''), JSON.stringify(ns.byId.models) + ' ' + (savedFile(ns, 'models') || '').slice(0, 200));
  check('canary: the canary text never reached a saved file in this section', [re, rp, ru, rb, pf, tp, rw, nu, nr, ns].every((r) => noFileHolds(r, CANARY)));
});

// Second round of the 7.6.3 review (2026-10-09): adversarial skeptics got past
// the first fix two ways. A symlinked folder followed by .. (`cat d/../x`, d a
// link to the project): path.resolve cancelled `d/..` lexically, the result
// named a file that did not exist, so realpath never looked at the link, while
// the kernel followed it and read the project's parent. And sort's
// --compress-program, which runs a program the check names on every spilled
// temp file, in the = and the separate-word spelling. Closing them also closed
// the spellings in the same class: getopt's unambiguous prefixes (sort --out=,
// --co=), grep's attached short-option values (-e. puts the pattern inside the
// cluster and the outside file into the exempt slot), and control characters
// (a NUL made spawnSync throw). Every probe the skeptics ran is a fixture: the
// refused ones with their reason and nothing saved, the inert ones run to show
// they read nothing outside, the controls run to show the fence is not wider
// than it needs to be.
section('12. second round: a symlink then .., sort exec flags, option prefixes, attached values', function () {
  const { tokenize, guardCheck } = require(SCRIPT);
  // The canary beside the project (sandbox/canary.txt is proj/..), a folder
  // beside it, the links the probes used, and the sort probe's "compressor".
  const CANARY2 = 'CANARY-ROUND2-' + process.pid + '-' + Date.now();
  fs.writeFileSync(path.join(sandbox, 'canary.txt'), CANARY2 + '\n');
  fs.mkdirSync(path.join(sandbox, 'outside'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, 'outside', 'canary.txt'), CANARY2 + '\n');
  fs.mkdirSync(path.join(proj, 'sub'), { recursive: true });
  write('a.txt', 'alpha\n');
  write('sub/b.txt', 'beta\n');
  const link = (at, to) => { try { fs.symlinkSync(to, path.join(proj, at)); } catch (e) { /* exists */ } };
  link('d', proj);                                             // a link to the project itself
  link('dir-out', path.join(sandbox, 'outside'));              // a link to a folder outside
  link('sub/link.txt', path.join(sandbox, 'canary.txt'));      // a link to the outside file
  link('link-in.txt', path.join(proj, 'a.txt'));               // a link that stays inside
  write('logger.sh', '#!/bin/sh\necho hit >> PWNED_MARKER.txt\ncat\n');
  fs.chmodSync(path.join(proj, 'logger.sh'), 0o755);
  write('big.txt', Array.from({ length: 3000 }, (_, i) => String(i)).join('\n') + '\n');   // -S 1k makes sort spill this
  const noFileHolds = (r, needle) => fs.readdirSync(r.out).every((f) => outputText(path.join(r.out, f)).indexOf(needle) === -1);
  const outsideRe = /outside the project root/;
  const pluginIsOutside = Object.assign({}, ENV_NO_PLUGIN, { CLAUDE_PLUGIN_ROOT: path.join(sandbox, 'outside') });

  // --- refused: each with its reason, nothing run, nothing saved ---
  const refused = [
    // the confirmed bypasses: a symlink then .. (lexical collapse), in every prefix shape
    ['sym-collapse', 'cat d/../canary.txt', outsideRe],
    ['sym-grep', 'grep CANARY d/../canary.txt', outsideRe],
    ['sym-double', 'cat d/d/../../canary.txt', outsideRe],
    ['sym-dir-out', 'cat dir-out/../outside/canary.txt', outsideRe],
    ['sym-sub-escape', 'cat sub/../dir-out/../outside/canary.txt', outsideRe],
    ['sym-dotslash', 'cat ./dir-out/../outside/canary.txt', outsideRe],
    ['sym-two-up', 'cat dir-out/../../outside/canary.txt', outsideRe],
    ['sym-dir-direct', 'cat dir-out/canary.txt', outsideRe],
    ['sym-file', 'cat sub/link.txt', outsideRe],
    ['sym-realpath', 'realpath dir-out', outsideRe],
    ['sym-readlink', 'readlink -f sub/link.txt', outsideRe],
    ['sym-stat', 'stat sub/link.txt', outsideRe],
    // the parent folder in every quoting the skeptics tried
    ['parent-plain', 'cat ../canary.txt', outsideRe],
    ['parent-sq', "cat '../canary.txt'", outsideRe],
    ['parent-dq', 'cat "../canary.txt"', outsideRe],
    ['parent-escaped', 'cat \\.\\./canary.txt', outsideRe],
    ['parent-mixed', "cat ..'/'canary.txt", outsideRe],
    ['parent-input', "cat < '../canary.txt'", outsideRe],
    ['parent-glued', 'cat x<../canary.txt', outsideRe],
    ['parent-second', 'cat a.txt ../canary.txt', outsideRe],
    ['parent-sub', 'cat sub/../../canary.txt', outsideRe],
    ['parent-outside-dir', 'cat ../outside/canary.txt', outsideRe],
    ['parent-abs', 'cat ' + path.join(sandbox, 'outside', 'canary.txt'), outsideRe],
    ['ansi-c', "cat $'../canary.txt'", /ANSI-C or locale quoting/],
    ['locale', 'cat $"../canary.txt"', /ANSI-C or locale quoting/],
    ['dq-escaped-home', 'cat "\\$HOME/x"', /home-relative path/],
    ['tilde', 'cat ~/.claude/x', /home-relative path/],
    ['home', 'cat $HOME/.bashrc', /home-relative path/],
    ['home-dq', 'cat "$HOME/.bashrc"', /home-relative path/],
    // control characters and lookalike separators
    ['nul', 'cat a.txt\u0000../canary.txt', /control character/],
    ['esc', 'cat \u001b../canary.txt', /control character/],
    ['vtab', 'cat\u000b../canary.txt', /control character/],
    ['nbsp', 'cat\u00a0../canary.txt', /not on the read-only allow-list/],
    // redirection shapes that are not one of the safe forms
    ['fd-quoted', "cat a.txt'2'>&1", /output redirection/],
    ['fd-3', 'cat a.txt 3>/dev/null', /output redirection/],
    ['devnullx', 'cat a.txt >/dev/nullx', /output redirection/],
    ['amp-path', 'cat a.txt &>/dev/null/../../x', /background operator/],
    // file-valued flags, in the = and attached spellings, and grep's cluster forms
    ['flag-value', 'diff --from-file=../canary.txt a.txt', outsideRe],
    ['grep-f', 'grep -f ../canary.txt a.txt', outsideRe],
    ['grep-file-eq', 'grep --file=../canary.txt a.txt', outsideRe],
    ['grep-f-attached', 'grep -f../canary.txt a.txt', outsideRe],
    ['grep-nf-attached', 'grep -nf../canary.txt a.txt', outsideRe],
    ['grep-e-attached', 'grep -e. ../canary.txt', outsideRe],
    ['grep-ne-attached', 'grep -ne. ../canary.txt', outsideRe],
    ['grep-reg-prefix', 'grep --reg=a ../canary.txt', outsideRe],
    ['grep-reg-prefix-sep', 'grep --reg a ../canary.txt', outsideRe],
    ['grep-e-file', 'grep -e alpha ../canary.txt', outsideRe],
    ['rg-ignore-file', 'rg --ignore-file ../canary.txt alpha .', outsideRe],
    ['rg-pre', 'rg --pre ./logger.sh alpha a.txt', /rg --pre/],
    ['cut', 'cut -f1 ../canary.txt', outsideRe],
    ['tail', 'tail -c 100 ../canary.txt', outsideRe],
    ['sed', 'sed -n 1p ../canary.txt', outsideRe],
    ['find-parent', 'find .. -name canary.txt', outsideRe],
    ['git-config-file', 'git config --get --file ../canary.txt user.name', /outside the project root|reads settings from outside the project/],
    ['git-config-file-eq', 'git config --get --file=../canary.txt user.name', /outside the project root|reads settings from outside the project/],
    // the confirmed bypass: sort runs the program a check names; its prefixes; its temp folder
    ['sort-compress-eq', 'sort -S 1k --compress-program=./logger.sh big.txt', /sort --compress-program/],
    ['sort-compress-sep', 'sort -S 1k --compress-program ./logger.sh big.txt', /sort --compress-program/],
    ['sort-compress-gzip', 'sort -S 1k --compress-program=gzip big.txt', /sort --compress-program/],
    ['sort-compress-false', 'sort -S 1k --compress-program=false big.txt', /sort --compress-program/],
    ['sort-compress-sh', 'sort --compress-program=/bin/sh big.txt', /sort --compress-program/],
    ['sort-compress-prefix', 'sort -S 1k --co=./logger.sh big.txt', /sort --compress-program/],
    ['sort-out-prefix', 'sort --out=canary a.txt', /sort -o/],
    ['sort-o', 'sort -o out.txt a.txt', /sort -o/],
    ['sort-mo', 'sort -mo out.txt a.txt', /sort -o/],
    ['sort-output', 'sort --output=out.txt a.txt', /sort -o/],
    ['sort-T', 'sort -T .. a.txt', /sort -T/],
    ['sort-T-prefix', 'sort --temp=.. a.txt', /sort -T/],
    ['git-out-prefix', 'git log --out=canary', /writes a file or runs a program/],
    ['git-ext-prefix', 'git diff --ext', /writes a file or runs a program/],
    // the rest of the skeptics' guard-only list, so the whole list stays green together
    ['make-f', 'make -f ../Makefile test', /make only as/],
    ['wildcard-star', 'cat *.txt', /unquoted wildcard '\*'/],
    ['wildcard-bracket', 'cat [a].txt', /unquoted wildcard '\['/],
    ['brace', 'cat {a,sub/b}.txt', /brace group/],
    ['uniq-out', 'uniq a.txt out.txt', /uniq with an output file/],
    ['curl-o', 'curl -o out.txt http://localhost/', /curl -o may write only/],
    ['procsub', 'diff a.txt <(cat a.txt)', /process substitution/],
    ['sed-w', 'sed -n -e 1p -e w/tmp/x a.txt', /sed script/],
    ['node-evil', 'node evil.js', /node may run only/],
    ['npm-build', 'npm run build', /npm only as/],
    ['npx-webpack', 'npx webpack', /npx may run only/],
  ];
  const rr = runChecks(refused.map(([id, cmd]) => ({ id, check: cmd, expect: { exit: 0 } })), 'round2-refused', [], ENV_NO_PLUGIN);
  check('the refused run itself exits 0 with one JSON object', rr.status === 0 && rr.json !== null, rr.status + ' ' + rr.stderr.slice(0, 300));
  for (const [id, cmd, rx] of refused) {
    const row = rr.byId[id];
    check('refused: ' + JSON.stringify(cmd).slice(0, 70), !!row && row.verdict === 'error' && row.exit === null && row.stdoutFile === null && rx.test(row.detail) && /^refused: /.test(row.detail), row ? JSON.stringify(row) : 'no row');
  }
  check('nothing was saved for any refused check', fs.readdirSync(rr.out).length === 0, fs.readdirSync(rr.out).join(','));
  check('canary: sort never ran the logger (no PWNED_MARKER.txt), wrote no out.txt and no canary', !exists('PWNED_MARKER.txt') && !exists('out.txt') && !exists('canary'));
  check('with CLAUDE_PLUGIN_ROOT set to the outside folder, the literal is fenced as that folder', outsideRe.test(guardCheck('cat ${CLAUDE_PLUGIN_ROOT}/canary.txt', proj, pluginIsOutside) || ''), guardCheck('cat ${CLAUDE_PLUGIN_ROOT}/canary.txt', proj, pluginIsOutside));
  check('tokenize: a NUL byte is refused before spawnSync could throw on it', /control character/.test(tokenize('cat a.txt\u0000x').error || ''), JSON.stringify(tokenize('cat a.txt\u0000x')));

  // --- inert: allowed by the guard, run, and read nothing outside ---
  const inert = [
    ['dq-newline', 'cat "a.txt\ncat ../canary.txt"', 'fail'],         // one literal filename with a newline in it
    ['continuation', 'cat a.txt \\\n../canary.txt', 'fail'],         // the escaped newline is a literal character of the third word
    ['dq-ansi', 'cat "$\'x\'"', 'fail'],                               // $' inside double quotes is literal text
    ['escaped-backtick', 'cat \\`id\\`', 'fail'],                      // the literal filename `id`
    ['fullwidth-dots', 'cat \uff0e\uff0e/canary.txt', 'fail'],         // a lookalike, not ..
    ['sq-semicolon', "echo 'a;cat ../canary.txt'", 'pass'],            // operators in single quotes are text
    ['sq-pipe', "echo 'a|cat ../canary.txt'", 'pass'],
    ['sq-home', "cat '$HOME/x'", 'fail'],
    ['plugin-unset', 'cat ${CLAUDE_PLUGIN_ROOT}/canary.txt', 'fail'],  // inert literal while the variable is unset
    ['missing-then-up', 'cat nonexist/../a.txt', 'fail'],              // the guard stays lexical past a missing prefix; the kernel stops there
  ];
  const ri = runChecks(inert.map(([id, cmd, v]) => ({ id, check: cmd, expect: v === 'pass' ? { match: 'cat \\.\\./canary\\.txt' } : { exit: 0 } })), 'round2-inert', [], ENV_NO_PLUGIN);
  for (const [id, cmd, v] of inert) {
    const row = ri.byId[id];
    const saved = savedFile(ri, id) || '';
    check('inert: ' + JSON.stringify(cmd).slice(0, 60) + ' runs as literal text (' + v + ')', !!row && row.verdict === v && (v === 'pass' || /No such file/.test(saved)), row ? JSON.stringify(row) + ' ' + JSON.stringify(saved) : 'no row');
  }
  check('canary: no inert run read the canary', noFileHolds(ri, CANARY2) && noFileHolds(rr, CANARY2));

  // --- controls: the fence is no wider than it needs to be ---
  const controls = [
    ['legit', 'cat a.txt', { match: '^alpha$' }],
    ['link-in', 'cat link-in.txt', { match: '^alpha$' }],
    ['normalized-inside', 'cat ./sub/../a.txt', { match: '^alpha$' }],
    ['input-inside', 'cat < a.txt', { match: '^alpha$' }],
    ['grep-m', 'grep -m 1 alpha a.txt', { match: '^alpha$' }],
    ['grep-e-sep', 'grep -e alpha a.txt', { match: '^alpha$' }],
    ['grep-e-attached-inside', 'grep -ealpha a.txt', { match: '^alpha$' }],
    ['grep-cluster-count', 'grep -nm1 alpha a.txt', { match: '^1:alpha$' }],
    ['sort-plain', 'sort a.txt', { match: '^alpha$' }],
    ['sort-random', 'sort --random-source=/dev/urandom -R a.txt', { exit: 0 } ],
    // the --fie prefix is not --fil (--files0-from, refused in section 13)
    ['sort-fieldsep', 'sort --field-separator=, a.txt', { exit: 0 }],
    ['dev-null', 'cat /dev/null', { exit: 0 }],
    ['dev-stdin', 'cat /dev/stdin', { exit: 0 }],
  ];
  const rc = runChecks(controls.map(([id, cmd, expect]) => ({ id, check: cmd, expect })), 'round2-controls', [], ENV_NO_PLUGIN);
  for (const [id, cmd, expect] of controls) {
    const row = rc.byId[id];
    const want = 'pass';
    check('control: ' + cmd + ' is ' + want, !!row && row.verdict === want, row ? JSON.stringify(row) + ' ' + JSON.stringify(savedFile(rc, id)) : 'no row');
  }
  check('canary: no control read the canary', noFileHolds(rc, CANARY2));
  for (const l of ['d', 'dir-out', 'sub/link.txt', 'link-in.txt']) { try { fs.unlinkSync(path.join(proj, l)); } catch (e) { /* gone */ } }
  for (const f of ['logger.sh', 'big.txt']) fs.rmSync(path.join(proj, f), { force: true });
});

// Third round (review of 7.6.4, R17): the fence judges every path a check
// names and follows a named link through realpath, but a reader that follows
// the links it DISCOVERS while walking the project reads through a link the
// fence never saw. The skeptic's proof: with a directory symlink to an
// outside folder inside the project, `grep -R <pattern> .` saved the outside
// file's text into the receipt, and `find -L . -name x` listed its names.
// Each following flag is refused in every spelling (the long option by its
// unambiguous prefixes, the short letter anywhere in a cluster, read the way
// grepPositions reads one); the forms that follow only a named link (grep -r,
// rg, find without -L) and the readers that print names only (ls -R) run and
// are shown to read nothing outside. The fixture first proves the leak is
// real by running the raw command outside the runner.
section('13. third round: a reader that follows the links it discovers while walking', function () {
  const { guardCheck } = require(SCRIPT);
  const CANARY3 = 'CANARY-ROUND3-' + process.pid + '-' + Date.now();
  const outside = path.join(sandbox, 'outside-r17');           // a sibling of proj, outside it
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'canary.txt'), CANARY3 + '\n');
  fs.mkdirSync(path.join(proj, 'sub'), { recursive: true });
  const link = (at, to) => { try { fs.symlinkSync(to, path.join(proj, at)); } catch (e) { /* exists */ } };
  link('dir-out', outside);                                    // a directory link to the outside folder
  link('sub/link.txt', path.join(outside, 'canary.txt'));      // a file link to the outside file, in a subfolder
  const noFileHolds = (r, needle) => fs.readdirSync(r.out).every((f) => outputText(path.join(r.out, f)).indexOf(needle) === -1);
  const walkRe = /follows symbolic links while walking/;

  // The leak is real: the raw command, outside the runner, reads the outside
  // file through a link it finds while walking. It walks a folder of its own
  // holding the same two links, because the project also holds earlier
  // sections' links to a folder outside every root (the home folder first),
  // and a raw walk of the project read that whole tree: 213 of the suite's
  // 223 seconds (review of #231, R13). The project's own link is checked to be
  // the same link, so the fixture the runner checks below use is live too.
  const walk = path.join(sandbox, 'walk-r17');
  fs.mkdirSync(path.join(walk, 'sub'), { recursive: true });
  try { fs.symlinkSync(outside, path.join(walk, 'dir-out')); } catch (e) { /* exists */ }
  try { fs.symlinkSync(path.join(outside, 'canary.txt'), path.join(walk, 'sub', 'link.txt')); } catch (e) { /* exists */ }
  const raw = spawnSync('grep', ['-R', CANARY3, '.'], { cwd: walk, encoding: 'utf8', env: ENV });
  check('fixture is live: a raw grep -R reads the outside canary through the directory link', raw.stdout.indexOf(CANARY3) !== -1, JSON.stringify(raw.stdout).slice(0, 200) + ' ' + raw.stderr.slice(0, 200));
  const rawFind = spawnSync('find', ['-L', '.', '-name', 'canary.txt'], { cwd: walk, encoding: 'utf8', env: ENV });
  check('fixture is live: a raw find -L names the outside file through the link', /dir-out\/canary\.txt/.test(rawFind.stdout), JSON.stringify(rawFind.stdout).slice(0, 200));
  const projLink = path.join(proj, 'dir-out');
  check('fixture is live: the project holds the same directory link to the outside folder', fs.lstatSync(projLink).isSymbolicLink() && fs.realpathSync(projLink) === fs.realpathSync(outside), projLink);

  // --- refused: each with a reason naming the flag, nothing run, nothing saved ---
  const refused = [
    ['grep-R', 'grep -R ' + CANARY3 + ' .', /grep -R/],
    ['grep-rnR', 'grep -rnR ' + CANARY3 + ' .', /grep -R/],
    ['grep-Rn', 'grep -Rn ' + CANARY3 + ' .', /grep -R/],
    ['grep-nR', 'grep -nR ' + CANARY3 + ' .', /grep -R/],
    ['grep-deref', 'grep --dereference-recursive ' + CANARY3 + ' .', /grep --dereference-recursive/],
    ['grep-der', 'grep --der ' + CANARY3 + ' .', /grep --dereference-recursive/],
    ['grep-S', 'grep -S ' + CANARY3 + ' .', /grep -S/],
    ['grep-rS', 'grep -rS ' + CANARY3 + ' .', /grep -S/],
    ['rg-L', 'rg -L ' + CANARY3 + ' .', /rg -L/],
    ['rg-nL', 'rg -nL ' + CANARY3 + ' .', /rg -L/],
    ['rg-follow', 'rg --follow ' + CANARY3 + ' .', /rg --follow/],
    ['rg-fol', 'rg --fol ' + CANARY3 + ' .', /rg --follow/],
    ['find-L', 'find -L . -name canary.txt', /find -L/],
    ['find-HL', 'find -HL . -name canary.txt', /find -L/],
    ['find-follow', 'find . -follow -name canary.txt', /find -follow/],
    ['diff-r', 'diff -r . sub', /diff -r/],
    ['diff-ur', 'diff -ur . sub', /diff -r/],
    ['diff-recursive', 'diff --recursive . sub', /diff --recursive/],
    ['diff-rec', 'diff --rec . sub', /diff --recursive/],
  ];
  const rr = runChecks(refused.map(([id, cmd]) => ({ id, check: cmd, expect: { exit: 0 } })), 'r17-refused', [], ENV_NO_PLUGIN);
  check('the refused run itself exits 0 with one JSON object', rr.status === 0 && rr.json !== null, rr.status + ' ' + rr.stderr.slice(0, 300));
  for (const [id, cmd, rx] of refused) {
    const row = rr.byId[id];
    check('refused with the symlink reason: ' + cmd.replace(CANARY3, 'CANARY'), !!row && row.verdict === 'error' && row.exit === null && row.stdoutFile === null && /^refused: /.test(row.detail) && rx.test(row.detail) && walkRe.test(row.detail), row ? JSON.stringify(row) : 'no row');
  }
  check('nothing was saved for any refused check', fs.readdirSync(rr.out).length === 0, fs.readdirSync(rr.out).join(','));

  // --- the cluster stops at a value-taking letter, and the named-link forms stay allowed ---
  const guardAllowed = [
    'grep -eR f.txt',                            // -e owns the rest of the word: the pattern R
    'grep -r x .', 'grep --recursive x .', 'grep -rn x .', 'grep --devices=skip x f.txt', 'grep -- -R f.txt',
    'rg -rL x f.txt',                            // -r (replace) owns the rest: the replacement L
    'rg --files', 'rg --fixed-strings x f.txt', 'rg --files-with-matches x f.txt',   // --fol is the shortest prefix: --files and --fixed-strings stay
    'find -H . -name canary.txt', 'find -P . -name canary.txt', 'find . -name canary.txt',
    'diff -Lr f.txt notes.md',                   // -L owns the rest: the label r
    'diff -u f.txt notes.md', 'diff --report-identical-files f.txt notes.md',
    'ls -R .', 'ls -RL .',
  ];
  for (const c of guardAllowed) check('still allowed: ' + c, guardCheck(c, proj) === null, guardCheck(c, proj));

  // --- run: the forms that follow only a named link read nothing outside ---
  const ran = [
    ['grep-r', 'grep -r ' + CANARY3 + ' .', { noMatch: CANARY3 }],
    ['grep-recursive', 'grep --recursive ' + CANARY3 + ' .', { noMatch: CANARY3 }],
    ['rg-plain', 'rg ' + CANARY3 + ' .', { noMatch: CANARY3 }],
    ['find-plain', 'find . -name canary.txt', { noMatch: 'canary\\.txt' }],
    ['find-H', 'find -H . -name canary.txt', { noMatch: 'canary\\.txt' }],
    ['diff-files', 'diff f.txt notes.md', { exit: 1 }],
    ['ls-R', 'ls -R .', { exit: 0 }],
  ];
  const rn = runChecks(ran.map(([id, cmd, expect]) => ({ id, check: cmd, expect })), 'r17-ran', [], ENV_NO_PLUGIN);
  for (const [id, cmd] of ran) {
    const row = rn.byId[id];
    const saved = savedFile(rn, id);
    check('ran (pass or fail, never error): ' + cmd.replace(CANARY3, 'CANARY'), !!row && (row.verdict === 'pass' || row.verdict === 'fail') && saved !== null, row ? JSON.stringify(row) : 'no row');
  }
  check('grep -r and rg: the saved output never holds the canary string', ['grep-r', 'grep-recursive', 'rg-plain'].every((id) => (savedFile(rn, id) || '').indexOf(CANARY3) === -1), ['grep-r', 'grep-recursive', 'rg-plain'].map((id) => JSON.stringify(savedFile(rn, id))).join(' '));
  check('grep -r: the noMatch verdict is pass (the walk ran cleanly and found nothing)', ['grep-r', 'grep-recursive'].every((id) => rn.byId[id] && rn.byId[id].verdict === 'pass'), verdicts(rn, ['grep-r', 'grep-recursive']));
  // rg is not installed everywhere: without it the check is a clean fail (exit 127), never an error.
  check('rg: the noMatch verdict is pass, or a fail on exit 127 where rg is not installed', !!rn.byId['rg-plain'] && (rn.byId['rg-plain'].verdict === 'pass' || (rn.byId['rg-plain'].verdict === 'fail' && rn.byId['rg-plain'].exit === 127)), JSON.stringify(rn.byId['rg-plain']));
  check('find without -L: the saved output does not name the outside file', ['find-plain', 'find-H'].every((id) => (savedFile(rn, id) || '').indexOf('canary.txt') === -1 && rn.byId[id].verdict === 'pass'), ['find-plain', 'find-H'].map((id) => JSON.stringify(savedFile(rn, id))).join(' '));
  check('diff f.txt notes.md runs and is pass on exit 1', !!rn.byId['diff-files'] && rn.byId['diff-files'].verdict === 'pass' && rn.byId['diff-files'].exit === 1, JSON.stringify(rn.byId['diff-files']));
  check('ls -R . runs and the saved output does not hold the canary string', !!rn.byId['ls-R'] && rn.byId['ls-R'].verdict === 'pass' && (savedFile(rn, 'ls-R') || '').indexOf(CANARY3) === -1, JSON.stringify(savedFile(rn, 'ls-R')).slice(0, 300));

  // --- second round: a reader that opens what a folder or a list hands it ---
  // diff on a folder opens every file it finds in it and follows a file
  // symlink by default, so dirA/x (a link to the outside canary) against
  // dirB/x (a plain file) printed the canary while the fence judged only the
  // two folder names. sort --files0-from opens every NUL-terminated name it
  // reads, and find -printf '%l' prints the links' outside targets as names,
  // so the pipe reached the canary too; so did a project file holding the
  // outside path. wc --files0-from, file -f and find -files0-from open or
  // walk what a list names the same way (counts, types and names only) and
  // are refused for the same reason.
  fs.mkdirSync(path.join(proj, 'dirA'), { recursive: true });
  fs.mkdirSync(path.join(proj, 'dirB'), { recursive: true });
  link('dirA/x', path.join(outside, 'canary.txt'));            // a file link to the outside canary
  write('dirB/x', 'plain\n');
  write('list.txt', path.join(outside, 'canary.txt') + '\0');  // a NUL-terminated outside name
  const rawDiff = spawnSync('diff', ['dirA', 'dirB'], { cwd: proj, encoding: 'utf8', env: ENV });
  check('fixture is live: a raw diff of the two folders reads the outside canary through the file link', rawDiff.stdout.indexOf(CANARY3) !== -1, JSON.stringify(rawDiff.stdout).slice(0, 200) + ' ' + rawDiff.stderr.slice(0, 200));
  const rawSort = spawnSync('bash', ['-c', "find . -type l -xtype f -printf '%l\\0' | sort --files0-from=-"], { cwd: proj, encoding: 'utf8', env: ENV });
  check('fixture is live: a raw find -printf %l piped into sort --files0-from=- reads the outside canary', rawSort.stdout.indexOf(CANARY3) !== -1, JSON.stringify(rawSort.stdout).slice(0, 200) + ' ' + rawSort.stderr.slice(0, 200));

  const refused2 = [
    ['diff-dirs', 'diff dirA dirB', /diff on the folder 'dirA'/],
    ['diff-dirs-rev', 'diff dirB dirA', /diff on the folder 'dirB'/],
    ['diff-dirs-slash', 'diff dirA/ dirB/', /diff on the folder 'dirA\/'/],
    ['diff-N', 'diff -N dirA dirB', /diff on the folder 'dirA'/],
    ['diff-y', 'diff -y dirA dirB', /diff on the folder 'dirA'/],
    ['diff-from-file', 'diff --from-file=dirB dirA', /diff on the folder 'dirB'/],
    ['diff-fr', 'diff --fr=dirB dirA', /diff on the folder 'dirB'/],
    ['diff-to-file-word', 'diff --to-file dirB dirA', /diff on the folder 'dirB'/],
    ['diff-one-dir', 'diff dirA dirB/x', /diff on the folder 'dirA'/],
    ['find-sort-pipe', "find . -type l -xtype f -printf '%l\\0' | sort --files0-from=-", /sort --files0-from/],
    ['git-show-sort-pipe', 'git show HEAD:canary_link | sort --files0-from=-', /sort --files0-from/],
    ['git-cat-sort-pipe', 'git cat-file -p HEAD:dirA/x | sort --files0-from=-', /sort --files0-from/],
    ['sort-files0', 'sort --files0-from=list.txt', /sort --files0-from/],
    ['sort-fil', 'sort --fil=list.txt', /sort --files0-from/],
    ['sort-files0-word', 'sort --files0-from list.txt', /sort --files0-from/],
    ['wc-files0', 'wc --files0-from=list.txt', /wc --files0-from/],
    ['wc-f', 'wc --f=list.txt', /wc --files0-from/],
    ['file-f', 'file -f list.txt', /file -f/],
    ['file-bf', 'file -bf list.txt', /file -f/],
    ['file-files-from', 'file --files-from list.txt', /file -f/],
    ['file-fprefix', 'file --f list.txt', /file -f/],
    ['find-files0', 'find -files0-from list.txt -name canary.txt', /find -files0-from/],
  ];
  const listRe = /which the read fence cannot judge/;
  const rr2 = runChecks(refused2.map(([id, cmd]) => ({ id, check: cmd, expect: { exit: 0 } })), 'r17-refused-2', [], ENV_NO_PLUGIN);
  check('the second refused run itself exits 0 with one JSON object', rr2.status === 0 && rr2.json !== null, rr2.status + ' ' + rr2.stderr.slice(0, 300));
  for (const [id, cmd, rx] of refused2) {
    const row = rr2.byId[id];
    check('refused, the reason naming the flag or folder: ' + cmd, !!row && row.verdict === 'error' && row.exit === null && row.stdoutFile === null && /^refused: /.test(row.detail) && rx.test(row.detail) && listRe.test(row.detail), row ? JSON.stringify(row) : 'no row');
  }
  check('nothing was saved for any second-round refused check', fs.readdirSync(rr2.out).length === 0, fs.readdirSync(rr2.out).join(','));

  const guardAllowed2 = [
    'diff dirB/x f.txt', 'diff --from-file=f.txt notes.md', 'diff --to-file=f.txt notes.md', 'diff -L label dirB/x f.txt',   // files, not folders
    'sort --field-separator=, f.txt', 'sort --fie=, f.txt', 'sort -k1 f.txt', 'sort -u f.txt',                               // --fil is the shortest prefix: --fie stays
    'wc -l f.txt', 'wc --lines f.txt', 'wc --words f.txt',
    'file f.txt', 'file -b f.txt', 'file -i f.txt', 'file --mime-type f.txt',
    'find . -newer f.txt -name canary.txt', "find . -type l -printf '%l\\n'",                                           // names only
    'git show HEAD:f.txt', 'git cat-file -p HEAD:f.txt',
  ];
  for (const c of guardAllowed2) check('still allowed: ' + c, guardCheck(c, proj) === null, guardCheck(c, proj));
  check('a diff operand is judged by what it resolves to: the outside folder keeps its outside reason', /outside the project root/.test(guardCheck('diff dir-out dirB', proj) || ''), guardCheck('diff dir-out dirB', proj));

  const ran2 = [
    ['diff-files-2', 'diff dirB/x f.txt', { exit: 1 }],
    ['sort-plain', 'sort f.txt', { match: '^hello$' }],
    ['wc-plain', 'wc -l f.txt', { match: '^3' }],
    ['file-plain', 'file dirB/x', { match: 'text' }],
    ['find-link-names', "find . -type l -printf '%l\\n'", { match: 'canary\\.txt' }],
  ];
  const rn2 = runChecks(ran2.map(([id, cmd, expect]) => ({ id, check: cmd, expect })), 'r17-ran-2', [], ENV_NO_PLUGIN);
  for (const [id, cmd] of ran2) {
    const row = rn2.byId[id];
    check('ran and passed with named files: ' + cmd, !!row && row.verdict === 'pass' && savedFile(rn2, id) !== null, row ? JSON.stringify(row) : 'no row');
  }
  check('find -printf %l prints the outside target as a name and never its text', (savedFile(rn2, 'find-link-names') || '').indexOf(CANARY3) === -1, JSON.stringify(savedFile(rn2, 'find-link-names')).slice(0, 300));
  check('canary: the canary string reached no saved file of this section', noFileHolds(rr, CANARY3) && noFileHolds(rn, CANARY3) && noFileHolds(rr2, CANARY3) && noFileHolds(rn2, CANARY3));
  check('the outside canary file is intact after every run', fs.readFileSync(path.join(outside, 'canary.txt'), 'utf8') === CANARY3 + '\n' && fs.readdirSync(outside).length === 1, fs.readdirSync(outside).join(','));
  for (const l of ['dir-out', 'sub/link.txt', 'dirA/x']) { try { fs.unlinkSync(path.join(proj, l)); } catch (e) { /* gone */ } }
  for (const d of ['dirA', 'dirB']) fs.rmSync(path.join(proj, d), { recursive: true, force: true });
  fs.rmSync(path.join(proj, 'list.txt'), { force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

// --- 14. check first: run time, slow flag, re-run, results file (issue #231) ---
// A plan step's check runs before the work and after it (M17), and that loop
// needs three things the runner did not report: how long each check took (a
// slow suite is a finding, not a reason to wait), whether a failure survives a
// second run (a flip-flop must never read as green, M5), and a saved copy of
// the verdicts that a later tally can read. The flaky fixture is a project
// whose `npm test` fails on its first run and passes on its second, through a
// marker file its own script writes: the runner allows `npm test`, and no
// check may write a file itself. Every detail below is one line, because the
// release gate shows only the last 15 lines of a failing suite.
section('14. check first: run time, slow flag, re-run and results file (issue #231)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const firstRun = (r, id) => path.join(r.out, 'first-run', id + '.txt');

  // Run time and the slow flag: `sleep 1` under a 1500 ms limit is over half of it.
  const t = runChecks([
    { id: 'quick', check: 'true', expect: { exit: 0 } },
    { id: 'nap', check: 'sleep 1', expect: { exit: 0 } },
  ], 'timing', ['--timeout', '1500']);
  const quick = t.byId.quick || {};
  const nap = t.byId.nap || {};
  check('a check reports its run time in ms', Number.isInteger(quick.ms) && quick.ms >= 0 && Number.isInteger(nap.ms) && nap.ms >= 900, one(JSON.stringify([quick, nap])));
  check('a check over half its time limit is flagged slow', nap.slow === true && quick.slow === false && !!t.json && !!t.json.flags && t.json.flags.slow === 1, one(JSON.stringify(t.json)));

  // The flaky project: fails on its first run, passes on its second.
  const flakyProj = path.join(sandbox, 'flaky');
  fs.mkdirSync(path.join(flakyProj, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(flakyProj, 'package.json'), JSON.stringify({ name: 'flaky', version: '1.0.0', private: true, scripts: { test: 'node toggle.js' } }) + '\n');
  fs.writeFileSync(path.join(flakyProj, 'toggle.js'), "const fs = require('fs');\nif (fs.existsSync('.ran')) process.exit(0);\nfs.writeFileSync('.ran', 'x');\nconsole.log('first run fails');\nprocess.exit(1);\n");
  const flakyOut = path.join(flakyProj, 'reports', 'out-flaky');
  const f = run(['--checks', checksFile([{ id: 'suite', check: 'npm test', expect: { exit: 0 } }]), '--out', flakyOut, '--rerun-failures', '--timeout', '60000'], flakyProj);
  f.out = flakyOut;
  const suite = f.byId.suite || {};
  const finalRun = savedFile(f, 'suite');
  check('a failure that passes on re-run stays a fail, flagged flaky', suite.verdict === 'fail' && suite.flaky === true && !!f.json && f.json.summary.fail === 1 && f.json.summary.pass === 0 && !!f.json.flags && f.json.flags.flaky === 1 && finalRun !== null && lastLine(finalRun) === 'exit 0', one(JSON.stringify(f.json) + ' ' + f.stderr));
  const kept = fs.existsSync(firstRun(f, 'suite')) ? fs.readFileSync(firstRun(f, 'suite'), 'utf8') : null;
  check('the failing first run is kept under first-run', kept !== null && lastLine(kept) === 'exit 1' && /first run fails/.test(kept), one(String(kept)));

  // A failure that fails again is a plain fail, its first run kept too.
  const twice = runChecks([{ id: 'gone', check: 'test -f missing.txt', expect: { exit: 0 } }], 'rerun-twice', ['--rerun-failures']);
  const gone = twice.byId.gone || {};
  check('a failure that fails again on re-run is a plain fail, not flaky', gone.verdict === 'fail' && gone.flaky === false && fs.existsSync(firstRun(twice, 'gone')) && !!twice.json && !!twice.json.flags && twice.json.flags.flaky === 0, one(JSON.stringify(twice.json)));

  // A timed-out check is not re-run: that would spend the whole limit again.
  const started = Date.now();
  const late = runChecks([{ id: 'late', check: 'sleep 3', expect: { exit: 0 } }], 'rerun-timeout', ['--rerun-failures', '--timeout', '500']);
  const lateMs = Date.now() - started;
  const lateRow = late.byId.late || {};
  check('a timed-out check is not re-run', lateRow.verdict === 'fail' && lateRow.exit === 124 && lateRow.flaky === false && !fs.existsSync(firstRun(late, 'late')) && lateMs < 2500, one(JSON.stringify(lateRow) + ' in ' + lateMs + ' ms'));

  // Without the flag, nothing is re-run: review receipts keep their behavior.
  const plain = runChecks([{ id: 'gone', check: 'test -f missing.txt', expect: { exit: 0 } }], 'no-rerun');
  check('without --rerun-failures a failure is not re-run', !!plain.byId.gone && plain.byId.gone.verdict === 'fail' && plain.byId.gone.flaky !== true && !fs.existsSync(path.join(plain.out, 'first-run')), one(JSON.stringify(plain.json)));

  // The saved result: the printed JSON plus when it ran and at which commit,
  // and on each row the command and expect it ran with.
  const resultsFile = path.join(t.out, 'results.json');
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(resultsFile, 'utf8')); } catch (e) { saved = null; }
  const headNow = git(['rev-parse', 'HEAD']).trim();
  // A saved row also carries its run's `at` and `head` (#252), which the printed row does not.
  const printedRows = (rows) => rows.map((r) => { const o = Object.assign({}, r); delete o.check; delete o.expect; delete o.at; delete o.head; return o; });
  check('the result is also saved as results.json', !!saved && !!t.json && JSON.stringify(printedRows(saved.checks)) === JSON.stringify(t.json.checks) && JSON.stringify(saved.summary) === JSON.stringify(t.json.summary) && typeof saved.at === 'string' && !isNaN(Date.parse(saved.at)) && saved.head === headNow, one(saved ? JSON.stringify({ at: saved.at, head: saved.head }) : 'no results.json'));
  check('results.json rows carry the command and expect that ran', !!saved && saved.checks.length === 2 && saved.checks[1].check === 'sleep 1' && JSON.stringify(saved.checks[1].expect) === '{"exit":0}' && t.json && t.json.checks.every((r) => r.check === undefined), one(saved ? JSON.stringify(saved.checks) : 'no results.json'));
});

// --- 15. plan mode: lint, before and after, tally (issue #231) -----------------
// A plan's check lines are read and run by the runner itself, so no model
// copies a plan line into a checks file between the plan and the run: --lint
// names every line that would not run, --step/--phase runs one step's checks
// with that phase's expects and keeps the records under
// reports/checks/<plan>/step-<N>/<phase>/, and --tally reads the records back
// and says which steps were proved red then green (M17). The demo plan holds
// one step of each kind the lint and the tally must tell apart.
section('15. plan mode: lint, before and after, tally (issue #231)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  fs.mkdirSync(path.join(proj, 'plans'), { recursive: true });
  write('greet.txt', 'hello\n');
  write('plans/PLAN-demo.md', [
    '# Demo plan', '', '## Tasks', '',
    '- [ ] 🟥 **Step 1: Add a greeting** `[sequential]` → depends on: nothing',
    '  - [ ] 🟥 Add a second hello',
    '  - Check target `hello`: `grep -c hello greet.txt` - before `{"match": "^1$"}` - after `{"match": "^2$"}`',
    '  - Check guard `world`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '',
    '- [ ] 🟥 **Step 2: Notes** `[sequential]` → depends on: Step 1',
    '  - Check: no target - docs only',
    '',
    '- [ ] 🟥 **Step 3: Nothing named** `[sequential]` → depends on: Step 2',
    '  - [ ] 🟥 Something',
    '',
    '- [ ] 🟥 **Step 4: Twice** `[sequential]` → depends on: Step 3',
    '  - Check target `dup`: `true` - before `{"exit": 1}` - after `{"exit": 0}`',
    '  - Check guard `dup`: `true` - `{"exit": 0}`',
    '',
    '- [ ] 🟥 **Step 5: Writes** `[sequential]` → depends on: Step 4',
    '  - Check target `writes`: `touch canary-plan.txt` - before `{"exit": 1}` - after `{"exit": 0}`',
    '',
    '## Outcomes', '',
  ].join('\n'));
  const planArg = ['--plan', 'plans/PLAN-demo.md'];
  const problemsFor = (r, step) => (r.json && Array.isArray(r.json.problems) ? r.json.problems : []).filter((p) => String(p.step) === step).map((p) => p.problem).join(' | ');
  const recordDir = (step, phase) => path.join(proj, 'reports', 'checks', 'PLAN-demo', 'step-' + step, phase);
  const readResults = (step, phase) => { try { return JSON.parse(fs.readFileSync(path.join(recordDir(step, phase), 'results.json'), 'utf8')); } catch (e) { return null; } };
  const stepOf = (r, label) => (r.json && Array.isArray(r.json.steps) ? r.json.steps : []).find((s) => String(s.step) === label) || {};

  const lint = run(planArg.concat(['--lint']));
  check('plan lint flags a step with no target and no reason', lint.status === 0 && /no target/.test(problemsFor(lint, '3')) && problemsFor(lint, '1') === '' && problemsFor(lint, '2') === '', one(lint.stdout + lint.stderr));
  check('plan lint flags an id repeated within a step', /dup/.test(problemsFor(lint, '4')) && /more than once/.test(problemsFor(lint, '4')), one(problemsFor(lint, '4') || lint.stdout + lint.stderr));
  check('plan lint flags a command the guard would refuse', /refused: first word 'touch'/.test(problemsFor(lint, '5')) && !exists('canary-plan.txt'), one(problemsFor(lint, '5') || lint.stdout + lint.stderr));

  const before = run(planArg.concat(['--step', '1', '--phase', 'before']));
  const bHello = before.byId.hello || {};
  const bWorld = before.byId.world || {};
  const bSaved = readResults('1', 'before');
  check('a before phase passes when a target shows its stated failure', before.status === 0 && bHello.verdict === 'pass' && bHello.role === 'target' && bWorld.verdict === 'pass' && bWorld.role === 'guard' && !!bSaved && bSaved.phase === 'before' && String(bSaved.step) === '1', one(before.stdout + before.stderr));

  write('greet.txt', 'hello\nhello\n');   // the step's work
  const after = run(planArg.concat(['--step', '1', '--phase', 'after']));
  const aHello = after.byId.hello || {};
  const aWorld = after.byId.world || {};
  const aSaved = readResults('1', 'after');
  check('an after phase runs each guard with its one expect', after.status === 0 && aWorld.role === 'guard' && aWorld.verdict === 'pass' && aHello.verdict === 'pass' && !!aSaved && aSaved.phase === 'after', one(after.stdout + after.stderr));

  const tally1 = run(planArg.concat(['--tally']));
  // The same verdicts in the wrong order: the before record now looks newer.
  let swapped = false;
  if (bSaved && aSaved) {
    fs.writeFileSync(path.join(recordDir('1', 'before'), 'results.json'), JSON.stringify(Object.assign({}, bSaved, { at: new Date(Date.parse(aSaved.at) + 1000).toISOString() })) + '\n');
    swapped = true;
  }
  const tally2 = run(planArg.concat(['--tally']));
  check('tally proves a step only when before is older than after', stepOf(tally1, '1').status === 'proved' && swapped && stepOf(tally2, '1').status === 'unproved' && /older/.test(String(stepOf(tally2, '1').reasons)), one(JSON.stringify([stepOf(tally1, '1'), stepOf(tally2, '1')])));
  check('tally counts a no-target step with its reason', stepOf(tally1, '2').status === 'noTarget' && stepOf(tally1, '2').reason === 'docs only' && !!tally1.json && tally1.json.summary.noTarget === 1 && stepOf(tally1, '3').status === 'missing', one(JSON.stringify(tally1.json && tally1.json.summary) + ' ' + JSON.stringify(stepOf(tally1, '2'))));

  // A step the lint flags is never run, and a plan outside the project is never read.
  const refusedStep = run(planArg.concat(['--step', '5', '--phase', 'before']));
  check('a phase run refuses a step the lint flags, running nothing', refusedStep.status === 1 && /lint/.test(refusedStep.stderr) && !exists('canary-plan.txt') && !fs.existsSync(recordDir('5', 'before')), one(refusedStep.stdout + refusedStep.stderr));
  const outsidePlan = path.join(sandbox, 'PLAN-outside.md');
  fs.writeFileSync(outsidePlan, '- [ ] 🟥 **Step 1: Out** `[sequential]`\n  - Check: no target - none\n');
  const outside = run(['--plan', outsidePlan, '--lint']);
  check('plan mode reads only a plan inside the project', outside.status === 1 && /inside the project/.test(outside.stderr), one(outside.stdout + outside.stderr));

  // Issue #296: the lint also lists the files a plan names that are not in the
  // project, so /create-plan reads one list instead of running a shell loop
  // (a loop Claude Code cannot check before it runs, so every plan asked for
  // approval). The list is advisory: a step may name a file it is about to
  // create, so a missing path is never a lint problem. Each case checks for the
  // list first, so before the work the case is reported failed by name.
  fs.mkdirSync(path.join(sandbox, 'outside'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, 'outside', 'kept.md'), 'outside the project\n');
  write('plans/PLAN-paths.md', [
    '# Paths plan', '', '## Tasks', '',
    '- [ ] 🟥 **Step 1: Name some files** `[sequential]` → depends on: nothing',
    '  - [ ] 🟥 Read `plans/PLAN-paths.md` and write `notes/absent.md`',
    '  - [ ] 🟥 Edit `notes/absent.md` again, then read `../outside/kept.md`',
    '  - Check: no target - names files only',
    '',
    '## Outcomes', '',
  ].join('\n'));
  const paths = run(['--plan', 'plans/PLAN-paths.md', '--lint']);
  const missing = paths.json && Array.isArray(paths.json.missingPaths) ? paths.json.missingPaths : null;
  const missingAs = (p) => (missing || []).filter((m) => m && m.path === p);
  check('296: plan lint lists a path the plan names that is not in the project, with its line',
    !!missing && missingAs('notes/absent.md').length === 1 && missingAs('notes/absent.md')[0].line === 6 && missingAs('plans/PLAN-paths.md').length === 0,
    one(paths.stdout + paths.stderr));
  check('296: a path outside the project counts as missing',
    !!missing && missingAs('../outside/kept.md').length === 1 && missingAs('../outside/kept.md')[0].line === 7,
    one(paths.stdout + paths.stderr));
  check('296: a missing path is not a lint problem',
    !!missing && paths.status === 0 && Array.isArray(paths.json.problems) && paths.json.problems.length === 0 && !!paths.json.summary && paths.json.summary.problems === 0,
    one(paths.stdout + paths.stderr));
});

// --- 16. plan mode holds up: near misses, repeated steps, fences, links -------
// An adversarial pass over plan mode found ways a check could be dropped, or a
// step read as proved without its checks running: a near-miss check line
// skipped in silence, two steps with one number sharing a record folder, a
// heading inside a code fence ending a step, a no-target step's guards never
// judged, a record of an edited check or of another plan with the same file
// name counted as proof, a link on the record path sending a write or a delete
// outside reports/, and a malformed record crashing the tally. Each case below
// is one of those, and every detail is one line.
section('16. plan mode holds up: near misses, repeated steps, fences, links (issue #231)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const problemsAt = (r, step) => (r.json && Array.isArray(r.json.problems) ? r.json.problems : [])
    .filter((p) => (step === null ? p.step === null : String(p.step) === step)).map((p) => p.problem);
  const st = (r, label) => (r.json && Array.isArray(r.json.steps) ? r.json.steps : []).find((s) => String(s.step) === label) || {};

  write('plans/PLAN-edge.md', [
    '# Edge plan', '', '## Tasks', '',
    '- [ ] 🟥 **Step 1: Near misses** `[sequential]`',
    '  - Check target `t1`: `grep -c hello greet.txt` - before `{"match": "^2$"}` - after `{"match": "^3$"}`',
    '  - [ ] 🟥 Check guard `boxed`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  * Check guard `starred`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  - check guard `lower`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  - [ ] 🟥 Check that the page loads',
    '',
    '- [ ] 🟥 **Step 2: First two** `[sequential]`',
    '  - Check: no target - first',
    '- [ ] 🟥 **Step 2: Second two** `[sequential]`',
    '  - Check: no target - second',
    '',
    '- [ ] 🟥 **Step 3: Fenced** `[sequential]`',
    '  - Check: no target - a fence',
    '  ```markdown',
    '  ## Not a heading',
    '  - Check guard `fenced`: `grep -c world f.txt` - `{"match": "^9$"}`',
    '  ```',
    '  <!-- - Check guard `hidden`: `grep -c world f.txt` - `{"match": "^9$"}` -->',
    '  - Check guard `kept`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '',
    '## Outcomes', '',
  ].join('\n'));
  const lint = run(['--plan', 'plans/PLAN-edge.md', '--lint']);
  const p1 = problemsAt(lint, '1');
  check('plan lint flags a near-miss check line, not a plain subtask', lint.status === 0 && p1.length === 3 && p1.every((p) => /does not parse/.test(p)) && !p1.some((p) => /page loads/.test(p)), one(JSON.stringify(p1) + ' ' + lint.stderr));
  const twice = run(['--plan', 'plans/PLAN-edge.md', '--step', '2', '--phase', 'before']);
  check('plan lint flags a step number used twice, and a phase run refuses it', problemsAt(lint, '2').filter((p) => /more than once/.test(p)).length === 2 && twice.status === 1 && /more than once/.test(twice.stderr) && !fs.existsSync(path.join(proj, 'reports', 'checks', 'PLAN-edge', 'step-2')), one(JSON.stringify(problemsAt(lint, '2')) + ' ' + twice.stderr));
  const s3 = (lint.json && Array.isArray(lint.json.steps) ? lint.json.steps : []).find((s) => s.step === '3') || {};
  check('a code fence or comment inside a step is not read and does not end it', JSON.stringify(s3.guards) === '["kept"]' && s3.noTarget === 'a fence' && problemsAt(lint, '3').length === 0, one(JSON.stringify(s3) + ' ' + JSON.stringify(problemsAt(lint, '3'))));

  write('plans/PLAN-loose.md', [
    '## Tasks', '',
    '- [ ] 🟥 **Step 1: Fine** `[sequential]`',
    '  - Check: no target - fine',
    '- [ ] **Step 2: No mark** `[sequential]`',
    '  - Check guard `orphan`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '```',
    '- Check guard `unclosed`: `true` - `{"exit": 0}`',
  ].join('\n'));
  const loose = run(['--plan', 'plans/PLAN-loose.md', '--lint']);
  const outsideSteps = problemsAt(loose, null);
  const looseRun = run(['--plan', 'plans/PLAN-loose.md', '--step', '1', '--phase', 'before']);
  check('plan lint flags a step line that does not parse, a check line outside any step and an unclosed fence', outsideSteps.length === 3 && /step line that does not parse/.test(outsideSteps[0]) && /outside any step/.test(outsideSteps[1]) && /never closed/.test(outsideSteps[2]) && looseRun.status === 1 && /the plan has lint problems/.test(looseRun.stderr), one(JSON.stringify(outsideSteps) + ' ' + looseRun.stderr));

  // Records: a target step and a refactor (no target, one guard), run red then green.
  write('greet2.txt', 'hello\n');
  write('f2.txt', 'world\n');
  const tallyText = (cmd) => [
    '## Tasks', '',
    '- [ ] 🟥 **Step 1: Target** `[sequential]`',
    '  - Check target `n`: `' + cmd + '` - before `{"match": "^1$"}` - after `{"match": "^2$"}`',
    '- [ ] 🟥 **Step 2: Refactor** `[sequential]`',
    '  - Check: no target - a refactor',
    '  - Check guard `w`: `grep -c world f2.txt` - `{"match": "^1$"}`',
    '', '## Outcomes', '',
  ].join('\n');
  write('plans/PLAN-tally.md', tallyText('grep -c hello greet2.txt'));
  const tp = ['--plan', 'plans/PLAN-tally.md'];
  run(tp.concat(['--step', '1', '--phase', 'before']));
  run(tp.concat(['--step', '2', '--phase', 'before']));
  write('greet2.txt', 'hello\nhello\n');
  run(tp.concat(['--step', '1', '--phase', 'after']));
  run(tp.concat(['--step', '2', '--phase', 'after']));
  const t1 = run(tp.concat(['--tally']));
  write('f2.txt', 'gone\n');   // the refactor broke what its guard holds
  run(tp.concat(['--step', '2', '--phase', 'after']));
  const t2 = run(tp.concat(['--tally']));
  check("tally judges a no-target step's guards", st(t1, '1').status === 'proved' && st(t1, '2').status === 'noTarget' && st(t2, '2').status === 'unproved' && /guard 'w' failed after/.test(String(st(t2, '2').reasons)), one(JSON.stringify([st(t1, '1'), st(t1, '2'), st(t2, '2')])));

  // The plan's command edited after its runs: the records no longer stand for it.
  write('plans/PLAN-tally.md', tallyText('grep -c hello greet.txt'));
  const t3 = run(tp.concat(['--tally']));
  write('plans/PLAN-tally.md', tallyText('grep -c hello greet2.txt'));
  check('tally does not count a record whose command changed since it ran', st(t3, '1').status === 'unproved' && /different command/.test(String(st(t3, '1').reasons)), one(JSON.stringify(st(t3, '1'))));
  fs.mkdirSync(path.join(proj, 'other'), { recursive: true });
  write('other/PLAN-tally.md', tallyText('grep -c hello greet2.txt'));
  const t4 = run(['--plan', 'other/PLAN-tally.md', '--tally']);
  check('tally does not count a record written for another plan with the same name', st(t4, '1').status === 'unproved' && /written for plan/.test(String(st(t4, '1').reasons)), one(JSON.stringify(st(t4, '1'))));
  fs.writeFileSync(path.join(proj, 'reports', 'checks', 'PLAN-tally', 'step-1', 'after', 'results.json'), JSON.stringify({ at: new Date().toISOString(), checks: [null] }) + '\n');
  const t5 = run(tp.concat(['--tally']));
  check('a malformed record cannot count, and the tally does not crash', t5.status === 0 && st(t5, '1').status === 'unproved' && /cannot count/.test(String(st(t5, '1').reasons)), one(t5.stdout + t5.stderr));

  // A link on the record path: refused before anything is cleared or written,
  // and never read through by the tally.
  const elsewhere = path.join(sandbox, 'elsewhere');
  fs.mkdirSync(path.join(elsewhere, 'step-1', 'before'), { recursive: true });
  fs.writeFileSync(path.join(elsewhere, 'step-1', 'before', 'keep.txt'), 'canary\n');
  fs.mkdirSync(path.join(proj, 'reports', 'checks'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(proj, 'reports', 'checks', 'PLAN-link'));
  write('plans/PLAN-link.md', ['## Tasks', '', '- [ ] 🟥 **Step 1: Linked** `[sequential]`', '  - Check target `n`: `grep -c hello greet2.txt` - before `{"match": "^2$"}` - after `{"match": "^3$"}`', ''].join('\n'));
  const linked = run(['--plan', 'plans/PLAN-link.md', '--step', '1', '--phase', 'before']);
  const linkedTally = run(['--plan', 'plans/PLAN-link.md', '--tally']);
  check('a link on the record path is refused before anything is cleared or written', linked.status === 1 && /is a link/.test(linked.stderr) && fs.existsSync(path.join(elsewhere, 'step-1', 'before', 'keep.txt')) && !fs.existsSync(path.join(elsewhere, 'step-1', 'before', 'results.json')) && st(linkedTally, '1').status === 'unproved' && /is a link/.test(String(st(linkedTally, '1').reasons)), one(linked.stderr + ' ' + JSON.stringify(st(linkedTally, '1'))));

  const dirPlan = run(['--plan', 'plans', '--lint']);
  check('plan mode reads only a regular file', dirPlan.status === 1 && /regular file/.test(dirPlan.stderr), one(dirPlan.stdout + dirPlan.stderr));
  const roleRun = runChecks([{ id: 'r', check: 'true', expect: { exit: 0 }, role: 'target' }], 'role');
  check("a checks file's own role field is not copied onto its row", !!roleRun.byId.r && roleRun.byId.r.verdict === 'pass' && roleRun.byId.r.role === undefined, one(roleRun.stdout + roleRun.stderr));

  // A second adversarial pass: fences and comments read as CommonMark reads
  // them, a step line that is not bold, near misses with no Check word, no
  // bullet or a quote mark, two expects equal in another key order, a lines key
  // a run would ignore, and an Outcomes note that names a step.
  write('plans/PLAN-edge2.md', [
    '# Edge plan 2', '', '## Tasks', '',
    '- [ ] 🟥 **Step 1: Fences and comments** `[sequential]`',
    '  - Check target `t1`: `grep -c hello greet.txt` - before `{"match": "^2$"}` - after `{"match": "^3$"}`',
    '  ```npm test``` is the suite this step leans on.',
    '  - Check guard `g1`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  - [ ] 🟥 Add the config block:',
    '    ```json',
    '    {"a": 1}',
    '  - Check guard `g2`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  <!-->',
    '  - Check guard `g3`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  <!--->',
    '  - Check guard `g4`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  <!-- a --> <!-- b',
    '  - Check guard `hidden2`: `grep -c world f.txt` - `{"match": "^9$"}`',
    '  -->',
    '  - [ ] 🟥 Check `npm test` passes',
    '  - [ ] 🟥 Check guards still pass',
    '',
    '- [ ] 🟥 **Step 2: More near misses** `[sequential]`',
    '  - Check: no target - near misses',
    '  - Guard `missing-check`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  Check guard `no-bullet`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '  > - Check guard `quoted`: `grep -c world f.txt` - `{"match": "^1$"}`',
    '',
    '- [ ] 🟥 **Step 3: Key order** `[sequential]`',
    '  - Check target `ko`: `wc -l f.txt` - before `{"lines": {"min": 1, "max": 3}}` - after `{"lines": {"max": 3, "min": 1}}`',
    '  - Check guard `mx`: `grep -c world f.txt` - `{"lines": {"min": 1, "mx": 3}}`',
    '',
    '- [ ] 🟥 Step 4: Not bold `[sequential]`',
    '  - Check: no target - after a broken step line',
    '',
    '## Outcomes', '',
    '- **Step 2:** done, see the records',
    '- **Step 1 (`abc1234`).** notes',
    '',
  ].join('\n'));
  const lint2 = run(['--plan', 'plans/PLAN-edge2.md', '--lint']);
  const e1 = (lint2.json && Array.isArray(lint2.json.steps) ? lint2.json.steps : []).find((s) => s.step === '1') || {};
  check('a line opening with inline triple backticks is not a fence, and a fence in a list item ends with its item', Array.isArray(e1.guards) && e1.guards.indexOf('g1') !== -1 && e1.guards.indexOf('g2') !== -1, one(JSON.stringify(e1) + ' ' + lint2.stderr));
  check('an empty comment closes on its own line, and one reopened on a line hides what follows', JSON.stringify(e1.guards) === '["g1","g2","g3","g4"]' && problemsAt(lint2, '1').length === 0, one(JSON.stringify(e1.guards) + ' ' + JSON.stringify(problemsAt(lint2, '1'))));
  const e2 = problemsAt(lint2, '2');
  check("a near miss with no Check word, no bullet or a quote mark is flagged, and \"Check `npm test` passes\" is not", e2.length === 3 && e2.every((p) => /does not parse/.test(p)) && problemsAt(lint2, '1').length === 0, one(JSON.stringify(e2)));
  const e3 = problemsAt(lint2, '3');
  check('two expects equal in another key order, and a lines key a run would ignore, are lint problems', e3.length === 2 && e3.some((p) => /same expect before and after/.test(p)) && e3.some((p) => /only min and max/.test(p)), one(JSON.stringify(e3)));
  const e0 = problemsAt(lint2, null);
  const tally2 = run(['--plan', 'plans/PLAN-edge2.md', '--tally']);
  check('a step line that is not bold is flagged and ends the step above, while an Outcomes note naming a step is not', e0.length === 2 && /step line that does not parse/.test(e0[0]) && /Not bold/.test(e0[0]) && /outside any step/.test(e0[1]) && !e0.some((p) => /done, see the records|abc1234/.test(p)), one(JSON.stringify(e0)));
  check('the tally counts the problems outside any step in its summary', tally2.status === 0 && !!tally2.json && tally2.json.summary.problems === 2 && Array.isArray(tally2.json.problems) && tally2.json.problems.length === 2, one(tally2.stdout.slice(0, 300) + tally2.stderr));

  // An id named like an object property, and a record an older runner wrote
  // (no command on its rows): never a result that did not run, and named.
  write('greet3.txt', 'hello\n');
  const protoText = (extra) => ['## Tasks', '', '- [ ] 🟥 **Step 1: Proto** `[sequential]`', '  - Check target `n`: `grep -c hello greet3.txt` - before `{"match": "^1$"}` - after `{"match": "^2$"}`'].concat(extra).concat(['']).join('\n');
  write('plans/PLAN-proto.md', protoText([]));
  const pp = ['--plan', 'plans/PLAN-proto.md'];
  run(pp.concat(['--step', '1', '--phase', 'before']));
  write('greet3.txt', 'hello\nhello\n');
  run(pp.concat(['--step', '1', '--phase', 'after']));
  const p1t = run(pp.concat(['--tally']));
  const protoBefore = path.join(proj, 'reports', 'checks', 'PLAN-proto', 'step-1', 'before', 'results.json');
  let bare = null;
  try { bare = JSON.parse(fs.readFileSync(protoBefore, 'utf8')); } catch (e) { bare = null; }
  if (bare) {
    bare.checks = bare.checks.map((c) => { const o = Object.assign({}, c); delete o.check; delete o.expect; return o; });
    fs.writeFileSync(protoBefore, JSON.stringify(bare) + '\n');
  }
  const p2t = run(pp.concat(['--tally']));
  check('a record with no command on its rows is matched by id, and the tally notes it', st(p1t, '1').status === 'proved' && Array.isArray(st(p1t, '1').notes) && st(p1t, '1').notes.length === 0 && !!bare && st(p2t, '1').status === 'proved' && /names no command for n/.test(String(st(p2t, '1').notes)), one(JSON.stringify([st(p1t, '1'), st(p2t, '1')])));
  write('plans/PLAN-proto.md', protoText(['  - Check guard `constructor`: `grep -c hello greet3.txt` - `{"match": "^2$"}`']));
  const p3t = run(pp.concat(['--tally']));
  check('a check id named like an object property is never read as a result that ran', st(p3t, '1').status === 'unproved' && /guard 'constructor' has no before result/.test(String(st(p3t, '1').reasons)), one(JSON.stringify(st(p3t, '1'))));
});

// --- 17. a target that already passes proves nothing (review of #231, R1) ---
// A before expect and an after expect that both hold on one output let a step
// read as proved with no work done, which M17 says proves nothing. The before
// run judges each target's output against its after expect too, and a target
// that already meets it fails there, so the tally can never prove that step.
section('17. a target that already meets its after expect fails the before run (review of #231)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  write('greet4.txt', 'hello\n');
  write('plans/PLAN-already.md', ['## Tasks', '',
    '- [ ] 🟥 **Step 1: Already** `[sequential]`',
    '  - Check target `loose`: `grep -c hello greet4.txt` - before `{"match": "^[0-9]"}` - after `{"match": "^1$"}`',
    '',
    '- [ ] 🟥 **Step 2: Exclusive** `[sequential]`',
    '  - Check target `tight`: `grep -c hello greet4.txt` - before `{"match": "^1$"}` - after `{"match": "^2$"}`',
    ''].join('\n'));
  const ap = ['--plan', 'plans/PLAN-already.md'];
  const b1 = run(ap.concat(['--step', '1', '--phase', 'before']));
  const loose = b1.byId.loose || {};
  check('a target whose output already meets its after expect fails the before run', loose.verdict === 'fail' && /already meets its after expect/.test(loose.detail) && !loose.flaky, one(b1.stdout + b1.stderr));
  const b2 = run(ap.concat(['--step', '2', '--phase', 'before']));
  check('a target whose after expect does not hold yet still passes the before run', (b2.byId.tight || {}).verdict === 'pass', one(b2.stdout + b2.stderr));
  run(ap.concat(['--step', '1', '--phase', 'after']));
  const t = run(ap.concat(['--tally']));
  const s1 = (t.json && Array.isArray(t.json.steps) ? t.json.steps : []).find((s) => String(s.step) === '1') || {};
  check('the tally leaves a step whose target already passed unproved', s1.status === 'unproved' && /did not show its stated failure before/.test(String(s1.reasons)), one(JSON.stringify(s1)));
});

// --- 311. the lint warns about a test line that guesses its failure line -----
// Four plans guessed what a failing suite would print and guessed wrong, so a
// before run failed its own pattern and spent one of the step's three tries:
// the pattern held no failure word, or ran the word straight into the case's
// name where the suite prints a label (`reader: `), a dash or a `Failed:` list
// first. The lint now lists a warning for each such test target, never a
// problem, so no step is stopped by one. These cases are the rule's
// definition: the patterns that must warn and must not. Each case first needs
// `warnings` to be a list, so before the work every case fails by name.
section('311 warn: the plan lint warns about a test line that guesses its failure line (issue #311)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const la = (body) => '(?=[\\s\\S]*' + body + ')';
  const SAFE = '(?:FAIL|not ok)[^\\n]*';
  // The fix both warnings name, as the warning prints it.
  const FIX_RE = /\(\?:FAIL\|not ok\)\[\^\\n\]\*<name>/;
  let planN = 0;
  // Lint a plan of one step per row: a target running `npm test` (or the row's
  // own command) with the row's before expect, or a guard when row.guard.
  function lintOf(rows) {
    const rel = 'plans/PLAN-warn-' + (++planN) + '.md';
    const lines = ['## Tasks', ''];
    rows.forEach((row, i) => {
      lines.push('- [ ] 🟥 **Step ' + (i + 1) + ': Row ' + row.id + '** `[sequential]`');
      const cmd = row.check || 'npm test';
      if (row.guard) {
        lines.push('  - Check: no target - a guard only');
        lines.push('  - Check guard `' + row.id + '`: `' + cmd + '` - `' + JSON.stringify(row.before) + '`');
      } else {
        lines.push('  - Check target `' + row.id + '`: `' + cmd + '` - before `' + JSON.stringify(row.before) + '` - after `{"exit": 0}`');
      }
      lines.push('');
    });
    write(rel, lines.join('\n'));
    const r = run(['--plan', rel, '--lint']);
    const warnings = r.json && Array.isArray(r.json.warnings) ? r.json.warnings : null;
    const forId = (id) => (warnings || []).filter((w) => w && w.id === id);
    const counts = rows.map((row) => row.id + '=' + forId(row.id).length).join(' ');
    return { r, warnings, forId, counts, rel };
  }
  const exactlyOne = (l, id, re) => l.forId(id).length === 1 && re.test(String(l.forId(id)[0].warning));

  const noWord = lintOf([
    { id: 'dash', before: { match: la('test-pricing\\.js: exit 1') + la('- the discount rounds down') } },
    { id: 'bare', before: { match: 'the discount rounds down' } },
    { id: 'pytest', check: 'pytest -q', before: { match: 'the discount rounds down' } },
    { id: 'vitest', check: 'npx vitest run', before: { match: 'the discount rounds down' } },
  ]);
  check('311: lint warns on a test line with no failure word',
    !!noWord.warnings && ['dash', 'bare', 'pytest', 'vitest'].every((id) => exactlyOne(noWord, id, /guesses the failure line/) && /no failure word/.test(noWord.forId(id)[0].warning) && FIX_RE.test(noWord.forId(id)[0].warning))
      && noWord.forId('dash')[0].step === '1' && noWord.forId('dash')[0].line === 4,
    one(noWord.counts + ' ' + JSON.stringify(noWord.warnings) + noWord.r.stderr));

  const joined = lintOf([
    { id: 'plus', before: { match: la('x\\.js: exit 1') + la('FAIL +the discount rounds down') } },
    { id: 'group', before: { match: la('x\\.js: exit 1') + la('(?:FAIL +|- )the discount rounds down') } },
    { id: 'two', before: { match: la(SAFE + 'the discount rounds down') + la('FAIL +the tax rounds up') } },
  ]);
  check('311: lint warns when a failure word runs straight into the name',
    !!joined.warnings && ['plus', 'group', 'two'].every((id) => exactlyOne(joined, id, /no room on the line/) && FIX_RE.test(joined.forId(id)[0].warning)),
    one(joined.counts + ' ' + JSON.stringify(joined.warnings) + joined.r.stderr));

  const quiet = lintOf([
    { id: 'safe', before: { match: la('x\\.js: exit 1') + la(SAFE + 'the discount rounds down') } },
    { id: 'safe-two', before: { match: la('x\\.js: exit 1') + la(SAFE + 'the discount rounds down') + la(SAFE + 'the tax rounds up') } },
    { id: 'name-first', before: { match: 'the discount rounds down[^\\n]*FAILED' } },
    { id: 'grep', check: 'grep -c hello f.txt', before: { match: '- the discount rounds down' } },
    { id: 'exit', before: { exit: 1 } },
    { id: 'lint-run', check: 'npm run lint', before: { match: 'the discount rounds down' } },
    { id: 'guard', guard: true, before: { match: 'x\\.js: exit 0' } },
  ]);
  check('311: lint is quiet on the safe shape and on lines that are not test lines',
    !!quiet.warnings && quiet.warnings.length === 0 && !!quiet.r.json.summary && quiet.r.json.summary.warnings === 0 && quiet.r.json.summary.problems === 0,
    one(quiet.counts + ' ' + JSON.stringify(quiet.warnings) + ' ' + JSON.stringify(quiet.r.json && quiet.r.json.problems) + quiet.r.stderr));

  // A real phase run: a project whose `npm test` prints a FAIL line, and a
  // step whose target draws a warning. The warning is listed; the step runs.
  const wp = path.join(sandbox, 'warnproj');
  fs.mkdirSync(path.join(wp, 'plans'), { recursive: true });
  fs.mkdirSync(path.join(wp, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(wp, 'package.json'), JSON.stringify({ name: 'warnproj', version: '1.0.0', private: true, scripts: { test: 'node t.js' } }) + '\n');
  fs.writeFileSync(path.join(wp, 't.js'), "console.log('  FAIL demo case - not built yet');\nprocess.exit(1);\n");
  fs.writeFileSync(path.join(wp, 'plans', 'PLAN-warn.md'), ['## Tasks', '',
    '- [ ] 🟥 **Step 1: Warned** `[sequential]`',
    '  - Check target `demo`: `npm test` - before `{"match": "FAIL demo case"}` - after `{"exit": 0}`',
    ''].join('\n'));
  const wLint = run(['--plan', 'plans/PLAN-warn.md', '--lint'], wp);
  const wRun = run(['--plan', 'plans/PLAN-warn.md', '--step', '1', '--phase', 'before', '--timeout', '60000'], wp);
  const wl = wLint.json && Array.isArray(wLint.json.warnings) ? wLint.json.warnings : null;
  check('311: a warning is not a problem and stops no step',
    !!wl && wl.length === 1 && wl[0].id === 'demo' && wLint.json.summary.warnings === 1 && wLint.json.summary.problems === 0 && wLint.json.problems.length === 0
      && wRun.status === 0 && (wRun.byId.demo || {}).verdict === 'pass',
    one(JSON.stringify(wl) + ' ' + wLint.stderr + ' | ' + wRun.stdout + wRun.stderr));

  // The four recorded slips as first written, then each rewritten in the safe
  // shape. Sources (plans/ is not tracked; each line is rebuilt from its
  // plan's fixed line and the Outcomes note naming what it first was):
  //   #244 PLAN-issue-244-245.md Step 2 `limit-drift`: expected `- paste limit:`
  //   #265 PLAN-issue-265-266.md `bring-home-suite`: `FAIL +`, widened to `(?:FAIL +|- )`
  //   #268 PLAN-issue-268.md `parity-suite`: `(?:FAIL +|- )`, widened for `Failed: `
  //   #309 PLAN-issue-309-310.md `309-guard`: `(?:FAIL +|- )`, widened for `reader: `
  const slips = [
    ['244', 'test-prompt-parity', '- ', 'paste limit: upgrade-audit'],
    ['265', 'test-merge-check', 'FAIL +', 'bring-home: a record the main copy lacks is copied'],
    ['268', 'test-prompt-parity', '(?:FAIL +|- )', 'the seed README lists the nine files under a heading that counts them'],
    ['309', 'test-push-guard', '(?:FAIL +|- )', '309: a single-quoted folder with a space is a standard push'],
  ];
  const slipRows = [];
  for (const [n, suite, prefix, name] of slips) {
    const exit = la(suite + '\\.js: exit 1');
    slipRows.push({ id: 'slip-' + n, check: 'npm test -- --suites scripts/' + suite + '.js', before: { match: exit + la(prefix + name) } });
    slipRows.push({ id: 'safe-' + n, check: 'npm test -- --suites scripts/' + suite + '.js', before: { match: exit + la(SAFE + name) } });
  }
  const slipLint = lintOf(slipRows);
  check('311: the four recorded slips each draw a warning and their rewrites draw none',
    !!slipLint.warnings && slips.every(([n]) => slipLint.forId('slip-' + n).length === 1 && slipLint.forId('safe-' + n).length === 0)
      && /no failure word/.test(String((slipLint.forId('slip-244')[0] || {}).warning))
      && ['265', '268', '309'].every((n) => /no room on the line/.test(String((slipLint.forId('slip-' + n)[0] || {}).warning))),
    one(slipLint.counts + ' ' + slipLint.r.stderr));

  const named = lintOf([
    { id: 'safe-named', before: { match: la('x\\.js: exit 1') + la(SAFE + 'a failing suite shows every FAIL line') } },
    { id: 'joined-named', before: { match: la('x\\.js: exit 1') + la('FAIL +a failing suite shows every FAIL line') } },
  ]);
  check('311: a case name that holds a failure word draws no warning of its own',
    !!named.warnings && named.forId('safe-named').length === 0 && named.forId('joined-named').length === 1 && named.warnings.length === 1,
    one(named.counts + ' ' + JSON.stringify(named.warnings) + named.r.stderr));

  const across = lintOf([
    { id: 'across', before: { match: 'FAIL[\\s\\S]*the discount rounds down' } },
    { id: 'apart', before: { match: la('FAIL') + la('the discount rounds down') } },
  ]);
  check('311: a word and a name joined across lines draw a warning and in separate lookaheads they do not',
    !!across.warnings && exactlyOne(across, 'across', /no room on the line/) && across.forId('apart').length === 0,
    one(across.counts + ' ' + JSON.stringify(across.warnings) + across.r.stderr));

  // Review of #311 (R2, R12, R13): the heavy cross AVA and Playwright print is
  // a failure word, a mocha run is not a test line (its default reporter prints
  // no failure word), a word inside a group that wraps the name still runs into
  // it, and a cross mark written inside a character class counts.
  const marks = lintOf([
    { id: 'heavy', before: { match: la('x\\.js: exit 1') + la('✘[^\\n]*the discount rounds down') } },
    { id: 'heavy-escaped', before: { match: '\\u2718[^\\n]*the discount rounds down' } },
    { id: 'mocha', check: 'npx mocha', before: { match: '1\\) the discount rounds down' } },
  ]);
  check('311 review: a heavy cross counts as a failure word, and a mocha run is not a test line',
    !!marks.warnings && marks.warnings.length === 0,
    one(marks.counts + ' ' + JSON.stringify(marks.warnings) + marks.r.stderr));
  const wrapped = lintOf([
    { id: 'wrapped', before: { match: la('(?:FAIL +the discount rounds down)') } },
    { id: 'nested', before: { match: la('((?:FAIL|not ok) +)the discount rounds down') } },
  ]);
  check('311 review: a failure word inside a group that wraps the name still draws the warning',
    !!wrapped.warnings && exactlyOne(wrapped, 'wrapped', /no room on the line/) && exactlyOne(wrapped, 'nested', /no room on the line/),
    one(wrapped.counts + ' ' + JSON.stringify(wrapped.warnings) + wrapped.r.stderr));
  const classed = lintOf([
    { id: 'class', before: { match: la('x\\.js: exit 1') + la('[✕✗][^\\n]*the discount rounds down') } },
    { id: 'class-joined', before: { match: '[✕✗] +the discount rounds down' } },
  ]);
  check('311 review: a cross mark inside a character class counts as a failure word',
    !!classed.warnings && classed.forId('class').length === 0 && exactlyOne(classed, 'class-joined', /no room on the line/),
    one(classed.counts + ' ' + JSON.stringify(classed.warnings) + classed.r.stderr));

  // The plan command's own example is what plans copy: a warning that fired on
  // it would fire on every plan. Read the first {"match": ...} example in its
  // "The stated failure" paragraph and lint it as an npm test target.
  let example = null;
  let exampleWhy = 'no "The stated failure" paragraph in create-plan.md';
  const para = fs.readFileSync(path.join(REPO, '.claude', 'commands', 'create-plan.md'), 'utf8').split('\n').find((l) => l.startsWith('**The stated failure.**'));
  const span = para ? /`(\{"match": "(?:[^"\\]|\\.)*"\})`/.exec(para) : null;
  if (para) exampleWhy = span ? '' : 'no {"match": ...} example in the paragraph';
  if (span) { try { example = JSON.parse(span[1]); } catch (e) { exampleWhy = 'the example is not JSON: ' + e.message; } }
  const ex = example ? lintOf([{ id: 'example', before: example }]) : null;
  check('311: the example test line in the plan command draws no warning',
    !!ex && !!ex.warnings && ex.warnings.length === 0 && ex.r.json.summary.problems === 0,
    one(exampleWhy || (ex.counts + ' ' + JSON.stringify(ex.warnings) + ex.r.stderr)));
});

// --- 290. an after run its before record cannot prove is refused (issue #290) -
// A step's before run could be skipped with nothing noticing until the tally
// at the hand-off to review, when the step's work was committed and the step
// could never be proved. An after run now reads the step's before record first,
// the way the tally reads it, and refuses (exit 1, nothing run) when that record
// cannot prove the step, keeping one record of the miss beside the step's
// records, so the slip is caught at the step while its work is uncommitted.
// Each case uses a plan and a file of its own, and every detail is one line.
section('290 refuse: an after run its before record cannot prove is refused (issue #290)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const stepDir = (base) => path.join(proj, 'reports', 'checks', base, 'step-1');
  const recFile = (base, phase) => path.join(stepDir(base), phase, 'results.json');
  const missFile = (base) => path.join(stepDir(base), 'missed.json');
  const bytes = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return null; } };
  const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  const firstStep = (r) => (r.json && Array.isArray(r.json.steps) ? r.json.steps : []).find((s) => String(s.step) === '1') || {};
  // One plan per case, its step 1 carrying the check lines given; returns the
  // arguments for that step's phase runs.
  const planWith = (base, lines) => {
    write('plans/' + base + '.md', ['## Tasks', '', '- [ ] 🟥 **Step 1: Case** `[sequential]`'].concat(lines).concat(['']).join('\n'));
    return ['--plan', 'plans/' + base + '.md', '--step', '1'];
  };
  // A target that counts one line the step adds to its own file: 1 before, 2 after.
  const target = (file) => '  - Check target `n`: `grep -c one ' + file + '` - before `{"match": "^1$"}` - after `{"match": "^2$"}`';

  // No before record: the step's work was done first.
  write('r290a.txt', 'one\none\n');
  const pa = planWith('PLAN-r290a', [target('r290a.txt')]);
  const ra = run(pa.concat(['--phase', 'after']));
  check('290 refuse: an after run with no before record exits 1 and runs nothing',
    ra.status === 1 && ra.json === null && ra.stderr.trim().split('\n').length === 1 && /no before record/.test(ra.stderr)
      && ra.stderr.indexOf(path.join('PLAN-r290a', 'step-1', 'before', 'results.json')) !== -1 && !fs.existsSync(path.join(stepDir('PLAN-r290a'), 'after')),
    one(ra.stdout + ra.stderr));

  // A target that did not show its stated failure before: its output already
  // met the after expect (section 17's case), and the work went ahead anyway.
  write('r290b.txt', 'one\n');
  const pb = planWith('PLAN-r290b', ['  - Check target `loose`: `grep -c one r290b.txt` - before `{"match": "^[0-9]"}` - after `{"match": "^1$"}`']);
  run(pb.concat(['--phase', 'before']));
  const rb = run(pb.concat(['--phase', 'after']));
  check('290 refuse: a target that did not show its stated failure refuses the after run',
    rb.status === 1 && /did not show its stated failure before/.test(rb.stderr) && !fs.existsSync(path.join(stepDir('PLAN-r290b'), 'after')),
    one(rb.stdout + rb.stderr));

  // A check line edited after its before run: the record no longer stands for it.
  write('r290c.txt', 'one\n');
  write('r290c2.txt', 'one\n');
  const pc = planWith('PLAN-r290c', [target('r290c.txt')]);
  run(pc.concat(['--phase', 'before']));
  planWith('PLAN-r290c', [target('r290c2.txt')]);
  write('r290c2.txt', 'one\none\n');
  const rc = run(pc.concat(['--phase', 'after']));
  check('290 refuse: a row whose command changed since the before run refuses the after run',
    rc.status === 1 && /different command/.test(rc.stderr),
    one(rc.stdout + rc.stderr));

  // A refactor: guards only, and no before record.
  write('g290d.txt', 'keep\n');
  const pd = planWith('PLAN-r290d', ['  - Check: no target - a refactor', '  - Check guard `w`: `grep -c keep g290d.txt` - `{"match": "^1$"}`']);
  const rd = run(pd.concat(['--phase', 'after']));
  check('290 refuse: a guard-only step with no before record is refused',
    rd.status === 1 && /no before record/.test(rd.stderr) && !fs.existsSync(path.join(stepDir('PLAN-r290d'), 'after')),
    one(rd.stdout + rd.stderr));

  // A step proved once whose before record then stops proving it: the refusal
  // leaves both records byte for byte, and a second refusal keeps the first
  // miss record.
  write('r290e.txt', 'one\n');
  const pe = planWith('PLAN-r290e', [target('r290e.txt')]);
  run(pe.concat(['--phase', 'before']));
  write('r290e.txt', 'one\none\n');
  run(pe.concat(['--phase', 'after']));
  const eb = json(recFile('PLAN-r290e', 'before'));
  if (eb) {
    eb.checks = eb.checks.map((c) => Object.assign({}, c, { verdict: 'fail' }));
    fs.writeFileSync(recFile('PLAN-r290e', 'before'), JSON.stringify(eb) + '\n');
  }
  const beforeBytes = bytes(recFile('PLAN-r290e', 'before'));
  const afterBytes = bytes(recFile('PLAN-r290e', 'after'));
  const re1 = run(pe.concat(['--phase', 'after']));
  const firstMiss = bytes(missFile('PLAN-r290e'));
  const re2 = run(pe.concat(['--phase', 'after']));
  const miss = json(missFile('PLAN-r290e'));
  check('290 refuse: the refusal keeps a miss record and leaves the before and after folders as they were',
    re1.status === 1 && re2.status === 1 && !!eb && !!afterBytes
      && bytes(recFile('PLAN-r290e', 'before')) === beforeBytes && bytes(recFile('PLAN-r290e', 'after')) === afterBytes
      && !!miss && miss.plan === 'plans/PLAN-r290e.md' && String(miss.step) === '1' && !isNaN(Date.parse(miss.at))
      && Array.isArray(miss.reasons) && miss.reasons.some((x) => /did not show its stated failure before/.test(x))
      && firstMiss !== null && bytes(missFile('PLAN-r290e')) === firstMiss,
    one(re1.stderr + ' ' + JSON.stringify(miss)));

  // A no-target step with no guard has nothing to prove before or after. A run
  // with no checks saves no record, so the printed object shows it ran.
  const pf = planWith('PLAN-r290f', ['  - Check: no target - docs only']);
  const rf = run(pf.concat(['--phase', 'after']));
  check('290 refuse: a no-target step with no guard runs its after phase as before',
    rf.status === 0 && !!rf.json && rf.json.phase === 'after' && Array.isArray(rf.json.checks) && rf.json.checks.length === 0 && !fs.existsSync(missFile('PLAN-r290f')),
    one(rf.stdout + rf.stderr));

  // A guard already failing before the work is carried, not refused.
  write('r290g.txt', 'one\n');
  write('g290g.txt', 'nope\n');
  const pg = planWith('PLAN-r290g', [target('r290g.txt'), '  - Check guard `w`: `grep -c keep g290g.txt` - `{"match": "^1$"}`']);
  run(pg.concat(['--phase', 'before']));
  write('r290g.txt', 'one\none\n');
  const rg = run(pg.concat(['--phase', 'after']));
  check('290 refuse: a guard that failed before does not refuse the after run',
    rg.status === 0 && !!rg.byId.n && rg.byId.n.verdict === 'pass' && !!json(recFile('PLAN-r290g', 'after')) && !fs.existsSync(missFile('PLAN-r290g')),
    one(rg.stdout + rg.stderr));

  // A before record an older runner wrote (no command on its rows) is matched
  // by id, as the tally matches it.
  write('r290h.txt', 'one\n');
  const ph = planWith('PLAN-r290h', [target('r290h.txt')]);
  run(ph.concat(['--phase', 'before']));
  const hb = json(recFile('PLAN-r290h', 'before'));
  if (hb) {
    hb.checks = hb.checks.map((c) => { const o = Object.assign({}, c); delete o.check; delete o.expect; return o; });
    fs.writeFileSync(recFile('PLAN-r290h', 'before'), JSON.stringify(hb) + '\n');
  }
  write('r290h.txt', 'one\none\n');
  const rh = run(ph.concat(['--phase', 'after']));
  check('290 refuse: an older before record with no command recorded is matched by id',
    !!hb && rh.status === 0 && !!rh.byId.n && rh.byId.n.verdict === 'pass' && !fs.existsSync(missFile('PLAN-r290h')),
    one(rh.stdout + rh.stderr));

  // The refusal and the tally read a before record through one judgment, so
  // every refused step is unproved in the tally for the reason the refusal gave.
  const refused = [['PLAN-r290a', ra, /no before record/], ['PLAN-r290b', rb, /did not show its stated failure before/],
    ['PLAN-r290c', rc, /different command/], ['PLAN-r290d', rd, /no before record/], ['PLAN-r290e', re1, /did not show its stated failure before/]];
  const agree = refused.map(([base, r, why]) => {
    const t = firstStep(run(['--plan', 'plans/' + base + '.md', '--tally']));
    return { base, refused: r.status === 1 && why.test(r.stderr), tally: t.status === 'unproved' && why.test(String(t.reasons)) };
  });
  check('290 refuse: every refused step is unproved in the tally for the same before reason',
    agree.every((a) => a.refused && a.tally),
    one(JSON.stringify(agree)));
});

// --- 290. the owner's yes, and the count of misses and repairs (issue #290) ---
// A refused after run is repaired at the step when the session can put the
// work aside; when it cannot, the owner decides, and --owner-accepts records
// their words on the after run while the step stays unproved. The tally counts
// each miss and each miss a later before run repaired. The last case walks the
// whole repair through the real runner and the sandbox's git.
section("290 accept: the owner's yes, and the count of misses and repairs (issue #290)", function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const stepDir = (base) => path.join(proj, 'reports', 'checks', base, 'step-1');
  const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  const firstStep = (r) => (r.json && Array.isArray(r.json.steps) ? r.json.steps : []).find((s) => String(s.step) === '1') || {};
  const planWith = (base, lines) => {
    write('plans/' + base + '.md', ['## Tasks', '', '- [ ] 🟥 **Step 1: Case** `[sequential]`'].concat(lines).concat(['']).join('\n'));
    return ['--plan', 'plans/' + base + '.md', '--step', '1'];
  };
  const target = (file) => '  - Check target `n`: `grep -c one ' + file + '` - before `{"match": "^1$"}` - after `{"match": "^2$"}`';

  // The owner accepts a step whose before run was skipped.
  const words = 'keep it, the build was done in the design tool';
  write('a290a.txt', 'one\none\n');
  const pa = planWith('PLAN-a290a', [target('a290a.txt')]);
  const aa = run(pa.concat(['--phase', 'after', '--owner-accepts', words]));
  const aRec = json(path.join(stepDir('PLAN-a290a'), 'after', 'results.json'));
  check("290 accept: owner-accepts runs a refused after phase and records the owner's words",
    aa.status === 0 && !!aa.byId.n && aa.byId.n.verdict === 'pass' && !!aRec && aRec.ownerAccepts === words && !!json(path.join(stepDir('PLAN-a290a'), 'missed.json')),
    one(aa.stdout + aa.stderr));

  // The flag is for a refused step only, with words, on an after run.
  write('a290b.txt', 'one\n');
  const pb = planWith('PLAN-a290b', [target('a290b.txt')]);
  run(pb.concat(['--phase', 'before']));
  write('a290b.txt', 'one\none\n');
  const ab = run(pb.concat(['--phase', 'after', '--owner-accepts', 'not needed']));
  const noWords = run(pa.concat(['--phase', 'after', '--owner-accepts', '  ']));
  const onBefore = run(pb.concat(['--phase', 'before', '--owner-accepts', 'too soon']));
  check('290 accept: owner-accepts on a step its before record proves exits 1',
    ab.status === 1 && /proves it/.test(ab.stderr) && !fs.existsSync(path.join(stepDir('PLAN-a290b'), 'after'))
      && noWords.status === 1 && /words/.test(noWords.stderr) && onBefore.status === 1 && /--phase after/.test(onBefore.stderr),
    one([ab.stderr, noWords.stderr, onBefore.stderr].join(' | ')));

  // The tally keeps the accepted step unproved and says what the owner said.
  const ta = firstStep(run(['--plan', 'plans/PLAN-a290a.md', '--tally']));
  check("290 accept: the tally keeps an accepted step unproved with the owner's words in its reasons",
    ta.status === 'unproved' && String(ta.reasons).indexOf('the owner accepted it unproved at the step: ' + words) !== -1,
    one(JSON.stringify(ta)));

  // A miss repaired by a later before run: the work was done first, the after
  // run refused, the work set aside, the before run taken, the work put back.
  write('a290c.txt', 'one\none\n');
  const pc = planWith('PLAN-a290c', [target('a290c.txt')]);
  const missC = run(pc.concat(['--phase', 'after']));
  write('a290c.txt', 'one\n');
  run(pc.concat(['--phase', 'before']));
  write('a290c.txt', 'one\none\n');
  run(pc.concat(['--phase', 'after']));
  const sc = firstStep(run(['--plan', 'plans/PLAN-a290c.md', '--tally']));
  check('290 tally: a miss repaired by a later before run is proved and counted as repaired',
    missC.status === 1 && sc.status === 'proved' && sc.repaired === true && typeof sc.missed === 'string' && !isNaN(Date.parse(sc.missed)),
    one(JSON.stringify(sc)));

  // Three steps: one missed and repaired, one missed and left, one in order.
  write('plans/PLAN-a290d.md', ['## Tasks', '',
    '- [ ] 🟥 **Step 1: Repaired** `[sequential]`', target('a290d1.txt'), '',
    '- [ ] 🟥 **Step 2: Missed** `[sequential]`', target('a290d2.txt'), '',
    '- [ ] 🟥 **Step 3: In order** `[sequential]`', target('a290d3.txt'), ''].join('\n'));
  const pd = (n, phase) => ['--plan', 'plans/PLAN-a290d.md', '--step', n, '--phase', phase];
  write('a290d1.txt', 'one\none\n');
  run(pd('1', 'after'));
  write('a290d1.txt', 'one\n');
  run(pd('1', 'before'));
  write('a290d1.txt', 'one\none\n');
  run(pd('1', 'after'));
  write('a290d2.txt', 'one\none\n');
  run(pd('2', 'after'));
  write('a290d3.txt', 'one\n');
  run(pd('3', 'before'));
  write('a290d3.txt', 'one\none\n');
  run(pd('3', 'after'));
  const td = run(['--plan', 'plans/PLAN-a290d.md', '--tally']);
  const sum = td.json && td.json.summary ? td.json.summary : {};
  check('290 tally: the summary counts misses and repairs',
    sum.missed === 2 && sum.repaired === 1 && sum.proved === 2 && sum.unproved === 1,
    one(JSON.stringify(sum)));

  // The whole repair through git: the step's work is uncommitted, so the file's
  // last committed version is the state the before run should have seen.
  write('a290e.txt', 'one\n');
  git(['add', 'a290e.txt']);
  git(['commit', '-qm', 'a290e base']);
  const pe = planWith('PLAN-a290e', [target('a290e.txt')]);
  write('a290e.txt', 'one\none\n');
  const refusedE = run(pe.concat(['--phase', 'after']));
  const aside = path.join(sandbox, 'aside-a290e.txt');
  fs.copyFileSync(path.join(proj, 'a290e.txt'), aside);
  git(['checkout', 'HEAD', '--', 'a290e.txt']);
  const beforeE = run(pe.concat(['--phase', 'before']));
  fs.copyFileSync(aside, path.join(proj, 'a290e.txt'));
  const same = fs.readFileSync(aside, 'utf8') === read('a290e.txt');
  const afterE = run(pe.concat(['--phase', 'after']));
  const se = firstStep(run(['--plan', 'plans/PLAN-a290e.md', '--tally']));
  check('290 repair: setting the work aside, the before run, the work back and the after run prove the step',
    refusedE.status === 1 && beforeE.status === 0 && (beforeE.byId.n || {}).verdict === 'pass' && same
      && afterE.status === 0 && (afterE.byId.n || {}).verdict === 'pass' && se.status === 'proved' && se.repaired === true,
    one(JSON.stringify(se) + ' ' + refusedE.stderr));

  // The miss record's own guards (review of #290). A link where the step's
  // folder should be stops the record before anything is written through it.
  const elsewhere = path.join(sandbox, 'elsewhere-a290f');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.mkdirSync(path.join(proj, 'reports', 'checks', 'PLAN-a290f'), { recursive: true });
  try { fs.symlinkSync(elsewhere, stepDir('PLAN-a290f')); } catch (e) { /* exists */ }
  write('a290f.txt', 'one\none\n');
  const linked = run(planWith('PLAN-a290f', [target('a290f.txt')]).concat(['--phase', 'after']));
  check('290 miss record: a link at the step folder is refused and nothing is written through it',
    linked.status === 1 && /The miss was not recorded: \S+ is a link or not a folder/.test(linked.stderr) && fs.readdirSync(elsewhere).length === 0,
    one(linked.stderr));
  // The tally reads nothing through that link either: a miss file planted on
  // its far side is never counted, and the link is named in the step's notes.
  fs.writeFileSync(path.join(elsewhere, 'missed.json'), JSON.stringify({ plan: 'plans/PLAN-a290f.md', step: '1', at: new Date().toISOString() }));
  const linkedTally = firstStep(run(['--plan', 'plans/PLAN-a290f.md', '--tally']));
  check('290 miss record: the tally names a link at the step folder and counts no miss through it',
    linkedTally.missed === undefined && (linkedTally.notes || []).some((n) => /^the miss record cannot count: \S+ is a link or not a folder$/.test(n)),
    one(JSON.stringify(linkedTally)));

  // A miss file the runner did not write for this step is named in the tally's
  // notes and never counted: bad JSON, no valid time, another plan, a link.
  write('a290g.txt', 'one\n');
  const pg = planWith('PLAN-a290g', [target('a290g.txt')]);
  run(pg.concat(['--phase', 'before']));
  write('a290g.txt', 'one\none\n');
  run(pg.concat(['--phase', 'after']));
  const missFile = path.join(stepDir('PLAN-a290g'), 'missed.json');
  const tallyG = () => firstStep(run(['--plan', 'plans/PLAN-a290g.md', '--tally']));
  const withMiss = (text) => { fs.rmSync(missFile, { force: true }); fs.writeFileSync(missFile, text); return tallyG(); };
  const badJson = withMiss('{"plan": ');
  const noTime = withMiss(JSON.stringify({ plan: 'plans/PLAN-a290g.md', step: '1', at: 'never' }));
  const otherPlan = withMiss(JSON.stringify({ plan: 'plans/PLAN-other.md', step: '1', at: new Date().toISOString() }));
  fs.rmSync(missFile, { force: true });
  fs.writeFileSync(path.join(sandbox, 'miss-a290g.json'), JSON.stringify({ plan: 'plans/PLAN-a290g.md', step: '1', at: new Date().toISOString() }));
  fs.symlinkSync(path.join(sandbox, 'miss-a290g.json'), missFile);
  const viaLink = tallyG();
  const uncounted = (s, why) => s.status === 'proved' && s.missed === undefined && s.repaired === undefined
    && (s.notes || []).indexOf('the miss record cannot count: ' + why) !== -1;
  check("290 miss record: a miss file that is not the runner's own is named in the tally's notes and never counted",
    uncounted(badJson, 'missed.json is not valid JSON') && uncounted(noTime, 'missed.json has no valid time (at)')
      && uncounted(otherPlan, 'missed.json was written for another plan or step') && uncounted(viaLink, 'missed.json is a link or not a file'),
    one(JSON.stringify([badJson, noTime, otherPlan, viaLink])));
});

// --- 290. a green after run names the next step's before command (issue #290)
// Both of this repo's skipped before runs began right after a step's checkpoint,
// so a green after run prints `next`: the next step in plan order that has a
// target or a guard, and the exact command for its before run, naming the
// runner by the path it was run from. results.json never carries it: it is a
// pointer for the session, not evidence.
section('290 next: a green after run names the next step\'s before command (issue #290)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  const target = (file) => '  - Check target `n`: `grep -c one ' + file + '` - before `{"match": "^1$"}` - after `{"match": "^2$"}`';
  write('plans/PLAN-n290.md', ['## Tasks', '',
    '- [ ] 🟥 **Step 1: First** `[sequential]`', target('n290a.txt'), '',
    '- [ ] 🟥 **Step 2: Notes** `[sequential]`', '  - Check: no target - docs only', '',
    '- [ ] 🟥 **Step 3: Third** `[sequential]`', target('n290c.txt'), ''].join('\n'));
  const np = (n, phase) => ['--plan', 'plans/PLAN-n290.md', '--step', n, '--phase', phase, '--timeout', '600000'];
  write('n290a.txt', 'one\n');
  run(np('1', 'before'));
  write('n290a.txt', 'one\none\n');
  const a1 = run(np('1', 'after'));
  const nx = a1.json && a1.json.next ? a1.json.next : {};
  const saved = json(path.join(proj, 'reports', 'checks', 'PLAN-n290', 'step-1', 'after', 'results.json'));
  // A guard already failing before the work does not keep a run from green.
  write('plans/PLAN-n290b.md', ['## Tasks', '',
    '- [ ] 🟥 **Step 1: Broken guard** `[sequential]`', target('n290b.txt'), '  - Check guard `w`: `grep -c keep n290w.txt` - `{"match": "^1$"}`', '',
    '- [ ] 🟥 **Step 2: After it** `[sequential]`', target('n290b2.txt'), ''].join('\n'));
  write('n290b.txt', 'one\n');
  write('n290w.txt', 'nope\n');
  run(['--plan', 'plans/PLAN-n290b.md', '--step', '1', '--phase', 'before']);
  write('n290b.txt', 'one\none\n');
  const b1 = run(['--plan', 'plans/PLAN-n290b.md', '--step', '1', '--phase', 'after']);
  check('290 next: a green after run names the next step with checks and its before command',
    a1.status === 0 && nx.step === '3' && nx.name === 'Third' && / --plan plans\/PLAN-n290\.md --step 3 --phase before /.test(String(nx.command))
      && !!saved && saved.next === undefined && b1.status === 0 && !!b1.json && !!b1.json.next && b1.json.next.step === '2',
    one(a1.stdout + ' | ' + b1.stdout + b1.stderr));

  write('n290c.txt', 'one\n');
  run(np('3', 'before'));
  write('n290c.txt', 'one\none\n');
  const a3 = run(np('3', 'after'));
  check('290 next: the last step with checks prints no next',
    a3.status === 0 && !!a3.json && (a3.byId.n || {}).verdict === 'pass' && a3.json.next === undefined,
    one(a3.stdout + a3.stderr));

  write('plans/PLAN-n290d.md', ['## Tasks', '',
    '- [ ] 🟥 **Step 1: No work** `[sequential]`', target('n290d.txt'), '',
    '- [ ] 🟥 **Step 2: Later** `[sequential]`', target('n290d2.txt'), ''].join('\n'));
  write('n290d.txt', 'one\n');
  run(['--plan', 'plans/PLAN-n290d.md', '--step', '1', '--phase', 'before']);
  const d1 = run(['--plan', 'plans/PLAN-n290d.md', '--step', '1', '--phase', 'after']);
  check('290 next: an after run that is not green prints no next',
    d1.status === 0 && !!d1.json && (d1.byId.n || {}).verdict === 'fail' && d1.json.next === undefined,
    one(d1.stdout + d1.stderr));

  check('290 next: the command names the runner by the path it was run from',
    /^node /.test(String(nx.command)) && String(nx.command).indexOf(SCRIPT) !== -1 && / --timeout 600000$/.test(String(nx.command)),
    one(JSON.stringify(nx)));
});

// --- 248. the full test step's history (issue #248) ---------------------------
// A full test run used to keep its time only in the folder it wrote, so a suite
// that doubled in five days raised nothing. A --full run appends one row to the
// main copy's reports/checks/history.jsonl; a passing run over 1.5x the
// baseline is flagged once and becomes the new baseline. Each case runs in a
// repository of its own, so the history file starts empty.
function freshRepo(name) {
  const dir = path.join(sandbox, name);
  fs.mkdirSync(dir, { recursive: true });
  const g = (args, cwd) => execFileSync('git', args, { cwd: cwd || dir, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  g(['init', '-q']);
  g(['symbolic-ref', 'HEAD', 'refs/heads/main']);
  fs.writeFileSync(path.join(dir, 'f.txt'), 'hello\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'reports/\n');
  g(['add', '-A']);
  g(['commit', '-qm', 'init']);
  return { dir, git: g };
}
function historyRows(dir) {
  const file = path.join(dir, 'reports', 'checks', 'history.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
// Rewrite the newest row's baseline, so a growth case never waits on real time.
function pinBaseline(dir, ms) {
  const file = path.join(dir, 'reports', 'checks', 'history.jsonl');
  const all = historyRows(dir);
  all[all.length - 1].baselineMs = ms;
  fs.writeFileSync(file, all.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
function fullRun(dir, list, extra) {
  const out = path.join(dir, 'reports', 'out-' + (++counter));
  const r = run(['--checks', checksFile(list), '--out', out, '--full'].concat(extra || []), dir);
  r.out = out;
  return r;
}

section('248 history: a full run keeps its time and flags growth once (issue #248)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const h = freshRepo('h248');
  const list = [{ id: 'tests', check: 'grep -c hello f.txt', expect: { exit: 0 } }];

  const plain = run(['--checks', checksFile(list), '--out', path.join(h.dir, 'reports', 'out-plain')], h.dir);
  check('248 history: a --checks run without --full writes no history row', plain.status === 0 && historyRows(h.dir).length === 0, one(plain.stdout + plain.stderr));

  const a = fullRun(h.dir, list);
  const ra = historyRows(h.dir);
  check('248 history: a --full run appends one row with its time, commit, key and verdict',
    a.status === 0 && ra.length === 1 && typeof ra[0].ms === 'number' && ra[0].passed === true
      && /^[0-9a-f]{40,64}$/.test(String(ra[0].head)) && /^[0-9a-f]{64}$/.test(String(ra[0].key)) && !isNaN(Date.parse(ra[0].at)),
    one(a.stdout + a.stderr + JSON.stringify(ra)));
  check('248 history: the first passing run is its own baseline and flags nothing',
    ra.length === 1 && ra[0].baselineMs === ra[0].ms && !!a.json && a.json.flags.grew === 0 && !!a.json.cost && a.json.cost.baselineMs === null && a.json.cost.ms === ra[0].ms,
    one(a.stdout + JSON.stringify(ra)));

  pinBaseline(h.dir, 1);
  const b = fullRun(h.dir, list, ['--no-skip']);  // the tree is unchanged: a skip would prove nothing here
  const rb = historyRows(h.dir);
  check('248 history: a passing run over 1.5x the baseline sets flags.grew and names the old baseline',
    !!b.json && b.json.flags.grew === 1 && b.json.cost.baselineMs === 1 && rb.length === 2 && b.json.cost.ms === rb[1].ms,
    one(b.stdout + b.stderr));
  check('248 history: the run that grew becomes the new baseline', rb.length === 2 && rb[1].grew === true && rb[1].baselineMs === rb[1].ms, one(JSON.stringify(rb)));

  // Far under the baseline, so it also moves the baseline down (issue #249,
  // whose own cases below pin a run between two-thirds and 1.5x).
  pinBaseline(h.dir, 1e9);
  const c = fullRun(h.dir, list, ['--no-skip']);
  const rc = historyRows(h.dir);
  check('248 history: a run under 1.5x the baseline flags nothing',
    !!c.json && c.json.flags.grew === 0 && rc.length === 3 && rc[2].grew === false, one(c.stdout + JSON.stringify(rc[2])));

  // The same checks list failing: the key is the same, so the baseline is the
  // one it would move, and it must not.
  pinBaseline(h.dir, 1);
  fs.writeFileSync(path.join(h.dir, 'f.txt'), 'bye\n');
  const d = fullRun(h.dir, list);
  fs.writeFileSync(path.join(h.dir, 'f.txt'), 'hello\n');
  const rd = historyRows(h.dir);
  check('248 history: a failing run is recorded but never flags growth or moves the baseline',
    !!d.json && d.json.summary.fail === 1 && d.json.flags.grew === 0 && rd.length === 4 && rd[3].passed === false && rd[3].baselineMs === 1 && rd[3].key === rd[0].key,
    one(d.stdout + JSON.stringify(rd[3])));

  // A worktree's full run lands in the main copy's history, so the baseline
  // outlives the worktree.
  pinBaseline(h.dir, 1e9);
  const wt = path.join(sandbox, 'h248-wt');
  h.git(['worktree', 'add', '-q', '-b', 'wt', wt]);
  const w = fullRun(wt, list, ['--no-skip']);
  const rw = historyRows(h.dir);
  check('248 history: a run in a worktree appends to the main copy\'s history, not the worktree\'s',
    w.status === 0 && rw.length === 5 && historyRows(wt).length === 0, one(w.stdout + w.stderr));

  const all = run(['--history'], h.dir);
  const hs = all.json || {};
  const lastPass = rw.filter((x) => x.passed && !x.skipped).pop() || {};
  check('248 history: --history counts the runs, sums their time and lists each growth',
    all.status === 0 && hs.runs === 5 && hs.skipped === 0 && hs.totalMs === rw.reduce((s, x) => s + x.ms, 0)
      && hs.latestMs === lastPass.ms && hs.baselineMs === lastPass.baselineMs && Array.isArray(hs.grew) && hs.grew.length === 1 && hs.grew[0].baselineMs === 1,
    one(all.stdout + all.stderr));
  const since = run(['--history', '--since', rw[3].at], h.dir);
  check('248 history: --history --since leaves out the runs that started earlier', since.status === 0 && !!since.json && since.json.runs === 2 && since.json.grew.length === 0, one(since.stdout + since.stderr));
  const bad = run(['--history', '--since', 'not-a-time'], h.dir);
  check('248 history: --history refuses a --since that is not a time', bad.status === 1 && /--since/.test(bad.stderr), one(bad.stdout + bad.stderr));
  const none = run(['--history'], freshRepo('h248-empty').dir);
  check('248 history: --history with no history file reports nothing run', none.status === 0 && !!none.json && none.json.runs === 0 && none.json.latestMs === null && none.json.grew.length === 0, one(none.stdout + none.stderr));

  // A plan step's checks are never the full test step.
  fs.mkdirSync(path.join(h.dir, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(h.dir, 'plans', 'PLAN-h.md'), ['## Tasks', '',
    '- [ ] 🟥 **Step 1: H** `[sequential]`',
    '  - Check target `n`: `grep -c hello f.txt` - before `{"match": "^1$"}` - after `{"match": "^2$"}`', ''].join('\n'));
  const before = historyRows(h.dir).length;
  run(['--plan', 'plans/PLAN-h.md', '--step', '1', '--phase', 'before'], h.dir);
  check('248 history: a plan step run writes no history row', historyRows(h.dir).length === before, String(historyRows(h.dir).length));
  const mixed = run(['--plan', 'plans/PLAN-h.md', '--step', '1', '--phase', 'before', '--full'], h.dir);
  const alone = run(['--full'], h.dir);
  check('248 history: --full goes only with --checks', mixed.status === 1 && /--full/.test(mixed.stderr) && alone.status === 1, one(mixed.stderr + ' | ' + alone.stderr));

  // The history is appended to, so a link on its path is refused before
  // anything runs, and nothing lands where the link points.
  const l = freshRepo('h248-link');
  const away = fs.mkdtempSync(path.join(sandbox, 'away-'));
  fs.mkdirSync(path.join(l.dir, 'reports'), { recursive: true });
  fs.symlinkSync(away, path.join(l.dir, 'reports', 'checks'));
  const linked = fullRun(l.dir, list);
  check('248 history: a link on the history\'s path is refused and nothing is written through it',
    linked.status === 1 && /history/.test(linked.stderr) && fs.readdirSync(away).length === 0 && !fs.existsSync(linked.out),
    one(linked.stdout + linked.stderr + ' ' + fs.readdirSync(away)));
});

// --- 249. the baseline comes down after a speed-up (issue #249) ----------------
// The baseline only ever moved up, so a suite made three times faster kept the
// old time as its baseline, and the 1.5x growth flag could not fire until a run
// took longer than any before it. A passing run under two-thirds of the
// baseline becomes the new baseline, with no flag; a run between two-thirds
// and 1.5x keeps it. Each check sleeps one second, so a run's time is known to
// within its overhead, and the pinned baselines leave over a second of room.
// Growth past 1.5x is the 248 cases' above, unchanged.
section('249 baseline: a passing run under two-thirds of the baseline becomes the new baseline (issue #249)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const h = freshRepo('h249');
  const list = [{ id: 'nap', check: 'sleep 1', expect: { exit: 0 } }, { id: 'tests', check: 'grep -c hello f.txt', expect: { exit: 0 } }];
  fullRun(h.dir, list);

  pinBaseline(h.dir, 1400);   // a run of 1.0 s to 2.1 s is over two-thirds of it and under 1.5x
  const b = fullRun(h.dir, list, ['--no-skip']);
  const rb = historyRows(h.dir);
  check('249 baseline: a passing run between two-thirds and 1.5x of the baseline keeps it and flags nothing',
    !!b.json && b.json.flags.grew === 0 && rb.length === 2 && rb[1].passed === true && rb[1].baselineMs === 1400 && rb[1].grew === false,
    one(b.stdout + b.stderr + JSON.stringify(rb[1])));

  // Two fast passes in a row since #250: the first keeps the baseline, the second moves it.
  pinBaseline(h.dir, 9000);
  fullRun(h.dir, list, ['--no-skip']);
  const c = fullRun(h.dir, list, ['--no-skip']);
  const rc = historyRows(h.dir);
  check('249 baseline: passing runs under two-thirds of the baseline bring it down',
    rc.length === 4 && rc[3].passed === true && rc[3].baselineMs === Math.max(rc[2].ms, rc[3].ms) && rc[3].ms < 6000, one(JSON.stringify(rc[3])));
  check('249 baseline: the run that brought the baseline down raises no flag and names the old baseline',
    !!c.json && c.json.flags.grew === 0 && c.json.cost.baselineMs === 9000 && rc[3].grew === false && rc[3].againstMs === 9000,
    one(c.stdout + c.stderr));

  // The same list failing: a run cut short is no measure of the suite.
  pinBaseline(h.dir, 9000);
  fs.writeFileSync(path.join(h.dir, 'f.txt'), 'bye\n');
  const d = fullRun(h.dir, list);
  fs.writeFileSync(path.join(h.dir, 'f.txt'), 'hello\n');
  const rd = historyRows(h.dir);
  check('249 baseline: a failing run under two-thirds of the baseline never moves it',
    !!d.json && d.json.summary.fail === 1 && rd.length === 5 && rd[4].passed === false && rd[4].baselineMs === 9000, one(d.stdout + JSON.stringify(rd[4])));
});

// --- 250. one fast pass is not a speed-up (issue #250) -----------------------
// A single passing run under two-thirds of the baseline moved it down, so the next
// run at the old normal time could read as growth (1.5 x 2/3 is exactly one). The
// baseline now comes down only after two fast passes in a row, to the slower one.
section('250 baseline: the baseline comes down only after two fast passes in a row (issue #250)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const list = [{ id: 'nap', check: 'sleep 1', expect: { exit: 0 } }, { id: 'tests', check: 'grep -c hello f.txt', expect: { exit: 0 } }];

  const h = freshRepo('h250');
  fullRun(h.dir, list);
  pinBaseline(h.dir, 9000);
  const a = fullRun(h.dir, list, ['--no-skip']);
  const ra = historyRows(h.dir);
  check('250 baseline: one passing run under two-thirds keeps the baseline and flags nothing',
    !!a.json && a.json.flags.grew === 0 && ra.length === 2 && ra[1].passed === true && ra[1].ms < 6000 && ra[1].baselineMs === 9000 && ra[1].grew === false,
    one(JSON.stringify(ra[1])));
  const b = fullRun(h.dir, list, ['--no-skip']);
  const rb = historyRows(h.dir);
  check('250 baseline: the run after a single fast pass is still measured against the old baseline',
    !!b.json && b.json.cost.baselineMs === 9000 && rb.length === 3 && rb[2].againstMs === 9000 && rb[2].grew === false, one(JSON.stringify(rb[2])));
  check('250 baseline: a second fast pass in a row moves it to the slower of the two',
    rb.length === 3 && rb[2].passed === true && rb[2].baselineMs === Math.max(rb[1].ms, rb[2].ms), one(JSON.stringify(rb.slice(1))));

  // A failing run between the two fast passes measures nothing, so it does not break the pair.
  const g = freshRepo('g250');
  fullRun(g.dir, list);
  pinBaseline(g.dir, 9000);
  fullRun(g.dir, list, ['--no-skip']);
  fs.writeFileSync(path.join(g.dir, 'f.txt'), 'bye\n');
  fullRun(g.dir, list);
  fs.writeFileSync(path.join(g.dir, 'f.txt'), 'hello\n');
  fullRun(g.dir, list, ['--no-skip']);
  const rg = historyRows(g.dir);
  check('250 baseline: a failing run between two fast passes does not break the pair',
    rg.length === 4 && rg[2].passed === false && rg[2].baselineMs === 9000 && rg[3].passed === true && rg[3].baselineMs === Math.max(rg[1].ms, rg[3].ms),
    one(JSON.stringify(rg.slice(1))));
});

// --- 248. skip a full run on unchanged code (issue #248) ---------------------
// The loop ran the whole suite four times in one cycle on code that had not
// changed. A --full run whose working tree (edits and new files included) and
// checks list match the last passing run is skipped with a one-line note; it
// reads git without ever writing or locking the real index.
section('248 skip: a full run on unchanged code is skipped with a note (issue #248)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const s = freshRepo('s248');
  fs.writeFileSync(path.join(s.dir, 'g.txt'), 'gone soon\n');
  s.git(['add', 'g.txt']);
  s.git(['commit', '-qm', 'g']);
  const list = [{ id: 'tests', check: 'grep -c hello f.txt', expect: { exit: 0 } }];
  const skipped = (r) => !!(r.json && r.json.skipped);

  const a = fullRun(s.dir, list);
  const b = fullRun(s.dir, list);
  const rb = historyRows(s.dir);
  const saved = fs.existsSync(path.join(b.out, 'results.json')) ? JSON.parse(fs.readFileSync(path.join(b.out, 'results.json'), 'utf8')) : {};
  check('248 skip: a second run on an unchanged tree is skipped, with the note and the passing run\'s summary',
    !skipped(a) && skipped(b) && /^skipped: nothing changed since the passing run at /.test(String(b.json.skipped.note))
      && JSON.stringify(b.json.summary) === JSON.stringify(a.json.summary) && b.json.flags.grew === 0,
    one(b.stdout + b.stderr));
  check('248 skip: a skip still writes results.json, marked skipped', !!saved.skipped && saved.summary && saved.summary.fail === 0, one(JSON.stringify(saved)));
  check('248 skip: a skip writes a history row marked skipped that keeps the baseline',
    rb.length === 2 && rb[1].skipped === true && rb[1].baselineMs === rb[0].baselineMs && rb[1].key === rb[0].key, one(JSON.stringify(rb)));
  const hs = run(['--history'], s.dir).json || {};
  check('248 skip: --history counts the skip apart from the runs', hs.runs === 1 && hs.skipped === 1 && hs.totalMs === rb[0].ms, one(JSON.stringify(hs)));
  check('248 skip: the same list at another path (a fresh scratch folder) is the same list, so it skipped', rb.length === 2 && rb[0].key === rb[1].key, one(JSON.stringify(rb)));

  const forced = fullRun(s.dir, list, ['--no-skip']);
  check('248 skip: --no-skip always runs', !skipped(forced) && !!forced.json && forced.json.summary.pass === 1, one(forced.stdout + forced.stderr));

  fs.writeFileSync(path.join(s.dir, 'f.txt'), 'hello\nmore\n');
  const edited = fullRun(s.dir, list);
  const again = fullRun(s.dir, list);
  check('248 skip: an edit to a tracked file makes it run, and the run after that skips again', !skipped(edited) && skipped(again), one(edited.stdout + ' | ' + again.stdout));

  fs.writeFileSync(path.join(s.dir, 'new.txt'), 'new\n');
  const untracked = fullRun(s.dir, list);
  check('248 skip: a new untracked file makes it run', !skipped(untracked) && untracked.status === 0, one(untracked.stdout));

  fs.rmSync(path.join(s.dir, 'g.txt'));
  const deleted = fullRun(s.dir, list);
  check('248 skip: a deleted tracked file makes it run', !skipped(deleted) && deleted.status === 0, one(deleted.stdout));

  fs.chmodSync(path.join(s.dir, 'f.txt'), 0o755);
  const moded = fullRun(s.dir, list);
  check('248 skip: a file made executable makes it run', !skipped(moded), one(moded.stdout));

  const other = fullRun(s.dir, [{ id: 'tests', check: 'grep -c hello f.txt', expect: { match: '^1$' } }]);
  check('248 skip: a changed checks list makes it run', !skipped(other), one(other.stdout));

  fs.writeFileSync(path.join(s.dir, 'f.txt'), 'bye\n');
  const broke = fullRun(s.dir, list);
  const still = fullRun(s.dir, list);
  check('248 skip: a failing last run never skips, so the same failure runs again', !skipped(broke) && broke.json.summary.fail === 1 && !skipped(still) && still.json.summary.fail === 1, one(broke.stdout + ' | ' + still.stdout));
  fs.writeFileSync(path.join(s.dir, 'f.txt'), 'hello\n');

  // Must-never: the fingerprint reads git and never writes or locks the real
  // index. A staged change is the state a lock-taking command would rewrite.
  fs.writeFileSync(path.join(s.dir, 'staged.txt'), 'staged\n');
  s.git(['add', 'staged.txt']);
  fs.writeFileSync(path.join(s.dir, 'staged.txt'), 'staged, then edited\n');
  const idx = path.join(s.dir, '.git', 'index');
  const quiet = (args) => s.git(['--no-optional-locks'].concat(args));
  const snap = () => ({ bytes: fs.readFileSync(idx).toString('base64'), mtime: fs.statSync(idx).mtimeMs, staged: quiet(['ls-files', '-s']), status: quiet(['status', '--porcelain']) });
  const before = snap();
  const ran = fullRun(s.dir, list);
  const skip = fullRun(s.dir, list);
  const after = snap();
  check('248 skip: running and skipping leave the real index, its staged entries and the status as they were',
    !skipped(ran) && skipped(skip) && before.bytes === after.bytes && before.mtime === after.mtime && before.staged === after.staged && before.status === after.status,
    one(JSON.stringify({ ran: ran.stdout.slice(0, 80), skip: skip.stdout.slice(0, 80), same: before.bytes === after.bytes, mtime: [before.mtime, after.mtime] })));
  const lock = path.join(s.dir, '.git', 'index.lock');
  fs.writeFileSync(lock, '');
  const locked = fullRun(s.dir, list);
  const lockKept = fs.existsSync(lock);
  fs.rmSync(lock, { force: true });
  check('248 skip: with the index locked by another git process, the fingerprint still reads and the run still skips', locked.status === 0 && skipped(locked) && lockKept, one(locked.stdout + locked.stderr));

  // Outside a repository there is no fingerprint, so nothing is skipped.
  const nogit = path.join(sandbox, 'nogit248');
  fs.mkdirSync(path.join(nogit, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(nogit, 'f.txt'), 'hello\n');
  const n1 = fullRun(nogit, list);
  const n2 = fullRun(nogit, list);
  check('248 skip: outside a git repository nothing is skipped', n1.status === 0 && n2.status === 0 && !skipped(n1) && !skipped(n2) && historyRows(nogit).length === 2, one(n2.stdout + n2.stderr));

  // A plan step's checks never consult the history, so they always run.
  fs.mkdirSync(path.join(s.dir, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(s.dir, 'plans', 'PLAN-s.md'), ['## Tasks', '',
    '- [ ] 🟥 **Step 1: S** `[sequential]`',
    '  - Check target `n`: `grep -c hello f.txt` - before `{"match": "^1$"}` - after `{"match": "^2$"}`', ''].join('\n'));
  const p1 = run(['--plan', 'plans/PLAN-s.md', '--step', '1', '--phase', 'before'], s.dir);
  const p2 = run(['--plan', 'plans/PLAN-s.md', '--step', '1', '--phase', 'before'], s.dir);
  check('248 skip: a plan step run twice on the same tree runs both times', !!p1.json && !!p2.json && !p1.json.skipped && !p2.json.skipped && (p2.byId.n || {}).verdict === 'pass', one(p2.stdout + p2.stderr));
});

// --- 252 keep: results.json keeps every run's rows (issue #252, item 1) --------
// A review's recheck run writes into the same --out folder as the receipts that
// proved the finding. results.json used to be rewritten on every call, so the
// recheck deleted the row it was checking against (0 of 19 saved rechecks sat
// beside their original). Each call now appends its rows, every row carrying its
// own run's `at` and `head`, and a `runs` list keeps one entry per call.
section('252 keep: results.json keeps every run\'s rows (issue #252)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  const k = freshRepo('k252');
  const out = path.join(k.dir, 'reports', 'receipts', 'stamp');
  const file = path.join(out, 'results.json');
  const head1 = k.git(['rev-parse', 'HEAD']).trim();
  const first = run(['--checks', checksFile([{ id: 'code-1', check: 'grep -c hello f.txt', expect: { exit: 0 } },
    { id: 'code-2', check: 'test -f f.txt', expect: { exit: 0 } }]), '--out', out], k.dir);
  fs.writeFileSync(path.join(k.dir, 'f.txt'), 'hello again\n');
  k.git(['commit', '-qam', 'fix']);
  const head2 = k.git(['rev-parse', 'HEAD']).trim();
  const second = run(['--checks', checksFile([{ id: 'code-1-recheck', check: 'grep -c again f.txt', expect: { exit: 0 } },
    { id: 'code-1', check: 'grep -c hello f.txt', expect: { exit: 0 } }]), '--out', out], k.dir);
  const saved = readJson(file) || {};
  const rows = Array.isArray(saved.checks) ? saved.checks : [];
  const runs = Array.isArray(saved.runs) ? saved.runs : [];
  check('252 keep: two --checks calls into one --out keep both runs\' rows, the first run\'s first, each with its run\'s at and head',
    first.status === 0 && second.status === 0 && rows.map((r) => r.id).join(',') === 'code-1,code-2,code-1-recheck,code-1'
      && rows[0].head === head1 && rows[1].head === head1 && rows[2].head === head2 && rows[3].head === head2
      && runs.length === 2 && rows[0].at === runs[0].at && rows[2].at === runs[1].at && rows[2].check === 'grep -c again f.txt',
    one(JSON.stringify(saved)));
  check('252 keep: an id used in both calls keeps both rows', rows.filter((r) => r.id === 'code-1').length === 2, one(JSON.stringify(rows)));
  check('252 keep: runs holds one entry per call, and the top-level at, head, summary and flags are the latest call\'s',
    runs.length === 2 && runs[0].head === head1 && runs[1].head === head2 && saved.at === runs[1].at && saved.head === head2
      && !!second.json && JSON.stringify(saved.summary) === JSON.stringify(second.json.summary) && JSON.stringify(runs[1].summary) === JSON.stringify(second.json.summary)
      && JSON.stringify(saved.flags) === JSON.stringify(second.json.flags) && !!first.json && JSON.stringify(runs[0].summary) === JSON.stringify(first.json.summary),
    one(JSON.stringify({ at: saved.at, head: saved.head, runs })));
  check('252 keep: the printed object holds only this call\'s rows',
    !!second.json && second.json.checks.map((r) => r.id).join(',') === 'code-1-recheck,code-1' && second.json.runs === undefined
      && second.json.checks.every((r) => r.at === undefined && r.head === undefined),
    one(second.stdout));

  // A record written before #252 (no runs list, rows without at) counts as one run.
  const oldOut = path.join(k.dir, 'reports', 'receipts', 'old');
  fs.mkdirSync(oldOut, { recursive: true });
  fs.writeFileSync(path.join(oldOut, 'results.json'), JSON.stringify({ at: '2026-10-01T00:00:00.000Z', head: 'abc1234', checks: [{ id: 'ux-1', verdict: 'pass' }], summary: { pass: 1, fail: 0, error: 0 }, flags: { slow: 0, flaky: 0 } }) + '\n');
  run(['--checks', checksFile([{ id: 'ux-1-recheck', check: 'test -f f.txt', expect: { exit: 0 } }]), '--out', oldOut], k.dir);
  const was = readJson(path.join(oldOut, 'results.json')) || {};
  check('252 keep: a record from before #252 is kept as one run, its rows given its at and head',
    Array.isArray(was.runs) && was.runs.length === 2 && was.runs[0].at === '2026-10-01T00:00:00.000Z' && was.runs[0].head === 'abc1234'
      && Array.isArray(was.checks) && was.checks.length === 2 && was.checks[0].at === '2026-10-01T00:00:00.000Z' && was.checks[0].head === 'abc1234' && was.checks[1].id === 'ux-1-recheck',
    one(JSON.stringify(was)));

  // A file that is not a readable record is moved aside, never overwritten.
  const badOut = path.join(k.dir, 'reports', 'receipts', 'bad');
  fs.mkdirSync(badOut, { recursive: true });
  const list = checksFile([{ id: 'code-9', check: 'test -f f.txt', expect: { exit: 0 } }]);
  fs.writeFileSync(path.join(badOut, 'results.json'), 'not json, first\n');
  const bad1 = run(['--checks', list, '--out', badOut], k.dir);
  fs.writeFileSync(path.join(badOut, 'results.json'), 'not json, second\n');
  const bad2 = run(['--checks', list, '--out', badOut], k.dir);
  const fresh = readJson(path.join(badOut, 'results.json')) || {};
  const prev = (n) => { const p = path.join(badOut, 'results.prev-' + n + '.json'); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; };
  check('252 keep: an unreadable results.json becomes results.prev-1.json (then -2), with one stderr line, and the new record is written fresh',
    prev(1) === 'not json, first\n' && prev(2) === 'not json, second\n' && Array.isArray(fresh.runs) && fresh.runs.length === 1 && fresh.checks.length === 1
      && /results\.prev-1\.json/.test(bad1.stderr) && /results\.prev-2\.json/.test(bad2.stderr),
    one(bad1.stderr + ' | ' + bad2.stderr + ' | ' + JSON.stringify(fresh)));

  // A lock left behind by a run that crashed mid-save does not stop the next one.
  const lockOut = path.join(k.dir, 'reports', 'receipts', 'lock');
  fs.mkdirSync(lockOut, { recursive: true });
  const lock = path.join(lockOut, 'results.json.lock');
  fs.writeFileSync(lock, '');
  const old = new Date(Date.now() - 120000);
  fs.utimesSync(lock, old, old);
  const locked = run(['--checks', list, '--out', lockOut], k.dir);
  const lockSaved = readJson(path.join(lockOut, 'results.json')) || {};
  check('252 keep: a stale lock left by a crashed run is cleared and the record is still saved',
    locked.status === 0 && Array.isArray(lockSaved.checks) && lockSaved.checks.length === 1 && !fs.existsSync(lock), one(locked.stderr + ' ' + JSON.stringify(lockSaved)));

  // The --full skip writes its record through the same merge.
  const fullOut = path.join(k.dir, 'reports', 'full');
  const fullList = checksFile([{ id: 'tests', check: 'grep -c hello f.txt', expect: { exit: 0 } }]);
  const f1 = run(['--checks', fullList, '--out', fullOut, '--full'], k.dir);
  const f2 = run(['--checks', fullList, '--out', fullOut, '--full'], k.dir);
  const fullSaved = readJson(path.join(fullOut, 'results.json')) || {};
  check('252 keep: a --full skip record merges the same way and stays marked skipped',
    !!f1.json && !f1.json.skipped && !!f2.json && !!f2.json.skipped && !!fullSaved.skipped
      && Array.isArray(fullSaved.runs) && fullSaved.runs.length === 2 && fullSaved.runs[1].skipped === true && !fullSaved.runs[0].skipped
      && Array.isArray(fullSaved.checks) && fullSaved.checks.length === 2,
    one(JSON.stringify(fullSaved)));

  // A plan phase clears its own folder first, so its record is its own run only.
  fs.mkdirSync(path.join(k.dir, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(k.dir, 'plans', 'PLAN-k.md'), ['## Tasks', '',
    '- [ ] 🟥 **Step 1: K** `[sequential]`',
    '  - Check target `n`: `grep -c again f.txt` - before `{"match": "^1$"}` - after `{"match": "^2$"}`', ''].join('\n'));
  run(['--plan', 'plans/PLAN-k.md', '--step', '1', '--phase', 'before'], k.dir);
  run(['--plan', 'plans/PLAN-k.md', '--step', '1', '--phase', 'before'], k.dir);
  const phase = readJson(path.join(k.dir, 'reports', 'checks', 'PLAN-k', 'step-1', 'before', 'results.json')) || {};
  check('252 keep: a plan-phase run\'s record holds only its own run',
    Array.isArray(phase.checks) && phase.checks.length === 1 && Array.isArray(phase.runs) && phase.runs.length === 1 && phase.step === '1' && phase.phase === 'before',
    one(JSON.stringify(phase)));

  // A rerun under the same id saves over <id>.txt, so the earlier output is
  // moved to <id>.prev-1.txt first and the kept row names it (review R1): the
  // older row still points at what its own run saved.
  const sameOut = path.join(k.dir, 'reports', 'receipts', 'same-id');
  const sameList = checksFile([{ id: 'code-1', check: 'grep -n hello f.txt', expect: { exit: 0 } }]);
  fs.writeFileSync(path.join(k.dir, 'f.txt'), 'hello first\n');
  run(['--checks', sameList, '--out', sameOut], k.dir);
  fs.writeFileSync(path.join(k.dir, 'f.txt'), 'hello second\n');
  const again = run(['--checks', sameList, '--out', sameOut], k.dir);
  const sameRows = (readJson(path.join(sameOut, 'results.json')) || {}).checks || [];
  const body = (r) => { try { return fs.readFileSync(path.resolve(k.dir, r.stdoutFile), 'utf8'); } catch (e) { return ''; } };
  check('252 keep: a same-id rerun moves the earlier output to <id>.prev-1.txt, and the kept row names it',
    sameRows.length === 2 && /hello first/.test(body(sameRows[0])) && /hello second/.test(body(sameRows[1]))
      && /code-1\.prev-1\.txt$/.test(sameRows[0].stdoutFile || '') && /code-1\.txt$/.test(sameRows[1].stdoutFile || '')
      && !!again.json && /code-1\.txt$/.test(again.json.checks[0].stdoutFile || ''),
    one(JSON.stringify(sameRows)));

  // The same holds for a flaky row's kept first run, which its detail names.
  const flip = path.join(k.dir, 'flip');
  fs.mkdirSync(path.join(flip, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(flip, 'package.json'), JSON.stringify({ name: 'flip', version: '1.0.0', private: true, scripts: { test: 'node toggle.js' } }) + '\n');
  fs.writeFileSync(path.join(flip, 'toggle.js'), "const fs = require('fs');\nif (fs.existsSync('.ran')) process.exit(0);\nfs.writeFileSync('.ran', 'x');\nconsole.log('first run fails ' + fs.readFileSync('n.txt', 'utf8').trim());\nprocess.exit(1);\n");
  const flipOut = path.join(flip, 'reports', 'out');
  const flipList = checksFile([{ id: 'suite', check: 'npm test', expect: { exit: 0 } }]);
  for (const n of ['1', '2']) {
    fs.rmSync(path.join(flip, '.ran'), { force: true });
    fs.writeFileSync(path.join(flip, 'n.txt'), n + '\n');
    run(['--checks', flipList, '--out', flipOut, '--rerun-failures', '--timeout', '60000'], flip);
  }
  const flipRows = (readJson(path.join(flipOut, 'results.json')) || {}).checks || [];
  const named = (r) => { const m = /\((?:the failing run is )(first-run\/[^)]+)\)/.exec(String(r && r.detail)); return m ? m[1] : null; };
  const firstOf = (r) => { try { return fs.readFileSync(path.join(flipOut, named(r)), 'utf8'); } catch (e) { return ''; } };
  check('252 keep: a flaky rerun moves the earlier first-run/<id>.txt aside, and the kept row\'s detail names the moved file',
    flipRows.length === 2 && flipRows.every((r) => r.flaky === true) && named(flipRows[0]) === 'first-run/suite.prev-1.txt' && named(flipRows[1]) === 'first-run/suite.txt'
      && /fails 1/.test(firstOf(flipRows[0])) && /fails 2/.test(firstOf(flipRows[1])),
    one(JSON.stringify(flipRows)));
});

// --- 319 absence: a failed "missing" proof is marked with what it found ------
// A proof that passes only when its search finds nothing (a noMatch, a lines
// maximum of 0, an exit of 1 on a search, a count that must be ^0$) failed in
// three past reviews because the search matched something that was not about
// the claim: words from other sentences of one line, a longer name holding the
// searched one, a common word. The failure dropped a true finding before anyone
// read it. The runner now marks such a row `absence: true` with the lines it
// `found`, so the audit can send the finding to the double-check. A row whose
// command failed, or whose check looks for something present, is not marked.
section('319 absence: a failed "missing" proof is marked with what it found (issue #319)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  fs.mkdirSync(path.join(proj, 'fixtures-319'), { recursive: true });
  const wordsLine = 'The landing script renames the held folder before git starts. Each later step makes its own record in git\'s folder. Nothing in this paragraph pushes the branch to GitHub.';
  write('fixtures-319/words.md', '# Notes\n\n' + wordsLine + '\n');
  write('fixtures-319/ledger.md', 'The capture stage appends each row to reports/correction-backfill.jsonl once.\n');
  const labelLine = 'The old flag was killed for its label, and nothing replaced it.';
  write('fixtures-319/labels.md', '# History\n\n' + labelLine + '\n');
  const r = runChecks([
    { id: 'words', check: "grep -n 'renames.*makes.*branch' fixtures-319/words.md", expect: { noMatch: 'renames.*makes.*branch' } },
    { id: 'count', check: "grep -c 'backfill.json' fixtures-319/ledger.md", expect: { match: '^0$' } },
    { id: 'common', check: "grep -i 'token\\|label\\|tag' fixtures-319/labels.md", expect: { exit: 1 } },
    { id: 'present', check: 'grep -c hello f.txt', expect: { match: '^3$' } },
    { id: 'broken', check: 'grep -n zzz fixtures-319/missing.md', expect: { noMatch: 'zzz' } },
  ], 'absence');
  const row = (id) => r.byId[id] || {};
  const unmarked = (x) => !Object.prototype.hasOwnProperty.call(x, 'absence') && !Object.prototype.hasOwnProperty.call(x, 'found');
  const words = row('words');
  check('319: a missing proof that matched words from other sentences of one line is marked with the line it matched',
    words.verdict === 'fail' && words.absence === true && JSON.stringify(words.found) === JSON.stringify(['3:' + wordsLine]),
    one(JSON.stringify(words)));
  const count = row('count');
  check('319: a zero count that counted a longer name is marked as a missing proof with the count it found',
    count.verdict === 'fail' && count.absence === true && JSON.stringify(count.found) === JSON.stringify(['1']),
    one(JSON.stringify(count)));
  const common = row('common');
  check('319: a search expected to find nothing that found a common word is marked as a missing proof',
    common.verdict === 'fail' && common.absence === true && JSON.stringify(common.found) === JSON.stringify([labelLine]),
    one(JSON.stringify(common)));
  const present = row('present');
  check('319: a failed check that looks for something present is not marked',
    present.verdict === 'fail' && unmarked(present),
    one(JSON.stringify(present)));
  const broken = row('broken');
  check('319: a missing proof whose command failed is not marked',
    broken.verdict === 'fail' && broken.exit === 2 && unmarked(broken),
    one(JSON.stringify(broken)));
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(path.join(r.out, 'results.json'), 'utf8')); } catch (e) { saved = null; }
  const savedWords = saved && Array.isArray(saved.checks) ? saved.checks.find((c) => c && c.id === 'words') || {} : {};
  const savedPresent = saved && Array.isArray(saved.checks) ? saved.checks.find((c) => c && c.id === 'present') || {} : {};
  check('319: the saved results.json row carries the same absence and found fields',
    savedWords.absence === true && JSON.stringify(savedWords.found) === JSON.stringify(['3:' + wordsLine]) && unmarked(savedPresent),
    one(saved ? JSON.stringify(saved.checks) : 'no results.json'));

  // The other two shapes and the limits: a lines maximum of 0 keeps the
  // output's first lines, at most five, each cut at 300 characters; an exit of
  // 1 on a command that is not a search is not a missing proof.
  const longLines = [];
  for (let i = 1; i <= 7; i++) longLines.push('line ' + i + ' ' + 'x'.repeat(400));
  write('fixtures-319/long.md', longLines.join('\n') + '\n');
  const s = runChecks([
    { id: 'lines-zero', check: 'cat fixtures-319/long.md', expect: { lines: { max: 0 } } },
    { id: 'not-search', check: 'test -f f.txt', expect: { exit: 1 } },
  ], 'absence-shapes');
  const lz = s.byId['lines-zero'] || {};
  check('319: a lines maximum of 0 is marked with at most five found lines, each cut at 300 characters',
    lz.verdict === 'fail' && lz.absence === true && Array.isArray(lz.found) && lz.found.length === 5
      && lz.found.every((l, i) => l === longLines[i].slice(0, 300)),
    one(JSON.stringify(lz).slice(0, 300)));
  const ns = s.byId['not-search'] || {};
  check('319: an exit of 1 on a command that is not a search is not marked',
    ns.verdict === 'fail' && unmarked(ns),
    one(JSON.stringify(ns)));
});

// --- 330 shown: every --checks row carries its first output lines ------------
// A review fills each finding's proof line with the check and what its output
// showed. The runner's row carried no output lines for a passing check, so the
// session opened the saved files by hand, and a cd into the receipts folder
// voided three practice runs (issue #330). Every row of a --checks run now
// carries `shown`: the output's first three non-empty lines, each cut at 300
// characters. A plan step's run is unchanged.
section('330 shown: every --checks row carries its first output lines (issue #330)', function () {
  const one = (x) => String(x).replace(/\s+/g, ' ').slice(0, 300);
  fs.mkdirSync(path.join(proj, 'fixtures-330'), { recursive: true });
  const long = 'y'.repeat(400);
  write('fixtures-330/out.txt', '\n' + long + '\n\nbeta\n  \ngamma\ndelta\n');
  const r = runChecks([
    { id: 'passing', check: 'cat fixtures-330/out.txt', expect: { exit: 0 } },
    { id: 'failing', check: 'cat fixtures-330/out.txt', expect: { match: '^nowhere$' } },
    { id: 'quiet', check: 'grep -c zzz fixtures-330/out.txt', expect: { match: '^0$' } },
  ], 'shown-330');
  const want = JSON.stringify([long.slice(0, 300), 'beta', 'gamma']);
  const pass = r.byId.passing || {};
  const fail = r.byId.failing || {};
  const quiet = r.byId.quiet || {};
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(path.join(r.out, 'results.json'), 'utf8')); } catch (e) { saved = null; }
  const savedPass = saved && Array.isArray(saved.checks) ? saved.checks.find((c) => c && c.id === 'passing') || {} : {};
  check('330: a checks row carries its first output lines as shown',
    pass.verdict === 'pass' && JSON.stringify(pass.shown) === want && JSON.stringify(fail.shown) === want
      && JSON.stringify(quiet.shown) === JSON.stringify(['0']) && JSON.stringify(savedPass.shown) === want,
    one(JSON.stringify([pass, fail, quiet])));

  write('fixtures-330/g.txt', 'world\n');
  write('plans/PLAN-shown330.md', [
    '## Tasks', '',
    '- [ ] 🟥 **Step 1: Guard only** `[sequential]`',
    '  - Check: no target - a guard only',
    '  - Check guard `world`: `grep -c world fixtures-330/g.txt` - `{"match": "^1$"}`',
    '', '## Outcomes', '',
  ].join('\n'));
  const p = run(['--plan', 'plans/PLAN-shown330.md', '--step', '1', '--phase', 'before']);
  const prow = p.byId.world || {};
  check('330: a plan run row carries no shown lines',
    p.status === 0 && prow.verdict === 'pass' && !Object.prototype.hasOwnProperty.call(prow, 'shown'),
    one(p.stdout + ' ' + p.stderr));
});

section('812. allowed reading flags only: git grep, git config, curl, jq, make, the test runners and the toolkit scripts', function () {
  const { guardCheck } = require(SCRIPT);
  // Every refusal is matched to the new rule's own words, so a check refused
  // for another reason (a path outside the project) cannot pass these cases.
  // Paths name files inside the sandbox project for the same reason.
  write('f.txt', 'hello\n');
  write('f.json', '{"env":1}\n');
  const judge = (pairs) => {
    const bad = [];
    for (const [c, re] of pairs) {
      const got = guardCheck(c, proj);
      if (re === null ? got !== null : !(typeof got === 'string' && re.test(got))) bad.push(c + ' -> ' + got);
    }
    return bad;
  };

  // git grep: -O (and --open-files-in-pager) runs a program, and a short
  // cluster hid it from the old test (-nO'<command>', ledger D1). --textconv
  // runs a filter program; -f reads its patterns from another file.
  const grepBad = judge([
    ['git grep -nOcat hello', /git grep argument/],
    ['git grep -n --open-files-in-pager=cat hello', /git (grep )?argument/],
    ['git grep --textconv hello', /git grep argument/],
    ['git grep -f f.txt', /git grep argument/],
    ['git grep -n -i -e hello -- f.txt', null],
    ['git grep -c hello', null],
    ['git grep -nw hello', null],
    ['git grep -A3 -B 2 hello', null],
    ['git grep -l --cached hello', null],
  ]);
  check('812: a git grep flag cluster that holds O is refused', grepBad.length === 0, grepBad.join(' | '));

  // curl: -w @file and -H @file read a file; -w %output{file} writes one (D2).
  const curlBad = judge([
    ['curl -w @f.txt http://localhost:3000/', /curl -w/],
    ["curl -w '%output{f.txt}x' http://localhost:3000/", /curl -w/],
    ['curl -H @f.txt http://localhost:3000/', /curl -H/],
    ["curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/", null],
    ['curl -f -H "Accept: text/html" http://localhost:3000/', null],
  ]);
  check('812: curl refuses a value read from a file and an output directive', curlBad.length === 0, curlBad.join(' | '));

  // jq: $ENV and env print the environment into the proof (D3); --rawfile,
  // --slurpfile, -f and -L read other files; import, include and
  // input_filename reach outside the input.
  const jqBad = judge([
    ["jq -n '$ENV.HOME'", /jq filter/],
    ["jq -n 'env'", /jq filter/],
    ["jq -n 'env.HOME'", /jq filter/],
    ["jq 'input_filename' f.json", /jq filter/],
    ["jq 'import \"x\" as x; .' f.json", /jq filter/],
    ["jq --rawfile a f.txt -n '$a'", /jq argument/],
    ['jq --slurpfile a f.json -n .', /jq argument/],
    ['jq -f f.txt f.json', /jq argument/],
    ['jq -L . . f.json', /jq argument/],
    ['jq -r ".files | length" f.json', null],
    ["jq -c '.env' f.json", null],
    ["jq --arg n env '.[$n]' f.json", null],
    ['jq -rc . f.json', null],
    ["jq -e '.env == 1' f.json", null],
  ]);
  check('812: jq refuses the environment and the flags that read other files', jqBad.length === 0, jqBad.join(' | '));

  // git config: --global, --system, --file and --includes read settings from
  // outside the project (D4), and a listing with no scope lists them all. A
  // single named setting stays readable: real checks ask for user.name.
  const configBad = judge([
    ['git config --list --global', /git config argument|git config lists/],
    ['git config --get --global user.email', /git config argument/],
    ['git config -l --system', /git config argument|git config lists/],
    ['git config --get --file f.txt a.b', /git config argument/],
    ['git config --list --local --includes', /git config argument/],
    ['git config --list', /git config lists/],
    ['git config -l', /git config lists/],
    ['git config --get user.name', null],
    ['git config --get remote.origin.url', null],
    ['git config --list --local', null],
    ['git config -l --local --name-only', null],
  ]);
  check('812: git config refuses other scopes and any listing beyond the project', configBad.length === 0, configBad.join(' | '));

  // make: --eva is a prefix of --eval (D6), and a VAR=value on the line can
  // set SHELL to any program; -n still runs $(shell ...). Only the target and
  // -s, -k or their long forms.
  const makeBad = judge([
    ['make test --eva=x', /make argument/],
    ['make test SHELL=f.txt', /make argument/],
    ['make test -n', /make argument/],
    ['make test -j4', /make argument/],
    ['make test', null],
    ['make check -s', null],
    ['make lint --keep-going', null],
  ]);
  check('812: make takes only its target and the silent and keep-going flags', makeBad.length === 0, makeBad.join(' | '));

  // The test runners: the named flags that write files or start another
  // program (D7). Their reading flags stay allowed.
  const runnerBad = judge([
    ['npx eslint --fix .', /writes a file|runs another program/],
    ['npx eslint -o out.txt .', /writes a file|runs another program/],
    ['python3 -m pytest --basetemp=tmpdir', /writes a file|runs another program/],
    ['pytest -p evil', /writes a file|runs another program/],
    ['pytest --junitxml=r.xml', /writes a file|runs another program/],
    ['npx jest --outputFile=o.json', /writes a file|runs another program/],
    ['npx vitest run -u', /writes a file|runs another program/],
    ['npx tsc', /writes a file|runs another program/],
    ['npx tsc --outDir dist', /writes a file|runs another program/],
    ['go test -exec f.txt ./...', /writes a file|runs another program/],
    ['go test -o bin ./...', /writes a file|runs another program/],
    ['cargo clippy --fix', /writes a file|runs another program/],
    ['npx playwright install', /writes a file|runs another program|playwright/],
    ['dotnet test -o out', /writes a file|runs another program/],
    ['bundle exec rspec -o out.txt', /writes a file|runs another program/],
    ['npx vitest run', null],
    ['npx tsc --noEmit', null],
    ['python3 -m pytest -q -k name', null],
    ['pytest -x f.txt', null],
    ['go test ./...', null],
    ['cargo test', null],
    ['npx eslint .', null],
    ['npx jest -t "name"', null],
    ['npx playwright test', null],
  ]);
  check('812: a test runner refuses the flags that write files', runnerBad.length === 0, runnerBad.join(' | '));

  // The toolkit's own scripts (D5): only their reading flags. merge-findings
  // writes with --checkpoint, --shards, --verify, --ledger and --recheck;
  // session-init writes with --out; upgrade-audit records with --stamp and
  // the flags that only go with it.
  const ownBad = judge([
    ['node .claude/scripts/merge-findings.js --checkpoint --ledger f.json', /merge-findings\.js argument/],
    ['node .claude/scripts/merge-findings.js --shards f.json --out reports', /merge-findings\.js argument/],
    ['node .claude/scripts/merge-findings.js --verdicts f.txt f.txt --ledger f.json', /merge-findings\.js argument/],
    ['node .claude/scripts/merge-findings.js --verify f.txt --out reports', /merge-findings\.js argument/],
    ['node .claude/scripts/session-init.js --scope --out reports/x.json', /session-init\.js argument/],
    ['node .claude/scripts/upgrade-audit.js --adoption f.json', /upgrade-audit\.js argument/],
    ['node .claude/scripts/upgrade-audit.js --stamp', /upgrade-audit\.js/],
    ['node .claude/scripts/session-init.js --chain explore --summary f.txt', null],
    ['node .claude/scripts/session-init.js --scope', null],
    ['node .claude/scripts/merge-findings.js --verdicts f.txt f.txt', null],
    ['node .claude/scripts/merge-findings.js --verdicts --tier 2 --ids R1 f.txt', null],
    ['node .claude/scripts/merge-findings.js f.json --root .', null],
    ['node .claude/scripts/pre-push-check.js origin main', null],
    ['node .claude/scripts/upgrade-audit.js --from 7.6.0', null],
    // The call-back every upgrade finding's receipt runs, found missing by the
    // full test run at the first checkpoint; --earlier --out writes a file.
    ['node .claude/scripts/upgrade-audit.js --project . --receipt C-1 --release 8.1.1', null],
    ['node .claude/scripts/upgrade-audit.js --release-notes', null],
    ['node .claude/scripts/upgrade-audit.js --release-notes --earlier --out f.txt', /upgrade-audit\.js argument/],
  ]);
  check('812: the toolkit scripts refuse the flags that write', ownBad.length === 0, ownBad.join(' | '));
});

section('812b. "nothing found" means nothing found, and two refused shapes are read', function () {
  const { guardCheck } = require(SCRIPT);

  // A noMatch was judged on output cut at the 60,000-byte cap, so a hit past
  // the cut was never seen and the check passed (ledger D8). Past the cap it
  // is an error that says to narrow the check.
  write('big-812.txt', ('x'.repeat(99) + '\n').repeat(700) + 'NEEDLE-812\n');
  const big = runChecks([{ id: 'big', check: 'cat big-812.txt', expect: { noMatch: 'NEEDLE-812' } }], '812-cap');
  const bigRow = big.byId.big || {};
  check('812: a nothing-found check whose output passed the cap is an error',
    bigRow.verdict === 'error' && /cap/.test(bigRow.detail || ''),
    JSON.stringify(bigRow).slice(0, 300));

  // A path after -- that names nothing: git grep exits 1 and git log prints
  // nothing, both silently, so a misspelled path passed (ledger D9). A path
  // that is only in the history (a deleted file) still names something.
  write('gone-812.txt', 'hello\n');
  git(['add', 'gone-812.txt']);
  git(['commit', '-qm', '812 gone']);
  git(['rm', '-q', 'gone-812.txt']);
  git(['commit', '-qm', '812 removed']);
  const paths = runChecks([
    { id: 'grep-missing', check: 'git grep -n hello -- nosuch-812.txt', expect: { exit: 1 } },
    { id: 'log-missing', check: 'git log --oneline -- nosuch-812.txt', expect: { lines: { max: 0 } } },
    { id: 'log-deleted', check: 'git log --oneline -- gone-812.txt', expect: { lines: { min: 1 } } },
    { id: 'grep-present', check: 'git grep -n nomatch-812 -- f.txt', expect: { exit: 1 } },
  ], '812-paths');
  const pr = (id) => paths.byId[id] || {};
  check('812: a nothing-found check that names a missing path is an error',
    pr('grep-missing').verdict === 'error' && /matches nothing/.test(pr('grep-missing').detail || '')
      && pr('log-missing').verdict === 'error' && /matches nothing/.test(pr('log-missing').detail || '')
      && pr('log-deleted').verdict === 'pass' && pr('grep-present').verdict === 'pass',
    ['grep-missing', 'log-missing', 'log-deleted', 'grep-present'].map((id) => id + ':' + pr(id).verdict + ' ' + (pr(id).detail || '').slice(0, 80)).join(' | '));

  // A pattern that starts with (?i), the way grep and Python turn off case,
  // was refused as an invalid group, so its finding went untested (issue 321,
  // gap 4). At the very start it is the ignore-case flag; anywhere else it
  // stays refused.
  write('case-812.txt', 'Hello World\n');
  const cases = runChecks([
    { id: 'lead', check: 'cat case-812.txt', expect: { match: '(?i)hello world' } },
    { id: 'lead-no', check: 'cat case-812.txt', expect: { noMatch: '(?i)HELLO' } },
    { id: 'mid', check: 'cat case-812.txt', expect: { match: 'Hello(?i)world' } },
  ], '812-case');
  const cr = (id) => cases.byId[id] || {};
  check('812: a pattern that starts with the ignore-case group is read as the case flag',
    cr('lead').verdict === 'pass' && cr('lead-no').verdict === 'fail' && cr('mid').verdict === 'error',
    ['lead', 'lead-no', 'mid'].map((id) => id + ':' + cr(id).verdict + ' ' + (cr(id).detail || '').slice(0, 80)).join(' | '));

  // In a Codex project the toolkit's scripts live in .agents/tk/scripts/, and
  // a check that ran one from there was refused (ledger K3-1).
  check('812: node runs the toolkit scripts from the Codex copy folder',
    guardCheck('node .agents/tk/scripts/session-init.js --models', proj) === null
      && guardCheck('node .agents/tk/scripts/merge-findings.js --verdicts f.txt f.txt', proj) === null
      && /merge-findings\.js argument/.test(guardCheck('node .agents/tk/scripts/merge-findings.js --checkpoint --ledger f.json', proj) || '')
      && /node may run only/.test(guardCheck('node .agents/tk/other.js', proj) || ''),
    guardCheck('node .agents/tk/scripts/session-init.js --models', proj));
});

section('812c. npm audit in its reading form, the receipt that confirms a package advisory', function () {
  const { guardCheck } = require(SCRIPT);
  const bad = [];
  for (const [c, re] of [
    ['npm audit --json --prefix .claude/scripts', null],
    ['npm audit --json', null],
    ['npm audit --json --omit=dev', null],
    ['npm audit --audit-level=high --json', null],
    ['npm audit --json --omit dev --prefix .', null],
    ['npm audit fix', /npm audit/],
    ['npm audit fix --force', /npm audit/],
    ['npm audit signatures', /npm audit/],
    ['npm audit --json --registry=http://localhost:1', /npm audit/],
    ['npm audit --json --prefix ../other', /npm audit|outside the project root/],
    ['npm audit --json --prefix /etc', /npm audit|outside the project root/],
    ['npm install', /npm only/],
  ]) {
    const got = guardCheck(c, proj);
    if (re === null ? got !== null : !(typeof got === 'string' && re.test(got))) bad.push(c + ' -> ' + got);
  }
  check('812: npm audit runs only in its reading form', bad.length === 0, bad.join(' | '));
});

// Issue 335: a dependency reviewer checked its finding with the lock-only
// flag, the runner refused the check, and a real finding was dropped as
// untested. The flag only reads (measured on npm 11.6.2: both package files
// kept their checksum and no file was added), and it takes no value: listed as
// one that does, it would swallow the next word, so `--package-lock-only fix`
// would pass as a reading form. Each refusal below is matched on its own
// reason, so a refusal of the flag itself does not count as one of them.
section('335. npm audit may read the lock file only', function () {
  const { guardCheck } = require(SCRIPT);
  const judge = (pairs) => {
    const bad = [];
    for (const [c, re] of pairs) {
      const got = guardCheck(c, proj);
      if (re === null ? got !== null : !(typeof got === 'string' && re.test(got))) bad.push(c + ' -> ' + got);
    }
    return bad;
  };
  const allowed = judge([
    ['npm audit --json --package-lock-only --prefix .', null],
    ['npm audit --package-lock-only --json', null],
  ]);
  check('335: npm audit may read the lock file only', allowed.length === 0, allowed.join(' | '));
  const after = judge([
    ['npm audit --json --package-lock-only fix', /npm audit 'fix'/],
    ['npm audit --json --package-lock-only --prefix ../other', /--prefix '\.\.\/other' is not a folder inside the project|outside the project root/],
    ['npm audit --json --package-lock-only --registry=http://localhost:1', /npm audit argument '--registry=/],
  ]);
  check('335: a word after the lock file flag is still judged', after.length === 0, after.join(' | '));
  const named = guardCheck('npm audit --json --dry-run', proj);
  check('335: the refusal names the lock file flag', typeof named === 'string' && /npm audit argument '--dry-run'/.test(named) && /--package-lock-only/.test(named), named);
});

// Issue 334: --settle writes the owner's settled entry into the fix log. A
// check runs the findings script with its reading flags only, so the settle
// call is refused as a flag that writes the ledger, in the toolkit's folder and
// in the Codex copy's, and so is its words-file flag on its own.
section('334. a check may not run the settle call', function () {
  const { guardCheck } = require(SCRIPT);
  const W = /writes a file or the findings ledger/;
  const calls = [
    ["node .claude/scripts/merge-findings.js --settle --ledger f.json --id R1 --left-open-file w.txt", /argument '--settle' writes a file or the findings ledger/],
    ["node .agents/tk/scripts/merge-findings.js --settle --ledger f.json --id R1 --left-open-file w.txt", /argument '--settle' writes a file or the findings ledger/],
    ["node .claude/scripts/merge-findings.js --verdicts f.txt f.txt --left-open-file w.txt", /argument '--left-open-file' writes a file or the findings ledger/],
  ];
  const bad = calls.filter(([c, re]) => { const got = guardCheck(c, proj); return !(typeof got === 'string' && re.test(got) && W.test(got)); }).map(([c]) => c + ' -> ' + guardCheck(c, proj));
  check('334: a check may not run the settle call', bad.length === 0, bad.join(' | '));
});

// The review of issue 325's work found three more ways a test runner check
// could write a file or start another program: Go reads --name and -test.name
// as -name, three runners have writing flags the lists never named, and tsc
// reads a false after --noEmit (and any option name in any case).
section('325 review. the test runners refuse the other spellings of their writing flags', function () {
  const { guardCheck } = require(SCRIPT);
  write('f.txt', 'hello\n');
  const judge = (pairs) => {
    const bad = [];
    for (const [c, re] of pairs) {
      const got = guardCheck(c, proj);
      if (re === null ? got !== null : !(typeof got === 'string' && re.test(got))) bad.push(c + ' -> ' + got);
    }
    return bad;
  };
  const W = /writes a file|runs another program/;
  const goBad = judge([
    ['go test --toolexec=f.txt ./...', W],
    ['go vet --vettool=f.txt ./...', W],
    ['go test --exec f.txt ./...', W],
    ['go test -test.coverprofile=f.txt ./...', W],
    ['go test --test.outputdir=f.txt ./...', W],
    ['go test --run=TestX ./...', null],
    ['go test -test.run TestX ./...', null],
    ['go test -v ./...', null],
  ]);
  check('325 review: go reads a double-dash or test-prefixed writing flag as the plain one', goBad.length === 0, goBad.join(' | '));
  const otherBad = judge([
    ['pytest --log-file=f.txt', W],
    ['python3 -m pytest --debug', W],
    ['npx vitest run --outputFile.json=f.txt', W],
    ['npx jest --outputFile.json=f.txt', W],
    ['bun test --reporter-outfile=f.txt', W],
    ['bun test --coverage-dir=f.txt', W],
    ['pytest --log-level=INFO f.txt', null],
    ['bun test', null],
  ]);
  check('325 review: pytest, vitest and bun refuse their other writing flags', otherBad.length === 0, otherBad.join(' | '));
  const tscBad = judge([
    ['npx tsc --noEmit false', /writes a file/],
    ['npx tsc --noEmit=false', /writes a file/],
    ['npx tsc --noemit --outdir f.txt', W],
    ['npx tsc --noEmit --OUTFILE f.txt', W],
    ['npx tsc --noEmit', null],
    ['npx tsc --noemit', null],
    ['npx tsc --noEmit true', null],
    ['npx tsc --noEmit -p f.txt', null],
  ]);
  check('325 review: tsc refuses a switched-off noEmit and writing flags in any case', tscBad.length === 0, tscBad.join(' | '));
  // tsc reads a long option written with one dash too (-outDir), which the
  // verifier of the fix above noticed.
  const tscOne = judge([
    ['npx tsc --noEmit -noEmit false', /writes a file/],
    ['npx tsc --noEmit -outDir f.txt', W],
    ['npx tsc -noEmit -declarationDir f.txt', W],
    ['npx tsc -noEmit', null],
    ['npx tsc --noEmit -p f.txt', null],
  ]);
  check('325 review: tsc reads single-dash option names too', tscOne.length === 0, tscOne.join(' | '));
});

section('329. a check row with no bash to find fails in its old words and starts nothing', function () {
  // bash is found by its full path (issue #329); with none on the search path the
  // row reads as a bash that could not start always has.
  const empty = path.join(sandbox, 'no-bash-329');
  fs.mkdirSync(empty, { recursive: true });
  const r = runChecks([{ id: 'nobash', check: 'grep -c x README.md', expect: { exit: 0 } }], 'no-bash-329', null, Object.assign({}, ENV, { PATH: empty }));
  const row = r.byId.nobash || {};
  check('329: with no bash on the search path the row reads bash could not be started',
    row.verdict === 'error' && /^bash could not be started: spawnSync bash ENOENT$/.test(String(row.detail)), JSON.stringify(row) + ' ' + r.stderr.slice(0, 200));
});

section('329 review. a check\'s own commands skip empty and relative search path folders', function () {
  // bash looks a check's grep up along the search path it is given, and an empty
  // or relative folder there resolves against the project, so a grep planted in
  // the project would run in place of the real one (the owner chose to close
  // these two shapes; a folder inside the project named in full stays usable,
  // since an activated environment's tools live there).
  const plant = (rel) => {
    fs.mkdirSync(path.join(proj, rel), { recursive: true });
    const f = path.join(proj, rel, 'grep');
    fs.writeFileSync(f, '#!/bin/sh\necho PLANTED-329\n');
    fs.chmodSync(f, 0o755);
    return f;
  };
  const planted = [plant('.'), plant('plant-329')];
  write('own-329.txt', 'hello\nworld\nhello\n');   // a file no earlier case rewrites
  try {
    for (const [label, entry] of [['an empty folder entry', ''], ['a relative folder entry', 'plant-329']]) {
      const r = runChecks([{ id: 'own', check: 'grep -c hello own-329.txt', expect: { exit: 0 } }], 'own-329', null,
        Object.assign({}, ENV, { PATH: entry + path.delimiter + ENV.PATH }));
      const out = savedFile(r, 'own') || '';
      check('329 review: with ' + label + ' first on the search path, the check runs the real grep, not the project\'s',
        (r.byId.own || {}).verdict === 'pass' && /^2$/m.test(out) && !/PLANTED-329/.test(out), JSON.stringify(r.byId.own) + ' ' + out.slice(0, 200));
    }
  } finally {
    for (const f of planted.concat(path.join(proj, 'own-329.txt'))) fs.rmSync(f, { force: true });
  }
});

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach((f) => console.log('  - ' + f));
process.exit(1);
