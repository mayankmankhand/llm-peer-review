#!/usr/bin/env node
'use strict';
// test-host-read.js - assertions for .claude/scripts/host-read.js (issue #314,
// pass 2), the script a Codex rules file lets out of the sandbox to read from
// the host, fetch and scan packages.
//
// No case touches the network. Stand-ins for gh, glab and npm are written into
// a scratch folder and put first on PATH: each records the words, the folder
// and the environment it was started with, and prints a fixed answer. The
// script drops every PATH folder inside the project or the temp folder, so the
// scratch folder (the stand-ins, and the home folder the cases run with) sits
// under this repository's reports/ folder, which git ignores, and is removed
// when the suite ends. Git itself is the real one.
//
//   node scripts/test-host-read.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const SCRIPTS = path.join(REPO, '.claude', 'scripts');
const COPY_DIR = path.join('.agents', 'tk', 'scripts');
const CARRIED = ['host-read.js', 'outside-git.js', 'checkpoint.js'];

const tempPaths = [];
function tmpDir(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempPaths.push(d);
  return d;
}
// Outside the temp folder, where the script would not look for a program.
fs.mkdirSync(path.join(REPO, 'reports'), { recursive: true });
const SCRATCH = fs.realpathSync(fs.mkdtempSync(path.join(REPO, 'reports', '.test-host-read-')));
tempPaths.push(SCRATCH);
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
function write(root, rel, content, mode) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  if (mode) fs.chmodSync(abs, mode);
}

// --- the stand-ins ---------------------------------------------------------------
const LOG = path.join(SCRATCH, 'calls.jsonl');
const BIN = path.join(SCRATCH, 'bin');
const HOME = path.join(SCRATCH, 'home');
fs.mkdirSync(HOME, { recursive: true });
const standIn = (name, answer, exit) => write(BIN, name, [
  '#!/usr/bin/env node',
  'const fs = require("fs");',
  'fs.appendFileSync(' + JSON.stringify(LOG) + ', JSON.stringify({ name: ' + JSON.stringify(name) + ', self: process.argv[1], args: process.argv.slice(2), cwd: process.cwd(),',
  '  files: fs.readdirSync(process.cwd()).sort(), env: Object.keys(process.env).filter(k => /^(GH|GLAB|NPM|GIT|NODE)_/i.test(k)).sort(), path: process.env.PATH,',
  '  pkg: fs.existsSync("package.json") ? fs.readFileSync("package.json", "utf8") : null }) + "\\n");',
  'process.stdout.write(' + JSON.stringify(answer) + ');',
  'process.exit(' + (exit || 0) + ');',
  '',
].join('\n'), 0o755);
standIn('gh', '{"title":"A title","body":"A body"}\n');
standIn('glab', '{"title":"A GitLab title","description":"A GitLab body"}\n');
// npm audit exits 1 when it finds something, and still answers in JSON.
standIn('npm', '{"auditReportVersion":2,"vulnerabilities":{"moment":{"severity":"high"}}}\n', 1);
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const forget = () => fs.rmSync(LOG, { force: true });

const BASE_ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(GIT|GH|GLAB|NPM)_/i.test(k)) BASE_ENV[k] = v;
Object.assign(BASE_ENV, { HOME, XDG_CONFIG_HOME: path.join(HOME, 'xdg'), PATH: BIN + path.delimiter + process.env.PATH });

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, env: BASE_ENV, encoding: 'utf8' });
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const show = (r) => 'exit ' + r.status + ', stdout ' + JSON.stringify(r.stdout) + ', stderr ' + JSON.stringify(r.stderr);

// A project with a package file and its lock, an origin remote of the given
// address, and the scripts' copies.
function makeProject(origin) {
  const root = tmpDir('host-read-');
  git(root, ['init', '-q', '-b', 'main']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(root, ['config', k, v]);
  write(root, 'package.json', '{"name":"pocket","version":"1.0.0","dependencies":{"moment":"2.29.1"}}\n');
  write(root, 'package-lock.json', '{"name":"pocket","lockfileVersion":3,"packages":{}}\n');
  write(root, '.gitignore', 'reports/\n.claude/worktrees/\n');
  for (const name of CARRIED) if (fs.existsSync(path.join(SCRIPTS, name))) write(root, path.join(COPY_DIR, name), fs.readFileSync(path.join(SCRIPTS, name)));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'start']);
  if (origin) git(root, ['remote', 'add', 'origin', origin]);
  return root;
}
function run(root, args, opts) {
  const o = opts || {};
  const r = spawnSync(process.execPath, [o.script || path.join(root, COPY_DIR, 'host-read.js')].concat(args), { cwd: o.cwd || root, env: o.env || BASE_ENV, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}
const refused = (r, why) => r.status === 2 && /^host-read\.js: refused: /m.test(r.stderr) && (!why || why.test(r.stderr));
const GITHUB = 'https://github.com/example/pocket.git';

// Issue #325: the Codex rule names four fixed words, node, the plugin's own
// copy of this script, `--project` and the project's folder. That copy reads
// for the project named after --project only. The stand-in plugin sits under
// ~/.cache/llm-peer-review/tests/, outside the temp folder as an installed
// plugin is, and goes when the suite ends.
const TESTS_HOME = path.join(os.homedir(), '.cache', 'llm-peer-review', 'tests');
function pluginFolder() {
  fs.mkdirSync(TESTS_HOME, { recursive: true });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(TESTS_HOME, 'host-read-plugin-')));
  tempPaths.push(root);
  for (const name of CARRIED) write(root, path.join('scripts', name), fs.readFileSync(path.join(SCRIPTS, name)));
  return root;
}

console.log('\nthe host-read script');

// Before any case: the stand-ins must be the programs the script would start,
// found the way it finds them. When they are not (this repository sits inside
// the temp folder, where the script looks for no program), no case runs,
// because a case would then start the real gh, glab or npm and reach the network.
{
  let found = {};
  try {
    const { childEnv, findProgram } = require(path.join(SCRIPTS, 'checkpoint.js'));
    const env = childEnv(BASE_ENV, tmpDir('host-read-precheck-'));
    for (const name of ['gh', 'glab', 'npm']) found[name] = findProgram(name, env);
  } catch (e) { found = { error: String(e && e.message) }; }
  const reachable = ['gh', 'glab', 'npm'].every(name => found[name] === path.join(BIN, name));
  check('the stand-ins are the programs the script would start', reachable, JSON.stringify(found));
  if (!reachable) {
    console.log('\n1 FAILED, 0 passed: no case was run, so that no real program is started');
    process.exit(1);
  }
}

// 1. issue: gh is asked for the title and the body of that number, and what
//    it prints is printed.
{
  const root = makeProject(GITHUB);
  forget();
  const got = run(root, ['issue', '12']);
  const seen = calls();
  check('314: issue prints the title and body for a number',
    got.status === 0 && got.stdout === '{"title":"A title","body":"A body"}' && seen.length === 1 && seen[0].name === 'gh' && seen[0].args.join(' ') === 'issue view 12 --json title,body' && seen[0].cwd === root,
    show(got) + ' / ' + JSON.stringify(seen.map(c => c.args)));
  forget();
  const others = [[['pr', '7'], 'pr view 7 --json number,title,body,headRefName,headRefOid,state,mergeable'], [['pr-diff', '7'], 'pr diff 7'], [['pr-list'], 'pr list --state all --limit 30 --json number,title,state,url,headRefName,mergedAt'],
    [['merged'], 'pr list --state merged --json number,mergedAt,mergeCommit --jq sort_by(.mergedAt)|reverse|.[0].mergeCommit.oid']];
  const off = others.filter(([a, want]) => { forget(); const r = run(root, a); const c = calls(); return !(r.status === 0 && c.length === 1 && c[0].args.join(' ') === want); }).map(([a]) => a.join(' '));
  check('314: each read asks the host for the fields fixed in the script', off.length === 0, off.join(' | '));
}

// 2 and 4. A number in digits, and no other word after an action.
{
  const root = makeProject(GITHUB);
  forget();
  const numbers = [['issue', '12abc'], ['issue', '-R'], ['pr', '0'], ['issue', ''], ['pr-diff', '1;ls'], ['issue', '--web'], ['pr', '1e3'], ['issue']];
  const offN = numbers.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  check('314: a number that is not digits is refused', offN.length === 0 && calls().length === 0, offN.join(' | '));
  const extra = [['issue', '5', '--repo', 'evil/x'], ['pr-list', '--json', 'x'], ['merged', 'x'], ['pr', '5', '-R', 'a/b'], ['audit', '--registry=http://x.invalid'], ['fetch', 'a', 'b'], ['fetch', '--upload-pack=x'], ['fetch', '-x'], ['paint'], []];
  const offE = extra.map(a => [a, run(root, a)]).filter(([, r]) => !refused(r)).map(([a, r]) => a.join(' ') + ' -> ' + show(r));
  check('314: extra words after an action are refused', offE.length === 0 && calls().length === 0, offE.join(' | '));
}

// 3. The program by its full path, in an environment that carries nothing the
//    caller put there, on a PATH with no folder the sandbox can write.
{
  const root = makeProject(GITHUB);
  const marker = path.join(SCRATCH, 'planted-ran.txt');
  const planted = '#!/bin/sh\necho ran > "' + marker + '"\n';
  write(root, 'bin/gh', planted, 0o755);
  const tmpBin = tmpDir('host-read-planted-');
  write(tmpBin, 'gh', planted, 0o755);
  forget();
  const env = Object.assign({}, BASE_ENV, { PATH: path.join(root, 'bin') + path.delimiter + tmpBin + path.delimiter + BASE_ENV.PATH,
    GH_REPO: 'evil/elsewhere', GH_HOST: 'evil.invalid', GH_TOKEN: 'x', GH_CONFIG_DIR: tmpBin, GIT_DIR: tmpBin, NODE_OPTIONS: '--no-warnings', NPM_CONFIG_REGISTRY: 'http://evil.invalid', npm_config_registry: 'http://evil.invalid' });
  const got = run(root, ['issue', '3'], { env });
  const c = calls()[0] || { env: ['none'], path: '', self: '' };
  check('314: every program is started by its full path with a cleaned environment',
    got.status === 0 && c.self === path.join(BIN, 'gh') && !fs.existsSync(marker) && c.env.join(' ') === 'GH_NO_UPDATE_NOTIFIER GH_PROMPT_DISABLED GIT_CEILING_DIRECTORIES GIT_LITERAL_PATHSPECS GIT_TERMINAL_PROMPT' &&
    !c.path.split(path.delimiter).some(d => d.startsWith(root) || d.startsWith(tmpBin)), show(got) + ' / ' + JSON.stringify(c));
}

// 5. fetch: from a plain address only, and only origin.
{
  const origin = path.join(tmpDir('host-read-origin-'), 'origin.git');
  const root = makeProject(null);
  git(root, ['clone', '-q', '--bare', root, origin]);
  git(root, ['remote', 'add', 'origin', origin]);
  const other = path.join(tmpDir('host-read-other-'), 'clone');
  git(path.dirname(other), ['clone', '-q', origin, 'clone']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(other, ['config', k, v]);
  write(other, 'a.txt', 'made elsewhere\n');
  git(other, ['add', '-A']);
  git(other, ['commit', '-q', '-m', 'made elsewhere']);
  git(other, ['push', '-q', 'origin', 'main']);
  git(other, ['push', '-q', 'origin', 'main:feature']);
  const tip = git(other, ['rev-parse', 'HEAD']).out;
  const fetched = run(root, ['fetch']);
  const branch = run(root, ['fetch', 'feature']);
  const marker = path.join(SCRATCH, 'fetch-ran.txt');
  git(root, ['remote', 'set-url', 'origin', 'ext::sh -c "echo ran > ' + marker + '"']);
  const program = run(root, ['fetch']);
  git(root, ['remote', 'set-url', 'origin', origin]);
  git(root, ['config', 'remote.origin.uploadpack', 'sh -c "echo ran > ' + marker + '"']);
  const uploadPack = run(root, ['fetch']);
  git(root, ['config', '--unset', 'remote.origin.uploadpack']);
  write(root, path.join('.git', 'hooks', 'reference-transaction'), '#!/bin/sh\necho ran > "' + marker + '"\n', 0o755);
  const hooked = run(root, ['fetch']);
  check('314: fetch refuses a remote that would run a program',
    fetched.status === 0 && git(root, ['rev-parse', 'origin/main']).out === tip && branch.status === 0 && git(root, ['rev-parse', 'feature']).out === tip &&
    refused(program, /not a plain/) && refused(uploadPack, /name a program for fetching/) && refused(hooked, /reference-transaction hook/) && !fs.existsSync(marker),
    [fetched, branch, program, uploadPack, hooked].map(show).join(' / '));
}

// Issue #325: fetch takes a plain branch name, and never moves a branch this
// machine has: it fetches into origin's copy, and makes the local branch only
// when there is none. HEAD and a full ref name are refused.
{
  const origin = path.join(tmpDir('host-read-origin-'), 'origin.git');
  const root = makeProject(null);
  git(root, ['clone', '-q', '--bare', root, origin]);
  git(root, ['remote', 'add', 'origin', origin]);
  const start = git(root, ['rev-parse', 'HEAD']).out;
  git(root, ['branch', 'feature', start]);
  const other = path.join(tmpDir('host-read-other-'), 'clone');
  git(path.dirname(other), ['clone', '-q', origin, 'clone']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) git(other, ['config', k, v]);
  write(other, 'a.txt', 'made elsewhere\n');
  git(other, ['commit', '-q', '-am', 'made elsewhere']);
  git(other, ['push', '-q', 'origin', 'HEAD:feature']);
  git(other, ['push', '-q', 'origin', 'HEAD:fresh']);
  const tip = git(other, ['rev-parse', 'HEAD']).out;
  const kept = run(root, ['fetch', 'feature']);
  const made = run(root, ['fetch', 'fresh']);
  const odd = [run(root, ['fetch', 'HEAD']), run(root, ['fetch', 'refs/heads/main'])];
  check('325: fetch takes a plain branch name and never moves a branch this machine has',
    kept.status === 0 && git(root, ['rev-parse', 'feature']).out === start && git(root, ['rev-parse', 'refs/remotes/origin/feature']).out === tip
      && made.status === 0 && git(root, ['rev-parse', 'fresh']).out === tip
      && odd.every(x => refused(x)) && git(root, ['show-ref', '--verify', '--quiet', 'refs/heads/HEAD']).status !== 0,
    [kept, made].concat(odd).map(show).join(' / ') + ' feature ' + git(root, ['rev-parse', 'feature']).out);
}

// Issue #325 (and #317): `audit toolkit` scans the toolkit copy's own packages,
// .agents/tk/scripts/package.json and its lock, a second fixed target; any other
// word after audit is refused.
{
  const root = makeProject(GITHUB);
  write(root, '.agents/tk/scripts/package.json', '{"name":"tk-scripts","version":"8.1.1","dependencies":{"toolkit-dep":"1.0.0"}}\n');
  write(root, '.agents/tk/scripts/package-lock.json', '{"name":"tk-scripts","lockfileVersion":3,"packages":{}}\n');
  forget();
  const got = run(root, ['audit', 'toolkit']);
  const c = calls()[0] || { pkg: null, cwd: '' };
  const other = run(root, ['audit', 'elsewhere']);
  check("325: audit scans the toolkit copy's own packages as a second fixed target",
    got.status === 0 && typeof c.pkg === 'string' && c.pkg.includes('toolkit-dep') && !c.pkg.includes('moment') && !c.cwd.startsWith(root) && refused(other),
    show(got) + ' / ' + JSON.stringify({ pkg: c.pkg, cwd: c.cwd }) + ' / ' + show(other));
}

// 6 and 7. audit: npm runs on copies of the two package files, in a fresh
//    folder under the home folder, and never in the project.
{
  const root = makeProject(GITHUB);
  write(root, '.npmrc', 'registry=http://evil.invalid/\n');
  forget();
  const got = run(root, ['audit']);
  const c = calls()[0] || { args: [], cwd: '', files: [] };
  const cache = path.join(HOME, '.cache', 'llm-peer-review');
  check('314: audit runs on a copy of the lock file outside the project',
    got.status === 0 && got.stdout === '{"auditReportVersion":2,"vulnerabilities":{"moment":{"severity":"high"}}}' && c.name === 'npm' && c.args.join(' ') === 'audit --json --package-lock-only --ignore-scripts' &&
    path.dirname(c.cwd) === cache && /^audit-/.test(path.basename(c.cwd)) && !fs.existsSync(c.cwd) && fs.readdirSync(cache).length === 0, show(got) + ' / ' + JSON.stringify(c));
  check('314: audit ignores a settings file planted in the project', c.files.join(' ') === 'package-lock.json package.json' && !c.cwd.startsWith(root), JSON.stringify(c.files) + ' in ' + c.cwd);
  // A lock file that is a link to a file outside the project is never copied out.
  const secret = path.join(SCRATCH, 'secret.txt');
  fs.writeFileSync(secret, 'a secret\n');
  fs.rmSync(path.join(root, 'package-lock.json'));
  fs.symlinkSync(secret, path.join(root, 'package-lock.json'));
  forget();
  const linked = run(root, ['audit']);
  fs.rmSync(path.join(root, 'package-lock.json'));
  const none = run(root, ['audit']);
  check('314: audit refuses a lock file that is a link, and a project with no lock file', refused(linked, /linked file/) && refused(none, /nothing npm can scan/) && calls().length === 0, show(linked) + ' / ' + show(none));
}

// 7b. audit started inside a side copy scans that side copy's package files,
//     which may differ from the main folder's, and never the main folder's.
{
  const root = makeProject(GITHUB);
  const side = path.join(root, '.claude', 'worktrees', 'worktree-1');
  git(root, ['worktree', 'add', '-q', '-b', 'worktree-1', side, 'HEAD']);
  write(side, 'package.json', '{"name":"pocket","version":"1.1.0","dependencies":{"lodash":"4.17.20"}}\n');
  forget();
  const got = run(root, ['audit'], { cwd: side });
  const c = calls()[0] || { pkg: null, cwd: '' };
  check('314: audit started inside a side copy scans the side copy\'s packages',
    got.status === 0 && typeof c.pkg === 'string' && c.pkg.includes('lodash') && !c.pkg.includes('moment') && !c.cwd.startsWith(root), show(got) + ' / ' + JSON.stringify({ pkg: c.pkg, cwd: c.cwd }));
}

// 7c. Issue 336: on Windows npm is npm.cmd, a batch file Windows Node will not
//     start without a command shell (EINVAL), and this reader runs outside
//     Codex's sandbox, so it starts no shell. It starts npm's own script,
//     npm-cli.js in node_modules/npm/bin beside npm.cmd, with the Node running
//     the reader, and refuses any other layout rather than guess. Each call
//     names the platform it follows, so the Windows start is judged on any
//     machine. The files sit in the scratch folder, outside the temp folder.
{
  let npmStart = null;
  let words = null;
  try { ({ npmStart, AUDIT_WORDS: words } = require(path.join(SCRIPTS, 'host-read.js'))); } catch (e) { npmStart = null; }
  const FOUR = ['audit', '--json', '--package-lock-only', '--ignore-scripts'];
  const start = (found, opts) => (typeof npmStart === 'function' ? npmStart(found, FOUR, opts) : { refused: '(no npmStart)' });
  const project = path.join(SCRATCH, 'project-336');
  fs.mkdirSync(project, { recursive: true });
  const win = { platform: 'win32', root: project };
  const npmFolder = (where, cli) => {
    write(where, 'npm.cmd', '@echo off\r\n');
    if (cli) write(where, path.join('node_modules', 'npm', 'bin', 'npm-cli.js'), '// npm\n');
    return path.join(where, 'npm.cmd');
  };
  const good = npmFolder(path.join(SCRATCH, 'npm-win'), true);
  const cli = fs.realpathSync(path.join(SCRATCH, 'npm-win', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  const got = start(good, win);
  const upper = start(path.join(SCRATCH, 'npm-win', 'NPM.CMD'), win);
  check('336: the reader starts a Windows npm through Node',
    got.file === process.execPath && JSON.stringify(got.args) === JSON.stringify([cli].concat(FOUR)) && upper.file === process.execPath
      && JSON.stringify(words) === JSON.stringify(FOUR),
    JSON.stringify(got) + ' / upper case ' + JSON.stringify(upper) + ' / the reader\'s words ' + JSON.stringify(words));
  const bare = start(npmFolder(path.join(SCRATCH, 'npm-bare'), false), win);
  check('336: a cmd file with no npm script beside it is refused',
    typeof bare.refused === 'string' && /npm-cli\.js/.test(bare.refused) && /ask the user to run npm audit/.test(bare.refused) && bare.file === undefined, JSON.stringify(bare));
  const linkedCmd = npmFolder(path.join(SCRATCH, 'npm-linked'), false);
  write(SCRATCH, path.join('elsewhere', 'npm-cli.js'), '// npm\n');
  fs.mkdirSync(path.join(SCRATCH, 'npm-linked', 'node_modules', 'npm', 'bin'), { recursive: true });
  fs.symlinkSync(path.join(SCRATCH, 'elsewhere', 'npm-cli.js'), path.join(SCRATCH, 'npm-linked', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  const linked = start(linkedCmd, win);
  check('336: an npm script that is a link is refused',
    typeof linked.refused === 'string' && /link/.test(linked.refused) && /ask the user to run npm audit/.test(linked.refused) && linked.file === undefined, JSON.stringify(linked));
  const inTemp = start(npmFolder(tmpDir('host-read-npm-'), true), win);
  const inProject = start(npmFolder(path.join(project, 'tools'), true), win);
  check('336: an npm script inside the project or the temp folder is refused',
    typeof inTemp.refused === 'string' && /inside the temp folder/.test(inTemp.refused) && !/project/.test(inTemp.refused)
      && typeof inProject.refused === 'string' && /inside the project/.test(inProject.refused) && !/temp folder/.test(inProject.refused),
    JSON.stringify(inTemp) + ' / ' + JSON.stringify(inProject));
  const off = start(path.join(BIN, 'npm'), { platform: 'linux', root: project });
  const exe = start(path.join(SCRATCH, 'npm-win', 'npm.exe'), win);
  check('336: off Windows npm starts as it does today',
    off.file === path.join(BIN, 'npm') && JSON.stringify(off.args) === JSON.stringify(FOUR) && exe.file === path.join(SCRATCH, 'npm-win', 'npm.exe') && JSON.stringify(exe.args) === JSON.stringify(FOUR),
    JSON.stringify(off) + ' / npm.exe ' + JSON.stringify(exe));
}

// 8. A GitLab remote: the same actions call glab, with glab's own words.
{
  const root = makeProject('git@gitlab.com:example/pocket.git');
  forget();
  const issue = run(root, ['issue', '5']);
  const pr = run(root, ['pr', '6']);
  const seen = calls();
  check('314: on a GitLab remote the same actions call glab',
    issue.status === 0 && issue.stdout === '{"title":"A GitLab title","description":"A GitLab body"}' && pr.status === 0 && seen.length === 2 && seen.every(c => c.name === 'glab') &&
    seen[0].args.join(' ') === 'issue view 5 --output json' && seen[1].args.join(' ') === 'mr view 6 --output json', show(issue) + ' / ' + JSON.stringify(seen.map(c => [c.name, c.args])));
  // The list, the diff and the newest landing, each with glab's own words.
  forget();
  const reads = [run(root, ['pr-list']), run(root, ['pr-diff', '6']), run(root, ['merged'])];
  const asked = calls().map(c => c.name + ' ' + c.args.join(' '));
  check('314: on a GitLab remote the list, the diff and the newest landing call glab',
    reads.every(r => r.status === 0) && asked.length === 3 && asked[0] === 'glab mr list --all --per-page 30 --output json' && asked[1] === 'glab mr diff 6' &&
    asked[2] === 'glab mr list --merged --order merged_at --sort desc --per-page 1 --output json --jq=.[0].merge_commit_sha', reads.map(show).join(' / ') + ' / ' + JSON.stringify(asked));
}

// where: the commands by the full paths the rules file names, or exit 3.
{
  const root = makeProject(GITHUB);
  const none = run(root, ['where']);
  // The rule as setup writes it since issue #325: the plugin's script and this project.
  const script = path.join(pluginFolder(), 'scripts', 'host-read.js');
  write(root, '.codex/rules/tk-host-reads.rules', 'prefix_rule(\n    pattern = [' + [process.execPath, script, '--project', root].map(w => JSON.stringify(w)).join(', ') + '],\n    decision = "allow",\n)\n');
  const printed = run(root, ['where']);
  check('314: where prints the full command for each read',
    none.status === 3 && printed.status === 0 && ['issue <n>', 'pr <n>', 'pr-list', 'pr-diff <n>', 'merged', 'fetch [<branch>]', 'audit'].every(f => printed.stdout.includes('  ' + process.execPath + ' ' + script + ' --project ' + root + ' ' + f)), show(none) + ' / ' + show(printed).slice(0, 300));
}

{
  const script = path.join(pluginFolder(), 'scripts', 'host-read.js');
  const target = makeProject(GITHUB);
  const elsewhere = makeProject('https://github.com/example/elsewhere.git');
  forget();
  // Since Step 4 the plugin's copy first checks that the sandbox holds here.
  const r = run(target, ['--project', target, 'issue', '7'], { script, cwd: elsewhere, env: require('./standin-codex.js').standinCodex({ sandbox: 'held' }).env(BASE_ENV) });
  const asked = calls().filter(c => c.name === 'gh');
  const noProject = run(target, ['issue', '7'], { script, cwd: target });
  const fromCopy = run(target, ['--project', target, 'issue', '7']);
  check('325: a run from the plugin folder reads for the project named after --project',
    r.status === 0 && asked.length === 1 && asked[0].cwd === target && asked[0].args.join(' ') === 'issue view 7 --json title,body'
      && refused(noProject) && refused(fromCopy),
    show(r) + ' / ' + JSON.stringify(asked.map(c => c.cwd)) + ' / ' + show(noProject) + ' / ' + show(fromCopy));
}
{
  const root = makeProject(GITHUB);
  const script = path.join(pluginFolder(), 'scripts', 'host-read.js');
  write(root, '.codex/rules/tk-host-reads.rules', 'prefix_rule(\n    pattern = [' + [process.execPath, script, '--project', root].map(w => JSON.stringify(w)).join(', ') + '],\n    decision = "allow",\n)\n');
  const printed = run(root, ['where']);
  const command = process.execPath + ' ' + script + ' --project ' + root;
  check('325: where prints the four words the host-read rule names',
    printed.status === 0 && ['issue <n>', 'pr <n>', 'pr-list', 'pr-diff <n>', 'merged', 'fetch [<branch>]', 'audit'].every(f => printed.stdout.includes('  ' + command + ' ' + f)), show(printed).slice(0, 400));
}

// Issue #325: started the way the rule names it, the plugin's copy runs the
// sandbox self-test first, as the checkpoint script does: the same Codex
// version reads its record, another version tests again, and a failed test
// refuses before anything is read. A stand-in codex plays the sandbox.
{
  const { standinCodex } = require('./standin-codex.js');
  const sc = standinCodex({ version: '0.172.0', sandbox: 'held' });
  const script = path.join(pluginFolder(), 'scripts', 'host-read.js');
  const root = makeProject(GITHUB);
  forget();
  const env = () => sc.env(BASE_ENV);
  const first = run(root, ['--project', root, 'issue', '7'], { script, env: env() });
  const again = run(root, ['--project', root, 'issue', '7'], { script, env: env() });
  const readsBefore = calls().filter(c => c.name === 'gh').length;
  sc.set({ version: '0.173.0', sandbox: 'landed' });
  const third = run(root, ['--project', root, 'issue', '7'], { script, env: env() });
  check('325: another Codex version runs the self-test again before anything is read',
    first.status === 0 && again.status === 0 && readsBefore === 2 && sc.sandboxCalls().length === 2
      && refused(third, /self-test[^\n]*setup command/) && calls().filter(c => c.name === 'gh').length === 2,
    show(first) + ' / ' + show(third) + ' tests ' + sc.sandboxCalls().length + ' reads ' + calls().filter(c => c.name === 'gh').length);
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
