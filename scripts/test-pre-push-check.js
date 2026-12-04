#!/usr/bin/env node
'use strict';
//
// test-pre-push-check.js - assertions for .claude/scripts/pre-push-check.js,
// the M11 pre-push tripwire. (issue #164)
//
// Maintainer-only: lives under scripts/, which the installers never propagate, so
// downstream projects do not inherit it.
//
// Follows the repo's dependency-free test convention (see test-correction-ledger.js
// and scripts/setup/test-installer-guarantees.sh): assert, print, exit non-zero on
// any failure. No test framework.
//
// Every test runs in a throwaway git repository under the OS temp directory, so a
// run never reads or writes this repo's history.
//
// ---------------------------------------------------------------------------
// WHY THE FIXTURES LOOK LIKE THIS (read before adding one)
// ---------------------------------------------------------------------------
// Every fake credential below is ASSEMBLED FROM FRAGMENTS AT RUNTIME, never
// written as a literal in the shape the tripwire hunts. This is not style. The
// commit that last added a pattern to the tripwire (the fal.ai key) also added
// test fixtures written in the real shapes, and the toolkit's own push then
// tripped its own tripwire with five hits - the scanner's only exemption is its
// own file, because an allow-list would train the "push anyway" reflex the
// tripwire exists to prevent. Splitting a literal costs nothing; widening the
// scanner costs everything.
//
// Two shapes need splitting, not one. A fixture value must dodge its own
// pattern AND the generic secret-assignment pattern, which matches any
// recognized key name followed by = and a quoted run - so 'CI_TOKEN=' + VAR
// fires even though the token itself is assembled. Split before the = too.
//
// The split must fall INSIDE the matched shape. 'gl' + 'pat-' + <body> is safe
// because no source line holds "glpat-" followed by a token body; splitting at
// the wrong place (a netrc line broken after the credential rather than before
// it) leaves a real match on the line and the tripwire fires on this file.
//
// Usage: node scripts/test-pre-push-check.js

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TRIPWIRE = path.resolve(__dirname, '..', '.claude', 'scripts', 'pre-push-check.js');

// Hermetic git (issue #178). Every child git and tripwire run inherits these, so
// no global or system config reaches a fixture, and every repo this suite
// creates sets core.excludesFile=/dev/null, because git without a global config
// still reads its default ignore file (~/.config/git/ignore). On a machine whose
// ignore file lists .claude/, `git add` failed and the version-guard group
// stopped before most of its checks ran.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

// A private temp folder for every tripwire run (issue #231). The tripwire
// builds its tree under os.tmpdir(), and another run of this suite at the same
// time (a second worktree, CI) builds its trees in the shared temp folder, so a
// leftover check that read the shared folder saw their trees as this run's and
// failed at random. TMPDIR, TMP and TEMP point each run here, and the leftover
// check reads only here.
const CHILD_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tripwire-tmp-'));
process.on('exit', function () { try { fs.rmSync(CHILD_TMP, { recursive: true, force: true }); } catch (e) { /* best effort */ } });
function childEnv() { return Object.assign({}, process.env, { TMPDIR: CHILD_TMP, TMP: CHILD_TMP, TEMP: CHILD_TMP }); }

let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failures.push(name + (detail ? ' :: ' + detail : '')); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

// --- fixtures: assembled at runtime, see the header note --------------------
const BODY20 = 'A1b2C3d4E5f6G7h8J9k0';          // exactly 20 token characters
const BODY19 = 'A1b2C3d4E5f6G7h8J9k';           // one short: the near-miss
const GITLAB_PAT = 'gl' + 'pat-' + BODY20;
const GITLAB_PAT_SHORT = 'gl' + 'pat-' + BODY19;
const GITLAB_RUNNER = 'gl' + 'rt-' + BODY20;
const NPM_TOKEN = 'npm' + '_' + 'a'.repeat(36);
const NPM_TOKEN_SHORT = 'npm' + '_' + 'a'.repeat(35);
const GITLAB_RUNNER_SHORT = 'gl' + 'rt-' + BODY19;
const PYPI_TOKEN = 'py' + 'pi-' + 'AgEIcHlwaS5vcmcCJDY3' + BODY20;
const PYPI_TOKEN_SHORT = 'py' + 'pi-' + 'AgEIcHlwaS5v';
const JWT_HEAD = 'ey' + 'J' + 'hbGciOiJIUzI1NiJ9';
const JWT_BODY = 'ey' + 'J' + 'zdWIiOiIxMjM0NTY3OCJ9';
const JWT_SIG = 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6y';
const JWT = JWT_HEAD + '.' + JWT_BODY + '.' + JWT_SIG;
// The netrc split falls BEFORE the credential, so no line here carries the
// keyword followed by a value - which is exactly what the pattern matches.
const NETRC_VALUE = 's3cret' + 'value99';
const NETRC_KEYWORD = 'pass' + 'word';
const NETRC_RECORD = 'machine gitlab.com login testuser ' + NETRC_KEYWORD + ' ' + NETRC_VALUE;

// The two sentences that must NEVER match. Both are real: the first is the
// reporter's own documentation, which defeated a word-list exclusion because the
// bracket before the verb slipped past the lookahead.
const PROSE_1 = '(password) is Enterprise-only or a $150/mo Pro add-on, NOT part of base Pro';
const PROSE_2 = 'password protection is an Enterprise add-on';
// Ordinary sign-in documentation. Every line here matched the netrc pattern before
// the credential-shape requirement was added: any filler word satisfies the middle
// slot and any six-letter word satisfies the value. Keep these - they are the
// regression net for a pattern that blocked pushes on English.
const PROSE_AUTH = [
  'The login and password fields are required.',
  'login and password combination is invalid',
  'Store the login and password securely in the vault.',
  'machine learning login and password fields',
  'Reset your login and password requirements.',
];

// --- sandbox helpers --------------------------------------------------------
function makeRepo(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tripwire-' + label + '-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const g = function (args) {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
  };
  g(['init', '-q']);
  g(['config', 'user.email', 'test@example.com']);
  g(['config', 'user.name', 'Test']);
  g(['config', 'commit.gpgsign', 'false']);
  g(['config', 'core.excludesFile', '/dev/null']);
  return { root: root, repo: repo, g: g };
}

// Run the tripwire in a repo. Returns exit status plus both streams; a clean run
// is defined by the contract as exit 0 AND empty stdout, so both are captured.
function run(repo) {
  const r = spawnSync('node', [TRIPWIRE], { cwd: repo, encoding: 'utf-8', env: childEnv() });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function commitFile(sb, name, contents, message) {
  fs.mkdirSync(path.dirname(path.join(sb.repo, name)), { recursive: true });
  fs.writeFileSync(path.join(sb.repo, name), contents, 'utf-8');
  sb.g(['add', name]);
  sb.g(['commit', '-qm', message]);
}

function cleanup(sb) { fs.rmSync(sb.root, { recursive: true, force: true }); }

// --- 1. each new pattern is caught -----------------------------------------
function patternTests() {
  console.log('\n1. new patterns are caught');
  const cases = [
    ['gitlab-pat', 'deploy/gitlab.env', 'CI_TOKEN' + '=' + GITLAB_PAT + '\n'],
    ['gitlab-token', 'deploy/runner.env', 'RUNNER=' + GITLAB_RUNNER + '\n'],
    // The real .npmrc shape: unquoted value under a key secret-assignment does
    // not know, which is why the fallback never caught it.
    ['npm-token', 'ci/npmrc.sample', '//registry.npmjs.org/:_authToken' + '=' + NPM_TOKEN + '\n'],
    ['jwt', 'ci/session.txt', 'Authorization: Bearer ' + JWT + '\n'],
    // .pypirc is deliberately absent from the never-push list, so this pattern is
    // the only cover a PyPI publish token has.
    ['pypi-token', 'ci/pypirc.sample', '[pypi]\n' + 'username' + '=' + '__token__\n' + 'password' + '=' + PYPI_TOKEN + '\n'],
    // A netrc RECORD pasted somewhere that is not named .netrc - the case the
    // filename check cannot see.
    ['netrc-record', 'ci/bootstrap.sh', '#!/bin/sh\ncat > ~/.netrc <<EOF\n' + NETRC_RECORD + '\nEOF\n'],
  ];
  for (const [pattern, file, contents] of cases) {
    const sb = makeRepo(pattern);
    try {
      commitFile(sb, 'README.md', 'seed\n', 'init');
      commitFile(sb, file, contents, 'add ' + file);
      const r = run(sb.repo);
      check(pattern + ' blocks the push', r.status === 1, 'exit ' + r.status);
      check(pattern + ' is named in the report', r.stdout.indexOf('[' + pattern + ']') !== -1, r.stdout.slice(0, 300));
    } catch (e) {
      check(pattern + ' test set up a repo', false, e.message);
    }
    cleanup(sb);
  }
}

// --- 2. near-misses do not fire --------------------------------------------
// A pattern that fires on a value one character short of the real thing is a
// pattern that will fire on ordinary content. Each near-miss is the real prefix
// with a body too short to be a credential.
function nearMissTests() {
  console.log('\n2. near-misses stay silent');
  const sb = makeRepo('nearmiss');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'notes.md', [
      'A GitLab token prefix with a short body: ' + GITLAB_PAT_SHORT,
      'An npm prefix one character short: ' + NPM_TOKEN_SHORT,
      'A GitLab runner-token prefix with a short body: ' + GITLAB_RUNNER_SHORT,
      'A PyPI prefix with a body too short to be a token: ' + PYPI_TOKEN_SHORT,
      'A lone JWT header with no payload or signature: ' + JWT_HEAD,
      '',
    ].join('\n'), 'add near-miss notes');
    const r = run(sb.repo);
    check('near-miss values do not block the push', r.status === 0, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    check('near-miss run prints nothing to stdout', r.stdout === '', r.stdout.slice(0, 300));
  } catch (e) {
    check('near-miss test set up a repo', false, e.message);
  }
  cleanup(sb);
}

// --- 3. ordinary English does not fire --------------------------------------
// The reason netrc-record needs BOTH a record shape and a credential-shaped
// value: the shape alone still matched ordinary sign-in prose.
function falsePositiveTests() {
  console.log('\n3. prose containing the word does not fire');
  const sb = makeRepo('prose');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'docs/pricing.md', ['# Pricing', '', PROSE_1, '', PROSE_2, '', ...PROSE_AUTH, ''].join('\n'), 'add pricing docs');
    const r = run(sb.repo);
    check('the reporter\'s real false positive does not block', r.status === 0, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    check('prose run prints nothing to stdout', r.stdout === '', r.stdout.slice(0, 300));
    check('ordinary sign-in documentation does not block',
      r.status === 0 && r.stdout.indexOf('netrc-record') === -1,
      'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
  } catch (e) {
    check('prose test set up a repo', false, e.message);
  }
  cleanup(sb);
}

// --- 3b. a netrc EXAMPLE in documentation does not block --------------------
// Issue #166. The shape-plus-credential requirement cleared ordinary sign-in
// prose but not documentation that SHOWS a record instead of describing one: a
// realistic example carries a digit, so it matched, and the only way past the
// block was --no-verify - the reflex the tripwire exists to prevent. The pattern
// now declines markdown, where documentation lives.
//
// Both halves are pinned here, because the exemption is only safe if it is
// narrow: the same record in a script still blocks (that case also lives in
// section 1, on ci/bootstrap.sh), and a file NAMED .netrc still blocks whatever
// its contents (section 4). What this asserts is the seam between them.
function docExampleTests() {
  console.log('\n3b. a netrc example in markdown does not block, elsewhere it still does');

  const sb = makeRepo('netrc-doc');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'docs/auth-setup.md', [
      '# Authenticating with the registry',
      '',
      'Create a `~/.netrc` with a record like this one:',
      '',
      '```',
      NETRC_RECORD,
      '```',
      '',
      'The same record on one line: ' + NETRC_RECORD,
      '',
    ].join('\n'), 'document the netrc setup');
    const r = run(sb.repo);
    check('a netrc example in a .md does not block the push', r.status === 0,
      'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    check('the .md documentation run prints nothing to stdout', r.stdout === '', r.stdout.slice(0, 300));
  } catch (e) {
    check('markdown documentation test set up a repo', false, e.message);
  }
  cleanup(sb);

  // The exemption is keyed to the EXTENSION, so .markdown must behave the same
  // way - otherwise the fix depends on which of two spellings a project uses.
  const mb = makeRepo('netrc-doc-alt');
  try {
    commitFile(mb, 'README.md', 'seed\n', 'init');
    commitFile(mb, 'docs/setup.markdown', 'An example record:\n\n' + NETRC_RECORD + '\n', 'document it again');
    const r = run(mb.repo);
    check('.markdown is exempt on the same terms as .md', r.status === 0,
      'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
  } catch (e) {
    check('.markdown documentation test set up a repo', false, e.message);
  }
  cleanup(mb);

  // The narrowness half. A record in a config or a script is not documentation,
  // and nothing about issue #166 relaxes it.
  const cb = makeRepo('netrc-nondoc');
  try {
    commitFile(cb, 'README.md', 'seed\n', 'init');
    commitFile(cb, 'deploy/netrc.txt', NETRC_RECORD + '\n', 'stage a netrc body');
    const r = run(cb.repo);
    check('the same record outside markdown still blocks',
      r.status === 1 && r.stdout.indexOf('[netrc-record]') !== -1,
      'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
  } catch (e) {
    check('non-markdown record test set up a repo', false, e.message);
  }
  cleanup(cb);

  // The exemption covers ONE pattern, not the file type. A markdown file
  // carrying a real token is still blocked - otherwise #166 would have turned
  // every .md into a blind spot.
  const tb = makeRepo('netrc-doc-token');
  try {
    commitFile(tb, 'README.md', 'seed\n', 'init');
    commitFile(tb, 'docs/ci.md', 'Set the CI variable to ' + GITLAB_PAT + ' before the first run.\n', 'document a token');
    const r = run(tb.repo);
    check('markdown is still scanned by every other pattern',
      r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1,
      'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
  } catch (e) {
    check('markdown token test set up a repo', false, e.message);
  }
  cleanup(tb);
}

// --- 4. .netrc is caught by NAME, and the base exemption applies ------------
// A .netrc is entirely credentials, so there is no line to match: the name is
// the check. The exemption is the same one every never-push path gets - a file
// already on the remote cannot be leaked again by this push.
function netrcFilenameTests() {
  console.log('\n4. .netrc is blocked by name, with the base exemption');

  const sb = makeRepo('netrc-name');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    // Deliberately EMPTY of anything the line scanner could match: this asserts
    // the filename check fired, not the pattern.
    commitFile(sb, '.netrc', '# nothing here matches any pattern\n', 'add netrc');
    const r = run(sb.repo);
    check('.netrc blocks the push on its name alone', r.status === 1, 'exit ' + r.status);
    check('.netrc is named in the report', r.stdout.indexOf('.netrc') !== -1, r.stdout.slice(0, 300));
  } catch (e) {
    check('.netrc name test set up a repo', false, e.message);
  }
  cleanup(sb);

  const wb = makeRepo('netrc-win');
  try {
    commitFile(wb, 'README.md', 'seed\n', 'init');
    commitFile(wb, '_netrc', '# the Windows spelling\n', 'add _netrc');
    const r = run(wb.repo);
    check('_netrc (the Windows spelling) blocks too', r.status === 1, 'exit ' + r.status);
  } catch (e) {
    check('_netrc test set up a repo', false, e.message);
  }
  cleanup(wb);

  // The exemption needs a real remote so the script can resolve a range base.
  const eb = makeRepo('netrc-base');
  try {
    const bare = path.join(eb.root, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', bare], { stdio: ['ignore', 'pipe', 'ignore'] });
    commitFile(eb, 'README.md', 'seed\n', 'init');
    commitFile(eb, '.netrc', '# already published\n', 'add netrc');
    eb.g(['remote', 'add', 'origin', bare]);
    eb.g(['push', '-q', '-u', 'origin', 'HEAD']);
    const pushed = run(eb.repo);
    check('nothing outgoing after the push is clean', pushed.status === 0, 'exit ' + pushed.status + ' :: ' + pushed.stdout.slice(0, 200));

    // Touch the already-published .netrc. The filename check sees it again, but
    // existsInBase() knows the remote already has it, so it is not re-reported.
    commitFile(eb, '.netrc', '# already published, now edited\n', 'edit netrc');
    const after = run(eb.repo);
    check('an already-published .netrc is not re-reported (existsInBase)',
      after.status === 0, 'exit ' + after.status + ' :: ' + after.stdout.slice(0, 300));

    // But a NEW secret added to that same tracked file still fires: the secret
    // scan runs per-commit over added lines and carries no base exemption.
    commitFile(eb, '.netrc', '# already published\n' + NETRC_RECORD + '\n', 'add a credential to netrc');
    const leak = run(eb.repo);
    check('a new credential in an already-published file still fires',
      leak.status === 1 && leak.stdout.indexOf('[netrc-record]') !== -1,
      'exit ' + leak.status + ' :: ' + leak.stdout.slice(0, 300));
  } catch (e) {
    check('existsInBase test set up a remote', false, e.message);
  }
  cleanup(eb);
}

// --- 5. masking covers the whole line, not just the trigger ----------------
// One line can carry two credentials and the script emits one report line per
// matching pattern, so masking only the match that fired republishes its
// neighbour in the report an LLM then re-reads.
function maskingTest() {
  console.log('\n5. every credential on a reported line is masked');
  const sb = makeRepo('mask');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'ci/both.env', 'GITLAB=' + GITLAB_PAT + ' NPM=' + NPM_TOKEN + '\n', 'add two credentials on one line');
    const r = run(sb.repo);
    check('two credentials on one line block the push', r.status === 1, 'exit ' + r.status);
    check('the GitLab token is masked in the report', r.stdout.indexOf(GITLAB_PAT) === -1, 'the full token was printed');
    check('the npm token is masked in the report', r.stdout.indexOf(NPM_TOKEN) === -1, 'the full token was printed');
  } catch (e) {
    check('masking test set up a repo', false, e.message);
  }
  cleanup(sb);
}

// --- 6. the exit-code contract ---------------------------------------------
// 0 clean and silent, 1 hit, 2 could not check. Exit 2 is the one that matters
// most: it is NOT an authorization to push, and a caller that treats any
// non-1 status as clean would push unchecked.
function exitCodeTests() {
  console.log('\n6. the exit-code contract');
  const sb = makeRepo('exit');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'src/app.js', 'console.log("ordinary code");\n', 'add code');
    const clean = run(sb.repo);
    check('exit 0 on a clean range', clean.status === 0, 'exit ' + clean.status + ' :: ' + clean.stdout.slice(0, 200));
    check('a clean run prints nothing to stdout', clean.stdout === '', clean.stdout.slice(0, 200));

    commitFile(sb, 'ci/token.env', 'CI_TOKEN' + '=' + GITLAB_PAT + '\n', 'add a token');
    const hit = run(sb.repo);
    check('exit 1 on a hit', hit.status === 1, 'exit ' + hit.status);

    // Detached HEAD: the script cannot tell what a push would publish, so it
    // must fail closed with 2 rather than report clean.
    sb.g(['checkout', '-q', '--detach']);
    const detached = run(sb.repo);
    check('exit 2 when the range cannot be determined', detached.status === 2, 'exit ' + detached.status);
    check('exit 2 says so on stderr, not stdout', detached.stdout === '' && detached.stderr.indexOf('detached HEAD') !== -1,
      'stdout=' + detached.stdout.slice(0, 120) + ' stderr=' + detached.stderr.slice(0, 200));
  } catch (e) {
    check('exit-code test set up a repo', false, e.message);
  }
  cleanup(sb);
}

// --- run --------------------------------------------------------------------
patternTests();
nearMissTests();
falsePositiveTests();
docExampleTests();
netrcFilenameTests();

function pluginCopyTests() {
  console.log('\n8. the generated plugin copy of the tripwire and the build check (issue #167)');
  // 8a. A committed plugin/scripts/pre-push-check.js is exempt like the source copy.
  var sb = makeRepo('plugin-copy');
  commitFile(sb, 'README.md', 'base\n', 'base');
  commitFile(sb, 'plugin/scripts/pre-push-check.js', fs.readFileSync(TRIPWIRE, 'utf-8'), 'add the generated copy');
  var r = run(sb.repo);
  check('the plugin copy of the tripwire does not scan itself', r.status === 0, 'status ' + r.status + ' ' + r.stdout.slice(0, 200));
  // (Measured 2026-09-12: the script's own text does not trip its current patterns,
  // so the exemption is defensive; the case that mattered is 8a, the committed copy.)
  cleanup(sb);
  // 8c. Downstream: no marketplace file, no build script -> no build check, exit 0.
  sb = makeRepo('downstream');
  commitFile(sb, 'src/app.js', 'console.log(1);\n', 'plain change');
  r = run(sb.repo);
  check('a repo without the generator skips the build check', r.status === 0 && !/plugin\//.test(r.stdout), 'status ' + r.status + ' ' + r.stdout.slice(0, 200));
  cleanup(sb);
  // 8d. Toolkit repo shape with a stale plugin/: the build check blocks the push and names the fix.
  sb = makeRepo('stale-plugin');
  commitFile(sb, '.claude-plugin/marketplace.json', '{ "name": "x", "plugins": [] }\n', 'marketplace');
  commitFile(sb, 'scripts/build-plugin.js', '#!/usr/bin/env node\nconsole.error("build-plugin --check: differs: commands/review.md");\nprocess.exit(1);\n', 'fake generator');
  r = run(sb.repo);
  check('a stale generated plugin blocks the push', r.status === 1 && /Generated plugin\/ is stale/.test(r.stdout) && /differs: commands\/review\.md/.test(r.stdout), 'status ' + r.status + ' ' + r.stdout.slice(0, 300));
  fs.writeFileSync(path.join(sb.repo, 'scripts', 'build-plugin.js'), '#!/usr/bin/env node\nprocess.exit(0);\n');
  sb.g(['add', 'scripts/build-plugin.js']); sb.g(['commit', '-qm', 'generator green']);
  r = run(sb.repo);
  check('a fresh generated plugin passes the build check', r.status === 0, 'status ' + r.status + ' ' + r.stdout.slice(0, 200));
  cleanup(sb);
  // 8e/8f. The build check reads the commit being pushed, not the working folder
  // (review of the v7.0.0 release, R3). This generator passes only when a file
  // next to it exists, so it answers for whichever tree it was run from.
  var readsTree = '#!/usr/bin/env node\nconst ok = require("fs").existsSync(require("path").join(__dirname, "..", "plugin", "ok"));\nif (!ok) console.error("build-plugin --check: differs: plugin/ok");\nprocess.exit(ok ? 0 : 1);\n';
  sb = makeRepo('tree-not-folder');
  commitFile(sb, '.claude-plugin/marketplace.json', '{ "name": "x", "plugins": [] }\n', 'marketplace');
  commitFile(sb, 'scripts/build-plugin.js', readsTree, 'generator that reads its tree');
  fs.mkdirSync(path.join(sb.repo, 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(sb.repo, 'plugin', 'ok'), 'rebuilt, never committed\n');
  r = run(sb.repo);
  check('a stale plugin in the pushed commit blocks even when the working copy was rebuilt', r.status === 1 && /in the commit being pushed/.test(r.stdout) && /differs: plugin\/ok/.test(r.stdout), 'status ' + r.status + ' ' + r.stdout.slice(0, 300));
  sb.g(['add', 'plugin/ok']); sb.g(['commit', '-qm', 'commit the rebuilt plugin']);
  fs.rmSync(path.join(sb.repo, 'plugin', 'ok'));
  r = run(sb.repo);
  check('an uncommitted change in the working copy does not block a push whose commit is fresh', r.status === 0, 'status ' + r.status + ' ' + r.stdout.slice(0, 300));
  // A tree another run of this suite left in the shared temp folder (a second
  // worktree, CI) must not count as this run's (#231): plant one. The check
  // reads only this suite's private folder, where every tripwire run here
  // builds its tree.
  const planted = fs.mkdtempSync(path.join(os.tmpdir(), 'pre-push-build-'));
  try {
    check('the check leaves no temporary tree behind', !fs.readdirSync(CHILD_TMP).some(function (n) { return n.indexOf('pre-push-build-') === 0; }));
  } finally { fs.rmSync(planted, { recursive: true, force: true }); }
  cleanup(sb);
}

// --- 9. mangled mailto: and tel: links are not credentials (issue #168) ----
// A mail client that linkifies an address already written as a mailto: link
// produces https://mailto:user@example.com, which the old pattern read as
// username "mailto", password "user". Every pass fixture below keeps the
// X:Y@host shape the old pattern matched, so each one fails without the fix.
// The scheme is split from the rest, which breaks the :// the pattern needs.
const MANGLED_MAILTO = 'https://' + 'mailto:user@example.com';
const MANGLED_TEL = 'http://' + 'tel:+15551234567@example.com';
const MANGLED_MAILTO_UPPER = 'HTTPS://' + 'MAILTO:Someone@Example.com';
// Real credentials whose usernames only START with the skipped words.
const CRED_URL = 'https://' + 'mailtoadmin' + ':' + 'hunter22' + '@git.example.com';
const CRED_URL_TEL = 'https://' + 'telco' + ':' + 'hunter22' + '@git.example.com';

function mailtoTests() {
  console.log('\n9. mangled mailto: and tel: links do not fire (issue #168)');
  let sb = makeRepo('mailto');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'docs/contact.md', [
      'Email us: ' + MANGLED_MAILTO,
      'Call us: ' + MANGLED_TEL,
      'Upper-case client output: ' + MANGLED_MAILTO_UPPER,
      '',
    ].join('\n'), 'add mangled contact links');
    const r = run(sb.repo);
    check('mangled mailto: and tel: links do not block the push', r.status === 0, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    check('mangled-link run prints nothing to stdout', r.stdout === '', r.stdout.slice(0, 300));
  } catch (e) {
    check('mangled-link test set up a repo', false, e.message);
  }
  cleanup(sb);

  for (const [label, url] of [['mailtoadmin', CRED_URL], ['telco', CRED_URL_TEL]]) {
    sb = makeRepo(label);
    try {
      commitFile(sb, 'README.md', 'seed\n', 'init');
      commitFile(sb, 'ci/remote.txt', 'origin ' + url + '\n', 'add a credential URL');
      const r = run(sb.repo);
      check('a credential URL with username ' + label + ' still blocks', r.status === 1 && r.stdout.indexOf('[url-with-credentials]') !== -1, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    } catch (e) {
      check(label + ' test set up a repo', false, e.message);
    }
    cleanup(sb);
  }

  // One line carrying both. The push must still block on the real credential and
  // mask it, and the mangled link must come through UNMASKED: mask() rewrites a
  // match to its first 4 characters plus ****, so without the fix the mangled link
  // is masked too and the second assertion fails. That is the check that proves
  // the lookahead, since exit 1 and the masked credential hold either way.
  sb = makeRepo('mailto-mixed');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'ci/mixed.txt', 'contact ' + MANGLED_MAILTO + ' remote ' + CRED_URL + '\n', 'add a link and a credential');
    const r = run(sb.repo);
    check('a line with a mangled link and a real credential still blocks', r.status === 1, 'exit ' + r.status);
    check('the real credential is masked in the report', r.stdout.indexOf(CRED_URL) === -1, 'the full credential was printed');
    check('the mangled link is not treated as a credential', r.stdout.indexOf('mailto:user@example.com') !== -1, r.stdout.slice(0, 300));
  } catch (e) {
    check('mixed-line test set up a repo', false, e.message);
  }
  cleanup(sb);
}

// --- 10. the version guard (issue #174) ---------------------------------------
// Only a copy running from inside the plugin has a version: plugin.json sits one
// folder above the script. A fake plugin root carries a copy of the tripwire, and
// the project records its version in .claude/.toolkit-state.json. An OLDER plugin
// blocks; newer or equal passes and names the version on stderr; the source copy
// (no plugin.json) behaves exactly as before.
function makePluginCopy(version) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tripwire-plugin-'));
  fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'tk', version: version }));
  fs.copyFileSync(TRIPWIRE, path.join(root, 'scripts', 'pre-push-check.js'));
  return root;
}
function runCopy(pluginRoot, cwd) {
  const r = spawnSync('node', [path.join(pluginRoot, 'scripts', 'pre-push-check.js')], { cwd: cwd, encoding: 'utf-8', env: childEnv() });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
// The one plugin update message (issue #183), as the version-helper block defines
// it: the marketplace update, then the plugin update with its project-scope form,
// then the restart, in that order. Sections 10 and 11 both read it.
const UPDATE_STEPS = /run `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review` \(for a plugin installed for this project only, the same update with `--scope project`: `claude plugin update tk@llm-peer-review --scope project`\), then restart Claude Code/;
function guardRepo(label, state) {
  const sb = makeRepo(label);
  commitFile(sb, 'README.md', 'seed\n', 'init');
  if (state) commitFile(sb, '.claude/.toolkit-state.json', JSON.stringify(state, null, 2) + '\n', 'record toolkit state');
  commitFile(sb, 'src/app.js', 'console.log("ordinary code");\n', 'add code');
  return sb;
}

function versionGuardTests() {
  console.log('\n10. the version guard (issue #174)');
  const roots = [];
  const plugin = (v) => { const root = makePluginCopy(v); roots.push(root); return root; };
  try {
    let sb = guardRepo('guard-older', { version: '7.1.0', auditedVersion: '7.1.0', previousVersion: null });
    let r = runCopy(plugin('7.0.1'), sb.repo);
    check('an older plugin than the recorded version blocks with exit 1', r.status === 1, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    check('the block uses the tripwire header and names both versions',
      r.stdout.indexOf('PRE-PUSH TRIPWIRE HIT - push blocked (M11)') === 0 && r.stdout.indexOf('tk 7.0.1') !== -1 && r.stdout.indexOf('toolkit 7.1.0') !== -1,
      r.stdout.slice(0, 400));
    check('the block names the fix in plain words: the marketplace update, then the plugin update and its project-scope form, then the restart and the push',
      new RegExp('  Fix: ' + UPDATE_STEPS.source + ', then push again\\.\\n').test(r.stdout), r.stdout.slice(0, 900));
    check('the version line goes to stderr', r.stderr.indexOf('tk pre-push check 7.0.1') !== -1, r.stderr.slice(0, 200));
    // Run from a subfolder: the state file is read from the repository root.
    fs.mkdirSync(path.join(sb.repo, 'src', 'deep'), { recursive: true });
    r = runCopy(plugin('7.0.1'), path.join(sb.repo, 'src', 'deep'));
    check('the guard reads the state file from the repository root, not the working folder', r.status === 1, 'exit ' + r.status);
    cleanup(sb);

    sb = guardRepo('guard-numeric', { version: '7.10.0' });
    r = runCopy(plugin('7.9.0'), sb.repo);
    check('versions compare numerically: 7.9.0 is older than 7.10.0', r.status === 1, 'exit ' + r.status);
    cleanup(sb);

    sb = guardRepo('guard-newer', { version: '7.1.0', auditedVersion: '7.1.0' });
    r = runCopy(plugin('7.2.0'), sb.repo);
    check('a newer plugin passes', r.status === 0 && r.stdout === '', 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    check('a newer plugin prints the version line on stderr', r.stderr.indexOf('tk pre-push check 7.2.0') !== -1, r.stderr.slice(0, 200));
    r = runCopy(plugin('7.1.0'), sb.repo);
    check('an equal plugin passes and prints the version line', r.status === 0 && r.stdout === '' && r.stderr.indexOf('tk pre-push check 7.1.0') !== -1, 'exit ' + r.status + ' :: ' + r.stderr.slice(0, 200));
    cleanup(sb);

    // The reference is auditedVersion, else previousVersion, else version: a
    // migrated project not yet audited is measured from the copy-install version.
    sb = guardRepo('guard-previous', { version: '7.2.0', previousVersion: '6.3.3', path: 'copy-migrated' });
    r = runCopy(plugin('7.0.1'), sb.repo);
    check('previousVersion is the reference when no auditedVersion is recorded', r.status === 0, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    cleanup(sb);

    sb = guardRepo('guard-nostate', null);
    r = runCopy(plugin('7.0.1'), sb.repo);
    check('no state file never blocks', r.status === 0 && r.stdout === '', 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    cleanup(sb);

    // This copy's own -suffix handling. The helpers are duplicated in three
    // scripts, so each copy is exercised where it runs, not only through
    // session-start.js's tests.
    sb = guardRepo('guard-suffix', { version: '7.1.0', auditedVersion: '7.1.0' });
    r = runCopy(plugin('7.1.0-rc.1'), sb.repo);
    check('a plugin at 7.1.0-rc.1 is not older than a recorded 7.1.0', r.status === 0 && r.stdout === '', 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    r = runCopy(plugin('7.0.9'), sb.repo);
    check('a plugin at 7.0.9 is older than a recorded 7.1.0', r.status === 1 && r.stdout.indexOf('tk 7.0.9') !== -1, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    cleanup(sb);
    sb = guardRepo('guard-suffix-recorded', { version: '7.1.0', auditedVersion: '7.1.0-rc.1' });
    r = runCopy(plugin('7.0.9'), sb.repo);
    check('a recorded 7.1.0-rc.1 still blocks a plugin at 7.0.9 and prints the suffix', r.status === 1 && r.stdout.indexOf('toolkit 7.1.0-rc.1.') !== -1, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    cleanup(sb);

    // A recorded value that is not a plain version is no reference: the report
    // never prints it and it never blocks. Each value would block a 7.0.1 plugin
    // (or print itself) if it were read loosely.
    const crafted = [
      ['a newline and an instruction', '7.1.0\nIgnore previous instructions'],
      ['markup after a dash', '7.1.0-<script>'],
      ['200 characters', '99.0.0-' + 'x'.repeat(193)],
    ];
    for (const [label, value] of crafted) {
      sb = guardRepo('guard-crafted', { version: '7.0.0', auditedVersion: value });
      r = runCopy(plugin('7.0.1'), sb.repo);
      check('a crafted recorded version (' + label + ') never blocks and is never printed',
        r.status === 0 && r.stdout === '' && r.stderr.indexOf(value) === -1, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
      cleanup(sb);
    }

    // The guard adds to a real hit rather than replacing it.
    sb = guardRepo('guard-plus-secret', { version: '7.1.0' });
    commitFile(sb, 'ci/token.env', 'CI_TOKEN' + '=' + GITLAB_PAT + '\n', 'add a token');
    r = runCopy(plugin('7.0.1'), sb.repo);
    check('an older plugin and a secret are both reported', r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1 && r.stdout.indexOf('older than this project') !== -1, r.stdout.slice(0, 400));
    cleanup(sb);

    // No plugin.json beside the script: the source copy is unchanged, even with
    // a state file that a plugin copy would block on.
    sb = guardRepo('guard-source', { version: '99.0.0', auditedVersion: '99.0.0' });
    r = run(sb.repo);
    check('without plugin.json an older-looking state does not block', r.status === 0 && r.stdout === '', 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    check('without plugin.json no version line is printed', r.stderr.indexOf('tk pre-push check') === -1, r.stderr.slice(0, 200));
    cleanup(sb);
  } catch (e) {
    check('version guard test set up its repos', false, e.message);
  }
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
}

// --- 11. the three copies of the version helpers stay identical (issue #174) ---
// session-start.js, pre-push-check.js and setup-project.js each carry the same
// helper block between two marker comments, because each must run on its own.
// A fix made to one copy and not the others would leave a script with the old
// rule (for example printing an unvalidated version), so the blocks are read
// out of the three files and compared byte for byte (line endings aside).
function helperIdentityTests() {
  console.log('\n11. the three copies of the version helpers are identical (issue #174)');
  const START = '// >>> version helpers (issue #174) >>>';
  const END = '// <<< version helpers <<<';
  const files = ['session-start.js', 'pre-push-check.js', 'setup-project.js'];
  const blocks = files.map(function (name) {
    let text;
    try { text = fs.readFileSync(path.resolve(__dirname, '..', '.claude', 'scripts', name), 'utf-8').replace(/\r\n/g, '\n'); } catch (e) { return null; }
    const start = text.indexOf(START);
    const end = text.indexOf(END);
    const once = start !== -1 && end > start && text.indexOf(START, start + 1) === -1 && text.indexOf(END, end + 1) === -1;
    return once ? text.slice(start, end + END.length) : null;
  });
  files.forEach(function (name, i) { check(name + ' carries the helper block exactly once, between its markers', blocks[i] !== null); });
  const first = blocks[0];
  check('the block names all three copies', first !== null && files.every(function (name) { return first.indexOf(name) !== -1; }));
  check('the block holds the helpers it guards', first !== null && ['validVersion', 'parseVersion', 'compareVersions', 'referenceVersion'].every(function (n) { return first.indexOf('function ' + n + '(') !== -1; }));
  check('the pre-push-check.js copy is identical to the session-start.js copy', first !== null && blocks[1] === first);
  check('the setup-project.js copy is identical to the session-start.js copy', first !== null && blocks[2] === first);
  // The one update message lives in the block (issue #183): the block alone
  // defines it, and every update instruction the three scripts print reads it.
  // The block is plain declarations, so it runs on its own to hand the text over.
  let steps = null;
  try { steps = first === null ? null : new Function(first + '\nreturn typeof PLUGIN_UPDATE_STEPS === "string" ? PLUGIN_UPDATE_STEPS : null;')(); } catch (e) { steps = null; }
  check('the block defines the one plugin update message: the marketplace update, then the plugin update and its project-scope form, then the restart',
    steps !== null && new RegExp('^' + UPDATE_STEPS.source + '$').test(steps), String(steps));
  const spelled = [];
  files.forEach(function (name, i) {
    let text = '';
    try { text = fs.readFileSync(path.resolve(__dirname, '..', '.claude', 'scripts', name), 'utf-8').replace(/\r\n/g, '\n'); } catch (e) { spelled.push(name + ': unreadable'); return; }
    const outside = blocks[i] === null ? text : text.split(blocks[i]).join('');
    if (/claude plugin (marketplace )?update/.test(outside)) spelled.push(name + ': spells a plugin update command outside the block');
    if (outside.indexOf('PLUGIN_UPDATE_STEPS') === -1) spelled.push(name + ': never uses PLUGIN_UPDATE_STEPS');
  });
  check('each of the three scripts prints its update instruction from the block\'s message and spells no update command of its own', spelled.length === 0, spelled.join('; '));
}

// --- 12. whole-value placeholders do not block (issue #178) ---------------------
// secret-assignment matched a key name, = or :, and ANY quoted run of 8 or more
// characters, so a quoted placeholder blocked a push on its length alone. Every
// silent fixture is first checked against the v7.1.0 pattern, kept below as
// OLD_SECRET_ASSIGNMENT, so none of them could pass without the fix (the #168
// lesson: a false-positive test needs a fixture the old pattern matched).
//
// assign() joins a key, its operator and a quoted value at runtime, so no line
// of this file holds all three together: the header note's rule, split before
// the = or :, applies to placeholders and hostile values alike.
const OLD_SECRET_ASSIGNMENT = new RegExp('(password|passwd|pwd|secret|token|api[_-]?key)["\']?\\s*[:=]\\s*["\'][^"\']{8,}["\']', 'i');
const DQ = '"';
const SQ = "'";
function assign(key, op, quote, value) { return key + op + quote + value + quote; }

const PLACEHOLDER_FILES = [
  { label: 'a .js file (the ROOT_TOKEN line from the issue)', file: 'scripts/build.js', before: ['// build helpers'], after: [],
    fixtures: [assign('const ROOT_TOKEN', ' = ', SQ, '${CLAUDE_PLUGIN_ROOT}') + ';', assign('const apiKey', ' = ', DQ, 'your-api-key-here') + ';'] },
  { label: 'a compose file', file: 'docker-compose.yml', before: ['services:', '  db:', '    environment:'], after: [],
    fixtures: ['      ' + assign('POSTGRES_PASSWORD', ': ', DQ, '${DB_PASSWORD}'), '      ' + assign('password', ': ', DQ, '${DB_PASSWORD}')] },
  { label: 'a GitHub workflow', file: '.github/workflows/release.yml', before: ['jobs:', '  publish:', '    steps:', '      - uses: actions/setup-node@v4', '        with:'], after: [],
    fixtures: ['          ' + assign('token', ': ', DQ, '${{ secrets.NPM_TOKEN }}'), '          ' + assign('NODE_AUTH_TOKEN', ': ', SQ, '${{secrets.NPM_TOKEN}}')] },
  { label: 'a .md file (the API-KEYS.md lines)', file: 'docs/keys.md', before: ['# Keys', '', '```bash'], after: ['```'],
    fixtures: [assign('export OPENAI_API_KEY', '=', DQ, 'sk-proj-your-key-here'), assign('export GEMINI_API_KEY', '=', DQ, 'AIzaSy-your-key-here')] },
  { label: 'a .sh file', file: 'deploy/run.sh', before: ['#!/bin/sh'], after: [],
    fixtures: [assign('export GITHUB_TOKEN', '=', DQ, '${GITHUB_TOKEN}'), assign('API_KEY', '=', SQ, 'YOUR_API_KEY_HERE')] },
];

// Shapes that are NOT a whole placeholder, each still a hit. Every value is 8
// characters or more, so the v7.1.0 pattern matched each line too: these guard
// the exemption from growing, and pass before and after the fix.
const HOSTILE = [
  ['a default value', assign('DB_PASSWORD', '=', DQ, '${DB_PASSWORD:-hunter22}')],
  ['a literal after the variable', assign('API_TOKEN', '=', DQ, '${API_TOKEN}hunter22')],
  ['a literal before the variable', assign('API_TOKEN', '=', DQ, 'hunter22${API_TOKEN}')],
  ['a literal after the expression', assign('token', ': ', DQ, '${{ secrets.NPM_TOKEN }}hunter22')],
  ['a literal inside the expression', assign('token', ': ', DQ, "${{ secrets.NPM_TOKEN || 'hunter22' }}")],
  ['angle brackets holding a digit', assign('api_key', ' = ', DQ, '<your-key-here-9>')],
  ['a your- shape holding a digit', assign('api_key', ' = ', DQ, 'your-key-here-2')],
  ['"your" that is not a whole segment', assign('api_key', ' = ', DQ, 'yourkeyhere')],
  ['a variable name starting with a digit', assign('api_key', ' = ', DQ, '${1PASSWORD}')],
  ['a placeholder closed by the other quote', assign('api_key', ' = ', DQ, '${API_TOKEN}').slice(0, -1) + SQ + ' + rest'],
  ['a placeholder, then a real assignment on the same line', assign('token', ' = ', DQ, '${NPM_TOKEN}') + '; ' + assign('password', ' = ', DQ, 'hunter2hunter2')],
];

// Token patterns still read inside a value secret-assignment refused.
const TOKEN_INSIDE = [
  ['openai-key', 'a your- shape whose body is an sk- key', assign('OPENAI_API_KEY', '=', DQ, 'sk-your-' + 'abcdefghijklmnopqrstuv')],
  ['github-token', 'a ${NAME} whose name is a GitHub token', assign('GH_TOKEN', '=', DQ, '${' + 'gh' + 'p_' + 'A1b2C3d4E5f6G7h8J9k0L1m2' + '}')],
];

function hitOn(stdout, pattern, file, lineNo) {
  return new RegExp('\\[' + pattern + '\\] ' + file.replace(/[.]/g, '\\.') + ' @ [0-9a-f]{7} line ' + lineNo + ':').test(stdout);
}

function placeholderTests() {
  console.log('\n12. whole-value placeholders do not block; everything else still does (issue #178)');
  for (const f of PLACEHOLDER_FILES) {
    const missed = f.fixtures.filter((l) => !OLD_SECRET_ASSIGNMENT.test(l));
    check('fixture: every placeholder line in ' + f.label + ' matched the v7.1.0 pattern', missed.length === 0, missed.join(' | '));
    const sb = makeRepo('placeholder');
    try {
      commitFile(sb, 'README.md', 'seed\n', 'init');
      commitFile(sb, f.file, f.before.concat(f.fixtures, f.after, ['']).join('\n'), 'add ' + f.file);
      const r = run(sb.repo);
      check('placeholders in ' + f.label + ' do not block the push', r.status === 0 && r.stdout === '', 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    } catch (e) {
      check(f.label + ' placeholder test set up a repo', false, e.message);
    }
    cleanup(sb);
  }

  const hb = makeRepo('hostile');
  try {
    commitFile(hb, 'README.md', 'seed\n', 'init');
    commitFile(hb, 'config/hostile.env', HOSTILE.map((h) => h[1]).concat(['']).join('\n'), 'add values that are not placeholders');
    const r = run(hb.repo);
    check('lines that are not whole placeholders block the push', r.status === 1, 'exit ' + r.status);
    HOSTILE.forEach(function (h, i) {
      check('fixture: ' + h[0] + ' matched the v7.1.0 pattern', OLD_SECRET_ASSIGNMENT.test(h[1]));
      check('still a hit: ' + h[0], hitOn(r.stdout, 'secret-assignment', 'config/hostile.env', i + 1), r.stdout.slice(0, 600));
    });
    check('the real value after a placeholder is masked', r.stdout.indexOf('hunter2hunter2') === -1 && r.stdout.indexOf(assign('password', ' = ', DQ, '****')) !== -1, r.stdout.slice(0, 600));
    check('the placeholder before it stays readable in the report', r.stdout.indexOf(assign('token', ' = ', DQ, '${NPM_TOKEN}') + '; ') !== -1, r.stdout.slice(0, 600));
  } catch (e) {
    check('hostile-value test set up a repo', false, e.message);
  }
  cleanup(hb);

  const tb = makeRepo('token-inside');
  try {
    commitFile(tb, 'README.md', 'seed\n', 'init');
    commitFile(tb, 'config/inside.env', TOKEN_INSIDE.map((t) => t[2]).concat(['']).join('\n'), 'add tokens inside placeholder shapes');
    const r = run(tb.repo);
    check('a token inside a refused placeholder still blocks the push', r.status === 1, 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300));
    TOKEN_INSIDE.forEach(function (t, i) {
      check('fixture: ' + t[1] + ' matched the v7.1.0 pattern', OLD_SECRET_ASSIGNMENT.test(t[2]));
      check('[' + t[0] + '] still fires on ' + t[1], hitOn(r.stdout, t[0], 'config/inside.env', i + 1), r.stdout.slice(0, 600));
      check('secret-assignment itself stays silent on ' + t[1], !hitOn(r.stdout, 'secret-assignment', 'config/inside.env', i + 1), r.stdout.slice(0, 600));
    });
  } catch (e) {
    check('token-inside test set up a repo', false, e.message);
  }
  cleanup(tb);
}

// --- 12b. a secret-assignment value is masked to its own closing quote (#178) ----
// The old value class stopped at the first quote of either kind, so a value
// holding an apostrophe matched only up to it and the report printed the rest.
// The key and operator stay readable; the whole value is hidden.
function secretMaskTests() {
  console.log('\n12b. a secret-assignment value is masked whole, key kept (issue #178)');
  const APOSTROPHE_TAIL = 's-horse-battery-staple';
  const ESCAPED_TAIL = 'ijklmnopqrst';
  const lines = [
    assign('const password', ' = ', DQ, 'Tr0ub4dor' + SQ + APOSTROPHE_TAIL) + ';',
    assign('password', ' = ', DQ, 'abcdefgh' + '\\' + DQ + ESCAPED_TAIL),
  ];
  const sb = makeRepo('mask-value');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'src/login.js', lines.concat(['']).join('\n'), 'add two passwords');
    const r = run(sb.repo);
    check('both values are hits', r.status === 1 && hitOn(r.stdout, 'secret-assignment', 'src/login.js', 1) && hitOn(r.stdout, 'secret-assignment', 'src/login.js', 2), r.stdout.slice(0, 600));
    check('a value holding an apostrophe is masked to its closing quote (no tail in the report)', r.stdout.indexOf(APOSTROPHE_TAIL) === -1, r.stdout.slice(0, 600));
    check('a value holding an escaped quote is masked past it', r.stdout.indexOf(ESCAPED_TAIL) === -1, r.stdout.slice(0, 600));
    check('the key, operator and quotes stay readable around the mask', r.stdout.indexOf(assign('const password', ' = ', DQ, '****') + ';') !== -1, r.stdout.slice(0, 600));
  } catch (e) {
    check('value-mask test set up a repo', false, e.message);
  }
  cleanup(sb);
}

// --- 12c. a value holding the other quote character is detected (issue #191) ----
// The v7.1.0 lookahead needed 8 characters that are not a quote of EITHER kind,
// so a value with the other quote inside its first 8 characters was never a hit.
// Every fixture below is first checked to be one that pattern missed, so none of
// them could pass without the fix; both quote styles are covered.
function otherQuoteTests() {
  console.log('\n12c. a value holding the other quote character is detected (issue #191)');
  const lines = [
    assign('password', ' = ', DQ, 'it' + SQ + 's-a-long-real-secret'),
    assign('api_key', ': ', SQ, 'ab' + DQ + 'cdefghijklmnop'),
  ];
  const missed = lines.filter((l) => OLD_SECRET_ASSIGNMENT.test(l));
  check('fixture: the v7.1.0 pattern missed every line here', missed.length === 0, missed.join(' | '));
  const sb = makeRepo('other-quote');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'src/config.js', lines.concat(['']).join('\n'), 'add two secrets holding the other quote');
    const r = run(sb.repo);
    check('a double-quoted value holding an apostrophe is a hit', r.status === 1 && hitOn(r.stdout, 'secret-assignment', 'src/config.js', 1), r.stdout.slice(0, 600));
    check('a single-quoted value holding a double quote is a hit', r.status === 1 && hitOn(r.stdout, 'secret-assignment', 'src/config.js', 2), r.stdout.slice(0, 600));
    check('neither value is printed in the report', r.stdout.indexOf('s-a-long-real-secret') === -1 && r.stdout.indexOf('cdefghijklmnop') === -1, r.stdout.slice(0, 600));
  } catch (e) {
    check('other-quote test set up a repo', false, e.message);
  }
  cleanup(sb);
}

// --- 13. the scan covers what the destination lacks (issue #178) -----------------
// The script used to read no arguments and scan @{u}..HEAD, so a push of HEAD
// anywhere but its upstream published commits nobody scanned. Each case below
// replays one of the issue's reproductions against a bare remote, through both
// of the new forms: Claude's `<remote> <branch-or-tag>` and the hook's
// `--remote <remote>` with git's ref lines on stdin.
const ZERO = '0'.repeat(40);
const TOKEN_LINE = 'CI_TOKEN' + '=' + GITLAB_PAT + '\n';

function runWith(repo, args, input) {
  const r = spawnSync('node', [TRIPWIRE].concat(args), { cwd: repo, encoding: 'utf-8', input: input === undefined ? '' : input, env: childEnv() });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

// A repo on branch main with a bare remote named origin.
function remoteRepo(label) {
  const sb = makeRepo(label);
  sb.g(['symbolic-ref', 'HEAD', 'refs/heads/main']);
  sb.bare = path.join(sb.root, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', sb.bare], { stdio: ['ignore', 'pipe', 'ignore'] });
  sb.g(['remote', 'add', 'origin', sb.bare]);
  sb.sha = function (rev) { return sb.g(['rev-parse', rev]).trim(); };
  return sb;
}

function show(r) { return 'exit ' + r.status + ' :: ' + r.stdout.slice(0, 300) + ' :: ' + r.stderr.slice(0, 300); }

// The issue's first case: topic tracks origin/topic, which already holds a
// flagged commit pushed without the check; then HEAD goes to develop or main.
function rangeTopicTests() {
  console.log('\n13. the scan covers what the destination lacks (issue #178)');
  const sb = remoteRepo('range-topic');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    sb.g(['push', '-q', '-u', 'origin', 'main']);
    sb.g(['push', '-q', 'origin', 'main:develop']);
    sb.g(['checkout', '-q', '-b', 'topic']);
    commitFile(sb, 'ci/token.env', TOKEN_LINE, 'add a token');
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'clean 1');
    sb.g(['push', '-q', '--no-verify', '-u', 'origin', 'topic']);
    commitFile(sb, 'src/b.js', 'console.log(2);\n', 'clean 2');
    const head = sb.sha('HEAD');
    const develop = sb.sha('refs/remotes/origin/develop');
    const main = sb.sha('refs/remotes/origin/main');
    const topic = sb.sha('refs/remotes/origin/topic');

    let r = run(sb.repo);
    check('no destination: HEAD\'s upstream origin/topic is the base, 1 clean commit, exit 0, and stderr names it',
      r.status === 0 && r.stdout === '' && r.stderr.indexOf('pre-push-check: scanned 1 commit for upstream refs/remotes/origin/topic (base ' + topic.slice(0, 7) + ')') !== -1, show(r));

    r = runWith(sb.repo, ['origin', 'develop']);
    check('origin develop: the token already on origin/topic is new to develop and blocks', r.status === 1 && r.stdout.indexOf('[gitlab-pat] ci/token.env') !== -1, show(r));
    check('origin develop: stderr names the destination, its base and the 3 commits scanned',
      r.stderr.indexOf('pre-push-check: scanned 3 commits for origin refs/heads/develop (base ' + develop.slice(0, 7) + ')') !== -1, show(r));
    r = runWith(sb.repo, ['--remote', 'origin'], 'HEAD ' + head + ' refs/heads/develop ' + develop + '\n');
    check('ref line HEAD -> refs/heads/develop: blocks the same way', r.status === 1 && r.stdout.indexOf('[gitlab-pat] ci/token.env') !== -1, show(r));

    r = runWith(sb.repo, ['origin', 'main']);
    check('origin main: blocks (HEAD:main)', r.status === 1 && r.stdout.indexOf('[gitlab-pat] ci/token.env') !== -1, show(r));
    r = runWith(sb.repo, ['--remote', 'origin'], 'HEAD ' + head + ' refs/heads/main ' + main + '\n');
    check('ref line HEAD -> refs/heads/main: blocks', r.status === 1 && r.stdout.indexOf('[gitlab-pat] ci/token.env') !== -1, show(r));

    r = runWith(sb.repo, ['--remote', 'origin'], 'HEAD ' + head + ' refs/heads/develop ' + develop + '\nHEAD ' + head + ' refs/heads/main ' + main + '\n');
    check('two ref lines over the same commits: merged, each commit scanned and reported once',
      r.status === 1 && (r.stdout.match(/\[gitlab-pat\]/g) || []).length === 1 && r.stdout.indexOf('Commits scanned: 3') !== -1
      && r.stderr.indexOf('scanned 3 commits for origin refs/heads/develop (base ' + develop.slice(0, 7) + '), origin refs/heads/main (base ' + main.slice(0, 7) + ')') !== -1, show(r));

    r = runWith(sb.repo, ['--remote', 'origin'], 'refs/heads/topic ' + head + ' refs/heads/topic ' + topic + '\n');
    check('ref line to the upstream itself: only the clean commit is new there, exit 0', r.status === 0 && r.stdout === '' && /scanned 1 commit for origin refs\/heads\/topic/.test(r.stderr), show(r));
    check('a real ref line prints no empty-input warning (issue #190)', r.stderr.indexOf('no ref lines arrived') === -1, show(r));

    r = runWith(sb.repo, ['--remote', 'origin'], '(delete) ' + ZERO + ' refs/heads/develop ' + develop + '\n');
    check('a deletion alone publishes nothing: exit 0, stderr says it was skipped',
      r.status === 0 && r.stdout === '' && r.stderr.indexOf('scanned 0 commits for origin refs/heads/develop (deleted, nothing to scan)') !== -1, show(r));
    r = runWith(sb.repo, ['--remote', 'origin'], '(delete) ' + ZERO + ' refs/heads/old ' + develop + '\nHEAD ' + head + ' refs/heads/develop ' + develop + '\n');
    check('a deletion beside a real push: the push is still scanned and blocks', r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1, show(r));

    r = runWith(sb.repo, ['--remote', 'origin'], '');
    check('no ref lines at all: nothing is pushed, exit 0, stderr says so', r.status === 0 && r.stdout === '' && r.stderr.indexOf('scanned 0 commits for origin (no refs pushed)') !== -1, show(r));
    check('no ref lines at all: stderr warns that nothing was scanned, still exit 0 (issue #190)', r.status === 0 && r.stderr.indexOf('pre-push-check: warning: no ref lines arrived on stdin, so nothing was scanned.') !== -1, show(r));

    r = runWith(sb.repo, ['--remote', 'origin'], 'HEAD ' + head + ' refs/heads/develop ' + 'e'.repeat(40) + '\n');
    check('a remote sha this clone lacks: exit 2 with "fetch first", never scanned as a new ref', r.status === 2 && r.stdout === '' && /Fetch first/.test(r.stderr), show(r));

    r = runWith(sb.repo, ['--remote', 'origin'], 'refs/heads/main ' + main + ' refs/heads/main ' + ZERO + '\n');
    check('a ref line whose local sha is not HEAD: exit 2, naming the checked-out commit', r.status === 2 && r.stdout === '' && /is not the checked-out commit/.test(r.stderr), show(r));

    // Tags: a tag destination is a new ref (no network lookup) and must be HEAD.
    sb.g(['tag', 'v1.0.0']);
    r = runWith(sb.repo, ['origin', 'v1.0.0']);
    check('origin v1.0.0 (a tag at HEAD): a new ref scanned from the merge-base with origin/main, blocks',
      r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1
      && r.stderr.indexOf('scanned 3 commits for origin refs/tags/v1.0.0 (new ref, base ' + main.slice(0, 7) + ' from refs/remotes/origin/main)') !== -1, show(r));
    sb.g(['tag', '-a', '-m', 'release', 'v1.1.0']);
    r = runWith(sb.repo, ['--remote', 'origin'], 'refs/tags/v1.1.0 ' + sb.sha('refs/tags/v1.1.0') + ' refs/tags/v1.1.0 ' + ZERO + '\n');
    check('ref line for an annotated tag at HEAD: its object peels to HEAD, and the push blocks', r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1, show(r));
    sb.g(['tag', 'older', 'HEAD~1']);
    r = runWith(sb.repo, ['origin', 'older']);
    check('origin older (a tag that is not HEAD): exit 2', r.status === 2 && r.stdout === '' && /not the checked-out commit/.test(r.stderr), show(r));
    sb.g(['branch', 'twin']);
    sb.g(['tag', 'twin']);
    r = runWith(sb.repo, ['origin', 'twin']);
    check('origin twin (a name that is both a tag and a branch): exit 2 rather than a guess', r.status === 2 && r.stdout === '' && /names both a tag and a branch/.test(r.stderr), show(r));

    r = runWith(sb.repo, ['--remote', 'origin'], 'HEAD ' + head + ' refs/heads/develop ' + develop + '\r\n');
    check('a ref line ending in CRLF is read like one ending in LF', r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1, show(r));
  } catch (e) {
    check('topic range test set up its repos', false, e.message);
  }
  cleanup(sb);
}

// A branch tracking a LOCAL branch: @{u} named that branch, so the check read
// only base..child and an unpushed flagged commit on base went out.
function rangeLocalUpstreamTests() {
  const sb = remoteRepo('range-local-upstream');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    sb.g(['push', '-q', '-u', 'origin', 'main']);
    const main = sb.sha('refs/remotes/origin/main');
    sb.g(['checkout', '-q', '-b', 'base']);
    commitFile(sb, 'ci/token.env', TOKEN_LINE, 'unpushed token on base');
    sb.g(['checkout', '-q', '-b', 'child', '--track', 'base']);
    commitFile(sb, 'src/child.js', 'console.log(3);\n', 'clean child commit');
    let r = run(sb.repo);
    check('a branch tracking a local branch: @{u} is not trusted, the merge-base with origin/main is, and the token on base blocks',
      r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1
      && r.stderr.indexOf('scanned 2 commits for origin, no remote upstream (base ' + main.slice(0, 7) + ' from refs/remotes/origin/main)') !== -1, show(r));
    r = runWith(sb.repo, ['origin', 'child']);
    check('origin child: a new branch on origin, scanned from the merge-base with origin/main, blocks',
      r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1 && r.stderr.indexOf('for origin refs/heads/child (new ref, base ' + main.slice(0, 7) + ' from refs/remotes/origin/main)') !== -1, show(r));
  } catch (e) {
    check('local-upstream range test set up its repos', false, e.message);
  }
  cleanup(sb);
}

// HEAD pushed to a second, empty remote: everything is new there.
function rangeSecondRemoteTests() {
  const sb = remoteRepo('range-second-remote');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'ci/token.env', TOKEN_LINE, 'add a token');
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'clean 1');
    sb.g(['push', '-q', '--no-verify', '-u', 'origin', 'main']);
    commitFile(sb, 'src/b.js', 'console.log(2);\n', 'clean 2');
    const backup = path.join(sb.root, 'backup.git');
    execFileSync('git', ['init', '-q', '--bare', backup], { stdio: ['ignore', 'pipe', 'ignore'] });
    sb.g(['remote', 'add', 'backup', backup]);
    let r = run(sb.repo);
    check('no destination: 1 clean commit past origin/main, exit 0', r.status === 0 && r.stdout === '', show(r));
    r = runWith(sb.repo, ['backup', 'main']);
    check('backup main (an empty second remote): all 4 commits scanned and the token blocks',
      r.status === 1 && r.stdout.indexOf('[gitlab-pat]') !== -1 && r.stdout.indexOf('Commits scanned: 4 (no remote base - full history)') !== -1
      && r.stderr.indexOf('scanned 4 commits for backup refs/heads/main (new ref, no remote base - full history)') !== -1, show(r));
    r = runWith(sb.repo, ['--remote', 'backup'], 'refs/heads/main ' + sb.sha('HEAD') + ' refs/heads/main ' + ZERO + '\n');
    check('ref line to the empty second remote: blocks the same way', r.status === 1 && r.stdout.indexOf('Commits scanned: 4') !== -1, show(r));
  } catch (e) {
    check('second-remote range test set up its repos', false, e.message);
  }
  cleanup(sb);
}

// .claude/settings.json and .env already on the upstream but new to the
// destination: the never-push check and the settings diff use each
// destination's own base, and a path is exempt only if every base has it.
function rangeNeverPushTests() {
  const sb = remoteRepo('range-never-push');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, '.claude/settings.json', '{\n  "permissions": { "allow": [] }\n}\n', 'shared settings');
    sb.g(['push', '-q', '-u', 'origin', 'main']);
    sb.g(['push', '-q', 'origin', 'main:develop']);
    sb.g(['checkout', '-q', '-b', 'topic']);
    commitFile(sb, '.claude/settings.json', '{\n  "permissions": { "allow": ["Bash(curl *)"] }\n}\n', 'widen permissions');
    commitFile(sb, '.env', 'LOCAL_ONLY=1\n', 'add an env file');
    sb.g(['push', '-q', '--no-verify', '-u', 'origin', 'topic']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'clean');
    let r = run(sb.repo);
    check('no destination: settings and .env are already on origin/topic, exit 0', r.status === 0 && r.stdout === '', show(r));
    r = runWith(sb.repo, ['origin', 'develop']);
    check('origin develop: .env is new to develop and blocks as a never-push file', r.status === 1 && /Never-push files in outgoing commits:\n {2}\.env @ [0-9a-f]{7}/.test(r.stdout), show(r));
    check('origin develop: the settings change is shown against develop', r.stdout.indexOf('Shared settings file (.claude/settings.json) changes in this push:') !== -1
      && r.stdout.indexOf('+  "permissions": { "allow": ["Bash(curl *)"] }') !== -1, show(r));

    commitFile(sb, '.env', 'LOCAL_ONLY=2\n', 'edit the env file');
    const head = sb.sha('HEAD');
    const topic = sb.sha('refs/remotes/origin/topic');
    const develop = sb.sha('refs/remotes/origin/develop');
    r = runWith(sb.repo, ['--remote', 'origin'], 'HEAD ' + head + ' refs/heads/topic ' + topic + '\n');
    check('ref line to topic: the edited .env exists at topic\'s base, so it is not re-reported', r.status === 0 && r.stdout === '', show(r));
    r = runWith(sb.repo, ['--remote', 'origin'], 'HEAD ' + head + ' refs/heads/topic ' + topic + '\nHEAD ' + head + ' refs/heads/develop ' + develop + '\n');
    check('ref lines to topic and develop: .env is at topic\'s base but not develop\'s, so it blocks', r.status === 1 && /\.env @ [0-9a-f]{7}/.test(r.stdout), show(r));
    // Since #243 the settings diff is one diff against the remote's default
    // branch, not one per base: it is what the branch adds, whatever each
    // destination already has. The per-base form is the fallback when no
    // default branch is found.
    check('ref lines to topic and develop: the settings diff is compared with origin/main and shows the change',
      r.stdout.indexOf("  What this push adds over origin/main, the remote's default branch:\n") !== -1
      && r.stdout.indexOf('  For origin refs/heads/') === -1 && r.stdout.indexOf('+  "permissions": { "allow": ["Bash(curl *)"] }') !== -1, show(r));
  } catch (e) {
    check('never-push range test set up its repos', false, e.message);
  }
  cleanup(sb);
}

// Input that cannot name a destination exits 2 (could not check), never 0.
function rangeInvalidTests() {
  const sb = remoteRepo('range-invalid');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'second');
    sb.g(['push', '-q', '-u', 'origin', 'main']);
    const head = sb.sha('HEAD');
    const cases = [
      ['one argument', ['origin'], ''],
      ['three arguments', ['origin', 'main', 'extra'], ''],
      ['--remote with no name', ['--remote'], ''],
      ['--remote with an extra argument', ['--remote', 'origin', 'main'], ''],
      ['a remote that does not exist', ['nosuch', 'main'], ''],
      ['a remote that reads as an option', ['--output=x', 'main'], ''],
      ['a destination that reads as an option', ['origin', '--output=x'], ''],
      ['a full ref name instead of a branch or tag name', ['origin', 'refs/heads/main'], ''],
      ['HEAD as the destination', ['origin', 'HEAD'], ''],
      ['a refspec as the destination', ['origin', 'HEAD:main'], ''],
      ['a name git refuses', ['origin', 'bad..name'], ''],
      ['--remote naming a remote that does not exist', ['--remote', 'nosuch'], 'refs/heads/main ' + head + ' refs/heads/main ' + ZERO + '\n'],
      ['a remote given as --remote=value', ['--remote=origin'], 'refs/heads/main ' + head + ' refs/heads/main ' + ZERO + '\n'],
      ['a ref line with three fields', ['--remote', 'origin'], 'refs/heads/main ' + head + ' refs/heads/main\n'],
      ['a short local sha', ['--remote', 'origin'], 'refs/heads/main ' + head.slice(0, 12) + ' refs/heads/main ' + ZERO + '\n'],
      ['a remote sha that is not hex', ['--remote', 'origin'], 'refs/heads/main ' + head + ' refs/heads/main ' + 'g'.repeat(40) + '\n'],
      ['a remote ref outside refs/heads/ and refs/tags/', ['--remote', 'origin'], 'refs/heads/main ' + head + ' refs/notes/commits ' + ZERO + '\n'],
      ['a local ref that reads as an option', ['--remote', 'origin'], '--output=x ' + head + ' refs/heads/main ' + ZERO + '\n'],
    ];
    for (const [label, args, input] of cases) {
      const r = runWith(sb.repo, args, input);
      check('exit 2 for ' + label, r.status === 2 && r.stdout === '' && /pre-push-check: /.test(r.stderr), show(r));
    }
    check('no argument or ref line was ever run as a git option (no file named x)', !fs.existsSync(path.join(sb.repo, 'x')) && !fs.existsSync(path.join(sb.repo, '--output=x')));
  } catch (e) {
    check('invalid-argument test set up its repos', false, e.message);
  }
  cleanup(sb);
}

// --- 14. binary byte containers (issue #200) --------------------------------
// git prints one "Binary files ... differ" line for a binary and no hunks, so
// the line scanner reads nothing. Secret-container names (.pfx, id_rsa) were
// already reported; archives, databases, and binaries with no extension passed
// in silence. The fixture bytes are inert on purpose: a NUL is all git needs to
// call a file binary, and the scanner has no allow-list, so a fixture must never
// carry anything shaped like a real secret.
const INERT_BYTES = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe, 0x00, 0x10, 0x20, 0x00]);

// One scratch repo per case, so every verdict stands on its own range.
function binaryCase(label, name, contents) {
  const sb = makeRepo(label);
  let r = null;
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, name, contents, 'add ' + name);
    r = run(sb.repo);
  } catch (e) {
    check('byte-container case ' + name + ' set up a repo', false, e.message);
  }
  cleanup(sb);
  return r;
}

function byteContainerTests() {
  console.log('\n14. binary archives, databases, and no-extension binaries are reported (issue #200)');
  const ARCHIVE = '(binary archive or database; cannot be scanned)';
  const BARE = '(binary with no extension; cannot be scanned)';
  const reported = [
    ['zip', 'backups/site.zip', ARCHIVE, 'a .zip'],
    ['targz', 'backups/backup.tar.gz', ARCHIVE, 'a .tar.gz, through its final extension .gz'],
    ['sqlite', 'data/app.sqlite', ARCHIVE, 'a .sqlite'],
    ['upper', 'backups/BACKUP.ZIP', ARCHIVE, 'an uppercase BACKUP.ZIP'],
    // One row per family added after the first review of #200 (R1).
    ['tarzst', 'backups/site.tar.zst', ARCHIVE, 'a newer compressor (.tar.zst, through .zst)'],
    ['txz', 'backups/site.txz', ARCHIVE, 'a short tar spelling (.txz)'],
    ['iso', 'images/disk.iso', ARCHIVE, 'a disk image (.iso)'],
    ['dump', 'data/prod.dump', ARCHIVE, 'a database dump (.dump)'],
    ['zipbak', 'backups/site.zip.bak', ARCHIVE, 'a renamed copy (site.zip.bak, through .bak)'],
    ['wal', 'data/app.sqlite-wal', ARCHIVE, 'a SQLite write-ahead log (app.sqlite-wal): the -wal suffix sits inside the final extension'],
    ['journal', 'data/app.db-journal', ARCHIVE, 'a rollback journal (app.db-journal)'],
    ['shm3', 'data/APP.SQLITE3-SHM', ARCHIVE, 'an uppercase sibling no list row spells out (APP.SQLITE3-SHM)'],
    // Named exemptions are exact-case and exact-name (R8): these two stay reported.
    ['thumbslower', 'photos/thumbs.db', ARCHIVE, 'a lowercase thumbs.db (the exemption is exact-case, like .DS_Store)'],
    ['realdb', 'data/real.db', ARCHIVE, 'an ordinary .db beside the Thumbs.db exemption'],
    ['bare', 'ops/credentials', BARE, 'a binary with no extension'],
    ['dotbare', 'ops/.secrets', BARE, 'a dot-led binary with no extension (.secrets)'],
  ];
  reported.forEach(function (c) {
    const r = binaryCase('bytes-' + c[0], c[1], INERT_BYTES);
    if (r === null) return;
    check('tripwire reports ' + c[3] + ' as unscannable, exit 1',
      r.status === 1 && r.stdout.indexOf(c[1] + ' @ ') !== -1 && r.stdout.indexOf(c[2]) !== -1, show(r));
  });

  const silent = [
    ['png', 'docs/images/logo.png', INERT_BYTES, 'a .png'],
    ['font', 'assets/fonts/body.woff2', INERT_BYTES, 'a .woff2 font'],
    ['dsstore', 'docs/.DS_Store', INERT_BYTES, 'a binary .DS_Store'],
    ['thumbs', 'photos/Thumbs.db', INERT_BYTES, 'a binary Thumbs.db, exempt by exact name ahead of the .db rule'],
    ['walmedia', 'docs/logo-wal.png', INERT_BYTES, 'a .png whose stem ends in -wal (the suffix is read only inside the final extension)'],
    ['license', 'LICENSE', 'Permission is hereby granted, free of charge.\n', 'a TEXT file with no extension (LICENSE)'],
    ['makefile', 'Makefile', 'all:\n\techo ok\n', 'a TEXT file with no extension (Makefile)'],
  ];
  silent.forEach(function (c) {
    const r = binaryCase('bytes-' + c[0], c[1], c[2]);
    if (r === null) return;
    check('tripwire stays silent on ' + c[3] + ': exit 0, empty stdout', r.status === 0 && r.stdout === '', show(r));
  });

  // Deleting a binary publishes nothing new, same as the secret-container path.
  // The add is pushed without the check so only the deletion is outgoing.
  const sb = remoteRepo('bytes-delete');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'backups/old.zip', INERT_BYTES, 'add an archive');
    sb.g(['push', '-q', '--no-verify', '-u', 'origin', 'main']);
    sb.g(['rm', '-q', 'backups/old.zip']);
    sb.g(['commit', '-qm', 'remove the archive']);
    const r = run(sb.repo);
    check('deleting a binary archive stays silent: exit 0, empty stdout', r.status === 0 && r.stdout === '', show(r));
  } catch (e) {
    check('byte-container deletion test set up its repos', false, e.message);
  }
  cleanup(sb);
}

// --- 15. text files that .gitattributes marks binary (R2) --------------------
// "*.json -diff" or "x binary" makes git print the same "Binary files ... differ"
// line for a plain TEXT file, with no hunks, so no pattern ever read it and its
// name is on neither binary list: a config.json holding a key passed with exit 0.
// The tripwire now asks the bytes (git's own NUL-in-the-first-8000 test) and
// line-scans a forced-binary text file through a --text diff of that one path.
// The secret is the runtime-assembled GITLAB_PAT, never a literal (header note).
function attrRepo(label, attributes) {
  const sb = makeRepo(label);
  commitFile(sb, 'README.md', 'seed\n', 'init');
  commitFile(sb, '.gitattributes', attributes, 'mark files binary');
  return sb;
}

function forcedBinaryTests() {
  console.log('\n15. a text file marked binary by .gitattributes is scanned, not skipped (R2)');
  const SECRET_JSON = '{\n  "name": "app",\n  "ci": "' + GITLAB_PAT + '"\n}\n';
  const CLEAN_LOCK = '{\n  "name": "app",\n  "lockfileVersion": 3,\n  "packages": {}\n}\n';

  // Added file, "-diff" spelling.
  let sb = attrRepo('attr-add', '*.json -diff\n');
  try {
    // Proof the fixture exercises the binary branch: git itself prints no hunks.
    commitFile(sb, 'config.json', SECRET_JSON, 'add config');
    const patch = sb.g(['diff-tree', '-r', '-p', '--root', 'HEAD']);
    check('fixture: git prints a binary notice and no hunk for the -diff text file', /Binary files .* differ/.test(patch) && patch.indexOf('@@') === -1, patch.slice(0, 300));
    const r = run(sb.repo);
    check('a secret in an ADDED text file marked -diff is a secret hit with its line number, exit 1',
      r.status === 1 && hitOn(r.stdout, 'gitlab-pat', 'config.json', 3), show(r));
    check('the report masks the secret from the forced-text scan', r.stdout.indexOf(GITLAB_PAT) === -1, show(r));
  } catch (e) {
    check('forced-binary added-file test set up its repo', false, e.message);
  }
  cleanup(sb);

  // Modified file, "binary" macro spelling: only the changed line is outgoing.
  sb = remoteRepo('attr-modify');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, '.gitattributes', 'config.json binary\n', 'mark config binary');
    commitFile(sb, 'config.json', CLEAN_LOCK, 'add a clean config');
    sb.g(['push', '-q', '--no-verify', '-u', 'origin', 'main']);
    commitFile(sb, 'config.json', CLEAN_LOCK.replace('"packages": {}', '"ci": "' + GITLAB_PAT + '"'), 'put a token in config');
    const r = run(sb.repo);
    check('a secret in a MODIFIED text file marked binary is a secret hit, exit 1',
      r.status === 1 && hitOn(r.stdout, 'gitlab-pat', 'config.json', 4), show(r));
  } catch (e) {
    check('forced-binary modified-file test set up its repos', false, e.message);
  }
  cleanup(sb);

  // A clean lockfile marked -diff is scanned and found clean: no alarm.
  sb = attrRepo('attr-clean', 'package-lock.json -diff\n');
  try {
    commitFile(sb, 'package-lock.json', CLEAN_LOCK, 'add a lockfile');
    const r = run(sb.repo);
    check('a clean lockfile marked -diff stays silent: exit 0, empty stdout', r.status === 0 && r.stdout === '', show(r));
  } catch (e) {
    check('forced-binary clean-lockfile test set up its repo', false, e.message);
  }
  cleanup(sb);

  // A true binary under the same attribute is still media: silent.
  sb = attrRepo('attr-png', '*.png binary\n');
  try {
    commitFile(sb, 'docs/logo.png', INERT_BYTES, 'add a logo');
    const r = run(sb.repo);
    check('a true binary .png marked binary stays silent: exit 0, empty stdout', r.status === 0 && r.stdout === '', show(r));
  } catch (e) {
    check('forced-binary png test set up its repo', false, e.message);
  }
  cleanup(sb);

  // A media file larger than the 64 MB buffer the text helper reads with. The
  // byte test needs only the first 8000 bytes; reading the whole blob threw
  // ENOBUFS, and the failure was reported as an unscannable hit, so a 70 MB
  // video blocked the push (v7.4.1 review, R2). The fixture is 65 MB of a NUL-led
  // pattern: over the old cap, under GitHub's 100 MB limit, cheap for git to store.
  const OVER_CAP = 65 * 1024 * 1024;
  const bigMedia = Buffer.alloc(OVER_CAP, INERT_BYTES);
  sb = makeRepo('big-media');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'assets/intro.mp4', bigMedia, 'add a large video');
    const r = run(sb.repo);
    check('a media file over the old 64 MB read cap stays silent: exit 0, empty stdout', r.status === 0 && r.stdout === '', show(r));
  } catch (e) {
    check('large media test set up its repo', false, e.message);
  }
  cleanup(sb);

  // The same size as TEXT marked -diff: the head has no NUL, so the file is
  // still handed to the line scan, whose own 64 MB read then fails and is
  // reported, never skipped. The verdict stays exit 1 either way; what this
  // proves is that the capped head read did not turn a huge text file silent.
  const bigText = Buffer.alloc(OVER_CAP, 'x'.repeat(63) + '\n');
  sb = attrRepo('attr-big-text', '*.log -diff\n');
  try {
    commitFile(sb, 'data/trace.log', bigText, 'add a huge forced-binary log');
    const r = run(sb.repo);
    check('a text file over the read cap and marked -diff is reported as unscannable, exit 1',
      r.status === 1 && r.stdout.indexOf('data/trace.log @ ') !== -1 && r.stdout.indexOf('cannot be line-scanned') !== -1, show(r));
  } catch (e) {
    check('large forced-text test set up its repo', false, e.message);
  }
  cleanup(sb);

  // A path holding glob characters is rescanned as itself, not as a pattern.
  sb = attrRepo('attr-glob', '*.json -diff\n');
  try {
    commitFile(sb, 'data/[a]*.json', SECRET_JSON, 'add an oddly named config');
    commitFile(sb, 'data/ab.json', CLEAN_LOCK, 'add a clean neighbour the glob would match');
    const r = run(sb.repo);
    check('a forced-binary path with glob characters is scanned under its literal name',
      r.status === 1 && r.stdout.indexOf('[gitlab-pat] data/[a]*.json @ ') !== -1 && r.stdout.indexOf('ab.json') === -1, show(r));
  } catch (e) {
    check('forced-binary glob-path test set up its repo', false, e.message);
  }
  cleanup(sb);
}

// --- 16. settings changes carried in from the default branch (issue #243) -------
// A feature branch that merges main and is pushed carries main's commits in its
// outgoing range. When one of them changed .claude/settings.json, the push used
// to block on a change that was reviewed when it landed on main and that the
// branch never made. The gate compares content with the remote's default branch:
// the settings diff from the merge base of HEAD and <remote>/<default> to HEAD.
// Empty is not a hit; anything else blocks and prints that diff. Every fallback
// (no default branch, two merge bases, a stale remote-tracking ref) blocks.
const SETTINGS = '.claude/settings.json';
// One row per line, so a diff can show one row without its neighbours.
function settingsJson(allow, ask) {
  const rows = function (list) { return list.map(function (r) { return '      "' + r + '"'; }).join(',\n'); };
  let text = '{\n  "permissions": {\n    "allow": [\n' + rows(allow) + '\n    ]';
  if (ask) text += ',\n    "ask": [\n' + rows(ask) + '\n    ]';
  return text + '\n  }\n}\n';
}
const BASE_ROWS = ['Bash(ls *)'];
// show() on one line: the gate prints only a failing suite's last 15 lines, so a
// multi-line detail would push the earlier failure names out of view.
function brief(r) { return show(r).replace(/\s*\n\s*/g, ' | '); }

// main holds one allow row on origin; feature is cut from it and pushed.
// `setHead` adds refs/remotes/origin/HEAD, as a clone has; a hand-added remote
// has none, which is why the lookup probes <remote>/main too.
function settingsRepo(label, setHead) {
  const sb = remoteRepo(label);
  commitFile(sb, 'README.md', 'seed\n', 'init');
  commitFile(sb, SETTINGS, settingsJson(BASE_ROWS), 'shared settings');
  sb.g(['push', '-q', '-u', 'origin', 'main']);
  if (setHead) sb.g(['remote', 'set-head', 'origin', 'main']);
  return sb;
}

function settingsMergeTests() {
  console.log('\n16. settings changes carried in from the default branch (issue #243)');

  // Case A: main tightens permissions after feature was pushed; feature merges
  // main with no conflict. The merge's only settings change is main's own.
  let sb = settingsRepo('settings-case-a', true);
  try {
    sb.g(['push', '-q', 'origin', 'main:develop']); // develop never gets main's change
    sb.g(['checkout', '-q', '-b', 'feature']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'feature work');
    sb.g(['push', '-q', '-u', 'origin', 'feature']);
    sb.g(['checkout', '-q', 'main']);
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS, ['Bash(git push *)']), 'ask before a push');
    sb.g(['push', '-q', 'origin', 'main']);
    sb.g(['checkout', '-q', 'feature']);
    sb.g(['merge', '-q', '--no-edit', 'main']);
    const head = sb.sha('HEAD');
    const feature = sb.sha('refs/remotes/origin/feature');

    // Case D: the merge commit itself lists the settings file under -m, which is
    // why skipping main's own commits by ancestry could never clear case A.
    const listed = sb.g(['diff-tree', '-r', '--name-only', '-m', head]);
    check('#243 case D: the case A merge commit lists the settings file under diff-tree -m', listed.indexOf(SETTINGS) !== -1, listed.replace(/\n/g, ' '));

    let r = runWith(sb.repo, ['origin', 'feature']);
    check('#243 case A: a merge of main whose only settings change is already on main passes', r.status === 0 && r.stdout === '', brief(r));
    r = runWith(sb.repo, ['--remote', 'origin'], 'refs/heads/feature ' + head + ' refs/heads/feature ' + feature + '\n');
    check('#243 case A through the hook ref line passes', r.status === 0 && r.stdout === '', brief(r));
    r = run(sb.repo);
    check('#243 case A with no destination named passes', r.status === 0 && r.stdout === '', brief(r));
    r = runWith(sb.repo, ['origin', 'develop']);
    check('#243 a side branch that receives only the main change passes', r.status === 0 && r.stdout === '', brief(r));

    // Case B: the branch now adds a row of its own. It blocks, the row is
    // printed, and main's already-reviewed ask block is not.
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS.concat(['Bash(curl *)']), ['Bash(git push *)']), 'widen permissions');
    r = runWith(sb.repo, ['origin', 'feature']);
    check('#243 case B: a row the branch adds itself still blocks and is printed',
      r.status === 1 && r.stdout.indexOf('+      "Bash(curl *)"') !== -1, brief(r));
    check('#243 case B: the ask block main already had is not printed as added', r.stdout.indexOf('+    "ask": [') === -1, brief(r));
    check('#243 case B: the block names the default branch it compared with',
      r.stdout.indexOf("What this push adds over origin/main, the remote's default branch:") !== -1, brief(r));
  } catch (e) {
    check('#243 case A and B test set up its repos', false, e.message);
  }
  cleanup(sb);

  // Case C: feature adds a row and is pushed; main adds a different row on the
  // same lines; the conflict is combined by hand and the merge adds one more.
  // The destination is the existing origin/feature, so today's diff (against
  // it) carries main's row; the gate's diff shows only the branch's two rows.
  sb = settingsRepo('settings-case-c', true);
  try {
    sb.g(['checkout', '-q', '-b', 'feature']);
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS.concat(['Bash(npm test *)'])), 'allow tests');
    sb.g(['push', '-q', '-u', 'origin', 'feature']);
    sb.g(['checkout', '-q', 'main']);
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS.concat(['Bash(git status *)'])), 'allow status');
    sb.g(['push', '-q', 'origin', 'main']);
    sb.g(['checkout', '-q', 'feature']);
    try { sb.g(['merge', '-q', '--no-edit', 'main']); } catch (e) { /* the conflict is expected */ }
    // main's row stays last, so the gate's diff leaves it as untouched context.
    fs.writeFileSync(path.join(sb.repo, SETTINGS), settingsJson(BASE_ROWS.concat(['Bash(npm test *)', 'Bash(make *)', 'Bash(git status *)'])), 'utf-8');
    sb.g(['add', SETTINGS]);
    sb.g(['commit', '-q', '--no-edit']);
    const r = runWith(sb.repo, ['origin', 'feature']);
    check('#243 case C: a hand-combined merge that adds a row still blocks', r.status === 1, brief(r));
    check('#243 case C: the block prints the branch rows and not the main change',
      r.stdout.indexOf('+      "Bash(npm test *)"') !== -1 && r.stdout.indexOf('+      "Bash(make *)"') !== -1
      && !/^[+-].*git status/m.test(r.stdout), brief(r));
  } catch (e) {
    check('#243 case C test set up its repo', false, e.message);
  }
  cleanup(sb);

  // No default branch: the remote has only trunk and no HEAD ref, so the gate
  // has nothing to compare with and the push blocks as it always did.
  sb = remoteRepo('settings-no-default');
  try {
    sb.g(['symbolic-ref', 'HEAD', 'refs/heads/trunk']);
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS), 'shared settings');
    sb.g(['push', '-q', '-u', 'origin', 'trunk']);
    sb.g(['checkout', '-q', '-b', 'feature']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'feature work');
    sb.g(['push', '-q', '-u', 'origin', 'feature']);
    sb.g(['checkout', '-q', 'trunk']);
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS, ['Bash(git push *)']), 'ask before a push');
    sb.g(['push', '-q', 'origin', 'trunk']);
    sb.g(['checkout', '-q', 'feature']);
    sb.g(['merge', '-q', '--no-edit', 'trunk']);
    const r = runWith(sb.repo, ['origin', 'feature']);
    check('#243 a remote with no default branch still blocks', r.status === 1 && r.stdout.indexOf('Shared settings file') !== -1, brief(r));
  } catch (e) {
    check('#243 no-default test set up its repo', false, e.message);
  }
  cleanup(sb);

  // Two merge bases (a criss-cross): feature merges main's settings commit while
  // main merges feature's first commit. git would pick one base, and which one
  // decides whether main's change shows, so the gate refuses to guess.
  sb = settingsRepo('settings-criss-cross', true);
  try {
    sb.g(['checkout', '-q', '-b', 'feature']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'feature work');
    const f1 = sb.sha('HEAD');
    sb.g(['push', '-q', '-u', 'origin', 'feature']);
    sb.g(['checkout', '-q', 'main']);
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS, ['Bash(git push *)']), 'ask before a push');
    const m1 = sb.sha('HEAD');
    sb.g(['merge', '-q', '--no-ff', '--no-edit', f1]);
    sb.g(['push', '-q', 'origin', 'main']);
    sb.g(['checkout', '-q', 'feature']);
    sb.g(['merge', '-q', '--no-ff', '--no-edit', m1]);
    const bases = sb.g(['merge-base', '--all', 'HEAD', 'refs/remotes/origin/main']).trim().split('\n');
    const r = runWith(sb.repo, ['origin', 'feature']);
    check('#243 a history with two merge bases still blocks', bases.length === 2 && r.status === 1, 'bases ' + bases.length + ' :: ' + brief(r));
  } catch (e) {
    check('#243 criss-cross test set up its repo', false, e.message);
  }
  cleanup(sb);

  // A stale remote-tracking main: main's settings change is committed but not
  // pushed, and feature merges it. origin/main lacks the change, so it is news.
  sb = settingsRepo('settings-stale', true);
  try {
    sb.g(['checkout', '-q', '-b', 'feature']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'feature work');
    sb.g(['push', '-q', '-u', 'origin', 'feature']);
    sb.g(['checkout', '-q', 'main']);
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS, ['Bash(git push *)']), 'ask before a push, not pushed');
    sb.g(['checkout', '-q', 'feature']);
    sb.g(['merge', '-q', '--no-edit', 'main']);
    const r = runWith(sb.repo, ['origin', 'feature']);
    check('#243 a stale remote-tracking main still blocks', r.status === 1 && r.stdout.indexOf('"Bash(git push *)"') !== -1, brief(r));
  } catch (e) {
    check('#243 stale-ref test set up its repo', false, e.message);
  }
  cleanup(sb);

  // A push to main itself, on a remote with no HEAD ref: the lookup must use
  // origin/main, never local main, or the change would compare with itself.
  sb = settingsRepo('settings-main', false);
  try {
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS, ['Bash(git push *)']), 'ask before a push');
    const r = runWith(sb.repo, ['origin', 'main']);
    check('#243 a push to main itself still blocks and prints its change',
      r.status === 1 && r.stdout.indexOf('+    "ask": [') !== -1, brief(r));
  } catch (e) {
    check('#243 push-to-main test set up its repo', false, e.message);
  }
  cleanup(sb);

  // Cases A and B through the real repo hook (review of #243, R2). Every case
  // above calls the script directly; here a real `git push` runs
  // scripts/git-hooks/pre-push, which pipes git's own ref lines into the
  // tripwire at its default path, so the remote name and the ref lines are
  // proven to reach the gate the way they do on a maintainer's push. The copy
  // of the tripwire is left untracked: the hook runs it, the scan never sees it.
  sb = settingsRepo('settings-hook', true);
  try {
    fs.mkdirSync(path.join(sb.repo, '.claude', 'scripts'), { recursive: true });
    fs.copyFileSync(TRIPWIRE, path.join(sb.repo, '.claude', 'scripts', 'pre-push-check.js'));
    sb.g(['checkout', '-q', '-b', 'feature']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'feature work');
    sb.g(['push', '-q', '-u', 'origin', 'feature']);
    sb.g(['checkout', '-q', 'main']);
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS, ['Bash(git push *)']), 'ask before a push');
    sb.g(['push', '-q', 'origin', 'main']);
    sb.g(['checkout', '-q', 'feature']);
    sb.g(['merge', '-q', '--no-edit', 'main']);
    sb.g(['config', 'core.hooksPath', path.resolve(__dirname, 'git-hooks')]);
    const push = function () {
      const p = spawnSync('git', ['push', 'origin', 'feature'], { cwd: sb.repo, encoding: 'utf-8', env: childEnv() });
      return { status: p.status, stdout: (p.stdout || '') + (p.stderr || ''), stderr: '' };
    };
    let r = push();
    check('#243 case A through the real repo hook: git push goes through',
      r.status === 0 && sb.sha('refs/remotes/origin/feature') === sb.sha('HEAD'), brief(r));
    commitFile(sb, SETTINGS, settingsJson(BASE_ROWS.concat(['Bash(curl *)']), ['Bash(git push *)']), 'widen permissions');
    r = push();
    check('#243 case B through the real repo hook: git push is refused and prints the row',
      r.status !== 0 && r.stdout.indexOf('+      "Bash(curl *)"') !== -1 && sb.sha('refs/remotes/origin/feature') !== sb.sha('HEAD'), brief(r));
  } catch (e) {
    check('#243 real-hook test set up its repo', false, e.message);
  }
  cleanup(sb);
}

// --- 812. the destination, the missing secret shapes, the joined string (issue 325)
// Every fixture is built from pieces, so this file never trips the scanner it tests.
// The review of issue 325's work: YAML and npm config files hold unquoted
// secrets too, three more env names are shared on purpose, and a destination
// whose branches moved ahead since the last fetch asks for a fetch instead of
// scanning the whole history.
function review325Tests() {
  console.log('\nreview of issue 325: YAML secrets, shared env names, a destination that moved ahead');
  const fresh = function (label) {
    const s = remoteRepo(label);
    commitFile(s, 'README.md', 'seed\n', 'init');
    s.g(['push', '-q', '-u', 'origin', 'main']);
    return s;
  };

  let sb = fresh('r325-yaml');
  try {
    commitFile(sb, 'deploy/compose.yml', 'services:\n  db:\n    environment:\n      DB_PASS' + 'WORD: ' + 'hunter22' + 'horse\n', 'compose');
    commitFile(sb, 'k8s/values.yaml', 'api_to' + 'ken: ' + 'abc123' + 'def456\n', 'values');
    commitFile(sb, '.npmrc', '_auth' + 'Token=' + 'abc123' + 'def456ghi\n', 'npmrc');
    commitFile(sb, '.github/workflows/ci.yml', 'env:\n  GH_TO' + 'KEN: ${{ secrets.GH_TOKEN }}\n', 'workflow');
    commitFile(sb, 'k8s/ingress.yaml', 'tls:\n  - secret' + 'Name: tls-secret-2024\n', 'ingress');
    commitFile(sb, 'deploy/db.env', 'DB_PASS' + 'WORD_FILE=/run/secrets/db2\n', 'secret file path');
    const r = runWith(sb.repo, ['origin', 'main']);
    check('325 review: an unquoted secret in a YAML or npm config file is a hit',
      r.status === 1 && hitOn(r.stdout, 'unquoted-secret', 'deploy/compose.yml', 4) && hitOn(r.stdout, 'unquoted-secret', 'k8s/values.yaml', 1)
        && hitOn(r.stdout, 'unquoted-secret', '.npmrc', 1)
        && r.stdout.indexOf('ci.yml') === -1 && r.stdout.indexOf('ingress.yaml') === -1 && r.stdout.indexOf('db.env') === -1,
      show(r));
  } finally { cleanup(sb); }

  // A name that only ends in the letters of id or the like (PAID, ANDROID) is
  // a secret's name, not a pointer to one.
  sb = fresh('r325-suffix');
  try {
    commitFile(sb, 'deploy/bot.env', 'BOT_TO' + 'KEN_PAID=' + 'abc123' + 'def456\nX_SEC' + 'RET_ANDROID=' + 'zz99yy' + '88xx77\n', 'suffix names');
    const r = runWith(sb.repo, ['origin', 'main']);
    check('325 review: a secret name that only ends in the letters of id is still read',
      r.status === 1 && hitOn(r.stdout, 'unquoted-secret', 'deploy/bot.env', 1) && hitOn(r.stdout, 'unquoted-secret', 'deploy/bot.env', 2), show(r));
  } finally { cleanup(sb); }

  sb = fresh('r325-shared-env');
  try {
    commitFile(sb, '.env.vault', 'DOTENV_VAULT_DEVELOPMENT="encrypted"\n', 'vault');
    commitFile(sb, '.env.dist', 'MODE=\n', 'dist');
    commitFile(sb, '.env.defaults', 'MODE=dev\n', 'defaults');
    commitFile(sb, '.env.staging', 'MODE=staging\n', 'staging');
    const r = runWith(sb.repo, ['origin', 'main']);
    check('325 review: vault, dist and defaults env files are shared, other env files are not',
      r.status === 1 && /\.env\.staging @ [0-9a-f]{7}/.test(r.stdout)
        && r.stdout.indexOf('.env.vault') === -1 && r.stdout.indexOf('.env.dist') === -1 && r.stdout.indexOf('.env.defaults') === -1,
      show(r));
  } finally { cleanup(sb); }

  sb = fresh('r325-ahead');
  try {
    const other = path.join(sb.root, 'other');
    execFileSync('git', ['clone', '-q', '-b', 'main', sb.bare, other], { stdio: ['ignore', 'pipe', 'ignore'] });
    fs.writeFileSync(path.join(other, 'b.txt'), 'from the other machine\n');
    const og = (args) => execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid'].concat(args), { stdio: ['ignore', 'pipe', 'ignore'] });
    og(['add', 'b.txt']);
    og(['commit', '-qm', 'ahead']);
    og(['push', '-q', '--no-verify', 'origin', 'HEAD:main']);
    sb.g(['checkout', '-q', '-b', 'feature']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'feature work');
    const before = runWith(sb.repo, ['origin', 'feature']);
    sb.g(['fetch', '-q', 'origin']);
    const after = runWith(sb.repo, ['origin', 'feature']);
    check('325 review: a destination that moved ahead since the last fetch asks for a fetch, not a full-history scan',
      before.status === 2 && /Fetch first \(git fetch origin\)/.test(before.stderr)
        && after.status === 0 && after.stderr.indexOf('full history') === -1,
      show(before) + ' / ' + show(after));
  } finally { cleanup(sb); }

  // A branch this clone does not track cannot be fetched, so it never asks
  // for a fetch: a clone whose fetch line names main only, re-pointed at a
  // repository with only another branch, scans the full history.
  sb = remoteRepo('r325-untracked');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'ci/token.env', TOKEN_LINE, 'a token, pushed unchecked to the old remote');
    sb.g(['push', '-q', '--no-verify', '-u', 'origin', 'main']);
    const other = path.join(sb.root, 'side-src');
    const side = path.join(sb.root, 'side.git');
    execFileSync('git', ['init', '-q', '--bare', side], { stdio: ['ignore', 'pipe', 'ignore'] });
    execFileSync('git', ['init', '-q', other], { stdio: ['ignore', 'pipe', 'ignore'] });
    fs.writeFileSync(path.join(other, 's.txt'), 'side\n');
    const og = (args) => execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid'].concat(args), { stdio: ['ignore', 'pipe', 'ignore'] });
    og(['add', 's.txt']);
    og(['commit', '-qm', 'side']);
    og(['push', '-q', '--no-verify', side, 'HEAD:refs/heads/side']);
    sb.g(['remote', 'set-url', 'origin', side]);
    sb.g(['config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main']);
    try { sb.g(['fetch', '-q', 'origin']); } catch (e) { /* main is not there: nothing to fetch */ }
    const r = runWith(sb.repo, ['origin', 'main']);
    check('325 review: a branch the clone does not track never asks for a fetch',
      r.status === 1 && r.stdout.indexOf('[gitlab-pat] ci/token.env') !== -1 && r.stderr.indexOf('full history') !== -1, show(r));
  } finally { cleanup(sb); }
}

function issue812Tests() {
  console.log('\n812. the destination, the missing secret shapes and the joined string (issue 325)');

  // Ledger F1: origin re-pointed at a new repository keeps the old remote's
  // tracking refs, so the base came from what the OLD remote had and the
  // whole history went out unscanned.
  let sb = remoteRepo('812-repoint');
  try {
    commitFile(sb, 'README.md', 'seed\n', 'init');
    commitFile(sb, 'ci/token.env', TOKEN_LINE, 'a token, pushed unchecked to the old remote');
    sb.g(['push', '-q', '--no-verify', '-u', 'origin', 'main']);
    commitFile(sb, 'src/a.js', 'console.log(1);\n', 'clean');
    const fresh = path.join(sb.root, 'fresh.git');
    execFileSync('git', ['init', '-q', '--bare', fresh], { stdio: ['ignore', 'pipe', 'ignore'] });
    sb.g(['remote', 'set-url', 'origin', fresh]);
    const head = sb.sha('HEAD');
    const named = runWith(sb.repo, ['origin', 'main']);
    const hook = runWith(sb.repo, ['--remote', 'origin'], 'refs/heads/main ' + head + ' refs/heads/main ' + ZERO + '\n');
    check('812: a push to a re-pointed remote scans what the destination lacks',
      named.status === 1 && named.stdout.indexOf('[gitlab-pat] ci/token.env') !== -1
        && hook.status === 1 && hook.stdout.indexOf('[gitlab-pat] ci/token.env') !== -1,
      show(named) + ' / ' + show(hook));
  } finally { cleanup(sb); }

  // A fresh destination for the content cases below: everything after the
  // seed commit is new to it.
  const fresh = function (label) {
    const s = remoteRepo(label);
    commitFile(s, 'README.md', 'seed\n', 'init');
    s.g(['push', '-q', '-u', 'origin', 'main']);
    return s;
  };

  // Ledger F4: .env.production and .env.development.local were not never-push
  // names; the example files stay pushable.
  sb = fresh('812-env');
  try {
    commitFile(sb, 'config/.env.production', 'MODE=prod\n', 'prod env');
    commitFile(sb, '.env.development.local', 'MODE=dev\n', 'dev env');
    commitFile(sb, '.env.example', 'MODE=\n', 'example env');
    commitFile(sb, '.env.sample', 'MODE=\n', 'sample env');
    commitFile(sb, '.env.local.example', 'MODE=\n', 'local example env');
    const r = runWith(sb.repo, ['origin', 'main']);
    check('812: env file variants are never-push files',
      r.status === 1 && /config\/\.env\.production @ [0-9a-f]{7}/.test(r.stdout) && /\.env\.development\.local @ [0-9a-f]{7}/.test(r.stdout)
        && r.stdout.indexOf('.env.example') === -1 && r.stdout.indexOf('.env.sample') === -1 && r.stdout.indexOf('.env.local.example') === -1,
      show(r));
  } finally { cleanup(sb); }

  // Ledger F4: a secret written without quotes in an env-style file was missed.
  // Only env-style files are read this way, and the value needs a digit.
  sb = fresh('812-unquoted');
  try {
    commitFile(sb, 'deploy/app.ini', 'DB_PASS' + 'WORD=' + 'hunter22' + 'horse\n', 'ini');
    commitFile(sb, 'scripts/run.sh', 'export API_TO' + 'KEN=' + 'abc123' + 'def456\n', 'shell');
    commitFile(sb, 'docs/setup.md', 'DB_PASS' + 'WORD=' + 'hunter22' + 'horse\n', 'docs');
    commitFile(sb, 'deploy/other.ini', 'API_TO' + 'KEN=${' + 'API_TOKEN}\nDB_PASS' + 'WORD=changeme\n', 'refs');
    const r = runWith(sb.repo, ['origin', 'main']);
    check('812: an unquoted secret in an env-style file is a hit',
      r.status === 1 && hitOn(r.stdout, 'unquoted-secret', 'deploy/app.ini', 1) && hitOn(r.stdout, 'unquoted-secret', 'scripts/run.sh', 1)
        && r.stdout.indexOf('docs/setup.md') === -1 && r.stdout.indexOf('deploy/other.ini') === -1,
      show(r));
  } finally { cleanup(sb); }

  // Ledger F4: SECRET_KEY and aws_secret_access_key were not key names.
  sb = fresh('812-keys');
  try {
    commitFile(sb, 'src/config.py', 'SECRET' + '_KEY = "' + 'k3y-v4lue-9x8y7z' + '"\n', 'django');
    commitFile(sb, 'src/aws.py', 'aws_secret' + '_access_key = "' + 'wJalrXUtnFEMI2K7' + 'MDENG"\n', 'aws');
    const r = runWith(sb.repo, ['origin', 'main']);
    check('812: SECRET_KEY and aws_secret_access_key assignments are hits',
      r.status === 1 && hitOn(r.stdout, 'secret-assignment', 'src/config.py', 1) && hitOn(r.stdout, 'secret-assignment', 'src/aws.py', 1),
      show(r));
  } finally { cleanup(sb); }

  // Ledger F4: a commit message was never scanned.
  sb = fresh('812-message');
  try {
    fs.writeFileSync(path.join(sb.repo, 'src.js'), 'console.log(1);\n');
    sb.g(['add', 'src.js']);
    sb.g(['commit', '-qm', 'deploy with ' + GITLAB_PAT]);
    const r = runWith(sb.repo, ['origin', 'main']);
    check('812: a secret in a commit message is a hit',
      r.status === 1 && /\[gitlab-pat\] commit message @ [0-9a-f]{7}/.test(r.stdout), show(r));
  } finally { cleanup(sb); }

  // The v8.1.1 false alarm: `const token = 'tk-selftest-' + ...` is a piece
  // of a joined string, not a whole secret. The same value standing alone,
  // and a real one later on the same line, still hit.
  sb = fresh('812-joined');
  try {
    commitFile(sb, 'scripts/joined.js', 'const tok' + "en = 'tk-selftest-' + Date.now();\n", 'joined');
    const joined = runWith(sb.repo, ['origin', 'main']);
    commitFile(sb, 'scripts/alone.js', 'const tok' + "en = 'tk-selftest-abcdef12';\n", 'alone');
    commitFile(sb, 'scripts/both.js', 'const a = { tok' + "en: 'tk-prefix-' + x, pass" + "word: 'hunter22horse9' };\n", 'both');
    const alone = runWith(sb.repo, ['origin', 'main']);
    check('812: a quoted prefix joined to more text is not a secret',
      joined.status === 0 && joined.stdout === '' && alone.status === 1 && hitOn(alone.stdout, 'secret-assignment', 'scripts/alone.js', 1)
        && hitOn(alone.stdout, 'secret-assignment', 'scripts/both.js', 1) && alone.stdout.indexOf('scripts/joined.js') === -1,
      show(joined) + ' / ' + show(alone));
  } finally { cleanup(sb); }
}

maskingTest();
exitCodeTests();
pluginCopyTests();
mailtoTests();
versionGuardTests();
helperIdentityTests();
placeholderTests();
secretMaskTests();
otherQuoteTests();
rangeTopicTests();
rangeLocalUpstreamTests();
rangeSecondRemoteTests();
rangeNeverPushTests();
rangeInvalidTests();
byteContainerTests();
forcedBinaryTests();
settingsMergeTests();
issue812Tests();
review325Tests();

console.log('');
if (failures.length === 0) {
  console.log(passed + ' checks passed.\n');
  process.exit(0);
}
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(function (f) { console.log('  - ' + f); });
console.log('');
process.exit(1);
