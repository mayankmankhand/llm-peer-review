#!/usr/bin/env node
'use strict';
// session-start.js - the plugin's SessionStart hook (issue #174). Two jobs:
//
//   1. Link. Point ${CLAUDE_PLUGIN_DATA}/current at the running plugin root, so
//      a stable path on this machine always reaches the installed plugin's
//      files (the toolkit-reference fragment is opened through it).
//   2. Version guard. Compare the running plugin version with the version the
//      project recorded in .claude/.toolkit-state.json and tell the user when
//      they differ, plus when the old copy-install still sits beside the plugin:
//      its manifest, or (with no state file yet) VERSION beside
//      .claude/commands/review.md or the old installer's rules-file stamp, the
//      same markers setup-project.js migrates by (see copyInstallMarkers).
//      And when the project carries the toolkit's copy for Codex, Antigravity
//      and Gemini CLI (issue #287), compare that copy's version
//      (.agents/tk/version.json) with the running plugin: an older copy is
//      rewritten by /tk:setup; a newer one means this plugin is behind, and
//      setup would put an older copy back for every agent.
//      And when a landing, pull or undo that Codex made here still has its
//      files waiting (see pendingApply), say so before anything is committed.
//
//   node "${CLAUDE_PLUGIN_ROOT}/scripts/session-start.js"
//
// Inputs: Claude Code passes a JSON object on stdin whose `source` is startup,
// resume, clear or compact. Warnings are printed for every source except
// compact (a compaction is not a new session, and repeating the notice there is
// noise); the link is made for every source. The project is CLAUDE_PROJECT_DIR,
// else the working folder.
//
// Output: hook stdout goes into Claude's context, not in front of the user, so
// every notice opens with an instruction to relay it in plain words. Silent when
// nothing applies.
//
// The recorded-version rule matches pre-push-check.js, which blocks a push when
// the running plugin is OLDER than the project's reference, and setup-project.js,
// which writes the state. The version helpers are duplicated in both on purpose:
// the pre-push check is also copied into non-plugin installs, which would not
// carry a shared module. Only a validated version is ever printed (see the
// helpers), because this output lands in Claude's context.
//
// The state file is looked for from the project folder upward to the git top
// level: Claude opened in a subfolder sets CLAUDE_PROJECT_DIR to that subfolder,
// but setup-project.js writes the state at the top level. The walk never reaches
// the home directory (its .claude is Claude Code's own config folder), and an
// unusable state file on the way is skipped (see walkUp and readStateUp).
//
// Exit code: always 0. A hook that fails must never block or disturb a session,
// so every error is swallowed (at most one short stderr line).
//
// Dependency-free, like every script under .claude/scripts/.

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

const STATE_REL = path.join('.claude', '.toolkit-state.json');
// The version stamp of the toolkit's copy for other agents (issue #287), at the
// git top level beside the state file. Committed like the state, so its version
// is validated the same way before it can be printed.
const LAYOUT_VERSION_REL = path.join('.agents', 'tk', 'version.json');
const STDIN_TIMEOUT_MS = 1000;

function note(msg) {
  try { process.stderr.write('session-start: ' + msg + '\n'); } catch (e) { /* nothing left to do */ }
}

function readJson(abs) {
  try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { return null; }
}

// >>> version helpers (issue #174) >>>
// Byte-identical in session-start.js, pre-push-check.js and setup-project.js,
// from this marker to the closing one. Each script must run on its own (the
// pre-push check is also copied alone into non-plugin installs), so there is no
// shared module; scripts/test-pre-push-check.js fails when the copies drift.
//
// A version is only ever taken from a string of one fixed, harmless shape:
// dotted numbers (one to four parts), an optional -suffix of letters, digits and
// dots, at most 32 characters. The state file these read is committed to the
// project, so a cloned repository controls it, and session-start.js prints the
// version into Claude's context: any other text there would be injected into
// it. A value of any other shape is no usable version - never printed, never
// compared, never a block.
const VERSION_SHAPE = /^\d+(\.\d+){0,3}(-[0-9A-Za-z.]+)?$/;
const VERSION_MAX_LENGTH = 32;
// The version as a safe string (surrounding whitespace dropped), or null.
function validVersion(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length <= VERSION_MAX_LENGTH && VERSION_SHAPE.test(t) ? t : null;
}
// Dotted numeric parts, any -suffix ignored: 7.0.1 < 7.1.0 < 7.10.0. Null for
// anything validVersion refuses, so a malformed value never produces a verdict.
function parseVersion(v) {
  const t = validVersion(v);
  return t === null ? null : t.split('-')[0].split('.').map(Number);
}
// -1, 0 or 1 as a is older than, equal to, or newer than b; null when either is unusable.
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (pa === null || pb === null) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
// The version a project is recorded at: auditedVersion (a /tk:upgrade stamped
// it, or a fresh setup wrote it), else previousVersion (a migration's old
// copy-install version), else version. The first key that names a version
// decides, validated: null when none names one or that value is unusable (no
// fall-through to a later key, so a malformed stamp cannot pick the reference).
function referenceVersion(state) {
  if (!state || typeof state !== 'object') return null;
  for (const key of ['auditedVersion', 'previousVersion', 'version']) {
    if (typeof state[key] === 'string' && state[key].trim() !== '') return validVersion(state[key]);
  }
  return null;
}
// The one plugin update instruction (issue #183), used by the version notice in
// session-start.js, the version block in pre-push-check.js and the stamp report
// in setup-project.js, and quoted word for word by the docs. The marketplace
// update comes first: measured on Claude Code 2.1.270, `claude plugin update`
// alone does not fetch a GitHub marketplace's cached catalog, so a new release
// tag is not seen until `claude plugin marketplace update` has run. A plugin
// installed for one project only takes the same update with --scope project.
// It reads as the middle of a sentence: each caller adds the words before it
// and the punctuation after it.
const PLUGIN_UPDATE_STEPS = 'run `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`'
  + ' (for a plugin installed for this project only, the same update with `--scope project`: `claude plugin update tk@llm-peer-review --scope project`),'
  + ' then restart Claude Code';
// <<< version helpers <<<
// >>> copy-install markers (7.1.0) >>>
// Byte-identical in setup-project.js and session-start.js, from this marker to
// the closing one (it uses the version helpers above);
// scripts/test-session-start.js fails when the copies drift.
//
// The files an old copy-install left in one folder, each something a project of
// its own would not have by accident:
//   manifest     .claude/.toolkit-manifest.json, written by installers from v5.5.0;
//   versionFile  VERSION beside .claude/commands/review.md (setup.sh copied
//                VERSION into projects from v4.0, setup.ps1 only from v5.1);
//   stamp        a .claude/rules/toolkit.md carrying the managed-file comment
//                the installers wrote into it: `<!-- Toolkit version: X |
//                Managed by LLM Peer Review` from v1.4, or before that `<!-- This
//                file is managed by the LLM Peer Review toolkit.` This is how an
//                install from before VERSION was copied into projects is
//                recognized. It needs no review.md beside it: the toolkit
//                shipped no review.md command for part of that era (removed in
//                v2, back in v3.5), and the comment alone is the toolkit's own.
// A stamp naming 7.0.0 or later is no marker, and it also cancels versionFile:
// /tk:setup seeds that same file stamped with the plugin version, and the
// toolkit's own repository carries it beside its own VERSION and review.md,
// while every installer that wrote a 7.x stamp also wrote a manifest, which
// stays a marker. A project with its own review.md and no marker has none.
// Only the presence of VERSION is read here, never its content, and a marker
// says nothing about whose VERSION it is (setup-project.js's versionFileOwner
// decides that for a migration).
// Returns { manifest, versionFile, stamp }, stamp null or { version } where
// version is validated (null when the stamp names no usable version).
const COPY_STAMP = /<!-- Toolkit version: ([^|\r\n]*)\| Managed by LLM Peer Review/;
const COPY_STAMP_EARLY = /<!-- This file is managed by the LLM Peer Review toolkit\./;
const COPY_STAMP_READ_BYTES = 4096;
function copyInstallMarkers(dir) {
  const isFile = (rel) => { try { return fs.statSync(path.join(dir, rel)).isFile(); } catch (e) { return false; } };
  const found = { manifest: isFile(path.join('.claude', '.toolkit-manifest.json')), versionFile: false, stamp: null };
  let pluginStamp = false;
  const rules = path.join('.claude', 'rules', 'toolkit.md');
  if (isFile(rules)) {
    let head = null;
    try {
      const fd = fs.openSync(path.join(dir, rules), 'r');
      try {
        const buf = Buffer.alloc(COPY_STAMP_READ_BYTES);
        head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0));
      } finally { fs.closeSync(fd); }
    } catch (e) { head = null; }
    const m = head === null ? null : COPY_STAMP.exec(head);
    if (m) {
      const v = validVersion(m[1]);
      if (v !== null && compareVersions(v, '7.0.0') !== -1) pluginStamp = true;
      else found.stamp = { version: v };
    } else if (head !== null && COPY_STAMP_EARLY.test(head)) {
      found.stamp = { version: null };
    }
  }
  found.versionFile = !pluginStamp && isFile(path.join('.claude', 'commands', 'review.md')) && isFile('VERSION');
  return found;
}
// <<< copy-install markers <<<

// Make `<dataDir>/current` point at target. Factored with the platform and fs
// injected so the Windows branch is testable anywhere. win32 uses a junction
// (no symlink privilege needed) and cannot rename over one, so it removes the
// old link first; POSIX builds a temp link beside the old one and renames it
// over, so `current` is never missing.
//
// A real folder (or file) at `current` is a stale copy, not user content: the
// data folder belongs to the plugin and only this hook makes `current`, but the
// 7.0.x hook ran `ln -sfn`, which Git Bash on Windows turns into a plain copy.
// Left in place, that copy would serve the old plugin's files forever. So it is
// moved aside, the link is made, and only then is the copy deleted; if the link
// cannot be made the copy is moved back. Returns true when the link is in place.
function linkCurrent(dataDir, target, platform, fsImpl) {
  const f = fsImpl || fs;
  const link = path.join(dataDir, 'current');
  f.mkdirSync(dataDir, { recursive: true });
  let existing = null;
  try { existing = f.lstatSync(link); } catch (e) { existing = null; }
  let aside = null;
  if (existing && !existing.isSymbolicLink()) {
    aside = link + '.stale-' + process.pid + '-' + Date.now();
    f.renameSync(link, aside);
    existing = null;
  }
  if (existing) {
    let current = null;
    try { current = f.readlinkSync(link); } catch (e) { current = null; }
    if (current !== null && path.resolve(dataDir, current) === path.resolve(target)) return true;
  }
  try {
    if (platform === 'win32') {
      if (existing) f.unlinkSync(link);
      f.symlinkSync(target, link, 'junction');
    } else {
      const tmp = link + '.tmp-' + process.pid + '-' + Date.now();
      try {
        f.symlinkSync(target, tmp, 'dir');
        f.renameSync(tmp, link);
      } catch (e) {
        try { f.unlinkSync(tmp); } catch (e2) { /* the temp link was never made */ }
        throw e;
      }
    }
  } catch (e) {
    if (aside) { try { f.renameSync(aside, link); } catch (e2) { /* the copy stays aside; the next session retries */ } }
    throw e;
  }
  if (aside) {
    try { f.rmSync(aside, { recursive: true, force: true }); } catch (e) { note('replaced the old copy at ' + link + ' but could not delete it from ' + aside); }
  }
  return true;
}

// A path's spellings to compare: as given and its real path, case-folded on
// Windows. Both sides of the home comparison use them, so a home directory or a
// project reached through a symlink (process.cwd() is already resolved) still
// matches.
function pathForms(p) {
  const forms = [path.resolve(p)];
  try { forms.push(fs.realpathSync(p)); } catch (e) { /* a missing folder has no real path */ }
  return process.platform === 'win32' ? forms.map(f => f.toLowerCase()) : forms;
}
function homeDirs() {
  let home = '';
  try { home = os.homedir(); } catch (e) { home = ''; }
  return home ? pathForms(home) : [];
}
const isHome = (dir, home) => pathForms(dir).some(f => home.indexOf(f) !== -1);

// Visit startDir and each folder above it, nearest first, until visit returns
// something other than null (that value is returned) or the walk ends (null).
// The walk ends:
//   - before the home directory, which is never a project root: its .claude is
//     the user's Claude Code config folder, so a project outside any repository
//     must never read state from there;
//   - after the first folder holding .git (a folder, or a file in a worktree or
//     submodule), so a state file belonging to an enclosing project is never read;
//   - at the filesystem root.
function walkUp(startDir, visit) {
  const home = homeDirs();
  let dir = path.resolve(startDir);
  for (;;) {
    if (isHome(dir, home)) return null;
    const found = visit(dir);
    if (found !== null) return found;
    if (fs.existsSync(path.join(dir, '.git'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// The nearest existing `rel` from startDir upward, or null.
function findUp(startDir, rel) {
  return walkUp(startDir, (dir) => {
    const candidate = path.join(dir, rel);
    return fs.existsSync(candidate) ? candidate : null;
  });
}

// The nearest usable state object from startDir upward, or null. A candidate
// that cannot be used as state at all (unreadable, a folder, not JSON, or JSON
// that is not an object) is skipped and the walk goes on, so a stray broken file
// in a subfolder never silences the top-level state. A parseable object is used
// even when its version keys are malformed: that yields no reference, exactly
// as referenceVersion refuses to fall through to a later key, so a crafted stamp
// can never hand the choice to a state file further up.
function readStateUp(startDir) {
  return walkUp(startDir, (dir) => {
    const state = readJson(path.join(dir, STATE_REL));
    return state !== null && typeof state === 'object' && !Array.isArray(state) ? state : null;
  });
}

// Whether startDir sits in a side copy (a git worktree) of a repository that
// has a main copy (issue #291). Setup and the upgrade stop in a side copy, so
// a notice that asks for either has to send the user to the main copy. No git
// process is started: a side copy's .git is a file naming its own git
// directory, `<main copy>/.git/worktrees/<name>`, and that directory holds
// `commondir` (the way to the shared git directory) and `gitdir` (the way back
// to the side copy's .git file). A side copy is told only when that way back
// leads to this .git file, which a stray .git file cannot claim. A submodule's
// git directory has no way back, and a bare repository's shared directory is
// not a folder named .git, so neither counts.
// The answer is yes or no and never the main copy's folder. All three link
// files are plain files, so an unpacked archive can ship a set that links
// back, and whatever a notice prints is text Claude reads: a folder named in
// ordinary words would arrive there as an instruction. No filter on the name
// stops that, so the notices name no folder; the stop line of setup or the
// upgrade names it when the user runs either in a side copy.
function inSideCopy(startDir) {
  const holder = walkUp(startDir, (dir) => (fs.existsSync(path.join(dir, '.git')) ? dir : null));
  if (holder === null) return false;
  try {
    const dotGit = path.join(holder, '.git');
    if (!fs.statSync(dotGit).isFile()) return false;
    const named = /^gitdir: (.+?)\r?$/m.exec(fs.readFileSync(dotGit, 'utf8'));
    if (!named) return false;
    const own = path.resolve(holder, named[1]);
    const back = path.resolve(own, fs.readFileSync(path.join(own, 'gitdir'), 'utf8').trim());
    if (fs.realpathSync(back) !== fs.realpathSync(dotGit)) return false;
    const shared = fs.realpathSync(path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim()));
    if (path.basename(shared) !== '.git') return false;
    return path.dirname(shared) !== fs.realpathSync(holder);
  } catch (e) {
    return false;   // a missing or unreadable link file: not a side copy this hook can vouch for
  }
}

// Whether the old copy-install still sits in this project: the nearest folder
// from startDir upward with any copy-install marker (see copyInstallMarkers,
// shared with setup-project.js) has a manifest, or has VERSION beside
// .claude/commands/review.md or the old rules stamp while no state file was
// found. The last two are exactly the shapes /tk:setup migrates without a
// manifest, and a state file means setup already ran there (a plugin project's
// seeded rules file carries a 7.x stamp, which is no marker and cancels the
// VERSION one, so its own review.md and VERSION stay silent either way; so does
// the toolkit's own repository). A manifest notifies with or without state.
// Whether a folder is the toolkit's own repository: its marketplace file names
// the toolkit. The same test setup-project.js and upgrade-audit.js make before
// they refuse to run there.
function marketplaceNamesToolkit(projectDir) {
  let json;
  try {
    json = JSON.parse(fs.readFileSync(path.join(projectDir, '.claude-plugin', 'marketplace.json'), 'utf8'));
  } catch (e) {
    return false;
  }
  if (!json || typeof json !== 'object') return false;
  if (json.name === 'llm-peer-review') return true;
  const plugins = Array.isArray(json.plugins) ? json.plugins : [];
  return plugins.some((p) => p && typeof p === 'object' && p.name === 'tk');
}

function copyInstallBeside(startDir, state) {
  const found = walkUp(startDir, (dir) => {
    const m = copyInstallMarkers(dir);
    return m.manifest || m.versionFile || m.stamp !== null ? m : null;
  });
  return found !== null && (found.manifest || state === null);
}

// The plain-text notices for this project, or [] when nothing applies. Both
// versions are validated before use, so neither can carry text of its own.
// A landing, pull or undo made in Codex moves git's records first and leaves
// its files to one `git apply` line that Codex runs next (outside-git.js, issues
// #318 and #320). Until that line runs, git shows those files as changed back
// to their old version, so an ordinary commit here would save the old files
// back over the change, and only the Codex scripts know they are waiting. So a
// session that opens here is told. Asked of git: its folder, HEAD, and whether
// the patch still applies, the check docs/INSTALL.md gives for doing it by
// hand. Returns the line to run, or null. Only fixed text and a side copy name
// of a checked shape are ever printed, since this output lands in Claude's
// context.
function pendingApply(projectDir) {
  const env = Object.assign({}, process.env, { GIT_LITERAL_PATHSPECS: '1' });
  const git = (args, cwd) => spawnProgram('git', args, { cwd, env, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
  const where = git(['rev-parse', '--show-toplevel', '--absolute-git-dir'], projectDir);
  if (where.status !== 0) return null;
  const [top, gitDir] = String(where.stdout).trim().split('\n');
  if (!top || !gitDir) return null;
  const pend = path.join(gitDir, 'tk-pending');
  const rec = readJson(path.join(pend, 'record.json'));
  if (!rec || !Array.isArray(rec.paths) || !rec.paths.length || typeof rec.from !== 'string' || !/^[0-9a-f]{40,64}$/.test(rec.from)) return null;
  const head = git(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], top);
  if (head.status !== 0 || String(head.stdout).trim() !== (rec.head || rec.to)) return null;
  // Each file on its own (issue #325), as the Codex scripts judge them: a file
  // still as it was before the step waits, and one changed by hand since is
  // work of its own, so one hand edit never silences the others. Compared with
  // no diff program and no text conversion.
  const paths = rec.paths.filter(p => typeof p === 'string' && p !== '');
  const waiting = paths.filter(p => git(['diff', '--quiet', '--no-ext-diff', '--no-textconv', rec.from, '--', p], top).status === 0);
  if (!waiting.length) return null;
  if (path.resolve(gitDir) === path.resolve(top, '.git')) {
    if (waiting.length === paths.length) return '`git apply .git/tk-pending/files.patch` in the project\'s main folder';
    // Only names of a plain shape are printed, since this text lands in Claude's context.
    const plain = (p) => /^[A-Za-z0-9._/-]{1,200}$/.test(p) && !p.startsWith('-') && !p.split('/').includes('..');
    return waiting.every(plain)
      ? '`git apply ' + waiting.map(p => '--include=' + p).join(' ') + ' .git/tk-pending/files.patch` in the project\'s main folder (it brings the ' + waiting.length + ' file(s) still waiting; the others were changed by hand since)'
      : 'the `git apply --include=...` line for the ' + waiting.length + ' file(s) still waiting, which the next Codex step in this folder prints';
  }
  const name = path.basename(gitDir);
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(name)
    ? 'the `git -C .claude/worktrees/' + name + ' apply ...` line Codex printed for this side copy'
    : 'the `git apply` line Codex printed for this side copy';
}

function notices(projectDir, runningRaw) {
  const out = [];
  const waiting = pendingApply(projectDir);
  if (waiting !== null) {
    out.push('Codex landing notice - tell the user this in plain words at the start of your reply: '
      + 'a landing, pull or undo that Codex made here moved git\'s records, but its files are not in place yet, '
      + 'so git shows them as changed back to their old version. Commit nothing here until they are: '
      + 'run ' + waiting + ' first.');
  }
  const state = readStateUp(projectDir);
  const reference = referenceVersion(state);
  const running = validVersion(runningRaw);
  const cmp = reference === null || running === null ? null : compareVersions(running, reference);
  // Setup and the upgrade stop in a side copy (issue #291), so a notice that
  // asks for either sends the user to the main copy, where they run, and
  // prints no folder (inSideCopy). Looked up once, and only when a notice
  // needs it.
  let side;
  const sideCopy = () => (side === undefined ? (side = inSideCopy(projectDir)) : side);
  if (cmp === -1) {
    out.push('Toolkit version notice - tell the user this in plain words at the start of your reply: '
      + 'this project was last set up or audited with toolkit ' + reference + ', but this session runs the tk plugin '
      + running + ', which is older. Pushes from this project will be blocked by the pre-push check until the plugin '
      + 'is updated: ' + PLUGIN_UPDATE_STEPS + '.');
  } else if (cmp === 1) {
    out.push('Toolkit version notice - tell the user this in plain words at the start of your reply: '
      + 'this project was set up or audited with toolkit ' + reference + ', and this session runs the tk plugin '
      + running + ', which is newer. ' + (!sideCopy()
        ? 'Run /tk:upgrade in this project: its every-upgrade checks cover the rules file, '
          + 'the settings and the seeded files, and its closing stamp clears this notice.'
        : 'This folder is a side copy of the project, so run /tk:upgrade in the main copy, not here: '
          + 'the upgrade stops in a side copy, and its closing stamp clears this notice once this branch has it.'));
  }
  const layoutFile = findUp(projectDir, LAYOUT_VERSION_REL);
  const layout = layoutFile === null ? null : validVersion((readJson(layoutFile) || {}).version);
  const layoutCmp = layout === null || running === null ? null : compareVersions(layout, running);
  if (layoutCmp === -1) {
    // Setup writes the copy, and it refuses to run in two places: the toolkit's
    // own repository, whose copy the maintainer build writes from the source,
    // and a side copy, where it sends the user to the main one.
    const copyRoot = path.dirname(path.dirname(path.dirname(layoutFile)));
    out.push('Toolkit version notice - tell the user this in plain words at the start of your reply: '
      + 'this project\'s copy of the toolkit for Codex, Antigravity and Gemini CLI (.agents/tk/) is at toolkit ' + layout
      + ', and this session runs the tk plugin ' + running + '. ' + (marketplaceNamesToolkit(copyRoot)
        ? 'This is the toolkit\'s own repository, where /tk:setup does not run and the copy is built from the source: '
          + 'run `node scripts/build-plugin.js --self` in a terminal there, after a pull when the source is behind.'
        : !sideCopy()
          ? 'Run /tk:setup in this project to rewrite that copy at ' + running + ', so every agent working here runs the same version.'
          : 'This folder is a side copy of the project, so run /tk:setup in the main copy, not here: '
            + 'setup stops in a side copy, and the copy it rewrites at ' + running + ' reaches this branch with that commit.'));
  } else if (layoutCmp === 1) {
    out.push('Toolkit version notice - tell the user this in plain words at the start of your reply: '
      + 'this project\'s copy of the toolkit for Codex, Antigravity and Gemini CLI (.agents/tk/) is at toolkit ' + layout
      + ', but this session runs the tk plugin ' + running + ', which is older. Update the plugin before working here: '
      + PLUGIN_UPDATE_STEPS + '. Until then /tk:setup and /tk:upgrade leave that newer copy as it is.');
  }
  if (copyInstallBeside(projectDir, state)) {
    out.push('Toolkit install notice - tell the user this in plain words at the start of your reply: '
      + 'the old copy-install of the toolkit is still in this project beside the tk plugin, so both /review and '
      + '/tk:review exist and it is easy to run the stale one. ' + (!sideCopy()
        ? 'Run /tk:setup to migrate the project onto the plugin.'
        : 'This folder is a side copy of the project, so run /tk:setup in the main copy, not here, '
          + 'to migrate the project onto the plugin: setup stops in a side copy.'));
  }
  return out;
}

// Read the hook's JSON from stdin, never waiting on a terminal and never longer
// than the timeout, then hand back the `source` (null when unknown).
function readSource(done) {
  if (process.stdin.isTTY) { done(null); return; }
  let buf = '';
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    try { process.stdin.removeAllListeners(); process.stdin.destroy(); } catch (e) { /* already closed */ }
    let source = null;
    try { const input = JSON.parse(buf); if (input && typeof input.source === 'string') source = input.source; } catch (e) { source = null; }
    done(source);
  };
  const timer = setTimeout(finish, STDIN_TIMEOUT_MS);
  try {
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { buf += chunk; });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  } catch (e) {
    finish();
  }
}

function main() {
  process.on('uncaughtException', (e) => { note(String(e && e.message || e)); process.exitCode = 0; });
  const pluginRoot = path.join(__dirname, '..');
  const meta = readJson(path.join(pluginRoot, '.claude-plugin', 'plugin.json'));
  // No plugin.json: this is the repository's source copy or a non-plugin run.
  if (!meta || typeof meta.version !== 'string') return;
  const running = meta.version;

  const dataDir = process.env.CLAUDE_PLUGIN_DATA;
  if (dataDir) {
    try { linkCurrent(dataDir, pluginRoot, process.platform); } catch (e) { note('could not link ' + path.join(dataDir, 'current') + ': ' + e.message); }
  }

  readSource((source) => {
    if (source === 'compact') return;
    try {
      const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
      const lines = notices(projectDir, running);
      if (lines.length) process.stdout.write(lines.join('\n\n') + '\n');
    } catch (e) {
      note(e.message);
    }
    process.exitCode = 0;
  });
}

if (require.main === module) {
  try { main(); } catch (e) { note(e.message); process.exitCode = 0; }
}

module.exports = { validVersion, parseVersion, compareVersions, referenceVersion, PLUGIN_UPDATE_STEPS, copyInstallMarkers, copyInstallBeside, findUp, readStateUp, linkCurrent, notices, pendingApply };
