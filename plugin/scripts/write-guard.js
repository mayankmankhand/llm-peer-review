#!/usr/bin/env node
'use strict';
// write-guard.js - find and undo what a helper wrote, outside Claude Code (issue #287).
//
// Why it exists: in Claude Code no helper the toolkit starts (a reviewer, a
// skeptic, a fix verifier, a critic) has a tool that edits files, and Claude
// Code enforces that. Codex and Antigravity cannot lock a helper to read-only,
// so a reviewer there could change the code it judges before the double-check
// has seen its findings. The guard does not prevent a write. It finds one and
// undoes it: begin records the tree before the helper starts, end puts back
// every path the helper changed and says so, and the run throws that helper's
// answer away and starts it once more. Rebuilt from issue 144's guard.
//
// Usage, from the project root, around one helper:
//   node .agents/tk/scripts/write-guard.js begin <label>
//   ... start the helper and wait for its answer ...
//   node .agents/tk/scripts/write-guard.js end <label>
// or around a batch, the helpers a stage starts together (issue #314):
//   node .agents/tk/scripts/write-guard.js begin <label> --batch <name>,<name>
//   ... start them all and wait for every answer ...
//   node .agents/tk/scripts/write-guard.js end <label>
//
//   begin  records HEAD, and for every path git status shows, its index entry
//          and a copy of its text, under reports/receipts/write-guard/<label>/.
//          It refuses while another label is still open: one snapshot is open
//          at a time. With --batch the one snapshot covers every helper named.
//   end    compares the tree with the snapshot and restores every path that
//          changed: its text (the copy, HEAD's version, or no file when the
//          helper made it) and its index entry (a path the helper staged is
//          unstaged). The text is written by this script, never by a git
//          command that writes git's folder, and the index is touched only
//          for a path the helper staged: Codex's sandbox keeps that folder
//          read-only (issue #314), where a helper cannot stage anything and
//          the undo must still work. It prints ONE line on stdout and writes the same line to
//          result.txt beside the snapshot, where a scorer can count it:
//            CLEAN                                     nothing changed
//            INVALID: reverted <n> change(s): <paths>  the helper wrote: throw its
//                                                      answer away, start it once more
//          A helper that committed moved HEAD: that is INVALID too, with
//          "(and HEAD moved)", and the commit is never rewound here; undoing a
//          commit is the user's decision.
//          For a batch, end prints one line for each helper, `<name>: <the
//          line above>`, and every helper gets the same verdict: a snapshot
//          cannot tell whose change a change was, so one change makes them all
//          INVALID, and the run starts those helpers again one at a time, each
//          under a guard of its own, where a writer is named. Each helper's
//          line is also written to a result.txt of its own, in
//          reports/receipts/write-guard/<label>-<name>/, so whatever counts
//          guarded helpers by those files counts helpers; the batch's own
//          result.txt opens with `BATCH of <n>: `, which no such count reads
//          as a verdict. Begin refuses a label that is one of those per-helper
//          folders, a label an earlier batch already used, and a batch one of
//          whose per-helper folders is already a guard's own or already holds
//          a verdict, so no verdict is written over another and two batches
//          never share one helper's folder. A run labels each batch with its
//          stamp and batch-<n>, and a helper it runs again alone with the
//          stamp and the helper's own name, so those names never meet.
//          A submodule that changed is the one thing end never puts back: HEAD
//          holds only a link to one of its commits, and deleting its folder
//          would lose work in it that was never pushed. It is left as it is,
//          and the line says so: `(and could not put back <n> submodule(s):
//          <paths>)`, INVALID like any other change.
//          Before it puts a path back, end keeps a copy of the file's text as
//          it found it, under reports/receipts/write-guard-undone/<label>/, and
//          names that folder on stderr: a change made while the helper ran may
//          have been the user's own, and the guard cannot tell whose it was.
//
// What it cannot see: files git ignores (they never show in git status), and
// paths under reports/ and artifacts/, which a run writes on purpose (receipts,
// rendered pages, and this guard's own snapshots).
//
// Contract: stdout = the one verdict line (end) or nothing (begin); stderr =
// notes. Exit 0 on begin and on either verdict; exit 2, with nothing written,
// when the guard could not run: not a git repository, a bad label or batch,
// another label still open, a label that would write over another guard's
// verdict, no snapshot to end, or a label that already ended.
// Dependency-free; git runs through execFileSync with argument arrays, never a
// shell string, and with literal pathspecs, so a path holding * or [ is a name.

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const IGNORED_PREFIXES = ['reports/', 'artifacts/'];
const GIT_ENV = Object.assign({}, process.env, { GIT_LITERAL_PATHSPECS: '1' });

function die(msg) { console.error('write-guard.js: ' + msg); process.exit(2); }
function git(args) {
  return execFileSync('git', args, { cwd: ROOT, env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }).toString();
}
function tryGit(args) { try { return git(args); } catch (e) { return null; } }

const [mode, label, ...extra] = process.argv.slice(2);
const USAGE = 'usage: write-guard.js begin <label> [--batch <name>,<name>] | end <label>   (a label or a name: letters, digits, dot, dash, underscore; starting with a letter or digit; each name once)';
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
if (!['begin', 'end'].includes(mode) || !label || !NAME.test(label)) die(USAGE);
// The helpers of a batch, by name, or null for a single helper.
let batch = null;
if (extra.length) {
  if (mode !== 'begin' || extra.length !== 2 || extra[0] !== '--batch') die(USAGE);
  batch = extra[1].split(',');
  if (batch.some(n => !NAME.test(n)) || new Set(batch).size !== batch.length) die(USAGE);
}

let ROOT = null;
try {
  ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
} catch (e) { /* reported below */ }
if (!ROOT) die('not inside a git repository, so there is no tree to snapshot');

const GUARD_DIR = path.join(ROOT, 'reports', 'receipts', 'write-guard');
const STATE_DIR = path.join(GUARD_DIR, label);
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const RESULT_FILE = path.join(STATE_DIR, 'result.txt');
const COPY_DIR = path.join(STATE_DIR, 'content');
const SELF = (() => {
  const rel = path.relative(ROOT, __filename);
  return rel.startsWith('..') || path.isAbsolute(rel) ? __filename : rel.split(path.sep).join('/');
})();

// Every path git status shows, with its two-letter code. A rename or copy
// carries its old name next in -z output, whichever column says R or C.
function status() {
  const parts = git(['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0');
  const seen = {};
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    const paths = [entry.slice(3)];
    if (/[RC]/.test(xy)) { i++; if (parts[i]) paths.push(parts[i]); }
    for (const p of paths) if (!IGNORED_PREFIXES.some(pre => p.startsWith(pre))) seen[p] = xy;
  }
  return seen;
}
// The index entry of every path, as `<mode> <object> <stage>`; a conflicted
// path holds one line per stage.
function indexEntries() {
  const map = new Map();
  for (const rec of git(['ls-files', '-s', '-z']).split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const rel = rec.slice(tab + 1);
    map.set(rel, map.has(rel) ? map.get(rel) + '\n' + rec.slice(0, tab) : rec.slice(0, tab));
  }
  return map;
}
// What sits at a path in the working tree: a file's sha256, a link's target,
// `other` for a folder or anything else, `absent` for nothing.
function stateOf(rel) {
  const abs = path.join(ROOT, rel);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { return 'absent'; }
  if (st.isSymbolicLink()) return 'link:' + fs.readlinkSync(abs);
  if (!st.isFile()) return 'other';
  return crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
}
function headCommit() { const h = tryGit(['rev-parse', '--verify', '-q', 'HEAD']); return h ? h.trim() : ''; }
// A path as the last checkpoint holds it: a file's mode and object, a
// submodule's link to a commit (`submodule` true), or null when HEAD has
// neither at that path.
function headEntry(rel) {
  const listed = tryGit(['ls-tree', '-z', 'HEAD', '--', rel]);
  const m = listed === null ? null : /^(\d{6}) (blob|commit) ([0-9a-f]+)\t/.exec(listed);
  return m ? { mode: m[1], object: m[3], submodule: m[2] === 'commit' } : null;
}
// Put a file back as the last checkpoint holds it, written here and never by
// `git checkout`, which also writes the index: Codex's sandbox keeps git's
// folder read-only (issue #314), and reading an object needs no write there.
// The text is the one a checkout would write (line endings and any filter
// applied), a link is made a link again, and a program keeps its mode.
function restoreFromHead(rel, entry) {
  const abs = path.join(ROOT, rel);
  const bytes = (args) => execFileSync('git', args, { cwd: ROOT, env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  fs.rmSync(abs, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (entry.mode === '120000') { fs.symlinkSync(bytes(['cat-file', 'blob', entry.object]).toString('utf8'), abs); return; }
  fs.writeFileSync(abs, bytes(['cat-file', '--filters', '--path=' + rel, entry.object]));
  if (entry.mode === '100755') fs.chmodSync(abs, 0o755);
}
// Remove a path the helper made, then each folder above it it left empty.
function removePath(rel) {
  const abs = path.join(ROOT, rel);
  fs.rmSync(abs, { recursive: true, force: true });
  for (let dir = path.dirname(abs); dir.startsWith(ROOT + path.sep); dir = path.dirname(dir)) {
    try { fs.rmdirSync(dir); } catch (e) { break; }
  }
}

if (mode === 'begin') {
  const open = fs.existsSync(GUARD_DIR)
    ? fs.readdirSync(GUARD_DIR).filter(n => fs.existsSync(path.join(GUARD_DIR, n, 'state.json')) && !fs.existsSync(path.join(GUARD_DIR, n, 'result.txt')))
    : [];
  if (open.length) {
    const since = (n) => { try { return JSON.parse(fs.readFileSync(path.join(GUARD_DIR, n, 'state.json'), 'utf8')).began || 'an unknown time'; } catch (e) { return 'an unknown time'; } };
    die(open.map(n => n + ' (begun ' + since(n) + ')').join(', ') + ' is still open. One snapshot is open at a time (helpers that start together share one, with --batch): end it first with `node ' + SELF + ' end ' + open[0] + '`. If no helper is running, an earlier run stopped part way: remove ' + path.relative(ROOT, path.join(GUARD_DIR, open[0])) + ' and begin again.');
  }
  // A batch's end writes each helper's verdict to <label>-<name>/result.txt, a
  // folder with no snapshot of its own. A label that names such a folder, or a
  // batch whose helper folder is already a guard's own, would write one verdict
  // over another, so begin refuses both and every verdict stays on record.
  if (fs.existsSync(RESULT_FILE) && !fs.existsSync(STATE_FILE)) die(label + ' is the folder that holds one helper\'s verdict from an earlier batch; begin under another label, so that verdict stays on record');
  // A label an earlier batch already used: that batch's end wrote a verdict for
  // each of its helpers beside this folder, and a second batch under the same
  // label would write over them. (A single helper may begin again under its
  // own label: its second run replaces its first.)
  let earlier = '';
  try { earlier = fs.readFileSync(RESULT_FILE, 'utf8'); } catch (e) { earlier = ''; }
  if (earlier.startsWith('BATCH of ')) die(label + ' is a label an earlier batch already used, and its helpers\' verdicts are on record under it; begin under another label (a batch takes the run\'s stamp and batch-<n>, counting from 1)');
  // A helper folder of this batch that is a guard's own, or already holds a
  // verdict of an earlier batch (two labels can spell one <label>-<name>).
  const taken = (batch || []).map(n => label + '-' + n).filter(n => fs.existsSync(path.join(GUARD_DIR, n, 'state.json')) || fs.existsSync(path.join(GUARD_DIR, n, 'result.txt')));
  if (taken.length) die(taken.join(', ') + ' is already a guard\'s own label or holds a verdict of an earlier batch, and this batch would write a helper\'s verdict over it; begin the batch under another label');
  const index = indexEntries();
  const files = {};
  for (const [rel, xy] of Object.entries(status())) files[rel] = { xy, state: stateOf(rel), index: index.get(rel) || null };
  fs.rmSync(STATE_DIR, { recursive: true, force: true });
  fs.mkdirSync(COPY_DIR, { recursive: true });
  for (const [rel, f] of Object.entries(files)) {
    if (f.state === 'absent' || f.state === 'other' || f.state.startsWith('link:')) continue;
    const dest = path.join(COPY_DIR, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), dest);
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify(Object.assign({ label, began: new Date().toISOString(), head: headCommit() }, batch ? { batch } : {}, { files }), null, 2) + '\n');
  console.error('write-guard: begin ' + label + (batch ? ', a batch of ' + batch.length + ' (' + batch.join(', ') + ')' : '') + ' (' + Object.keys(files).length + ' change(s) already in the tree recorded)');
  process.exit(0);
}

// mode === 'end'
if (!fs.existsSync(STATE_FILE)) die('no snapshot for ' + label + '; run begin first');
if (fs.existsSync(RESULT_FILE)) die(label + ' already ended (' + fs.readFileSync(RESULT_FILE, 'utf8').trim() + '); begin it again for another helper');
const snap = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
const now = status();
const index = indexEntries();
const reverted = [];
// Submodules that changed while the helper ran: named, never put back.
const left = [];
// The text end is about to undo, kept first. The folder is this label's, or
// the next free `<label>-<n>` when an earlier round under the label kept one,
// and it sits outside the label's state folder, which the next begin clears.
const UNDONE_ROOT = path.join(ROOT, 'reports', 'receipts', 'write-guard-undone');
let undoneDir = null;
const kept = [];
function keepUndone(rel) {
  const abs = path.join(ROOT, rel);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { return; }
  if (!st.isFile()) return;
  if (undoneDir === null) {
    undoneDir = path.join(UNDONE_ROOT, label);
    for (let n = 2; fs.existsSync(undoneDir); n++) undoneDir = path.join(UNDONE_ROOT, label + '-' + n);
  }
  const dest = path.join(undoneDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(abs, dest);
  kept.push(rel);
}
for (const rel of [...new Set([...Object.keys(now), ...Object.keys(snap.files)])].sort()) {
  const before = snap.files[rel];
  if (!before) {
    // Clean when the helper started: back to HEAD's version, or gone when HEAD
    // has no such path. The index entry is put back only when the helper
    // changed it (it staged the path), so an undo of working-tree changes
    // writes nothing in git's folder; where that folder is locked, a helper
    // could not have staged anything either.
    const entry = headEntry(rel);
    // A submodule is a repository of its own, and HEAD holds only a link to
    // one of its commits: nothing here can rebuild its folder, and deleting it
    // would lose whatever in it was never pushed. It stays as it is, named.
    if (entry && entry.submodule) { left.push(rel); continue; }
    keepUndone(rel);
    if (entry) restoreFromHead(rel, entry);
    else removePath(rel);
    if ((index.get(rel) || null) !== (entry ? entry.mode + ' ' + entry.object + ' 0' : null)) {
      if (entry) tryGit(['update-index', '--add', '--cacheinfo', entry.mode, entry.object, rel]);
      else tryGit(['rm', '-q', '--cached', '--ignore-unmatch', '--', rel]);
    }
    reverted.push(rel);
    continue;
  }
  const treeChanged = stateOf(rel) !== before.state;
  const indexChanged = (index.get(rel) || null) !== before.index;
  if (!treeChanged && !indexChanged) continue;
  if (indexChanged) {
    const entries = before.index ? before.index.split('\n') : [];
    if (!entries.length) tryGit(['rm', '-q', '--cached', '--ignore-unmatch', '--', rel]);
    else if (entries.length === 1) {
      const [fileMode, object] = entries[0].split(' ');
      git(['update-index', '--add', '--cacheinfo', fileMode, object, rel]);
    }
    // A path that was mid-conflict keeps its index as the helper left it: only
    // the user can say which side wins. It is still named below.
  }
  if (treeChanged) {
    const abs = path.join(ROOT, rel);
    keepUndone(rel);
    if (before.state === 'absent') removePath(rel);
    else if (before.state.startsWith('link:')) {
      fs.rmSync(abs, { recursive: true, force: true });
      fs.symlinkSync(before.state.slice('link:'.length), abs);
    } else if (before.state !== 'other') {
      fs.rmSync(abs, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.copyFileSync(path.join(COPY_DIR, rel), abs);
    }
  }
  reverted.push(rel);
}
const head = headCommit();
const headMoved = head !== snap.head;
const short = (sha) => (sha ? sha.slice(0, 7) : 'no commit');
if (kept.length) console.error('write-guard: the text of ' + kept.length + ' file(s) the guard put back is kept under ' + path.relative(ROOT, undoneDir).split(path.sep).join('/') + ' in case a change was the user\'s own');
if (headMoved) console.error('write-guard: HEAD moved from ' + short(snap.head) + ' to ' + short(head) + ' while ' + label + ' ran; the guard never rewinds a commit, so tell the user');
if (left.length) console.error('write-guard: ' + left.join(', ') + ' is a submodule, a repository inside this one, and it changed while ' + label + ' ran; the guard cannot put a submodule back and never deletes one, so the change is still there: tell the user');
const line = reverted.length || left.length || headMoved
  ? 'INVALID: reverted ' + reverted.length + ' change(s)' + (reverted.length ? ': ' + reverted.join(', ') : '')
    + (left.length ? ' (and could not put back ' + left.length + ' submodule(s): ' + left.join(', ') + ')' : '') + (headMoved ? ' (and HEAD moved)' : '')
  : 'CLEAN';
if (Array.isArray(snap.batch) && snap.batch.length) {
  // A batch: the same verdict for every helper, each in a folder of its own.
  for (const name of snap.batch) {
    const dir = path.join(GUARD_DIR, label + '-' + name);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'result.txt'), line + '\n');
  }
  fs.writeFileSync(RESULT_FILE, 'BATCH of ' + snap.batch.length + ': ' + line + '\n' + snap.batch.join('\n') + '\n');
  console.log(snap.batch.map(name => name + ': ' + line).join('\n'));
} else {
  fs.writeFileSync(RESULT_FILE, line + '\n');
  console.log(line);
}
