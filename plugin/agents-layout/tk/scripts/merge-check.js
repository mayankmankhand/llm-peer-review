#!/usr/bin/env node
'use strict';
// merge-check.js - the lost-work checks behind /merge (issue #232, rule M16).
//
// Several worktree branches open at once are each blind to what lands on main
// after they were cut. A conflict fix made while landing one of them can drop
// work it never saw, or drop its own work, and a squash or a rebase hides the
// fix from history. This script decides both from git alone, so the verdict is
// the machine's and the plain line it prints is the evidence:
//
//   rule 1  a line another landing added to main after this branch's cut point,
//           which this landing removes. The branch never saw that line, so
//           removing it is an accident of conflict fixing, or a choice someone
//           has to state.
//   rule 2  a line this branch itself added that does not make it into the
//           landing. Copies are counted per file: against git's own merge of
//           main and the branch (`git merge-tree`) where the file merges
//           cleanly, so a line both sides added identically (which git keeps
//           once) is not flagged; by main's copies plus the branch's minus the
//           common ancestor's where it conflicts, so a dropped `}` is caught
//           even when another `}` is still there.
//   cut     the branch's cut point is not on main: it was cut from another
//           branch, so landing it would land that branch's commits too.
//
// The cut point is the commit the branch was cut from. It is RECORDED when the
// branch is made or named (--record-cut), never worked out at landing time:
// once a branch has been updated from main, or rebased, git's merge-base has
// moved past every line the branch never saw, and rule 1 would see nothing.
// That is measured, not assumed: in the #232 replays merge-base missed every
// loss after a squash or a rebase. The rules this file implements (the lookup
// order, what counts as a landing, the PR and commit-message formats, where a
// changelog block goes) are written down once, in
// .claude/skills/shared/merge-rules.md.
//
// Modes, exactly one per call:
//   --record-cut [<branch>]       record branch.<name>.tkCut when it is absent
//                                 (from the branch log, else merge-base) and print it
//   --cut <branch> [--pr <N> | --pr-body <file>]
//                                 the branch's cut point and where it came from
//   --pr <N>                      read PR <N> through gh or glab; print its parts,
//                                 and `ref`, GitLab's full reference (null on gh)
//   --pr-body <file|->            print the parts of a PR body (raw text, or the
//                                 JSON gh or glab prints)
//   --landing --before <sha> --after <sha> --cut <sha> --tip <sha> [--kept <file>]
//                                 rules 1, 2 and cut for one landing: main before
//                                 it, the result (main after it, or the updated
//                                 branch about to land), the cut point, and the
//                                 branch's own tip before any update from main;
//                                 also lists `deleted` (files the landing removes
//                                 from main) and `untracked` (those the result's
//                                 own .gitignore files ignore), never as flags
//   --since <ref>                 the same checks for every landing on main's
//                                 first-parent line after <ref>
//   --decisions --cut <sha> --tip <sha> --out <file> [--pr <N> | --pr-body <file>]
//                                 write the file the decision-checker agent reads:
//                                 this PR's decisions, then each landing's after the cut,
//                                 any diff in it word by word
//   --wait --pr <N> --head <sha> [--timeout <seconds>]
//                                 read PR <N> through gh or glab every 3 seconds,
//                                 for up to 90 by default, until the host reports
//                                 it mergeable at exactly that head; exit 1 names
//                                 the status the host still reports
//   --style [local-merge|host-merge|host-squash]
//                                 the repo's landing habit; with a value, record it
//   --changelog-place <changelog> <block> [--write]
//                                 the line number a changelog block goes before,
//                                 and the rule that put it there; with --write,
//                                 the script makes that edit in <changelog>
//   --marker | --mark <sha>       read or write the last checked landing
//   --bring-home <branch>         copy the records of the worktree that holds
//                                 <branch> into the main copy (issue #266): the
//                                 files git does not track under plans/ and
//                                 reports/, and the dated pages in artifacts/html/.
//                                 Replaces only a file it brought home itself and
//                                 nobody changed since (issue #270), recorded in
//                                 reports/landing/<branch>.brought-home.json;
//                                 lists what differs, what is left over (anything
//                                 else uncommitted) and the other ignored files
// Common: --main <ref> names the default branch (otherwise the remote's default
// branch, else `main`, else `master`). --host gh|glab is the person's answer for
// a remote that names neither host when both CLIs are installed: the script
// cannot ask, so /merge passes it.
//
// Output: one JSON object on stdout; on stderr one plain line per flag and a
// summary line. Exit 0 when nothing is flagged, 1 when anything is, 2 on a
// usage or git error (one line on stderr). Only --record-cut, --mark and
// --style with a value write to git config, and only --decisions writes a file,
// the one --out names (--landing's ignore check works in a throwaway folder
// under the OS temp folder and removes it), apart from --bring-home, which
// writes files the main copy did not have, refreshes the ones it brought home
// itself, and keeps its record of them. Every git call
// takes an argument list, never a shell string, and runs at the repository's
// top level. Dependency-free.
//
//   node merge-check.js --landing --before <sha> --after <sha> --cut <sha> --tip <sha>

const crypto = require('crypto');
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

const MAX_BUFFER = 64 * 1024 * 1024;
const CUT_LINE_RE = /^Cut from:[ \t]*([0-9a-f]{7,40})\b/m;
const KEPT_LINE_RE = /^Kept on purpose: ([0-9a-f]{7,40}) (.+?): (.*)$/;
const MARKER_RE = /^(?:<{7}|>{7}|\|{7})(?: |$)|^={7}$/;
const HOST_COMMITTER = 'noreply@github.com';   // GitHub's web-flow committer on button merges
const STYLE_SCAN = 50;                          // first-parent commits read to learn the habit
const USAGE = 'usage: node merge-check.js --record-cut [<branch>] | --cut <branch> [--pr <N> | --pr-body <file>] | --pr <N> | --pr-body <file|-> | --landing --before <sha> --after <sha> --cut <sha> --tip <sha> [--kept <file>] | --since <ref> | --decisions --cut <sha> --tip <sha> --out <file> [--pr <N> | --pr-body <file>] | --wait --pr <N> --head <sha> [--timeout <seconds>] | --style [local-merge|host-merge|host-squash] | --changelog-place <changelog> <block> [--write] | --marker | --mark <sha> | --bring-home <branch>  [--main <ref>] [--host gh|glab]';

class UsageError extends Error {}

// ---- git -------------------------------------------------------------------
let TOP = null;   // the repository's top level; every git call runs there

function run(cmd, args) {
  // stdin is named, never left a pipe: a sandbox that blocks socket pairs
  // (Codex's, measured 2026-11-29) refuses a synchronous start whose stdin is one.
  return spawnProgram(cmd, args, { cwd: TOP || process.cwd(), encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
}
function git(args) {
  const r = run('git', args);
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error('git ' + args[0] + ' failed: ' + String(r.stderr || '').trim().split('\n')[0]);
  return r.stdout;
}
function gitOk(args) { return run('git', args).status === 0; }
function gitTry(args) { const r = run('git', args); return r.status === 0 ? r.stdout : null; }

// A commit a ref names, as a full sha; null when it names none. A ref that
// starts with "-" is refused so it can never be read as an option.
function resolveCommit(ref) {
  if (typeof ref !== 'string' || !ref || ref.startsWith('-')) return null;
  const out = gitTry(['rev-parse', '--verify', '--quiet', ref + '^{commit}']);
  return out ? out.trim() : null;
}

const ancestorCache = new Map();
function isAncestor(a, b) {
  const key = a + ' ' + b;
  if (!ancestorCache.has(key)) ancestorCache.set(key, a === b || gitOk(['merge-base', '--is-ancestor', a, b]));
  return ancestorCache.get(key);
}

// The default branch: --main when given; else the remote's default branch, as
// the local branch when one exists (this repo's local main runs ahead of the
// remote until a release); else `main`, else `master`.
function defaultMain(given) {
  if (given !== undefined) {
    if (!resolveCommit(given)) throw new UsageError('--main ' + given + ' does not name a commit');
    return given;
  }
  const head = gitTry(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (head) {
    const remoteRef = head.trim();
    const local = remoteRef.replace(/^[^/]+\//, '');
    if (gitOk(['show-ref', '--verify', '--quiet', 'refs/heads/' + local])) return local;
    return remoteRef;
  }
  for (const b of ['main', 'master']) if (gitOk(['show-ref', '--verify', '--quiet', 'refs/heads/' + b])) return b;
  throw new UsageError('cannot tell the default branch: pass --main <ref>');
}

// ---- files and lines ---------------------------------------------------------
// The paths a project declares as generated (.claude/toolkit/generated.json):
// rules 1 and 2 skip them, because a landing rebuilds them instead of merging.
function generatedPaths(notes) {
  const file = path.join(TOP, '.claude', 'toolkit', 'generated.json');
  if (!fs.existsSync(file)) return [];
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { notes.push('.claude/toolkit/generated.json is not valid JSON, so no path is treated as generated'); return []; }
  if (!Array.isArray(data)) { notes.push('.claude/toolkit/generated.json is not a JSON array, so no path is treated as generated'); return []; }
  const out = [];
  for (const entry of data) {
    if (!entry || !Array.isArray(entry.paths)) { notes.push('an entry in .claude/toolkit/generated.json has no "paths" list and was skipped'); continue; }
    // A leading ":" would be git pathspec magic, not a path: refused.
    for (const p of entry.paths) if (typeof p === 'string' && p.trim() && !p.trim().startsWith(':')) out.push(p.trim());
  }
  return out;
}
function excludeSpecs(paths) { return paths.map((p) => ':(exclude)' + p); }

// Files that differ between two commits, as repository paths (NUL-separated,
// so a name with spaces or quotes arrives intact). A submodule pointer (mode
// 160000 on either side) is left out: it names a commit, not lines, so neither
// rule has text to read there and git blame on it fails.
function changedFiles(a, b, excl) {
  const raw = git(['diff', '--raw', '-z', '--no-renames', '--no-ext-diff', a, b, '--', '.'].concat(excl)).split('\0');
  const files = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const modes = raw[i].replace(/^:/, '').split(' ');
    if (modes[0] !== '160000' && modes[1] !== '160000') files.push(raw[i + 1]);
  }
  return files;
}

// The files a landing removes from main (issue #258 item 1), generated paths
// left out. No rename detection, so a moved file is a deletion plus an
// addition, the way every other checkout sees it.
function deletedFiles(a, b, excl) {
  return git(['diff', '--name-only', '-z', '--no-renames', '--diff-filter=D', a, b, '--', '.'].concat(excl)).split('\0').filter(Boolean);
}
// Of the given files, the ones a commit's own .gitignore files ignore: a branch
// that stopped tracking a file it means to keep (`git rm --cached` and an
// ignore line), whose copy in every other checkout the landing deletes.
// git's own matcher decides, in a throwaway repository that holds only that
// commit's .gitignore files, with every other source of ignore rules switched
// off: no global or system config, no default ~/.config/git/ignore (HOME and
// XDG_CONFIG_HOME point into the throwaway folder), an empty core.excludesFile,
// an empty template (so no info/exclude), and no inherited GIT_* variable. The
// user's own ignores say nothing about what the branch meant, and the main
// folder's rules predate the landing. The folder is removed afterwards.
function ignoredAt(commit, files) {
  if (!files.length) return [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-check-ignore-'));
  try {
    const repo = path.join(tmp, 'repo');
    const empty = path.join(tmp, 'empty');
    fs.mkdirSync(repo);
    fs.writeFileSync(empty, '');
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/.test(k)) env[k] = v;
    Object.assign(env, { HOME: tmp, XDG_CONFIG_HOME: tmp, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1' });
    // Input, when there is any, is fed from a file in tmp, never through a pipe.
    const isolated = (args, input) => {
      let fd = null;
      if (input !== undefined) {
        fs.writeFileSync(path.join(tmp, 'stdin'), input);
        fd = fs.openSync(path.join(tmp, 'stdin'), 'r');
      }
      try {
        return spawnProgram('git', ['-c', 'core.excludesFile=' + empty].concat(args), { cwd: repo, encoding: 'utf8', env, maxBuffer: MAX_BUFFER, stdio: [fd === null ? 'ignore' : fd, 'pipe', 'pipe'] });
      } finally {
        if (fd !== null) fs.closeSync(fd);
      }
    };
    const init = isolated(['init', '-q', '--template=']);
    if (init.error || init.status !== 0) throw new Error('git init failed for the ignore check: ' + String(init.stderr || init.error || '').trim().split('\n')[0]);
    for (const rel of git(['ls-tree', '-r', '-z', '--name-only', commit]).split('\0')) {
      if (rel !== '.gitignore' && !rel.endsWith('/.gitignore')) continue;
      const abs = path.join(repo, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, git(['show', commit + ':' + rel]));
    }
    // Exit 0 when some path is ignored, 1 when none is; anything else failed.
    const r = isolated(['check-ignore', '--no-index', '-z', '--stdin'], files.join('\0') + '\0');
    if (r.error || (r.status !== 0 && r.status !== 1)) throw new Error('git check-ignore failed: ' + String(r.stderr || r.error || '').trim().split('\n')[0]);
    return String(r.stdout || '').split('\0').filter(Boolean);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// The hunk headers of a zero-context diff of one file. Only `@@ -` lines are
// headers: every content line starts with a space, +, - or a backslash.
function hunks(a, b, file) {
  const out = git(['diff', '-U0', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', a, b, '--', ':(literal)' + file]);
  const list = [];
  for (const line of out.split('\n')) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m) list.push({ oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4] });
  }
  return list;
}

// Who wrote each line of a range: porcelain blame, where a content line always
// starts with a tab and a header line with the 40-hex sha.
function blame(rev, file, start, count) {
  const out = git(['blame', '--porcelain', '-L', start + ',+' + count, rev, '--', file]);
  const rows = [];
  let sha = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('\t')) { rows.push({ sha, text: line.slice(1) }); continue; }
    const m = /^([0-9a-f]{40}) \d+ \d+/.exec(line);
    if (m) sha = m[1];
  }
  return rows;
}

const fileCache = new Map();
function fileLines(rev, file) {
  const key = rev + ':' + file;
  if (!fileCache.has(key)) {
    const out = gitTry(['cat-file', '-p', rev + ':' + file]);
    fileCache.set(key, out === null ? [] : out.split('\n'));
  }
  return fileCache.get(key);
}

// A line is compared without its trailing whitespace (so CRLF and LF agree);
// whitespace-only lines are never flagged.
function keyText(s) { return String(s).replace(/\s+$/, ''); }
function counts(lines, skipMarkers) {
  const m = new Map();
  for (const l of lines) {
    const t = keyText(l);
    if (!t.trim() || (skipMarkers && MARKER_RE.test(t))) continue;
    m.set(t, (m.get(t) || 0) + 1);
  }
  return m;
}

// ---- kept on purpose -----------------------------------------------------------
// "Kept on purpose: <sha of the commit that added the line> <file>: <line text>"
// in any commit message on main's first-parent line (the landing's own message,
// a later landing's, or an empty commit that only records acceptances), or in
// a --kept file. Keyed on the commit that wrote the line, the file and the
// text, so a same-text line another commit wrote stays flagged.
function parseKept(text) {
  const recs = [];
  for (const raw of String(text).split('\n')) {
    const m = KEPT_LINE_RE.exec(raw.replace(/\r$/, ''));
    if (m) recs.push({ sha: m[1], file: m[2], text: keyText(m[3]).trim() });
  }
  return recs;
}
function makeKept(mainRef, keptFile) {
  let recs = null;
  return function () {
    if (recs === null) {
      recs = parseKept(gitTry(['log', '--first-parent', '--format=%B', mainRef]) || '');
      if (keptFile) recs = recs.concat(parseKept(fs.readFileSync(keptFile, 'utf8')));
    }
    return recs;
  };
}
function isKept(recs, sha, file, text) {
  const t = keyText(text).trim();
  return recs.some((r) => sha.startsWith(r.sha) && r.file === file && r.text === t);
}

// ---- attribution ---------------------------------------------------------------
function describe(sha) {
  const s = gitTry(['log', '-1', '--format=%h %s', sha]);
  return s ? s.trim() : sha.slice(0, 7);
}
// The landing on main that brought a commit in: the first first-parent commit
// after the cut that contains it, described by its short sha and subject.
function makeAttributor(cut, before) {
  let list = null;
  const cache = new Map();
  return function (sha) {
    if (cache.has(sha)) return cache.get(sha);
    if (list === null) list = (gitTry(['rev-list', '--first-parent', '--reverse', before, '^' + cut]) || '').split('\n').filter(Boolean);
    const found = list.find((c) => isAncestor(sha, c));
    const label = describe(found || sha);
    cache.set(sha, label);
    return label;
  };
}

// ---- the rules -------------------------------------------------------------------
function keepLine(f) { return 'Kept on purpose: ' + f.addedBy.slice(0, 7) + ' ' + f.file + ': ' + f.line; }

// Changelog headings, shared by the rules below and the changelog placement.
const UNRELEASED = /^##\s+\[?unreleased\b/i;
const isSection = (l) => /^##\s/.test(l);
const headingKey = (l) => l.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

// Two Unreleased headings the changelog placement drops on purpose (issue
// #298), which the rules count as landed. A join drops the branch's heading
// because main keeps one with the same wording: rule 2 counts it as landed
// while the landed changelog has that heading. A fill replaces main's empty
// heading with the branch's: rule 1 counts it as landed when nothing but blank
// lines stood under it and the landed changelog still has an Unreleased
// heading. Any other lost heading, and every entry under one, is still
// flagged. The file readers are thunks, so a file is read only when needed;
// `at` is the 0-based index of the line under the heading in main's file.
const isChangelog = (f) => /^changelog/i.test(path.basename(f));
function headingJoined(f, text, afterLines) {
  return isChangelog(f) && UNRELEASED.test(text) &&
    afterLines().some((l) => UNRELEASED.test(l) && headingKey(l) === headingKey(text));
}
function headingFilled(f, text, beforeLines, at, afterLines) {
  if (!isChangelog(f) || !UNRELEASED.test(text)) return false;
  const lines = beforeLines();
  for (let i = at; i < lines.length && !isSection(lines[i]); i++) if (lines[i].trim()) return false;
  return afterLines().some((l) => UNRELEASED.test(l));
}

// Rule 1: each line the landing removes from main, blamed where it stood; flag
// it when the commit that wrote it is not reachable from the cut point.
function ruleOne(c, excl, kept) {
  const flags = [];
  let suppressed = 0;
  const attribute = makeAttributor(c.cut, c.before);
  for (const f of changedFiles(c.before, c.after, excl)) {
    let landed = null;
    let prior = null;
    const afterLines = () => landed || (landed = fileLines(c.after, f));
    const beforeLines = () => prior || (prior = fileLines(c.before, f));
    for (const h of hunks(c.before, c.after, f)) {
      if (h.oldCount === 0) continue;
      const rows = blame(c.before, f, h.oldStart, h.oldCount);
      for (let j = 0; j < rows.length; j++) {
        const row = rows[j];
        const text = keyText(row.text);
        if (!text.trim() || !row.sha || isAncestor(row.sha, c.cut)) continue;
        // Row j is line h.oldStart + j (1-based), so the line under it is index h.oldStart + j.
        if (headingFilled(f, text, beforeLines, h.oldStart + j, afterLines)) continue;
        if (isKept(kept(), row.sha, f, text)) { suppressed++; continue; }
        const flag = { rule: 1, file: f, line: text.trim(), addedBy: row.sha, addedIn: attribute(row.sha) };
        flag.keep = keepLine(flag);
        flags.push(flag);
      }
    }
  }
  return { flags, suppressed };
}

// git's own merge of two commits, without touching any working tree: the
// merged tree and the set of files it could not merge cleanly. null when this
// git has no `merge-tree --write-tree` (it needs git 2.38). With -z the output
// is the tree id, then one `<mode> <id> <stage>\t<path>` entry per side of each
// conflicted file, NUL-separated, so a path arrives intact.
function autoMerge(a, b) {
  const r = run('git', ['merge-tree', '--write-tree', '-z', '--no-messages', a, b]);
  if (r.error || (r.status !== 0 && r.status !== 1)) return null;
  const parts = String(r.stdout || '').split('\0');
  if (!/^[0-9a-f]{40,64}$/.test(parts[0] || '')) return null;
  const conflicted = new Set();
  for (const p of parts.slice(1)) {
    const m = /^\d{6} [0-9a-f]{40,64} \d\t([\s\S]+)$/.exec(p);
    if (m) conflicted.add(m[1]);
  }
  return { tree: parts[0], conflicted };
}

// Rule 2: each line the branch added since it last met main (the merge-base of
// main and its own tip) must be in the result as many times as a faithful
// merge keeps it; a shortfall, capped at the branch's own copies, is flagged.
// The expectation per file: where git merged the file cleanly, git's own result
// (which keeps a line both sides added identically once); where it conflicted,
// main's copies plus the branch's minus the common ancestor's, because git's
// conflict hunks can slide a shared line such as `}` out of both sides and its
// keep-both text then holds one copy for two blocks.
function ruleTwo(c, excl, kept, notes) {
  const flags = [];
  let suppressed = 0;
  const mbOut = gitTry(['merge-base', c.before, c.tip]);
  if (!mbOut) { notes.push('rule 2: main and the branch share no history, so its own lines were not checked'); return { flags, suppressed }; }
  const base = mbOut.trim();
  const auto = autoMerge(c.before, c.tip);
  if (!auto) notes.push('rule 2: this git has no merge-tree --write-tree (git 2.38 or newer), so every file is counted by formula; a line both sides added identically can show as a flag');
  for (const f of changedFiles(base, c.tip, excl)) {
    const tipLines = fileLines(c.tip, f);
    const added = new Map();   // text -> { count, firstLine }
    for (const h of hunks(base, c.tip, f)) {
      for (let n = h.newStart; n < h.newStart + h.newCount; n++) {
        const t = keyText(tipLines[n - 1] || '');
        if (!t.trim()) continue;
        const e = added.get(t) || { count: 0, firstLine: n };
        e.count++;
        added.set(t, e);
      }
    }
    if (!added.size) continue;
    const landed = fileLines(c.after, f);
    const after = counts(landed, false);
    let expected;
    if (auto && !auto.conflicted.has(f)) expected = counts(fileLines(auto.tree, f), true);
    else {
      const tip = counts(tipLines, false), before = counts(fileLines(c.before, f), false), mb = counts(fileLines(base, f), false);
      expected = new Map();
      for (const t of added.keys()) expected.set(t, (tip.get(t) || 0) + (before.get(t) || 0) - (mb.get(t) || 0));
    }
    for (const [t, e] of added) {
      const missing = Math.min(e.count, (expected.get(t) || 0) - (after.get(t) || 0));
      if (missing <= 0 || headingJoined(f, t, () => landed)) continue;
      const by = (blame(c.tip, f, e.firstLine, 1)[0] || {}).sha || c.tip;
      if (isKept(kept(), by, f, t)) { suppressed++; continue; }
      const flag = { rule: 2, file: f, line: t.trim(), addedBy: by, missing };
      flag.keep = keepLine(flag);
      flags.push(flag);
    }
  }
  return { flags, suppressed };
}

function cutFlag(cut, before, mainRef) {
  return { rule: 'cut', cut, message: 'the cut ' + cut.slice(0, 7) + ' is not on ' + mainRef + ': this branch was cut from another branch, so landing it would also land that branch\'s commits' };
}

function checkLanding(c, mainRef, excl, kept, notes) {
  const flags = [];
  if (!isAncestor(c.cut, c.before)) flags.push(cutFlag(c.cut, c.before, mainRef));
  // The cut must be on the branch too (issue 325, ledger F6): a recorded cut
  // that main holds and the branch does not names the wrong start, and the
  // rules below would read the wrong range.
  else if (c.tip && !isAncestor(c.cut, c.tip)) {
    flags.push({ rule: 'cut', cut: c.cut, message: 'the cut ' + c.cut.slice(0, 7) + ' is not on the branch: the branch does not hold it, so the recorded cut is wrong and the landing checks would read the wrong range' });
  }
  const one = ruleOne(c, excl, kept);
  const two = c.tip ? ruleTwo(c, excl, kept, notes) : { flags: [], suppressed: 0 };
  return { flags: flags.concat(one.flags, two.flags), suppressed: one.suppressed + two.suppressed };
}

// ---- landings on main ------------------------------------------------------------
// A first-parent commit on main is a landing when it has two parents, or carries
// a `Cut from:` line (a squash /merge made), or is a GitHub button commit (the
// web-flow committer: a `(#N)` subject is a squash, anything else part of a
// rebase). Everything else is a direct commit, which saw all of main.
function landingKind(sha) {
  const [parents, ce, subject, body] = git(['log', '-1', '--format=%P%x00%ce%x00%s%x00%B', sha]).split('\0');
  const np = String(parents).trim().split(/\s+/).filter(Boolean).length;
  const cut = CUT_LINE_RE.exec(body || '');
  const s = String(subject || '').trim();
  if (np >= 2) return { kind: 'merge', cut: cut ? cut[1] : null, subject: s };
  if (cut) return { kind: 'squash', cut: cut[1], subject: s };
  if (String(ce || '').trim().toLowerCase() === HOST_COMMITTER) return { kind: /\(#\d+\)$/.test(s) ? 'host-squash' : 'host-rebase', cut: null, subject: s };
  return { kind: 'direct', cut: null, subject: s };
}
function prNumber(subject) {
  const m = /(?:Merge pull request #|Merge PR #|Merge MR !|\(#)(\d+)/.exec(subject || '');
  return m ? Number(m[1]) : null;
}

function since(ref, mainRef, excl, kept, notes) {
  const from = resolveCommit(ref);
  if (!from) throw new UsageError('--since ' + ref + ' does not name a commit');
  const list = (gitTry(['rev-list', '--first-parent', '--reverse', mainRef, '^' + from]) || '').split('\n').filter(Boolean);
  const landings = [];
  let direct = 0, suppressed = 0;
  for (const L of list) {
    const k = landingKind(L);
    if (k.kind === 'direct') { direct++; continue; }
    const parents = git(['rev-list', '--parents', '-n', '1', L]).trim().split(/\s+/).slice(1);
    const entry = { commit: L, subject: k.subject, kind: k.kind, pr: prNumber(k.subject), cut: null, cutSource: null, weaker: false, rule1: 'checked', rule2: 'checked', flags: [] };
    if (k.cut) { entry.cut = resolveCommit(k.cut); entry.cutSource = 'landing message'; if (!entry.cut) entry.rule1 = 'not checkable: the landing names a cut this repository does not have'; }
    else if (k.kind === 'merge') { entry.cut = git(['merge-base', parents[0], parents[1]]).trim(); entry.cutSource = 'merge-base'; entry.weaker = true; }
    else entry.rule1 = 'not checkable: no recorded cut (read the PR body\'s Cut from: line and rerun with --landing)';
    const tip = k.kind === 'merge' ? parents[1] : null;
    if (!tip) entry.rule2 = 'not checkable: a squash or rebase keeps no branch tip';
    if (entry.cut) {
      const r = checkLanding({ before: parents[0], after: L, cut: entry.cut, tip }, mainRef, excl, kept, notes);
      entry.flags = r.flags;
      suppressed += r.suppressed;
    }
    landings.push(entry);
  }
  return { landings, directCommits: direct, suppressed };
}

// ---- the cut point ---------------------------------------------------------------
function branchExists(b) { return gitOk(['show-ref', '--verify', '--quiet', 'refs/heads/' + b]); }
function checkBranch(b) {
  if (!b || b.startsWith('-') || !gitOk(['check-ref-format', '--branch', b])) throw new UsageError('not a branch name: ' + b);
  if (!branchExists(b)) throw new UsageError('no local branch named ' + b);
}
function currentBranch() {
  const out = gitTry(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!out) throw new UsageError('HEAD is detached: name the branch');
  return out.trim();
}
// The branch log's oldest entry, when it is the branch's creation from a local
// ref or commit. A branch created from a remote-tracking ref is a fetched copy
// of someone's branch, not a cut, so it does not count.
function branchLogCut(b) {
  const out = gitTry(['reflog', 'show', '--format=%H%x00%gs', 'refs/heads/' + b]);
  if (!out) return null;
  const rows = out.split('\n').filter(Boolean);
  if (!rows.length) return null;
  const [sha, subject] = rows[rows.length - 1].split('\0');
  const m = /^branch: Created from (.+)$/.exec(String(subject || '').trim());
  if (!m) return null;
  const remotes = (gitTry(['remote']) || '').split('\n').filter(Boolean);
  if (remotes.some((r) => m[1].startsWith(r + '/'))) return null;
  return resolveCommit(sha);
}
function recordedCut(b) {
  const out = gitTry(['config', '--get', 'branch.' + b + '.tkCut']);
  return out ? resolveCommit(out.trim()) : null;
}
function cutFor(b, mainRef, body) {
  checkBranch(b);
  const rec = recordedCut(b);
  if (rec) return { branch: b, cut: rec, source: 'recorded', weaker: false };
  if (body && body.cutFrom) {
    const c = resolveCommit(body.cutFrom);
    if (c) return { branch: b, cut: c, source: 'pr-body', weaker: false };
  }
  const log = branchLogCut(b);
  if (log) return { branch: b, cut: log, source: 'branch-log', weaker: false };
  const mb = gitTry(['merge-base', mainRef, 'refs/heads/' + b]);
  if (mb) return { branch: b, cut: mb.trim(), source: 'merge-base', weaker: true };
  return { branch: b, cut: null, source: 'none', weaker: true };
}
function recordCut(b, mainRef) {
  checkBranch(b);
  const rec = recordedCut(b);
  if (rec) return { branch: b, cut: rec, source: 'recorded', written: false };
  const log = branchLogCut(b);
  const mb = log ? null : gitTry(['merge-base', mainRef, 'refs/heads/' + b]);
  const cut = log || (mb ? mb.trim() : null);
  if (!cut) throw new Error('no cut point found for ' + b + ': it shares no history with ' + mainRef);
  git(['config', 'branch.' + b + '.tkCut', cut]);
  return { branch: b, cut, source: log ? 'branch-log' : 'merge-base', written: true };
}

// ---- PR bodies -------------------------------------------------------------------
// The decisions are the part's list lines only (issue #258 item 8): from its
// first list line to the first line that is neither a list line, an indented
// continuation of one, nor a blank line between items. An intro line above the
// list is skipped, and text below it (the attribution line a PR body ends with)
// is never read as a decision. Each item comes back on one line, its
// continuation lines joined to it, because a landing message's `Decisions:`
// list is read one line per decision (messageDecisions below). A list line
// indented past the item above it is a sub-point of that item, a reason rather
// than a decision, and joins it the same way. null when the part holds no list
// line.
const LIST_LINE_RE = /^\s*[-*]\s+\S/;
function decisionItems(lines) {
  const items = [];
  let base = -1;
  for (const l of lines) {
    const indent = /^\s*/.exec(l)[0].length;
    if (LIST_LINE_RE.test(l) && !(items.length && indent > base)) { base = indent; items.push(l.replace(/\s+$/, '')); continue; }
    if (!items.length || !l.trim()) continue;
    if (/^\s+\S/.test(l)) { items[items.length - 1] += ' ' + l.trim(); continue; }
    break;
  }
  return items.length ? items.join('\n') : null;
}
// The parts /document writes (merge-rules.md): a `## Decisions` section, a
// `## Changelog` section holding the block in a fence, and a `Cut from:` line.
function parseBody(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let decisions = null, changelog = null;
  const di = lines.findIndex((l) => /^##\s+Decisions\s*$/.test(l));
  if (di >= 0) {
    const out = [];
    // The part ends at the next heading, or at the Cut from: line when no
    // Changelog part sits between them.
    for (let i = di + 1; i < lines.length && !/^##\s/.test(lines[i]) && !/^Cut from:/.test(lines[i]); i++) out.push(lines[i]);
    decisions = decisionItems(out);
  }
  const ci = lines.findIndex((l) => /^##\s+Changelog\s*$/.test(l));
  if (ci >= 0) {
    let i = ci + 1;
    while (i < lines.length && !lines[i].trim()) i++;
    const fm = /^(`{3,}|~{3,})/.exec(lines[i] || '');
    if (fm) {
      const close = new RegExp('^\\' + fm[1][0] + '{' + fm[1].length + ',}\\s*$');
      const out = [];
      for (i += 1; i < lines.length && !close.test(lines[i]); i++) out.push(lines[i]);
      changelog = out.join('\n').replace(/\s+$/, '') || null;
    }
  }
  const cm = CUT_LINE_RE.exec(lines.join('\n'));
  return { decisions, changelog, cutFrom: cm ? cm[1] : null };
}
// What /merge does for each part a PR body lacks (merge-rules.md, "The PR body
// parts"): a PR opened before the parts existed still lands, through these.
function missingParts(p, notes) {
  if (!p.cutFrom) notes.push('no Cut from: line: /merge takes the cut from the branch\'s own record, else its branch log, else the merge-base, which is a weaker check');
  if (!p.decisions) notes.push('no ## Decisions part: the decision check reads what this PR decides from its text and its changes');
  if (!p.changelog) notes.push('no ## Changelog part: a changelog edit of its own keeps both sides on a conflict');
  return p;
}
function readBodyArg(arg) {
  const raw = arg === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(arg, 'utf8');
  try {
    const j = JSON.parse(raw);
    if (j && typeof j === 'object') {
      if (typeof j.body === 'string') return j.body;
      if (typeof j.description === 'string') return j.description;
    }
  } catch (e) { /* not JSON: a raw body */ }
  return raw;
}
// The host CLI, chosen the way .claude/skills/shared/host-cli.md says: the
// origin remote's host by substring, else the one CLI that is installed, else
// the answer the person gave, which /merge passes as --host.
let HOST_ANSWER = null;
function hostCli() {
  const url = String(gitTry(['config', '--get', 'remote.origin.url']) || '');
  if (url.includes('github.com')) return 'gh';
  if (url.includes('gitlab.com')) return 'glab';
  // Installed means found by programPath (issue #329): by its full path and
  // never in the project, so gh.exe counts on Windows too.
  const have = ['gh', 'glab'].filter((cli) => programPath(cli, TOP || process.cwd(), process.env) !== null);
  if (have.length === 1) return have[0];
  if (have.length && HOST_ANSWER) return HOST_ANSWER;
  throw new UsageError(have.length ? 'both gh and glab are installed and the remote names neither host: pass --host gh or --host glab' : 'neither gh nor glab is installed: pass --pr-body');
}
function readPr(n) {
  if (!/^\d+$/.test(String(n))) throw new UsageError('--pr takes a PR number');
  const cli = hostCli();
  const args = cli === 'gh'
    ? ['pr', 'view', String(n), '--json', 'number,title,body,headRefName,headRefOid,state']
    : ['mr', 'view', String(n), '--output', 'json'];
  const r = run(cli, args);
  if (r.error || r.status !== 0) throw new Error(cli + ' could not read #' + n + ': ' + String(r.stderr || r.error || '').trim().split('\n')[0]);
  const j = JSON.parse(r.stdout);
  // `ref` is GitLab's full reference (`<project path>!<number>`), which a
  // GitLab host-merge landing message names in its `See merge request` line
  // (#258 item 6); GitHub marks a host merge by its committer, so gh has none.
  const pr = cli === 'gh'
    ? { number: j.number, title: j.title, state: j.state, branch: j.headRefName, head: j.headRefOid, body: j.body || '', ref: null }
    : { number: j.iid, title: j.title, state: j.state, branch: j.source_branch, head: j.sha, body: j.description || '', ref: j.references && typeof j.references.full === 'string' ? j.references.full : null };
  return Object.assign(pr, parseBody(pr.body), { host: cli });
}

// ---- waiting for the host ---------------------------------------------------------
// After a push, and after the previous landing, the host needs some seconds to
// work out whether a PR can merge, and a merge run sooner fails (GitLab says
// "Merge conflicts exist" while it is still checking; issue #258 item 3).
// --wait reads the PR through the host's read row until the host reports it
// mergeable at exactly the pushed head, every WAIT_STEP_MS for up to --timeout
// seconds. Read-only. A transient status (`checking`, `conflict`, `UNKNOWN`)
// is waited through; a PR that is no longer open stops it at once.
// TK_MERGE_WAIT_STEP_MS shortens the step for the tests.
const WAIT_TIMEOUT_S = 90;
const WAIT_STEP_MS = 3000;
function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function readMergeable(n) {
  const cli = hostCli();
  const args = cli === 'gh'
    ? ['pr', 'view', String(n), '--json', 'mergeable,headRefOid,state']
    : ['mr', 'view', String(n), '--output', 'json'];
  const r = run(cli, args);
  if (r.error || r.status !== 0) throw new Error(cli + ' could not read #' + n + ': ' + String(r.stderr || r.error || '').trim().split('\n')[0]);
  const j = JSON.parse(r.stdout);
  return cli === 'gh'
    ? { host: cli, status: String(j.mergeable || 'none'), ready: j.mergeable === 'MERGEABLE', head: j.headRefOid ? String(j.headRefOid).toLowerCase() : null, state: String(j.state || ''), open: j.state === 'OPEN' }
    : { host: cli, status: String(j.detailed_merge_status || 'none'), ready: j.detailed_merge_status === 'mergeable', head: j.sha ? String(j.sha).toLowerCase() : null, state: String(j.state || ''), open: j.state === 'opened' };
}
function waitMergeable(o) {
  for (const k of ['pr', 'head']) if (o['--' + k] === undefined) throw new UsageError('--wait needs --' + k);
  if (!/^\d+$/.test(String(o['--pr']))) throw new UsageError('--pr takes a PR number');
  const head = resolveCommit(o['--head']);
  if (!head) throw new UsageError('--head ' + o['--head'] + ' does not name a commit');
  const timeoutS = o['--timeout'] === undefined ? WAIT_TIMEOUT_S : Number(o['--timeout']);
  if (!Number.isFinite(timeoutS) || timeoutS < 0) throw new UsageError('--timeout takes a number of seconds');
  const step = Math.max(1, Number(process.env.TK_MERGE_WAIT_STEP_MS) || WAIT_STEP_MS);
  const start = Date.now();
  const seen = [];   // each status the host reported, in order, a repeat folded
  let last, polls = 0;
  for (;;) {
    last = readMergeable(o['--pr']);
    polls++;
    const label = last.status + (last.head !== head ? ' at ' + (last.head ? last.head.slice(0, 7) : 'no head') : '');
    if (seen[seen.length - 1] !== label) seen.push(label);
    if (!last.open || (last.ready && last.head === head)) break;
    if (Date.now() - start + step > timeoutS * 1000) break;
    sleepMs(step);
  }
  return { pr: Number(o['--pr']), head, host: last.host, ready: last.open && last.ready && last.head === head, status: last.status, hostHead: last.head, state: last.state, open: last.open, polls, seen, waitedMs: Date.now() - start };
}

// ---- style, changelog, marker -----------------------------------------------------
// The landing styles /merge offers (merge-rules.md, "The marker and the style"):
// a merge commit made on this machine, the host's merge button, or the host's
// squash. A rebase habit lands as a squash, because a rebase leaves no landing
// commit to carry the record.
const STYLES = ['local-merge', 'host-merge', 'host-squash'];
// GitLab's merge button writes this line into the merge commit's message.
const GITLAB_MERGE_RE = /^See merge request \S+!\d+\s*$/m;
function styleOf(sha) {
  const k = landingKind(sha);
  if (k.kind === 'direct') return null;
  if (k.kind === 'host-rebase') return 'rebase';
  if (k.kind !== 'merge') return 'host-squash';
  const [ce, body] = git(['log', '-1', '--format=%ce%x00%B', sha]).split('\0');
  return String(ce || '').trim().toLowerCase() === HOST_COMMITTER || GITLAB_MERGE_RE.test(body || '') ? 'host-merge' : 'local-merge';
}
function style(mainRef, value) {
  if (value !== undefined) {
    if (!STYLES.includes(value)) throw new UsageError('--style records ' + STYLES.join(', ') + ' or nothing');
    git(['config', 'tk.mergeStyle', value]);
    return { style: value, source: 'recorded', written: true };
  }
  const rec = String(gitTry(['config', '--get', 'tk.mergeStyle']) || '').trim();
  if (STYLES.includes(rec)) return { style: rec, source: 'recorded' };
  const list = (gitTry(['rev-list', '--first-parent', '-n', String(STYLE_SCAN), mainRef]) || '').split('\n').filter(Boolean);
  const n = { 'local-merge': 0, 'host-merge': 0, 'host-squash': 0, rebase: 0 };
  for (const c of list) { const k = styleOf(c); if (k) n[k]++; }
  const squashes = n['host-squash'] + n.rebase;
  const max = Math.max(n['local-merge'], n['host-merge'], squashes);
  const s = max === 0 ? 'unknown' : n['local-merge'] === max ? 'local-merge' : n['host-merge'] === max ? 'host-merge' : 'host-squash';
  return { style: s, source: 'history', counts: n, scanned: list.length };
}

// Where a changelog block goes (merge-rules.md). A block that opens with an
// Unreleased heading, when the file's first `## ` section is one too: it joins
// that heading when the two read the same (case, square brackets and spacing
// aside), its own heading dropped and its entries directly below main's,
// newest on top; it fills that heading when the section is empty and the text
// differs (a release leaves `## Unreleased` empty, issue #298). Otherwise a
// block that opens with its own `## ` heading goes directly above the file's
// first `## ` section, so the newest entry is on top and never inside a
// released version; a block of bare entries goes directly below an
// `## Unreleased` heading; with neither anchor, after the title and the blank
// lines under it. The three older rules insert the block before `line` with a
// blank line after it, as /merge used to by hand. UNRELEASED, isSection and
// headingKey are defined with the rules above.

// A text file as lines, with what writing it back must keep: a byte order
// mark, CRLF line ends (when the file has any) and the final newline.
function readText(file) {
  let text = fs.readFileSync(file, 'utf8');
  const bom = text.charCodeAt(0) === 0xfeff;
  if (bom) text = text.slice(1);
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  text = text.replace(/\r\n/g, '\n');
  const finalNewline = text.endsWith('\n');
  const lines = text.split('\n');
  if (finalNewline) lines.pop();
  return { lines, bom, eol, finalNewline };
}

// The block's lines without the blank lines around it.
function blockLines(blockFile) {
  const lines = readText(blockFile).lines;
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}

// The one decision both modes share: the answer (`line`, `rule`, and
// `replaces` when a fill takes the place of main's heading) and the edit that
// --write splices in (`start`, `remove`, `insert`).
function placeBlock(lines, block) {
  const first = block[0] || '';
  const before = (n, rule) => ({ line: n + 1, rule, start: n, remove: 0, insert: block.concat(['']) });
  if (isSection(first)) {
    const i = lines.findIndex(isSection);
    if (i >= 0) {
      if (UNRELEASED.test(first) && UNRELEASED.test(lines[i])) {
        let end = i + 1;
        while (end < lines.length && !isSection(lines[end])) end++;
        let k = i + 1;
        while (k < end && !lines[k].trim()) k++;
        if (headingKey(first) === headingKey(lines[i])) {
          // Main's heading line stays; the blank lines under it give way to
          // the block's entries with one blank line on each side.
          const body = block.slice(1);
          while (body.length && !body[0].trim()) body.shift();
          const insert = [''].concat(body, k < lines.length ? [''] : []);
          return { line: k + 1, rule: 'joins the Unreleased heading', start: i + 1, remove: k - (i + 1), insert };
        }
        if (k === end) {
          return { line: i + 1, rule: 'fills the empty Unreleased heading', replaces: end - i, start: i, remove: end - i, insert: block.concat(end < lines.length ? [''] : []) };
        }
      }
      return before(i, 'above the first section');
    }
  } else {
    const u = lines.findIndex((l) => UNRELEASED.test(l));
    if (u >= 0) return before(u + 1, 'below the Unreleased heading');
  }
  const t = lines.findIndex((l) => /^#\s/.test(l));
  let at = t >= 0 ? t + 1 : 0;
  while (at < lines.length && !lines[at].trim()) at++;
  return before(at, 'after the title');
}

// The read-only answer: where the block goes, and by which rule.
function changelogPlace(clFile, blockFile) {
  const p = placeBlock(readText(clFile).lines, blockLines(blockFile));
  const out = { line: p.line, rule: p.rule };
  if (p.replaces) out.replaces = p.replaces;
  return out;
}

// --write: make that edit in the file. The lines are spliced, never passed
// through String.replace, so a `$'` or `$&` in a block lands as typed.
function changelogWrite(clFile, blockFile) {
  const f = readText(clFile);
  const p = placeBlock(f.lines, blockLines(blockFile));
  f.lines.splice(p.start, p.remove, ...p.insert);
  fs.writeFileSync(clFile, (f.bom ? '\ufeff' : '') + f.lines.join(f.eol) + (f.finalNewline ? f.eol : ''));
  const out = { line: p.line, rule: p.rule };
  if (p.replaces) out.replaces = p.replaces;
  return Object.assign(out, { written: true });
}

// ---- bringing a worktree's records home (issue #266) -------------------------------
// `git worktree remove` deletes every ignored file without a word and refuses
// only untracked ones (measured on git 2.43.0), so a worktree's plans, reports and
// receipts went with it. The records are a fixed list: the files git does not
// track under plans/ and reports/, and the dated pages under artifacts/html/.
// Nothing else comes home: the map, the cycle marker, packages and .env.local are
// rebuilt or copied in fresh, and the standing pages and the artifact index
// already live in the main copy. A fixed list, because a project's other ignored
// folders can hold its whole build output; those are named instead (`ignored`).
//
// Since issue #270 /document runs this at the end of every worktree run, not
// only before a removal: Claude Code deletes a clean worktree session's folder
// when the session ends, without a word and without a hook that could step in,
// so /document is the last moment the folder is sure to exist. /merge runs it
// again before it offers a removal. A second run must refresh what the first
// brought home (the plan moved on), so the main copy keeps a record of what
// came home, and a file is replaced only while it still holds exactly the
// bytes this mode copied there. A file anyone else wrote or changed is never
// touched; it is listed under `differs` as before.
const RECORD_PATHS = ['plans', 'reports', 'artifacts/html'];
// Folders a removal may take without a word, because an install or a run
// rebuilds them: a path through one of these, or through any folder whose name
// ends in "cache", is never named in `ignored`.
const REBUILT_DIRS = new Set(['node_modules', '.venv', 'venv', '__pycache__']);
function isRebuilt(rel) {
  const parts = rel.replace(/\/$/, '').split('/');
  const folders = rel.endsWith('/') ? parts : parts.slice(0, -1);
  return folders.some((p) => REBUILT_DIRS.has(p) || /cache$/i.test(p));
}
function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
// The record of what came home for a branch: reports/landing/<name>.brought-home.json
// in the main copy, beside the landing file /document writes there. The branch
// is named the way render-html.js names a branch's standing page (standingPage
// there): sanitized, plus a short hash of the real name when sanitizing changed
// it, so `feature/x` is one file rather than a folder, and never meets
// `feature-x`'s record.
function homeRecordPath(main, b) {
  const safe = b.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[-_.]+/, '_');
  const tag = safe !== b ? '-' + crypto.createHash('sha1').update(b).digest('hex').slice(0, 6) : '';
  return path.join(main, 'reports', 'landing', safe + tag + '.brought-home.json');
}
function readHomeRecord(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && j.files && typeof j.files === 'object' && !Array.isArray(j.files)) return Object.assign({}, j.files);
  } catch (e) { /* no record yet, or one that cannot be read: nothing came home before */ }
  return {};
}
const DATED_PAGE_RE = /^artifacts\/html\/[^/]+-\d{4}-\d{2}-\d{2}-\d{6}(?:-\d+)?\.html$/;
function isRecord(rel) {
  if (rel.startsWith('artifacts/html/')) return DATED_PAGE_RE.test(rel);
  return rel.startsWith('plans/') || rel.startsWith('reports/');
}
function gitAt(dir, args) {
  const r = spawnProgram('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error('git ' + args[0] + ' failed in ' + dir + ': ' + String(r.stderr || '').trim().split('\n')[0]);
  return r.stdout;
}
// The main copy: the folder that holds the shared git folder, or the folder its
// core.worktree names (a submodule), the way render-html.js finds it.
function mainCopyRoot() {
  const common = path.resolve(TOP, git(['rev-parse', '--git-common-dir']).trim());
  const wt = gitTry(['--git-dir=' + common, 'config', '--get', 'core.worktree']);
  return wt && wt.trim() ? path.resolve(common, wt.trim()) : path.dirname(common);
}
// The worktree whose branch line is refs/heads/<b>, from git's own list.
function worktreeOf(b) {
  for (const block of git(['worktree', 'list', '--porcelain']).split(/\n\n+/)) {
    const wt = /^worktree (.+)$/m.exec(block);
    const br = /^branch (.+)$/m.exec(block);
    if (wt && br && br[1] === 'refs/heads/' + b) return wt[1];
  }
  return null;
}
function sameBytes(a, b) { return fs.readFileSync(a).equals(fs.readFileSync(b)); }
function bringHome(b) {
  checkBranch(b);
  const main = mainCopyRoot();
  const wt = worktreeOf(b);
  if (!wt) throw new UsageError('no worktree holds ' + b + ', so there is nothing to bring home');
  const realMain = fs.realpathSync(main);
  if (fs.realpathSync(wt) === realMain) throw new UsageError(b + ' is checked out in the main copy itself, so there is nothing to bring home');
  // Untracked files under the record folders, ignored or not. -z keeps names unquoted.
  const listOthers = (extra) => gitAt(wt, ['ls-files', '-z', '--others', '--exclude-standard'].concat(extra, ['--'], RECORD_PATHS)).split('\0').filter(Boolean);
  const records = Array.from(new Set(listOthers([]).concat(listOthers(['--ignored'])))).filter(isRecord).sort();
  // Everything git would refuse a plain `git worktree remove` over: untracked
  // files and changes to tracked ones. An untracked record is copied below, so
  // only what is not a record is left over.
  const status = gitAt(wt, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0');
  const leftover = [];
  let needsForce = false;
  for (let i = 0; i < status.length; i++) {
    const e = status[i];
    if (!e) continue;
    needsForce = true;
    const xy = e.slice(0, 2);
    const rel = e.slice(3);
    // A rename or copy, staged or seen only in the working tree (intent-to-add,
    // then moved), carries the old name as the next entry.
    if (/[RC]/.test(xy)) i++;
    if (xy === '??' && isRecord(rel)) continue;
    leftover.push(rel);
  }
  let copied = 0;
  let refreshed = 0;
  let same = 0;
  const differs = [];
  const recordFile = homeRecordPath(main, b);
  const home = readHomeRecord(recordFile);
  // Written after the copies, and before an error is passed on, so a run that
  // stops part way still records what it copied. A record that cannot be
  // written costs only the refresh: the next run lists those files as differing.
  let manifest = null;
  const saveRecord = () => {
    try {
      fs.mkdirSync(path.dirname(recordFile), { recursive: true });
      const files = {};
      for (const k of Object.keys(home).sort()) files[k] = home[k];
      fs.writeFileSync(recordFile, JSON.stringify({ branch: b, files }, null, 2) + '\n');
      manifest = recordFile;
    } catch (e) {
      process.stderr.write('merge-check: could not write the record of what came home, ' + recordFile + ': ' + (e && e.message ? e.message : String(e)) + '\n');
    }
  };
  for (const rel of records) {
    const src = path.join(wt, rel);
    const dst = path.join(main, rel);
    const st = fs.lstatSync(src);
    if (!st.isFile()) { leftover.push(rel); continue; }   // a symlink or a nested repository is not copied
    let have = null;
    try { have = fs.lstatSync(dst); } catch (e) { have = null; }
    let replace = false;
    if (have) {
      // Already home byte for byte: recorded too, so a copy an earlier version
      // brought home without a record can still be refreshed once the worktree's
      // copy moves on (review of #270, R13). Its bytes are the branch's own.
      if (have.isFile() && sameBytes(src, dst)) { home[rel] = sha256(dst); same++; continue; }
      // Replaced only when this mode put it there and it still holds those bytes.
      if (have.isFile() && typeof home[rel] === 'string' && home[rel] === sha256(dst)) replace = true;
      else { differs.push(rel); continue; }
    }
    try {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      // A folder on the way that is a link out of the main copy is refused, so a
      // record never lands outside it.
      const realDir = fs.realpathSync(path.dirname(dst));
      if (realDir !== realMain && !realDir.startsWith(realMain + path.sep)) throw new Error('its folder leads outside the main copy');
      fs.copyFileSync(src, dst, replace ? 0 : fs.constants.COPYFILE_EXCL);
      // Kept, because session-init.js picks the newest plan by modified time.
      fs.utimesSync(dst, st.atime, st.mtime);
      if (!sameBytes(src, dst)) throw new Error('the copy does not match');
      home[rel] = sha256(dst);
    } catch (e) {
      saveRecord();
      throw new Error('could not bring home ' + rel + ': ' + (e && e.message ? e.message : String(e)) + ' (' + (copied + refreshed) + ' copied before it stay)');
    }
    if (replace) refreshed++;
    else copied++;
  }
  saveRecord();
  return { branch: b, worktree: wt, mainCopy: main, copied, refreshed, same, differs, leftover: leftover.sort(),
           ignored: otherIgnored(wt, main), needsForce, manifest };
}

// The ignored files outside the records, which `git worktree remove` deletes
// without a word (issue #270): named, never copied, so the removal question can
// say what goes. Left out: the records themselves, the folders an install or a
// run rebuilds (isRebuilt), the cycle marker, and any file the main copy holds
// byte for byte (.env.local copied in by /worktree, say). A folder git ignores
// whole is one entry, with its trailing slash; artifacts/html, which projects
// ignore whole, is listed file by file so its undated pages can be named.
function otherIgnored(wt, main) {
  const list = (extra, paths) => gitAt(wt, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard'].concat(extra, ['--'], paths)).split('\0').filter(Boolean);
  const sameIn = (rel) => {
    try { return fs.lstatSync(path.join(main, rel)).isFile() && fs.lstatSync(path.join(wt, rel)).isFile() && sameBytes(path.join(wt, rel), path.join(main, rel)); }
    catch (e) { return false; }
  };
  const underRecords = (rel) => {
    const top = rel.replace(/\/$/, '');
    return RECORD_PATHS.some((p) => top === p || top.startsWith(p + '/') || p.startsWith(top + '/'));
  };
  const out = new Set();
  for (const rel of list(['--directory'], ['.'])) {
    if (isRebuilt(rel) || underRecords(rel) || (!rel.endsWith('/') && sameIn(rel))) continue;
    out.add(rel);
  }
  for (const rel of list([], ['artifacts/html'])) {
    if (isRecord(rel) || rel === 'artifacts/html/.last-cycle' || isRebuilt(rel) || sameIn(rel)) continue;
    out.add(rel);
  }
  return Array.from(out).sort();
}

// ---- the decisions file (rule 3) ---------------------------------------------------
// The one file the decision-checker agent reads (merge-rules.md, "The decisions
// file"): a `## This PR` part, then a `## Landing <short sha>: <subject>` part for
// each landing on main after the cut, oldest first. A part holds its decision
// list; one with none (a PR from before the lists existed, a list that says
// `None recorded`, a landing whose message has no `Decisions:` lines) holds its
// text and its changes instead, generated paths left out, cut at DIFF_LINES lines.
// Each diff is word by word (issue #258 item 10): a line a landing reworded
// shows only the words it changed, so text it carried over is not read as its
// decision. WORD_NOTE, the file's first line, says what the markers mean.
const DIFF_LINES = 150;
const WORD_NOTE = 'Each diff below is word by word: `[-...-]` is text that part removed and `{+...+}` is text it added. Unmarked text was already there, so it is not that part\'s decision.';
// The list lines, one decision each; a list line indented past the one above
// it is a sub-point of that decision and joins its line, as in decisionItems.
function listed(lines) {
  const out = [];
  let base = -1;
  for (const l of lines) {
    const m = /^(\s*)[-*]\s+\S/.exec(l);
    if (!m) continue;
    if (out.length && m[1].length > base) { out[out.length - 1] += ' ' + l.trim(); continue; }
    base = m[1].length;
    out.push(l.trim());
  }
  if (!out.length || (out.length === 1 && /^[-*]\s+None recorded\.?$/i.test(out[0]))) return null;
  return out;
}
function messageDecisions(message) {
  const lines = String(message || '').replace(/\r\n/g, '\n').split('\n');
  const i = lines.findIndex((l) => /^Decisions:\s*$/.test(l));
  if (i < 0) return null;
  let j = i + 1;
  while (j < lines.length && /^\s*[-*]\s+\S/.test(lines[j])) j++;
  return listed(lines.slice(i + 1, j));
}
// A word-by-word diff in a fence longer than any backtick run inside it.
function changesOf(a, b, excl) {
  const out = git(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--word-diff=plain', '-U1', a, b, '--', '.'].concat(excl)).replace(/\n$/, '');
  if (!out) return '(no changes outside generated paths)';
  const lines = out.split('\n');
  const shown = lines.length > DIFF_LINES ? lines.slice(0, DIFF_LINES).concat('... (' + (lines.length - DIFF_LINES) + ' more lines left out)') : lines;
  const fence = '`'.repeat(Math.max(3, ...(out.match(/`+/g) || []).map((r) => r.length + 1)));
  return fence + 'diff\n' + shown.join('\n') + '\n' + fence;
}
// A PR body file as --pr-body takes it (raw text, or gh's or glab's JSON), with its title when the JSON has one.
function readPrArg(arg) {
  const raw = arg === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(arg, 'utf8');
  try {
    const j = JSON.parse(raw);
    if (j && typeof j === 'object') return { title: typeof j.title === 'string' ? j.title : null, body: typeof j.body === 'string' ? j.body : typeof j.description === 'string' ? j.description : '' };
  } catch (e) { /* not JSON: a raw body */ }
  return { title: null, body: raw };
}
function decisionsFile(o, mainRef, excl) {
  const c = {};
  for (const k of ['cut', 'tip']) {
    if (o['--' + k] === undefined) throw new UsageError('--decisions needs --' + k);
    c[k] = resolveCommit(o['--' + k]);
    if (!c[k]) throw new UsageError('--' + k + ' ' + o['--' + k] + ' does not name a commit');
  }
  if (!o['--out']) throw new UsageError('--decisions needs --out <file>');
  const pr = o['--pr'] ? readPr(o['--pr']) : o['--pr-body'] ? readPrArg(o['--pr-body']) : { title: null, body: '' };
  const own = listed(String(parseBody(pr.body).decisions || '').split('\n'));
  const name = o['--pr'] ? 'PR #' + pr.number + ': ' + pr.title : (pr.title || 'The branch at ' + c.tip.slice(0, 7));
  const out = [WORD_NOTE, '', '## This PR', '', name, ''];
  if (own) out.push(...own);
  else {
    out.push('No decision list: read what it decides from its text and its changes.', '');
    if (pr.body && pr.body.trim()) out.push(pr.body.trim(), '');
    out.push(changesOf(git(['merge-base', mainRef, c.tip]).trim(), c.tip, excl));
  }
  const landings = [];
  for (const L of (gitTry(['rev-list', '--first-parent', '--reverse', mainRef, '^' + c.cut]) || '').split('\n').filter(Boolean)) {
    const k = landingKind(L);
    if (k.kind === 'direct') continue;
    const d = messageDecisions(git(['log', '-1', '--format=%B', L]));
    out.push('', '## Landing ' + L.slice(0, 7) + ': ' + k.subject, '');
    if (d) out.push(...d);
    else out.push('No decision list: read what it decided from its changes.', '', changesOf(L + '^1', L, excl));
    landings.push({ commit: L, subject: k.subject, decisions: d ? d.length : 0 });
  }
  const file = path.resolve(o['--out']);
  fs.writeFileSync(file, out.join('\n') + '\n');
  return { file, cut: c.cut, tip: c.tip, thisPr: own ? 'decisions' : 'text and changes', landings };
}

// ---- output ------------------------------------------------------------------------
// A flag from --since carries `landing` (its short sha and subject), so each
// line says which landing dropped it when several are checked at once.
function plainLine(f) {
  const at = f.landing ? 'landing ' + f.landing + ': ' : '';
  if (f.rule === 'cut') return at + 'cut: ' + f.message;
  if (f.rule === 1) return at + f.file + ': "' + f.line + '" was added by ' + f.addedIn + ' after this branch was cut, and this landing removes it';
  return at + f.file + ': "' + f.line + '" is this branch\'s own line (' + f.addedBy.slice(0, 7) + ')' + (f.missing > 1 ? ', ' + f.missing + ' copies,' : '') + ' and it does not make it into the landing';
}
function finish(result, flags, suppressed, notes) {
  result.flagged = flags.length;
  result.keptOnPurpose = suppressed;
  result.notes = notes;
  process.stdout.write(JSON.stringify(result) + '\n');
  for (const f of flags) process.stderr.write(plainLine(f) + '\n');
  for (const n of notes) process.stderr.write('note: ' + n + '\n');
  const byRule = { 1: 0, 2: 0, cut: 0 };
  for (const f of flags) byRule[f.rule]++;
  process.stderr.write(flags.length
    ? 'merge-check: ' + flags.length + ' flagged (rule 1: ' + byRule[1] + ', rule 2: ' + byRule[2] + ', cut: ' + byRule.cut + ')' + (suppressed ? ', ' + suppressed + ' kept on purpose' : '') + '\n'
    : 'merge-check: clean' + (suppressed ? ' (' + suppressed + ' kept on purpose)' : '') + '\n');
  return flags.length ? 1 : 0;
}

// ---- arguments ---------------------------------------------------------------------
const VALUE_FLAGS = new Set(['--before', '--after', '--cut', '--tip', '--kept', '--since', '--main', '--pr', '--pr-body', '--mark', '--out', '--head', '--timeout', '--bring-home', '--host']);
const OPTIONAL_VALUE_FLAGS = new Set(['--record-cut', '--style']);
const BARE_FLAGS = new Set(['--landing', '--marker', '--decisions', '--wait', '--write']);
function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (Object.prototype.hasOwnProperty.call(o, a)) throw new UsageError('given twice: ' + a);
    if (VALUE_FLAGS.has(a)) {
      if (i + 1 >= argv.length || (argv[i + 1].startsWith('--') && argv[i + 1] !== '-')) throw new UsageError('missing value for ' + a);
      o[a] = argv[++i];
    } else if (OPTIONAL_VALUE_FLAGS.has(a)) {
      o[a] = (i + 1 < argv.length && !argv[i + 1].startsWith('--')) ? argv[++i] : true;
    } else if (a === '--changelog-place') {
      if (i + 2 >= argv.length) throw new UsageError('--changelog-place takes a changelog file and a block file');
      o[a] = [argv[++i], argv[++i]];
    } else if (BARE_FLAGS.has(a)) o[a] = true;
    else throw new UsageError('unknown argument: ' + a);
  }
  return o;
}

function main(argv) {
  const o = parseArgs(argv);
  if (o['--write'] && !o['--changelog-place']) throw new UsageError('--write goes with --changelog-place');
  if (o['--host'] !== undefined && o['--host'] !== 'gh' && o['--host'] !== 'glab') throw new UsageError('--host takes gh or glab');
  HOST_ANSWER = o['--host'] || null;
  const top = gitTry(['rev-parse', '--show-toplevel']);
  if (!top) throw new UsageError('not inside a git repository');
  TOP = top.trim();
  const notes = [];
  if (o['--changelog-place']) {
    const [cl, block] = o['--changelog-place'];
    const place = o['--write'] ? changelogWrite : changelogPlace;
    return finish(Object.assign({ mode: 'changelog-place' }, place(path.resolve(cl), path.resolve(block))), [], 0, notes);
  }
  if (o['--wait']) {
    const r = waitMergeable(o);
    process.stdout.write(JSON.stringify(Object.assign({ mode: 'wait' }, r)) + '\n');
    if (r.ready) {
      process.stderr.write('merge-check: #' + r.pr + ' is mergeable at ' + r.head.slice(0, 7) + ' (' + r.polls + ' read' + (r.polls === 1 ? '' : 's') + ': ' + r.seen.join(', ') + ')\n');
      return 0;
    }
    const why = !r.open ? 'it is no longer open (' + (r.state || 'no state reported') + ')'
      : r.hostHead !== r.head ? 'the host still has ' + (r.hostHead ? r.hostHead.slice(0, 7) : 'no head') + ', not the pushed ' + r.head.slice(0, 7) + ' (' + r.status + ')'
      : 'the host still says ' + r.status;
    process.stderr.write('merge-check: #' + r.pr + ' is not mergeable at ' + r.head.slice(0, 7) + ' after ' + Math.round(r.waitedMs / 1000) + ' s and ' + r.polls + ' read' + (r.polls === 1 ? '' : 's') + ': ' + why + '\n');
    return 1;
  }
  if (o['--pr-body'] && !o['--cut'] && !o['--decisions']) return finish(Object.assign({ mode: 'pr-body' }, missingParts(parseBody(readBodyArg(o['--pr-body'])), notes)), [], 0, notes);
  if (o['--pr'] && !o['--cut'] && !o['--decisions']) return finish(Object.assign({ mode: 'pr' }, missingParts(readPr(o['--pr']), notes)), [], 0, notes);
  if (o['--marker']) {
    const v = gitTry(['config', '--get', 'tk.landingChecked']);
    return finish({ mode: 'marker', marker: v ? v.trim() : null }, [], 0, notes);
  }
  if (o['--mark']) {
    const sha = resolveCommit(o['--mark']);
    if (!sha) throw new UsageError('--mark ' + o['--mark'] + ' does not name a commit');
    git(['config', 'tk.landingChecked', sha]);
    return finish({ mode: 'mark', marker: sha, written: true }, [], 0, notes);
  }
  if (o['--bring-home']) {
    const r = bringHome(o['--bring-home']);
    process.stdout.write(JSON.stringify(Object.assign({ mode: 'bring-home' }, r)) + '\n');
    for (const f of r.differs) process.stderr.write(f + ': the main copy already has a different file there, which was kept; this copy is not home\n');
    for (const f of r.leftover) process.stderr.write(f + ': left over (not a record, or not committed); removing the worktree deletes it\n');
    for (const f of r.ignored) process.stderr.write(f + ': ignored and not a record, so it stays in the worktree; removing the worktree deletes it\n');
    const listed = r.differs.length + r.leftover.length;
    process.stderr.write('merge-check: ' + r.copied + ' copied, ' + (r.refreshed ? r.refreshed + ' refreshed, ' : '') + r.same + ' already home' +
      (listed ? ', ' + r.differs.length + ' differ, ' + r.leftover.length + ' left over' : '') +
      (r.ignored.length ? ', ' + r.ignored.length + ' other ignored' : '') + (r.manifest ? '; record: ' + r.manifest : '') + '\n');
    return listed ? 1 : 0;
  }
  const mainRef = defaultMain(o['--main']);
  if (o['--record-cut']) {
    const b = o['--record-cut'] === true ? currentBranch() : o['--record-cut'];
    return finish(Object.assign({ mode: 'record-cut', main: mainRef }, recordCut(b, mainRef)), [], 0, notes);
  }
  if (o['--style']) return finish(Object.assign({ mode: 'style', main: mainRef }, style(mainRef, o['--style'] === true ? undefined : o['--style'])), [], 0, notes);
  const excl = excludeSpecs(generatedPaths(notes));
  const kept = makeKept(mainRef, o['--kept']);
  if (o['--landing']) {
    const c = {};
    for (const k of ['before', 'after', 'cut', 'tip']) {
      if (o['--' + k] === undefined) throw new UsageError('--landing needs --' + k);
      c[k] = resolveCommit(o['--' + k]);
      if (!c[k]) throw new UsageError('--' + k + ' ' + o['--' + k] + ' does not name a commit');
    }
    const r = checkLanding(c, mainRef, excl, kept, notes);
    if (!changedFiles(c.before, c.after, excl).length) notes.push('the landing changes nothing on ' + mainRef + ' outside generated paths and submodule pointers');
    // Listed, never flagged (#258 item 1): /merge names the deleted files and
    // saves the main folder's copy of each untracked one around the landing.
    const deleted = deletedFiles(c.before, c.after, excl);
    const untracked = ignoredAt(c.after, deleted);
    for (const f of untracked) notes.push(f + ' is deleted by this landing and ignored on the branch: the branch stopped tracking it, and every other checkout\'s copy goes when the landing reaches it');
    return finish({ mode: 'landing', main: mainRef, before: c.before, after: c.after, cut: c.cut, tip: c.tip, deleted, untracked, flags: r.flags }, r.flags, r.suppressed, notes);
  }
  if (o['--since']) {
    const r = since(o['--since'], mainRef, excl, kept, notes);
    const flags = [].concat.apply([], r.landings.map((l) => l.flags.map((f) => Object.assign({ landing: l.commit.slice(0, 7) + ' (' + l.subject + ')' }, f))));
    const notCheckable = r.landings.filter((l) => l.rule1 !== 'checked').length;
    if (notCheckable) notes.push(notCheckable + ' landing(s) could not be checked for rule 1; see each landing\'s rule1 field');
    return finish({ mode: 'since', main: mainRef, since: resolveCommit(o['--since']), landings: r.landings, directCommits: r.directCommits }, flags, r.suppressed, notes);
  }
  if (o['--decisions']) {
    const r = decisionsFile(o, mainRef, excl);
    if (!r.landings.length) notes.push('no landing reached ' + mainRef + ' after the cut, so there is nothing to contradict');
    return finish(Object.assign({ mode: 'decisions', main: mainRef }, r), [], 0, notes);
  }
  if (o['--cut']) {
    let body = null;
    if (o['--pr-body']) body = parseBody(readBodyArg(o['--pr-body']));
    else if (o['--pr']) body = readPr(o['--pr']);
    const r = cutFor(o['--cut'], mainRef, body);
    r.onMain = r.cut ? isAncestor(r.cut, resolveCommit(mainRef)) : false;
    return finish(Object.assign({ mode: 'cut', main: mainRef }, r), [], 0, notes);
  }
  throw new UsageError('no mode given');
}

if (require.main === module) {
  let code;
  try { code = main(process.argv.slice(2)); }
  catch (e) {
    process.stderr.write('merge-check: ' + (e && e.message ? e.message : String(e)) + '\n');
    if (e instanceof UsageError) process.stderr.write(USAGE + '\n');
    code = 2;
  }
  process.exitCode = code;
}

module.exports = { parseBody, parseKept, changelogPlace, keyText };
