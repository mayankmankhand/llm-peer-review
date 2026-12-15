#!/usr/bin/env node
'use strict';
// push-guard.js - the push guard (issue #260). A Claude Code PreToolUse hook
// on Bash: Claude Code runs it before every Bash command Claude makes, so the
// M11 pre-push check runs before a push whether or not Claude remembered to
// run it ("a safeguard the agent can decline to invoke, or reconfigure, is
// not a safeguard"). Only the owner can send a flagged push, by typing it
// with ! at the prompt, which hooks do not see.
//
// The reader, classify(command): command text in, a decision out. It makes
// no git call and runs no scan, so it is tested on text alone
// (scripts/test-push-guard.js) and replayed on every real command from this
// repo's saved sessions before it is switched on.
//
//   none  no push in the command, or a dry run. The guard says nothing, and
//         Claude Code's normal permission flow runs unchanged.
//   scan  a standard push. The hook runs the pre-push check for exactly that
//         destination first; push.askAlways marks --no-verify and force
//         pushes, which go to the owner even when the check is clean.
//   ask   a push the check cannot scan (a delete, --mirror, --all, --tags,
//         --follow-tags, --prune). The owner decides, except that the hook
//         first scans what the checked-out branch adds and blocks a hit.
//   deny  a push in any other shape, a push after a shell keyword (if, then,
//         do, ! and the like) included. Blocked, with the standard forms named.
//
// The guard never answers "allow": a hook's allow skips prompts the owner's
// settings or auto mode would show, so the guard can only add a prompt or a
// block, never remove one.
//
// A standard push, and why each part of it is required:
//   git [-C <folder>] push [-u|--set-upstream] [-q|-v|--porcelain|--progress] <remote> <refspec>
//   - -C <folder> is the one git option allowed before push (#284), once, its
//     folder a plain word or, for a folder with a space in its name (#309),
//     one whole word inside a single pair of quotes that expand nothing:
//     single quotes, or double quotes holding no $, backtick or backslash.
//     A quoted folder that is empty, starts with -, or holds a control
//     character is denied, and so is one quoted only in part ('a b'c), which
//     bash would still expand. /tk:merge names a worktree on every git call
//     when a cd does not stick, so its push arrives in this shape. The hook
//     resolves the folder against the input's cwd, as git does, and runs
//     every check below in that folder's repository, because that is the one
//     git pushes from. Any other option before push could change what git
//     reads (-c, --git-dir, --work-tree), so it is denied.
//   - <remote> is a remote's name, never a URL or a path: the check ranges
//     against the remote's tracking refs, which only a named remote has.
//   - <refspec> is HEAD:<branch> (or HEAD:refs/heads/<branch>), HEAD, a
//     branch name or a tag name. The check scans what HEAD adds, so the hook
//     confirms a branch or tag name is the checked-out commit.
//   - Every word of the push is plain (letters, digits and ._/:@-+=), so bash
//     runs exactly the words the guard read: nothing in them can expand. The
//     quoted -C folder above is the one exception, read by the same test.
//   - The push is the command's first part, or comes right after the M11 call
//     (node running a path that ends in pre-push-check.js), because a command
//     before it could change what is pushed after the check has run.
//   - Only an output filter may read its output through a pipe. A command
//     after ; && || or a newline runs once the push has finished, so it is not
//     limited, except that a second push is denied.
//
// Reading the text. The words come from tokenize in run-checks.js, the checks
// runner's hardened shell-word reader, loaded lazily so that a missing copy
// is the hook's error to handle. Three things are read first, none of which
// can hide a push:
//   - Claude Code's commit form, an option's value written as "$(cat <<'EOF'
//     ... EOF )", is read as plain text. The quoted delimiter means bash
//     expands nothing in the body and cat only prints it. It counts only when
//     the first line equal to the delimiter is followed directly by )", since
//     anything else there would run inside the $( ).
//   - A backslash-newline is removed, as bash removes it, so `git pu\` and
//     `sh` on the next line read as the push they are.
//   - $? and ${PIPESTATUS[N]} read as 0: they only ever expand to a number,
//     and Claude often ends a push with an echo of one.
//   These two rewrites stop at single quotes, inside which bash keeps all
//   three as written (review of #309), except in the unreadable-command
//   check below, which drops every backslash-newline.
// A command the tokenizer still refuses (here-documents, $( ), variables) is
// denied when one of its lines names git and then push (git stash push
// aside), and gets no answer otherwise. That check reads only what bash would
// run as shell commands, so three kinds of text are left out first:
//   - The body of a here-document fed to anything but a shell, eval or
//     source (cat > file, git commit -F -, python3 -): text or an inline
//     script. A body that is unquoted (<<EOF) keeps its lines holding $( or
//     a backtick, which bash still runs. A body that cat or tee writes to a
//     file which the same command then runs with a shell (bash run.sh,
//     ./run.sh) is read as commands after all; a data file (.md, .json and
//     the like) is never run.
//   - The inside of quotes: bash never runs single-quoted text, and runs
//     double-quoted text only through $( ) or a backtick. A quoted string a
//     shell's -c or eval receives as its script is kept, and so is a
//     double-quoted one holding $( or a backtick.
//   - Shell comments, so an apostrophe in one cannot open a quote.
// Openers and quotes are found by their spelling, a reading simpler than
// bash's; where the two differ, only a command written to hide a push gains.
//
// The hook, main(): Claude Code runs this file before every Bash command
// Claude makes, with the call as JSON on stdin. The guard prints one answer,
// or nothing, and exits 0; a crash or a hang is left to the hook entry's
// "onFailure": "block".
//   none  nothing printed: Claude Code's own permission flow runs unchanged.
//   deny  Claude Code cancels the command and shows Claude the reason.
//   ask   Claude Code shows the owner an approval prompt with the reason.
// For a scan, the hook works in the repository the input's cwd is in, or the
// one the push's -C folder is in, resolved against that cwd. It
// denies a branch or tag that is not the checked-out commit, then runs
// pre-push-check.js, found beside this file, for <remote> <branch-or-tag>.
// Exit 0: no answer, except that --no-verify and force pushes, and a remote
// that is a mirror or pushes somewhere other than it fetches from, are asked
// about. Exit 1: deny, with the report and the command the owner types with
// ! to send it anyway. Exit 2, a missing check, or a timeout: deny.
// In bypassPermissions and dontAsk modes no approval prompt is sure to reach
// the owner, so there an ask becomes a deny, and the owner can still push
// with !. When the guard itself fails, it denies a command that mentions
// push and lets any other through.
//
// Out of reach, by the owner's bar ("hard to skip, not impossible"): a push
// inside a script file Claude writes and runs, writes through GitHub's web
// API, disguised spellings inside text the tokenizer refuses, a shell alias
// or a git alias set in config that stands for push, and a fake script named
// pre-push-check.js run right before a push.

const { spawnSync } = require('child_process');
const fs = require('fs');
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

// The characters a pushed word may hold. Nothing here expands in bash.
const PLAIN_WORD = /^[A-Za-z0-9._\/:@+=-]+$/;
// A remote's name. A colon, an @ or a leading dot means a URL or a path.
const REMOTE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._\/-]*$/;
// A word that sets a variable for the command after it (FOO=1 git push).
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Programs that run a script given with -c, and eval: the script is read too.
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'fish', 'su', 'runuser', 'script']);
// Programs that run the command after them; git under one is not a standard push.
const WRAPPERS = new Set(['env', 'command', 'exec', 'builtin', 'nohup', 'nice', 'ionice', 'timeout', 'time',
  'stdbuf', 'setsid', 'sudo', 'doas', 'xargs', 'find', 'parallel', 'watch', 'flock', 'unbuffer', 'chronic',
  'caffeinate', 'strace', 'ltrace', 'chroot', 'nsenter', 'unshare', 'systemd-run']);
// Shell words that start a command and still run the git after them
// (if git push ...; then, ! git push, a loop's do, coproc).
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', 'coproc']);
// The programs that treat a following "git push" as text (issue 325, ledger
// F2): echo git push prints it, grep -r git push searches for it. Any other
// program in front of git push is read as running it, as a wrapper is: an
// unknown one used to be read as text, so it ran the push unseen.
const DATA_PROGRAMS = new Set(['echo', 'printf', 'print', ':', 'true', 'false', 'test', '[', 'cat', 'less', 'more',
  'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'sed', 'awk', 'man', 'info', 'help', 'which', 'type', 'whatis',
  'apropos', 'tldr', 'printenv', 'head', 'tail', 'wc', 'ls', 'stat', 'file', 'diff', 'jq']);
// What may read a push's output through a pipe.
const OUTPUT_FILTERS = new Set(['tail', 'head', 'grep', 'egrep', 'fgrep', 'cat', 'wc']);
// git's own options that take the next word as their value.
const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path',
  '--super-prefix', '--config-env', '--attr-source']);
const LONG_FLAGS = new Set(['--set-upstream', '--quiet', '--verbose', '--porcelain', '--progress']);
const UNSCANNABLE = new Set(['--delete', '--mirror', '--all', '--branches', '--tags', '--follow-tags', '--prune']);
// How deep a script inside a script inside a script is read.
const MAX_DEPTH = 3;
// What a commit-form message reads as: a plain word, never a git subcommand.
const MESSAGE_WORD = 'message-text';

const STANDARD_FORMS = '`git push -u <remote> HEAD:<branch>`, `git -C <folder> push -u <remote> HEAD:<branch>` for a push from another folder, or `git push <remote> <tag>` for a tag on the checked-out commit';
const UNREADABLE_HINT = 'If it is not a push, put the long text in a file and pass the file instead (for a commit message, `git commit -F <file>`).';
// The form a refused -C folder is retried in (#309): the path typed out, not
// a variable, inside single quotes when it holds a space.
const FOLDER_HINT = "Type the folder after -C as the path itself, inside single quotes when it holds a space: `git -C '/path/to/My Project' push origin HEAD:<branch>`.";
// A line that names git -C, in the text bash would run (quotes emptied).
const GIT_C_WORD = /(?:^|[\s;&|(`'"\/])git\s+-C(?=\s)/;
// What double quotes may not hold for a folder to be read as typed: bash
// expands $ and a backtick there, and a backslash (or the " it escapes) means
// the text was rewritten on the way in.
const DOUBLE_QUOTE_SPECIAL = /[$`\\"]/;
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;

let tokenizeFn = null;
function tokenizer() {
  if (tokenizeFn === null) tokenizeFn = require(path.join(__dirname, 'run-checks.js')).tokenize;
  if (typeof tokenizeFn !== 'function') throw new Error('run-checks.js beside the guard exports no tokenize');
  return tokenizeFn;
}

function denyReason(why, hint) {
  return 'push-guard blocked this push before it ran: ' + why + '. The pre-push check runs only on a push in a standard form, so push again on its own, from the folder that holds the commit, as ' +
    STANDARD_FORMS + '; an output filter after a pipe is fine (`| tail -4`).' + (hint ? ' ' + hint : '') +
    ' If the owner wants this exact command anyway, they can run it themselves with ! at the prompt.';
}
function unscannableReason(what) {
  return 'push-guard: the pre-push check cannot scan this push, because ' + what + '. Approve it only if you meant to push it this way; this approval is your "push anyway".';
}
function none(code) { return { decision: 'none', code: code, reason: null, push: null }; }
function scan(code, push) { return { decision: 'scan', code: code, reason: null, push: push }; }
function ask(code, reason, push) { return { decision: 'ask', code: code, reason: reason, push: push || null }; }
function deny(code, why, hint) { return { decision: 'deny', code: code, reason: denyReason(why, hint), push: null }; }

function base(word) { return word.split('/').pop(); }

// The end of the first line from `from` on that equals the here-document's
// delimiter (after leading tabs, for <<-), or -1 when no line does.
function delimiterLineEnd(text, from, delimiter, dashed) {
  let pos = from;
  for (;;) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? text.length : nl;
    const line = text.slice(pos, end);
    if ((dashed ? line.replace(/^\t+/, '') : line) === delimiter) return end;
    if (nl === -1) return -1;
    pos = nl + 1;
  }
}

// Claude Code's commit form, read as plain text (see the header).
function readMessageForms(text) {
  const opener = /(^|[\s;|&])(-m|--message|--body|--title|--notes)(\s+|=)"\$\(cat <<(-?)(['"])([A-Za-z_][A-Za-z0-9_]*)\5[ \t]*\n/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = opener.exec(text)) !== null) {
    const end = delimiterLineEnd(text, m.index + m[0].length, m[6], m[4] === '-');
    if (end === -1) continue;
    const close = /^\s*\)"/.exec(text.slice(end));
    if (!close) continue;
    out += text.slice(last, m.index) + m[1] + m[2] + m[3] + '"' + MESSAGE_WORD + '"';
    last = end + close[0].length;
    opener.lastIndex = last;
  }
  return out + text.slice(last);
}

// The three readings that come before the tokenizer (see the header).
function prepare(text) {
  return rewriteOutsideSingleQuotes(readMessageForms(text));
}

// Drops each backslash-newline and reads $? and ${PIPESTATUS[N]} as 0, but
// only where bash would: never inside single quotes, which keep all three as
// written. Rewriting them there let a folder named 'r$?' be scanned as r0
// while git pushed from r$? (review of #309, R2). Quotes are found by the
// tokenizer's own rules (a ' opens single quotes outside double quotes, a
// backslash escapes the next character), so this pass and the words it feeds
// agree on what is quoted. Shell comments are not special to either.
const PIPESTATUS = /^\$\{PIPESTATUS\[[0-9]+\]\}/;
function rewriteOutsideSingleQuotes(text) {
  let out = '';
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" && !inDouble) {
      const close = text.indexOf("'", i + 1);
      const end = close === -1 ? text.length : close + 1;
      out += text.slice(i, end);
      i = end - 1;
      continue;
    }
    if (c === '\\') {
      if (text[i + 1] === '\n') { i += 1; continue; }
      out += text.slice(i, i + 2);
      i += 1;
      continue;
    }
    if (c === '"') { inDouble = !inDouble; out += c; continue; }
    if (c === '$' && text[i + 1] === '?') { out += '0'; i += 1; continue; }
    const status = c === '$' ? PIPESTATUS.exec(text.slice(i, i + 32)) : null;
    if (status) { out += '0'; i += status[0].length - 1; continue; }
    out += c;
  }
  return out;
}

// A here-document opener: << (not a <<< here-string), an optional - that
// strips leading tabs, then the delimiter, quoted ('EOF', "EOF", \EOF) or bare.
const HEREDOC_OPENER = /(?<!<)<<(?!<)(-?)[ \t]*(?:(['"])([A-Za-z_][A-Za-z0-9_]*)\2|(\\?)([A-Za-z_][A-Za-z0-9_]*))/g;

// True when the command a here-document feeds runs its body as shell commands.
function feedsShell(prefix) {
  const piece = prefix.split(/;|&&|\|\||\||\(|\{|`/).pop();
  return piece.split(/\s+/).some(function (w) {
    const b = base(w);
    return SHELLS.has(b) || b === 'eval' || b === 'source' || b === '.';
  });
}

// The name of the file cat or tee writes a here-document's body to, or null.
function writtenFile(prefix) {
  const piece = prefix.split(/;|&&|\|\||\||\(|\{|`/).pop().trim();
  const words = piece.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  let target = null;
  if (base(words[0]) === 'cat') {
    const redirect = /(?:^|\s)>>?\s*([^\s<>]+)/.exec(piece);
    if (redirect) target = redirect[1];
  } else if (base(words[0]) === 'tee') {
    target = words.slice(1).filter(function (w) { return !w.startsWith('-') && !w.startsWith('<'); }).pop() || null;
  }
  return target === null ? null : (base(target.replace(/^["']+|["']+$/g, '')) || null);
}

// Files that are read, never run: a later mention of one is not a run.
const DATA_FILE = /\.(md|markdown|txt|json|jsonl|ya?ml|toml|ini|cfg|conf|csv|tsv|html?|css|xml|log|patch|diff)$/i;

// True when the text runs the named file with a shell: as a command
// (./run.sh, $D/run.sh, . run.sh) or as a shell's script (bash run.sh).
// A file run by node or python is an inline script, as python3 - is.
function runsLater(rest, file) {
  if (DATA_FILE.test(file)) return false;
  const f = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = '(?:^|[;&|\\n`]|\\$\\(|\\bthen\\b|\\bdo\\b)\\s*';
  const end = '(?=$|[\\s"\';&|)`])';
  return new RegExp(start + '(?:\\S*/)?' + f + end).test(rest) ||
    new RegExp(start + '\\.\\s+\\S*?' + f + end).test(rest) ||
    new RegExp('\\b(?:bash|sh|zsh|dash|ksh|ash|source)\\s+(?:-\\S+\\s+)*["\']?\\S*?' + f + end).test(rest);
}

// The text with the bodies of its data here-documents taken out (see the header).
function withoutDataBodies(text) {
  const lines = text.split('\n');
  const docs = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++];
    const opener = new RegExp(HEREDOC_OPENER.source, 'g');
    let m;
    while ((m = opener.exec(line)) !== null) {
      const prefix = line.slice(0, m.index);
      const quoted = m[2] !== undefined || m[4] === '\\';
      const delimiter = m[3] !== undefined ? m[3] : m[5];
      const from = i;
      while (i < lines.length) {
        const body = lines[i++];
        if ((m[1] === '-' ? body.replace(/^\t+/, '') : body) === delimiter) break;
      }
      docs.push({ from: from, to: i - 1, quoted: quoted, shell: feedsShell(prefix), file: writtenFile(prefix) });
    }
  }
  const drop = new Set();
  for (const d of docs) {
    if (d.shell || (d.file && runsLater(lines.slice(d.to + 1).join('\n'), d.file))) continue;
    for (let k = d.from; k <= d.to; k++) {
      if (!d.quoted && k < d.to && /\$\(|`/.test(lines[k])) continue;
      drop.add(k);
    }
  }
  return lines.filter(function (line, k) { return !drop.has(k); }).join('\n');
}

// True when the quoted string that starts right after `before` is a script
// that a shell's -c (sh -c, bash -lc, sudo bash -c) or eval receives.
function receivesScript(before) {
  const tail = before.slice(-80);
  return /(?:^|[\s;&|(`])(?:\S*\/)?(?:sh|bash|zsh|dash|ksh|ash|fish|su|runuser|script)(?:\s+-\S+)*\s+-[A-Za-z]*c[A-Za-z]*\s+$/.test(tail) ||
    /(?:^|[\s;&|(`])eval\s+$/.test(tail);
}

// The text with the inside of its quotes and its shell comments left out
// (see the header).
function withoutQuotedText(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') { out += text.slice(i, i + 2); i += 2; continue; }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(text[i - 1]))) {
      const nl = text.indexOf('\n', i);
      i = nl === -1 ? text.length : nl;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += (c === '"' && text[j] === '\\') ? 2 : 1;
      const inner = text.slice(i + 1, j);
      const keep = (c === '"' && /\$\(|`/.test(inner)) || receivesScript(out);
      out += keep ? c + inner + c : c + c;
      i = j + 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

// The lines of a command the tokenizer refused that bash would run as commands.
function shellText(text) { return withoutQuotedText(withoutDataBodies(text)); }

// True when a line names git and then push as words, or git-push.
const GIT_WORD = /(?:^|[\s'"\/;|&(`])git(?=$|[\s'";|&)`])/;
const PUSH_WORD = /(?:^|[\s'";|&(`])push(?=$|[\s'";|&)`])/;
const GIT_PUSH_WORD = /(?:^|[\s'"\/;|&(`])git-push(?=$|[\s'";|&)`])/;
function namesGitPush(text) {
  return text.split('\n').some(function (line) {
    if (GIT_PUSH_WORD.test(line)) return true;
    const g = GIT_WORD.exec(line);
    if (g === null) return false;
    const rest = line.slice(g.index + g[0].length);
    const push = new RegExp(PUSH_WORD.source, 'g');
    let m;
    while ((m = push.exec(rest)) !== null) {
      // git stash push stores work locally; it is not a push to a remote.
      if (!/(?:^|\s)stash\s+$/.test(rest.slice(0, m.index + m[0].length - 'push'.length))) return true;
    }
    return false;
  });
}

// The M11 call that may come right before a push: node running the check.
function isCheckCall(words) {
  return words.length >= 2 && words[0] === 'node' && /(^|\/)pre-push-check\.js$/.test(words[1]) &&
    words.slice(2).every(function (w) { return PLAIN_WORD.test(w); });
}

function isOutputFilter(words) {
  if (!words || words.length === 0) return false;
  if (OUTPUT_FILTERS.has(words[0])) return true;
  return words[0] === 'sed' &&
    words.some(function (w) { return /^-[A-Za-z]*n[A-Za-z]*$/.test(w); }) &&
    !words.some(function (w) { return /^-[A-Za-z]*i/.test(w) || w.startsWith('--in-place'); });
}

// Who runs the git at words[g]: git itself, git from a path, shell keywords
// only, a wrapper (or a variable prefix) that runs it, or nobody (echo git
// push is text).
function runnerOf(words, g) {
  if (g === 0) return words[0] === 'git' ? 'git' : 'path';
  if (words.slice(0, g).every(function (w) { return KEYWORDS.has(w); })) return 'keyword';
  // The program is the first word after any shell words (if echo git push).
  let j = 0;
  while (j < g && KEYWORDS.has(words[j])) j++;
  if (ASSIGNMENT.test(words[j]) || WRAPPERS.has(base(words[j]))) return 'wrapper';
  return DATA_PROGRAMS.has(base(words[j])) ? 'data' : 'wrapper';
}

// Host commands that push the branch themselves (issue 325, ledger F2): gh
// repo create --push, and glab mr create with --fill (which turns --push on)
// or --push. Both are on the seed's no-ask list, and neither holds a git push
// for the guard to read. Text that only names them (echo, a quoted body) is
// not a run of them.
const HOST_PUSH_HINT = 'Create it without --push or --fill, then send the branch with git push, which the guard scans.';
// glab reads a cluster of short switches letter by letter (-fy is --fill
// --yes) until a letter that takes a value, which takes the rest of the word
// (-tfoo is the title foo), and --fill=true as --fill (review of issue 325).
const GLAB_VALUE_SHORTS = 'abdilmstRH';
function glabFills(w) {
  if (w === '--fill' || (/^--fill=/.test(w) && w !== '--fill=false')) return true;
  if (!/^-[A-Za-z]+$/.test(w)) return false;
  for (const ch of w.slice(1)) {
    if (ch === 'f') return true;
    if (GLAB_VALUE_SHORTS.indexOf(ch) !== -1) return false;
  }
  return false;
}
function hostPush(words) {
  for (let k = 0; k + 2 < words.length; k++) {
    const name = base(words[k]);
    if (name !== 'gh' && name !== 'glab') continue;
    if (k > 0 && runnerOf(words, k) === 'data') continue;
    const rest = words.slice(k + 3);
    const pushes = (w) => w === '--push' || (/^--push=/.test(w) && w !== '--push=false');
    if (name === 'gh' && words[k + 1] === 'repo' && words[k + 2] === 'create' && rest.some(pushes)) {
      return deny('host-push', 'gh repo create --push sends the branch itself, past the scan', HOST_PUSH_HINT);
    }
    if (name === 'glab' && words[k + 1] === 'mr' && words[k + 2] === 'create' && rest.some((w) => pushes(w) || glabFills(w))) {
      return deny('host-push', 'glab mr create --fill or --push sends the branch itself, past the scan', HOST_PUSH_HINT);
    }
  }
  return null;
}

// A git command that runs other commands, or pushes on its own (issue 325,
// ledger F2): git submodule foreach, git rebase --exec (-x) and git bisect
// run start the command they are given, git difftool -x (--extcmd) runs its
// command for each changed file and git filter-branch runs its filters for
// each commit (review of issue 325), and git subtree push sends a split
// branch to a remote. A push inside any of them is refused, read the way a
// shell's -c script is.
const RUNS_PUSH_HINT = 'Run the push as its own command, git push, which the guard scans.';
const FILTER_BRANCH_FILTERS = ['--env-filter', '--tree-filter', '--index-filter', '--parent-filter', '--msg-filter', '--commit-filter', '--tag-name-filter'];
// The script an option hands to git: `<flag> <script>`, `<long>=<script>`, or
// for a short flag the rest of its word (-x'git push').
function optionScripts(rest, longs, short) {
  const out = [];
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i];
    if (longs.indexOf(w) !== -1 || w === short) out.push(rest[i + 1] || '');
    else if (longs.some((l) => w.startsWith(l + '='))) out.push(w.slice(w.indexOf('=') + 1));
    else if (short && w.startsWith(short) && w.length > short.length && !w.startsWith('--')) out.push(w.slice(short.length));
  }
  return out;
}
function innerPush(sub, rest, level) {
  const runsPush = (script) => level >= MAX_DEPTH ? namesGitPush(shellText(script)) : classify(script, level + 1).decision !== 'none';
  if (sub === 'subtree' && rest[0] === 'push') {
    return deny('runs-push', 'git subtree push sends a split branch to a remote, past the scan', 'Split it with git subtree split, then push that branch with git push, which the guard scans.');
  }
  if (sub === 'submodule' && rest.indexOf('foreach') !== -1) {
    const script = rest.slice(rest.indexOf('foreach') + 1).filter((w) => w !== '--recursive' && w !== '-q' && w !== '--quiet').join(' ');
    if (runsPush(script)) return deny('runs-push', 'git submodule foreach runs a push in each submodule, where the guard cannot check it', RUNS_PUSH_HINT);
  }
  if (sub === 'rebase' && optionScripts(rest, ['--exec'], '-x').some(runsPush)) {
    return deny('runs-push', 'git rebase --exec runs a push after each commit, where the guard cannot check it', RUNS_PUSH_HINT);
  }
  if (sub === 'difftool' && optionScripts(rest, ['--extcmd'], '-x').some(runsPush)) {
    return deny('runs-push', 'git difftool -x runs a push for each changed file, where the guard cannot check it', RUNS_PUSH_HINT);
  }
  if (sub === 'filter-branch' && optionScripts(rest, FILTER_BRANCH_FILTERS, null).some(runsPush)) {
    return deny('runs-push', 'git filter-branch runs a push in a filter for each commit, where the guard cannot check it', RUNS_PUSH_HINT);
  }
  if (sub === 'bisect' && rest[0] === 'run' && runsPush(rest.slice(1).join(' '))) {
    return deny('runs-push', 'git bisect run runs a push at each step, where the guard cannot check it', RUNS_PUSH_HINT);
  }
  return null;
}

// True when the folder after -C is read exactly as git will get it: a plain
// word, or one whole quoted span that expands nothing (see the header, #309).
// `m` is the word's tokenizer meta; its `whole` is true only when the word was
// a single quoted span from its first character to its last.
function readableFolder(word, m) {
  if (PLAIN_WORD.test(word)) return true;
  if (!m || !m.whole || word === '' || word.startsWith('-') || CONTROL_CHAR.test(word)) return false;
  return m.quote === "'" || (m.quote === '"' && !DOUBLE_QUOTE_SPECIAL.test(word));
}

// One segment: null when it does not push, { deny } when it pushes in a shape
// the guard refuses, { standard: true } when it may be a standard push, with
// `folder` set when the push names its folder with -C (#284). `meta` is the
// tokenizer's per-word meta for the segment, read for the -C folder.
function segmentPush(words, level, meta) {
  for (let k = 0; k < words.length; k++) {
    const name = base(words[k]);
    let script = null;
    if (name === 'eval') script = words.slice(k + 1).join(' ');
    else if (SHELLS.has(name)) {
      for (let c = k + 1; c < words.length - 1; c++) {
        if (/^-[A-Za-z]*c[A-Za-z]*$/.test(words[c])) { script = words[c + 1]; break; }
      }
    }
    if (script === null) continue;
    const pushes = level >= MAX_DEPTH ? namesGitPush(shellText(script)) : classify(script, level + 1).decision !== 'none';
    if (pushes) return { deny: deny('shell', 'the push runs inside ' + name + ', where the guard cannot check it') };
  }
  const host = hostPush(words);
  if (host) return { deny: host };
  let g = -1;
  for (let k = 0; k < words.length; k++) {
    const name = base(words[k]);
    if (name === 'git' || name === 'git-push') { g = k; break; }
  }
  if (g === -1) return null;
  const runner = runnerOf(words, g);
  if (runner === 'data') return null;
  if (base(words[g]) === 'git-push') return { deny: deny('git-path', 'it runs git-push directly instead of git push') };
  let k = g + 1;
  const options = [];
  while (k < words.length && words[k].startsWith('-')) {
    options.push(words[k]);
    if (GIT_OPTIONS_WITH_VALUE.has(words[k]) && k + 1 < words.length) { options.push(words[k + 1]); k += 2; } else k += 1;
  }
  if (words[k] !== 'push') {
    const definesAlias = options.some(function (o, i) {
      return (o === '-c' || o === '--config-env') && /^alias\./i.test(options[i + 1] || '');
    });
    if (definesAlias) return { deny: deny('options', 'it defines a git alias with -c, which could stand for push') };
    const inner = innerPush(words[k], words.slice(k + 1), level);
    return inner ? { deny: inner } : null;
  }
  if (runner === 'wrapper') return { deny: deny('wrapper', 'git runs under ' + words[0] + ', which the guard cannot see through') };
  if (runner === 'keyword') {
    return { deny: deny('keyword', 'the push follows the shell word ' + words.slice(0, g).join(' ') + ', so it is not a plain push; check its result in a separate command') };
  }
  if (runner === 'path') return { deny: deny('git-path', 'it runs git from a path (' + words[g] + ')') };
  if (options.length === 2 && options[0] === '-C') {
    // The folder is the word right after -C, which comes right after git.
    if (!readableFolder(options[1], meta && meta[g + 2])) {
      return { deny: deny('plain', 'its folder ' + JSON.stringify(options[1]) + ' holds characters the guard does not read as plain text', FOLDER_HINT) };
    }
    return { standard: true, folder: options[1] };
  }
  if (options.length) return { deny: deny('options', 'git options come before push (' + options.join(' ') + ')') };
  return { standard: true };
}

// The words of a push at the front of its segment: git push ...
function standardPush(words) {
  const odd = words.find(function (w) { return !PLAIN_WORD.test(w); });
  if (odd !== undefined) return deny('plain', 'the word ' + JSON.stringify(odd) + ' holds characters the guard does not read as plain text');
  const seen = { dryRun: false, noVerify: false, force: false, unscannable: [] };
  const positional = [];
  for (const w of words.slice(2)) {
    if (w.startsWith('--')) {
      if (LONG_FLAGS.has(w)) continue;
      if (w === '--dry-run') { seen.dryRun = true; continue; }
      if (w === '--no-verify') { seen.noVerify = true; continue; }
      if (w === '--force' || w.split('=')[0] === '--force-with-lease' || w === '--force-if-includes') { seen.force = true; continue; }
      if (UNSCANNABLE.has(w)) { seen.unscannable.push(w); continue; }
      return deny('flag', 'it uses ' + w + ', which the guard does not check');
    }
    if (w.startsWith('-') && w.length > 1) {
      for (const c of w.slice(1)) {
        if (c === 'u' || c === 'q' || c === 'v') continue;
        if (c === 'n') { seen.dryRun = true; continue; }
        if (c === 'f') { seen.force = true; continue; }
        if (c === 'd') { seen.unscannable.push('-d'); continue; }
        return deny('flag', 'it uses -' + c + ', which the guard does not check');
      }
      continue;
    }
    positional.push(w);
  }
  if (seen.dryRun) return none('dry-run');
  const remote = positional[0];
  if (remote === undefined) return deny('no-destination', 'it names no remote and no destination, so what git would push depends on settings the check cannot see');
  if (!REMOTE_NAME.test(remote) || remote.includes('//') || remote.includes('..')) {
    return deny('remote', 'its remote ' + JSON.stringify(remote) + ' is not the name of a remote, and a URL or a path cannot be checked');
  }
  if (seen.unscannable.length) {
    const sends = seen.unscannable.some(function (f) { return f !== '--delete' && f !== '-d'; });
    return ask('unscannable', unscannableReason('it uses ' + seen.unscannable.join(' ')), { remote: remote, words: words, sendsCommits: sends });
  }
  const refspecs = positional.slice(1);
  if (refspecs.length === 0) return deny('no-destination', 'it names no destination, so what git would push depends on settings the check cannot see');
  if (refspecs.length > 1) return deny('refspec', 'it names more than one destination, and the check covers one at a time');
  let spec = refspecs[0];
  if (spec.startsWith('+')) { seen.force = true; spec = spec.slice(1); }
  if (spec.startsWith(':')) return ask('unscannable', unscannableReason('it deletes ' + spec.slice(1) + ' on ' + remote));
  const colon = spec.indexOf(':');
  const src = colon === -1 ? spec : spec.slice(0, colon);
  let dst = colon === -1 ? null : spec.slice(colon + 1);
  if (dst !== null) {
    if (src !== 'HEAD') return deny('refspec', 'it pushes ' + src + ' rather than the checked-out commit, and the check scans what HEAD adds');
    if (dst.startsWith('refs/heads/')) dst = dst.slice('refs/heads/'.length);
    if (dst === '' || dst.startsWith('refs/') || dst.startsWith('-') || dst.includes(':')) {
      return deny('refspec', 'its destination ' + JSON.stringify(spec) + ' is not a branch name');
    }
  } else if (src !== 'HEAD' && (src === '' || src.startsWith('refs/') || src.startsWith('-'))) {
    return deny('refspec', 'it pushes ' + JSON.stringify(src) + ', which is not a branch or tag name');
  }
  const push = { remote: remote, refspec: refspecs[0], src: src, dst: dst, askAlways: seen.noVerify || seen.force, noVerify: seen.noVerify, force: seen.force, words: words };
  if (seen.noVerify) return scan('no-verify', push);
  if (seen.force) return scan('force', push);
  return scan('standard', push);
}

// The reader: one Bash command's text, the decision for it (see the header).
function classify(command, depth) {
  if (typeof command !== 'string') throw new TypeError('classify takes the command text');
  const level = depth || 0;
  const text = prepare(command);
  const read = tokenizer()(text);
  if (read.error) {
    // Every backslash-newline is dropped here, quoted or not: a script given
    // to sh -c inside single quotes runs it as a line join, and reading more
    // pushes here only denies more.
    const shell = shellText(text.replace(/\\\n/g, ''));
    if (!namesGitPush(shell)) return none('not-a-push');
    // A -C folder the tokenizer refused (a variable, $( ), a brace) is
    // retried as the path typed out, so the hint names that form first.
    const hint = GIT_C_WORD.test(shell) ? FOLDER_HINT + ' ' + UNREADABLE_HINT : UNREADABLE_HINT;
    return deny('unreadable', 'it could not be read (' + read.error.replace(/^refused: /, '') + ') and a line of it names git and then push', hint);
  }
  const segs = read.segments;
  const ops = read.operators;
  const found = [];
  for (let i = 0; i < segs.length; i++) {
    const hit = segmentPush(segs[i], level, read.meta[i]);
    if (hit) found.push(Object.assign({ index: i }, hit));
  }
  if (found.length === 0) return none('not-a-push');
  if (found.length > 1) return deny('two-pushes', 'it holds more than one push, and the check covers one destination at a time');
  if (found[0].deny) return found[0].deny;
  const p = found[0].index;
  if (p > 0 && !(p === 1 && isCheckCall(segs[0]) && (ops[0] === '&&' || ops[0] === ';' || ops[0] === '\n'))) {
    return deny('not-first', 'the push is not the first command in it, and a command before the push could change what it sends after the check has run');
  }
  for (let j = p; ops[j] === '|'; j++) {
    if (!isOutputFilter(segs[j + 1])) {
      return deny('pipe', 'its output goes through a pipe into ' + segs[j + 1][0] + ', which is not an output filter (tail, head, grep, cat, wc or sed -n)');
    }
  }
  if (read.meta[p].some(function (m) { return m.input; })) return deny('plain', 'it reads its input from a file');
  const folder = found[0].folder;
  if (folder === undefined) return standardPush(segs[p]);
  // A push that names its folder is read without -C <folder>, so every rule
  // below applies to it unchanged and push.words is the push alone, which
  // the push-anyway hint puts after its own -C <repository>.
  const verdict = standardPush([segs[p][0]].concat(segs[p].slice(3)));
  if (verdict.push) verdict.push.folder = folder;
  return verdict;
}

// --- the hook ----------------------------------------------------------------

// The scan's time limit, inside the hook entry's own 120 s.
const SCAN_TIMEOUT_MS = 100000;
const GIT_TIMEOUT_MS = 15000;
// The most of a scan report one reason carries.
const MAX_REPORT = 2400;
// Modes in which no approval prompt is sure to reach the owner.
const NO_PROMPT_MODES = new Set(['bypassPermissions', 'dontAsk']);

function answer(decision, reason) {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } };
}
// An ask, or a deny that says why in a mode with no sure prompt.
function askAnswer(call, reason) {
  if (!NO_PROMPT_MODES.has(call.permission_mode)) return answer('ask', reason);
  return answer('deny', reason + ' This session runs in ' + call.permission_mode + ' mode, where no approval prompt is sure to reach the owner, so push-guard blocked the push instead of asking. The owner can push it themselves with ! at the prompt.');
}
function scanErrorReason(text) {
  return 'push-guard blocked this push: the pre-push check could not check it (' + text + '). Fix what it names, then push again. If the owner wants this push anyway, they can run it themselves with ! at the prompt.';
}
// A flagged push is blocked, not asked: in the live check (#260) both
// fake-key prompts got a Yes the owner does not remember giving, and a leaked
// secret cannot be taken back. The owner sends one anyway by typing the push
// with !, so the reason names that exact command: the push's own words, flags
// included, with the repository's folder, since a ! command runs wherever the
// session's shell is.
function hitReason(report, notes, push, repo, own) {
  const shown = report.length > MAX_REPORT ? report.slice(0, MAX_REPORT) + '\n[... cut here; run the pre-push check by hand to see the rest]' : report;
  const folder = PLAIN_WORD.test(repo) ? repo : "'" + repo.split("'").join("'\\''") + "'";
  return 'push-guard blocked this push: the pre-push check flagged it' + (notes.length ? ', and ' + notes.join(', and ') : '') +
    '. Do not push it in another form. Show the owner the report below. If the owner wants it pushed anyway, the owner types it with ! at the prompt, which the guard does not see: `! git -C ' +
    folder + ' ' + push.words.slice(1).join(' ') + '`.' +
    (own === null ? '' : ' This repository also has its own pre-push hook (' + own + '), which checks that push too; if it blocks the same hit, the owner adds --no-verify.') +
    '\n\n' + shown;
}
function failReason(e) {
  const what = String((e && e.message) || e).split('\n')[0].slice(0, 300);
  return 'push-guard blocked this command: the guard failed (' + what + ') and the command mentions push, so it was not let through unchecked. ' +
    'If it is not a push, run it without the word push (put long text in a file); if it is, the owner can run it themselves with ! at the prompt.';
}

// git in the push's repository: its output, or null when it fails.
function git(cwd, args) {
  const r = spawnProgram('git', args, { cwd: cwd, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout : null;
}
function commitOf(top, rev) {
  const out = git(top, ['rev-parse', '--verify', '-q', rev + '^{commit}']);
  return out === null ? null : out.trim();
}
function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch (e) { return false; }
}

// A remote the scan cannot judge: missing ({ deny }), or a mirror or one that
// pushes somewhere other than it fetches from ({ ask }). Null when it is fine.
function remoteProblem(top, remote) {
  const names = git(top, ['remote']);
  if (names === null || names.split('\n').indexOf(remote) === -1) return { deny: 'this repository has no remote named ' + remote };
  if ((git(top, ['config', '--bool', '--get', 'remote.' + remote + '.mirror']) || '').trim() === 'true') {
    return { ask: 'the remote ' + remote + ' is set up as a mirror, so a push to it sends every branch and tag' };
  }
  const fetchUrls = git(top, ['remote', 'get-url', '--all', remote]);
  const pushUrls = git(top, ['remote', 'get-url', '--push', '--all', remote]);
  if (fetchUrls === null || pushUrls === null) return { deny: 'git could not read where the remote ' + remote + ' points' };
  if (fetchUrls.trim() !== pushUrls.trim()) {
    return { ask: 'the push address of the remote ' + remote + ' differs from its fetch address, so the check would compare with one place while the push goes to another' };
  }
  return null;
}

// The branch or tag name the scan runs for ({ name }), or { deny } when the
// push does not send the checked-out commit: the scan covers what HEAD adds.
function destination(top, push) {
  const head = commitOf(top, 'HEAD');
  if (head === null) return { deny: 'this repository has no checked-out commit' };
  if (push.src === 'HEAD') {
    if (push.dst !== null) return { name: push.dst };
    const current = git(top, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    if (current === null) return { deny: 'HEAD is detached, so `git push ' + push.remote + ' HEAD` names no branch' };
    return { name: current.trim() };
  }
  const branch = commitOf(top, 'refs/heads/' + push.src);
  const tag = commitOf(top, 'refs/tags/' + push.src);
  if (branch === null && tag === null) return { deny: push.src + ' is neither a branch nor a tag in this repository' };
  for (const [kind, sha] of [['branch', branch], ['tag', tag]]) {
    if (sha !== null && sha !== head) {
      return { deny: 'the ' + kind + ' ' + push.src + ' is on ' + sha.slice(0, 12) + ', not the checked-out commit ' + head.slice(0, 12) + ', and the check scans what the checked-out commit adds' };
    }
  }
  return { name: push.src };
}

// The repository's own pre-push hook, which --no-verify skips too: its path
// as git reports it (core.hooksPath honored), or null when there is none.
function ownPrePushHook(top) {
  const out = git(top, ['rev-parse', '--git-path', 'hooks/pre-push']);
  if (out === null) return null;
  const hookPath = out.trim();
  try { fs.accessSync(path.resolve(top, hookPath), fs.constants.X_OK); return hookPath; } catch (e) { return null; }
}

// Why a push goes to the owner even when the scan finds nothing.
function alwaysAskNotes(top, push) {
  const notes = [];
  if (push.noVerify) {
    const own = ownPrePushHook(top);
    notes.push('it uses --no-verify, the usual way to push past a check' +
      (own === null ? '' : ", which also skips this repository's own pre-push hook (" + own + ')'));
  }
  if (push.force) notes.push('it is a force push, which can replace commits already on ' + push.remote);
  return notes;
}

// pre-push-check.js from beside this file, for <remote> <name>:
// { status: 'clean' | 'hit' | 'error', text }.
function runScan(top, remote, name) {
  const scanner = path.join(__dirname, 'pre-push-check.js');
  if (!fs.existsSync(scanner)) return { status: 'error', text: 'the check is missing: there is no ' + scanner };
  const r = spawnSync(process.execPath, [scanner, remote, name], { cwd: top, encoding: 'utf8', timeout: SCAN_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status === 0) return { status: 'clean', text: '' };
  if (r.status === 1) return { status: 'hit', text: (r.stdout || '').trim() };
  if (r.error && r.error.code === 'ETIMEDOUT') return { status: 'error', text: 'it did not finish within ' + SCAN_TIMEOUT_MS / 1000 + ' s' };
  const said = (r.stderr || '').split('\n')
    .filter(function (l) { return /^pre-push-check: /.test(l) && !/^pre-push-check: (falling back|scanned) /.test(l); })
    .map(function (l) { return l.slice('pre-push-check: '.length); }).join(' ');
  return { status: 'error', text: said || 'it exited ' + (r.status === null ? 'on ' + r.signal : r.status) };
}

// The folder git pushes from: the input's cwd, or the push's -C folder
// resolved against it the way git resolves it (#284). { dir } or { deny }.
// git -C changes folder the way the system does: a link is followed first,
// and a later .. climbs from wherever it points. path.resolve tidies lnk/..
// away as plain text and names the folder the push started in, so the guard
// would scan one repository while git pushes another (review of #284). The
// system resolves the folder as typed instead.
function pushFolder(call, push) {
  if (typeof call.cwd !== 'string' || !isDirectory(call.cwd)) {
    return { deny: 'the hook input names no folder that exists, so the guard cannot tell which repository the push is from' };
  }
  if (!push || push.folder === undefined) return { dir: call.cwd };
  const typed = path.isAbsolute(push.folder) ? push.folder : call.cwd + path.sep + push.folder;
  let dir = null;
  try { dir = fs.realpathSync.native(typed); } catch (e) { dir = null; }
  if (dir === null || !isDirectory(dir)) return { deny: 'the folder ' + push.folder + ' that the push names with -C does not exist' };
  return { dir: dir };
}

// The answer for a standard push: scan it in the repository it runs in.
function scanAnswer(call, push) {
  const where = pushFolder(call, push);
  if (where.deny) return answer('deny', denyReason(where.deny));
  const top = git(where.dir, ['rev-parse', '--show-toplevel']);
  if (top === null) return answer('deny', denyReason(where.dir + ' is not inside a git repository'));
  const repo = top.trim();
  const remote = remoteProblem(repo, push.remote);
  if (remote !== null && remote.deny) return answer('deny', denyReason(remote.deny));
  const dest = destination(repo, push);
  if (dest.deny) return answer('deny', denyReason(dest.deny));
  const scanned = runScan(repo, push.remote, dest.name);
  if (scanned.status === 'error') return answer('deny', scanErrorReason(scanned.text));
  const notes = alwaysAskNotes(repo, push);
  if (scanned.status === 'hit') return answer('deny', hitReason(scanned.text, notes, push, repo, ownPrePushHook(repo)));
  // A mirror, or a push address that differs: scanned all the same, then asked.
  if (remote !== null) return askAnswer(call, unscannableReason(remote.ask));
  if (notes.length) {
    return askAnswer(call, 'push-guard: the pre-push check found nothing in this push, but ' + notes.join(', and ') +
      '. Approve it only if you meant to push it this way; this approval is your "push anyway".');
  }
  return null;
}

// An unscannable push that can send commits (--all, --mirror, --tags...):
// what the checked-out branch adds is scanned first, and a hit blocks, so a
// flagged push cannot go out in this shape on one stray Yes. When that scan
// cannot run (no branch checked out, no such remote, not a repository), the
// owner is asked as before.
function unscannableAnswer(call, verdict) {
  const push = verdict.push;
  const where = pushFolder(call, push);
  const top = where.dir ? git(where.dir, ['rev-parse', '--show-toplevel']) : null;
  if (top !== null) {
    const repo = top.trim();
    const branch = git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    const remotes = git(repo, ['remote']);
    if (branch !== null && remotes !== null && remotes.split('\n').indexOf(push.remote) !== -1) {
      const scanned = runScan(repo, push.remote, branch.trim());
      if (scanned.status === 'hit') return answer('deny', hitReason(scanned.text, [], push, repo, ownPrePushHook(repo)));
    }
  }
  return askAnswer(call, verdict.reason);
}

// The answer for one Bash call, or null for none.
function respond(call, command) {
  const verdict = classify(command);
  if (verdict.decision === 'none') return null;
  if (verdict.decision === 'deny') return answer('deny', verdict.reason);
  if (verdict.decision === 'ask') return verdict.push && verdict.push.sendsCommits ? unscannableAnswer(call, verdict) : askAnswer(call, verdict.reason);
  return scanAnswer(call, verdict.push);
}

// A push in a PowerShell command: git, any options, then push; or a host
// command that pushes on its own. Backticks are taken out and a quoted word
// is read without its quotes, since PowerShell runs & 'git' "push" and
// g`it push all the same, while a quoted value that holds a space stays one
// word ('C:\my folder', a commit message), as PowerShell reads it (review of
// issue 325). A glab short switch cluster holding f is --fill.
const POWERSHELL_PUSH = /\bgit(?:\.exe)?(?:\s+-\S+(?:\s+\S+)?)*\s+push\b|\bgh(?:\.exe)?\s+repo\s+create\b[^\n]*--push\b(?!=false)|\bglab(?:\.exe)?\s+mr\s+create\b[^\n]*(?:--fill\b(?!=false)|--push\b(?!=false)|\s-[A-Za-z]*f)/i;
const powershellPush = (command) => POWERSHELL_PUSH.test(command.replace(/`/g, '')
  .replace(/(['"])([^'"]*)\1/g, (m, q, body) => (/\s/.test(body) ? 'QUOTED' : body)).replace(/['"]/g, ''));

// The hook's entry: read the call, print the answer. A failure is judged by
// the command once it is known, by the raw input before that.
function main() {
  let judged = '';
  let result = null;
  try {
    const raw = fs.readFileSync(0, 'utf8');
    judged = raw;
    let call;
    try { call = JSON.parse(raw); } catch (e) { throw new Error('its input is not the JSON Claude Code sends'); }
    if (call === null || typeof call !== 'object' || typeof call.tool_name !== 'string') throw new Error('its input is not a tool call');
    // Since issue 325 (ledger F3) the hook also sees the Monitor tool, whose
    // command runs in the same shell as Bash's and is read the same way (a
    // Monitor call that opens a web socket runs no command), and the
    // PowerShell tool, whose syntax the guard does not read: a push there is
    // refused with the advice to push from the shell tool.
    const command = call.tool_input && call.tool_input.command;
    if (call.tool_name === 'Bash') {
      if (typeof command !== 'string') throw new Error('the Bash call carries no command');
      judged = command;
      result = respond(call, command);
    } else if (call.tool_name === 'Monitor' && typeof command === 'string') {
      judged = command;
      result = respond(call, command);
    } else if (call.tool_name === 'PowerShell' && typeof command === 'string') {
      judged = command;
      if (powershellPush(command)) {
        result = answer('deny', denyReason('it runs in the PowerShell tool, whose commands the guard does not read', 'Push from the shell tool instead, where the guard reads the push and scans it.'));
      }
    }
  } catch (e) {
    result = /push/i.test(judged) ? answer('deny', failReason(e)) : null;
  }
  if (result !== null) process.stdout.write(JSON.stringify(result) + '\n');
}

if (require.main === module) main();

module.exports = { classify: classify, namesGitPush: namesGitPush, prepare: prepare };
