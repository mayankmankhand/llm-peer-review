#!/usr/bin/env node
'use strict';
// folder-guard.js - the folder guard (issue #282). A Claude Code PreToolUse
// hook on the calls that run in the shell's folder (a Bash command, a helper
// launch, a skill, a search) and a Stop hook: while Claude's shell sits in a
// folder other than the project's, it stops the call, or the end of the turn,
// and names the one command that steps back.
//
// Why: a `cd` inside one Bash call stays for the next call in the main
// session, and every toolkit script takes its paths from the project root, so
// the next check reads the wrong files or none. The lessons log recorded it in
// five cycles, and once all four reviewers of a review failed together because
// they were launched from a receipts folder. A lesson read at every session
// start did not stop it, so a check does (lessons "Never cd into a subfolder in
// a Bash call; start each call from the project root instead." and "Before
// dispatching typed agents, confirm with `pwd` that the session sits in the
// repo root.").
//
// What passes without a word:
//   - the shell at the project root, CLAUDE_PROJECT_DIR, both sides compared
//     as real paths (case-blind on Windows);
//   - the shell at the top folder of any git working copy: a worktree /merge
//     steps into with a lone cd, a session moved into a worktree, another
//     repository on purpose;
//   - while the shell is elsewhere, a Bash command whose first part is
//     `cd <absolute path>`, alone or followed by &&, to one of those two kinds
//     of folder; the project folder variable counts as the root's full path.
//     A lone `cd <root>` is how Claude steps back, and it asks for no approval;
//   - any other tool, which names its own file.
// Anything else is denied (PreToolUse) or blocked once (Stop), with the reason
// Claude reads: where the shell is, and the cd that steps back.
//
// The cd itself is judged too, wherever the shell sits (issue #307): a Bash
// command with a cd to any other folder is denied at that call, wherever the
// cd starts a command (the start, or after &&, ;, ||, | or a new line), full
// path or relative, a bare `cd` and `~` read as the home folder, the project
// folder variable read as the root, a comment skipped to its line's end, and
// `cd -` or a folder held in any other variable, a backtick or a wildcard
// refused because the guard cannot see it. Before, a command that started with
// `cd <absolute path> &&` passed whatever the folder, the shell stayed there,
// and only the next call was refused: the lessons log recorded that slip
// three times. A helper's cd is left alone (its input
// carries agent_id): Claude Code does not carry it to the helper's next call.
//
// A commit is judged too (issue #325, issue 321's gap 3), wherever the shell
// sits: a landing, pull or undo made in Codex moves git's records and leaves
// its files to one `git apply` line, and until that line runs git shows the
// files as changed back to their old version, so a commit typed here would
// save the old files back over the change. A command with a part that starts
// `git ... commit` in such a folder (the shell's, or the one after -C) is
// denied, and the reason gives the line to run. The question is the session
// start notice's (pendingApply in session-start.js beside this file).
//
// It never answers "allow", like the push guard: a hook's allow would skip a
// prompt the owner's settings or auto mode would show. And it fails open: a
// crash, a timeout, a missing CLAUDE_PROJECT_DIR or a missing command reader
// prints nothing, so the call runs as it would have without the guard. The
// push guard fails closed because a wrong push cannot be undone; a call in the
// wrong folder can be.
//
// decide(input, env, deps) is the whole judgment, so the suite
// (scripts/test-folder-guard.js) and the replay over saved sessions run it on
// inputs alone; deps.isWorkingCopyTop, deps.realpath and deps.platform default
// to the real ones.

const fs = require('fs');
const os = require('os');
const path = require('path');
// >>> program lookup (issue #329) >>>
// Byte-identical in 16 scripts, from this marker to the closing one. Each
// script runs on its own (there is no shared module), so the block is copied;
// scripts/test-git-path.js fails when the copies drift, and when a script here
// starts a program by a bare name.
//
// Windows looks for a bare program name in the folder a program is started in
// before it looks along PATH, so a project could ship its own git.exe and a
// script started there would run it (tested 2026-12-14). macOS and Linux do the
// same through a PATH entry that is empty, relative or inside the project. So
// git, gh, glab and bash are started only by the full path programPath finds,
// never by name, and a program it cannot find fails the way a missing program
// does (ENOENT), with nothing started.
//
// Function declarations only, with every require inside a body: some scripts
// start git while they load, before the lines of this block have run.

// The full path of program `name` on the search path of `env`, or null.
// Skipped: empty and relative entries, and a folder that is the project of
// `cwd` or lies inside it (the project is the nearest folder at or above `cwd`
// holding a .git entry, else `cwd` itself, but never the home folder or a
// file-system root), each compared by its written and its real path, without
// letter case on Windows. On Windows an entry may carry one pair of quotes, and
// name.com is tried before name.exe, as Node does. The answer is kept for the
// rest of the process, per name, `cwd` and search path.
function programPath(name, cwd, env) {
  const fs = require('fs');
  const win = process.platform === 'win32';
  const p = win ? require('path').win32 : require('path').posix;
  const vars = env || process.env;
  const key = Object.keys(vars).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const search = String(vars[key] || '');
  const from = p.resolve(cwd || process.cwd());
  const kept = programPath.kept || (programPath.kept = new Map());
  const id = name + '\0' + from + '\0' + search;
  if (kept.has(id)) return kept.get(id);
  const real = (f) => { try { return fs.realpathSync(f); } catch (e) { return null; } };
  const fold = (f) => (win ? f.toLowerCase() : f);
  // The home folder and a file-system root are never the project: a cloned
  // project always sits below them, and counting either would skip every
  // program installed under it (issue #329's review).
  const homes = [require('os').homedir()];
  homes.push(real(homes[0]));
  const never = (d) => p.dirname(d) === d || homes.some((h) => h !== null && fold(p.resolve(h)) === fold(d));
  let top = never(from) ? null : from;
  for (let d = from; !never(d); d = p.dirname(d)) {
    if (fs.existsSync(p.join(d, '.git'))) { top = d; break; }
  }
  const tops = top === null ? [] : [top, real(top)].filter(Boolean).map((t) => fold(p.resolve(t)));
  const inside = (f) => f !== null && tops.some((t) => {
    const x = fold(p.resolve(f));
    return x === t || x.startsWith(t.endsWith(p.sep) ? t : t + p.sep);
  });
  let found = null;
  for (let dir of search.split(p.delimiter)) {
    if (win && dir.length > 1 && dir[0] === '"' && dir[dir.length - 1] === '"') dir = dir.slice(1, -1);
    if (dir === '' || !p.isAbsolute(dir) || inside(dir) || inside(real(dir))) continue;
    for (const n of win ? [name + '.com', name + '.exe'] : [name]) {
      const file = p.join(dir, n);
      try {
        if (fs.statSync(file).isFile()) { fs.accessSync(file, fs.constants.X_OK); found = file; }
      } catch (e) { /* not here, or not a program this process may run */ }
      if (found !== null) break;
    }
    if (found !== null) break;
  }
  kept.set(id, found);
  return found;
}
// spawnSync and execFileSync for a program programPath finds from the call's
// own folder and environment. When it finds none they answer exactly as Node
// does for a program that is not there: spawnProgram returns the ENOENT
// result, execProgram throws it.
function spawnProgram(name, args, opts) {
  const o = opts || {};
  const file = programPath(name, o.cwd, o.env);
  return file === null ? missingProgram(name, args) : require('child_process').spawnSync(file, args, o);
}
function execProgram(name, args, opts) {
  const o = opts || {};
  const file = programPath(name, o.cwd, o.env);
  if (file !== null) return require('child_process').execFileSync(file, args, o);
  const r = missingProgram(name, args);
  throw Object.assign(r.error, r);
}
function missingProgram(name, args) {
  const error = Object.assign(new Error('spawnSync ' + name + ' ENOENT'), {
    errno: process.platform === 'win32' ? -4058 : -require('os').constants.errno.ENOENT,
    code: 'ENOENT', syscall: 'spawnSync ' + name, path: name, spawnargs: args,
  });
  return { error, status: null, signal: null, output: null, pid: 0, stdout: undefined, stderr: undefined };
}
// <<< program lookup <<<

// The calls that run in the shell's folder. On Linux, WSL and macOS, Claude
// Code runs searches through Bash, so Grep and Glob matter only where those
// tools exist; Task is the helper launch's older name.
const GUARDED = new Set(['Bash', 'Agent', 'Task', 'Skill', 'Grep', 'Glob']);
const WHAT = { Bash: 'command', Agent: 'helper launch', Task: 'helper launch', Skill: 'skill', Grep: 'search', Glob: 'search' };
// The git call that tells a working copy's top folder; the hook entry allows 10 s.
const GIT_TIMEOUT_MS = 5000;

// The words come from tokenize in run-checks.js, the checks runner's shell-word
// reader, as in push-guard.js; it loads lazily, so a missing copy is the
// guard's error to handle (decide then stays silent).
let tokenizeFn = null;
function tokenizer() {
  if (tokenizeFn === null) tokenizeFn = require(path.join(__dirname, 'run-checks.js')).tokenize;
  if (typeof tokenizeFn !== 'function') throw new Error('run-checks.js beside the guard exports no tokenize');
  return tokenizeFn;
}

function realpath(p) {
  try { return fs.realpathSync(p); } catch (e) { return p; }
}
function pathApi(platform) { return platform === 'win32' ? path.win32 : path.posix; }
// Two folders are one when their resolved paths match, case-blind on Windows.
function samePath(a, b, platform) {
  const p = pathApi(platform);
  const x = p.resolve(a);
  const y = p.resolve(b);
  return platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}
function isWorkingCopyTop(folder) {
  const r = spawnProgram('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
  if (r.status !== 0 || typeof r.stdout !== 'string' || r.stdout.trim() === '') return false;
  return samePath(realpath(r.stdout.trim()), realpath(folder), process.platform);
}
// The line that brings a folder's waiting files in, or null when none wait:
// the session start's own check, loaded lazily (a missing copy: never waiting).
function waitingApply(folder) {
  let check = null;
  try { check = require(path.join(__dirname, 'session-start.js')).pendingApply; } catch (e) { check = null; }
  return typeof check === 'function' ? check(folder) : null;
}
const DEFAULTS = { isWorkingCopyTop: isWorkingCopyTop, realpath: realpath, platform: process.platform, waitingApply: waitingApply };

// True when a command's first part is `cd <absolute path>`, followed by
// nothing or by &&. The reader judges the whole command first; when it refuses
// something later on (an output redirect, a $( )), the part before the first
// && is read alone, since that part is all the rule needs.
function startsWithAbsoluteCd(command, platform) {
  const read = tokenizer();
  const firstPart = (t) => {
    if (!t || t.error || !Array.isArray(t.segments) || t.segments.length === 0) return null;
    const words = t.segments[0];
    if (words.length !== 2 || words[0] !== 'cd' || !pathApi(platform).isAbsolute(words[1])) return null;
    return { op: t.operators[0], more: t.segments.length > 1 };
  };
  const whole = firstPart(read(command));
  if (whole) return whole.op === '&&' || !whole.more;
  const cut = command.indexOf('&&');
  if (cut === -1) return false;
  const head = firstPart(read(command.slice(0, cut)));
  return head !== null && !head.more;
}

// The home folder a bare `cd` or a `~` names: the hook's own environment first,
// so a test can set it.
function homeOf(env) { return (env && (env.HOME || env.USERPROFILE)) || os.homedir(); }

// The parts of a command where a new command can start: split at &&, ||, ;,
// |, & and a new line, but never inside quotes, and with the body of each
// here-document (`<<WORD` up to the line WORD) skipped. The checks runner's
// word reader refuses quotes holding a $, a here-document and a $( ) outright,
// so the cd reading has its own small reader: the replay over saved sessions
// (issue #307) found Python inside a here-document, and a | inside a quoted
// grep pattern, read as commands when the text was split blindly.
function commandParts(command) {
  const s = String(command);
  const parts = [];
  const pending = [];
  let cur = '';
  let quote = null;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && quote === '"' && i + 1 < s.length) { cur += s[i + 1]; i += 2; continue; }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '\\' && i + 1 < s.length) { cur += ch + s[i + 1]; i += 2; continue; }
    // A # that starts a word opens a comment to the end of its line; read as
    // text, an apostrophe inside it would open a quote that swallows every
    // later line, cd included.
    if (ch === '#' && (i === 0 || /[\s;&|()]/.test(s[i - 1]))) {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; i++; continue; }
    if (s.startsWith('<<', i) && s[i + 2] !== '<') {
      const m = /^<<-?[ \t]*(['"]?)([A-Za-z0-9_]+)\1/.exec(s.slice(i));
      if (m) { pending.push(m[2]); cur += m[0]; i += m[0].length; continue; }
    }
    if (ch === '\n') {
      parts.push(cur);
      cur = '';
      i++;
      while (pending.length) {
        const word = pending.shift();
        while (i < s.length) {
          let end = s.indexOf('\n', i);
          if (end === -1) end = s.length;
          const line = s.slice(i, end);
          i = end + 1;
          if (line.replace(/^\t+/, '') === word) break;
        }
      }
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '&&' || two === '||') { parts.push(cur); cur = ''; i += 2; continue; }
    if (ch === ';' || ch === '|' || ch === '&') { parts.push(cur); cur = ''; i++; continue; }
    cur += ch;
    i++;
  }
  parts.push(cur);
  return parts;
}

// The words of one part, the shell's way: quotes joined into the word they
// sit in, a backslash taking the next character, a redirection (2>/dev/null)
// ending the word list. `dynamic` marks a word whose value the shell would
// work out at run time ($VAR, a backtick, or an unquoted wildcard), outside
// single quotes.
function partWords(part) {
  const s = String(part);
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length || /[<>]/.test(s[i]) || /^\d+[<>]/.test(s.slice(i))) break;
    let text = '';
    let quoted = false;
    let dynamic = false;
    while (i < s.length && !/\s/.test(s[i]) && !/[<>]/.test(s[i])) {
      const ch = s[i];
      if (ch === "'") {
        const e = s.indexOf("'", i + 1);
        const stop = e === -1 ? s.length : e;
        text += s.slice(i + 1, stop);
        quoted = true;
        i = stop + 1;
        continue;
      }
      if (ch === '"') {
        let j = i + 1;
        while (j < s.length && s[j] !== '"') {
          // The shell's rule: inside double quotes a backslash escapes only
          // $, `, ", \ and a new line, so a Windows path keeps its backslashes.
          if (s[j] === '\\' && j + 1 < s.length && /[$`"\\\n]/.test(s[j + 1])) { if (s[j + 1] !== '\n') text += s[j + 1]; j += 2; continue; }
          if (s[j] === '$' || s[j] === '`') dynamic = true;
          text += s[j];
          j++;
        }
        quoted = true;
        i = j + 1;
        continue;
      }
      if (ch === '\\' && i + 1 < s.length) { text += s[i + 1]; i += 2; continue; }
      if (ch === '$' || ch === '`' || ch === '*' || ch === '?' || ch === '[') dynamic = true;
      text += ch;
      i++;
    }
    out.push({ text: text, quoted: quoted, dynamic: dynamic });
  }
  return out;
}

// Words that can stand before a command at the start of a part.
const LEADS = new Set(['{', '!', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', 'time']);

// The project folder variable at the start of a word: the one variable whose
// value the hook knows, from its own environment.
const PROJECT_VAR = /^\$(?:\{CLAUDE_PROJECT_DIR\}|CLAUDE_PROJECT_DIR(?![A-Za-z0-9_]))/;

// Every folder a command's cd words go to, resolved the way the shell would: a
// relative path against the shell's folder, a bare `cd`, `~` and `~/...` from
// the home folder, and the project folder variable from the hook's own value.
// A target the guard cannot know comes back as null: `cd -` (the previous
// folder) and a folder held in any other variable, a backtick or a wildcard.
// A cd inside ( ) or $( ) runs in a subshell and moves nothing, so its part
// starts with `(` or `$(` and is not read as a cd.
function cdTargets(command, here, env, platform) {
  const p = pathApi(platform);
  const projectDir = env && env.CLAUDE_PROJECT_DIR;
  const targets = [];
  for (const part of commandParts(command)) {
    const words = partWords(part);
    let k = 0;
    while (k < words.length && !words[k].quoted && LEADS.has(words[k].text)) k++;
    if (k >= words.length || words[k].quoted || words[k].text !== 'cd') continue;
    k++;
    while (k < words.length && !words[k].quoted && /^-[LPe@]+$/.test(words[k].text)) k++;
    const arg = words[k];
    const rest = arg && arg.dynamic && projectDir ? arg.text.replace(PROJECT_VAR, '') : null;
    if (arg === undefined) targets.push(homeOf(env));
    else if (rest !== null && rest !== arg.text && !/[$`*?[]/.test(rest)) targets.push(p.resolve(rest ? p.join(projectDir, rest) : projectDir));
    else if (arg.dynamic || (arg.text === '-' && !arg.quoted)) targets.push(null);
    else if (!arg.quoted && (arg.text === '~' || arg.text.startsWith('~/'))) targets.push(p.resolve(homeOf(env), arg.text.slice(2)));
    else targets.push(p.resolve(here, arg.text));
  }
  return targets;
}

// The folders a command commits in (issue #325): for each part that starts
// git (after any leading words and VAR=value settings) with the commit
// subcommand, the folder after -C, read against the shell's folder, or the
// shell's folder itself. A -C the guard cannot see (a variable, a wildcard)
// gives null, which the guard leaves alone, as it fails open elsewhere.
const GIT_VALUE_OPTIONS = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env', '--super-prefix']);
function commitFolders(command, here, platform) {
  const p = pathApi(platform);
  const out = [];
  for (const part of commandParts(command)) {
    const words = partWords(part);
    let k = 0;
    while (k < words.length && !words[k].quoted && LEADS.has(words[k].text)) k++;
    while (k < words.length && !words[k].quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k].text)) k++;
    if (k >= words.length || words[k].text !== 'git') continue;
    k++;
    let folder = here;
    while (k < words.length && words[k].text.startsWith('-')) {
      const w = words[k].text;
      if (w === '-C' && k + 1 < words.length) { folder = folder === null || words[k + 1].dynamic ? null : p.resolve(folder, words[k + 1].text); k += 2; continue; }
      k += GIT_VALUE_OPTIONS.has(w) ? 2 : 1;
    }
    if (k < words.length && words[k].text === 'commit') out.push(folder);
  }
  return out;
}
function waitReason(folder, line) {
  return 'folder-guard: a landing, pull or undo that Codex made in ' + folder + ' moved git\'s records, but its files are not in place yet, so git shows them as changed back to their old version and this commit would save the old files back over the change. Run ' + line + ' first, then commit.';
}
// A folder as Claude would type it in the step back: bare when plain, quoted
// otherwise (a space, a quote, a backslash).
function shellWord(p) {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(p) ? p : "'" + String(p).replace(/'/g, "'\\''") + "'";
}
function denyReason(here, root, what) {
  return 'folder-guard: Claude\'s shell is in ' + here + ', not the project folder ' + root + ', so this ' + what + ' would run in the wrong place. Step back with `cd ' + shellWord(root) +
    '` as a Bash command of its own, then run it again. A command that needs another folder names it in its own paths instead of moving into it.';
}
// A folder strictly below the root, case-blind on Windows (issue #330: the
// refusal called a subfolder "outside the project folder").
function isBelow(folder, root, platform) {
  const p = pathApi(platform);
  const fold = (x) => (platform === 'win32' ? p.resolve(x).toLowerCase() : p.resolve(x));
  const rel = p.relative(fold(root), fold(folder));
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + p.sep) && !p.isAbsolute(rel);
}
// The opening words, "this command moves Claude's shell to", stay word for
// word: the test rig (scripts/quality-check.js, GUARD_STOP_RE) matches them.
function cdReason(target, root, below) {
  const where = target === null
    ? 'a folder the guard cannot see (`cd -`, or a folder held in a variable, a backtick or a wildcard), so it cannot tell whether that is the project folder ' + root
    : target + (below ? ', a subfolder of the project folder ' : ', outside the project folder ') + root;
  return 'folder-guard: this command moves Claude\'s shell to ' + where +
    ', and the move would stay in force for the next command. Name that folder in the command\'s own paths instead of moving into it (for example `ls <folder>/` or `grep -n x <folder>/<file>`). A cd to the project folder, or to the top folder of a git working copy such as a worktree, still runs.';
}
function stopReason(here, root) {
  return 'folder-guard: Claude\'s shell is still in ' + here + ', not the project folder ' + root + '. Step back with `cd ' + shellWord(root) +
    '` as a Bash command of its own before ending the turn, so the next command or slash command runs in the project folder.';
}

// The judgment: null (say nothing), { decision: 'deny', reason } for a call,
// or { decision: 'block', reason } for the end of a turn.
function decide(input, env, deps) {
  if (input === null || typeof input !== 'object') return null;
  const d = Object.assign({}, DEFAULTS, deps || {});
  const rootRaw = env && env.CLAUDE_PROJECT_DIR;
  if (typeof rootRaw !== 'string' || rootRaw === '' || typeof input.cwd !== 'string' || input.cwd === '') return null;
  const stopping = input.hook_event_name === 'Stop';
  // A stop that already follows a stop hook's block: say nothing, so the guard
  // can never hold a turn open.
  if (stopping && input.stop_hook_active === true) return null;
  if (!stopping && !GUARDED.has(input.tool_name)) return null;
  const root = d.realpath(rootRaw);
  const here = d.realpath(input.cwd);
  // The two kinds of folder the shell may sit in, or a cd may go to.
  const allowed = (folder) => samePath(d.realpath(folder), root, d.platform) || d.isWorkingCopyTop(d.realpath(folder));
  const hereOk = samePath(here, root, d.platform) || d.isWorkingCopyTop(here);
  if (stopping) return hereOk ? null : { decision: 'block', reason: stopReason(here, root) };
  if (input.tool_name === 'Bash') {
    const command = input.tool_input && input.tool_input.command;
    if (typeof command !== 'string') return null;
    // The cd itself (#307), for the main session only: a helper's input carries
    // agent_id, and its cd never reaches its next call.
    const helper = typeof input.agent_id === 'string' && input.agent_id !== '';
    if (!helper) {
      let targets;
      try { targets = cdTargets(command, here, env, d.platform); } catch (e) { return null; }
      for (const t of targets) if (t === null || !allowed(t)) return { decision: 'deny', reason: cdReason(t, root, t !== null && isBelow(d.realpath(t), root, d.platform)) };
    }
    // A commit over files a Codex step left waiting (issue #325), wherever the
    // shell sits and whoever types it.
    let committing = [];
    try { committing = commitFolders(command, here, d.platform); } catch (e) { committing = []; }
    for (const folder of committing) {
      if (folder === null) continue;
      let line = null;
      try { line = d.waitingApply(folder); } catch (e) { line = null; }
      if (line) return { decision: 'deny', reason: waitReason(folder, line) };
    }
    if (hereOk) return null;
    // A step back written with the project folder variable names the root as
    // surely as its full path does; the word reader refuses any $, so the
    // variable is put in as the hook's own value before it reads.
    const stepBack = command.replace(/^(\s*cd\s+)("?)\$(?:\{CLAUDE_PROJECT_DIR\}|CLAUDE_PROJECT_DIR(?![A-Za-z0-9_]))\2(?=\s|$)/, (m, lead) => lead + shellWord(rootRaw));
    let named;
    try { named = startsWithAbsoluteCd(stepBack, d.platform); } catch (e) { return null; }
    if (named) return null;
  } else if (hereOk) return null;
  return { decision: 'deny', reason: denyReason(here, root, WHAT[input.tool_name]) };
}

// The hook's entry: read the call, print one answer or nothing, exit 0. Any
// failure prints nothing, so the call runs as it would without the guard.
function main() {
  let out = null;
  try {
    const d = decide(JSON.parse(fs.readFileSync(0, 'utf8')), process.env);
    if (d && d.decision === 'block') out = { decision: 'block', reason: d.reason };
    else if (d && d.decision === 'deny') out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.reason } };
  } catch (e) {
    out = null;
  }
  if (out !== null) process.stdout.write(JSON.stringify(out) + '\n');
}

if (require.main === module) main();

module.exports = { decide: decide, startsWithAbsoluteCd: startsWithAbsoluteCd, cdTargets: cdTargets, commandParts: commandParts, commitFolders: commitFolders };
