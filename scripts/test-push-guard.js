#!/usr/bin/env node
'use strict';
//
// test-push-guard.js - assertions for .claude/scripts/push-guard.js, the push
// guard (issue #260): a Claude Code PreToolUse hook that runs the M11 pre-push
// check before any push Claude makes, so the check no longer depends on Claude
// remembering to run it.
//
// Maintainer-only: lives under scripts/, which never ships.
//
// The "reader" cases call classify() on command text alone: no git, no scan.
// They pin every rule of the plan's decision table (plans/PLAN-issue-260.md),
// the push shapes Claude really types (taken from this repo's session
// transcripts), the forms the prompt files prescribe (each also checked
// against its source file, so a prompt edit that changes a form fails here
// before it reaches a downstream cycle), spellings the tokenizer resolves,
// hostile shapes, and commands that only mention push.
//
// The "hook" cases run the guard the way Claude Code runs it: a separate node
// process with the PreToolUse JSON on stdin, against scratch repos whose
// origin is a local bare repo, so nothing leaves the machine. The planted key
// is assembled at runtime from fragments, so no real-shaped secret sits in
// this file (LESSONS).
//
// The guard is loaded inside a try, so a missing or broken guard fails each
// case by name instead of crashing the suite. Failure details stay on one
// line: the release gate shows only the last lines of a failing suite.
//
// Usage: node scripts/test-push-guard.js

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const GUARD = path.join(ROOT, '.claude', 'scripts', 'push-guard.js');
const PLUGIN_GUARD = path.join(ROOT, 'plugin', 'scripts', 'push-guard.js');

// Hermetic git, as in test-pre-push-check.js: no global or system config
// reaches a scratch repo, the guard's git calls, or the scan it runs.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

let passed = 0;
const failures = [];
function oneLine(s) { return String(s).replace(/\s+/g, ' ').trim().slice(0, 240); }
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok    ' + name); return; }
  const d = detail === undefined ? '' : ' - ' + oneLine(detail);
  failures.push(name + d);
  console.log('  FAIL  ' + name + d);
}

let guard = null;
let loadError = null;
try { guard = require(GUARD); } catch (e) { loadError = e; }

function classifyOrError(command) {
  if (!guard) return { error: 'push-guard.js did not load: ' + (loadError && loadError.message) };
  try { return { result: guard.classify(command) }; } catch (e) { return { error: e.message }; }
}

// One reader case: the decision, the code that says why, and for a scan the
// destination the hook will hand to the scanner.
function reader(name, command, want) {
  const r = classifyOrError(command);
  if (r.error) { check('reader: ' + name, false, r.error); return; }
  const got = r.result || {};
  let ok = got.decision === want.decision && (want.code === undefined || got.code === want.code);
  if (ok && want.push) {
    for (const k of Object.keys(want.push)) if (!got.push || got.push[k] !== want.push[k]) ok = false;
  }
  check('reader: ' + name, ok,
    'got ' + JSON.stringify({ decision: got.decision, code: got.code, push: got.push }) + ', want ' + JSON.stringify(want));
}

const SCAN_FEATURE = { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'HEAD', dst: 'feature' } };

// Claude Code's own commit form: a quoted here-document fed to cat.
function commitForm(message) {
  return 'git commit -m "$(cat <<\'EOF\'\n' + message + '\nEOF\n)"';
}

console.log('\n1. standard pushes are scanned');
reader('the /document push form piped to tail is a standard push', 'git push -u origin HEAD:feature 2>&1 | tail -4', SCAN_FEATURE);
reader('a plain HEAD to branch push is standard', 'git push origin HEAD:main', { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'HEAD', dst: 'main' } });
reader('HEAD to refs/heads/<branch> is read as the branch', 'git push origin HEAD:refs/heads/feature', SCAN_FEATURE);
reader('a bare branch name is a standard push, resolved by the hook', 'git push origin main', { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'main', dst: null } });
reader('a tag name is a standard push, resolved by the hook', 'git push origin v1.2.0', { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'v1.2.0', dst: null } });
reader('HEAD alone is a standard push of the current branch', 'git push origin HEAD', { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'HEAD', dst: null } });
reader('quiet, verbose, porcelain and progress flags keep a push standard', 'git push -q --porcelain --progress -v origin HEAD:feature', SCAN_FEATURE);
reader('--set-upstream keeps a push standard', 'git push --set-upstream origin HEAD:feature', SCAN_FEATURE);
reader('output filters after the push keep it standard', 'git push origin HEAD:feature 2>&1 | grep -E "ok|FAIL" | tail -3', SCAN_FEATURE);
reader('sed -n after a pipe is an output filter', 'git push origin HEAD:feature 2>&1 | sed -n 1,3p', SCAN_FEATURE);
reader('a push followed by more commands is still standard', 'git push origin HEAD:feature 2>&1 | tail -2; git status --short', SCAN_FEATURE);
reader('an exit status echo with PIPESTATUS after the push is read', 'git push -u origin HEAD:feature 2>&1 | tail -4; echo "push exit=${PIPESTATUS[0]}"', SCAN_FEATURE);
reader('an exit status echo with $? after the push is read', 'git push origin HEAD:feature 2>&1 | tail -2; echo "exit $?"', SCAN_FEATURE);

console.log('\n2. the M11 check call may come right before the push');
reader('the M11 call from the repo copy joined by && keeps the push standard', 'node .claude/scripts/pre-push-check.js origin feature && git push -u origin HEAD:feature 2>&1 | tail -n 8', SCAN_FEATURE);
reader('the M11 call with the plugin root literal keeps the push standard', 'node ${CLAUDE_PLUGIN_ROOT}/scripts/pre-push-check.js origin feature && git push -u origin HEAD:feature', SCAN_FEATURE);
reader('the M11 call from an absolute plugin path joined by ; keeps the push standard', 'node /home/user/.claude/plugins/cache/llm-peer-review/tk/8.0.6/scripts/pre-push-check.js origin feature; git push origin HEAD:feature', SCAN_FEATURE);
reader('the M11 call from the stable path keeps the push standard', 'node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js origin feature && git push origin HEAD:feature', SCAN_FEATURE);
reader('the M11 call on the line before the push keeps it standard', 'node .claude/scripts/pre-push-check.js origin feature\ngit push origin HEAD:feature', SCAN_FEATURE);

console.log('\n3. spellings the tokenizer resolves are still read as a push');
reader('quotes and a backslash inside git push are still read as a push', "g''it pu\\sh origin HEAD:feature", SCAN_FEATURE);
reader('a quoted git is still read as git', '"git" push origin HEAD:feature', SCAN_FEATURE);
reader('a backslash-newline inside push is still read as a push', 'git pu\\\nsh origin HEAD:feature', SCAN_FEATURE);

console.log('\n4. the push forms the prompt files prescribe are standard pushes');
// Each form is checked in its source file first: when a prompt changes its
// wording, this check fails and the reader case below must change with it.
const PRESCRIBED = [
  { label: 'M11 (source)', file: '.claude/skills/shared/hitl-stages.md', check: 'node .claude/scripts/pre-push-check.js <remote> <ref>', push: 'git push <remote> HEAD:<branch>' },
  { label: 'M11 stable path', file: '.claude/skills/shared/hitl-stages.md', check: 'node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js <remote> <ref>', push: 'git push <remote> HEAD:<branch>' },
  { label: 'M11 (plugin)', file: 'plugin/skills/shared/hitl-stages.md', check: 'node ${CLAUDE_PLUGIN_ROOT}/scripts/pre-push-check.js <remote> <ref>', push: 'git push <remote> HEAD:<branch>' },
  { label: '/document (source)', file: '.claude/commands/document.md', check: 'node .claude/scripts/pre-push-check.js <remote> <branch>', push: 'git push -u <remote> HEAD:<branch>' },
  { label: '/document (plugin)', file: 'plugin/commands/document.md', check: 'node ${CLAUDE_PLUGIN_ROOT}/scripts/pre-push-check.js <remote> <branch>', push: 'git push -u <remote> HEAD:<branch>' },
  { label: '/merge (source)', file: '.claude/commands/merge.md', check: 'node .claude/scripts/pre-push-check.js origin <branch>', push: 'git push origin HEAD:<branch>' },
  { label: '/merge (plugin)', file: 'plugin/commands/merge.md', check: 'node ${CLAUDE_PLUGIN_ROOT}/scripts/pre-push-check.js origin <branch>', push: 'git push origin HEAD:<branch>' },
];
function fill(form) { return form.split('<remote>').join('origin').split('<branch>').join('feature').split('<ref>').join('feature'); }
for (const p of PRESCRIBED) {
  let text = '';
  try { text = fs.readFileSync(path.join(ROOT, p.file), 'utf8'); } catch (e) { text = ''; }
  check('prescribed: ' + p.file + ' still holds ' + p.check, text.includes(p.check));
  check('prescribed: ' + p.file + ' still holds ' + p.push, text.includes(p.push));
  reader('prescribed: the ' + p.label + ' push alone is a standard push', fill(p.push), SCAN_FEATURE);
  reader('prescribed: the ' + p.label + ' check then push is a standard push', fill(p.check) + ' && ' + fill(p.push), SCAN_FEATURE);
}

console.log('\n5. --no-verify and force pushes are scanned, then always asked');
reader('--no-verify is scanned and then always asked', 'git push --no-verify -u origin HEAD:feature', { decision: 'scan', code: 'no-verify', push: { askAlways: true, dst: 'feature' } });
reader('--force is scanned and then always asked', 'git push --force origin HEAD:feature', { decision: 'scan', code: 'force', push: { askAlways: true } });
reader('-f is a force push', 'git push -f origin HEAD:feature', { decision: 'scan', code: 'force' });
reader('a combined -uf is a force push', 'git push -uf origin HEAD:feature', { decision: 'scan', code: 'force' });
reader('--force-with-lease with a value is a force push', 'git push --force-with-lease=feature:abc1234 origin HEAD:feature', { decision: 'scan', code: 'force' });
reader('--force-if-includes is a force push', 'git push --force-with-lease --force-if-includes origin HEAD:feature', { decision: 'scan', code: 'force' });
reader('a + refspec is a force push', 'git push origin +HEAD:feature', { decision: 'scan', code: 'force', push: { dst: 'feature' } });

console.log('\n6. pushes the check cannot scan are asked');
reader('--delete cannot be scanned and is asked', 'git push origin --delete old-branch other-branch', { decision: 'ask', code: 'unscannable' });
reader('-d cannot be scanned and is asked', 'git push -d origin old-branch', { decision: 'ask', code: 'unscannable' });
reader('a :branch refspec deletes and is asked', 'git push origin :old-branch', { decision: 'ask', code: 'unscannable' });
for (const flag of ['--mirror', '--all', '--branches', '--tags', '--prune']) {
  reader(flag + ' cannot be scanned and is asked', 'git push ' + flag + ' origin', { decision: 'ask', code: 'unscannable' });
}
reader('--follow-tags cannot be scanned and is asked', 'git push --follow-tags origin HEAD:feature', { decision: 'ask', code: 'unscannable' });

console.log('\n7. a dry run pushes nothing');
reader('--dry-run pushes nothing and gets no answer', 'git push --dry-run origin HEAD:feature', { decision: 'none', code: 'dry-run' });
reader('-n pushes nothing and gets no answer', 'git push -n origin HEAD:feature', { decision: 'none', code: 'dry-run' });

console.log('\n8a. a push that names its folder with git -C is a standard push (#284)');
// /merge's branch guard names the worktree on every git call (git -C) when a
// cd does not stick, so its push arrives in this shape. -C alone among git's
// options, once, with a plain-word folder; the hook scans that folder.
reader('284: git -C <folder> push is a standard push that carries its folder', 'git -C ../other push origin HEAD:feature',
  { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'HEAD', dst: 'feature', folder: '../other' } });
reader('284: the M11 check then a push that names its folder is standard', 'node .claude/scripts/pre-push-check.js origin feature && git -C wt push origin HEAD:feature',
  { decision: 'scan', code: 'standard', push: { dst: 'feature', folder: 'wt' } });
reader('284: a push that names its folder keeps its flags read', 'git -C wt push --no-verify origin HEAD:feature', { decision: 'scan', code: 'no-verify', push: { folder: 'wt', askAlways: true } });
reader('284: a dry run that names its folder pushes nothing', 'git -C wt push --dry-run origin HEAD:feature', { decision: 'none', code: 'dry-run' });
reader('284: the landing command check line in its worktree is not a push', 'cd /work/repo/.claude/worktrees/merge-7 && node .claude/scripts/pre-push-check.js origin feature', { decision: 'none', code: 'not-a-push' });
reader('284: two -C before push are denied', 'git -C a -C b push origin HEAD:feature', { decision: 'deny', code: 'options' });
reader('284: -C with -c before push is denied', 'git -C a -c core.hooksPath=/dev/null push origin HEAD:feature', { decision: 'deny', code: 'options' });
reader('284: --git-dir with -C before push is denied', 'git --git-dir=x/.git -C a push origin HEAD:feature', { decision: 'deny', code: 'options' });
reader('284: -C before another option is denied', 'git -C a --no-pager push origin HEAD:feature', { decision: 'deny', code: 'options' });
reader('284: a -C folder with ~ is denied', 'git -C ~/repo push origin HEAD:feature', { decision: 'deny', code: 'plain' });
reader('284: a -C folder from a variable is denied as unreadable', 'git -C $WT push origin HEAD:feature', { decision: 'deny', code: 'unreadable' });
// 309: a folder with a space in its name is read when the whole word sits
// inside one pair of quotes that expand nothing: single quotes, or double
// quotes holding no $, backtick or backslash. bash then passes git exactly
// the text between them.
reader('309: a single-quoted folder with a space is a standard push that carries its folder', "git -C 'my repo' push origin HEAD:feature",
  { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'HEAD', dst: 'feature', folder: 'my repo' } });
reader('309: a double-quoted folder with a space is a standard push', 'git -C "my repo" push origin HEAD:feature',
  { decision: 'scan', code: 'standard', push: { dst: 'feature', folder: 'my repo' } });
reader('309: the command the issue reports is a standard push', 'git -C "/path/to/My Project/.claude/worktrees/worktree-1" push origin HEAD:worktree-1',
  { decision: 'scan', code: 'standard', push: { remote: 'origin', src: 'HEAD', dst: 'worktree-1', folder: '/path/to/My Project/.claude/worktrees/worktree-1' } });
// The folders that stay denied: quoted only in part (bash expands the rest),
// double quotes holding something bash reads, empty, an option, a control
// character. A bare folder with ~ stays denied by the 284 case above.
reader('309: a folder quoted only in part is denied', "git -C 'my repo'x push origin HEAD:feature", { decision: 'deny', code: 'plain' });
reader('309: a quoted folder followed by a brace expansion is denied', "git -C 'my repo'{x,y} push origin HEAD:feature", { decision: 'deny', code: 'unreadable' });
reader('309: a double-quoted folder holding $ is denied', 'git -C "my $ repo" push origin HEAD:feature', { decision: 'deny', code: 'plain' });
reader('309: a double-quoted folder holding a backtick is denied', 'git -C "my `x` repo" push origin HEAD:feature', { decision: 'deny', code: 'unreadable' });
reader('309: a double-quoted folder holding a backslash is denied', 'git -C "my\\\\ repo" push origin HEAD:feature', { decision: 'deny', code: 'plain' });
reader('309: an empty quoted folder is denied', "git -C '' push origin HEAD:feature", { decision: 'deny', code: 'plain' });
reader('309: a quoted folder that starts with - is denied', "git -C '-my repo' push origin HEAD:feature", { decision: 'deny', code: 'plain' });
reader('309: a quoted folder holding a tab is denied', "git -C 'my\trepo' push origin HEAD:feature", { decision: 'deny', code: 'plain' });
reader('309: a double-quoted folder from a variable is still denied as unreadable', 'git -C "$dir" push origin HEAD:feature', { decision: 'deny', code: 'unreadable' });
// Review of #309, R2: the reader rewrote $?, ${PIPESTATUS[N]} and a
// backslash-newline everywhere before reading quotes, but bash leaves all
// three alone inside single quotes, so a folder named 'r$?' was scanned as r0
// while git pushed from r$?. The rewrites now stop at single quotes.
reader('309 review: a single-quoted folder holding $? is scanned as written', "git -C 'r$?' push origin HEAD:feature",
  { decision: 'scan', code: 'standard', push: { folder: 'r$?' } });
reader('309 review: a single-quoted folder holding a PIPESTATUS form is scanned as written', "git -C 'r${PIPESTATUS[0]}' push origin HEAD:feature",
  { decision: 'scan', code: 'standard', push: { folder: 'r${PIPESTATUS[0]}' } });
reader('309 review: a backslash-newline inside a single-quoted folder is kept, so the folder is denied', "git -C 'r\\\ns' push origin HEAD:feature", { decision: 'deny', code: 'plain' });
reader('309 review: a backslash-newline inside a shell script given with -c still reads as a push', "bash -c 'git pu\\\nsh origin HEAD:feature'", { decision: 'deny', code: 'shell' });
reader('309 review: the same in an unreadable command still reads as a push', "bash -c 'git pu\\\nsh origin HEAD:feature'; echo \"$X\"", { decision: 'deny', code: 'unreadable' });
(function () {
  // The deny reason names the form the guard reads, so a retry lands on it.
  const partly = classifyOrError("git -C 'my repo'x push origin HEAD:feature");
  const variable = classifyOrError('git -C "$dir" push origin HEAD:feature');
  const names = function (r) { return !!(r.result && r.result.reason && r.result.reason.indexOf("git -C '/path/to/My Project' push") !== -1); };
  check('reader: 309: the reason for a refused folder names the quoted form', names(partly) && names(variable),
    JSON.stringify([partly.error || partly.result.reason, variable.error || variable.result.reason]));
})();
// Moving the shell before a -C push would make git push from a folder other
// than the one the guard resolves, so every such shape stays denied.
reader('284: cd before a push that names its folder is denied', 'cd y && git -C ../x push origin HEAD:feature', { decision: 'deny', code: 'not-first' });
reader('284: pushd before a push that names its folder is denied', 'pushd y && git -C ../x push origin HEAD:feature', { decision: 'deny', code: 'not-first' });
reader('284: a subshell that moves before a push that names its folder is denied', '(cd y; git -C ../x push origin HEAD:feature)', { decision: 'deny' });

console.log('\n8. every other push shape is denied');
reader('git -c before push is denied', 'git -c core.hooksPath=/dev/null push origin HEAD:feature', { decision: 'deny', code: 'options' });
reader('a git alias defined with -c is denied', 'git -c alias.p=push p origin HEAD:feature', { decision: 'deny', code: 'options' });
reader('cd before the push is denied', 'cd .claude/worktrees/a && git push origin HEAD:feature', { decision: 'deny', code: 'not-first' });
reader('a commit before the push in one command is denied', 'git commit -qm wip && git push origin HEAD:feature', { decision: 'deny', code: 'not-first' });
reader('a pipe into the push is denied', 'echo y | git push origin HEAD:feature', { decision: 'deny', code: 'not-first' });
reader('two pushes in one command are denied', 'git push origin HEAD:a; git push origin HEAD:b', { decision: 'deny', code: 'two-pushes' });
reader('a push inside bash -c is denied', "bash -c 'git push origin HEAD:feature'", { decision: 'deny', code: 'shell' });
reader('a push inside sh -c is denied', 'sh -c "git push origin HEAD:feature"', { decision: 'deny', code: 'shell' });
reader('a push inside eval is denied', 'eval git push origin HEAD:feature', { decision: 'deny', code: 'shell' });
reader('a push inside a wrapped shell is denied', "env FOO=1 sh -c 'git push origin HEAD:feature'", { decision: 'deny', code: 'shell' });
reader('an environment prefix is denied', 'FOO=1 git push origin HEAD:feature', { decision: 'deny', code: 'wrapper' });
reader('env before git push is denied', 'env FOO=1 git push origin HEAD:feature', { decision: 'deny', code: 'wrapper' });
reader('command git push is denied', 'command git push origin HEAD:feature', { decision: 'deny', code: 'wrapper' });
reader('xargs git push is denied', 'xargs git push origin < refs.txt', { decision: 'deny', code: 'wrapper' });
reader('timeout before git push is denied', 'timeout 60 git push origin HEAD:feature', { decision: 'deny', code: 'wrapper' });
reader('a path to git is denied', '/usr/bin/git push origin HEAD:feature', { decision: 'deny', code: 'git-path' });
reader('git-push run directly is denied', 'git-push origin HEAD:feature', { decision: 'deny', code: 'git-path' });
reader('a push with no remote is denied', 'git push', { decision: 'deny', code: 'no-destination' });
reader('a push with only a remote is denied', 'git push origin', { decision: 'deny', code: 'no-destination' });
reader('a push with only -u is denied', 'git push -u', { decision: 'deny', code: 'no-destination' });
reader('a URL as the remote is denied', 'git push https://github.com/example/repo.git HEAD:main', { decision: 'deny', code: 'remote' });
reader('an scp-style address as the remote is denied', 'git push git@github.com:example/repo.git HEAD:main', { decision: 'deny', code: 'remote' });
reader('a path as the remote is denied', 'git push ../other.git HEAD:main', { decision: 'deny', code: 'remote' });
reader('a ~ path as the remote is denied', 'git push ~/repo.git HEAD:main', { decision: 'deny', code: 'plain' });
reader('two refspecs are denied', 'git push origin HEAD:a HEAD:b', { decision: 'deny', code: 'refspec' });
reader('pushing another ref than HEAD to a branch is denied', 'git push origin topic:main', { decision: 'deny', code: 'refspec' });
reader('an unlisted flag is denied', 'git push --atomic origin HEAD:feature', { decision: 'deny', code: 'flag' });
reader('a push option is denied', 'git push -o ci.skip origin HEAD:feature', { decision: 'deny', code: 'flag' });
reader('piping the push into tee is denied', 'git push origin HEAD:feature | tee push.log', { decision: 'deny', code: 'pipe' });
reader('a brace expansion in the refspec is denied as unreadable', 'git push origin HEAD:{a,b}', { decision: 'deny', code: 'unreadable' });
reader('a background push is denied as unreadable', 'git push origin HEAD:feature &', { decision: 'deny', code: 'unreadable' });
reader('a variable in a push is denied as unreadable', 'git push origin HEAD:$BRANCH', { decision: 'deny', code: 'unreadable' });
reader('a here-document that ends early before a push is denied', 'git commit -m "$(cat <<\'EOF\'\nmsg\nEOF\ngit push origin HEAD:feature\n)"', { decision: 'deny', code: 'unreadable' });
reader('a here-document fed to bash is read as commands', "bash <<'EOF'\ngit push origin HEAD:feature\nEOF", { decision: 'deny', code: 'unreadable' });
reader('a here-document fed to sudo bash is read as commands', "sudo bash <<'EOF'\ngit push origin HEAD:feature\nEOF", { decision: 'deny', code: 'unreadable' });
reader('an unquoted here-document still counts its text', 'cat <<EOF\n$(git push origin HEAD:feature)\nEOF', { decision: 'deny', code: 'unreadable' });
reader('a push on the line of a here-document still counts', "git push origin HEAD:feature; cat > x.md <<'EOF'\nhi\nEOF", { decision: 'deny', code: 'unreadable' });
reader('a push after a here-document ends still counts', "cat > x.md <<'EOF'\nhi\nEOF\ngit push origin HEAD:feature", { decision: 'deny', code: 'unreadable' });
reader('a script written from a here-document and run by bash in the same command is read as commands', "cat > $D/run.sh <<'EOF'\ngit push origin HEAD:feature\nEOF\nbash $D/run.sh", { decision: 'deny', code: 'unreadable' });
reader('a script written from a here-document and run by its path is read as commands', "cat > ./run.sh <<'EOF'\ngit push origin HEAD:feature\nEOF\nchmod +x run.sh && ./run.sh", { decision: 'deny', code: 'unreadable' });
reader('a push inside bash -c still counts in an unreadable command', "bash -c 'git push origin HEAD:feature'; echo \"$X\"", { decision: 'deny', code: 'unreadable' });
reader('a push inside a double-quoted command substitution still counts', 'echo "$(git push origin HEAD:feature)"', { decision: 'deny', code: 'unreadable' });
reader('a push after a comment with an apostrophe still counts', "bash <<'EOF'\n# don't stop here\ngit push origin HEAD:feature\nEOF", { decision: 'deny', code: 'unreadable' });
reader('a push next to a quoted argument still counts', 'git push origin "HEAD:$B"', { decision: 'deny', code: 'unreadable' });
// Review R1: a shell keyword before git still runs it.
reader('a push after if is denied', 'if git push --force origin HEAD:main; then echo ok; fi', { decision: 'deny', code: 'keyword' });
reader('a push after then is denied', 'if git status; then git push origin HEAD:feature; fi', { decision: 'deny', code: 'keyword' });
reader('a push negated with ! is denied', '! git push --no-verify origin HEAD:main', { decision: 'deny', code: 'keyword' });
reader('a push inside a loop is denied', 'while true; do git push -f origin main; done', { decision: 'deny', code: 'keyword' });
reader('a push under coproc is denied', 'coproc git push origin HEAD:feature', { decision: 'deny', code: 'keyword' });
reader('a keyword before an echo of git push is not a push', 'if true; then echo git push; fi', { decision: 'none', code: 'not-a-push' });

console.log('\n9. commands that only mention push get no answer');
reader('an ordinary command gets no answer', 'ls -la', { decision: 'none', code: 'not-a-push' });
reader('git status gets no answer', 'git status --short', { decision: 'none', code: 'not-a-push' });
reader('git log --grep push is not a push', 'git log --oneline --grep push', { decision: 'none', code: 'not-a-push' });
reader('a commit message that mentions git push is not a push', 'git commit -m "Block git push --no-verify"', { decision: 'none', code: 'not-a-push' });
reader("Claude Code's commit form that mentions git push is not a push", commitForm('Block git push --no-verify\n\nCo-Authored-By: Claude'), { decision: 'none', code: 'not-a-push' });
reader('a PR body in the same form is not a push', 'gh pr create --title "Guard" --body "$(cat <<\'EOF\'\nRun git push first\nEOF\n)"', { decision: 'none', code: 'not-a-push' });
reader('echo git push prints and does not push', 'echo git push origin HEAD:feature', { decision: 'none', code: 'not-a-push' });
reader('a node one-liner naming git push is not a push', 'node -e \'console.log("git push")\'', { decision: 'none', code: 'not-a-push' });
reader("adding the guard's own file is not a push", 'git add .claude/scripts/push-guard.js', { decision: 'none', code: 'not-a-push' });
reader('an unreadable command without push gets no answer', 'for f in a b; do echo $f; done', { decision: 'none', code: 'not-a-push' });
reader('an unreadable command that names push-guard is not a push', 'git add .claude/scripts/push-guard.js; echo "added $f"', { decision: 'none', code: 'not-a-push' });
reader('a file written from a quoted here-document that mentions git push is not a push', "cat > notes.md <<'EOF'\nRun git push origin HEAD:main first.\nEOF", { decision: 'none', code: 'not-a-push' });
reader('a JavaScript file written and run by node is a script, not shell commands', "cat > run.js <<'EOF'\nconst cmd = 'git push origin HEAD:main';\nEOF\nnode run.js", { decision: 'none', code: 'not-a-push' });
reader('a markdown file named later in a link is not run', "cat > notes.md <<'EOF'\nRun git push first.\nEOF\necho '- [Notes](notes.md)' >> index.md", { decision: 'none', code: 'not-a-push' });
reader('git stash push is not a push in an unreadable command', 'git stash push -m wip -- a.txt && echo "$X"', { decision: 'none', code: 'not-a-push' });
reader('a grep for git push is not a push in an unreadable command', 'grep -rn "git push" "$DIR"', { decision: 'none', code: 'not-a-push' });
reader('a commit message naming git push is not a push in an unreadable command', 'git commit -m "Block git push" && echo "$X"', { decision: 'none', code: 'not-a-push' });
reader('a file written from a here-document and only added to git is not a push', "cat > notes.md <<'EOF'\nRun git push first.\nEOF\ngit add notes.md", { decision: 'none', code: 'not-a-push' });
reader('a commit message read from a here-document is not a push', "git commit -q -F - <<'EOF'\nBlock git push --no-verify\nEOF", { decision: 'none', code: 'not-a-push' });
reader('an inline script from a here-document is not read as shell', "python3 - <<'EOF'\nprint(\"git push origin HEAD:main\")\nEOF", { decision: 'none', code: 'not-a-push' });
reader('a grep for the words git push is not a push', 'grep -rn "git push" docs/', { decision: 'none', code: 'not-a-push' });

// --- the hook ---------------------------------------------------------------

// One private folder holds every scratch repo and every scan's temp trees
// (TMPDIR, as in test-pre-push-check.js), and is removed at exit.
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'push-guard-test-'));
process.on('exit', function () { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (e) { /* best effort */ } });
function childEnv(extra) { return Object.assign({}, process.env, { TMPDIR: SCRATCH, TMP: SCRATCH, TEMP: SCRATCH }, extra || {}); }

// A fake GitLab token: the scan's gitlab-pat pattern matches it.
const FAKE_KEY = 'gl' + 'pat-' + 'A1b2C3d4E5f6G7h8J9k0';

let repoCount = 0;
function commitFile(sb, name, contents) {
  fs.mkdirSync(path.dirname(path.join(sb.repo, name)), { recursive: true });
  fs.writeFileSync(path.join(sb.repo, name), contents);
  sb.g(['add', name]);
  sb.g(['commit', '-qm', 'add ' + name]);
}
// A scratch repo on main whose first commit is already on its origin, a local
// bare repo, so a scan has a remote base as a real branch does.
function scratchRepo(label) {
  const root = path.join(SCRATCH, label + '-' + (++repoCount));
  const sb = { root: root, repo: path.join(root, 'repo'), bare: path.join(root, 'origin.git') };
  sb.g = function (args) { return execFileSync('git', args, { cwd: sb.repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); };
  fs.mkdirSync(sb.repo, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', sb.bare], { stdio: ['ignore', 'pipe', 'ignore'] });
  sb.g(['init', '-q']);
  sb.g(['symbolic-ref', 'HEAD', 'refs/heads/main']);
  sb.g(['config', 'user.email', 'test@example.com']);
  sb.g(['config', 'user.name', 'Test']);
  sb.g(['config', 'commit.gpgsign', 'false']);
  sb.g(['config', 'core.excludesFile', '/dev/null']);
  sb.g(['remote', 'add', 'origin', sb.bare]);
  commitFile(sb, 'README.md', 'seed\n');
  sb.g(['push', '-q', 'origin', 'main']);
  return sb;
}
// A folder holding a copy of the guard and the named files beside it.
function guardCopy(label, siblings) {
  const dir = path.join(SCRATCH, label);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['push-guard.js'].concat(siblings)) fs.copyFileSync(path.join(ROOT, '.claude', 'scripts', f), path.join(dir, f));
  return path.join(dir, 'push-guard.js');
}

// The PreToolUse input Claude Code sends for one Bash call.
function bashCall(command, cwd, mode) {
  return { session_id: 'test', transcript_path: '/dev/null', cwd: cwd, permission_mode: mode || 'default',
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: command, description: 'test' }, tool_use_id: 'toolu_test' };
}

// Every answer any hook run printed, for the never-allow case.
const answers = [];
// Runs a guard copy the way Claude Code runs the hook, from a folder of its
// own (`from`); `script` may be a function that makes the copy to run.
// Returns the exit status, the raw output, and the answer read
// from it: 'none' when it printed nothing. A setup error becomes the answer
// 'setup-failed', so the case still fails by name.
function runHook(makeInput, opts) {
  const o = opts || {};
  try {
    const input = makeInput();
    const script = typeof o.script === 'function' ? o.script() : (o.script || GUARD);
    const r = spawnSync(process.execPath, [script], {
      cwd: o.from || SCRATCH, input: typeof input === 'string' ? input : JSON.stringify(input),
      encoding: 'utf8', env: o.env || childEnv(), timeout: 60000,
    });
    const got = { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', decision: 'none', reason: '' };
    if (got.stdout.trim() !== '') {
      try {
        const h = JSON.parse(got.stdout).hookSpecificOutput || {};
        got.decision = h.hookEventName === 'PreToolUse' ? String(h.permissionDecision) : 'not-pretooluse';
        got.reason = String(h.permissionDecisionReason || '');
      } catch (e) { got.decision = 'not-json'; }
    }
    answers.push(got);
    return got;
  } catch (e) {
    return { status: null, stdout: '', stderr: e.message, decision: 'setup-failed', reason: '' };
  }
}
function show(got) { return 'exit ' + got.status + ', ' + got.decision + ': ' + (got.reason || got.stdout || got.stderr); }
// One hook case: exit 0, the answer wanted, and a phrase the reason holds.
function hook(name, got, want, phrase) {
  check('hook: ' + name, got.status === 0 && got.decision === want && (phrase === undefined || got.reason.indexOf(phrase) !== -1), show(got));
}
function setUp(fn) { try { return fn(); } catch (e) { check('hook: a scratch repo is set up', false, e.message); return null; } }

console.log('\n10. the hook, run the way Claude Code runs it');
const clean = setUp(function () { const sb = scratchRepo('clean'); commitFile(sb, 'src/app.js', 'console.log("ordinary code");\n'); return sb; });
const keyed = setUp(function () { const sb = scratchRepo('keyed'); commitFile(sb, 'ci/token.env', 'CI_TOKEN' + '=' + FAKE_KEY + '\n'); return sb; });

hook('a clean standard push gets no answer', runHook(function () { return bashCall('git push -u origin HEAD:feature 2>&1 | tail -4', clean.repo); }), 'none');
hook('HEAD alone is scanned as the checked-out branch', runHook(function () { return bashCall('git push origin HEAD', keyed.repo); }), 'deny', '[gitlab-pat]');
hook('a scan that cannot check is denied with its reason', runHook(function () {
  const sb = scratchRepo('both');
  sb.g(['branch', 'same']);
  sb.g(['tag', 'same']);
  return bashCall('git push origin same', sb.repo);
}), 'deny', 'names both a tag and a branch');
hook('--no-verify is asked about even when the check is clean', runHook(function () { return bashCall('git push --no-verify origin HEAD:feature', clean.repo); }), 'ask', '--no-verify');
hook('a force push is asked about even when the check is clean', runHook(function () { return bashCall('git push --force origin HEAD:feature', clean.repo); }), 'ask', 'force push');
const behind = setUp(function () {
  const sb = scratchRepo('behind');
  sb.g(['branch', 'older']);
  sb.g(['tag', 'v0']);
  commitFile(sb, 'src/next.js', 'console.log("next");\n');
  return sb;
});
hook('a branch that is not the checked-out commit is denied', runHook(function () { return bashCall('git push origin older', behind.repo); }), 'deny', 'branch older');
hook('a tag that is not the checked-out commit is denied', runHook(function () { return bashCall('git push origin v0', behind.repo); }), 'deny', 'tag v0');
hook('a mirror remote is asked about', runHook(function () {
  const sb = scratchRepo('mirror');
  sb.g(['config', 'remote.origin.mirror', 'true']);
  return bashCall('git push origin HEAD:feature', sb.repo);
}), 'ask', 'mirror');
hook('a remote whose push address differs from its fetch address is asked about', runHook(function () {
  const sb = scratchRepo('split');
  sb.g(['remote', 'set-url', '--push', 'origin', path.join(sb.root, 'elsewhere.git')]);
  return bashCall('git push origin HEAD:feature', sb.repo);
}), 'ask', 'push address');
const viaCwd = runHook(function () { return bashCall('git push origin HEAD:feature', keyed.repo); }, { from: clean ? clean.repo : SCRATCH });
hook("the scan runs in the input's cwd, not the hook's own folder", viaCwd, 'deny', '[gitlab-pat]');
hook('a flagged push is blocked with the way round named: the owner types it with !', viaCwd, 'deny', 'with ! at the prompt');
hook('a push the check cannot scan is asked about', runHook(function () { return bashCall('git push origin --delete old-branch', clean.repo); }), 'ask', 'cannot scan');
// Review R5: a flagged push reshaped into a shape the check cannot scan is
// still blocked, because the checked-out branch is scanned first.
hook('a clean push of every branch still asks', runHook(function () { return bashCall('git push --all origin', clean.repo); }), 'ask', 'cannot scan');
hook('a push of every branch carrying a planted key is blocked', runHook(function () { return bashCall('git push --all origin', keyed.repo); }), 'deny', '[gitlab-pat]');
hook('a planted key pushed to a mirror remote is blocked', runHook(function () {
  const sb = scratchRepo('keyed-mirror');
  commitFile(sb, 'ci/token.env', 'CI_TOKEN' + '=' + FAKE_KEY + '\n');
  sb.g(['config', 'remote.origin.mirror', 'true']);
  return bashCall('git push origin HEAD:feature', sb.repo);
}), 'deny', '[gitlab-pat]');
// Review R15: the command the owner types keeps the push's own flags.
hook('the push-anyway command keeps the push\'s own flags', runHook(function () { return bashCall('git push -f origin HEAD:feature', keyed.repo); }), 'deny', 'push -f origin HEAD:feature');
const otherShape = runHook(function () { return bashCall('git -c x=y push origin HEAD:feature', clean.repo); });
hook('a push in another shape is denied with the standard forms named', otherShape, 'deny', 'HEAD:<branch>');
hook('284: the standard forms named include the push that names its folder', otherShape, 'deny', 'git -C <folder> push');
hook('unreadable input that mentions push is denied', runHook(function () { return '{not json: git push origin HEAD:feature'; }), 'deny');
hook('unreadable input without push gets no answer', runHook(function () { return '{not json'; }), 'none');
hook('another tool gets no answer', runHook(function () {
  return Object.assign(bashCall('', clean.repo), { tool_name: 'Read', tool_input: { file_path: '/notes/git-push.md' } });
}), 'none');
hook('a missing scanner denies pushes', runHook(function () { return bashCall('git push origin HEAD:feature', clean.repo); },
  { script: function () { return guardCopy('no-scanner', ['run-checks.js']); } }), 'deny', 'pre-push-check.js');
hook('a missing run-checks.js beside the guard denies pushes', runHook(function () { return bashCall('git push origin HEAD:feature', clean.repo); },
  { script: function () { return guardCopy('no-reader', ['pre-push-check.js']); } }), 'deny', 'run-checks.js');
hook('a missing run-checks.js beside the guard lets other commands through', runHook(function () { return bashCall('ls -la', clean.repo); },
  { script: path.join(SCRATCH, 'no-reader', 'push-guard.js') }), 'none');
hook('the built plugin copy blocks a planted-key push', runHook(function () { return bashCall('git push origin HEAD:feature', keyed.repo); },
  { script: PLUGIN_GUARD }), 'deny', '[gitlab-pat]');
hook('--no-verify in a repo with its own pre-push hook names that hook', runHook(function () {
  const sb = scratchRepo('own-hook');
  fs.writeFileSync(path.join(sb.repo, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return bashCall('git push --no-verify origin HEAD:feature', sb.repo);
}), 'ask', '.git/hooks/pre-push');
hook('a push that would ask is denied in bypassPermissions mode, since no prompt is sure to show', runHook(function () {
  return bashCall('git push --no-verify origin HEAD:feature', clean.repo, 'bypassPermissions');
}), 'deny', '--no-verify');
const marker = path.join(SCRATCH, 'git-ran');
const quiet = runHook(function () {
  const bin = path.join(SCRATCH, 'fake-bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\necho ran > "' + marker + '"\n', { mode: 0o755 });
  return bashCall('ls -la && git status --short', clean.repo);
}, { env: childEnv({ PATH: path.join(SCRATCH, 'fake-bin') }) });
check('hook: a command with no push gets no answer without running git', quiet.status === 0 && quiet.decision === 'none' && !fs.existsSync(marker),
  show(quiet) + (fs.existsSync(marker) ? ' (git ran)' : ''));
check('hook: no answer ever says allow', answers.length > 0 && answers.every(function (a) { return a.decision !== 'allow' && a.stdout.indexOf('"allow"') === -1; }),
  answers.filter(function (a) { return a.decision === 'allow'; }).map(show).join(' | '));
hook('a push carrying a planted key is blocked', runHook(function () {
  return bashCall('git push -u origin HEAD:feature 2>&1 | tail -4', keyed.repo);
}), 'deny', '[gitlab-pat]');

console.log('\n11. a push that names its folder is checked in that folder (#284)');
// A second worktree on branch feature, as /tk:merge works in: the main folder
// stays on main, and the push names the worktree with git -C.
function worktreeOf(sb, branch, file, contents) {
  const wt = path.join(sb.root, 'wt-' + branch);
  sb.g(['worktree', 'add', '-q', '-b', branch, wt]);
  const w = function (args) { return execFileSync('git', args, { cwd: wt, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); };
  fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
  fs.writeFileSync(path.join(wt, file), contents);
  w(['add', file]);
  w(['commit', '-qm', 'add ' + file]);
  return fs.realpathSync(wt);
}
const cleanWt = setUp(function () { const sb = scratchRepo('clean-wt'); sb.wt = worktreeOf(sb, 'feature', 'src/app.js', 'console.log("ordinary code");\n'); sb.g(['branch', 'older']); return sb; });
const keyedWt = setUp(function () { const sb = scratchRepo('keyed-wt'); sb.wt = worktreeOf(sb, 'feature', 'ci/token.env', 'CI_TOKEN' + '=' + FAKE_KEY + '\n'); return sb; });
const plainDir = path.join(SCRATCH, 'not-a-repo');
fs.mkdirSync(plainDir, { recursive: true });
// The landing command's own fallback line, from the main folder with the worktree's absolute path.
hook('284: a clean push that names its folder gets no answer', runHook(function () { return bashCall('git -C ' + cleanWt.wt + ' push origin HEAD:feature', cleanWt.repo); }), 'none');
const keyedFromClean = runHook(function () { return bashCall('git -C ' + keyedWt.wt + ' push origin HEAD:feature', keyedWt.repo); });
hook('284: a push that names a keyed folder from a clean folder is blocked', keyedFromClean, 'deny', '[gitlab-pat]');
hook('284: the push-anyway command names that folder once', keyedFromClean, 'deny', '! git -C ' + keyedWt.wt + ' push origin HEAD:feature`');
check('hook: 284: the push-anyway command never names two folders', keyedFromClean.reason.indexOf('-C ' + keyedWt.wt + ' -C') === -1 && (keyedFromClean.reason.match(/ -C /g) || []).length === 1, show(keyedFromClean));
hook('284: a clean folder named from a keyed folder gets no answer', runHook(function () { return bashCall('git -C ' + keyedWt.repo + ' push origin HEAD:other', keyedWt.wt); }), 'none');
hook('284: a relative folder resolves against the input cwd, not the hook folder', runHook(function () { return bashCall('git -C wt-feature push origin HEAD:feature', keyedWt.root); }, { from: cleanWt ? cleanWt.repo : SCRATCH }), 'deny', '[gitlab-pat]');
hook('284: a folder that does not exist is denied', runHook(function () { return bashCall('git -C ./no-such-folder push origin HEAD:feature', cleanWt.repo); }), 'deny', 'no-such-folder');
hook('284: a folder outside any repository is denied', runHook(function () { return bashCall('git -C ' + plainDir + ' push origin HEAD:feature', cleanWt.repo); }), 'deny', 'is not inside a git repository');
hook('284: a push that names its folder is denied when that folder checked-out commit is not the pushed branch', runHook(function () { return bashCall('git -C ' + cleanWt.wt + ' push origin older', cleanWt.repo); }), 'deny', 'branch older');
hook('284: every branch pushed from a keyed folder is blocked', runHook(function () { return bashCall('git -C ' + keyedWt.wt + ' push --all origin', keyedWt.repo); }), 'deny', '[gitlab-pat]');
hook('284: the built plugin copy scans the folder a push names', runHook(function () { return bashCall('git -C ' + keyedWt.wt + ' push origin HEAD:feature', keyedWt.repo); },
  { script: PLUGIN_GUARD }), 'deny', '[gitlab-pat]');
// Review of 284: git -C changes folder the way the system does, so a link
// followed by .. climbs from wherever the link points. Read as plain text,
// lnk/.. is the folder the push started in, and a scan there would check the
// wrong repository. The clean repo holds a link into a keyed repo's subfolder.
const viaLink = setUp(function () {
  const sb = scratchRepo('link-clean');
  const other = scratchRepo('link-keyed');
  commitFile(other, 'inner/token.env', 'CI_TOKEN' + '=' + FAKE_KEY + '\n');
  fs.symlinkSync(path.join(other.repo, 'inner'), path.join(sb.repo, 'lnk'));
  return sb;
});
hook('284: a folder through a link and back up is scanned where git pushes from', runHook(function () { return bashCall('git -C lnk/.. push origin HEAD:feature', viaLink.repo); }), 'deny', '[gitlab-pat]');
// 309: the landing's push from a project folder with a space in its name,
// in the issue's shape: the worktree under .claude/worktrees/, its absolute
// path double-quoted after -C, pushed as HEAD:<branch> from the main folder.
function spacedWorktree(label, file, contents) {
  const sb = scratchRepo(label);
  const wt = path.join(sb.repo, '.claude', 'worktrees', 'worktree-1');
  sb.g(['worktree', 'add', '-q', '-b', 'worktree-1', wt]);
  const w = function (args) { return execFileSync('git', args, { cwd: wt, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); };
  fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
  fs.writeFileSync(path.join(wt, file), contents);
  w(['add', file]);
  w(['commit', '-qm', 'add ' + file]);
  sb.wt = fs.realpathSync(wt);
  return sb;
}
const spacedClean = setUp(function () { return spacedWorktree('My Project', 'src/app.js', 'console.log("ordinary code");\n'); });
const spacedKeyed = setUp(function () { return spacedWorktree('My Keyed Project', 'ci/token.env', 'CI_TOKEN' + '=' + FAKE_KEY + '\n'); });
hook('309: a clean push from a worktree in a folder with a space gets no answer', runHook(function () {
  if (spacedClean.wt.indexOf(' ') === -1) throw new Error('the scratch worktree path holds no space: ' + spacedClean.wt);
  return bashCall('git -C "' + spacedClean.wt + '" push origin HEAD:worktree-1', spacedClean.repo);
}), 'none');
hook('309: a keyed push from a worktree in a folder with a space is scanned there and blocked', runHook(function () {
  return bashCall('git -C "' + spacedKeyed.wt + '" push origin HEAD:worktree-1', spacedKeyed.repo);
}), 'deny', '[gitlab-pat]');
check('prescribed: .claude/commands/merge.md still names the folder on every git call when a cd does not stick', (function () {
  try { return fs.readFileSync(path.join(ROOT, '.claude', 'commands', 'merge.md'), 'utf8').includes('`git -C <worktree> <command>` for git'); } catch (e) { return false; }
})());

console.log('\n812. push shapes the guard could not see (issue 325)');
(function () {
  const cls = function (c) { const r = classifyOrError(c); return r.error ? { decision: 'error:' + r.error, reason: '' } : (r.result || {}); };
  const denied = function (c, re) { const v = cls(c); return v.decision === 'deny' && (re === undefined || re.test(v.reason || '')); };
  const passes = function (c) { return cls(c).decision === 'none'; };
  const report = function (list) { return list.map(function (c) { const v = cls(c); return c + ' -> ' + v.decision; }).join(' | '); };

  // Ledger F2: two commands on the seed's no-ask list push without a git push word.
  const gh = ['gh repo create my/app --source . --push --private', 'env gh repo create my/app --push'];
  check('812: gh repo create with --push is refused with the plain way to push',
    gh.every(function (c) { return denied(c, /git push/); }) && passes('gh repo create my/app --private --source .'), report(gh.concat('gh repo create my/app --private --source .')));
  const glab = ['glab mr create --fill', 'glab mr create -f --yes', 'glab mr create --title x --push'];
  check('812: glab mr create with --fill or --push is refused',
    glab.every(function (c) { return denied(c, /git push/); }) && passes('glab mr create --title x --description y'), report(glab.concat('glab mr create --title x --description y')));

  // Ledger F2: git commands that run other commands, and subtree push.
  const runs = ["git submodule foreach 'git push origin main'", "git submodule foreach --recursive 'git push'", "git rebase --exec 'git push origin main' main",
    "git rebase -x 'git push' main", 'git bisect run git push origin main', 'git subtree push --prefix=lib origin main'];
  const runsOk = ["git submodule foreach 'git status'", "git rebase --exec 'npm test' main", 'git bisect run npm test', 'git subtree split --prefix=lib'];
  check('812: a git command that runs other commands with a push in them is refused',
    runs.every(function (c) { return denied(c); }) && runsOk.every(passes), report(runs.concat(runsOk)));

  // Ledger F2: an unknown program in front of git push ran it unseen.
  const wrapped = ['mytool git push origin main', './run git push origin main'];
  const data = ['echo git push origin main', 'man git push', 'grep -r git push'];
  check('812: an unknown program in front of git push is read as a push',
    wrapped.every(function (c) { return denied(c); }) && data.every(passes), report(wrapped.concat(data)));

  // Must never: text that only mentions a push is not a push.
  const text = ['git commit -m "remember to git push later"', 'grep -rn "git push" docs/', 'gh issue comment 5 --body "run git push after the review"',
    'echo "git push origin main"', "rg 'git push' .claude"];
  check('812: text that mentions git push is not read as a push', text.every(passes), report(text));

  // Ledger F3: a push through the Monitor or PowerShell tool reached no guard.
  const toolCall = function (tool, command) {
    return function () { return Object.assign(bashCall(command, SCRATCH), { tool_name: tool, tool_input: { command: command, description: 'x', timeout_ms: 1000 } }); };
  };
  const mon = runHook(toolCall('Monitor', 'git push --force origin main'));
  const ps = runHook(toolCall('PowerShell', 'git push origin main'));
  const monQuiet = runHook(toolCall('Monitor', 'tail -f log.txt'));
  check('812: a push through the PowerShell or Monitor tool is checked',
    mon.decision === 'deny' && ps.decision === 'deny' && /shell tool/.test(ps.reason) && monQuiet.decision === 'none',
    show(mon) + ' / ' + show(ps) + ' / ' + show(monQuiet));

  // Review of issue 325: three more shapes the guard missed.
  // A quoted push word or program name in PowerShell runs all the same.
  const psCases = ['git "push" origin main', "& 'git' push origin main", "& 'git.exe' 'push'", 'g`it push origin main', 'glab mr create -fy', "gh repo create my/app '--push'"];
  const psRuns = psCases.map(function (c) { return runHook(toolCall('PowerShell', c)); });
  const psQuiet = ['git status', 'git commit -m "update the push guard"', 'Get-ChildItem'].map(function (c) { return runHook(toolCall('PowerShell', c)); });
  check('325 review: a PowerShell push with a quoted word or a clustered switch is refused',
    psRuns.every(function (r) { return r.decision === 'deny'; }) && psQuiet.every(function (r) { return r.decision === 'none'; }),
    psCases.map(function (c, i) { return c + ' -> ' + psRuns[i].decision; }).join(' | ') + ' / quiet: ' + psQuiet.map(function (r) { return r.decision; }).join(','));
  // glab reads -fy as --fill --yes, and --fill=true as --fill.
  const clustered = ['glab mr create -fy', 'glab mr create -yf', 'glab mr create --fill=true', 'glab mr create -y -f'];
  const clusterOk = ['glab mr create -t fix -y', 'glab mr create -tfoo -y', 'glab mr create --fill=false --title x'];
  // A quoted option value that holds a space stays one word, as PowerShell
  // reads it, so the push after it is still seen.
  const psSpaced = ["git -C 'C:\\my folder' push origin main", 'git -c "user.name=A B" push origin main'].map(function (c) { return runHook(toolCall('PowerShell', c)); });
  const psSpacedQuiet = ['git log --grep "fix the push guard" -n 3', "git commit -m 'push it later'"].map(function (c) { return runHook(toolCall('PowerShell', c)); });
  check('325 review: a PowerShell push after a quoted value with a space is refused',
    psSpaced.every(function (r) { return r.decision === 'deny'; }) && psSpacedQuiet.every(function (r) { return r.decision === 'none'; }),
    psSpaced.map(function (r) { return r.decision; }).join(',') + ' / quiet: ' + psSpacedQuiet.map(function (r) { return r.decision; }).join(','));
  check('325 review: glab mr create with fill in a short switch cluster is refused',
    clustered.every(function (c) { return denied(c, /git push/); }) && clusterOk.every(passes), report(clustered.concat(clusterOk)));
  // git difftool runs its -x command once per file; git filter-branch runs its
  // filters once per commit.
  const more = ["git difftool -x 'git push origin main' HEAD~1", "git difftool --extcmd='git push' HEAD~1", 'git difftool --extcmd "git push" HEAD~1',
    "git filter-branch --tree-filter 'git push origin main' HEAD", "git filter-branch --msg-filter 'git push; cat' HEAD"];
  const moreOk = ["git difftool -x 'diff -u' HEAD~1", "git filter-branch --tree-filter 'rm -f secret.txt' HEAD", 'git difftool --tool-help'];
  check('325 review: git difftool and filter-branch with a push in them are refused',
    more.every(function (c) { return denied(c); }) && moreOk.every(passes), report(more.concat(moreOk)));
})();

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach((f) => console.log('  - ' + f));
process.exit(1);
