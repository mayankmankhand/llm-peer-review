#!/usr/bin/env node
'use strict';
// host-read.js - read from the host (GitHub or GitLab), fetch, and scan
// packages from Codex, whose sandbox keeps the network off (issue #314, pass 2).
//
// Why it exists: Codex's workspace sandbox blocks the network, so reading an
// issue or a pull request, `git fetch` and `npm audit` fail inside it and Codex
// asks before each one, where Claude Code runs them without a question. A Codex
// rules file in the project's main folder names the PLUGIN'S OWN copy of this
// script by four fixed words, this machine's node program, the script's full
// path inside the plugin's folder, `--project` and the project's folder (issue
// #325), with the decision `allow` ("Run the command outside the sandbox
// without prompting"). It is started by an agent that sits inside the sandbox,
// chooses the arguments after those words and can write every file in the
// working tree, and nothing that agent can write may get to run, or to choose
// what is sent, out here. Every action only reads from the host; what
// changes something there (a push, a new pull request, a landing, a new issue)
// is not here and keeps Codex's own prompt.
//
// Usage, by the full paths `where` prints (a relative path matches no rule):
//   node <project>/.agents/tk/scripts/host-read.js where
//   node <plugin>/scripts/host-read.js --project <project> <action>, one of:
//   ... host-read.js issue <n>        the issue's title and body
//   ... host-read.js pr <n>           the pull request: number, title, body, branch, head commit, state, mergeable
//   ... host-read.js pr-list          the newest pull requests, open and closed
//   ... host-read.js pr-diff <n>      the pull request's changes
//   ... host-read.js merged           the merge commit of the most recently merged pull request
//   ... host-read.js fetch [<branch>] git fetch origin, or one branch of it
//   ... host-read.js audit            npm audit --json for this project's lock file
//   ... host-read.js audit toolkit    the same for the toolkit copy's own packages,
//                                     .agents/tk/scripts/ (issue #325, from #317)
//
// Each prints what the matching `gh`, `glab`, `git fetch` or `npm audit --json`
// call prints. The host is read from the `origin` remote, as the host table
// says: github.com means gh, gitlab.com means glab, and a remote that names
// neither takes whichever of the two is installed. On GitLab "pull request"
// means merge request, and the same actions call glab.
//
// What keeps it safe to run outside the sandbox:
//   * The project is fixed, never the folder it was started in: the plugin's
//     copy acts only on the folder named after --project, by its full path and
//     reached through no link (the rule names it as a fixed word), and a
//     project's own copy only on the project it sits in. Either way it must be
//     the top folder of a git repository.
//   * Its arguments have one fixed shape each: an action, and at most one
//     number or one branch name. Any other word is refused, so the caller
//     never adds an option, a field, an address or a second command. The
//     fields each call asks the host for are fixed here.
//   * Its child programs get a cleaned environment: the checkpoint script's
//     (no GIT_ or NODE_ variable, a PATH with no folder the sandbox can write),
//     and no variable that tells gh, glab or npm where to go or who to be.
//     Every program is started by its full path, found on that PATH.
//   * fetch talks only to `origin`, refuses a remote whose address would run a
//     program (a transport such as ext::, an upload-pack program named in the
//     settings, an address that starts with a dash), and starts git with hooks,
//     the file-system monitor and those transports switched off. It takes a
//     plain branch name (not HEAD, not a full ref name), fetches it into
//     origin's copy only, and makes the local branch of that name only when
//     there is none, so a branch this machine has never moves (issue #325).
//   * A read or a fetch refuses while git's settings include a settings file
//     inside the project, which an agent inside the sandbox can write (#325).
//   * Started from the plugin's folder, it acts only where the sandbox
//     self-test says Codex's sandbox holds here, as the checkpoint script does.
//   * audit never runs npm in the project. It copies package.json and the lock
//     file, each a plain file of this project and never a link, into a fresh
//     folder under the user's home folder, where the sandbox cannot write, and
//     runs `npm audit --json` there: a settings file planted in the project
//     (.npmrc) is not read, and no package script runs.
// What it relies on is what the checkpoint script relies on: Codex's sandbox
// keeping .codex/ and the plugin's folder read-only, and Codex's handling of a
// typed line.
// The maintainer's sandbox test, scripts/probe-codex-access.js, measures both,
// and tries each of this script's defences with the defence off first. The gh,
// glab, git and npm programs and the user's own settings for them are trusted
// as they are in the user's own terminal.
//
// Contract: stdout = what the call printed, or the lines of `where`; stderr =
// one line that starts `host-read.js: `, after anything the program itself said.
// Exit 0 the read was made (audit: npm answered in JSON, whatever it found);
// 1 the program failed; 2 refused (`host-read.js: refused: <why>`); 3 `where`
// found no rule for this copy. Dependency-free beyond the shared module beside
// it (outside-git.js), which holds the checks every script that runs outside the
// sandbox makes; programs run through spawnSync with argument arrays, never a shell.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findProgram, inside, realOrNull, projectOf, ruleWords, typedWord } = require('./checkpoint.js');
const { kit, sandboxGate } = require('./outside-git.js');

const RULES_REL = '.codex/rules/tk-host-reads.rules';
const NUMBER = /^[1-9][0-9]{0,8}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;
const MAX_PACKAGE_FILE_BYTES = 64 * 1024 * 1024;
const FORMS = ['issue <n>', 'pr <n>', 'pr-list', 'pr-diff <n>', 'merged', 'fetch [<branch>]', 'audit', 'audit toolkit'];
const USAGE = 'the forms are `where`, ' + FORMS.map(f => '`' + f + '`').join(', ');
// What each read asks the host for, fixed here: [gh arguments, glab arguments].
const READS = {
  issue: (n) => [['issue', 'view', n, '--json', 'title,body'], ['issue', 'view', n, '--output', 'json']],
  pr: (n) => [['pr', 'view', n, '--json', 'number,title,body,headRefName,headRefOid,state,mergeable'], ['mr', 'view', n, '--output', 'json']],
  'pr-list': () => [['pr', 'list', '--state', 'all', '--limit', '30', '--json', 'number,title,state,url,headRefName,mergedAt'], ['mr', 'list', '--all', '--per-page', '30', '--output', 'json']],
  'pr-diff': (n) => [['pr', 'diff', n], ['mr', 'diff', n]],
  merged: () => [['pr', 'list', '--state', 'merged', '--json', 'number,mergedAt,mergeCommit', '--jq', 'sort_by(.mergedAt)|reverse|.[0].mergeCommit.oid'],
    ['mr', 'list', '--merged', '--order', 'merged_at', '--sort', 'desc', '--per-page', '1', '--output', 'json', '--jq=.[0].merge_commit_sha']],
};

// The environment gh, glab and npm get: the cleaned one git gets, less every
// variable that tells them which host, repository, account, settings folder or
// registry to use, and with no pager and no question asked.
function readEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(GH|GLAB|GITLAB|GITHUB|NPM|YARN|PNPM)_/i.test(k) || /^(PAGER|BROWSER|EDITOR|VISUAL|SSH_ASKPASS)$/i.test(k)) continue;
    out[k] = v;
  }
  return Object.assign(out, { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', PAGER: 'cat' });
}

// The words audit gives npm, fixed here: read the lock file only, as JSON, and
// run no package script.
const AUDIT_WORDS = ['audit', '--json', '--package-lock-only', '--ignore-scripts'];
// The temp folders by their real paths, where Codex's sandbox can write.
function tempFolders() {
  return [os.tmpdir()].concat(process.platform === 'win32' ? [] : ['/tmp']).map(t => realOrNull(t) || t);
}
// What to start for npm (issue 336), from the program findProgram found:
// { file, args } to hand to spawnSync, or { refused: <why> }. On Windows npm
// is npm.cmd, a batch file Windows Node will not start without a command shell
// (EINVAL), and this script runs outside Codex's sandbox, so it starts no
// shell. It starts npm's own script instead, node_modules/npm/bin/npm-cli.js
// beside npm.cmd (where npm's installer puts it), with the Node running this
// script, and hands it the script's real path, so a link swapped in after the
// check changes nothing. That script must be a plain file, not a link, whose
// real path is outside the project and the temp folders; any other layout is
// refused, never guessed. Anywhere else, npm.exe included, the program found
// is started as it is. opts: { platform, node, root, temps }, each defaulting
// to this machine's (root: no project to keep out of); a test names them.
function npmStart(found, args, opts) {
  const o = opts || {};
  if ((o.platform || process.platform) !== 'win32' || !/\.cmd$/i.test(found)) return { file: found, args: args.slice() };
  const rel = path.join('node_modules', 'npm', 'bin', 'npm-cli.js');
  const ask = ': ask the user to run npm audit';
  const script = path.join(path.dirname(found), rel);
  let st;
  try { st = fs.lstatSync(script); } catch (e) {
    return { refused: 'npm here is ' + path.basename(found) + ', and npm\'s own script (' + rel + ') is not beside it, so npm cannot be started without a command shell' + ask };
  }
  if (!st.isFile()) return { refused: 'npm\'s own script beside ' + path.basename(found) + ' (' + rel + ') is not a plain file (a linked file is refused)' + ask };
  const real = realOrNull(script);
  if (real === null) return { refused: 'npm\'s own script beside ' + path.basename(found) + ' could not be resolved' + ask };
  if (o.root && inside(o.root, real)) return { refused: 'npm\'s own script beside ' + path.basename(found) + ' is inside the project, where Codex\'s sandbox can write' + ask };
  if ((o.temps || tempFolders()).some(t => inside(t, real))) return { refused: 'npm\'s own script beside ' + path.basename(found) + ' is inside the temp folder, where Codex\'s sandbox can write' + ask };
  return { file: o.node || process.execPath, args: [real].concat(args) };
}

function main() {
  const proj = projectOf('host-read.js', __filename, process.argv.slice(2));
  const k = kit('host-read.js', __filename, proj);
  const { root, refuse, git, ask, out } = k;
  const ENV = readEnv(k.ENV);
  const programs = {};
  // One program by its full path, found once; refused when there is none. Only
  // npm takes a .cmd name on Windows, because only npm has a start that does
  // not need a command shell (npmStart).
  const program = (name) => {
    if (programs[name] === undefined) programs[name] = findProgram(name, ENV, name === 'npm' ? { cmd: true } : undefined);
    if (programs[name] === null) refuse('no ' + name + ' program was found on the search path, outside the project and the temp folder');
    return programs[name];
  };
  const start = (name, args, cwd) => spawnSync(program(name), args, { cwd: cwd || root, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  // The program failed: what it said, then this script's own line.
  const failed = (what, r) => {
    const said = String((r && r.stderr) || '').trim();
    if (said) console.error(said.split('\n').slice(-6).join('\n'));
    const blocked = /Could not resolve host|network is unreachable|Operation not permitted|dial tcp|ENOTFOUND|EAI_AGAIN|ECONNREFUSED/i.test(said)
      ? ' The network is blocked here, so this command ran inside the sandbox: run `node .agents/tk/scripts/host-read.js where` and type the command exactly as it prints it, full paths included.' : '';
    console.error('host-read.js: ' + what + (r && r.error ? ' (' + r.error.code + ')' : '') + blocked);
    process.exit(1);
  };

  const args = proj.args;
  const action = args[0];

  if (action === 'where') {
    if (args.length !== 1) refuse(USAGE);
    if (proj.fromPlugin) refuse('where is run from the project\'s own copy: node .agents/tk/scripts/host-read.js where');
    // The four words this project's rule names (issue #325). A rule whose node
    // program or plugin script is gone since makes ruleWords say so and exit 3.
    const words = ruleWords(root, RULES_REL, 'host-read.js');
    if (words === null) {
      console.log('No Codex rule in this folder names the plugin\'s host-read script for this project, so Codex will ask before each read from the host, each fetch and each package scan: run the usual command and let the user approve it. The plugin\'s setup command, run in Claude Code in this project\'s main folder, writes the rule (it is written per machine and never saved in git).');
      process.exit(3);
    }
    const command = words.map(typedWord).join(' ');
    console.log('Read from the host, fetch, or scan packages: type one of these as it is printed, on a line of its own, from this project\'s main folder. Each prints what the matching gh, glab, git fetch or npm audit --json call prints.');
    for (const form of FORMS) console.log('  ' + command + ' ' + form);
    process.exit(0);
  }
  if (!Object.keys(READS).concat(['fetch', 'audit']).includes(action)) refuse(USAGE);
  // The plugin's copy, started the way a Codex rule names it, acts only where
  // Codex's sandbox holds on this machine (issue #325): the gate refuses
  // otherwise. A project's own copy is let out by no rule, so it runs no test.
  if (proj.fromPlugin) sandboxGate('host-read.js', proj, k.ENV, 'run this read');

  if (READS[action]) {
    const takesNumber = READS[action].length === 1;
    if (args.length !== (takesNumber ? 2 : 1)) refuse(action + (takesNumber ? ' takes one number and nothing else: ' : ' takes no other word: ') + USAGE);
    if (takesNumber && !NUMBER.test(args[1])) refuse(action + ' takes a number in digits: ' + (args[1].startsWith('-') ? 'an argument may not start with a dash' : args[1]));
    k.mainFolder(null);
    // gh and glab start git in the project, which reads its settings.
    k.refuseProjectSettings([], root, [k.repoFolder()], 'run this read');
    // The host, read from the origin remote as the host table says.
    const url = out(ask(['config', '--get', 'remote.origin.url']));
    let host = /github\.com/i.test(url) ? 'gh' : /gitlab\.com/i.test(url) ? 'glab' : null;
    if (host === null) {
      const have = ['gh', 'glab'].filter(n => findProgram(n, ENV) !== null);
      if (have.length === 2) refuse('the origin remote names neither GitHub nor GitLab and both gh and glab are installed: ask the user which host this project uses');
      if (have.length === 0) refuse('neither gh nor glab was found on the search path: ask the user to install the one for this project\'s host');
      host = have[0];
    }
    const [gh, glab] = READS[action](args[1]);
    const call = host === 'gh' ? gh : glab;
    const r = start(host, call);
    if (r.error || r.status !== 0) failed(host + ' ' + call.slice(0, 2).join(' ') + ' failed', r);
    process.stdout.write(r.stdout || '');
    process.exit(0);
  }

  if (action === 'fetch') {
    if (args.length > 2) refuse('fetch takes at most one branch name: ' + USAGE);
    const branch = args[1];
    if (branch !== undefined && (!BRANCH.test(branch) || branch.includes('..') || branch.includes('//') || branch.endsWith('/') || branch.endsWith('.lock') || branch.endsWith('.'))) {
      refuse('fetch takes a branch name in letters, digits, dots, dashes, underscores and slashes: ' + (branch.startsWith('-') ? 'an argument may not start with a dash' : branch));
    }
    // A plain branch name: not HEAD or another of git's own names, and not a
    // full ref name, which would write wherever it names (issue #325).
    if (branch !== undefined && (/^refs\//.test(branch) || /^[A-Z_]*HEAD$/.test(branch))) refuse('fetch takes a plain branch name, not HEAD or a full ref name: ' + branch);
    const gitDir = k.mainFolder(['reference-transaction'], 'fetch');
    k.refuseProjectSettings([], root, [gitDir], 'fetch');
    k.originForFetch('fetch');
    // The branch goes into origin's copy only (refs/remotes/origin/<branch>), as
    // a plain fetch puts it. The local branch of that name is made from it, as
    // the landing skill needs, only when there is none: update-ref with an
    // empty old value refuses a branch that exists, so none ever moves.
    const spec = branch === undefined ? [] : ['+refs/heads/' + branch + ':refs/remotes/origin/' + branch];
    const r = git(k.NO_PROGRAM_TRANSPORT.concat(['fetch', '--no-recurse-submodules', 'origin'], spec));
    if (r.status !== 0) failed('git fetch failed', r);
    process.stdout.write((r.stdout || '') + (r.stderr || ''));
    if (branch !== undefined && ask(['show-ref', '--verify', '--quiet', 'refs/heads/' + branch]).status !== 0) {
      const fetched = out(ask(['rev-parse', '--verify', '-q', 'refs/remotes/origin/' + branch + '^{commit}']));
      if (/^[0-9a-f]{40,64}$/.test(fetched)) git(['update-ref', '-m', 'tk: fetch', 'refs/heads/' + branch, fetched, '']);
    }
    console.log('fetched: origin' + (branch !== undefined ? ' ' + branch : ''));
    process.exit(0);
  }

  // action === 'audit'
  if (args.length > 2 || (args.length === 2 && args[1] !== 'toolkit')) refuse('audit takes no other word but toolkit: ' + USAGE);
  k.mainFolder(null);
  // The folder whose packages are scanned: with `toolkit`, the toolkit copy's
  // own scripts folder in the main folder (issue #325, from #317), reached
  // through no link; else the side copy this was started in, when git lists it
  // as this repository's, else the project's main folder.
  let folder = root;
  if (args[1] === 'toolkit') {
    folder = path.join(root, '.agents', 'tk', 'scripts');
    if (realOrNull(folder) !== folder) refuse('.agents/tk/scripts is not a plain folder of this project (a linked folder is refused), so there is no toolkit copy to scan');
  } else {
    const here = realOrNull(process.cwd());
    if (here !== null && here !== root && inside(k.base, here)) {
      const copy = k.listed().map(w => realOrNull(w.dir)).find(dir => dir !== null && dir !== root && inside(dir, here));
      if (copy) folder = copy;
    }
  }
  // A plain file of that folder, never a link: its bytes, or null when absent.
  const plainFile = (name) => {
    let st = null;
    try { st = fs.lstatSync(path.join(folder, name)); } catch (e) { return null; }
    if (!st.isFile()) refuse(name + ' is not a plain file of this project (a linked file is refused)');
    if (st.size > MAX_PACKAGE_FILE_BYTES) refuse(name + ' is over ' + MAX_PACKAGE_FILE_BYTES + ' bytes');
    return fs.readFileSync(path.join(folder, name));
  };
  const manifest = plainFile('package.json');
  const lockName = ['package-lock.json', 'npm-shrinkwrap.json'].find(n => plainFile(n) !== null);
  if (manifest === null || lockName === undefined) refuse('this project has no package.json with a package-lock.json beside it, so there is nothing npm can scan');
  const lock = plainFile(lockName);
  // A fresh folder under the user's home, where the sandbox cannot write. It is
  // cleared before this script says anything about the result, because a
  // refusal ends the process at once.
  const cache = path.join(os.homedir(), '.cache', 'llm-peer-review');
  const temps = tempFolders();
  try { fs.mkdirSync(cache, { recursive: true, mode: 0o700 }); } catch (e) { refuse('the user\'s cache folder could not be made (' + e.code + '): ask the user to run npm audit'); }
  const realCache = realOrNull(cache);
  if (realCache === null || inside(root, realCache) || temps.some(t => inside(t, realCache))) refuse('the user\'s cache folder is inside the project or the temp folder, where Codex\'s sandbox can write: ask the user to run npm audit');
  // npm by the start npmStart gives it, decided before the work folder is made,
  // since a refusal ends the process at once.
  const npm = npmStart(program('npm'), AUDIT_WORDS, { root, temps });
  if (npm.refused) refuse(npm.refused);
  const work = fs.mkdtempSync(path.join(realCache, 'audit-'));
  let r = null;
  try {
    fs.writeFileSync(path.join(work, 'package.json'), manifest);
    fs.writeFileSync(path.join(work, lockName), lock);
    r = spawnSync(npm.file, npm.args, { cwd: work, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* nothing to clear */ }
  }
  let answered = false;
  try { JSON.parse(r.stdout || ''); answered = true; } catch (e) { answered = false; }
  if (r.error || !answered) failed('npm audit gave no answer', r);
  process.stdout.write(r.stdout);
  process.exit(0);
}

if (require.main === module) main();
module.exports = { readEnv, npmStart, AUDIT_WORDS };
