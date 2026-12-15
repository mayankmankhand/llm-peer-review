#!/usr/bin/env node
'use strict';
//
// correction-ledger.js - record what the human corrected, count it later. (issue #157)
//
// Why this exists:
//   The toolkit fixes problems at the first sighting and never counts them, so a
//   one-off and a recurring pattern look identical. LESSONS.md holds 60+ entries
//   with no frequencies attached, and its own capture rule already assumes counting
//   ("Claude repeated a mistake", "the user typed the same correction twice") while
//   having no counter. This script is the counter.
//
//   The unit is a HUMAN INTERVENTION: Claude produced or asserted something and the
//   user pushed back or asked for something different. Reviews are deliberately NOT
//   logged here: a review writes a durable report every run, so "have I seen this
//   before?" is already answerable for findings and unanswerable for corrections.
//   This ledger instruments the half that has no instrument.
//
// Two-stage coding, borrowed from qualitative error analysis:
//   1. OPEN CODE, written at capture time, free text, in the user's own words.
//      Never a pick from a list: the categories do not exist yet, and a judgment
//      made at n=1 is uninformed.
//   2. AXIAL CODE, assigned later by /error-analysis across the whole corpus, once
//      patterns are actually visible.
//
// PRIVACY - the single most important property of this file:
//   `produced`, `correction`, `trigger` and `rewrite` are the PRIVATE LAYER (the
//   last two since #229: what had been asked, and the user's own wording of what
//   they wanted). They hold near-verbatim quotes and can contain anything the user
//   typed. They are never included in a rollup, never rendered into an artifact,
//   and never sent anywhere. The rollup is built from shareable(), an explicit
//   whitelist projection, so reading a private field into a rollup is not
//   expressible rather than merely discouraged. All four are hard-truncated on
//   write, so a long pasted block can never land in the ledger wholesale. The ONE
//   read path back to them is --evidence, which prints one category's rows only
//   for the repo it runs in; runEvidence() says how that is enforced.
//
// Storage is PER MACHINE, outside any repo, under ~/.claude/ (or the absolute folder
// named by TK_LEDGER_DIR, for test runs; see the storage paths below). Every row
// carries the repo it came from, so repo-specific and cross-repo questions are both a
// filter on one dataset rather than a decision made at write time (when n=1 makes it
// unanswerable).
//
// Append-only JSONL throughout, mirroring render-html.js's index: one JSON line per
// record via fs.appendFileSync, never read-then-rewrite, so concurrent sessions
// cannot clobber each other. Axial codes therefore live in a SEPARATE map file and
// are joined at rollup time; rewriting rows in place would break that guarantee.
//
// Zero external dependencies (Node built-ins only), so it adds nothing to the
// quarantined .claude/scripts/package.json.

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
const fs = require('fs');
const os = require('os');
const path = require('path');

function die(msg) {
  console.error('correction-ledger.js: ' + msg);
  process.exit(1);
}

// --- storage paths (per machine, outside every repo) ---
//
// TK_LEDGER_DIR moves the files this script writes (ledger, heartbeat, rollup,
// axial map, and since #229 the fix records and the backfill side file) into
// another folder (#182). A chained /document in a scratch or test
// project otherwise records its heartbeat in the real ~/.claude/, and the rollup
// then reports that capture has run on a machine where no real project ever
// captured. Only an absolute path is used: a relative one would land wherever the
// command happened to start, so it is ignored with one warning. The transcript root
// deliberately stays under the real home, so capture still reads the session's real
// transcripts; only where its results go moves.
const HOME_CLAUDE_DIR = path.join(os.homedir(), '.claude');
function ledgerDir() {
  const moved = process.env.TK_LEDGER_DIR;
  if (!moved) return HOME_CLAUDE_DIR;
  if (!path.isAbsolute(moved)) {
    console.error('correction-ledger.js: TK_LEDGER_DIR is not an absolute path, so it was ignored and ' +
      HOME_CLAUDE_DIR + ' is used: ' + JSON.stringify(moved));
    return HOME_CLAUDE_DIR;
  }
  return path.resolve(moved);
}
const LEDGER_DIR = ledgerDir();
const LEDGER_PATH = path.join(LEDGER_DIR, 'correction-ledger.jsonl');
const HEARTBEAT_PATH = path.join(LEDGER_DIR, 'correction-heartbeat.jsonl');
const ROLLUP_PATH = path.join(LEDGER_DIR, 'correction-rollup.json');
const AXIAL_MAP_PATH = path.join(LEDGER_DIR, 'correction-axial-map.json');
// Fix records (#229): one line per fix that landed, shareable fields only, read by
// the rollup to put a rate before and after each one.
const FIXES_PATH = path.join(LEDGER_DIR, 'correction-fixes.jsonl');
// Filled-in request and rewrite fields for rows written before those fields
// existed (#229). PRIVATE, like the ledger's own private layer: keyed by a row's
// `at` and `session`, joined back on only by --evidence, never by the rollup.
const BACKFILL_PATH = path.join(LEDGER_DIR, 'correction-backfill.jsonl');
const TRANSCRIPT_ROOT = path.join(HOME_CLAUDE_DIR, 'projects');

// Presence of this file in a repo means: never log anything from this repo. Checked
// before any write, so opted-out work is never captured rather than captured and
// redacted. A marker file (not a setting) so a downstream user can create it with
// `touch` and see it in `git status`.
const OPT_OUT_MARKER = path.join('.claude', '.no-correction-log');

// Hard caps on the private layer. Enforced here rather than requested in a prompt,
// because a prompt's user-facing message is not enforcement.
const MAX_PRIVATE_FIELD = 300;
const MAX_OPEN_CODE = 400;
// The owner's own rewrite is the one private field copied rather than summarized
// (#229), and a reworded paragraph or a set of bullets runs longer than a summary:
// 1,200 is the limit the scan already reads a human message at.
const MAX_REWRITE = 1200;
// What the human had asked for, as the scan hands it to the extractor: the same
// context limit as the assistant output beside it.
const MAX_ASKED = 800;

// The stages a row can name: the extractor's own list (correction-extractor.md),
// plus `unknown` for a row that names none (#229). `stage` is on the shareable
// whitelist, so it is checked against this list on write AND on projection: a
// value that was only trimmed to 40 characters was a free-text channel straight
// through the whitelist, the hole `at` had before isoOrNull(). The first five are
// toolkit stages, which the rollup's home verdict counts.
const STAGES = ['explore', 'create-plan', 'execute', 'review', 'document', 'other', 'unknown'];
const TOOLKIT_STAGES = ['explore', 'create-plan', 'execute', 'review', 'document'];
// What starts a toolkit stage in a session: a typed command, in either spelling,
// or the Skill call of a stage that was chained into. A review kind run on its
// own, such as review-code, is the review stage.
const STAGE_NAME = '(?:tk:)?(?:(' + TOOLKIT_STAGES.join('|') + ')|(review)-[a-z]+)';
const STAGE_START_COMMAND = new RegExp('^/' + STAGE_NAME + '(?:\\s|$)');
const STAGE_START_SKILL = new RegExp('^' + STAGE_NAME + '$');

// Fix records and rates (#229). A fix lives in one of three homes; a toolkit fix
// names the release that ships it; its label is a few words the user writes.
const HOMES = ['project', 'global', 'toolkit'];
const SEMVER = /^\d+\.\d+\.\d+$/;
const MAX_FIX_LABEL = 120;
// A before/after comparison over fewer cycles than this on either side is noise:
// the rollup says so with `enough_cycles`, so the skill never has to judge it.
const MIN_CYCLES_TO_JUDGE = 5;

// --- parse args (no dependency on an arg-parsing library) ---
const argv = process.argv.slice(2);
const opts = {
  candidates: false, add: false, heartbeat: false,
  rollup: false, showRollup: false, setAxial: false, evidence: false, recordFix: false,
  backfillCandidates: false, addBackfill: false, cycleTime: false, discard: false,
  data: '', since: '', until: '', session: '', candidateCount: '', addedCount: '', category: '',
  home: '', label: '', version: '',
  // The candidates hand-off file: where --out saves a list, and what --discard removes.
  outGiven: false, out: '', discardPath: ''
};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--candidates') opts.candidates = true;
  else if (a === '--add') opts.add = true;
  else if (a === '--heartbeat') opts.heartbeat = true;
  else if (a === '--rollup') opts.rollup = true;
  else if (a === '--show-rollup') opts.showRollup = true;
  else if (a === '--set-axial') opts.setAxial = true;
  else if (a === '--evidence') opts.evidence = true;
  else if (a === '--record-fix') opts.recordFix = true;
  else if (a === '--backfill-candidates') opts.backfillCandidates = true;
  else if (a === '--add-backfill') opts.addBackfill = true;
  else if (a === '--cycle-time') opts.cycleTime = true;
  else if (a === '--discard') { opts.discard = true; opts.discardPath = argv[++i] || ''; }
  else if (a === '--out') { opts.outGiven = true; opts.out = argv[++i] || ''; }
  else if (a === '--until') opts.until = argv[++i] || '';
  else if (a === '--category') opts.category = argv[++i] || '';
  else if (a === '--home') opts.home = argv[++i] || '';
  else if (a === '--label') opts.label = argv[++i] || '';
  else if (a === '--version') opts.version = argv[++i] || '';
  else if (a === '--data') opts.data = argv[++i] || '';
  else if (a === '--since') opts.since = argv[++i] || '';
  else if (a === '--session') opts.session = argv[++i] || '';
  else if (a === '--candidate-count') opts.candidateCount = argv[++i] || '';
  else if (a === '--added-count') opts.addedCount = argv[++i] || '';
  else die('unknown argument: ' + a);
}

const modes = ['candidates', 'add', 'heartbeat', 'rollup', 'showRollup', 'setAxial', 'evidence', 'recordFix',
  'backfillCandidates', 'addBackfill', 'cycleTime', 'discard']
  .filter(function (m) { return opts[m]; });
if (modes.length === 0) {
  die('need one of --candidates, --add, --heartbeat, --rollup, --show-rollup, --set-axial, --evidence, ' +
    '--record-fix, --backfill-candidates, --add-backfill, --cycle-time, --discard');
}
if (opts.until && !opts.cycleTime) die('--until goes with --cycle-time');
if (modes.length > 1) die('modes are mutually exclusive, got: ' + modes.join(', '));
// --out saves a candidate list, so it goes only with the two modes that make
// one. Said before anything runs: a heartbeat written beside a refused option
// would mark a scan done that never handed its list to anyone.
if (opts.outGiven && !(opts.candidates || opts.backfillCandidates)) die('--out goes with --candidates or --backfill-candidates');
if (opts.outGiven && !opts.out) die('--out needs the path of the file to save the list to');

const cwd = process.cwd();

// Run a git command from cwd, returning trimmed stdout or null on any failure.
// Mirrors the pattern in session-init.js: argument array (never an interpolated
// string), stderr discarded, and a null return rather than a throw.
function gitIn(dir, args) {
  try {
    return execProgram('git', args, { cwd: dir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) { return null; }
}
function git(args) { return gitIn(cwd, args); }

// The working copy's root, so a run started from a subdirectory behaves the same
// as one started from the top. Falls back to cwd outside a git checkout.
const repoRoot = git(['rev-parse', '--show-toplevel']) || cwd;

// The MAIN working copy, which is where an opt-out marker lives even when this
// run is inside a linked worktree. `--git-common-dir` points at the main repo's
// .git, so its parent is that working copy. In the main copy it equals repoRoot.
//
// The answer is resolved against cwd here rather than requested absolute with
// `--path-format=absolute`. That flag only exists from git 2.31, and an older
// rev-parse does not reject an option it does not know: it echoes it on its own
// line and carries on, so the answer here became two lines, its dirname pointed
// nowhere, and the main copy's marker was never looked at from a worktree - the
// same privacy control failing open, this time keyed to the git version
// (holistic review, R22). git prints ".git" from the top of the main copy,
// "../.git" from a subdirectory, and an absolute path from inside a worktree;
// path.resolve() accepts all three, exactly as render-html.js does for its index.
function mainWorktreeRoot() {
  const common = git(['rev-parse', '--git-common-dir']);
  if (!common) return repoRoot;
  return path.dirname(path.resolve(cwd, common));
}

// Repo identity for counting and for the evidence read (#229). A row or heartbeat
// stores `repo_path`, the WORKING COPY it was written from. That is the right key
// for a capture window (a worktree's transcripts live under its own path) and the
// wrong one for counting repos: a worktree counted as a repo of its own, and every
// project's worktrees named `worktree-1` merged under one label. mainRootOf() maps
// a stored working-copy path to the main working copy it belongs to:
//   - a path that still exists asks git for its common directory, whose parent is
//     the main copy (the LAST line, because a git older than 2.31 echoes the
//     --path-format flag on a line of its own, as mainWorktreeRoot() notes);
//   - a path that is gone and sat under a `.claude/worktrees/` folder was a removed
//     worktree, so the main copy is everything before the first such folder (the
//     outermost one, so a worktree nested inside a worktree still lands on it);
//   - anything else is its own root.
// The answer is a real path, so two spellings of one folder compare equal.
const rootCache = new Map();
function realOr(p) {
  try { return fs.realpathSync(p); } catch (e) { return p; }
}
function mainRootOf(p) {
  if (typeof p !== 'string' || !p || !path.isAbsolute(p)) return null;
  if (rootCache.has(p)) return rootCache.get(p);
  const abs = path.resolve(p);
  let root = abs;
  if (fs.existsSync(abs)) {
    const out = gitIn(abs, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (out) {
      const lines = out.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      if (lines.length) root = path.dirname(path.resolve(abs, lines[lines.length - 1]));
    }
  } else {
    const marker = path.sep + '.claude' + path.sep + 'worktrees' + path.sep;
    const at = abs.indexOf(marker);
    if (at > 0) root = abs.slice(0, at);
  }
  root = realOr(root);
  rootCache.set(p, root);
  return root;
}

// The readable repo name for a stored record: its main copy's folder name when it
// carries a path, the stored name for a record written before repo_path existed.
// Derived here, never taken from the record's own `repo`, so it is safe on the
// shareable whitelist. It is still a label, not a key: two different projects with
// the same folder name share it.
function repoLabelOf(record) {
  const root = mainRootOf(record && record.repo_path);
  if (root) return path.basename(root);
  return (record && typeof record.repo === 'string') ? record.repo : '';
}

// Identity. `repo` stays the readable folder name because it is what a human
// reads in a rollup. It is NOT unique: two projects can share a basename, and
// before repo_path existed that collision let one project's heartbeat set
// another's capture window. `repo_path` is the real key; `repo` is the label.
// New rows and heartbeats carry the main copy's name (#229), so a row written in
// a worktree reads as the repo it belongs to; `repo_path` keeps the working copy.
const repoName = path.basename(repoRoot);
const repoPath = repoRoot;
const repoLabel = repoLabelOf({ repo_path: repoPath }) || repoName;

// This folder's main working copy as a real path, or null outside a git
// repository (#229). The evidence read compares every row's resolved root with
// this one value, so it can only ever print the rows of the repo it runs in.
function thisMainRoot() {
  const common = git(['rev-parse', '--git-common-dir']);
  if (!common) return null;
  const lines = common.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
  if (!lines.length) return null;
  return realOr(path.dirname(path.resolve(cwd, lines[lines.length - 1])));
}

// ==========================================================================
// Shared helpers
// ==========================================================================

// Opt out is checked at the repo root AND at the main working copy's root, not
// at cwd. The marker is untracked by design and `/worktree` does not copy it, so
// a cwd-only check let an opted-out repo produce opted-in worktrees - a privacy
// control failing open, silently, which is the worst way for one to fail.
function optedOut() {
  const roots = [repoRoot, mainWorktreeRoot(), cwd];
  for (let i = 0; i < roots.length; i++) {
    if (roots[i] && fs.existsSync(path.join(roots[i], OPT_OUT_MARKER))) return true;
  }
  return false;
}

// A heartbeat belongs to this project when its recorded path matches. Rows
// written before repo_path existed carry only a name, so they fall back to the
// name comparison rather than being silently dropped from the history.
function isThisRepo(record) {
  if (record.repo_path) return record.repo_path === repoPath;
  return record.repo === repoName;
}

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  const lines = fs.readFileSync(file, 'utf-8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // A torn or hand-edited line is skipped rather than fatal: one bad row must
    // not make the whole ledger unreadable.
    try { out.push(JSON.parse(line)); } catch (e) { /* skip */ }
  }
  return out;
}

function appendJsonl(file, record) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf-8');
}

// Remove the caller's hand-off file, but ONLY when it lives in the temp
// directory. The file holds both private fields UNtruncated, and its path is
// chosen by whoever called this rather than fixed here, so deleting it the
// moment it has been consumed is the cheapest way to keep it from lingering
// somewhere it should not. The same two facts cut the other way, though: the
// script runs under a pre-approved permission, any JSON array reads cleanly,
// and an unguarded unlink turned `--data package.json` typed by mistake into a
// deleted project file (holistic review, R2). Every documented hand-off lives in
// a fresh mktemp folder under /tmp (correction-rows.json from document.md,
// correction-backfill-rows.json from the error-analysis skill), so the temp
// directory is the only place this script is entitled to delete from. Anywhere else the file is left
// alone and one stderr line says so, because the private layer in it is still
// worth cleaning up by hand. Both sides are compared as real paths so a
// symlinked temp directory (macOS) compares equal to itself. A failure to
// unlink is not worth failing the write over.
function removeHandoff(file) {
  let real;
  try { real = fs.realpathSync(file); } catch (e) { return; } // already gone
  if (!inTempDir(real)) {
    console.error('correction-ledger.js: left ' + file + ' in place: it is outside the temp directory, so it is not this script\'s to delete');
    return;
  }
  try { fs.unlinkSync(file); } catch (e) { /* best effort */ }
}

// Whether `real` lies under `base`, both given as real paths. A folder is not
// inside itself.
function isInside(base, real) {
  const rel = path.relative(base, real);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

// Whether a real path lies inside the temp directory: os.tmpdir() or /tmp, each
// compared as a real path, so a symlinked temp directory (macOS) compares equal
// to itself. /tmp counts wherever the system temp folder points, because the
// documented hand-off folders all come from `mktemp -d /tmp/...`.
function inTempDir(real) {
  return [os.tmpdir(), '/tmp'].some(function (root) {
    let base;
    try { base = fs.realpathSync(root); } catch (e) { return false; }
    return isInside(base, real);
  });
}

// --- the candidates hand-off file (--out, --discard) ---
//
// The candidate list holds near-verbatim text of what the user typed, and a
// reader with a fresh context judges it. Until this file existed the only way to
// hand the list over was through the session's own context: the script printed
// it and the session retyped it into the reader's prompt, about 9 KB at a time,
// and on 2026-11-18 one candidate gained a clause on the way. With --out the
// script saves the list itself and prints only counts, the session passes the
// reader a path, and --discard removes the file once the read is over.
//
// The file may live in exactly one kind of place. The same check serves saving
// and removing, because this script runs under a permission approved in advance
// and the caller chooses both paths:
//   - its name is correction-candidates.json, so nothing else can be written or
//     removed through these two options;
//   - its folder is one of its own inside the temp directory, where a fresh
//     `mktemp -d /tmp/...` folder always lands, so two sessions never share it
//     (the temp directory itself does not count: every session shares that);
//   - that folder is outside the project, its working copy and its main copy
//     alike, even when the project itself sits under the temp directory: a
//     landing or an upload carries a project's untracked files, and this text
//     must not travel with them.
// Returns { file }, the path to use, or { error } with one line saying which
// rule refused it; `gone` is set too when the folder itself does not exist. The
// reasons name no path: they are read by a model, and a folder's name is not
// text this script vouches for.
const HANDOFF_NAME = 'correction-candidates.json';
function candidatesHandoff(given) {
  const target = path.resolve(cwd, given);
  if (path.basename(target) !== HANDOFF_NAME) return { error: 'the file must be named ' + HANDOFF_NAME };
  let folder;
  try { folder = fs.realpathSync(path.dirname(target)); }
  catch (e) { return { gone: true, error: 'its folder does not exist; make one with mktemp -d first' }; }
  if (!inTempDir(folder)) {
    return { error: 'it is outside the temp directory: its folder must be one of its own inside the system temp folder or /tmp' };
  }
  const roots = [repoRoot, thisMainRoot()].filter(Boolean).map(realOr);
  if (roots.some(function (root) { return folder === root || isInside(root, folder); })) {
    return { error: 'it is inside the project, where a landing or an upload could carry it away' };
  }
  return { file: path.join(folder, HANDOFF_NAME) };
}

// With --out: the checked path a list will be saved to, or a refusal before
// anything is scanned. Without it: null, and the list prints as it always has.
function prepareOut() {
  if (!opts.outGiven) return null;
  const checked = candidatesHandoff(opts.out);
  if (checked.error) die('--out refused: ' + checked.error + '. Nothing was scanned and nothing was saved.');
  if (fs.existsSync(checked.file)) die('--out refused: a file already exists at that path; make a fresh folder and run again. Nothing was scanned and nothing was saved.');
  return checked.file;
}

// Print a candidates result. With --out (`outFile` set), save all of it to the
// hand-off file and print it without the list: the same fields, `candidateCount`
// in the list's place, and `savedTo` when a file was written. An empty list
// saves no file, so there is nothing to hand over and nothing to remove. The
// write is create-only and owner-only: it never replaces a file, never follows
// a link left at the path, and no other account on the machine can read it.
function emitCandidates(result, outFile) {
  const full = JSON.stringify(result, null, 2) + '\n';
  if (outFile === null) { process.stdout.write(full); return; }
  const summary = {};
  Object.keys(result).forEach(function (k) { if (k !== 'candidates') summary[k] = result[k]; });
  summary.candidateCount = result.candidates.length;
  if (result.candidates.length > 0) {
    try { fs.writeFileSync(outFile, full, { encoding: 'utf-8', flag: 'wx', mode: 0o600 }); }
    catch (e) {
      if (e && e.code === 'EEXIST') die('--out refused: a file already exists at that path; make a fresh folder and run again. Nothing was saved.');
      die('--out could not save the list: ' + (e && e.message) + '. Nothing was saved.');
    }
    summary.savedTo = outFile;
  }
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
}

function truncate(value, max) {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : s.slice(0, max - 3) + '...';
}

// Like truncate(), but keeps line breaks (#229): a rewrite's structure, a bullet
// list or a reworded paragraph, is part of what the owner wrote. Runs of spaces
// still collapse, CRLF becomes LF, and three or more breaks become two.
function truncateText(value, max) {
  const s = String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s.length <= max ? s : s.slice(0, max - 3) + '...';
}

// Accept a timestamp only when it really is one, otherwise fall back.
//
// This matters more than it looks. `at` is the one whitelisted field whose value
// comes from outside the script, so without this check it is a free-text channel
// straight through the projection below: the whitelist only holds if every field
// inside it is either derived here or format-validated on write.
function isoOrNull(value) {
  if (typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.test(value)) return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

// A stage name from the fixed list, whatever the caller wrote (#229). A command
// spelling ("/tk:review") is read as its stage, a missing value is `unknown`, and
// anything else is `other`: free text never survives, on write or on projection.
function normStage(value) {
  const v = String(value == null ? '' : value).trim().toLowerCase().replace(/^\//, '').replace(/^tk:/, '');
  if (!v) return 'unknown';
  return STAGES.indexOf(v) !== -1 ? v : 'other';
}

// THE privacy boundary. Everything downstream of the ledger reads rows through
// this projection, so the private fields (`produced`, `correction`, `trigger`,
// `rewrite`) cannot reach a rollup, a report, or anything that gets displayed.
// --evidence is the one reader that does not go through it, on purpose and under
// its own same-repo check. Adding a field here is a deliberate act, and every field
// added must be derived in this script or validated on write.
//
// `repo_path` is deliberately NOT here. It is an absolute path on this machine,
// which is exactly the kind of thing that should not travel into a rendered view.
// It exists only to tell two same-named projects apart when filtering heartbeats,
// which is done against raw records, never through this projection.
function shareable(row) {
  return {
    at: row.at,
    repo: repoLabelOf(row),        // derived from repo_path: the main copy's name (#229)
    kind: row.kind,
    scope: row.scope,
    stage: normStage(row.stage),   // checked against the list, so older rows cannot leak (#229)
    open_code: row.open_code,
    axial_code: row.axial_code == null ? null : row.axial_code
  };
}

// ==========================================================================
// Mode: --candidates (the deterministic pre-filter)
//
// Finds human turns that MIGHT be interventions, so a model only has to read those
// rather than the whole transcript. No judgment happens here; that is the point.
// Structural data comes from a script, not an LLM.
//
// The list prints to stdout. With --out <file> it is saved to the candidates
// hand-off file instead and only its counts print, so the text reaches the
// reader without passing through the caller: see candidatesHandoff().
// ==========================================================================

// Claude Code stores transcripts under ~/.claude/projects/<encoded-cwd>/. The
// encoding replaces path separators with hyphens. The second form is a fallback for
// paths containing characters the primary form leaves untouched.
function transcriptDir() {
  const candidates = [
    cwd.replace(/[/\\]/g, '-'),
    cwd.replace(/[^A-Za-z0-9]/g, '-')
  ];
  for (let i = 0; i < candidates.length; i++) {
    const dir = path.join(TRANSCRIPT_ROOT, candidates[i]);
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

// Top-level session transcripts only.
//
// EXCLUDING /subagents/ IS LOAD-BEARING. Subagent transcripts are prompts this
// toolkit wrote to itself, with no human in them, and they outnumber real session
// files roughly eight to one. Including them would fill the ledger with the
// toolkit talking to itself.
function sessionFiles(dir) {
  const out = [];
  (function walk(d) {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (let i = 0; i < entries.length; i++) {
      const p = path.join(d, entries[i].name);
      if (entries[i].isDirectory()) {
        if (entries[i].name === 'subagents') continue; // never descend
        walk(p);
      } else if (entries[i].name.endsWith('.jsonl')) {
        // Defence in depth, tested RELATIVE to the scan root. Testing the whole
        // absolute path would also match a project whose own directory is named
        // something like "subagents-lab", excluding every file and reporting the
        // result as "captured and found nothing" - a silent, permanent zero that
        // is indistinguishable from the honest answer.
        if (path.relative(dir, p).split(path.sep).indexOf('subagents') !== -1) continue;
        out.push(p);
      }
    }
  })(dir);
  return out;
}

// Wrapper tags the harness injects into entries that carry type "user", and
// into the queued messages read as one (asUserEntry, below). None of them are
// typed by a human: they are system reminders, slash-command expansion
// metadata, IDE events, and background-task notifications. They arrive in the same
// shape as a real turn, so without stripping them a single cycle's candidate list
// is mostly the toolkit talking to itself. Found on the first live capture run,
// where 11 of 18 candidates were task notifications.
//
// Stripped rather than rejected outright, because a real message can carry one of
// these alongside genuine text: an IDE "opened file" event is prepended to whatever
// the user actually typed in that turn, and that turn is a real intervention. An
// entry the harness stamps as machine-sent never gets this far (isMachineStamped,
// below): the tags cover machine text in entries that carry no such stamp.
const HARNESS_TAGS = [
  'system-reminder', 'task-notification', 'command-message', 'command-name',
  'command-args', 'command-contents', 'ide_selection', 'ide_opened_file',
  'ide_diagnostics', 'local-command-stdout', 'local-command-stderr'
];

// Entries Claude Code itself stamps as machine-sent (issue #230). A current
// transcript names the sender of every user entry: `origin.kind` is "human" for
// a message the person typed, "peer" for a report a subagent or another session
// sends back, "task-notification" for a background task's notice; `isMeta` marks
// text the harness injects, such as a skill's instructions as the Skill tool
// loads them (with the call's `sourceToolUseID`) or a note about an image;
// `isCompactSummary` marks the summary a compaction writes; and an entry with no
// origin may still carry `turnOrigin`. In the downstream cycle that raised #230,
// 23 of 23 candidates were such entries, and across this machine's transcripts
// since 2026-10-01 they were 213 of 534. A message queued while Claude works
// carries the same stamp inside its attachment; asUserEntry() lifts it here.
//
// The list is CLOSED, like the rest of this filter: only a stamp known to mean
// "not typed by a person" drops an entry. A missing stamp (an older Claude Code;
// the interrupt marker, which carries none) or an unknown one (a sender kind
// added later) keeps it. If Claude Code renames these fields, the scan goes back
// to offering the noise; it never starts dropping what a person typed.
const MACHINE_ORIGINS = ['peer', 'task-notification'];
const MACHINE_TURN_ORIGINS = ['peer', 'task_notification', 'system'];
function isMachineStamped(entry) {
  if (entry.isMeta === true || entry.isCompactSummary === true) return true;
  const kind = entry.origin && typeof entry.origin.kind === 'string' ? entry.origin.kind : null;
  if (kind !== null) return MACHINE_ORIGINS.indexOf(kind) !== -1;
  return typeof entry.turnOrigin === 'string' && MACHINE_TURN_ORIGINS.indexOf(entry.turnOrigin) !== -1;
}

// A message typed while Claude is still working (issue #235). The transcript
// does not store it as a user entry: it records an attachment of type
// queued_command whose `prompt` is what was typed (a string, or a list of
// content blocks like a user entry's content), with the sender stamp INSIDE the
// attachment (`attachment.origin`, `attachment.isMeta`), not on the entry where
// isMachineStamped() reads it. Machine text rides the same attachment: a
// subagent's report (origin peer, with isMeta) and a background task's notice
// (origin task-notification, or no stamp and its text wrapped in the
// task-notification tag). Across this machine's transcripts on 2026-10-13,
// 2,132 queued entries were 93 stamped human, 1,087 peer, 546
// task-notification, 405 unstamped task notices in their tags and 1 unstamped
// prompt; none of the 93 was also stored as a user entry, so reading them
// counts nothing twice.
//
// So a queued entry comes back in the shape of a user entry, its stamp lifted
// to where isMachineStamped() looks, and the scan treats it exactly like a
// message typed between turns: the same stamp list, tag strip, gates and
// interrupt pairing, and it becomes the request the next output answers. Every
// queued entry is lifted, not only the human-stamped ones, so the closed list
// keeps failing open: one with no stamp stays a candidate. The rest of the
// entry is kept as it is. Any other entry comes back unchanged.
function asUserEntry(entry) {
  const queued = entry && entry.type === 'attachment' && entry.attachment;
  if (!queued || queued.type !== 'queued_command') return entry;
  const lifted = Object.assign({}, entry, { type: 'user', message: { content: queued.prompt } });
  if (queued.origin !== undefined) lifted.origin = queued.origin;
  if (queued.isMeta !== undefined) lifted.isMeta = queued.isMeta;
  return lifted;
}

// A user entry's text as written, harness markup included.
function rawUserText(entry) {
  const content = entry.message && entry.message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    // A tool result is the harness talking, not the human.
    if (content.some(function (c) { return c.type === 'tool_result'; })) return null;
    return content.filter(function (c) { return c.type === 'text'; })
                  .map(function (c) { return c.text; }).join(' ');
  }
  return null;
}

// Strip harness-inserted markup so only what the human actually typed is examined.
function humanText(entry) {
  const text = rawUserText(entry);
  if (!text) return null;
  let clean = text;
  for (let i = 0; i < HARNESS_TAGS.length; i++) {
    const tag = HARNESS_TAGS[i];
    // Paired form first, then any self-closing or unclosed remnant of the same tag.
    clean = clean.replace(new RegExp('<' + tag + '(\\s[^>]*)?>[\\s\\S]*?<\\/' + tag + '>', 'g'), ' ');
    clean = clean.replace(new RegExp('<\\/?' + tag + '(\\s[^>]*)?\\/?>', 'g'), ' ');
  }
  clean = clean.replace(/\s+/g, ' ').trim();
  return clean || null;
}

// A slash command's full prompt text arrives as a user message. It is machine text,
// so it is not a human turn.
function isCommandExpansion(text) {
  return /\*\*Use this when:\*\*/.test(text) || /^ARGUMENTS:/m.test(text);
}

// A slash command the human ran: the invocation carries the harness's command
// tags (which humanText strips to nothing) and its expansion follows as machine
// text. Either one counts.
function isSlashCommand(entry, text) {
  const raw = rawUserText(entry);
  return (raw !== null && /<command-name>/.test(raw)) || (text !== null && isCommandExpansion(text));
}

// The request a slash command carried (#229): its invocation is harness tags,
// which humanText() strips to nothing, so the words are read from the tags
// themselves. Returns "/name args", or '' for an expansion or any other entry.
function commandRequest(entry) {
  const raw = rawUserText(entry);
  if (!raw) return '';
  const name = /<command-name>([\s\S]*?)<\/command-name>/.exec(raw);
  if (!name) return '';
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw);
  return (name[1] + (args ? ' ' + args[1] : '')).replace(/\s+/g, ' ').trim();
}

// This filter is NEGATIVE by design: it removes what is definitely not a human
// intervention and keeps everything else. It does not try to guess which turns are
// interventions, because that guess is exactly what fails.
//
// It was originally written the other way round, as a positive match on pushback
// words. Tested against a live session it caught 3 of 5 real interventions and
// missed two questions that challenged the work without containing a single
// pushback word ("should we keep it gitignored?", "how will downstream projects
// absorb this?"). A 40% miss rate, and a missed row is invisible forever because
// nothing downstream can detect a candidate that was never surfaced. A false
// candidate, by contrast, costs a few tokens in one extra read.
//
// So the asymmetry decides the shape: reject only the certain non-humans (machine
// text, bare acknowledgments, and the sender stamps isMachineStamped knows) and let
// the extractor judge the rest.
//
// The pushback list below survives as a HINT on each candidate, never as a gate,
// so the extractor can prioritize without the filter deciding anything.
const PUSHBACK = new RegExp([
  "\\bthat'?s not\\b", "\\bthis is not\\b", "\\bnot (correct|right|true|what)\\b",
  '\\bincorrect\\b', '\\bwrong\\b', '\\brevert\\b', '\\bundo\\b',
  '\\bno,', '\\bnope\\b', "\\bi (said|told you|meant)\\b",
  '\\bactually\\b', '\\binstead\\b', "\\bdon'?t\\b", '\\bstop\\b',
  '\\bwhy did you\\b', "\\bshouldn'?t\\b", "\\bisn'?t\\b", "\\baren'?t\\b",
  "\\bdoesn'?t\\b", "\\bdidn'?t\\b", '\\bbut\\b', '\\bhowever\\b',
  '\\bare you sure\\b', "\\bi don'?t think\\b", '\\brather than\\b',
  '\\bprefer\\b', '\\bmissed\\b', '\\bforgot\\b', '\\bagain\\b'
].join('|'), 'i');

// Bare acknowledgments that advance the loop without saying anything about the
// work. A message made only of these words carries no intervention to extract.
const PROCEDURAL = [
  'go', 'ok', 'okay', 'yes', 'yep', 'yeah', 'no', 'nope', 'sure', 'proceed',
  'continue', 'next', 'done', 'approved', 'approve', 'good', 'great', 'perfect',
  'thanks', 'thank', 'you', 'sounds', 'lgtm', 'ship', 'it', 'y', 'n', 'please'
];

function isProcedural(text) {
  // \p{L} rather than a-z: stripping non-ASCII would empty the word list for any
  // message written in a non-Latin script, and the branch below would then call a
  // real correction in Hindi, Japanese or Cyrillic a bare acknowledgment. That is
  // the failure this filter's whole design forbids, not the cheap one it accepts.
  const words = text.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  // Fail OPEN on no recognizable words. A message this long made only of symbols
  // or digits is unusual enough to be worth one extra read, and the asymmetry
  // that governs this whole file says a dropped candidate is the costlier error.
  if (words.length === 0) return false;
  if (words.length > 4) return false;   // long enough to be saying something
  return words.every(function (w) { return PROCEDURAL.indexOf(w) !== -1; });
}

function couldBeIntervention(text) {
  if (text.length < 15) return false;        // too short to carry a point
  if (isCommandExpansion(text)) return false; // machine text, not the human
  if (isProcedural(text)) return false;       // "go", "sounds good", "yes please"
  return true;                                // everything else: let a model judge
}

// The marker the harness writes when the human interrupts a turn (issue #220).
// It is not something the human typed, so it is never a candidate. It is the
// strongest sign the pre-filter has that a correction follows, so it points at
// the next human message instead: that message becomes a candidate even when
// it is short or procedural ("no" right after an interrupt IS the correction),
// and it is paired with the turn the human cut off. Emitting the bare marker
// and dropping the text behind it inverted the filter's purpose.
const INTERRUPT = /^\[Request interrupted by user( for tool use)?\]$/;

// How long after an interrupt a message in ANOTHER session file still counts as
// its follow-up, for a session that ends at the interrupt. In the case that
// raised #220 the next session began 9 seconds later. A wrong pairing costs the
// extractor one read; a missed one hides the correction for good.
const INTERRUPT_LINK_MS = 10 * 60 * 1000;

function assistantText(entry) {
  const content = entry.message && entry.message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter(function (c) { return c.type === 'text'; })
                  .map(function (c) { return c.text; }).join(' ');
  }
  return '';
}

function runCandidates() {
  const outFile = prepareOut(); // null without --out: the list is printed, as before
  const result = {
    repo: repoLabel, optedOut: optedOut(), everCaptured: false,
    // `scanned` separates "there was nothing to find" from "there was nothing to
    // look in". Both produce an empty candidate list, and without this field a
    // caller cannot tell them apart, so it records a heartbeat for a scan that
    // never happened and the ledger permanently reports a failed scan as a clean
    // one. A stderr line is not countable; this is.
    scanned: false,
    window: { from: null, to: new Date().toISOString() },
    candidates: [],
    // Interrupts no follow-up message could be found for, in their own session
    // or the next one (#220). Countable, like `scanned`: a correction typed
    // somewhere the scan cannot see is otherwise indistinguishable from none.
    interruptsWithoutFollowUp: 0
  };

  if (result.optedOut) {
    // Report it rather than silently returning nothing, so a caller can say why.
    emitCandidates(result, outFile);
    return;
  }

  const dir = transcriptDir();
  if (!dir) {
    emitCandidates(result, outFile);
    console.error('correction-ledger.js: no transcript directory for this project; nothing to scan');
    return;
  }
  result.scanned = true;

  // Window. Default is everything since this repo last captured, which is exactly
  // "not yet looked at". With no prior capture, fall back to the CURRENT session
  // only: this is forward-only by design and must not mine the whole backlog.
  const beats = readJsonl(HEARTBEAT_PATH).filter(isThisRepo);
  result.everCaptured = beats.length > 0;
  let files = sessionFiles(dir);
  let since = opts.since || null;
  if (!since && beats.length > 0) since = beats[beats.length - 1].at;
  if (!since) {
    // First run here: newest session file only.
    files = files
      .map(function (f) { return { f: f, m: fs.statSync(f).mtimeMs }; })
      .sort(function (a, b) { return b.m - a.m; })
      .slice(0, 1)
      .map(function (x) { return x.f; });
  }
  result.window.from = since;

  const scan = scanExchanges(files, since);
  result.interruptsWithoutFollowUp = scan.interruptsWithoutFollowUp;
  result.candidates = scan.exchanges.filter(function (x) { return x.kept; }).map(candidateOf);

  result.candidates.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
  emitCandidates(result, outFile);
}

// The one walk over a set of session files (review of #229, R15). Capture and the
// backfill both need each human message paired with the same context: the output
// it reacts to, the request behind that output, and, for a reply to an interrupt,
// the turn that was cut off, an interrupt in another session that this one's
// opening message answers included. The backfill once had its own copy of this
// walk, and the copy had already drifted (it read one session file, so it never
// saw that cross-session pairing), so both modes call this one. It returns EVERY
// human message inside the window as an exchange, in scan order; `kept` marks the
// ones capture keeps as candidates (they passed the length and procedural gates,
// or they answer an interrupt), and the backfill looks one up by its exact time
// whether capture kept it or not.
function scanExchanges(files, since) {
  const scan = { exchanges: [], interruptsWithoutFollowUp: 0 };
  const time = function (iso) { const t = Date.parse(iso); return isNaN(t) ? null : t; };
  const unanswered = []; // interrupts still pending when their file ended
  const answers = [];    // each file's opening entry, which another file's interrupt can link to
  for (let i = 0; i < files.length; i++) {
    let lines;
    try { lines = fs.readFileSync(files[i], 'utf-8').split('\n'); } catch (e) { continue; }
    let lastAssistant = '';
    // What the human asked for (#229): the newest request, and the one that came
    // before lastAssistant, which is the request behind the output a correction
    // reacts to. A fix needs the ask, not only the answer and the pushback.
    let lastHuman = '';
    let askedForLast = '';
    let pending = null;  // the latest interrupt no human text has answered yet
    let opened = false;  // whether this file's first human words have gone by
    let stage = 'other'; // the toolkit stage this session started last, `other` before any
    for (let j = 0; j < lines.length; j++) {
      const line = lines[j].trim();
      if (!line) continue;
      let entry;
      try { entry = JSON.parse(line); } catch (e) { continue; }
      // A message typed while Claude worked is read as a user entry (#235).
      entry = asUserEntry(entry);

      if (entry.type === 'assistant') {
        const t = assistantText(entry);
        if (t) { lastAssistant = t; askedForLast = lastHuman; }
        blocksOf(entry, 'tool_use').forEach(function (c) {
          const chained = c.name === 'Skill' && c.input ? STAGE_START_SKILL.exec(c.input.skill) : null;
          if (chained) stage = chained[1] || chained[2];
        });
        continue;
      }
      if (entry.type !== 'user') continue;
      // A message Claude Code stamps as machine-sent is skipped whole (#230): it
      // is never a candidate, never an interrupt's follow-up, never a session's
      // opener, and never a slash command that settles an interrupt.
      if (isMachineStamped(entry)) continue;

      // A null here (a tool result, or an entry that held only harness tags such
      // as a task notification) leaves a pending interrupt as it is.
      const text = humanText(entry);
      const command = isSlashCommand(entry, text);
      if (!text && !command) continue;
      // Only a session's opening entry can answer another session's interrupt:
      // a mid-session message in a session running side by side is about its
      // own work (review of the #220 cycle, R2). The opening entry is the first
      // human words or slash command, decided before the window check, so a
      // session that opened before the window has no opener in it.
      const marker = !command && INTERRUPT.test(text);
      const opener = !marker && !opened;
      if (!marker) opened = true;
      // Remember the request before the window check, so the first candidate
      // inside the window still knows what came before it. A command's expansion
      // is machine text: only its invocation names a request.
      const request = command ? commandRequest(entry) : (marker ? '' : text);
      if (request) lastHuman = request;
      const typed = command ? STAGE_START_COMMAND.exec(request) : null;
      if (typed) stage = typed[1] || typed[2];
      if (since && entry.timestamp && entry.timestamp < since) continue;
      if (marker) {
        // A second marker before any human text replaces the first: the
        // downstream case had two, two seconds apart, around one turn.
        pending = { at: entry.timestamp || null, file: files[i], assistant_said: lastAssistant, asked: askedForLast, stage: stage };
        continue;
      }
      if (command) {
        // The human's next move after an interrupt was a slash command, any
        // command, built-ins such as /model included: a correction it carried
        // sits in arguments this scan never reads, and a built-in carries none,
        // so the interrupt has no follow-up the scan can see. Counting it is
        // what makes that visible (the owner's decision in the review of the
        // #220 cycle, R6). The command itself is machine text, never a candidate.
        if (pending) { scan.interruptsWithoutFollowUp += 1; pending = null; }
        if (opener) answers.push({ file: files[i], at: entry.timestamp, command: true });
        continue;
      }
      // The wait inside a session is capped at the same window as across
      // sessions: words typed long after an interrupt are about something else
      // (R6). The interrupt is counted, and the words are judged as usual.
      if (pending) {
        const t0 = time(pending.at);
        const t = time(entry.timestamp);
        if (t0 !== null && t !== null && t - t0 > INTERRUPT_LINK_MS) {
          scan.interruptsWithoutFollowUp += 1;
          pending = null;
        }
      }

      const ex = {
        at: entry.timestamp || null,
        session: entry.sessionId || path.basename(files[i], '.jsonl'),
        // A hint for prioritization, never a gate. See the PUSHBACK comment above.
        has_pushback_marker: PUSHBACK.test(text),
        // Also a hint: this message is the first thing typed after an interrupt.
        after_interrupt: false,
        // Context for the extractor to read. These are NOT the stored row: the row's
        // private fields are short summaries the extractor writes, capped on --add.
        asked: truncate(askedForLast, MAX_ASKED),
        assistant_said: truncate(lastAssistant, 800),
        human_said: truncate(text, 1200),
        // Read from the session, because one exchange cannot show it and the
        // rollup's home verdict counts it. The extractor copies it onto the row.
        stage: stage,
        kept: false,       // the scan's own bookkeeping, dropped by candidateOf()
        file: files[i]
      };
      if (pending) {
        // The follow-up skips the length and procedural gates, and is paired
        // with the turn that was cut off rather than anything said since.
        ex.after_interrupt = true;
        ex.assistant_said = truncate(pending.assistant_said, 800);
        ex.asked = truncate(pending.asked, MAX_ASKED);
        ex.kept = true;
        pending = null;
        scan.exchanges.push(ex);
        continue;
      }
      ex.kept = couldBeIntervention(text);
      scan.exchanges.push(ex);
      if (opener) answers.push({ file: files[i], at: entry.timestamp, exchange: ex });
    }
    if (pending) unanswered.push(pending);
  }

  // A session that ends at the interrupt: the human often goes on in a new one.
  // Oldest interrupt first, each takes the earliest opening entry of another
  // file that comes after it within INTERRUPT_LINK_MS and that no earlier
  // interrupt took. A slash command there counts the interrupt, as it does
  // inside a session. The opening text is upgraded in place, and kept even if
  // the gates dropped it. The rest are counted, not guessed.
  unanswered.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
  unanswered.forEach(function (p) {
    const t0 = time(p.at);
    let best = null;
    if (t0 !== null) {
      answers.forEach(function (ans) {
        const t = time(ans.at);
        if (ans.taken || ans.file === p.file || t === null || t <= t0 || t - t0 > INTERRUPT_LINK_MS) return;
        if (best === null || t < time(best.at)) best = ans;
      });
    }
    if (!best) { scan.interruptsWithoutFollowUp += 1; return; }
    best.taken = true;
    if (best.command) { scan.interruptsWithoutFollowUp += 1; return; }
    best.exchange.after_interrupt = true;
    best.exchange.assistant_said = truncate(p.assistant_said, 800);
    best.exchange.asked = truncate(p.asked, MAX_ASKED);
    best.exchange.stage = p.stage;
    best.exchange.kept = true;
  });
  return scan;
}

// A candidate as --candidates prints it: the exchange without the scan's own fields.
function candidateOf(ex) {
  return {
    at: ex.at, session: ex.session, has_pushback_marker: ex.has_pushback_marker,
    after_interrupt: ex.after_interrupt, stage: ex.stage, asked: ex.asked, assistant_said: ex.assistant_said,
    human_said: ex.human_said
  };
}

// ==========================================================================
// Mode: --add (append accepted rows)
//
// Input is a JSON array of objects on --data, so the fields never have to survive
// shell quoting. `repo`, `repo_path`, `kind` and `axial_code` are derived here and
// a caller cannot influence them. `at` IS taken from the caller when it supplies
// one, because the original exchange's timestamp is more useful than the moment of
// writing, but only after isoOrNull() confirms it is a timestamp. Say this
// accurately: an earlier version of this comment claimed the script stamped `at`
// itself, and a comment that overstates a guarantee is worse than none.
// ==========================================================================

function runAdd() {
  if (!opts.data) die('--add requires --data <file> containing a JSON array of rows');
  if (optedOut()) {
    // Nothing is written. Not a redacted row, not an empty row: nothing.
    console.error('correction-ledger.js: ' + OPT_OUT_MARKER + ' present, wrote nothing for ' + repoName);
    process.stdout.write(JSON.stringify({ added: 0, optedOut: true }) + '\n');
    return;
  }

  let rows;
  try { rows = JSON.parse(fs.readFileSync(opts.data, 'utf-8')); }
  catch (e) { die('could not read --data as JSON: ' + e.message); }
  if (!Array.isArray(rows)) die('--data must contain a JSON array');
  if (rows.length === 0) {
    process.stdout.write(JSON.stringify({ added: 0, optedOut: false }) + '\n');
    return;
  }

  // Validate the WHOLE batch before writing anything, so --add is all-or-nothing.
  // Validating inside the append loop left earlier rows permanently written when a
  // later one failed, and the natural response to the error - fix that row and run
  // again - then re-appended them. Append-only storage has no rollback, so a
  // duplicated row is indistinguishable afterwards from a genuine recurrence, and
  // recurrence count is the single number this whole feature exists to produce.
  for (let i = 0; i < rows.length; i++) {
    if (!(rows[i] || {}).open_code) {
      die('row ' + i + ' has no open_code; the open code is the whole point of a row. Nothing was written.');
    }
  }

  const now = new Date().toISOString();
  let added = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const scope = r.scope === 'toolkit' ? 'toolkit' : 'project';
    appendJsonl(LEDGER_PATH, {
      // Accepted from the caller because the original exchange's timestamp is the
      // more useful one, but only when it really is a timestamp: this field is on
      // the shareable whitelist, so an unvalidated one is a text channel through it.
      at: isoOrNull(r.at) || now,
      repo: repoLabel,                       // derived, never taken from input
      repo_path: repoPath,                   // derived; the real identity, not shareable
      kind: 'human',                         // one value today; the extension point
      scope: scope,
      stage: normStage(r.stage),             // one of STAGES, never free text (#229)
      // PRIVATE LAYER. Capped here so a long pasted block cannot land wholesale.
      produced: truncate(r.produced, MAX_PRIVATE_FIELD),
      correction: truncate(r.correction, MAX_PRIVATE_FIELD),
      // What had been asked, and the owner's own wording of what they wanted when
      // they wrote one (#229). The rewrite keeps its line breaks.
      trigger: truncate(r.trigger, MAX_PRIVATE_FIELD),
      rewrite: truncateText(r.rewrite, MAX_REWRITE),
      // SHAREABLE LAYER.
      open_code: truncate(r.open_code, MAX_OPEN_CODE),
      axial_code: null,                      // assigned later, via the axial map
      session: truncate(r.session || opts.session || '', 64)
    });
    added++;
  }

  // Delete the caller's hand-off file, temp directory only: see removeHandoff().
  removeHandoff(opts.data);

  process.stdout.write(JSON.stringify({ added: added, ledger: LEDGER_PATH }) + '\n');
}

// ==========================================================================
// Mode: --heartbeat
//
// Records that capture RAN here, separately from whether it found anything. Without
// this, an empty ledger is ambiguous: a downstream project that never runs
// /document, or whose /document was shadowed by a global command, looks exactly
// like a user who never corrected Claude.
// ==========================================================================

// The toolkit release this copy of the script ships in (#229), recorded on every
// heartbeat so a toolkit fix's after rate counts only cycles that actually ran the
// fixed version. A plugin install carries .claude-plugin/plugin.json one folder
// above scripts/, the same file pre-push-check.js reads. The toolkit's own source
// copy and a copy-install have none and record null, and a heartbeat with no
// version never counts toward a toolkit fix: it cannot prove it ran one.
function toolkitVersion() {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.claude-plugin', 'plugin.json'), 'utf-8'));
    return typeof meta.version === 'string' && SEMVER.test(meta.version) ? meta.version : null;
  } catch (e) { return null; }
}

function runHeartbeat() {
  if (optedOut()) {
    process.stdout.write(JSON.stringify({ recorded: false, optedOut: true }) + '\n');
    return;
  }
  appendJsonl(HEARTBEAT_PATH, {
    at: new Date().toISOString(),
    repo: repoLabel,
    repo_path: repoPath,   // the real key; `repo` alone collides across projects
    session: opts.session || '',
    candidates: Number(opts.candidateCount || 0),
    added: Number(opts.addedCount || 0),
    toolkit_version: toolkitVersion()
  });
  process.stdout.write(JSON.stringify({ recorded: true, heartbeat: HEARTBEAT_PATH }) + '\n');
}

// ==========================================================================
// Modes: --rollup / --show-rollup
//
// The rollup groups by `kind` FIRST, even though only one kind exists today, so a
// second kind added later cannot be silently pooled into the same ranking. Pooling
// human-labeled and machine-labeled rows would make a count meaningless.
//
// Each group also counts its rows by month (`by_month`) and each kind totals its
// rows by month (`months`), so a group's share of its kind is two numbers for any
// month (#231). The month view reads whitelisted fields only: the month comes from
// `at` alone, validated on write, and only its digits reach the key, so a month
// can never carry text from a row. A row with no date counts under "unknown".
// ==========================================================================

// The month a row counts under: "YYYY-MM" from its own date, else "unknown".
function monthOf(at) {
  const m = /^(\d{4}-\d{2})-\d{2}T/.exec(typeof at === 'string' ? at : '');
  return m ? m[1] : 'unknown';
}

// Month counts with their keys in time order, "unknown" last.
function inMonthOrder(counts) {
  const out = {};
  Object.keys(counts).sort(function (x, y) {
    if (x === 'unknown' || y === 'unknown') return x === 'unknown' ? 1 : -1;
    return x < y ? -1 : 1;
  }).forEach(function (m) { out[m] = counts[m]; });
  return out;
}

// The axial map as it is on disk, as { map } or { error }. A missing file is an
// empty map, and so is a file holding only whitespace: there is nothing in it to
// lose, and the old writer (truncate, then write) could leave exactly that behind.
// Anything else has to parse to a JSON object. A parse failure used to count as an
// empty map, so the next --set-axial replaced every entry the file still held (#183).
function readAxialMapFile() {
  let raw;
  try { raw = fs.readFileSync(AXIAL_MAP_PATH, 'utf-8'); }
  catch (e) {
    if (e.code === 'ENOENT') return { map: {} };
    return { error: 'could not read the axial map ' + AXIAL_MAP_PATH + ': ' + e.message };
  }
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1); // an editor's byte-order mark is not a broken map
  if (raw.trim() === '') return { map: {} };
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (e) { return { error: 'the axial map ' + AXIAL_MAP_PATH + ' does not parse as JSON (' + e.message + ')' }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'the axial map ' + AXIAL_MAP_PATH + ' is not a JSON object' };
  }
  return { map: parsed };
}

// The rollup only reads the map, so a broken one costs labels, not data: every row
// counts as unlabeled, and one stderr line says why instead of the labels silently
// vanishing.
function readAxialMap() {
  const current = readAxialMapFile();
  if (current.error) {
    console.error('correction-ledger.js: ' + current.error + '; counting every row as unlabeled');
    return {};
  }
  return current.map;
}

// A row's category: its own axial code, else the map's entry for its open code,
// else "(unlabeled)". One definition, so the rollup and the evidence read can
// never disagree about which bucket a row is in.
function labelOf(row, axial) {
  return row.axial_code || axial[row.open_code] || '(unlabeled)';
}

// ==========================================================================
// Mode: --evidence --category <name>  (the one read path back to the private layer)
//
// A ranking names a category; a fix needs what actually happened in it: what was
// asked, what was produced, what the human said, and their own rewrite (#229). This
// prints exactly that, for ONE category and for the rows of the repo this runs in,
// to stdout only. It never writes a file.
//
// The boundary is enforced here, not requested in a prompt. A row is printed only
// when its stored working copy resolves (mainRootOf) to the same real path as this
// folder's main working copy (thisMainRoot): a worktree reads its main copy's rows,
// a same-named sibling repo reads none of them, and a stored path that climbs out
// with `..` lands where it resolves, not where it starts. Outside a git repository
// the read refuses, in an opted-out repo it prints nothing, and a row written
// before `repo_path` existed is left out and counted, because it cannot prove
// which repo it came from. The honest limit: the script can check the folder, not
// which session is asking, so the skill's rule that only a session opened in the
// repo runs this is what covers a session stepping into another repo's folder.
// ==========================================================================

function runEvidence() {
  if (!opts.category) die('--evidence requires --category <name>, one category from the rollup');
  const here = thisMainRoot();
  if (!here) {
    die('--evidence reads a repo\'s rows only from inside that repo, and ' + cwd + ' is not in a git repository. Nothing was printed.');
  }
  const out = { repo: path.basename(here), category: opts.category, rows: [], left_out: { no_repo_path: 0 } };
  if (optedOut()) {
    out.optedOut = true;
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    return;
  }
  const axial = readAxialMap();
  const fills = fillsFor(here);
  readJsonl(LEDGER_PATH).forEach(function (r) {
    if (labelOf(r, axial) !== opts.category) return;
    if (!r.repo_path) { out.left_out.no_repo_path++; return; }
    if (mainRootOf(r.repo_path) !== here) return;
    // An older row's request and rewrite come from the backfill side file.
    const fill = predatesFields(r) ? fills.get(backfillKey(r)) : null;
    out.rows.push({
      at: r.at, stage: normStage(r.stage), scope: r.scope, open_code: r.open_code,
      produced: r.produced || '', correction: r.correction || '',
      trigger: r.trigger || (fill && fill.trigger) || '', rewrite: r.rewrite || (fill && fill.rewrite) || '',
      backfilled: !!fill
    });
  });
  out.rows.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}

// ==========================================================================
// Mode: --record-fix --category <name> --home <project|global|toolkit>
//                    --label <text> [--version <x.y.z>]
//
// Records that a fix for one category landed (#229), so later rollups can put the
// category's rate per cycle before and after it. Every field is checked before
// anything is written, because the record joins the shareable layer: the category
// must be one the axial map names, the home one of three, the version a plain
// x.y.z and only on a toolkit fix (the release that ships it; filing a note is not
// landing it), and a project fix is recorded from inside its own repo. The script
// stamps the time itself and stores the category's rate so far as `before`.
// ==========================================================================

function runRecordFix() {
  const axial = readAxialMap();
  const categories = Object.keys(axial).map(function (k) { return axial[k]; });
  if (!opts.category || categories.indexOf(opts.category) === -1) {
    die('--record-fix needs --category naming a category the axial map already has (run /error-analysis to name them). Nothing was written.');
  }
  if (HOMES.indexOf(opts.home) === -1) die('--home must be project, global or toolkit. Nothing was written.');
  const label = truncate(opts.label, MAX_FIX_LABEL);
  if (!label) die('--label is required: a few generic words saying what changed. Nothing was written.');
  let version = null;
  if (opts.home === 'toolkit') {
    if (!SEMVER.test(opts.version)) die('a toolkit fix needs --version x.y.z, the release that ships it. Nothing was written.');
    version = opts.version;
  } else if (opts.version) {
    die('--version applies to a toolkit fix only. Nothing was written.');
  }
  let root = null;
  if (opts.home === 'project') {
    root = thisMainRoot();
    if (!root) die('a project fix is recorded from inside its repo, and ' + cwd + ' is not in a git repository. Nothing was written.');
  }
  const at = new Date().toISOString();
  const rateRows = readJsonl(LEDGER_PATH).map(function (r) { return rateRow(r, axial); });
  const before = rateFor(rateRows, buildCycles(readJsonl(HEARTBEAT_PATH)),
    { category: opts.category, root: root, at: Date.parse(at), side: 'before', version: version });
  const record = {
    at: at, category: opts.category, home: opts.home, label: label, version: version,
    repo: root ? path.basename(root) : null,
    repo_path: root,   // a project fix's repo, by path; dropped from every rollup like a row's
    before: before
  };
  appendJsonl(FIXES_PATH, record);
  const shown = shareableFix(record);
  shown.before = before;
  process.stdout.write(JSON.stringify({ recorded: true, fix: shown, fixes: FIXES_PATH }, null, 2) + '\n');
}

// ==========================================================================
// Modes: --backfill-candidates / --add-backfill  (filling in older rows)
//
// A row written before the request and rewrite fields existed can have them
// filled in from its transcript while the transcript is still on disk (#229).
// This never adds a row: a duplicated row is indistinguishable afterwards from a
// genuine recurrence, which is the one number this ledger exists to produce. The
// fill goes to a PRIVATE side file keyed by the row's `at` and `session`, and only
// --evidence joins it back on.
//
// Both modes work on the rows of the repo they run in, by the same real-path
// identity as --evidence, and look for a transcript only under that row's own
// working copy's projects folder: another project's transcripts are never opened.
// ==========================================================================

const BACKFILL_LOCK_PATH = BACKFILL_PATH + '.lock';
// A session id names a transcript file, so a stored value is used only when it is
// a plain id. A value that is not (empty, a path, a "..") is never joined into a
// path; the row is counted as having no session.
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;

function backfillKey(record) {
  return String(record.at) + '\u0000' + String(record.session);
}

// A row that predates the two fields: it carries neither key at all. A newer row
// whose extractor left both empty is not one; it was asked and had nothing.
function predatesFields(row) {
  return !Object.prototype.hasOwnProperty.call(row, 'trigger') && !Object.prototype.hasOwnProperty.call(row, 'rewrite');
}

// This repo's filled-in entries, first one per key (a race between two runs is
// resolved the same way every time).
function fillsFor(here) {
  const fills = new Map();
  readJsonl(BACKFILL_PATH).forEach(function (e) {
    if (!e.repo_path || mainRootOf(e.repo_path) !== here) return;
    const key = backfillKey(e);
    if (!fills.has(key)) fills.set(key, e);
  });
  return fills;
}

function transcriptFileFor(repoPath, session) {
  if (!SESSION_ID.test(String(session || ''))) return null;
  const encodings = [repoPath.replace(/[/\\]/g, '-'), repoPath.replace(/[^A-Za-z0-9]/g, '-')];
  for (let i = 0; i < encodings.length; i++) {
    const file = path.join(TRANSCRIPT_ROOT, encodings[i], session + '.jsonl');
    if (fs.existsSync(file)) return file;
  }
  return null;
}

// The exchange a row was drafted from, found through the same walk capture uses
// (scanExchanges), over every session file in the folder that holds the row's
// transcript, so a fill-in sees exactly the context capture gives that message,
// a reply to another session's interrupt included (review of #229, R15). A row's
// `at` is that message's own timestamp, copied verbatim from its candidate, so the
// join is exact: the message at that time in that file, no nearest match, no guess
// between turns. Each folder is walked once per run.
const exchangeCache = new Map();
function exchangeAt(file, at) {
  const folder = path.dirname(file);
  if (!exchangeCache.has(folder)) exchangeCache.set(folder, scanExchanges(sessionFiles(folder), null).exchanges);
  const list = exchangeCache.get(folder);
  for (let i = 0; i < list.length; i++) {
    if (list[i].file === file && list[i].at === at) return list[i];
  }
  return null;
}

function inThisRepoOrDie(mode) {
  const here = thisMainRoot();
  if (!here) die(mode + ' works on the rows of the repo it runs in, and ' + cwd + ' is not in a git repository. Nothing was done.');
  return here;
}

function runBackfillCandidates() {
  const here = inThisRepoOrDie('--backfill-candidates');
  const outFile = prepareOut(); // null without --out: the list is printed, as before
  const result = {
    repo: path.basename(here),
    counts: { repo_rows: 0, not_needed: 0, already_filled: 0, no_session: 0, transcript_gone: 0, no_match: 0, candidates: 0 },
    candidates: []
  };
  if (optedOut()) {
    result.optedOut = true;
    emitCandidates(result, outFile);
    return;
  }
  const fills = fillsFor(here);
  readJsonl(LEDGER_PATH).forEach(function (r) {
    if (!r.repo_path || mainRootOf(r.repo_path) !== here) return;
    const n = result.counts;
    n.repo_rows++;
    if (!predatesFields(r)) { n.not_needed++; return; }
    if (fills.has(backfillKey(r))) { n.already_filled++; return; }
    if (!SESSION_ID.test(String(r.session || ''))) { n.no_session++; return; }
    const file = transcriptFileFor(r.repo_path, r.session);
    if (!file) { n.transcript_gone++; return; }
    const ex = exchangeAt(file, r.at);
    if (!ex) { n.no_match++; return; }
    n.candidates++;
    result.candidates.push({
      at: r.at, session: r.session, backfill: true, open_code: r.open_code,
      asked: ex.asked, assistant_said: ex.assistant_said, human_said: ex.human_said
    });
  });
  emitCandidates(result, outFile);
}

// ==========================================================================
// Mode: --discard <file>  (remove the candidates hand-off file)
//
// The reader is the file's only consumer, so the caller removes it as soon as
// the read is over, whether or not rows come of it: every later step works from
// the reader's short rows. Waiting for --heartbeat instead would leave the list
// on disk for as long as the user takes to confirm those rows. Only a file
// candidatesHandoff() accepts is removed. A file that is already gone is not an
// error, so the call can be repeated; a path the check refuses exits 1 with the
// reason and removes nothing.
// ==========================================================================

function runDiscard() {
  if (!opts.discardPath) die('--discard needs the path of the candidates file to remove');
  const none = function () { process.stdout.write(JSON.stringify({ discarded: false, reason: 'no such file' }) + '\n'); };
  const checked = candidatesHandoff(opts.discardPath);
  if (checked.gone) { none(); return; }
  if (checked.error) die('--discard refused: ' + checked.error + '. Nothing was removed.');
  try { fs.unlinkSync(checked.file); }
  catch (e) {
    if (e && e.code === 'ENOENT') { none(); return; }
    die('--discard could not remove the file: ' + (e && e.message));
  }
  process.stdout.write(JSON.stringify({ discarded: true }) + '\n');
}

function runAddBackfill() {
  if (!opts.data) die('--add-backfill requires --data <file> containing a JSON array of {at, session, trigger, rewrite}');
  const here = inThisRepoOrDie('--add-backfill');
  if (optedOut()) {
    console.error('correction-ledger.js: ' + OPT_OUT_MARKER + ' present, wrote nothing for ' + repoLabel);
    process.stdout.write(JSON.stringify({ added: 0, optedOut: true }) + '\n');
    return;
  }
  let items;
  try { items = JSON.parse(fs.readFileSync(opts.data, 'utf-8')); }
  catch (e) { die('could not read --data as JSON: ' + e.message); }
  if (!Array.isArray(items)) die('--data must contain a JSON array of {at, session, trigger, rewrite}');

  fs.mkdirSync(path.dirname(BACKFILL_PATH), { recursive: true });
  let token;
  try { token = acquireLock(BACKFILL_LOCK_PATH); }
  catch (e) { die('could not take the backfill lock ' + BACKFILL_LOCK_PATH + ': ' + e.message + '. Nothing was written.'); }
  if (token === null) die('another run has held the backfill lock for over ' + (LOCK_WAIT_MS / 1000) + ' seconds. Nothing was written.');

  // Check the WHOLE batch before writing any of it, under the lock, so "already
  // filled" means filled by any run. die() skips finally, so a failure is
  // collected and reported only once the lock is released.
  let failure = null;
  const records = [];
  try {
    const rowsByKey = new Map();
    readJsonl(LEDGER_PATH).forEach(function (r) {
      if (!r.repo_path || mainRootOf(r.repo_path) !== here || !predatesFields(r)) return;
      rowsByKey.set(backfillKey(r), r);
    });
    const fills = fillsFor(here);
    const seen = new Set();
    for (let i = 0; i < items.length && !failure; i++) {
      const it = items[i] || {};
      const key = backfillKey(it);
      const row = rowsByKey.get(key);
      const trigger = truncate(it.trigger, MAX_PRIVATE_FIELD);
      const rewrite = truncateText(it.rewrite, MAX_REWRITE);
      if (!row) failure = 'entry ' + i + ' does not match a row of this repo that predates the request and rewrite fields';
      else if (fills.has(key) || seen.has(key)) failure = 'entry ' + i + ' fills a row that is already filled';
      else if (!trigger && !rewrite) failure = 'entry ' + i + ' has neither a trigger nor a rewrite';
      else {
        seen.add(key);
        records.push({ at: row.at, session: row.session, repo_path: row.repo_path, trigger: trigger, rewrite: rewrite, added: new Date().toISOString() });
      }
    }
    if (!failure) records.forEach(function (rec) { appendJsonl(BACKFILL_PATH, rec); });
  } catch (e) {
    failure = 'could not write the backfill side file: ' + e.message;
  } finally {
    releaseLock(BACKFILL_LOCK_PATH, token);
  }
  if (failure) die(failure + '. Nothing was written.');

  removeHandoff(opts.data); // temp directory only, same guard as --add
  process.stdout.write(JSON.stringify({ added: records.length, backfill: BACKFILL_PATH }) + '\n');
}

// ==========================================================================
// Cycles, rates and fixes (#229)
//
// A cycle is the stretch of work one /document run closed: it ends at a heartbeat
// and begins at the previous heartbeat of the SAME working copy, because capture
// windows are per working copy (isThisRepo keys on repo_path). A repo's cycles are
// its working copies' cycles together, and each carries its main copy's root, so a
// project fix can be measured in its own repo.
//
// A row belongs to the first cycle of its working copy that ends at or after the
// row's own time: /document appends a cycle's rows before it records the heartbeat
// that closes it. Three kinds of row are left out of every rate, and counted:
//   - a row marked `backfill:`, from a one-time pass over old transcripts, which
//     no cycle can divide;
//   - a row in a working copy's FIRST cycle, whose scan window differs from every
//     later one (the newest session only, or a --since backfill);
//   - a row with no heartbeat after it, whose cycle has not closed.
// A rate is rows over cycles, rounded to two places, null with no cycle to divide by.
// ==========================================================================

function workingCopyKey(record) {
  return record.repo_path ? 'path:' + record.repo_path : 'name:' + String(record.repo || '');
}

// The fields a rate needs and nothing else: like shareable(), this projection is
// taken the moment a row is read, so the rate code never sees a private field.
function rateRow(row, axial) {
  return {
    t: Date.parse(isoOrNull(row.at) || ''),
    key: workingCopyKey(row),
    label: labelOf(row, axial),
    backfill: /^backfill:/i.test(String(row.open_code || ''))
  };
}

function buildCycles(beats) {
  const byKey = new Map();
  beats.forEach(function (b) {
    const t = Date.parse(isoOrNull(b.at) || '');
    if (Number.isNaN(t)) return;
    const key = workingCopyKey(b);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({
      t: t,
      root: mainRootOf(b.repo_path) || key,
      version: SEMVER.test(String(b.toolkit_version || '')) ? b.toolkit_version : null
    });
  });
  const cycles = new Map();
  byKey.forEach(function (list, key) {
    list.sort(function (a, b) { return a.t - b.t; });
    cycles.set(key, list.map(function (b, i) {
      // A cycle runs on the release that closed it: its own heartbeat's version.
      return { end: b.t, start: i === 0 ? null : list[i - 1].t, first: i === 0, root: b.root, version: b.version };
    }));
  });
  return cycles;
}

// The cycle a row falls in, or the reason it is left out of every rate.
function placeRow(r, cycles) {
  if (r.backfill) return { reason: 'backfill_marked' };
  const list = cycles.get(r.key);
  if (!list || Number.isNaN(r.t)) return { reason: 'no_later_cycle' };
  for (let i = 0; i < list.length; i++) {
    if (list[i].end >= r.t) return list[i].first ? { reason: 'first_cycle' } : { cycle: list[i] };
  }
  return { reason: 'no_later_cycle' };
}

function versionAtLeast(have, want) {
  const a = have.split('.').map(Number);
  const b = want.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

// One category's rate on one side of a fix. Before: the cycles that ended at or
// before the fix's time. After: the cycles that began at or after it, so the cycle
// in progress when the fix landed counts in neither. `root` narrows a project fix
// to its repo. `version` narrows a toolkit fix to cycles closed on a recorded
// version, so both sides count the same kind of install (review of #229, R10):
// before, a release older than the fix; after, that release or a later one. A
// cycle with no version (the source copy, a copy-install, anything closed before
// versions were recorded) cannot say which side it ran on, and one that ran the
// fixed release before the fix was recorded had the fix, so neither is before.
function rateFor(rateRows, cycles, w) {
  const inWindow = new Set();
  cycles.forEach(function (list) {
    list.forEach(function (c) {
      if (c.first) return;
      if (w.root && c.root !== w.root) return;
      if (w.side === 'before') {
        if (c.end > w.at) return;
        if (w.version && !(c.version && !versionAtLeast(c.version, w.version))) return;
        inWindow.add(c);
        return;
      }
      if (c.start === null || c.start < w.at) return;
      if (w.version && !(c.version && versionAtLeast(c.version, w.version))) return;
      inWindow.add(c);
    });
  });
  let rows = 0;
  rateRows.forEach(function (r) {
    if (r.label !== w.category) return;
    const placed = placeRow(r, cycles);
    if (placed.cycle && inWindow.has(placed.cycle)) rows++;
  });
  const n = inWindow.size;
  return { rows: rows, cycles: n, rate: n ? Math.round(rows * 100 / n) / 100 : null };
}

// A stored before snapshot, accepted only when it is the shape --record-fix writes.
function validRate(v) {
  if (!v || typeof v !== 'object') return null;
  const whole = function (x) { return Number.isInteger(x) && x >= 0; };
  if (!whole(v.rows) || !whole(v.cycles)) return null;
  if (v.rate !== null && !(typeof v.rate === 'number' && Number.isFinite(v.rate))) return null;
  return { rows: v.rows, cycles: v.cycles, rate: v.rate };
}

// A fix record as the rollup prints it: every field derived or validated, and the
// stored repo path dropped, exactly as shareable() drops it from a row.
function shareableFix(f) {
  return {
    at: isoOrNull(f.at),
    category: typeof f.category === 'string' && f.category ? truncate(f.category, MAX_OPEN_CODE) : null,
    home: HOMES.indexOf(f.home) !== -1 ? f.home : null,
    label: truncate(f.label, MAX_FIX_LABEL),
    version: SEMVER.test(String(f.version || '')) ? f.version : null,
    repo: f.home === 'project' && f.repo_path ? repoLabelOf({ repo_path: f.repo_path }) : null
  };
}

// Every fix with its rate before (as recorded, or computed for a record written by
// hand without one) and after (computed now). A record that does not validate is
// counted, not guessed at.
function rolledFixes(rateRows, cycles) {
  const out = { fixes: [], skipped: 0 };
  readJsonl(FIXES_PATH).forEach(function (raw) {
    const f = shareableFix(raw);
    const root = f.home === 'project' ? mainRootOf(raw.repo_path) : null;
    if (!f.at || !f.category || !f.home || (f.home === 'project' && !root) || (f.home === 'toolkit' && !f.version)) {
      out.skipped++;
      return;
    }
    const w = { category: f.category, root: root, at: Date.parse(f.at), version: f.home === 'toolkit' ? f.version : null };
    f.before = validRate(raw.before) || rateFor(rateRows, cycles, Object.assign({ side: 'before' }, w));
    f.after = rateFor(rateRows, cycles, Object.assign({ side: 'after' }, w));
    f.enough_cycles = f.before.cycles >= MIN_CYCLES_TO_JUDGE && f.after.cycles >= MIN_CYCLES_TO_JUDGE;
    out.fixes.push(f);
  });
  return out;
}

// Where a fix for this bucket belongs (#229), from how widely it spreads. One repo
// is that project. Two or more are the toolkit when MORE than half the rows came
// during a toolkit stage, and the user's global instructions otherwise, so a tie
// goes to global: over-claiming that something generalizes to every install is the
// more expensive error, as the extractor's own scope rule says. One row, or no
// category yet, is not a pattern and gets no home.
function homeOf(b) {
  if (b.axial_code === '(unlabeled)' || b.count < 2) return null;
  if (b.spread < 2) return 'project';
  return b.stage_split.toolkit * 2 > b.count ? 'toolkit' : 'global';
}

function buildRollup() {
  // Rows are projected through shareable() immediately, and through rateRow() for
  // the rates, in the same pass. Nothing below this line can see a private field,
  // which is what makes the privacy guarantee structural.
  const axial = readAxialMap();
  const projected = readJsonl(LEDGER_PATH).map(function (r) { return { row: shareable(r), rate: rateRow(r, axial) }; });
  const rows = projected.map(function (p) { return p.row; });
  const rateRows = projected.map(function (p) { return p.rate; });
  const beats = readJsonl(HEARTBEAT_PATH);

  // Compute the range; do not assume it. Rows arrive in append order while `at`
  // carries the original exchange's timestamp, and appends from different repos
  // interleave, so first-and-last produced windows that ended before they began.
  const ats = rows.map(function (r) { return r.at; }).filter(Boolean).sort();

  const out = {
    generated_at: new Date().toISOString(),
    rows: rows.length,
    ever_captured: beats.length > 0,
    repos_captured: Array.from(new Set(beats.map(repoLabelOf))).sort(),
    window: {
      from: ats.length ? ats[0] : null,
      to: ats.length ? ats[ats.length - 1] : null
    },
    kinds: {}
  };

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const kind = r.kind || 'human';
    // An unlabeled row is counted honestly as unlabeled rather than folded into a
    // neighbouring bucket, so a ranking never borrows confidence it has not earned.
    const label = labelOf(r, axial);
    if (!out.kinds[kind]) out.kinds[kind] = { total: 0, months: {}, buckets: {} };
    const k = out.kinds[kind];
    const month = monthOf(r.at);
    k.total++;
    k.months[month] = (k.months[month] || 0) + 1;
    if (!k.buckets[label]) {
      k.buckets[label] = {
        axial_code: label, count: 0, scope_split: { toolkit: 0, project: 0 },
        // Rows that came during a toolkit stage, against the rest (#229): the home
        // verdict below counts these, never the capture-time scope tag.
        stage_split: { toolkit: 0, other: 0 },
        repos: [], last_seen: null,
        // The open codes themselves, with how often each occurs. Without these the
        // rollup carried only labels and counts, so axial coding - whose entire
        // job is reading open codes and grouping them - had no data source, and on
        // a first run every label is "(unlabeled)". They are on the shareable
        // whitelist already, so surfacing them costs nothing and stays inside the
        // privacy boundary; `produced` and `correction` remain unreachable.
        open_codes: {},
        by_month: {}
      };
    }
    const b = k.buckets[label];
    b.count++;
    b.by_month[month] = (b.by_month[month] || 0) + 1;
    if (r.scope === 'toolkit') b.scope_split.toolkit++; else b.scope_split.project++;
    if (TOOLKIT_STAGES.indexOf(r.stage) !== -1) b.stage_split.toolkit++; else b.stage_split.other++;
    if (b.repos.indexOf(r.repo) === -1) b.repos.push(r.repo);
    if (!b.last_seen || String(r.at) > String(b.last_seen)) b.last_seen = r.at;
    if (r.open_code) b.open_codes[r.open_code] = (b.open_codes[r.open_code] || 0) + 1;
  }

  // Buckets become a ranked array per kind, biggest first, and each bucket's open
  // codes become a ranked array too so the most frequent wording leads.
  Object.keys(out.kinds).forEach(function (kind) {
    const k = out.kinds[kind];
    k.months = inMonthOrder(k.months);
    k.buckets = Object.keys(k.buckets)
      .map(function (label) {
        const b = k.buckets[label];
        b.by_month = inMonthOrder(b.by_month);
        b.open_codes = Object.keys(b.open_codes)
          .map(function (text) { return { open_code: text, count: b.open_codes[text] }; })
          .sort(function (x, y) { return y.count - x.count; });
        b.spread = b.repos.length;
        b.home = homeOf(b);
        // The capture-time tag is a hint (#229): flag it when its majority points
        // away from the verdict, so the disagreement is read, not hidden.
        b.hint_disagrees = b.home !== null && ((b.home === 'toolkit') !== (b.scope_split.toolkit > b.scope_split.project));
        return b;
      })
      .sort(function (a, b) { return b.count - a.count; });
  });

  // Rates (#229): which rows each rule left out, and every fix's before and after.
  const cycles = buildCycles(beats);
  out.rates_left_out = { first_cycle: 0, backfill_marked: 0, no_later_cycle: 0 };
  rateRows.forEach(function (r) {
    const placed = placeRow(r, cycles);
    if (placed.reason) out.rates_left_out[placed.reason]++;
  });
  const rolled = rolledFixes(rateRows, cycles);
  out.fixes = rolled.fixes;
  out.fixes_skipped = rolled.skipped;
  // How many older rows have their request and rewrite filled in: a count of
  // keys, projected the moment each entry is read, so no filled text can follow.
  out.backfilled = new Set(readJsonl(BACKFILL_PATH).map(backfillKey)).size;

  return out;
}

// An empty result must say WHICH empty it is. "Never captured here" and "captured
// and found nothing" call for completely different actions, and a silent empty body
// would hide the difference.
function emptyStatus(rollup) {
  if (rollup.rows > 0) return null;
  if (!rollup.ever_captured) {
    return {
      empty: true,
      reason: 'never-captured',
      message: 'Capture has never run on this machine. It fires at the document stage, so ' +
               'either that stage has not run here since capture shipped, or cycles were closed through an ' +
               'older document command without the capture stage (a customized document.md kept from a ' +
               'copy-install, or a global ~/.claude/commands/document.md typed as /document).'
    };
  }
  return {
    empty: true,
    reason: 'nothing-found',
    message: 'Capture has run, and found no interventions to record. The ledger is genuinely empty.'
  };
}

function runRollup(writeIt) {
  const rollup = buildRollup();
  const empty = emptyStatus(rollup);
  if (empty) rollup.status = empty;
  if (writeIt) {
    fs.mkdirSync(path.dirname(ROLLUP_PATH), { recursive: true });
    fs.writeFileSync(ROLLUP_PATH, JSON.stringify(rollup, null, 2) + '\n', 'utf-8');
  }
  process.stdout.write(JSON.stringify(rollup, null, 2) + '\n');
}

// ==========================================================================
// Mode: --set-axial (merge open-code to category assignments)
//
// The axial map is a full-file overwrite, so a caller that wrote only its newest
// assignments silently dropped every earlier one and the counts this feature
// exists to produce quietly shrank. Merging in code rather than asking a prompt to
// remember to read first makes that impossible.
//
// It also keeps every write in this feature behind the one Bash permission the
// script already needs. Writing ~/.claude/ directly from a skill would need a
// filesystem permission no install grants, so the write would simply be refused.
//
// Merging in code was not enough on its own (#183). Two runs saving at once each
// read the map, merged their own entries and rewrote the whole file, so one run's
// entries vanished; and a run that read the file while another was halfway through
// rewriting it saw a parse failure, took that as an empty map, and wiped every
// earlier entry. With HOME pointed at a throwaway folder, two runs started together
// lost one of their two entries in more than half of 40 tries, and 20 at once
// sometimes wiped all 50 earlier entries. So the read, merge and write now happen
// under a lock, the new map lands by rename (a reader sees the old file or the new
// one, never part of one), and a map that exists but does not parse is refused.
// ==========================================================================

const AXIAL_LOCK_PATH = AXIAL_MAP_PATH + '.lock';
// The locked work takes milliseconds. A run gives up after LOCK_WAIT_MS with
// nothing written; a lock older than LOCK_STALE_MS belongs to a run that died
// holding it, and is cleared. The stale age is shorter than the wait, so one waiting
// run outlasts a dead lock rather than failing on it.
const LOCK_WAIT_MS = 15000;
const LOCK_STALE_MS = 10000;

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Clear a lock left by a run that died. The old lock is renamed aside under a
// unique name before it is deleted, and deleted only if what moved is still that
// same old file. Two runs can see the same dead lock; a plain delete would let the
// second one remove the fresh lock the first has just taken, and both would then
// write. If the rename caught a fresh lock, it is linked back into place (unless a
// newer lock already stands there). Returns true when the caller should try again
// at once.
function clearStaleLock(lockPath) {
  let seen;
  try { seen = fs.statSync(lockPath); }
  catch (e) { return e.code === 'ENOENT'; }
  if (Date.now() - seen.mtimeMs < LOCK_STALE_MS) return false;
  const aside = lockPath + '.stale-' + process.pid + '-' + Math.random().toString(36).slice(2);
  try { fs.renameSync(lockPath, aside); }
  catch (e) { return e.code === 'ENOENT'; }
  let moved = null;
  try { moved = fs.statSync(aside); } catch (e) { return true; }
  const sameOldFile = moved.ino === seen.ino && moved.dev === seen.dev &&
    Date.now() - moved.mtimeMs >= LOCK_STALE_MS;
  if (!sameOldFile) {
    try { fs.linkSync(aside, lockPath); } catch (e) { /* a newer lock already stands */ }
  }
  try { fs.unlinkSync(aside); } catch (e) { /* best effort */ }
  return sameOldFile;
}

// Take the lock: a file created with the 'wx' flag, which fails when the file
// already exists, so only one run at a time can hold it. Returns the token written
// into the lock, which releaseLock() checks, or null after LOCK_WAIT_MS.
function acquireLock(lockPath) {
  const token = process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const deadline = Date.now() + LOCK_WAIT_MS;
  let backoff = 5;
  for (;;) {
    let fd = null;
    try {
      fd = fs.openSync(lockPath, 'wx');
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    if (fd !== null) {
      try { fs.writeSync(fd, token); }
      catch (e) {
        try { fs.closeSync(fd); } catch (e2) { /* already closed */ }
        try { fs.unlinkSync(lockPath); } catch (e2) { /* best effort */ }
        throw e;
      }
      fs.closeSync(fd);
      return token;
    }
    if (clearStaleLock(lockPath)) continue;
    if (Date.now() >= deadline) return null;
    // A short, growing, jittered wait, so runs that collided do not retry in step.
    sleepMs(backoff + Math.floor(Math.random() * backoff));
    backoff = Math.min(backoff * 2, 100);
  }
}

// Remove the lock only while it still holds this run's token: a lock cleared as
// stale and retaken belongs to another run now.
function releaseLock(lockPath, token) {
  try {
    if (fs.readFileSync(lockPath, 'utf-8') === token) fs.unlinkSync(lockPath);
  } catch (e) { /* already gone */ }
}

// Write to a temp file in the same folder, flush it, and rename it over the target.
// A rename within one folder replaces the file in a single step.
function writeFileAtomic(target, content) {
  const tmp = target + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2);
  try {
    const fd = fs.openSync(tmp, 'wx');
    try {
      fs.writeFileSync(fd, content, 'utf-8'); // loops until every byte is written
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (e2) { /* never created */ }
    throw e;
  }
}

function runSetAxial() {
  if (!opts.data) die('--set-axial requires --data <file> containing a JSON object of open_code to category');
  let incoming;
  try { incoming = JSON.parse(fs.readFileSync(opts.data, 'utf-8')); }
  catch (e) { die('could not read --data as JSON: ' + e.message); }
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    die('--data must contain a JSON object mapping open codes to category names');
  }

  fs.mkdirSync(path.dirname(AXIAL_MAP_PATH), { recursive: true });
  let token;
  try { token = acquireLock(AXIAL_LOCK_PATH); }
  catch (e) { die('could not take the axial map lock ' + AXIAL_LOCK_PATH + ': ' + e.message + '. Nothing was written.'); }
  if (token === null) {
    die('another run has held the axial map lock ' + AXIAL_LOCK_PATH + ' for over ' + (LOCK_WAIT_MS / 1000) +
      ' seconds. Nothing was written; run --set-axial again in a moment.');
  }

  // die() exits on the spot, and a finally block does not run after process.exit,
  // so failures are collected here and reported only once the lock is released.
  let failure = null;
  let result = null;
  try {
    const current = readAxialMapFile();
    if (current.error) {
      failure = current.error + '. Nothing was written: fix the file or move it aside, then run --set-axial again.';
    } else {
      const merged = Object.assign({}, current.map, incoming);   // incoming wins on conflict
      writeFileAtomic(AXIAL_MAP_PATH, JSON.stringify(merged, null, 2) + '\n');
      result = {
        existing: Object.keys(current.map).length,
        incoming: Object.keys(incoming).length,
        total: Object.keys(merged).length,
        map: AXIAL_MAP_PATH
      };
    }
  } catch (e) {
    failure = 'could not write the axial map ' + AXIAL_MAP_PATH + ': ' + e.message + '. The map on disk is unchanged.';
  } finally {
    releaseLock(AXIAL_LOCK_PATH, token);
  }
  if (failure) die(failure);   // the hand-off file is kept, so the same run can be retried

  removeHandoff(opts.data); // temp directory only, same guard as --add
  process.stdout.write(JSON.stringify(result) + '\n');
}

// ==========================================================================
// --cycle-time (issue #248): where a cycle's time went
// ==========================================================================
//
// A full cycle took about three hours, and finding where the time went took a
// one-off read of the session log. This mode reads the logs the scan reads and
// splits one cycle's window into five parts, as times and counts only:
//   claude   Claude's turns, less the parts below that ran inside them
//   tests    a Bash call that runs the checks runner (--checks or --phase),
//            npm test or pytest: from the call to its result, or, for one
//            started in the background, from the launch to the notice that it
//            finished (a call that never got its result, or its notice, stops
//            at its session's last entry)
//   agents   a foreground Agent call, from the call to its result (a
//            background one is counted in backgroundAgents and adds no time,
//            since it overlaps whatever else happened)
//   waiting  a gap after Claude's turn of 15 minutes or less, and the wait for
//            the answer to a question Claude asked with the question tool
//            (AskUserQuestion), which sits inside Claude's turn but is the
//            owner's time
//   away     a gap of more than 15 minutes, or a question that waited longer
// with counts: turns (the owner's messages), testRuns, agents,
// backgroundAgents, quiet (stretches of over 150 s inside a turn with no text
// from Claude) and sessions.
//
// A call is matched with its result by id, whatever order their time stamps
// sort in. A result can be stamped a split second before the call it answers:
// the machine's clock was set back between the two. Such a call is closed as
// soon as it is read, with that result's own flags and the call's own start
// as the time the result came: a helper sent to the background is still a
// background one, and a foreground call adds no time. One kind of call does
// not end at that time: a test run started in the background still runs to
// its finish notice. A call counts as never answered only when no result for
// it is read at all.
//
// PRIVACY. It reads timestamps, entry types, tool names and durations. A Bash
// command is read only to test whether it runs tests, and is never printed;
// nothing is stored. The opt-out marker holds as in every other mode: an
// opted-out repo prints {"optedOut":true} and its logs are never opened.
//
// THE WINDOW starts at the first explore or create-plan stage after the
// previous document stage (typed, or run by a chain through the Skill tool,
// with or without the plugin prefix) and ends now; --until <time> pins the end
// (a past cycle, a test). The document stage running now is not the previous
// one: the previous one is the newest that came before the newest explore or
// create-plan. With no document stage before it, the window starts at the
// first explore or create-plan the logs hold; --since <time> sets the start
// outright. `window.from` says which: previous-document, first-stage or since.
// The output names no command, because the plugin build rewrites command
// names in prompts, never in scripts.
//
// WHICH LOGS. Every working copy of this repository: the main copy, each
// worktree git lists, and the folders of removed worktrees that lived under
// the main copy's .claude/worktrees/ (subagent logs never, as in the scan).
// A cycle can start in the main copy and carry on in a worktree, so those are
// read as one; but a worktree is also how two cycles run side by side, and
// those must not blend (issue #249). A copy's own cycle opens at its latest
// explore or create-plan stage and closes at the first document stage after
// it. So the stage markers come from ONE copy: the copy this call runs in, or
// the main copy when this copy has no cycle of its own, or one it documented
// before the main copy's latest start (a reused worktree carrying on the cycle
// that began there). Any other copy whose own cycle was open when the window
// opened, or started in it, ran a parallel cycle, and it is left out, its
// markers and its time; a copy with none only continued a cycle and is
// counted.
// Each session is cut into turns on its own; the sessions are then laid over
// one timeline where, at any moment, the busiest state wins (tests, then
// agents, then an open question, then claude, then waiting, then away; a
// question on screen also counts as text, so its wait is no quiet stretch),
// so two sessions at once are
// never counted twice and the five parts always add up to the window. A
// stretch no session covers is waiting or away by its length; the stretch
// after the last entry is the turn this call is part of, unless it is longer
// than 15 minutes.
//
// Logs are read newest first, and reading stops at the first file last
// written before the start (or before the previous document stage): nothing
// in it can fall in the window or move its start. Finding a copy's own cycle
// reads that copy's files newest first only until one was last written before
// the latest explore or create-plan stage found so far.
const AWAY_AFTER_MS = 15 * 60 * 1000;
const QUIET_AFTER_MS = 150 * 1000;
const STAGE_COMMAND = /^\/(?:tk:)?(explore|create-plan|document)(?:\s|$)/;
const STAGE_SKILL = /^(?:tk:)?(explore|create-plan|document)$/;
const TEST_COMMAND = /run-checks\.js\b[^\n]*--(?:checks|phase)\b|\bnpm\s+(?:run\s+)?test\b|\bpytest\b/;
const NOTICE_ID = /<tool-use-id>([^<\s]+)<\/tool-use-id>/g;
// Priorities on the shared timeline, highest wins; also the index into the
// totals. An open question outranks Claude's turn around it, and its time is
// added to waiting (or away, past 15 minutes) when the totals are read.
const P_AWAY = 0, P_WAITING = 1, P_CLAUDE = 2, P_ASKED_AWAY = 3, P_ASKED = 4, P_AGENTS = 5, P_TESTS = 6;
const ASK_TOOL = 'AskUserQuestion';

// The session-log folders of every working copy of this repository, each with
// the working copy it belongs to: { dir, copy }. A copy is named by its real
// path; a session started in a subfolder of this copy belongs to this copy,
// and a removed worktree's folder is a copy of its own, named by the folder.
function cycleFolders() {
  const here = realOr(repoRoot);
  const main = thisMainRoot() || here;
  const copies = [[main, main], [here, here], [realOr(cwd), here]];
  const listed = git(['worktree', 'list', '--porcelain']);
  if (listed) {
    listed.split('\n').forEach(function (l) {
      if (l.indexOf('worktree ') === 0) { const p = realOr(l.slice(9).trim()); copies.push([p, p]); }
    });
  }
  const encode = function (p) { return [p.replace(/[/\\]/g, '-'), p.replace(/[^A-Za-z0-9]/g, '-')]; };
  const owner = new Map();
  copies.forEach(function (c) { encode(c[0]).forEach(function (n) { if (!owner.has(n)) owner.set(n, c[1]); }); });
  const prefixes = encode(path.join(main, '.claude', 'worktrees') + path.sep);
  let all;
  try { all = fs.readdirSync(TRANSCRIPT_ROOT); } catch (e) { all = []; }
  return all.filter(function (n) {
    return owner.has(n) || prefixes.some(function (p) { return n.length > p.length && n.indexOf(p) === 0; });
  }).map(function (n) { return { dir: path.join(TRANSCRIPT_ROOT, n), copy: owner.has(n) ? owner.get(n) : n }; });
}

// One session's timed entries, oldest first, and the first notice time of each
// background call it names (a notice carries the call's tool-use id).
function readCycleSession(file, notices) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return []; }
  const out = [];
  text.split('\n').forEach(function (line) {
    if (!line) return;
    let e;
    try { e = JSON.parse(line); } catch (err) { return; }
    const t = e && typeof e.timestamp === 'string' ? Date.parse(e.timestamp) : NaN;
    if (Number.isNaN(t)) return;
    out.push({ t: t, e: e });
    if (line.indexOf('<tool-use-id>') !== -1) {
      let m;
      NOTICE_ID.lastIndex = 0;
      while ((m = NOTICE_ID.exec(line)) !== null) {
        if (!notices.has(m[1]) || notices.get(m[1]) > t) notices.set(m[1], t);
      }
    }
  });
  out.sort(function (x, y) { return x.t - y.t; });
  return out;
}

// What an entry does to the turn: 'human' (the owner wrote; a turn starts),
// 'machine' (a background notice or a peer's report; a turn starts but is not
// the owner's), 'claude' (Claude or its tools at work), or null (queue
// bookkeeping, attachments, snapshots: no change). Built on the scan's own
// sender stamps (isMachineStamped and the harness tags), read the same way.
function cycleKind(e) {
  if (e.type === 'assistant' || e.type === 'system') return 'claude';
  if (e.type !== 'user') return null;
  const content = e.message && e.message.content;
  if (Array.isArray(content) && content.some(function (c) { return c && c.type === 'tool_result'; })) return 'claude';
  if (e.isMeta === true || e.isCompactSummary === true) return 'claude';
  const kind = e.origin && typeof e.origin.kind === 'string' ? e.origin.kind : null;
  if (kind !== null && MACHINE_ORIGINS.indexOf(kind) !== -1) return 'machine';
  if (kind === null && typeof e.turnOrigin === 'string' && MACHINE_TURN_ORIGINS.indexOf(e.turnOrigin) !== -1) return 'machine';
  const raw = rawUserText(e);
  if (raw === null) return 'claude';
  if (kind === null && /<task-notification>/.test(raw)) return 'machine';
  if (/<command-name>/.test(raw)) return 'human';
  if (isCommandExpansion(raw) || humanText(e) === null) return 'claude';
  return 'human';
}

// The loop stage an entry starts, or null: a typed command, or a Skill call.
function cycleStage(e, kind) {
  if (kind === 'human') {
    const m = STAGE_COMMAND.exec(commandRequest(e));
    return m ? m[1] : null;
  }
  if (e.type !== 'assistant') return null;
  const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (c && c.type === 'tool_use' && c.name === 'Skill' && c.input && typeof c.input.skill === 'string') {
      const m = STAGE_SKILL.exec(c.input.skill);
      if (m) return m[1];
    }
  }
  return null;
}

function blocksOf(e, type) {
  const content = e.message && Array.isArray(e.message.content) ? e.message.content : [];
  return content.filter(function (c) { return c && c.type === type; });
}

// The window from the stage markers (see the header above), or null.
function cycleWindow(markers, since) {
  if (since !== null) return { start: since, from: 'since' };
  const starts = markers.filter(function (m) { return m.stage !== 'document'; });
  if (!starts.length) return null;
  const lastStart = starts[starts.length - 1].t;
  const docs = markers.filter(function (m) { return m.stage === 'document' && m.t < lastStart; });
  if (!docs.length) return { start: starts[0].t, from: 'first-stage' };
  const prevDoc = docs[docs.length - 1].t;
  const first = starts.filter(function (m) { return m.t > prevDoc; })[0];
  return { start: first.t, from: 'previous-document', prevDoc: prevDoc };
}

// One session cut into intervals on the shared timeline, and its counts added
// to `counts`. Tool calls are paired with their results by id, whichever of
// the two is read first.
function sessionIntervals(entries, start, end, notices, counts) {
  const iv = [];
  const inWindow = function (t) { return t >= start && t <= end; };
  // A call that never got its result (the session died mid-call), or a
  // background run whose finish notice never came, stops at this session's
  // last entry: running it on to the window's end would count everything after
  // it as tests, the busiest state (review of #248, R1).
  let lastSeen = start;
  entries.forEach(function (x) { if (x.t <= end && x.t > lastSeen) lastSeen = x.t; });
  const pending = new Map();
  // The entries are in time order, and a result can be stamped a split second
  // before the call it answers when the machine's clock was set back between
  // the two (in the file, the result's line still follows the call's). Such a
  // result is read first and finds no call waiting. It is kept here under its
  // call's id, as the result object any other result hands to `finish`, and
  // handed over when the call is read. Dropped, it left the call looking
  // unanswered, and a helper sent to the background was counted as a
  // foreground one running to the session's last entry. A kept result whose
  // call is never read changes nothing: it is let go with this map when the
  // walk ends.
  const early = new Map();
  let turnStart = null, lastClaude = null, lastVisible = null;
  const turnEnd = function () { return lastClaude !== null ? lastClaude : turnStart; };
  const quietUntil = function (t) {
    if (t - lastVisible > QUIET_AFTER_MS && t > start && lastVisible < end) counts.quiet++;
  };
  const finish = function (call, doneAt, res) {
    if (call.name === 'Bash' && TEST_COMMAND.test(String(call.input.command || ''))) {
      if (inWindow(call.t)) counts.testRuns++;
      const background = call.input.run_in_background === true;
      const stop = background ? (notices.has(call.id) ? notices.get(call.id) : lastSeen) : doneAt;
      iv.push({ s: call.t, e: stop, p: P_TESTS });
    } else if (call.name === 'Agent' || call.name === 'Task') {
      const background = res.isAsync === true || call.input.run_in_background === true;
      if (inWindow(call.t)) { if (background) counts.backgroundAgents++; else counts.agents++; }
      if (!background) iv.push({ s: call.t, e: doneAt, p: P_AGENTS });
    } else if (call.name === ASK_TOOL) {
      iv.push({ s: call.t, e: doneAt, p: doneAt - call.t > AWAY_AFTER_MS ? P_ASKED_AWAY : P_ASKED });
    }
  };
  entries.forEach(function (x) {
    if (x.t > end) return;
    const kind = cycleKind(x.e);
    if (kind === 'human' || kind === 'machine') {
      if (turnStart !== null) {
        const stop = turnEnd();
        quietUntil(stop);
        iv.push({ s: turnStart, e: stop, p: P_CLAUDE });
        iv.push({ s: stop, e: x.t, p: x.t - stop > AWAY_AFTER_MS ? P_AWAY : P_WAITING });
      }
      turnStart = x.t; lastClaude = null; lastVisible = x.t;
      if (kind === 'human' && inWindow(x.t)) counts.turns++;
      return;
    }
    if (kind !== 'claude') return;
    if (turnStart === null) { turnStart = x.t; lastVisible = x.t; }   // a log that opens mid-turn
    lastClaude = x.t;
    if (x.e.type === 'assistant') {
      if (blocksOf(x.e, 'text').some(function (c) { return typeof c.text === 'string' && c.text.trim(); })) {
        quietUntil(x.t);
        lastVisible = x.t;
      }
      blocksOf(x.e, 'tool_use').forEach(function (c) {
        if (c.id) {
          const call = { id: c.id, t: x.t, name: c.name, input: c.input && typeof c.input === 'object' ? c.input : {} };
          // Its result was read first, so the call is closed now, with its own
          // start as the time the result came: the log shows the result was
          // back by then, and no time is invented. What that time ends is for
          // `finish` to say: a test run started in the background still runs
          // to its finish notice.
          if (early.has(c.id)) { finish(call, x.t, early.get(c.id)); early.delete(c.id); }
          else pending.set(c.id, call);
        }
        if (c.name === ASK_TOOL) { quietUntil(x.t); lastVisible = x.t; }   // the question is on screen
      });
    } else {
      blocksOf(x.e, 'tool_result').forEach(function (c) {
        const res = x.e.toolUseResult && typeof x.e.toolUseResult === 'object' ? x.e.toolUseResult : {};
        const call = pending.get(c.tool_use_id);
        if (!call) { if (c.tool_use_id) early.set(c.tool_use_id, res); return; }   // read before its call: kept for it
        pending.delete(c.tool_use_id);
        finish(call, x.t, res);
        if (call.name === ASK_TOOL) lastVisible = x.t;                     // answered: the quiet clock restarts
      });
    }
  });
  if (turnStart !== null) {
    quietUntil(turnEnd());
    iv.push({ s: turnStart, e: turnEnd(), p: P_CLAUDE });
  }
  pending.forEach(function (call) { finish(call, lastSeen, {}); });   // never answered: stops at the last entry
  return iv;
}

// Lay every session's intervals over [start, end]: each moment goes to the
// highest-priority state live then; a moment no session covers is waiting or
// away by the length of its uncovered stretch, and the last stretch is this
// call's own turn when it is 15 minutes or shorter.
function layTimeline(intervals, start, end) {
  const points = [];
  intervals.forEach(function (v) {
    const s = Math.max(v.s, start), e = Math.min(v.e, end);
    if (e > s) { points.push([s, v.p, 1]); points.push([e, v.p, -1]); }
  });
  points.sort(function (a, b) { return a[0] - b[0]; });
  const live = [0, 0, 0, 0, 0, 0, 0];
  const ms = [0, 0, 0, 0, 0, 0, 0];
  const gaps = [];
  let at = start, i = 0;
  while (at < end) {
    while (i < points.length && points[i][0] <= at) { live[points[i][1]] += points[i][2]; i++; }
    const next = i < points.length ? Math.min(points[i][0], end) : end;
    let top = -1;
    for (let p = P_TESTS; p >= P_AWAY; p--) { if (live[p] > 0) { top = p; break; } }
    if (top >= 0) ms[top] += next - at;
    else if (gaps.length && gaps[gaps.length - 1][1] === at) gaps[gaps.length - 1][1] = next;
    else gaps.push([at, next]);
    at = next;
  }
  gaps.forEach(function (g) {
    const len = g[1] - g[0];
    if (g[1] === end && len <= AWAY_AFTER_MS) ms[P_CLAUDE] += len;
    else ms[len > AWAY_AFTER_MS ? P_AWAY : P_WAITING] += len;
  });
  return { claude: ms[P_CLAUDE], tests: ms[P_TESTS], agents: ms[P_AGENTS],
    waiting: ms[P_WAITING] + ms[P_ASKED], away: ms[P_AWAY] + ms[P_ASKED_AWAY] };
}

function runCycleTime() {
  if (optedOut()) { process.stdout.write(JSON.stringify({ optedOut: true }) + '\n'); return; }
  let since = null;
  if (opts.since) {
    since = Date.parse(opts.since);
    if (Number.isNaN(since)) die('--since needs a time, such as 2026-10-15T01:00:00Z');
  }
  let end = Date.now();
  if (opts.until) {
    end = Date.parse(opts.until);
    if (Number.isNaN(end)) die('--until needs a time, such as 2026-10-15T01:00:00Z');
  }
  // Every session file, newest written first, with the copy it belongs to.
  const here = realOr(repoRoot);
  const main = thisMainRoot() || here;
  const files = [];
  cycleFolders().forEach(function (f) {
    sessionFiles(f.dir).forEach(function (file) {
      try { files.push({ file: file, copy: f.copy, mtime: fs.statSync(file).mtimeMs }); } catch (e) { /* gone since listed */ }
    });
  });
  files.sort(function (a, b) { return b.mtime - a.mtime; });
  const notices = new Map();
  // Each file is read at most once, whichever question needs it first.
  const read = new Map();
  const entriesOf = function (f) {
    if (!read.has(f.file)) read.set(f.file, readCycleSession(f.file, notices));
    return read.get(f.file);
  };
  const stagesOf = function (entries) {
    const out = [];
    entries.forEach(function (x) {
      if (x.t > end) return;
      const st = cycleStage(x.e, cycleKind(x.e));
      if (st) out.push({ t: x.t, stage: st });
    });
    return out;
  };
  // A copy's own latest cycle: its last explore or create-plan stage by the
  // window's end, and the first document stage after it (null while that cycle
  // is open). Newest file first; a file last written before the start found so
  // far cannot hold a later one.
  const cycles = new Map();
  const ownCycle = function (copy) {
    if (!cycles.has(copy)) {
      let start = null;
      const docs = [];
      for (let i = 0; i < files.length; i++) {
        if (start !== null && files[i].mtime < start) break;
        if (files[i].copy !== copy) continue;
        stagesOf(entriesOf(files[i])).forEach(function (m) {
          if (m.stage === 'document') docs.push(m.t);
          else if (start === null || m.t > start) start = m.t;
        });
      }
      const after = docs.filter(function (t) { return start !== null && t > start; });
      cycles.set(copy, { start: start, done: after.length ? Math.min.apply(null, after) : null });
    }
    return cycles.get(copy);
  };
  // This copy's markers, unless its own cycle was documented before the main
  // copy's latest start: a reused worktree then only carries on the main copy's
  // cycle (review of #249, R9).
  const mine = ownCycle(here);
  const mainStart = here === main ? null : ownCycle(main).start;
  const source = mine.start !== null && (mine.done === null || mainStart === null || mine.done > mainStart) ? here : main;
  const markers = [];
  let win = null;
  for (let i = 0; i < files.length; i++) {
    if (files[i].copy !== source) continue;
    // Older files cannot reach the window or move its start (see the header).
    const floor = since !== null ? since : (win && win.prevDoc !== undefined ? win.prevDoc : null);
    if (floor !== null && files[i].mtime < floor) break;
    stagesOf(entriesOf(files[i])).forEach(function (m) { markers.push(m); });
    markers.sort(function (a, b) { return a.t - b.t; });
    win = cycleWindow(markers, since);
  }
  if (!win || win.start >= end) {
    process.stdout.write(JSON.stringify({ window: null, ms: null, counts: null }) + '\n');
    return;
  }
  // The sessions counted: the source copy's, this copy's, and those of every
  // copy with no cycle of its own open when the window opened or started in it.
  // A file last written before the window holds nothing in it.
  const parallel = function (copy) {
    const c = ownCycle(copy);
    return c.start !== null && (c.done === null || c.done >= win.start);
  };
  const sessions = [];
  files.forEach(function (f) {
    if (f.mtime < win.start) return;
    if (f.copy !== source && f.copy !== here && parallel(f.copy)) return;
    sessions.push(entriesOf(f));
  });
  const counts = { turns: 0, testRuns: 0, agents: 0, backgroundAgents: 0, quiet: 0, sessions: 0 };
  let intervals = [];
  sessions.forEach(function (entries) {
    if (!entries.some(function (x) { return x.t >= win.start && x.t <= end; })) return;
    counts.sessions++;
    intervals = intervals.concat(sessionIntervals(entries, win.start, end, notices, counts));
  });
  process.stdout.write(JSON.stringify({
    window: { start: new Date(win.start).toISOString(), end: new Date(end).toISOString(), ms: end - win.start, from: win.from },
    ms: layTimeline(intervals, win.start, end),
    counts: counts
  }) + '\n');
}

// --- dispatch ---
if (opts.candidates) runCandidates();
else if (opts.add) runAdd();
else if (opts.heartbeat) runHeartbeat();
else if (opts.rollup) runRollup(true);
else if (opts.showRollup) runRollup(false);
else if (opts.setAxial) runSetAxial();
else if (opts.evidence) runEvidence();
else if (opts.recordFix) runRecordFix();
else if (opts.backfillCandidates) runBackfillCandidates();
else if (opts.addBackfill) runAddBackfill();
else if (opts.cycleTime) runCycleTime();
else if (opts.discard) runDiscard();
