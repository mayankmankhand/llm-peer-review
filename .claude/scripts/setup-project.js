#!/usr/bin/env node
'use strict';
// setup-project.js - seed a project for the toolkit plugin, or migrate a
// copy-install onto it. Run by the /tk:setup skill; ships inside the plugin.
//
//   node ${CLAUDE_PLUGIN_ROOT}/scripts/setup-project.js [--dry-run] [--force]
//        [--agents <codex,antigravity,gemini|none>] [--git-hook]
//        [--project <dir>] [--plugin-root <dir>]
//
// Three situations, detected from the project (issue #167, plan Step 5):
//
//   fresh            no toolkit files: write the seed, register the plugin.
//   copy-install     .claude/.toolkit-manifest.json is present: the installer
//                    script put the toolkit's files into this project. Classify
//                    every managed file against the manifest hash exactly as the
//                    installer does (sha256 over the file with carriage returns
//                    stripped), PAGE on any locally modified one, then back up,
//                    remove, reseed, and register the plugin.
//   copy-install     no manifest (an install from before v5.5.0), recognized by
//   (no manifest)    .claude/commands/review.md beside VERSION (unless the
//                    rules file carries a 7.x stamp), or, for an install from
//                    before VERSION was copied into projects, a
//                    .claude/rules/toolkit.md that carries the old installer's
//                    managed-file comment (see copyInstallMarkers).
//                    The shipped managed-paths.json says which paths the
//                    installers managed, the helper scripts early ones copied
//                    to the project's root scripts/ folder included; every
//                    present one is provenance unknown, so the run pages
//                    before touching anything, and --force proceeds. A root
//                    helper script is swept only when its content (carriage
//                    returns ignored) matches a copy the toolkit shipped, as
//                    listed in managed-paths.json's historicalHelperHashes;
//                    any other file of that name is the project's own, kept
//                    with its permission rows and named (issue #180). With no
//                    VERSION of the toolkit's the old version is the stamp's,
//                    and a stamp that names no usable version is recorded as
//                    `unknown`, so /tk:upgrade audits every convention instead
//                    of none.
//
// Which VERSION is the toolkit's (see versionFileOwner): projects commonly keep
// a VERSION of their own at the root, so on every migration a VERSION file is
// the old copy-install's only when the install shape says the installer wrote
// it: the manifest lists it, .claude/commands/review.md sits beside it, or it
// holds exactly the version the rules-file stamp names. Any other VERSION is
// the project's: never removed or backed up, never on the undo line, never read
// as the old toolkit version. The report names VERSION whenever it is removed.
//
// A migration refuses to start on a dirty git tree (or outside a repo) unless
// --force (an untracked or modified .claude/settings.json alone is not dirty:
// the plugin install writes it), because the undo line it prints relies on git holding the tree as it was. It removes
// first and seeds second (the manifest lists four root files the seed also
// writes; the other order deleted them), key-merges .claude/settings.json (the
// marketplace pointer is what tells a collaborator to install the plugin; a
// write-when-absent would skip every project that already has one), line-merges
// .gitignore, strips permission entries that point at removed scripts, deletes
// the stale .claude/scripts/node_modules, and writes .claude/.toolkit-state.json
// with one schema on both paths. Custom files in the managed directories are
// never touched: only paths the manifest (or managed-paths.json) names go.
//
// Two managed root files hold user content too and are never removed (issue
// #174): a migration line-merges .gitattributes like .gitignore (a Git LFS rule
// a project added survives), and artifacts/README.md is written only when absent.
//
// State and the version guard (issue #174): a fresh setup also records
// `auditedVersion` (its seed already satisfies the running version, so it is
// audited by construction); a migration does not, so session-start.js asks for
// /tk:upgrade. That holds only for a project really new to the toolkit: this
// run wrote the rules file and found no plugin-era stamp. A project with no
// state file whose .claude/rules/toolkit.md already carries a 7.x stamp (a
// clone whose git ignores the state file) was set up on the plugin before, so
// the stamp's version, validated, becomes `previousVersion` and no
// `auditedVersion` is written: the version guard and /tk:upgrade then measure
// from that stamp (review of 7.1.0, R1). When that stamp is newer than the
// running plugin, the guard blocks pushes until the plugin is updated, and the
// report says so and sends the user to update the plugin, not to /tk:explore.
// In that case `version` records the stamp's version too, never the older
// running one: `upgrade-audit.js --stamp` refuses only when the state already
// records a newer `version` or `auditedVersion`, so an older `version` would let
// a /tk:upgrade on the older plugin write that older version as audited, which
// becomes the reference and silently lifts the block the report promised.
// A re-run on a project already on the
// plugin raises `version` and `at` to the running version when it is newer,
// never lowers them, and never changes an existing `auditedVersion` or
// `previousVersion`. When neither exists
// (every fresh 7.0.x install, whose setup did not write auditedVersion),
// `version` itself is the audit reference, so the raise first copies the old
// `version` (and `at`) into `auditedVersion` (and `auditedAt`): otherwise the
// raise would silently empty /tk:upgrade's audit range and hide its notice.
// When that old `version` is unreadable or missing there is no reference to
// keep, which /tk:upgrade reads as "audit every convention", so the raise
// records `previousVersion: 'unknown'` instead (the literal a migration uses for
// an unknown copy-install version) and the audit still covers everything
// (review of 7.1.0, R9).
// Every version read from the project is validated by the helpers shared with
// session-start.js and pre-push-check.js: a value of any other shape is never
// compared as a version and never echoed into the report.
//
// The migration record (.claude/.toolkit-migration.json) carries a count of the
// dead permission rows it removed, never the rows: they come from the
// gitignored settings.local.json and hold this machine's paths, and the backup
// folder's copy of that file already keeps them. The seed gitignores the record.
//
// Settings files (issue #180). .claude/settings.local.json is gitignored, so git
// holds no copy of it, and .claude/settings.json can carry uncommitted edits:
// every run that changes either one first copies it into a backup folder (the
// migration's .toolkit-backup-<stamp>-plugin name, made unique per run), so the
// undo line copies it back instead of saying "restore by hand". Outside a
// migration that folder holds only those files, is made only when an existing
// one changes, and no migration record is written. A settings file that is not
// valid JSON, or whose shape the merge cannot keep (permissions.allow not a
// list, say), is never replaced: the run pages with nothing written, in every
// mode, and --force skips that file byte for byte. A rewritten file keeps its
// own indentation, line endings and byte order mark. The report names the
// permission rows it adds and removes (JSON-escaped, at most ten, then a count).
//
// Offered rows (issue #180). A toolkit row the owner deleted stays deleted: the
// offered-rows record in the working copy's git directory (see its block below)
// lists every seed row this working copy was offered, and a listed row is not
// added again. A row counts as present in either spelling (`:*` or ` *`, for
// Bash and PowerShell rules) and in any permissions list: allow, ask or deny.
// With no record yet, missing rows are added one last time and named. When
// settings.local.json itself is missing the record does not filter: a missing
// file holds no decision of the owner's (a `git clean -x` removes it too), so
// every seed row is offered again. Outside a git repository nothing is
// recorded, and a missing row is added and named on every run. The record is
// not part of the undo line, which restores the working tree: after undoing a
// run that added rows to an existing file, the next run names those rows as
// offered before and says how to be offered them again.
//
// The toolkit copy for other agents (issue #287). --agents takes codex,
// antigravity and gemini, comma-separated, or none, and chooses which coding
// agents besides Claude Code get the toolkit's in-project copy; a run without it
// reuses the choice the state file records (`agents`, a list, [] for none), and
// a project that never chose gets none. The copy is the plugin's agents-layout/
// folder, each file placed where its tk/manifest.json says when it is for a
// chosen tool or for all: .agents/skills/, .agents/tk/, .agents/agents/
// (Antigravity's helpers), .codex/agents/, .gemini/agents/, and the toolkit
// block between <!-- tk:begin --> and <!-- tk:end --> in AGENTS.md (and
// GEMINI.md for Gemini CLI), appended to a file of the project's own and
// replaced in place on a rerun. The project's copy of that manifest,
// .agents/tk/manifest.json, records what the last copy wrote: a file still
// matching it is the toolkit's and is replaced, one that differs was edited
// here (or is not the toolkit's) and is kept and named, never overwritten, and a
// file the last copy wrote that the new one no longer carries is named and left
// in place. upgrade-audit.js --stamp makes the same copy after a plugin update.
// --git-hook writes a git pre-push hook that runs the toolkit's push check (M11)
// before every push, whoever pushes, only when the repository has none yet; one
// that exists is named and left alone.
//
// The undo line: every run that created, changed or deleted something prints an
// `Undo:` line built per path from what the run actually did, the same way on a
// migration and on a fresh or plugin-mode run, and ordered so that following it
// left to right restores the tree as it was: first `git checkout --` the tracked
// files the run changed or deleted (only paths git tracks, so the checkout never
// aborts on an unmatched pathspec; a tracked file that was clean, or missing from
// the working tree, before the run), then delete the files it created that git
// does not track, then remove the folders it created if empty, then copy back
// from the backup folder every other file it changed or deleted (an untracked or
// ignored file, or a tracked one with uncommitted edits) that the backup holds,
// then restore by hand the rest, then remove the backup folder. A run that
// changed nothing prints no undo line. Paths are project-relative and
// shell-quoted.
//
// Exit codes: 0 done (or nothing to do), 1 error (the toolkit's own repository
// included: its marketplace file names the toolkit, see marketplaceNamesToolkit,
// and the run stops before it reads or writes anything), 3 paged (a decision is
// needed: locally modified files, provenance unknown, a dirty tree, or a
// settings file setup cannot merge without replacing it).
// --dry-run prints the same report and exit code and writes nothing.
//
// Dependency-free, like every script under .claude/scripts/. Run directly it
// sets up the project; required, it only exports the undo-line, copy-install
// marker, VERSION-owner, dead-permission, offered-rows, settings-format and
// backup-folder helpers for scripts/test-setup-project.js.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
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

const MARKETPLACE = 'llm-peer-review';
const MARKETPLACE_REPO = 'mayankmankhand/llm-peer-review';
const PLUGIN = 'tk';
const STATE_REL = '.claude/.toolkit-state.json';
const MANIFEST_REL = '.claude/.toolkit-manifest.json';
const MIGRATION_REL = '.claude/.toolkit-migration.json';
const MANAGED_DIRS = ['.claude/commands', '.claude/agents', '.claude/skills', '.claude/scripts', '.claude/rules'];
// Managed paths a migration keeps instead of removing: each can carry lines or
// text the user added, which a remove-and-reseed would silently delete.
const KEEP_ON_MIGRATION = ['.gitattributes', 'artifacts/README.md'];
// A permission row is dead when it can no longer allow anything real. Two kinds:
// the toolkit's own legacy row shapes (an absolute-path browse.js pipe that an
// old installer injected, the pre-skill review-commands row), and any row that
// names a script under .claude/scripts/ which will not exist in the project once
// this run finishes. The plugin's commands carry their own allowed-tools, so a
// row for a removed toolkit script is dead; a row for a script the project still
// has, its own custom tool included, is live and kept. The first version treated
// every .claude/scripts/ row as dead and deleted a kept custom script's row on
// every run (review of the v7.0.0 release, R2). The script name stops before a
// colon that ends it: Claude Code's "don't ask again" dialog wrote rows as
// `Bash(node .claude/scripts/our-report.js:*)` (it now writes the ` *` form,
// the same rule; see permissionRowKey), and reading that name as
// `our-report.js:` deleted a kept script's row on every run the same way.
// upgrade-audit.js carries the same regex; its test fails when the copies drift.
//
// Early installers copied their helper scripts to the project's ROOT scripts/
// folder (`node scripts/ask-gpt.js *`). A row for one of those counts as dead the
// same way, but only for the exact root paths the shipped managed-paths list
// names (`rootScripts`): projects commonly own a scripts/ folder, and a row for
// any other script there is the project's own and never touched.
const LEGACY_DEAD_PERMISSION = [
  // An old copy-install's absolute browse.js pipe row. Not a plugin cache row
  // (7.3.1 review, R1): those carry this machine's cache folder and are live.
  /^Bash\((echo|cat) \* \| node \/(?![^)]*\/plugins\/cache\/[^/)]+\/tk\/\*\/scripts\/browse\.js \*\)$)[^)]*\/(\.claude\/)?scripts\/browse\.js \*\)$/,
  /^Skill\(review-commands(:\*)?\)$/,
];
const ROOT_SCRIPT_ROW = /(?:^|[\s(])(?:\.\/)?scripts\/([^\s)'"*\/]+?):?(?=[\s)'"*]|$)/;
function deadPermission(row, willExist, rootScripts) {
  // The legacy shapes are written in the ` *` spelling, so a row is compared by
  // its permissionRowKey: the `:*` twin of the browse.js pipe is dead too (#180).
  if (LEGACY_DEAD_PERMISSION.some(re => re.test(permissionRowKey(row)))) return true;
  const m = /(?:^|[\s(])\.claude\/scripts\/([^\s)'"*]+?):?(?=[\s)'"*]|$)/.exec(row);
  if (m !== null) return !willExist('.claude/scripts/' + m[1]);
  const r = ROOT_SCRIPT_ROW.exec(row);
  return r !== null && !!rootScripts && rootScripts.has('scripts/' + r[1]) && !willExist('scripts/' + r[1]);
}
// >>> offered permission rows (issue #180) >>>
// Byte-identical in setup-project.js and upgrade-audit.js, from this marker to
// the closing one. Each script runs on its own (there is no shared module), so
// the block is copied; scripts/test-upgrade-audit.js fails when the copies drift.
//
// One rule, two spellings. Claude Code matches `Bash(ls:*)` exactly as it
// matches `Bash(ls *)`, so a Bash or PowerShell rule ending in `:*)` is the
// same rule as the one ending in ` *)`, and rows compare by permissionRowKey,
// which writes the ` *)` form. Only those two tools: in `Skill(tk:explore:*)` or
// `WebFetch(domain:github.com)` the colon belongs to the rule, so every other
// row compares exactly as written.
//
// The offered-rows record lists every toolkit seed permission row this working
// copy has been offered (found in its .claude/settings.local.json, or added
// there by /tk:setup), so a row the owner deleted afterwards is not offered
// again: /tk:setup does not add it back, and /tk:upgrade (C-9) does not report
// it missing. It lives in the working copy's git directory, at the path
// `git rev-parse --git-path tk-offered-rows.json` prints from the project, so
// git never commits it, no ignore line is needed, and a clone or another
// worktree starts with no record and is offered the rows again. Outside a git
// repository there is no record and nothing is remembered.
//
// Shape (version 1): { "version": 1, "offered": ["Bash(git add *)", ...] },
// where `offered` holds permissionRowKey values, sorted, each once. A missing
// file reads as status 'absent'. A file that cannot be read, is not valid JSON,
// or has any other shape reads as 'unreadable', which a caller treats as no
// record: the rows are offered once more and a new record is written.
const OFFERED_ROWS_FILE = 'tk-offered-rows.json';
const OFFERED_ROWS_VERSION = 1;
// The comparison key of a permission row: the row as written, except that a
// Bash or PowerShell rule ending in `:*)` gets the ` *)` ending. Null for a
// value that is not a string (no row).
function permissionRowKey(row) {
  if (typeof row !== 'string') return null;
  const m = /^(Bash|PowerShell)\(([\s\S]*):\*\)$/.exec(row);
  return m === null ? row : m[1] + '(' + m[2] + ' *)';
}
// The record's absolute path for the working copy at `dir`, or null outside a
// git repository (or when git cannot be run).
function offeredRowsPath(dir) {
  let out;
  try { out = execProgram('git', ['rev-parse', '--git-path', OFFERED_ROWS_FILE], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { return null; }
  const printed = out.replace(/\r?\n$/, '');
  return printed === '' ? null : path.resolve(dir, printed);
}
// { status: 'absent' | 'unreadable' | 'ok', keys }: `keys` is a Set of the
// recorded keys, empty unless the status is 'ok'.
function readOfferedRows(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { return { status: e && e.code === 'ENOENT' ? 'absent' : 'unreadable', keys: new Set() }; }
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  const ok = data !== null && typeof data === 'object' && !Array.isArray(data) && data.version === OFFERED_ROWS_VERSION
    && Array.isArray(data.offered) && data.offered.every(k => typeof k === 'string');
  return ok ? { status: 'ok', keys: new Set(data.offered.map(permissionRowKey)) } : { status: 'unreadable', keys: new Set() };
}
// Writes the record listing `keys` (any iterable of keys, sorted and each kept
// once here) through a temporary file renamed over the record, so a reader
// never sees half a file. True when written, false when it could not be.
function writeOfferedRows(file, keys) {
  const offered = [...new Set(keys)].filter(k => typeof k === 'string').sort();
  const tmp = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify({ version: OFFERED_ROWS_VERSION, offered }, null, 2) + '\n');
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* nothing left to clean */ }
    return false;
  }
}
// The plugin's own script rows (issues #185, #188, and the 7.3.1 review, R1).
// A plugin command types its scripts at the path ${CLAUDE_PLUGIN_ROOT} expands
// to, the versioned cache folder, so the seed names that folder with the
// placeholder <tk-plugin-cache>, which stands for the folder that holds every
// installed tk version. It is filled in with this machine's own folder, never a
// leading wildcard: a row starting `node */...` also matched
// `node -e "<code>" /.../scripts/x.js`, so inline code ran unasked (measured).
// With the full folder in front, only a command that runs a file inside it
// matches. Returns the rows with the placeholder filled in, and drops those rows
// when the plugin does not run from the cache (a --plugin-dir build), where no
// folder can be named safely.
const PLUGIN_CACHE_MARK = '<tk-plugin-cache>';
function pluginCacheFolder(pluginRoot) {
  const root = typeof pluginRoot === 'string' ? pluginRoot.replace(/[\\/]+$/, '') : '';
  const m = /^(.*[\\/]plugins[\\/]cache[\\/][^\\/]+[\\/]tk)[\\/][^\\/]+$/.exec(root);
  return m === null ? null : m[1].split('\\').join('/');
}
function fillPluginCache(rows, pluginRoot) {
  const folder = pluginCacheFolder(pluginRoot);
  return rows.filter(r => typeof r === 'string').flatMap(r => {
    if (!r.includes(PLUGIN_CACHE_MARK)) return [r];
    return folder === null ? [] : [r.split(PLUGIN_CACHE_MARK).join(folder)];
  });
}
// <<< offered permission rows <<<

// >>> the toolkit copy for other agents (issue #287) >>>
// Byte-identical in setup-project.js and upgrade-audit.js, from this marker to
// the closing one. Each script runs on its own (there is no shared module), so
// the block is copied; scripts/test-upgrade-audit.js fails when the copies drift.
// setup-project.js writes the copy for the tools --agents names (its header has
// the whole story), and upgrade-audit.js --stamp rewrites it after a plugin
// update for the tools the state file records, so both write it the same way.
// The block reads files through isJsonObject, readIfFile, readJson and
// validVersion, which each script defines alike, and uses the fs, os, path and
// crypto modules, which each script loads.
// A file the manifest marks `local` is for this folder on this machine: it is
// written here, kept out of git by a line this block adds to .gitignore, and
// never written into a side copy. Since issue #314 that is Codex's rules file,
// which is also a `template`: its two placeholders become this machine's node
// program and this project's own checkpoint script, each by its full path,
// because the rule lets exactly that command run outside Codex's sandbox. The
// Codex settings file was the local one before (a permission profile that
// opened git's folder, issue #287); a project that still carries it gets it
// rewritten, its .gitignore line taken away, and a report line saying so.
// Since issue #314, pass 2, the block also writes a pointer for each of the
// project's own commands, skills and helpers under .claude/ (the note above
// OWN_POINTERS has the rules), and reads the header of a markdown file
// through skillDescription and ownHeader.
const AGENT_TOOLS = ['codex', 'antigravity', 'gemini'];
const CODEX_SETTINGS = '.codex/config.toml';
// Two of Codex's limits fail without a word (issue #314; its AGENTS.md page
// and its skills page, read 2026-11-29). It stops reading project instructions
// "once the combined size reaches the limit defined by project_doc_max_bytes
// (32 KiB by default)", and its list of skills "uses at most 2% of the model's
// context window, or 8,000 characters when the context window is unknown".
// The copy block says so in one line each when a project passes one; neither
// stops the copy. The list budget is judged on the smaller figure.
const CODEX_DOC_CAP_BYTES = 32 * 1024;
const CODEX_SKILL_LIST_CHARS = 8000;
// A skill file's description, from its header: a quoted or a plain value.
function skillDescription(buf) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(buf.toString('utf8'));
  const line = m ? /^description:[ \t]*(.*)$/m.exec(m[1]) : null;
  if (!line) return '';
  const v = line[1].trim();
  if (v.startsWith('"')) { try { return String(JSON.parse(v)); } catch (e) { return v; } }
  return v.replace(/^'|'$/g, '');
}
// A project's own commands, skills and helpers (issue #314, pass 2). The copy
// carries the toolkit's; what a project wrote itself under .claude/ reaches
// these tools through pointers: one short entry under .agents/skills/ for each
// own command or skill, and one Codex helper file under .codex/agents/ for each
// own helper. A pointer names the project's file and translates nothing. An
// own file with the name of a toolkit entry gets none, and the report says so.
// The pointers written are listed in a record of their own, so a later run
// removes one whose file under .claude/ is gone, refreshes one that is still
// as it was written, and never touches a file the record does not list or one
// edited by hand. The toolkit's own repository gets none: there every file
// under .claude/ is the toolkit's, and the copy already carries it.
const OWN_POINTERS = '.agents/tk/own-pointers.json';
const OWN_POINTERS_NOTE = 'Written by the LLM Peer Review toolkit\'s setup and upgrade commands: the entries they wrote for this project\'s own commands, skills and helpers. A later run removes one whose file under .claude/ is gone, and leaves alone a file edited by hand or not listed here.';
const OWN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const OWN_DEST = /^(?:\.agents\/skills\/[^/]+\/(?:SKILL\.md|agents\/openai\.yaml)|\.codex\/agents\/[^/]+\.toml)$/;
const OWN_TOOLKIT_NAME = 'named like a toolkit entry (the toolkit\'s own entry is the one these tools list)';
// The same, when the file in the toolkit entry's place stays (issue #329): it
// was edited here or not written by setup, so the toolkit's entry is not written.
const OWN_TOOLKIT_KEPT = 'named like a toolkit entry, whose place holds a file edited here or not written by setup, so that file stays and the toolkit\'s entry is not written (move that file away, then run this again)';
const OWN_ENTRY_TEXT = (source) => 'This is one of this project\'s own commands. Its text is `' + source + '`. Read that file in full now and follow it as your instructions for this task. It was written for Claude Code: `AGENTS.md`, under "Words written for Claude Code", says how to read its terms here. Where it says `$ARGUMENTS`, it means what the user typed after the command\'s name.';
const OWN_HELPER_TEXT = (source) => 'This is one of this project\'s own helpers. Your instructions are the file `' + source + '`: read it in full first, through the shell, and follow it. It was written for Claude Code: where it names the Read, Grep or Glob tool, read and search through the shell. Answer in the form that file asks for.';
// Codex's policy file for an own entry that is not started from a plain
// request: its header says `user-invocable: false` (not a command) or
// `disable-model-invocation: true` (only the user starts it). Codex's skills
// page: with `allow_implicit_invocation` false, "explicit `$skill` invocation
// still works".
const OWN_POLICY = '# One of this project\'s own entries that a plain request does not start:\n# Codex never starts it by itself; naming it still does.\npolicy:\n  allow_implicit_invocation: false\n';
// A markdown file's header fields (plain `key: value` lines, quotes dropped)
// and the first heading under the header.
function ownHeader(buf) {
  const text = buf.toString('utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const fields = {};
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/.exec(line);
      if (kv) fields[kv[1]] = kv[2].trim().replace(/^(["'])(.*)\1$/, '$2');
    }
  }
  const heading = /^#[ \t]+(.+?)[ \t]*$/m.exec(m ? text.slice(m[0].length) : text);
  return { fields, heading: heading ? heading[1] : '' };
}
// The project's own entries for the chosen tools, as the pointers to write:
// { count, entries: [{ dest, source, text }], skipped: [{ source, why }] }.
// `going` holds the files this run removes (a migration's toolkit files),
// which are not the project's own.
function ownEntries(project, manifest, agents, going) {
  const out = { count: 0, entries: [], skipped: [] };
  const list = (rel) => { try { return fs.readdirSync(path.join(project, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); } catch (e) { return []; } };
  const toolkit = (rel) => isJsonObject(manifest.files[rel]);
  // One file under .claude/, read once: null when it is not there or is on its way out.
  const own = (source) => (going.has(source) ? null : readIfFile(path.join(project, source)));
  const described = (buf, head, name) => { const d = skillDescription(buf); return (d && !/^[>|][+-]?$/.test(d) ? d : '') || head.heading || name; };
  const put = (source, dest, text) => {
    if (out.entries.some(e => e.dest === dest)) { out.skipped.push({ source, why: 'another own entry has the same name' }); return false; }
    out.entries.push({ dest, source, text });
    return true;
  };
  const entry = (name, source) => {
    const buf = own(source);
    if (buf === null) return;
    out.count++;
    if (!OWN_NAME.test(name)) { out.skipped.push({ source, why: 'a name these tools cannot list' }); return; }
    if (toolkit('skills/' + name + '/SKILL.md')) { out.skipped.push({ source, why: OWN_TOOLKIT_NAME, dest: '.agents/skills/' + name + '/SKILL.md' }); return; }
    const head = ownHeader(buf);
    if (!put(source, '.agents/skills/' + name + '/SKILL.md', '---\nname: ' + name + '\ndescription: ' + JSON.stringify(described(buf, head, name)) + '\n---\n\n' + OWN_ENTRY_TEXT(source) + '\n')) return;
    if (agents.includes('codex') && (head.fields['user-invocable'] === 'false' || head.fields['disable-model-invocation'] === 'true')) put(source, '.agents/skills/' + name + '/agents/openai.yaml', OWN_POLICY);
  };
  // A skill first: where an own command has the name of an own skill, the skill's file is the one pointed at.
  for (const d of list('.claude/skills')) if (d.isDirectory()) entry(d.name, '.claude/skills/' + d.name + '/SKILL.md');
  for (const d of list('.claude/commands')) if (d.isFile() && d.name.endsWith('.md')) entry(d.name.slice(0, -3), '.claude/commands/' + d.name);
  // A command in a subfolder of .claude/commands/ (issue #325, from #317):
  // Claude Code names it by its file name and shows the subfolder in its
  // description, so its entry here takes the file name too, after the ones at
  // the top. A folder reached through a link is not walked.
  const walkCommands = (rel, depth) => {
    for (const d of list(rel)) {
      if (d.isDirectory() && depth < 4) walkCommands(rel + '/' + d.name, depth + 1);
      else if (d.isFile() && d.name.endsWith('.md')) entry(d.name.slice(0, -3), rel + '/' + d.name);
    }
  };
  for (const d of list('.claude/commands')) if (d.isDirectory()) walkCommands('.claude/commands/' + d.name, 1);
  if (agents.includes('codex')) {
    for (const d of list('.claude/agents')) {
      if (!d.isFile() || !d.name.endsWith('.md')) continue;
      const source = '.claude/agents/' + d.name;
      const buf = own(source);
      if (buf === null) continue;
      out.count++;
      const head = ownHeader(buf);
      const name = head.fields.name || d.name.slice(0, -3);
      if (!OWN_NAME.test(name) || !OWN_NAME.test(d.name.slice(0, -3))) { out.skipped.push({ source, why: 'a name these tools cannot list' }); continue; }
      if (toolkit('codex/agents/' + name + '.toml')) { out.skipped.push({ source, why: OWN_TOOLKIT_NAME, dest: '.codex/agents/' + name + '.toml' }); continue; }
      put(source, '.codex/agents/' + name + '.toml', '# One of this project\'s own helpers: a pointer to ' + source + ', written by the LLM Peer Review toolkit\'s setup command in Claude Code; its upgrade command rewrites it.\n'
        + 'name = ' + JSON.stringify(name) + '\ndescription = ' + JSON.stringify(described(buf, head, name)) + '\ndeveloper_instructions = \'\'\'\n' + OWN_HELPER_TEXT(source) + '\n\'\'\'\n');
    }
  }
  return out;
}
const LOCAL_IGNORE_NOTE = '# Added by the LLM Peer Review toolkit: written into this copy only, never saved in git';
const LAYOUT_DIR = 'agents-layout';
const LAYOUT_MANIFEST = 'tk/manifest.json';
const PROJECT_LAYOUT_MANIFEST = '.agents/tk/manifest.json';
const BLOCK_BEGIN = '<!-- tk:begin -->';
const BLOCK_END = '<!-- tk:end -->';
// The tools a state file records, or null when it records no choice.
function recordedAgents(state) {
  return isJsonObject(state) && Array.isArray(state.agents) ? AGENT_TOOLS.filter(t => state.agents.includes(t)) : null;
}
// The sha256 a layout manifest records (the build hashes text with LF line
// endings) of these bytes with every carriage return dropped, so a checkout
// that turned LF into CRLF never reads as an edit.
function sha256Lf(buf) {
  return crypto.createHash('sha256').update(Buffer.from(buf.toString('latin1').replace(/\r/g, ''), 'latin1')).digest('hex');
}
// A manifest path that stays inside the project: relative, forward slashes,
// no drive, and no empty, `.` or `..` part.
function safeLayoutPath(rel) {
  return typeof rel === 'string' && rel !== '' && !rel.startsWith('/') && !/\\|^[A-Za-z]:/.test(rel) && rel.split('/').every(s => s !== '' && s !== '.' && s !== '..');
}
// Why `rel`, a path of the project, cannot be written or deleted from here
// (issue #325), or null when it can: it does not stay inside the project by its
// text, or a folder on the way to it is a link, which would carry the write or
// the delete somewhere else. With `self`, the path itself being a link counts
// too, since a write through it lands where it points; a delete of a link
// removes the link only, so a delete passes self false. A part that does not
// exist yet ends the walk: nothing past it can be a link.
function linkedPart(project, rel, self) {
  if (!safeLayoutPath(rel)) return rel + ' is not a path inside the project';
  const parts = rel.split('/');
  let at = project;
  for (let i = 0; i < parts.length; i++) {
    at = path.join(at, parts[i]);
    let st = null;
    try { st = fs.lstatSync(at); } catch (e) { return null; }
    if (st.isSymbolicLink() && (self || i < parts.length - 1)) return parts.slice(0, i + 1).join('/') + ' is a link';
  }
  return null;
}
// The toolkit block in a file's text, [start, end) from its begin marker to the
// end of its end marker, or null when the text holds no whole block. A marker
// counts only on a line of its own, outside fenced code (issue #329): one named
// in the project's own prose or in a code sample is text, and splicing the
// block over the words between two such mentions broke the file. Fences pair
// as markdown pairs them: a fence closes only on a bare fence of its own
// character at least as long. One that never closes is read as text, since
// the toolkit's block (which holds no fence) is written after the project's
// own text: otherwise the block below it hid, and every run added a copy.
function toolkitBlockSpan(text) {
  const lines = text.split('\n');
  const asText = new Set();
  for (;;) {
    let fence = null;
    let start = -1;
    let at = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\r$/, '');
      const run = asText.has(i) ? null : /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (run && fence === null && !(run[1][0] === '`' && run[2].includes('`'))) {
        fence = { ch: run[1][0], len: run[1].length, line: i };
      } else if (run && fence !== null && run[1][0] === fence.ch && run[1].length >= fence.len && run[2].trim() === '') {
        fence = null;
      } else if (fence === null && line.trim() === BLOCK_BEGIN && start === -1) {
        start = at + line.indexOf(BLOCK_BEGIN);
      } else if (fence === null && line.trim() === BLOCK_END && start !== -1) {
        return [start, at + line.indexOf(BLOCK_END) + BLOCK_END.length];
      }
      at += lines[i].length + 1;
    }
    if (fence === null) return null;
    asText.add(fence.line);
  }
}
// Whether `inner` is `outer` or lies inside it, as the disk resolves both.
function insideFolder(outer, inner) {
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  const rel = path.relative(real(outer), real(inner));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
// Why Codex's rules file cannot be written with this node program, or null
// when it can. The rule lets the program it names run outside Codex's sandbox,
// so the program must sit where that sandbox cannot write: not inside the
// project, and not inside a temp folder.
function unsafeRuleProgram(node, project, temps) {
  if (insideFolder(project, node)) return 'this machine\'s node program is inside the project, where Codex\'s sandbox can write';
  if (temps.some(t => insideFolder(t, node))) return 'this machine\'s node program is inside a temp folder, where Codex\'s sandbox can write';
  return null;
}
// Why no rule can name this plugin's scripts, or null when one can (issue
// #325): the rule lets a script in this folder run outside Codex's sandbox, so
// the folder must sit where that sandbox cannot write: not inside the project,
// and not inside a temp folder. The toolkit's own repository, whose built
// plugin/ sits inside it, is that case.
function unsafePluginFolder(pluginRoot, project, temps) {
  if (insideFolder(project, pluginRoot)) return 'the plugin\'s folder is inside the project, where Codex\'s sandbox can write';
  if (temps.some(t => insideFolder(t, pluginRoot))) return 'the plugin\'s folder is inside a temp folder, where Codex\'s sandbox can write';
  return null;
}
// The temp folders Codex's sandbox leaves writable: the system's, and /tmp.
const sandboxTemps = () => [os.tmpdir()].concat(process.platform === 'win32' ? [] : ['/tmp']);
// A template's text for this project on this machine (issue #325): {{node}}
// becomes the node program that is running, {{plugin:<file>}} the plugin's own
// copy of that script, in the scripts folder of the plugin folder setup works
// from, and {{project}} this project's folder, each a quoted full path through
// no link. Returns { text } or { why } when no rule can be written: a script
// the plugin does not carry, or a placeholder left (an older template that
// named the project's own copy, which a pull can change).
function fillLayoutTemplate(source, project, pluginRoot) {
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  const scripts = real(path.join(pluginRoot, 'scripts'));
  let text = source.toString('utf8').split('{{node}}').join(JSON.stringify(process.execPath)).split('{{project}}').join(JSON.stringify(real(project)));
  const lacking = [];
  text = text.replace(/\{\{plugin:([A-Za-z0-9][A-Za-z0-9._-]*)\}\}/g, (m, name) => {
    const file = path.join(scripts, name);
    let st = null;
    try { st = fs.statSync(file); } catch (e) { st = null; }
    if (st === null || !st.isFile()) lacking.push(name);
    return JSON.stringify(file);
  });
  if (lacking.length) return { why: 'it names a script this plugin does not carry, ' + lacking.join(', ') };
  if (/\{\{/.test(text)) return { why: 'it names a script inside the project, which a pull can change' };
  return { text: Buffer.from(text, 'utf8') };
}
// The sandbox self-test for one plan (issue #325): null when Codex's sandbox
// held here, else why no rule is written. It runs inside `codex sandbox` (the
// shared module beside this script has it), and its record goes into the
// plugin's folder, beside the scripts a rule names, where the plugin's copy of
// a script reads it before it acts. A rule is written only where it held.
// The text the Codex settings file will hold after this run (issue #325): the
// copy this run writes there, or undefined (read what is there now) when it is
// kept or not planned, so a settings file this run rewrites is judged as it
// will be.
function plannedSettings(plan) {
  const s = plan.files.find(f => f.dest === CODEX_SETTINGS);
  return s && s.status !== 'kept' ? s.next.toString('utf8') : undefined;
}
function selfTestWhy(project, pluginRoot, projectSettings) {
  let check = null;
  try { check = require('./outside-git.js').sandboxCheck; } catch (e) { check = null; }
  if (typeof check !== 'function') return 'the sandbox self-test could not run: this plugin carries no sandbox check';
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };
  const t = check(real(project), real(pluginRoot), { useRecord: false, projectSettings });
  if (t.answer === 'held') return null;
  return t.answer === 'not held' ? 'the sandbox self-test showed Codex\'s sandbox does not hold here: ' + t.why : 'the sandbox self-test could not run: ' + t.why;
}
// The rules files setup writes per machine (issue #325): each lets one toolkit
// script out of Codex's sandbox with no question. Setup owns them, so one
// that is not due here is removed, whatever it holds, and named with `why`
// (null: the reason is already among the plan's problems).
const MACHINE_RULES = ['checkpoint', 'host-reads', 'side-copies', 'landing'].map(n => '.codex/rules/tk-' + n + '.rules');
// Why a rule for a step Codex now asks about goes (a withheld route, or a
// retired one).
const ASKS_AGAIN = 'rules for steps this toolkit no longer lets past Codex\'s sandbox, so Codex asks before each of them';
// The routes the toolkit retired (issue #325, its close-out): v8.1.0 wrote a
// rule for each, and once their scripts were deleted no build names them, as
// withheld or otherwise, so a rule an earlier run wrote for one goes by this
// fixed list.
const RETIRED_RULES = ['side-copies', 'landing'].map(n => '.codex/rules/tk-' + n + '.rules');
// The files only v8.1.0's copy wrote, each with the fingerprint (sha256Lf) of
// the bytes it wrote, as that release's manifest records them. A project
// updated since has a manifest that no longer lists them, so its own record
// cannot vouch for them; this list does. One whose bytes match is deleted like
// any other leftover, and one edited here is kept and named.
const RETIRED_FILES = {
  '.agents/tk/scripts/land.js': ['9de6fde6ca5b0a345fcdf322761d6566feb5874a189085bf26d00d3e0325be71'],
  '.agents/tk/scripts/sidecopy.js': ['914e7d19b577db200e6434c727ba799a3490d35b90c6b0c69a6b2d96da2d0b6f'],
};
function dropMachineRules(project, plan, why, only) {
  for (const dest of only || MACHINE_RULES) {
    if (plan.rulesGone.some(g => g.dest === dest)) continue;
    if (readIfFile(path.join(project, dest)) === null) continue;
    // Never a delete through a linked folder (issue #325): it would land
    // outside the project. The rule stays, and the report says why.
    const linked = linkedPart(project, dest, false);
    if (linked) { if (!plan.linked.some(l => l.dest === dest)) plan.linked.push({ dest, why: linked, block: false }); continue; }
    plan.rulesGone.push({ dest, why });
  }
}
// What copying the plugin's layout would do for the chosen tools:
//   { layout (false when the plugin carries none), version, manifest (its
//     bytes), files: [{ rel, dest, next, status, block }], kept-aside lists }
// status is new (nothing there), update (the last copy's file, unedited), same
// (already current) or kept (edited here, or not the toolkit's, so never
// overwritten). The last copy is what the project's .agents/tk/manifest.json
// recorded. A block entry (AGENTS.md, GEMINI.md) is judged on the text between
// its markers and merged into the project's own file: appended when the file
// has no block, replaced in place when it has one. `staleGone` names files the
// last copy wrote that this layout no longer carries, still as the toolkit
// wrote them, which are deleted; `stale`, such files edited here (or not
// readable as a file), which are left in place; `unchosen`, files for a tool
// no longer chosen that the last copy wrote, also left in place.
function planAgentsLayout(project, pluginRoot, agents, anyVersion, leaving) {
  const plan = { layout: false, version: null, newer: null, manifest: null, files: [], stale: [], staleGone: [], rulesGone: [], linked: [], manifestLinked: null, unchosen: [], problems: [], sideCopy: [], ignoreAdd: [], ignoreDrop: [], oldProfile: null, warnings: [],
    ownFound: 0, ownSkipped: [], ownGone: [], ownStale: [], ownLeft: [], ownRecord: null };
  // Codex no longer chosen (another tool, or none): a rule an earlier run wrote
  // here would still let a script out of its sandbox (issue #325).
  if (!agents || !agents.includes('codex')) dropMachineRules(project, plan, 'Codex is no longer chosen for this project');
  if (!agents || !agents.length) return plan;
  const root = path.join(pluginRoot, LAYOUT_DIR);
  const manifestBytes = readIfFile(path.join(root, LAYOUT_MANIFEST));
  let manifest = null;
  try { manifest = manifestBytes === null ? null : JSON.parse(manifestBytes.toString('utf8')); } catch (e) { manifest = null; }
  if (!isJsonObject(manifest) || !isJsonObject(manifest.files)) return plan;
  plan.layout = true;
  plan.version = validVersion(manifest.version);
  plan.manifest = manifestBytes;
  const oldManifest = readJson(path.join(project, PROJECT_LAYOUT_MANIFEST), null);
  const oldFiles = isJsonObject(oldManifest) && isJsonObject(oldManifest.files) ? oldManifest.files : {};
  // A copy a newer plugin wrote is left exactly as it is: this plugin's older
  // files would move every agent in the project back a version (a second
  // machine, or a teammate, that has not updated the plugin yet). The
  // maintainer build passes anyVersion: the toolkit's own copy follows the
  // source in that working copy, whichever way its version moved.
  const lastVersion = isJsonObject(oldManifest) ? validVersion(oldManifest.version) : null;
  if (!anyVersion && plan.version !== null && lastVersion !== null && compareVersions(lastVersion, plan.version) === 1) {
    // This plugin vouches for no rule beside a copy it did not write (issue
    // 321, gap 2): the rules an earlier run wrote here go until it is updated.
    plan.newer = lastVersion;
    dropMachineRules(project, plan, 'the copy here is newer than this plugin, which vouches for no rule beside it');
    return plan;
  }
  const oldEntry = (rel) => (isJsonObject(oldFiles[rel]) && typeof oldFiles[rel].sha256 === 'string' ? oldFiles[rel] : null);
  // What `.git` is here: a folder in a main copy, a file in a side copy, and
  // nothing outside a repository.
  let dotGit = null;
  try { dotGit = fs.statSync(path.join(project, '.git')); } catch (e) { dotGit = null; }
  // The sandbox self-test's answer, once it has run for a rule (see below).
  let selfTest;
  // The project's own pointers an earlier run wrote (issue #329): one still as
  // it was written, in the place a new toolkit entry now takes, is replaced by
  // that entry; the record drops it below, where every toolkit place is left out.
  const ownRecord = readJson(path.join(project, OWN_POINTERS), null);
  const ownWritten = (dest, current) => {
    const r = isJsonObject(ownRecord) && isJsonObject(ownRecord.pointers) ? ownRecord.pointers[dest] : null;
    return isJsonObject(r) && typeof r.sha256 === 'string' && sha256Lf(current) === r.sha256;
  };
  for (const rel of Object.keys(manifest.files).sort()) {
    const entry = manifest.files[rel];
    if (!isJsonObject(entry)) continue;
    if (!safeLayoutPath(rel) || !safeLayoutPath(entry.path)) { plan.problems.push(rel + ' (not a path inside the project)'); continue; }
    const dest = entry.path;
    const current = readIfFile(path.join(project, dest));
    const last = oldEntry(rel);
    if (entry.tool !== 'all' && !agents.includes(entry.tool)) {
      if (!entry.block && current !== null && last !== null && sha256Lf(current) === last.sha256) plan.unchosen.push(dest);
      continue;
    }
    if (entry.local === true && dotGit !== null && dotGit.isFile()) { plan.sideCopy.push(dest); continue; }
    // Never written through a link (issue #325): a linked AGENTS.md (shared with
    // CLAUDE.md, say) or a linked .codex folder would carry the write elsewhere.
    const linked = linkedPart(project, dest, true);
    if (linked) { plan.linked.push({ dest, why: linked, block: entry.block === true }); continue; }
    const source = readIfFile(path.join(root, rel));
    if (source === null) { plan.problems.push(rel + ' (missing from the plugin\'s layout)'); continue; }
    let next = source;
    let status;
    if (entry.template === true) {
      // Written per machine, so never judged against the manifest's hash: the
      // file is the toolkit's own, and is current when it holds this machine's
      // text. Its words name this machine's node program and the plugin's own
      // script (issue #325), so both must sit where Codex's sandbox cannot
      // write. A rule that cannot be written here goes, if an earlier run
      // wrote one: setup owns the file, and an old one may name the project's
      // own copy of a script, which a pull can change.
      const filled = fillLayoutTemplate(source, project, pluginRoot);
      let why = unsafeRuleProgram(process.execPath, project, sandboxTemps()) || unsafePluginFolder(pluginRoot, project, sandboxTemps()) || filled.why || null;
      // Last, the sandbox self-test, once for the whole plan.
      if (why === null) {
        if (selfTest === undefined) selfTest = selfTestWhy(project, pluginRoot, plannedSettings(plan));
        why = selfTest;
      }
      if (why !== null) {
        if (current !== null) dropMachineRules(project, plan, null, [dest]);
        plan.problems.push(dest + ' (' + why + ', so no rule is written' + (current !== null ? ', the one here is removed,' : '') + ' and Codex asks first)');
        continue;
      }
      next = filled.text;
      status = current === null ? 'new' : sha256Lf(current) === sha256Lf(next) ? 'same' : 'update';
    } else if (entry.block) {
      const text = current === null ? null : current.toString('utf8');
      const span = text === null ? null : toolkitBlockSpan(text);
      const block = source.toString('utf8').replace(/\n+$/, '');
      if (span && text.slice(span[0], span[1]) === block) status = 'same';
      else if (span && last !== null && sha256Lf(Buffer.from(text.slice(span[0], span[1]) + '\n', 'utf8')) !== last.sha256) status = 'kept';
      else {
        status = current === null ? 'new' : 'update';
        next = Buffer.from(text === null ? block + '\n'
          : span ? text.slice(0, span[0]) + block + text.slice(span[1])
          : text + (text === '' || text.endsWith('\n') ? '' : '\n') + (text === '' ? '' : '\n') + block + '\n', 'utf8');
      }
    } else if (current !== null && sha256Lf(current) === sha256Lf(source)) status = 'same';
    else if (current === null) status = 'new';
    else if (last !== null && sha256Lf(current) === last.sha256) status = 'update';
    else if (last === null && !anyVersion && ownWritten(dest, current)) status = 'update';
    else status = 'kept';
    plan.files.push({ rel, dest, next, status, block: entry.block === true, local: entry.local === true, template: entry.template === true });
    // The permission profile issue #287 shipped, still in the settings file.
    if (dest === CODEX_SETTINGS && current !== null && /^default_permissions\s*=\s*"tk"/m.test(current.toString('utf8')) && status !== 'same') plan.oldProfile = status === 'kept' ? 'kept' : 'rewritten';
  }
  // A route the build withholds (the copy's manifest names it `withheld`, issue
  // #325): its script is not in the copy and Codex asks before each of its
  // steps, so a rule an earlier run wrote here for it goes, whatever it names.
  if (isJsonObject(manifest.routes)) {
    const withheld = Object.keys(manifest.routes).sort().filter(name => manifest.routes[name] === 'withheld' && /^[a-z][a-z0-9-]*$/.test(name));
    dropMachineRules(project, plan, ASKS_AGAIN, withheld.map(name => '.codex/rules/tk-' + name + '.rules'));
  }
  dropMachineRules(project, plan, ASKS_AGAIN, RETIRED_RULES);
  // A file the last copy wrote that this layout no longer carries goes when it
  // is still as the toolkit wrote it: its fingerprint is the one the last
  // copy's manifest records. One edited here is kept and named. The manifest is
  // a file of the project, so a cloned project could name any path in it: only
  // a file inside a folder this layout itself writes into (`.agents/`,
  // `.codex/`, `.gemini/`) is ever deleted, and never through a link.
  const layoutFolders = new Set(Object.values(manifest.files).filter(e => isJsonObject(e) && safeLayoutPath(e.path) && e.path.includes('/')).map(e => e.path.split('/')[0]));
  const carried = new Set(Object.values(manifest.files).filter(isJsonObject).map(e => e.path));
  const mayDelete = (dest) => layoutFolders.has(dest.split('/')[0]) && !linkedPart(project, dest, true);
  const leftover = (dest, fingerprints) => {
    const current = readIfFile(path.join(project, dest));
    if (current === null) { if (fs.existsSync(path.join(project, dest))) plan.stale.push(dest); return; }
    (fingerprints.includes(sha256Lf(current)) && mayDelete(dest) ? plan.staleGone : plan.stale).push(dest);
  };
  for (const rel of Object.keys(oldFiles).sort()) {
    const last = oldEntry(rel);
    if (manifest.files[rel] !== undefined || last === null || last.block || !safeLayoutPath(last.path) || plan.rulesGone.some(g => g.dest === last.path)) continue;
    leftover(last.path, [last.sha256]);
  }
  // A file only v8.1.0's copy wrote, which a later manifest no longer lists.
  for (const dest of Object.keys(RETIRED_FILES).sort()) {
    if (carried.has(dest) || plan.stale.includes(dest) || plan.staleGone.includes(dest)) continue;
    leftover(dest, RETIRED_FILES[dest]);
  }
  // This project's own commands, skills and helpers: a pointer for each (the
  // note above OWN_POINTERS has the rules). `leaving` names the files this run
  // removes, and the maintainer build (anyVersion) writes the toolkit's own
  // copy, which gets none.
  if (!anyVersion) {
    const going = new Set(leaving || []);
    const found = ownEntries(project, manifest, agents, going);
    plan.ownFound = found.count;
    // An own entry skipped for a toolkit name whose place stays is said so (issue #329).
    plan.ownSkipped = found.skipped.map(x => (x.why === OWN_TOOLKIT_NAME && plan.files.some(f => f.dest === x.dest && f.status === 'kept') ? { source: x.source, why: OWN_TOOLKIT_KEPT } : { source: x.source, why: x.why }));
    const record = readJson(path.join(project, OWN_POINTERS), null);
    const recorded = isJsonObject(record) && isJsonObject(record.pointers) ? record.pointers : {};
    const lastOf = (dest) => (isJsonObject(recorded[dest]) && typeof recorded[dest].sha256 === 'string' && typeof recorded[dest].source === 'string' ? recorded[dest] : null);
    const toolkitDests = new Set(plan.files.map(f => f.dest));
    const next = {};
    for (const e of found.entries) {
      const linkedHere = linkedPart(project, e.dest, true);
      if (linkedHere) { plan.linked.push({ dest: e.dest, why: linkedHere, block: false }); if (lastOf(e.dest) !== null) next[e.dest] = lastOf(e.dest); continue; }
      const current = readIfFile(path.join(project, e.dest));
      const bytes = Buffer.from(e.text, 'utf8');
      const last = lastOf(e.dest);
      // Written when it is not there, refreshed when it is still as the last run
      // wrote it, and kept when it was edited by hand or setup never wrote it.
      const status = current === null ? 'new' : sha256Lf(current) === sha256Lf(bytes) ? 'same' : last !== null && sha256Lf(current) === last.sha256 ? 'update' : 'kept';
      plan.files.push({ rel: 'own:' + e.dest, dest: e.dest, next: bytes, status, block: false, local: false, own: e.source });
      if (status !== 'kept') next[e.dest] = { source: e.source, sha256: sha256Lf(bytes) };
      else if (last !== null) next[e.dest] = last;
    }
    // A pointer an earlier run wrote that this run does not plan. Its file
    // under .claude/ is gone: the pointer goes too when it is still as it was
    // written, and stays, as the project's own, when it was edited. Its file
    // is still there and this run still points at it, only not by this entry
    // (a helper given a new name, a skill that dropped its only-the-user
    // flag): the entry is stale and goes the same way. Its file is still there
    // and no longer pointed at (a tool no longer chosen, a name now skipped):
    // left as it is.
    for (const dest of Object.keys(recorded).sort()) {
      const last = lastOf(dest);
      if (last === null || found.entries.some(e => e.dest === dest) || !OWN_DEST.test(dest) || !safeLayoutPath(dest) || !safeLayoutPath(last.source) || toolkitDests.has(dest)) continue;
      const current = readIfFile(path.join(project, dest));
      if (current === null) continue;
      // An own policy file in a skill folder a toolkit entry now takes (issue
      // #329) belongs to the entry the toolkit replaced, so it goes the same way.
      const taken = /^\.agents\/skills\/([^/]+)\/agents\/openai\.yaml$/.exec(dest);
      if (taken && toolkitDests.has('.agents/skills/' + taken[1] + '/SKILL.md')) {
        if (sha256Lf(current) !== last.sha256) plan.ownLeft.push(dest);
        else { plan.ownGone.push(dest); plan.ownStale.push(dest); }
        continue;
      }
      const pointedAt = found.entries.some(e => e.source === last.source) && (!/^\.codex\/|\/agents\/openai\.yaml$/.test(dest) || agents.includes('codex'));
      if (!pointedAt && !going.has(last.source) && readIfFile(path.join(project, last.source)) !== null) { next[dest] = last; continue; }
      if (sha256Lf(current) !== last.sha256) plan.ownLeft.push(dest);
      else { plan.ownGone.push(dest); if (pointedAt) plan.ownStale.push(dest); }
    }
    const text = Buffer.from(JSON.stringify({ note: OWN_POINTERS_NOTE, pointers: Object.fromEntries(Object.keys(next).sort().map(k => [k, next[k]])) }, null, 2) + '\n', 'utf8');
    const have = readIfFile(path.join(project, OWN_POINTERS));
    if ((Object.keys(next).length || have !== null) && (have === null || !have.equals(text))) plan.ownRecord = text;
    // A pointer that goes, through a linked folder, would be deleted outside.
    plan.ownGone = plan.ownGone.filter(dest => { const l = linkedPart(project, dest, false); if (l) plan.linked.push({ dest, why: l, block: false }); return !l; });
    const recordLinked = plan.ownRecord !== null ? linkedPart(project, OWN_POINTERS, true) : null;
    if (recordLinked) { plan.linked.push({ dest: OWN_POINTERS, why: recordLinked, block: false }); plan.ownRecord = null; }
  }
  if (agents.includes('codex')) {
    // What the project will hold once this plan is applied: a file the plan
    // writes as it will be written, any other as it is on disk.
    const after = (f) => (f.status === 'new' || f.status === 'update' ? f.next : readIfFile(path.join(project, f.dest)) || Buffer.alloc(0));
    const say = (n) => n.toLocaleString('en-US');
    const rulesText = plan.files.find(f => f.dest === 'AGENTS.md');
    const bytes = rulesText ? after(rulesText).length : 0;
    if (bytes > CODEX_DOC_CAP_BYTES) {
      plan.warnings.push('AGENTS.md is ' + say(bytes) + ' bytes with the toolkit block, over the ' + say(CODEX_DOC_CAP_BYTES) + ' bytes Codex reads by default (project_doc_max_bytes), so Codex stops reading before the end: shorten the project\'s own text in AGENTS.md, or raise project_doc_max_bytes in your Codex settings');
    }
    // Every entry Codex will find under .agents/skills/: the toolkit's, and the project's own.
    const described = new Map();
    for (const f of plan.files) {
      const m = /^\.agents\/skills\/([^/]+)\/SKILL\.md$/.exec(f.dest);
      if (m) described.set(m[1], skillDescription(after(f)).length);
    }
    let own = [];
    try { own = fs.readdirSync(path.join(project, '.agents', 'skills')); } catch (e) { own = []; }
    for (const name of own) {
      if (described.has(name) || plan.ownGone.includes('.agents/skills/' + name + '/SKILL.md')) continue;
      const file = readIfFile(path.join(project, '.agents', 'skills', name, 'SKILL.md'));
      if (file !== null) described.set(name, skillDescription(file).length);
    }
    const chars = [...described.values()].reduce((a, b) => a + b, 0);
    if (chars > CODEX_SKILL_LIST_CHARS) {
      plan.warnings.push('the descriptions of the ' + described.size + ' entries under .agents/skills/ total ' + say(chars) + ' characters, over the ' + say(CODEX_SKILL_LIST_CHARS) + ' Codex gives its list of skills when it does not know the model\'s context window (2% of the window when it does), so Codex may shorten them or leave entries out: shorten the descriptions of the project\'s own skills there');
    }
  }
  // A local file this copy holds is kept out of git: in a repository, each
  // one's line is added to .gitignore unless it is already there. A file an
  // older copy kept out of git that this layout saves in git loses its line,
  // unless it was edited here and is kept as it is.
  const localHere = plan.files.filter(f => f.local && f.status !== 'kept').map(f => f.dest);
  const wasLocal = plan.files.filter(f => !f.local && f.status !== 'kept' && isJsonObject(oldFiles[f.rel]) && oldFiles[f.rel].local === true).map(f => f.dest);
  if ((localHere.length || wasLocal.length) && dotGit !== null && linkedPart(project, '.gitignore', true)) plan.linked.push({ dest: '.gitignore', why: linkedPart(project, '.gitignore', true), block: false });
  else if ((localHere.length || wasLocal.length) && dotGit !== null) {
    const ignore = readIfFile(path.join(project, '.gitignore'));
    const lines = ignore === null ? [] : ignore.toString('utf8').split(/\r?\n/).map(l => l.trim());
    plan.ignoreAdd = localHere.filter(d => !lines.includes('/' + d) && !lines.includes(d)).map(d => '/' + d);
    plan.ignoreDrop = wasLocal.map(d => '/' + d).filter(l => lines.includes(l));
  }
  // The copy's own record of what it wrote, never written through a link.
  if (plan.layout) {
    plan.manifestLinked = linkedPart(project, PROJECT_LAYOUT_MANIFEST, true);
    if (plan.manifestLinked) plan.linked.push({ dest: PROJECT_LAYOUT_MANIFEST, why: plan.manifestLinked, block: false });
  }
  return plan;
}
// Write what the plan says: each new or updated file, then the manifest's copy,
// which tells the next run what this one wrote. Returns the paths written.
function applyAgentsLayout(project, plan) {
  const written = [];
  // The per-machine rules that are not due here go first, a copy newer than
  // this plugin included (planAgentsLayout says why for each). Each is kept out
  // of git, so nothing is left to commit.
  for (const gone of plan.rulesGone) { fs.rmSync(path.join(project, gone.dest), { force: true }); written.push(gone.dest); }
  if (plan.newer) return written;
  for (const f of plan.files) {
    if (f.status !== 'new' && f.status !== 'update') continue;
    // Checked again at the write: the plan named every link it saw (issue #325).
    if (linkedPart(project, f.dest, true)) continue;
    fs.mkdirSync(path.dirname(path.join(project, f.dest)), { recursive: true });
    fs.writeFileSync(path.join(project, f.dest), f.next);
    written.push(f.dest);
  }
  // Each leftover the last copy wrote, still as the toolkit wrote it. Checked
  // again at the delete: a link put in its way since the plan is never followed.
  for (const dest of plan.staleGone || []) {
    if (linkedPart(project, dest, true)) continue;
    fs.rmSync(path.join(project, dest), { force: true });
    written.push(dest);
  }
  for (const dest of plan.ownGone) {
    fs.rmSync(path.join(project, dest), { force: true });
    // The entry's own folder goes with it, when nothing else is left inside.
    for (let d = path.posix.dirname(dest); d.split('/').length > 2; d = path.posix.dirname(d)) { try { fs.rmdirSync(path.join(project, d)); } catch (e) { break; } }
    written.push(dest);
  }
  if (plan.ownRecord !== null) {
    fs.mkdirSync(path.dirname(path.join(project, OWN_POINTERS)), { recursive: true });
    fs.writeFileSync(path.join(project, OWN_POINTERS), plan.ownRecord);
    written.push(OWN_POINTERS);
  }
  if (plan.layout && !plan.manifestLinked) {
    const abs = path.join(project, PROJECT_LAYOUT_MANIFEST);
    const current = readIfFile(abs);
    if (current === null || !current.equals(plan.manifest)) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, plan.manifest);
      written.push(PROJECT_LAYOUT_MANIFEST);
    }
  }
  if (plan.ignoreAdd.length || plan.ignoreDrop.length) {
    const abs = path.join(project, '.gitignore');
    const current = readIfFile(abs);
    let text = current === null ? '' : current.toString('utf8');
    let add = plan.ignoreAdd.slice();
    const lines = text.split('\n');
    const at = lines.findIndex(l => plan.ignoreDrop.includes(l.trim()));
    if (at !== -1) {
      // The first line to go gives its place to the lines that come, so they
      // stay under the toolkit's own comment; with none to come, the comment
      // goes too when no line is left under it.
      const rest = lines.filter((l, i) => i === at || !plan.ignoreDrop.includes(l.trim()));
      const place = rest.indexOf(lines[at]);
      rest.splice(place, 1, ...add);
      if (!add.length && place > 0 && rest[place - 1].trim() === LOCAL_IGNORE_NOTE && (place >= rest.length || rest[place].trim() === '')) rest.splice(place - 1, 1);
      add = [];
      text = rest.join('\n');
    }
    if (add.length) text = text + (text === '' || text.endsWith('\n') ? '' : '\n') + (text === '' ? '' : '\n') + LOCAL_IGNORE_NOTE + '\n' + add.join('\n') + '\n';
    fs.writeFileSync(abs, text);
    written.push('.gitignore');
  }
  return written;
}
// The report's lines for the per-machine rules a run removes (issue #325), one
// line for each reason; a rule whose reason is among the plan's problems is
// named there instead.
function rulesGoneLines(plan, done) {
  const lines = [];
  for (const why of [...new Set(plan.rulesGone.map(g => g.why).filter(Boolean))]) {
    lines.push('    ' + (done ? 'removed' : 'to remove') + ' (' + why + '): ' + plan.rulesGone.filter(g => g.why === why).map(g => g.dest).join(', '));
  }
  return lines;
}
// The report's lines for the copy. `agents` is null when the project never
// chose (no lines but a rule it removes), `recorded` says the choice came from the state file, and
// `done` says the files were already written. Every file written is named, one
// line per folder.
function agentsLayoutReport(plan, agents, recorded, done) {
  if (agents === null) { const gone = rulesGoneLines(plan, done); return gone.length ? ['  Codex rules written here for this machine:'].concat(gone) : []; }
  if (!agents.length) return ['  Toolkit copy for other agents: none' + (recorded ? ' (the state file records none)' : ' chosen') + '.'].concat(rulesGoneLines(plan, done));
  const who = agents.join(', ');
  if (!plan.layout) return ['  Toolkit copy for ' + who + ': this plugin carries no such copy (no ' + LAYOUT_DIR + '/ folder), so nothing is written; update the plugin to one that does.'].concat(rulesGoneLines(plan, done));
  if (plan.newer) return ['  Toolkit copy for ' + who + ': the copy in this project is at toolkit ' + plan.newer + ', newer than this plugin\'s (' + plan.version + '), so nothing is written. Update the plugin, then run this again.'].concat(rulesGoneLines(plan, done));
  const lines = ['  Toolkit copy for ' + who + ' (toolkit ' + (plan.version || 'of an unknown version') + ')' + (recorded ? ', as the state file records' : '') + ':'];
  const by = (s) => plan.files.filter(f => !f.own && f.status === s);
  const writes = by('new').concat(by('update')).filter(f => !f.local);
  lines.push('    ' + (done ? 'written' : 'to write') + ' (' + writes.length + (writes.length ? ', with ' + PROJECT_LAYOUT_MANIFEST + ' recording them' : '') + ')' + (writes.length ? ':' : ': nothing, every file is current'));
  const folders = new Map();
  for (const f of writes) {
    const key = f.block ? f.dest : f.dest.split('/').slice(0, 2).join('/') + '/';
    if (!folders.has(key)) folders.set(key, []);
    folders.get(key).push(f.dest + (f.block ? ' (the toolkit block between its markers)' : ''));
  }
  for (const list of folders.values()) lines.push('      ' + list.join(', '));
  const localHere = plan.files.filter(f => f.local && f.status !== 'kept');
  if (localHere.length) lines.push('    kept out of git, written for this folder on this machine (Codex reads it only in a project you have trusted in Codex)'
    + (plan.ignoreAdd.length ? '; .gitignore gains its line, and that file joins the commit' : '') + ': ' + localHere.map(f => f.dest).join(', '));
  if (plan.sideCopy.length) lines.push('    not written where .git is a file (a side copy or a submodule), where Codex asks first: ' + plan.sideCopy.join(', '));
  if (plan.oldProfile === 'rewritten') lines.push('    ' + (done ? 'rewritten' : 'to rewrite') + ': ' + CODEX_SETTINGS + ' held the old permission profile, which opened git\'s folder to Codex\'s sandbox; it now holds the cap on open helpers only and is saved in git like the other files'
    + (plan.ignoreDrop.length ? ', so .gitignore loses its line' : '') + '. Codex\'s sandbox keeps git\'s folder locked again, and a checkpoint is saved by the toolkit\'s checkpoint script.');
  if (plan.oldProfile === 'kept') lines.push('    ' + CODEX_SETTINGS + ' still holds the old permission profile, edited here, so it is kept as it is: it opens git\'s folder to Codex\'s sandbox, with a known way round its locked hooks. Remove its default_permissions line and its [permissions.tk] tables (or delete the file), then run this again.');
  if (by('same').length) lines.push('    already current: ' + by('same').length);
  if (by('kept').length) lines.push('    kept as they are, edited here or not the toolkit\'s (its copy is not written): ' + by('kept').map(f => f.dest).join(', '));
  lines.push(...rulesGoneLines(plan, done));
  if ((plan.staleGone || []).length) lines.push('    ' + (done ? 'deleted' : 'to delete') + ' (no longer in the toolkit, and still as the toolkit wrote them): ' + plan.staleGone.join(', '));
  if (plan.stale.length) lines.push('    no longer in the toolkit, left in place (remove them by hand when unwanted): ' + plan.stale.join(', '));
  if (plan.unchosen.length) lines.push('    for a tool no longer chosen, left in place (remove them by hand when unwanted): ' + plan.unchosen.join(', '));
  const own = plan.files.filter(f => f.own);
  if (plan.ownFound || plan.ownGone.length || plan.ownLeft.length) {
    lines.push('    this project\'s own commands, skills and helpers under .claude/ (' + plan.ownFound + '), each listed for these tools by a short entry that points at its file; ' + OWN_POINTERS + ' records the entries written');
    const ownWrites = own.filter(f => f.status === 'new' || f.status === 'update');
    if (ownWrites.length) lines.push('      ' + (done ? 'written' : 'to write') + ': ' + ownWrites.map(f => f.dest).join(', '));
    const ownSame = own.filter(f => f.status === 'same').length;
    if (ownSame) lines.push('      already current: ' + ownSame);
    const ownFileGone = plan.ownGone.filter(d => !plan.ownStale.includes(d));
    if (ownFileGone.length) lines.push('      ' + (done ? 'removed' : 'to remove') + ', their file under .claude/ is gone: ' + ownFileGone.join(', '));
    if (plan.ownStale.length) lines.push('      ' + (done ? 'removed' : 'to remove') + ', no longer written for their file under .claude/: ' + plan.ownStale.join(', '));
    const ownKept = own.filter(f => f.status === 'kept').map(f => f.dest).concat(plan.ownLeft);
    if (ownKept.length) lines.push('      kept as they are, edited here or not written by setup: ' + ownKept.join(', '));
    for (const why of [...new Set(plan.ownSkipped.map(x => x.why))]) lines.push('      skipped, ' + why + ': ' + plan.ownSkipped.filter(x => x.why === why).map(x => x.source).join(', '));
  }
  // Each link the copy would have written through, by reason (issue #325).
  for (const why of [...new Set(plan.linked.map(l => l.why))]) {
    const these = plan.linked.filter(l => l.why === why);
    lines.push('    not written, ' + why + ': ' + these.map(l => l.dest).join(', ')
      + (these.some(l => l.block) ? ' (a linked file gets no toolkit block: make ' + these.filter(l => l.block).map(l => l.dest).join(' and ') + ' a file of its own, then run this again)' : ' (make it a plain file or folder of this project, then run this again)'));
  }
  if (plan.problems.length) lines.push('    not copied: ' + plan.problems.join(', '));
  for (const warning of plan.warnings) lines.push('    warning: ' + warning + '.');
  return lines;
}
// <<< the toolkit copy for other agents <<<

// The folders the copy writes into: one this run made whole is undone by
// deleting it, rather than file by file.
const LAYOUT_ROOTS = ['.agents', '.codex', '.gemini'];
// --agents' value as the chosen tools in AGENT_TOOLS order ([] for none), or
// null when it names anything else.
function parseAgents(value) {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (v === 'none') return [];
  const list = v.split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length || list.some(t => !AGENT_TOOLS.includes(t))) return null;
  return AGENT_TOOLS.filter(t => list.includes(t));
}
// The git pre-push hook --git-hook writes: the toolkit's push check (M11) before
// every push, whoever pushes. It runs the plugin's own copy of the check,
// through the plugin's stable link under the home folder (issue #325), and
// never the project's copy, which a pull or a branch switch can change and
// which Codex's sandbox does not protect inside a side copy. The stable link,
// not one release's folder: any release's check is the plugin's own code, and
// a versioned path would stop every push after each plugin update. When the
// plugin's copy is not there the push is blocked, because a push is never let
// through unchecked.
const PRE_PUSH_HOOK = [
  '#!/bin/sh',
  '# pre-push: the LLM Peer Review toolkit\'s push check (M11), written by the',
  '# plugin\'s setup command with --git-hook (issue #287). Before every push, by',
  '# any agent or person, it scans what the push adds for secrets and for files',
  '# that must never leave the machine, and a hit blocks the push. Remove this',
  '# file to push without the check.',
  '#',
  '# It runs the plugin\'s own copy of the check, through the plugin\'s stable',
  '# link under your home folder, and never the project\'s copy, which a pull or',
  '# a branch switch can change (issue #325). Without the plugin\'s copy the',
  '# push is blocked.',
  '#',
  '# Git runs it from the top of the working tree with the remote name as $1 and',
  '# one line per pushed ref on stdin, which the check reads itself.',
  'check="$HOME/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js"',
  'if [ ! -f "$check" ]; then',
  '  printf \'%s\\n\' "pre-push: the toolkit\'s push check is not there ($check), so this push is blocked. Put the plugin back (install or update it in Claude Code, then run its setup command in this project), or remove this hook to push without the check." >&2',
  '  exit 1',
  'fi',
  'exec node "$check" --remote "$1"',
  '',
].join('\n');
// The one text setup wrote for the hook up to v8.1.0 (unchanged since #287): it
// ran the project's copy first. A hook still holding it, byte for byte, is
// setup's own and is rewritten on the next run; any other hook, the project's
// own or this one edited here, is never touched.
const PRE_PUSH_HOOK_BEFORE_325 = [
  '#!/bin/sh',
  '# pre-push: the LLM Peer Review toolkit\'s push check (M11), written by the',
  '# plugin\'s setup command with --git-hook (issue #287). Before every push, by',
  '# any agent or person, it scans what the push adds for secrets and for files',
  '# that must never leave the machine, and a hit blocks the push. Remove this',
  '# file to push without the check.',
  '#',
  '# Git runs it from the top of the working tree with the remote name as $1 and',
  '# one line per pushed ref on stdin, which the check reads itself.',
  'check=.agents/tk/scripts/pre-push-check.js',
  'if [ ! -f "$check" ]; then',
  '  check="$HOME/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js"',
  'fi',
  'if [ ! -f "$check" ]; then',
  '  printf \'%s\\n\' "pre-push: the toolkit\'s push check is missing (.agents/tk/scripts/pre-push-check.js), so this push is blocked. Run the plugin\'s setup command in Claude Code to put it back, or remove this hook to push without the check." >&2',
  '  exit 1',
  'fi',
  'exec node "$check" --remote "$1"',
  '',
].join('\n');

function parseArgs(argv) {
  const o = { dryRun: false, force: false, project: '', pluginRoot: '', agents: null, gitHook: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--force') o.force = true;
    else if (a === '--project') o.project = argv[++i];
    else if (a === '--plugin-root') o.pluginRoot = argv[++i];
    else if (a === '--agents') {
      o.agents = parseAgents(argv[++i]);
      if (o.agents === null) { console.error('setup-project: --agents takes codex, antigravity and gemini, comma-separated, or none'); process.exit(1); }
    }
    else if (a === '--git-hook') o.gitHook = true;
    else { console.error('setup-project: unknown argument ' + a); process.exit(1); }
  }
  return o;
}

function git(args, cwd) {
  try { return execProgram('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch (e) { return null; }
}
function sha256NoCR(abs) {
  const buf = fs.readFileSync(abs);
  const stripped = Buffer.from(buf.toString('latin1').replace(/\r/g, ''), 'latin1');
  return crypto.createHash('sha256').update(stripped).digest('hex');
}
// A tree is dirty when git status reports anything EXCEPT .claude/settings.json:
// `claude plugin install -s project` writes that file (the enabledPlugins entry)
// moments before /tk:setup runs, and this script key-merges it anyway, so an
// untracked or modified settings.json is the expected state, not in-progress
// work the undo line would miss (found on the first dogfood migration, #167).
function dirtyTree(project) {
  // Read the status NUL-separated and untrimmed. The shared git() helper trims
  // its output, which strips the leading space of a first line like
  // " M .claude/settings.json" and shifts every column, so the exemption below
  // never matched a TRACKED settings file (found by the suite after the v7.0.0
  // tag; both live migrations had an untracked one). -z also leaves paths with
  // spaces unquoted. Entry shape: "XY path"; a rename or copy (X is R or C)
  // is followed by one more NUL-terminated token, the original path.
  let out;
  try { out = execProgram('git', ['status', '--porcelain', '-z'], { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { return false; }
  const tokens = out.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    if (entry[0] === 'R' || entry[0] === 'C') i++; // skip the original path of a rename or copy
    if (entry.slice(3) !== '.claude/settings.json') return true;
  }
  return false;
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
// Whose VERSION file sits at the project root, for a migration: why it is the
// old copy-install's, or null when it is the project's own. Apps commonly keep
// a VERSION of their own, and an early install recognized by its rules-file
// stamp alone used to take that file for the toolkit's: its release number
// became previousVersion, --force deleted it, and a number above the plugin's
// then made the version guard block every push. So it is the toolkit's only
// when the install shape says the installer wrote it:
//   'manifest'  the copy-install manifest lists VERSION;
//   'review'    it sits beside .claude/commands/review.md (the versionFile
//               marker, which a 7.x stamp already cancels);
//   'stamp'     its trimmed content is exactly the version the old rules-file
//               stamp names (a validated one; a stamp naming none matches nothing).
// `markers` is copyInstallMarkers' result, `manifest` the parsed manifest or
// null, `versionText` the file's trimmed content or null when there is no file.
function versionFileOwner(markers, manifest, versionText) {
  if (typeof versionText !== 'string') return null;
  const files = manifest && manifest.files && typeof manifest.files === 'object' ? manifest.files : null;
  if (files && Object.prototype.hasOwnProperty.call(files, 'VERSION')) return 'manifest';
  if (markers && markers.versionFile) return 'review';
  if (markers && markers.stamp && markers.stamp.version !== null && versionText === markers.stamp.version) return 'stamp';
  return null;
}
const VERSION_OWNER_REASON = {
  manifest: 'the copy-install manifest lists it',
  review: 'it sits beside .claude/commands/review.md',
  stamp: 'it holds the same version as the toolkit stamp in .claude/rules/toolkit.md',
};
// The version a plugin-era stamp in dir's .claude/rules/toolkit.md names (7.0.0
// or later, validated), or null. copyInstallMarkers reads the same stamp but
// treats a 7.x one as no marker and reports nothing about it, and its block
// must stay byte-identical with session-start.js, so the fresh branch reads it
// here. Found with no state file, it means the project was set up on the plugin
// before (a clone whose git ignores the state file), so it is not new.
function pluginEraStamp(dir) {
  const abs = path.join(dir, '.claude', 'rules', 'toolkit.md');
  let head = null;
  try {
    if (!fs.statSync(abs).isFile()) return null;
    const fd = fs.openSync(abs, 'r');
    try {
      const buf = Buffer.alloc(COPY_STAMP_READ_BYTES);
      head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0));
    } finally { fs.closeSync(fd); }
  } catch (e) { return null; }
  const m = COPY_STAMP.exec(head);
  const v = m ? validVersion(m[1]) : null;
  return v !== null && compareVersions(v, '7.0.0') !== -1 ? v : null;
}
const parseableVersion = (v) => parseVersion(v) !== null;
// A version read from the project (the state file, a manifest, VERSION) as
// report text. This report reaches Claude through the /tk:setup skill, and a
// cloned repository controls those files, so only a validated version is ever
// shown, with the prefix; anything else is named, never echoed.
// (referenceVersion stays in the block to keep the copies identical; this
// script reads the state keys one by one.)
function shownVersion(v, prefix) {
  if (typeof v !== 'string' || v.trim() === '') return 'no version';
  const t = validVersion(v);
  return t === null ? 'an unreadable version' : (prefix || '') + t;
}
function readJson(abs, fallback) {
  try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { return fallback; }
}
// How a JSON file is laid out, so a rewrite keeps it (issue #180): the
// indentation of its least indented line (two spaces when no line is indented,
// which covers a new file), CRLF line endings when it has any, and a leading
// byte order mark when it has one.
function jsonFormat(text) {
  let indent = null;
  for (const m of text.matchAll(/^([ \t]+)\S/gm)) if (indent === null || m[1].length < indent.length) indent = m[1];
  return { indent: indent === null ? '  ' : indent, eol: text.includes('\r\n') ? '\r\n' : '\n', bom: text.charCodeAt(0) === 0xFEFF ? String.fromCharCode(0xFEFF) : '' };
}
// JSON text for `value` in `format` (jsonFormat), ending in a line break.
// JSON.stringify puts a line break only between tokens, never inside a string,
// so every one of them can take the file's own line ending.
function formatJson(value, format) {
  return format.bom + JSON.stringify(value, null, format.indent).split('\n').join(format.eol) + format.eol;
}
const isJsonObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// What the settings.local.json merge needs (issue #180): an object whose
// `permissions`, when present, is an object, whose `allow` and
// `additionalDirectories`, when present, are lists. A non-list `allow` threw a
// TypeError in the merge before this check.
function localSettingsProblem(data) {
  if (!isJsonObject(data)) return 'is not a JSON object';
  if (data.permissions === undefined) return null;
  if (!isJsonObject(data.permissions)) return 'has a "permissions" value that is not an object';
  for (const key of ['allow', 'additionalDirectories']) {
    if (data.permissions[key] !== undefined && !Array.isArray(data.permissions[key])) return 'has a "permissions.' + key + '" value that is not a list';
  }
  return null;
}
// What the settings.json key merge needs: an object whose two plugin keys,
// when present, are objects (a string there made the merge throw, and a list
// silently never gained the plugin keys).
function sharedSettingsProblem(data) {
  if (!isJsonObject(data)) return 'is not a JSON object';
  for (const key of ['extraKnownMarketplaces', 'enabledPlugins']) {
    if (data[key] !== undefined && !isJsonObject(data[key])) return 'has an "' + key + '" value that is not an object';
  }
  return null;
}
// A settings file this run may merge into, read so that nothing in it is lost
// (issue #180; readJson's silent fallback let a file with one trailing comma
// be replaced by the seed). Returns { exists, data, problem, format }: `data`
// is the parsed object, null when the file is absent or has a problem;
// `problem` is null or fixed text saying why the file cannot be merged (it
// cannot be read, is not valid JSON, or `shapeProblem` refuses it), never a
// quote of the file, which a cloned repository controls for settings.json and
// this report reaches Claude; `format` is how the file is written back.
function readSettings(abs, shapeProblem) {
  if (!fs.existsSync(abs)) return { exists: false, data: null, problem: null, format: jsonFormat('') };
  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch (e) { return { exists: true, data: null, problem: 'cannot be read', format: jsonFormat('') }; }
  const format = jsonFormat(text);
  let data;
  try { data = JSON.parse(format.bom ? text.slice(1) : text); } catch (e) { return { exists: true, data: null, problem: 'is not valid JSON', format }; }
  const problem = shapeProblem(data);
  return { exists: true, data: problem === null ? data : null, problem, format };
}
// Permission rows as report text (issue #180): each JSON-escaped, so no row can
// carry a line break into the report, at most ROWS_NAMED of them, then a count.
const ROWS_NAMED = 10;
function namedRows(rows) {
  const shown = rows.slice(0, ROWS_NAMED).map(r => JSON.stringify(r)).join(', ');
  return rows.length > ROWS_NAMED ? shown + ' and ' + (rows.length - ROWS_NAMED) + ' more' : shown;
}
// The CR-stripped sha256 values of every copy of the root helper script `rel`
// the toolkit ever shipped, from the shipped managed-paths.json field
// `historicalHelperHashes` ({ "scripts/browse.js": ["<sha256>", ...], ... }).
// A missing or malformed field or entry lists none, so the file is kept.
function helperHashes(field, rel) {
  const list = isJsonObject(field) && Object.prototype.hasOwnProperty.call(field, rel) ? field[rel] : null;
  return new Set(Array.isArray(list) ? list.filter(h => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)) : []);
}
// Makes the backup folder at the project root and returns its path:
// .toolkit-backup-<UTC yyyymmdd-hhmmss>-plugin, or -2-plugin, -3-plugin and so
// on when that name is taken (issue #180). The folder is made without
// `recursive`, which fails when it already exists, so two runs in the same
// second never share a folder and no run writes into an older backup.
function createBackupDir(project, now) {
  const stamp = (now || new Date()).toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  for (let n = 1; n <= 1000; n++) {
    const dir = path.join(project, '.toolkit-backup-' + stamp + (n === 1 ? '' : '-' + n) + '-plugin');
    try { fs.mkdirSync(dir); return dir; } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
  }
  throw new Error('no free backup folder name for ' + stamp);
}
function walkFiles(dir, rel, out) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const r = rel + '/' + name;
    if (name === 'node_modules') continue;
    if (fs.statSync(abs).isDirectory()) walkFiles(abs, r, out); else out.push(r);
  }
  return out;
}
// A project-relative path as shell text: bare when every character is safe,
// otherwise single-quoted (an inner single quote becomes '\'').
function shellQuote(rel) {
  return /^[A-Za-z0-9_.\/@%+=:,-]+$/.test(rel) ? rel : "'" + rel.replace(/'/g, "'\\''") + "'";
}
// The undo line of any run, or null when the run changed nothing. `u`: isRepo,
// checkout (tracked files to `git checkout --`), created (untracked files to
// delete), createdTrees (folders the run made whole, deleted with everything in
// them), createdDirs (deepest first), restore (files to copy back from
// backupDir), byHand (changed files nothing here holds a copy of), backupDir
// (the backup folder, removed last), notRestored (folders deleted for good).
// Missing lists count as empty. Clauses run left to right in that order, and
// "then" joins each action to the one before it, never the first (a run whose
// only change is a new folder, plans/ recreated on a re-run, starts with the
// folder clause).
function undoLine(u) {
  const q = (list) => list.map(shellQuote).join(' ');
  const L = (k) => Array.isArray(u[k]) ? u[k] : [];
  const actions = [];
  if (L('checkout').length) actions.push('git checkout -- ' + q(L('checkout')));
  if (L('created').length) actions.push('delete ' + q(L('created')));
  if (L('createdTrees').length) actions.push('delete the new folders and everything in them: ' + q(L('createdTrees')));
  if (L('createdDirs').length) actions.push('remove the new folders if empty: ' + q(L('createdDirs')));
  if (L('restore').length) actions.push('copy back from the backup folder ' + shellQuote(u.backupDir + '/') + ': ' + q(L('restore')));
  if (L('byHand').length) actions.push('restore by hand (git holds no copy of them as they were): ' + q(L('byHand')));
  if (u.backupDir) actions.push('remove the backup folder: ' + shellQuote(u.backupDir + '/'));
  const notes = L('notRestored').length ? ['not restored (reinstall the packages only if you still need them): ' + q(L('notRestored'))] : [];
  if (!actions.length && !notes.length) return null;
  const parts = [];
  if (!u.isRepo) parts.push('not a git repository, so there is no git undo');
  actions.forEach((a, i) => parts.push((i ? 'then ' : '') + a));
  return 'Undo: ' + parts.concat(notes).join(' ; ');
}
// NUL-separated path output of a git command, pathspecs read literally (so a
// name with a glob character matches only itself); [] outside a repo or on error.
function gitPaths(args, cwd) {
  try {
    return execProgram('git', ['--literal-pathspecs', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
      .split('\0').filter(Boolean);
  } catch (e) { return []; }
}
const readIfFile = (abs) => { try { return fs.statSync(abs).isFile() ? fs.readFileSync(abs) : null; } catch (e) { return null; } };
function removeEmptyDirsUpTo(dir, stopAt) {
  let d = dir;
  while (d !== stopAt && d.startsWith(stopAt)) {
    if (!fs.existsSync(d)) { d = path.dirname(d); continue; }
    if (fs.readdirSync(d).length > 0) break;
    fs.rmdirSync(d);
    d = path.dirname(d);
  }
}

// Is this project the toolkit's own repository? The source tree is what the
// plugin is built from, not something to seed or upgrade. The marketplace file
// names the toolkit itself when the marketplace is named llm-peer-review or
// lists a plugin named tk; a project that publishes a plugin of its own has a
// marketplace file too and is treated like any other project.
// Byte-identical in setup-project.js and upgrade-audit.js;
// scripts/test-upgrade-audit.js fails when the two copies drift.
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

// >>> wrong folder stop (issue #291) >>>
// Byte-identical in setup-project.js and upgrade-audit.js, from this marker to
// the closing one (scripts/test-upgrade-audit.js compares the two). Setup and
// the upgrade take the repository's top folder as the project, so there are
// two places neither can work, and each script stops there before it reads or
// writes anything:
//   - a side copy (a git worktree). It keeps its own offered-rows and refuted
//     records, and it lacks the files git ignores (the migration record, the
//     backups, often the settings file), so a run there asks again what the
//     main copy settled and skips what it cannot see. git's own answer decides:
//     a folder's git directory differs from the repository's common one only in
//     a linked worktree, never in a submodule or in a repository whose git
//     directory sits elsewhere. The main copy is the first entry git lists,
//     when that entry is a working folder (it holds a .git entry). A bare
//     repository has none. For a repository whose git directory is kept apart
//     from its working folder, git lists the git directory there and records
//     the working folder nowhere, whether or not that folder still exists. In
//     neither case is there a stop: there is nowhere to send the user.
//   - a project kept below the top folder. The walk goes from the folder the
//     run started in up to, but not including, the top folder, and stops at the
//     first folder that holds one of `markers`: a file's path within the
//     folder, or a function that is given the folder and answers yes or no. It
//     never searches downward, so a fixture or a backup under the starting
//     folder is not a hit.
// Returns { side: <main copy> }, { below: <folder>, top: <top folder> } or null.
//
// shownFolder is how either folder is printed. The stop is one line that the
// setup and upgrade prompts relay word for word, so a path is printed only
// when it is plain path characters: letters, digits, spaces and
// . _ - / \ : ~ + @ ( ). Any other path, one that holds a line break, a
// backtick or a quote say, is named by a fixed phrase instead.
function wrongFolder(start, top, markers) {
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return null; } };
  const topReal = real(top);
  if (topReal === null) return null;
  const gitDir = git(['rev-parse', '--git-dir'], topReal);
  const commonDir = git(['rev-parse', '--git-common-dir'], topReal);
  const mine = gitDir ? real(path.resolve(topReal, gitDir)) : null;
  const shared = commonDir ? real(path.resolve(topReal, commonDir)) : null;
  if (mine !== null && shared !== null && mine !== shared) {
    const first = (git(['worktree', 'list', '--porcelain'], topReal) || '').split(/\r?\n\r?\n/)[0].split(/\r?\n/);
    const named = first.find(l => l.startsWith('worktree '));
    const main = named && !first.includes('bare') ? real(named.slice('worktree '.length)) : null;
    if (main !== null && main !== topReal && fs.existsSync(path.join(main, '.git'))) return { side: main };
  }
  const startReal = real(start);
  const rel = startReal === null ? '' : path.relative(topReal, startReal);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const parts = rel.split(path.sep);
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
  for (let i = parts.length; i >= 1; i--) {
    const dir = path.join(topReal, ...parts.slice(0, i));
    if (markers.some(m => (typeof m === 'function' ? m(dir) : isFile(path.join(dir, m))))) return { below: dir, top: topReal };
  }
  return null;
}
function shownFolder(p) {
  return /^[\p{L}\p{N} ._\-/\\:~+@()]{1,400}$/u.test(p) ? p : 'a folder whose name holds characters this line does not print';
}
// <<< wrong folder stop <<<

// The reports/ line a toolkit setup wrote (issue 325, ledger B7). With no
// leading slash it ignores every folder named reports at any depth, a project's
// own src/reports/ included, so the seed now carries /reports/. A reports/ line
// counts as the toolkit's when it sits in the block setup appends (a run of
// rules right under its "# Added by the LLM Peer Review toolkit" header) or
// right under the seed's own comment an older copy-install wrote; any other
// reports/ line is the project's own and stays. Returns that line's index, or
// -1. The same function is in setup-project.js and upgrade-audit.js.
function toolkitReportsLine(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== 'reports/') continue;
    if (i > 0 && lines[i - 1].trim() === '# Research and review reports (local working docs, stored in reports/)') return i;
    let j = i - 1;
    while (j >= 0 && lines[j].trim() !== '' && !lines[j].trim().startsWith('#')) j--;
    if (j >= 0 && /^# Added by the LLM Peer Review toolkit\b/.test(lines[j].trim())) return i;
  }
  return -1;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cwd = opts.project ? path.resolve(opts.project) : process.cwd();
  const top = git(['rev-parse', '--show-toplevel'], cwd);
  const project = top || cwd;
  // The toolkit's own repository is not a project (the setup skill's rule 3):
  // stop here, before anything is read, backed up or written.
  if (marketplaceNamesToolkit(project)) {
    console.error('setup-project: this is the toolkit\'s own repository (its marketplace file names the toolkit); nothing to seed.');
    process.exit(1);
  }
  // Nor is a folder setup cannot work from (issue #291; see wrongFolder): a side
  // copy, or toolkit files kept below the repository's top folder, where this
  // run would seed a second install at the top. A copy-install counts as well as
  // the state file, since moving one is this script's job: its manifest, or for
  // an install from before the manifest the two marks copyInstallMarkers reads
  // (VERSION beside the review command, or the old stamp in the rules file).
  // It stops before anything is read, backed up or written, a dry run included.
  // A first setup started in a folder that holds neither file is not stopped: it
  // seeds the top folder, and the report's second line names that folder. The
  // line names no command, because the plugin build rewrites command names only
  // in prompts.
  const oldInstall = (dir) => { const m = copyInstallMarkers(dir); return m.versionFile || m.stamp !== null; };
  const wrong = wrongFolder(cwd, project, [STATE_REL, MANIFEST_REL, oldInstall]);
  if (wrong !== null) {
    console.error('setup-project: wrong folder: ' + (wrong.side
      ? 'this folder is a side copy (a git worktree) of the project, and setup runs in the main copy, ' + shownFolder(wrong.side) + '. Open that folder and run it there. Nothing was read or changed here.'
      : 'toolkit files are in ' + shownFolder(wrong.below) + ', below the top folder of this repository, ' + shownFolder(wrong.top) + '. Setup and the upgrade work only from a repository\'s top folder, so nothing was read or changed. See "Where to run setup and the upgrade" in the toolkit\'s install guide.'));
    process.exit(1);
  }
  const pluginRoot = path.resolve(opts.pluginRoot || path.join(__dirname, '..'));
  const seedDir = path.join(pluginRoot, 'seed');
  const pluginMeta = readJson(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), {});
  const version = pluginMeta.version || '0.0.0';
  const managedPaths = readJson(path.join(pluginRoot, 'managed-paths.json'), { paths: [] });
  const managedShipped = managedPaths.paths;
  // The root scripts/ files early installers copied, exactly as the shipped list names them.
  const ROOT_SCRIPTS = new Set(managedShipped.filter(rel => /^scripts\/[^/]+$/.test(rel)));
  const P = (rel) => path.join(project, rel);
  const out = [];
  const say = (line) => out.push(line);

  if (!fs.existsSync(seedDir)) { console.error('setup-project: seed folder missing at ' + seedDir + ' (is this a generated plugin?)'); process.exit(1); }

  // --- 1. Detect -------------------------------------------------------------
  const state = readJson(P(STATE_REL), null);
  const manifest = readJson(P(MANIFEST_REL), null);
  const markers = copyInstallMarkers(project);
  const versionFileBytes = readIfFile(P('VERSION'));
  const hasVersionFile = versionFileBytes !== null;
  let mode;
  if (state) mode = 'plugin';
  else if (manifest && manifest.files) mode = 'migrate-manifest';
  else if (markers.versionFile || markers.stamp) mode = 'migrate-unknown';
  else mode = 'fresh';
  // The toolkit's VERSION, or none: a project's own VERSION is never read as
  // the old toolkit version, never removed, never backed up (versionFileOwner).
  const versionOwner = versionFileOwner(markers, manifest, hasVersionFile ? versionFileBytes.toString('utf8').trim() : null);
  const toolkitVersionFile = versionOwner !== null;
  // No VERSION of the toolkit's (none at all, or the project's own): an install
  // from before VERSION was copied into projects, whose version is the rules
  // file's stamp, validated; a stamp that names none is recorded as `unknown`,
  // which no reader takes for a version, so /tk:upgrade audits every convention
  // rather than none (a null would fall through to the plugin version and empty
  // its range). A migrate-unknown run without the toolkit's VERSION always has
  // the stamp: the other marker, VERSION beside review.md, makes it the toolkit's.
  const fromStamp = mode === 'migrate-unknown' && !toolkitVersionFile;
  const previousVersion = manifest && manifest.toolkitVersion ? manifest.toolkitVersion
    : toolkitVersionFile ? versionFileBytes.toString('utf8').trim()
    : fromStamp ? (markers.stamp.version || 'unknown') : null;
  const shownPrevious = fromStamp && !markers.stamp.version ? 'of an unknown version' : shownVersion(previousVersion, 'v');
  // A fresh-looking project whose rules file already carries a plugin-era
  // stamp: set up on the plugin before, its state file missing (R1).
  const priorPluginStamp = mode === 'fresh' ? pluginEraStamp(project) : null;
  // How that stamp stands against this plugin: -1 the project is behind (audit
  // the range), 0 level, 1 a newer plugin seeded it, which the version guard
  // blocks pushes on until this plugin is updated, so the report says so.
  const priorStampCmp = priorPluginStamp !== null ? compareVersions(priorPluginStamp, version) : null;

  say('LLM Peer Review toolkit - project setup (plugin ' + PLUGIN + '@' + MARKETPLACE + ' v' + version + ')');
  say('  Project: ' + project);
  say('  Install type: ' + ({
    plugin: 'already on the plugin (' + shownVersion(state && state.version, 'v') + ') - seed check only',
    'migrate-manifest': 'migration from copy-install ' + shownPrevious + ' (manifest present)',
    'migrate-unknown': 'migration from copy-install ' + shownPrevious + ' (NO manifest: provenance unknown)',
    fresh: 'fresh install',
  })[mode]);
  if (fromStamp) {
    say('  ' + (hasVersionFile ? 'No VERSION file of the toolkit\'s' : 'No VERSION file') + ': recognized by the toolkit stamp in .claude/rules/toolkit.md (an install from before VERSION was copied into projects); '
      + (markers.stamp.version ? 'its version is read from that stamp.' : 'the stamp names no version, so it is recorded as unknown and /tk:upgrade audits every convention.'));
  }
  if (priorPluginStamp !== null) {
    say('  No .claude/.toolkit-state.json, but .claude/rules/toolkit.md already carries the plugin\'s stamp ' + priorPluginStamp
      + ': this project was set up on the plugin before (a clone whose git ignores the state file looks like this). previousVersion '
      + priorPluginStamp + (priorStampCmp === 1 ? ' and version ' + priorPluginStamp + ' (never lower than the stamp) are' : ' is') + ' recorded and no audited version, '
      + (priorStampCmp === 1 ? 'but this plugin (v' + version + ') is older than that stamp: pushes from this project will be blocked by the pre-push check until the plugin is updated. To update it, '
          + PLUGIN_UPDATE_STEPS + '.'
        : priorStampCmp === 0 ? 'which is this plugin\'s own version, so /tk:upgrade has no conventions to audit.'
        : 'so /tk:upgrade audits from ' + priorPluginStamp + '.'));
  }
  if (opts.dryRun) say('  Dry run: nothing will be written.');

  // --- 2. Migration plan -----------------------------------------------------
  const removed = [];       // rels to delete (backed up first)
  const modified = [];      // locally modified managed files (rel)
  const custom = [];        // files kept in managed dirs
  const rootKept = [];      // root helper-script names whose content is the project's own (#180)
  let paged = false;
  const migrating = mode === 'migrate-manifest' || mode === 'migrate-unknown';
  if (migrating) {
    const isRepo = top !== null;
    const dirty = isRepo ? dirtyTree(project) : false;
    if (!isRepo) { say('  Not a git repository: there is no `git checkout` undo for a migration.'); if (!opts.force) paged = true; }
    if (dirty) { say('  The git tree has uncommitted changes. Commit or stash first, so the undo line below is exact.'); if (!opts.force) paged = true; }
    const managed = mode === 'migrate-manifest' ? Object.keys(manifest.files) : managedShipped;
    // A path from the old install record that leaves the project by its text,
    // or is reached through a linked folder, is never deleted or backed up
    // (issue #325): an old record can be hand-made, and `../file` would reach
    // outside the project, and outside the backup folder too.
    const outsidePaths = [];
    for (const rel of managed) {
      if (typeof rel !== 'string' || linkedPart(project, rel, false)) { outsidePaths.push(String(rel)); continue; }
      if (!fs.existsSync(P(rel)) || fs.statSync(P(rel)).isDirectory()) continue;
      // Kept and merged below, so nothing of the user's is lost and an edit to
      // one of them is no reason to page.
      if (KEEP_ON_MIGRATION.includes(rel)) continue;
      // The shipped list names VERSION, but only the toolkit's own is swept.
      if (rel === 'VERSION' && !toolkitVersionFile) continue;
      // A root helper script is the toolkit's only when its content matches a
      // copy the toolkit shipped (issue #180): projects commonly own a
      // scripts/browse.js, and the name alone once swept it. Anything else
      // stays, and so does its permission row, since the file will still exist.
      if (mode === 'migrate-unknown' && ROOT_SCRIPTS.has(rel) && !helperHashes(managedPaths.historicalHelperHashes, rel).has(sha256NoCR(P(rel)))) {
        rootKept.push(rel);
        continue;
      }
      if (mode === 'migrate-manifest') {
        if (sha256NoCR(P(rel)) !== manifest.files[rel]) modified.push(rel);
      }
      removed.push(rel);
    }
    for (const rel of [MANIFEST_REL].concat(toolkitVersionFile ? ['VERSION'] : [])) if (readIfFile(P(rel)) !== null && !removed.includes(rel)) removed.push(rel);
    const managedSet = new Set(removed);
    for (const dir of MANAGED_DIRS) for (const rel of walkFiles(P(dir), dir, [])) if (!managedSet.has(rel)) custom.push(rel);
    if (modified.length && !opts.force) paged = true;
    if (mode === 'migrate-unknown' && !opts.force) paged = true;

    say('  Managed toolkit files to remove: ' + removed.length + (mode === 'migrate-unknown' ? ' (from the shipped managed-paths list; none can be verified against a manifest)' : ''));
    if (outsidePaths.length) say('  Not removed and not backed up, not a plain path of this project (from the old install record): ' + outsidePaths.slice(0, 5).join(', ') + (outsidePaths.length > 5 ? ' and ' + (outsidePaths.length - 5) + ' more' : ''));
    const rootRemoved = removed.filter(rel => ROOT_SCRIPTS.has(rel));
    if (rootRemoved.length) say('  Among them, helper scripts an early installer copied to the root scripts/ folder, each matching a copy the toolkit shipped (every other file there is yours, untouched): ' + rootRemoved.join(', '));
    if (rootKept.length) {
      const one = rootKept.length === 1;
      say('  Kept as your own: ' + rootKept.join(', ') + ' in the root scripts/ folder ' + (one ? 'carries the name of a helper script' : 'carry the names of helper scripts') + ' an early installer copied there, but '
        + (one ? 'its' : 'their') + ' content matches no copy the toolkit shipped, so ' + (one ? 'it stays untouched, and so do its' : 'they stay untouched, and so do their') + ' permission rows.');
    }
    // Named either way, so the owner can object before a project's own VERSION goes.
    if (removed.includes('VERSION')) {
      say('  Among them, VERSION at the project root, as the toolkit\'s because ' + VERSION_OWNER_REASON[versionOwner]
        + '. If VERSION is your project\'s own file, stop here and say so (a finished run keeps a copy in the backup folder).');
    } else if (hasVersionFile) {
      say('  VERSION at the project root is yours, kept untouched and not read as the toolkit version: no manifest lists it, no .claude/commands/review.md sits beside it, and it does not hold the toolkit stamp\'s version.');
    }
    if (modified.length) {
      say('  Locally modified toolkit files (' + modified.length + '), the ones a plugin cannot carry:');
      for (const rel of modified) say('    - ' + rel + '  (your edit is kept in the backup folder; the plugin\'s copy takes over. File the change upstream to keep it.)');
    }
    say('  Custom files in toolkit folders (kept byte for byte): ' + (custom.length ? '' : '(none)'));
    for (const rel of custom) say('    - ' + rel);
    if (fs.existsSync(P('.claude/scripts/node_modules'))) say('  Stale .claude/scripts/node_modules will be deleted (the plugin carries its own packages).');
  }

  // --- 3. Seed plan ------------------------------------------------------------
  const seedFiles = {
    'CLAUDE.md': 'CLAUDE.md',
    'LESSONS.md': 'LESSONS.md',
    'DESIGN-PROFILE.md': 'DESIGN-PROFILE.md',
    '.env.local.example': 'env.local.example',
    // artifacts/README.md is never removed by a migration (KEEP_ON_MIGRATION),
    // so the absent-after-removal rule below writes it only when it is absent.
    // .gitattributes is not listed here: it is line-merged further down.
    'artifacts/README.md': 'artifacts-README.md',
    '.claude/rules/toolkit.md': 'rules-toolkit.md',
    // The project's extension folder (issue #199): the plugin reads a project's
    // own review kinds, gates, fix rules and severity anchors from it. Setup only
    // explains it; the folder is never managed, so a migration never removes it.
    '.claude/toolkit/README.md': 'toolkit-README.md',
  };
  const lessonsPreexisted = fs.existsSync(P('LESSONS.md'));
  const willRemove = new Set(removed);
  const seedWrite = [];
  const seedSkip = [];
  for (const [rel, seedName] of Object.entries(seedFiles)) {
    const absentAfterRemoval = !fs.existsSync(P(rel)) || willRemove.has(rel);
    if (absentAfterRemoval) seedWrite.push([rel, seedName]); else seedSkip.push(rel);
  }
  if (!lessonsPreexisted && !fs.existsSync(P('LESSONS-detail.md'))) seedWrite.push(['LESSONS-detail.md', 'LESSONS-detail.md']);
  // A fresh run is audited at the running version only when the project is
  // really new to the toolkit: this run seeds the rules file, and no plugin-era
  // stamp was there before it (R1). A rules file this run does not write is not
  // known to satisfy the running version, so nothing claims it was audited.
  const rulesSeeded = seedWrite.some(s => s[0] === '.claude/rules/toolkit.md');
  const freshAudited = mode === 'fresh' && rulesSeeded && priorPluginStamp === null;
  // Version-stamp the seeded rules file so /tk:upgrade can tell when it is behind.
  const stampRules = (text) => text.replace(/<!-- Toolkit version: [^|]+\|/, '<!-- Toolkit version: ' + version + ' |');

  // .gitignore line merge
  const seedIgnore = fs.readFileSync(path.join(seedDir, 'gitignore'), 'utf8').split(/\r?\n/);
  const curIgnore = fs.existsSync(P('.gitignore')) ? fs.readFileSync(P('.gitignore'), 'utf8').split(/\r?\n/) : [];
  // The toolkit's reports/ line becomes /reports/ in place (issue 325, B7),
  // when the seed carries /reports/; a reports/ line of the project's own is
  // kept and named, and /reports/ is added beside it as a new line.
  const seedAnchorsReports = seedIgnore.some(l => l.trim() === '/reports/');
  const reportsSwap = seedAnchorsReports ? toolkitReportsLine(curIgnore) : -1;
  const reportsOwn = seedAnchorsReports && reportsSwap === -1 ? curIgnore.findIndex(l => l.trim() === 'reports/') : -1;
  // Lines compare trimmed, against the file AND the lines already queued, so a
  // line the seed carries (seed/gitignore lists .claude/settings.local.json, and
  // the line below guarantees it for older seeds) is never written twice.
  const ignoreSeen = new Set(curIgnore.map(l => l.trim()));
  if (reportsSwap !== -1) ignoreSeen.add('/reports/'); // the swap writes it in place
  const ignoreAdd = [];
  for (const l of seedIgnore.concat(['.claude/settings.local.json'])) {
    const t = l.trim();
    if (t === '' || t.startsWith('#') || ignoreSeen.has(t)) continue;
    ignoreSeen.add(t);
    ignoreAdd.push(l);
  }

  // .gitattributes (issue #174). Absent: the seed is written whole, comments
  // included, as before. Present during a migration: every existing line stays
  // and only the seed's missing rules are appended (the old remove-and-reseed
  // replaced the file, so the merge is what a migration owes it; lines compare
  // with whitespace collapsed, so a rule spaced differently is not added twice).
  // Present on a fresh or plugin run: untouched, as it always was - the project
  // chose its own attributes and a new `* text=auto` could renormalize its files.
  const seedAttrsText = fs.readFileSync(path.join(seedDir, 'gitattributes'), 'utf8');
  const attrsExists = fs.existsSync(P('.gitattributes'));
  const curAttrs = attrsExists ? fs.readFileSync(P('.gitattributes'), 'utf8').split(/\r?\n/) : [];
  const attrKey = (l) => l.trim().replace(/\s+/g, ' ');
  const curAttrKeys = new Set(curAttrs.map(attrKey));
  const attrsAdd = attrsExists && migrating
    ? seedAttrsText.split(/\r?\n/).filter(l => l.trim() !== '' && !l.trim().startsWith('#') && !curAttrKeys.has(attrKey(l)))
    : [];

  // .claude/settings.json key merge (the plugin registration for collaborators).
  // A settings file the merge cannot keep whole is never replaced (issue #180):
  // the run pages, and with --force the file is skipped, byte for byte.
  const sharedRead = readSettings(P('.claude/settings.json'), sharedSettingsProblem);
  const settings = sharedRead.problem === null ? (sharedRead.data || {}) : null;
  let settingsChanged = false;
  if (settings !== null) {
    const settingsBefore = JSON.stringify(settings);
    settings.extraKnownMarketplaces = settings.extraKnownMarketplaces || {};
    settings.extraKnownMarketplaces[MARKETPLACE] = settings.extraKnownMarketplaces[MARKETPLACE] || { source: { source: 'github', repo: MARKETPLACE_REPO } };
    settings.enabledPlugins = settings.enabledPlugins || {};
    settings.enabledPlugins[PLUGIN + '@' + MARKETPLACE] = true;
    settingsChanged = JSON.stringify(settings) !== settingsBefore;
  }

  // settings.local.json: baseline merge minus the script entries, dead entries out
  const seedLocal = readJson(path.join(seedDir, 'settings.local.json'), { permissions: { allow: [] } });
  const willExist = (rel) => fs.existsSync(P(rel)) && !willRemove.has(rel);
  const seedAllow = fillPluginCache((seedLocal.permissions && seedLocal.permissions.allow) || [], pluginRoot).filter(p => typeof p === 'string' && !deadPermission(p, willExist, ROOT_SCRIPTS));
  // Seed ask rows (issue #192): Claude Code asks before these even when an allow
  // row matches, so the broad `Bash(git push *)` never lets a force push through
  // unasked. They merge exactly like allow rows, into the project's ask list.
  const seedAsk = ((seedLocal.permissions && seedLocal.permissions.ask) || []).filter(p => typeof p === 'string');
  const localRead = readSettings(P('.claude/settings.local.json'), localSettingsProblem);
  const localSkip = localRead.problem !== null;
  const local = localSkip ? null : localRead.data;
  if ((sharedRead.problem !== null || localSkip) && !opts.force) paged = true;
  // The offered-rows record (issue #180; see its block above): null outside a
  // git repository, where nothing is recorded.
  const recordFile = top !== null ? offeredRowsPath(project) : null;
  const record = recordFile !== null ? readOfferedRows(recordFile) : { status: 'absent', keys: new Set() };
  const recordShown = recordFile === null ? null
    : (() => { const rel = path.relative(project, recordFile); return rel.startsWith('..') || path.isAbsolute(rel) ? recordFile : rel.split(path.sep).join('/'); })();
  const deadPerms = [];
  const addedPerms = [];
  const addedAsk = [];      // the added rows that go to the ask list, a subset of addedPerms
  const heldBack = [];      // seed rows left out: this working copy was offered them before
  let localNext = null;
  let localChanged = false;
  let offeredNext = null;   // the keys the record lists after this run, or null when it is not written
  if (!localSkip) {
    const localBefore = local ? JSON.stringify(local) : null;
    localNext = local || { permissions: { allow: [] } };
    localNext.permissions = localNext.permissions || {};
    localNext.permissions.allow = localNext.permissions.allow || [];
    deadPerms.push(...localNext.permissions.allow.filter(p => deadPermission(p, willExist, ROOT_SCRIPTS)));
    localNext.permissions.allow = localNext.permissions.allow.filter(p => !deadPerms.includes(p));
    // A seed row is present when any permissions list holds it in either
    // spelling: `Bash(git status:*)` is `Bash(git status *)` (issue #179), and a
    // row the owner moved to ask or deny is their decision too.
    const present = new Set(['allow', 'ask', 'deny'].flatMap(k => (Array.isArray(localNext.permissions[k]) ? localNext.permissions[k] : [])).map(permissionRowKey));
    // The record filters only rows missing from a file that exists: a missing
    // file holds no decision of the owner's, so every seed row is offered again.
    const offeredBefore = record.status === 'ok' && local !== null ? record.keys : new Set();
    const seedKeys = new Set();
    for (const [list, rows] of [['allow', seedAllow], ['ask', seedAsk]]) {
      for (const p of rows) {
        const k = permissionRowKey(p);
        if (seedKeys.has(k)) continue;
        seedKeys.add(k);
        if (present.has(k)) continue;
        if (offeredBefore.has(k)) heldBack.push(p);
        else {
          addedPerms.push(p);
          if (list === 'ask') addedAsk.push(p);
        }
      }
    }
    localNext.permissions.allow.push(...addedPerms.filter(p => !addedAsk.includes(p)));
    if (addedAsk.length) {
      localNext.permissions.ask = Array.isArray(localNext.permissions.ask) ? localNext.permissions.ask : [];
      localNext.permissions.ask.push(...addedAsk);
    }
    if (seedLocal.defaultMode && !localNext.defaultMode) localNext.defaultMode = seedLocal.defaultMode;
    if (seedLocal.permissions && seedLocal.permissions.additionalDirectories) {
      localNext.permissions.additionalDirectories = localNext.permissions.additionalDirectories || [];
      for (const d of seedLocal.permissions.additionalDirectories) if (!localNext.permissions.additionalDirectories.includes(d)) localNext.permissions.additionalDirectories.push(d);
    }
    localChanged = JSON.stringify(localNext) !== localBefore;
    // Every seed row was present, added, or offered before, so after this run
    // each one counts as offered, beside every row an earlier run recorded.
    if (recordFile !== null) offeredNext = new Set([...(record.status === 'ok' ? record.keys : []), ...seedKeys]);
  }
  const recordChanged = offeredNext !== null && (record.status !== 'ok' || offeredNext.size !== record.keys.size);

  say('  Seed files to write: ' + (seedWrite.length ? seedWrite.map(s => s[0]).join(', ') : '(none)'));
  if (seedSkip.length) say('  Seed files already present (yours, untouched): ' + seedSkip.join(', '));
  if (mode === 'fresh' && !rulesSeeded && priorPluginStamp === null) say('  .claude/rules/toolkit.md is already present with no toolkit stamp, so it is not seeded and no audited version is recorded.');
  // Never appended through a link (issue #325): the lines would land in the
  // file it points at, wherever that is.
  const ignoreLinked = linkedPart(project, '.gitignore', true);
  if (ignoreLinked && ignoreAdd.length) {
    say('  .gitignore lines to add: none, since ' + ignoreLinked + ' (make it a file of its own, then run this again to add ' + ignoreAdd.length + ')');
    ignoreAdd.length = 0;
  }
  say('  .gitignore lines to add: ' + ignoreAdd.length);
  let doReportsSwap = reportsSwap !== -1;
  if (doReportsSwap && ignoreLinked) {
    say('  .gitignore: the toolkit\'s reports/ line stays, since ' + ignoreLinked + ' (make it a file of its own, then run this again to make it /reports/)');
    doReportsSwap = false;
  }
  if (doReportsSwap) say('  .gitignore: the toolkit\'s reports/ line becomes /reports/ (line ' + (reportsSwap + 1) + '): with no leading slash it hid every folder named reports at any depth, so check git status for folders that show up now');
  if (reportsOwn !== -1) say('  .gitignore: your own reports/ line (line ' + (reportsOwn + 1) + ') is kept as it is; /reports/ covers the toolkit\'s folder beside it');
  say('  .gitattributes: ' + (!attrsExists ? 'create from the seed' : migrating ? attrsAdd.length + ' lines to add (your lines are kept)' : 'already present (yours, untouched)'));
  const stateCmp = mode === 'plugin' ? compareVersions(version, state.version) : null;
  const stateRaise = mode === 'plugin' && (stateCmp === 1 || (stateCmp === null && parseableVersion(version) && !parseableVersion(state.version)));
  // The reference rule session-start.js and upgrade-audit.js read is
  // auditedVersion, else previousVersion, else version. With only `version` set,
  // raising it would move the reference, so the old value is kept as auditedVersion.
  const namesVersion = (v) => typeof v === 'string' && v.trim() !== '';
  const stateBackfill = stateRaise && !namesVersion(state.auditedVersion) && !namesVersion(state.previousVersion) && parseableVersion(state.version);
  // The same raise over an unreadable or missing `version`: there was no usable
  // reference, which /tk:upgrade reads as "audit every convention". Raising
  // `version` alone would make it the reference and empty the range, so
  // previousVersion records `unknown`, which no reader takes for a version (R9).
  const stateUnknownStart = stateRaise && !namesVersion(state.auditedVersion) && !namesVersion(state.previousVersion) && !parseableVersion(state.version);
  if (mode === 'plugin') {
    say('  .claude/.toolkit-state.json: ' + (stateRaise ? shownVersion(state.version, 'version ') + ' -> ' + version
      + (stateBackfill ? ' (auditedVersion ' + validVersion(state.version) + ' recorded, so /tk:upgrade still audits from it)' : '')
      + (stateUnknownStart ? ' (previousVersion recorded as unknown, so /tk:upgrade still audits every convention)' : '')
      : shownVersion(state.version, 'version ') + ' kept' + (stateCmp === -1 ? ' (this plugin is older; a recorded version is never lowered)' : '')));
  }
  // A settings file setup cannot merge (issue #180): named with a fixed reason, never quoted.
  const cannotMerge = (read, what) => (opts.force
    ? 'skipped (--force): the file ' + read.problem + ', so it is left exactly as it is and ' + what
    : 'cannot be merged: the file ' + read.problem + ', and setup never replaces a settings file it cannot merge, so it pages instead (see below)');
  say('  .claude/settings.json: ' + (sharedRead.problem !== null ? cannotMerge(sharedRead, 'the plugin is not registered in it')
    : settingsChanged ? 'register marketplace ' + MARKETPLACE + ' and enable ' + PLUGIN + ' (the first push will page on this change: that is the tripwire doing its job)' : 'already registers the plugin'));
  if (localSkip) say('  .claude/settings.local.json: ' + cannotMerge(localRead, 'no permission row is added or removed'));
  else {
    say('  .claude/settings.local.json: ' + (local ? 'merge' : 'create') + ' (' + addedPerms.length + ' entries added, ' + deadPerms.length + ' dead script entries removed)');
    // The rows by name (issue #180): the counts alone left a removed row named nowhere.
    if (addedPerms.length) say('    added: ' + namedRows(addedPerms));
    if (addedAsk.length) say('    of those, added to the ask list (Claude asks before these even when an allow row matches): ' + namedRows(addedAsk));
    if (deadPerms.length) say('    removed: ' + namedRows(deadPerms));
    if (heldBack.length) {
      say('    not added again (' + heldBack.length + '), because this working copy was offered ' + (heldBack.length === 1 ? 'it' : 'them') + ' before and the file no longer has '
        + (heldBack.length === 1 ? 'it' : 'them') + ' (add a row back by hand to have it, or delete ' + recordShown + ' to be offered every missing row again): ' + namedRows(heldBack));
    }
    if (recordFile === null && addedPerms.length) say('    Not a git repository, so nothing records which toolkit rows were offered: a row you delete is added again, and named here, on every run.');
    if (recordFile !== null && record.status !== 'ok') {
      say('  Offered-rows record: ' + (record.status === 'absent' ? 'none yet' : recordShown + ' is unreadable and counts as none') + ', so every missing toolkit row is added this once. '
        + 'The record (' + recordShown + ', inside the git directory, never committed) then lists every toolkit row offered here, and a row you delete afterwards stays deleted in this working copy.');
    }
  }

  // The toolkit copy for other agents (issue #287): --agents chooses, else the
  // choice the state file records; a project that never chose gets none.
  const agentsRecorded = recordedAgents(state);
  const agents = opts.agents !== null ? opts.agents : agentsRecorded;
  const agentsChanged = agents !== null && JSON.stringify(agents) !== JSON.stringify(agentsRecorded);
  const layoutPlan = planAgentsLayout(project, pluginRoot, agents || [], false, removed);
  for (const line of agentsLayoutReport(layoutPlan, agents, opts.agents === null, false)) say(line);
  if (mode === 'plugin' && agentsChanged) {
    say('  Agents recorded in .claude/.toolkit-state.json: ' + (agents.length ? agents.join(', ') : 'none') + ' (was ' + (agentsRecorded === null ? 'no choice' : agentsRecorded.length ? agentsRecorded.join(', ') : 'none') + ').');
  }
  // The git pre-push hook. --git-hook writes one where none exists, and every
  // run rewrites the one setup wrote up to v8.1.0, which ran the project's copy
  // of the check first (issue #325). Any other hook, the project's own or that
  // one edited here, is left as it is, as is a link in the hook's place.
  let hook = null;
  const hookGitPath = top !== null ? git(['rev-parse', '--git-path', 'hooks/pre-push'], project) : null;
  if (hookGitPath === null) {
    if (opts.gitHook) say('  Git pre-push hook: not a git repository, so none is written.');
  } else {
    const abs = path.resolve(project, hookGitPath);
    const rel = path.relative(project, abs);
    const shown = rel.startsWith('..') || path.isAbsolute(rel) ? abs : rel.split(path.sep).join('/');
    let current = null;
    try { const st = fs.lstatSync(abs); current = st.isFile() ? fs.readFileSync(abs, 'utf8') : ''; } catch (e) { current = null; }
    if (current === PRE_PUSH_HOOK_BEFORE_325) {
      hook = { abs, shown };
      say('  Git pre-push hook: rewrite ' + shown + ', which setup wrote earlier: it now runs the plugin\'s own push check and never the project\'s copy.');
    } else if (opts.gitHook && current === null) {
      hook = { abs, shown };
      say('  Git pre-push hook: write ' + shown + ', which runs the plugin\'s push check before every push.');
    } else if (opts.gitHook) {
      say(current === PRE_PUSH_HOOK ? '  Git pre-push hook: ' + shown + ' is already current.'
        : '  Git pre-push hook: a pre-push hook already exists at ' + shown + ', so it is left as it is; to run the toolkit\'s push check from it, add this line to it: node "$HOME/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js" --remote "$1"');
    }
  }

  // --- 4. Page or proceed --------------------------------------------------------
  if (paged) {
    say('');
    say('PAGED - nothing was written. Decide, then re-run:');
    if (modified.length) say('  - keep going and let the backup hold your edits: add --force');
    if (mode === 'migrate-unknown') say('  - no manifest to verify against: add --force to sweep the listed paths, or run the v6 installer once first to get a manifest');
    for (const [rel, read] of [['.claude/settings.json', sharedRead], ['.claude/settings.local.json', localRead]]) {
      if (read.problem === null) continue;
      say('  - ' + rel + ' ' + read.problem + ': fix it by hand' + (read.problem === 'is not valid JSON' ? ' (a trailing comma or a missing quote is the usual cause)' : '')
        + ' and re-run, or add --force to leave that file exactly as it is and set up everything else');
    }
    if (migrating && (top === null || dirtyTree(project))) say('  - commit or stash your changes first (or add --force)');
    process.stdout.write(out.join('\n') + '\n');
    process.exit(3);
  }
  if (opts.dryRun) { process.stdout.write(out.join('\n') + '\n'); process.exit(0); }

  // --- 5. Apply --------------------------------------------------------------------
  // What the undo line needs, taken before anything is written: the bytes of
  // every file this run may write or delete, whether each folder it may create
  // already exists, which of those files git tracks, and which tracked ones
  // differ from the index (a `git checkout --` restores the index copy, so it
  // would also discard an uncommitted edit made before the run).
  const mayWrite = seedWrite.map(s => s[0]).concat(['.gitignore', '.gitattributes', '.claude/settings.json', '.claude/settings.local.json', STATE_REL],
    layoutPlan.files.map(f => f.dest), layoutPlan.layout ? [PROJECT_LAYOUT_MANIFEST] : [], layoutPlan.ownGone, layoutPlan.ownRecord !== null ? [OWN_POINTERS] : []);
  const touched = [...new Set(removed.concat(mayWrite, migrating ? [MIGRATION_REL] : []))];
  const bytesBefore = new Map(touched.map(rel => [rel, readIfFile(P(rel))]));
  const mayCreateDirs = new Set(['plans', 'artifacts']);
  for (const rel of touched) for (let d = path.posix.dirname(rel); d !== '.'; d = path.posix.dirname(d)) mayCreateDirs.add(d);
  const dirsBefore = new Map([...mayCreateDirs].map(d => [d, fs.existsSync(P(d))]));
  const isRepo = top !== null;
  const trackedBefore = new Set(isRepo ? gitPaths(['ls-files', '-z', '--', ...touched], project) : []);
  const unstagedBefore = new Set(isRepo && trackedBefore.size ? gitPaths(['diff', '--name-only', '-z', '--', ...trackedBefore], project) : []);
  // The old copy-install's packages, deleted whole below: git restores them only
  // when it tracks them and they are unchanged; anything else there is gone.
  const NODE_MODULES = '.claude/scripts/node_modules';
  let nodeModules = null;
  if (migrating && fs.existsSync(P(NODE_MODULES))) {
    const trackedNm = isRepo ? gitPaths(['ls-files', '-z', '--', NODE_MODULES], project) : [];
    const untrackedNm = isRepo ? gitPaths(['ls-files', '-z', '--others', '--', NODE_MODULES], project) : ['(not a repository)'];
    const unstagedNm = trackedNm.length ? gitPaths(['diff', '--name-only', '-z', '--', NODE_MODULES], project) : [];
    nodeModules = { checkout: trackedNm.length > 0 && unstagedNm.length === 0, lost: untrackedNm.length > 0 || unstagedNm.length > 0 };
  }

  let backupDir = null;
  const backup = (rel) => {
    if (!fs.existsSync(P(rel))) return;
    const dest = path.join(backupDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(P(rel), dest);
  };
  // Outside a migration the backup holds only the settings files this run
  // changes, and exists only when one of them already existed (issue #180): a
  // plugin-mode re-run rewrote a gitignored settings.local.json with no copy.
  // An AGENTS.md or GEMINI.md of the project's own that gains or changes the
  // toolkit block is backed up the same way (issue #287).
  const blocksChanged = layoutPlan.files.filter(f => f.block && f.status === 'update').map(f => f.dest);
  const settingsBackedUp = migrating ? [] : [['.claude/settings.local.json', localChanged], ['.claude/settings.json', settingsChanged]]
    .filter(([rel, changes]) => changes && fs.existsSync(P(rel))).map(([rel]) => rel).concat(blocksChanged);
  if (settingsBackedUp.length) {
    backupDir = createBackupDir(project);
    for (const rel of settingsBackedUp) backup(rel);
  }
  if (migrating && (removed.length || localChanged || settingsChanged || ignoreAdd.length || attrsAdd.length || blocksChanged.length)) {
    backupDir = createBackupDir(project);
    for (const rel of removed) backup(rel);
    for (const rel of ['.claude/settings.local.json', '.claude/settings.json', '.gitignore', '.gitattributes'].concat(blocksChanged)) backup(rel);
    for (const rel of removed) {
      fs.rmSync(P(rel), { force: true });
      // A root scripts/ file an early installer copied can leave scripts/ empty.
      removeEmptyDirsUpTo(path.dirname(P(rel)), rel.startsWith('.claude/') ? P('.claude') : project);
    }
    fs.rmSync(P('.claude/scripts/node_modules'), { recursive: true, force: true });
    removeEmptyDirsUpTo(P('.claude/scripts'), P('.claude'));
  }
  for (const [rel, seedName] of seedWrite) {
    let content = fs.readFileSync(path.join(seedDir, seedName));
    if (rel === '.claude/rules/toolkit.md') content = Buffer.from(stampRules(content.toString('utf8')), 'utf8');
    fs.mkdirSync(path.dirname(P(rel)), { recursive: true });
    fs.writeFileSync(P(rel), content);
  }
  fs.mkdirSync(P('plans'), { recursive: true });
  fs.mkdirSync(P('artifacts'), { recursive: true });
  if (doReportsSwap) {
    // The one line is rewritten in place, each line keeping its own ending.
    const parts = fs.readFileSync(P('.gitignore'), 'utf8').split(/(?<=\n)/);
    parts[reportsSwap] = parts[reportsSwap].replace(/^(\s*)reports\/(\s*?)(\r?\n)?$/, '$1/reports/$2$3');
    fs.writeFileSync(P('.gitignore'), parts.join(''));
  }
  if (ignoreAdd.length) {
    const prefix = curIgnore.length && curIgnore[curIgnore.length - 1] !== '' ? '\n' : '';
    fs.appendFileSync(P('.gitignore'), prefix + '\n# Added by the LLM Peer Review toolkit (/tk:setup)\n' + ignoreAdd.join('\n') + '\n');
  }
  if (!attrsExists) {
    fs.writeFileSync(P('.gitattributes'), seedAttrsText);
  } else if (attrsAdd.length) {
    const prefix = curAttrs.length && curAttrs[curAttrs.length - 1] !== '' ? '\n' : '';
    fs.appendFileSync(P('.gitattributes'), prefix + '\n# Added by the LLM Peer Review toolkit (/tk:setup)\n' + attrsAdd.join('\n') + '\n');
  }
  // Written back in each file's own layout (issue #180): its indentation, line
  // endings and byte order mark, two spaces for a new file.
  if (settingsChanged) { fs.mkdirSync(P('.claude'), { recursive: true }); fs.writeFileSync(P('.claude/settings.json'), formatJson(settings, sharedRead.format)); }
  if (localChanged) { fs.mkdirSync(P('.claude'), { recursive: true }); fs.writeFileSync(P('.claude/settings.local.json'), formatJson(localNext, localRead.format)); }
  // The offered-rows record, after the settings file it describes. A git
  // directory that refuses the write costs only the memory of these offers.
  const recordWritten = recordChanged ? writeOfferedRows(recordFile, offeredNext) : null;
  // The toolkit copy for other agents, and the pre-push hook (issue #287).
  applyAgentsLayout(project, layoutPlan);
  // A hook that cannot be written (git's hooks folder is a file, say) costs the
  // hook only (issue #325): the run still records its state and ends with its
  // report, so the next run does not take this one for a fresh install.
  if (hook) {
    try {
      fs.mkdirSync(path.dirname(hook.abs), { recursive: true });
      fs.writeFileSync(hook.abs, PRE_PUSH_HOOK);
      fs.chmodSync(hook.abs, 0o755);
    } catch (e) {
      say('  Git pre-push hook: ' + hook.shown + ' could not be written (' + (e.code || e.message) + '), so no hook runs the push check: fix the hooks folder, then run setup again with --git-hook.');
    }
  }
  // The version a new state file records: the running plugin's, except over a
  // plugin-era stamp newer than it, which is recorded instead so nothing this
  // project carries is lowered and a --stamp on the older plugin refuses (R1).
  const stateVersion = priorStampCmp === 1 ? priorPluginStamp : version;
  const stateNext = {
    version: stateVersion,
    path: mode === 'plugin' ? (state.path || 'plugin') : (migrating ? 'copy-migrated' : 'plugin'),
    at: new Date().toISOString(),
    marketplace: MARKETPLACE,
    plugin: PLUGIN,
    previousVersion: mode === 'plugin' ? (state.previousVersion || null) : priorPluginStamp !== null ? priorPluginStamp : previousVersion,
  };
  // A fresh seed satisfies the running version by construction, so it is
  // audited at that version; a migration's custom files are not, and /tk:upgrade
  // stamps them after its audit. Neither is a project whose rules file was
  // already there (freshAudited), which /tk:upgrade audits from its stamp.
  if (freshAudited) { stateNext.auditedVersion = version; stateNext.auditedAt = stateNext.at; }
  // The agents chosen for the toolkit copy (issue #287): [] for none, no key
  // while the project never chose.
  if (agents !== null) stateNext.agents = agents;
  if (mode !== 'plugin') {
    fs.writeFileSync(P(STATE_REL), JSON.stringify(stateNext, null, 2) + '\n');
  } else if (stateRaise || agentsChanged) {
    // Re-run on the plugin: raise version and at, every other key as it was
    // (an existing auditedVersion and previousVersion included). When version
    // was the audit reference, its old value moves into auditedVersion first so
    // the reference stays put; when version was unusable, previousVersion
    // records `unknown` so the audit still covers everything. An equal or older
    // plugin writes nothing, which keeps a repeat run idempotent, unless the run
    // records a new choice of agents, the one other key it may change.
    const backfill = !stateRaise ? {} : stateBackfill ? Object.assign({ auditedVersion: validVersion(state.version) }, typeof state.at === 'string' ? { auditedAt: state.at } : {})
      : stateUnknownStart ? { previousVersion: 'unknown' } : {};
    fs.writeFileSync(P(STATE_REL), JSON.stringify(Object.assign({}, state, backfill, stateRaise ? { version, at: stateNext.at } : {}, agentsChanged ? { agents } : {}), null, 2) + '\n');
  }
  if (migrating) {
    fs.writeFileSync(P(MIGRATION_REL), JSON.stringify({
      at: stateNext.at, from: previousVersion, to: version, backupDir: backupDir ? path.relative(project, backupDir) : null,
      // A count, never the rows (see the header): the backup folder keeps them.
      removed, custom, deadPermissionCount: deadPerms.length,
      modified: modified.map(rel => ({ rel, backup: backupDir ? path.relative(project, path.join(backupDir, rel)) : null, pluginCopy: rel.startsWith('.claude/') ? rel.replace(/^\.claude\//, '') : null })),
    }, null, 2) + '\n');
  }

  // --- 6. Report ------------------------------------------------------------------
  say('');
  say('Done.');
  if (backupDir) {
    say('  Backup: ' + path.relative(project, backupDir) + (migrating ? ' (every removed file, plus the settings, .gitignore and .gitattributes as they were)'
      : ' (' + settingsBackedUp.join(' and ') + ' as ' + (settingsBackedUp.length === 1 ? 'it was' : 'they were') + ' before this run)'));
  }
  if (recordWritten === false) say('  Offered-rows record: ' + recordShown + ' could not be written, so a toolkit row you delete can be added again on the next run.');
  // One undo line for every mode, compared by bytes after the writes, so only
  // what this run really created, changed or deleted is named; a folder counts
  // when it did not exist before. The state and migration files a migration
  // writes are new and untracked, so they land in the delete list: left in
  // place they would make the next run think the project is already on the plugin.
  const backupRel = backupDir ? path.relative(project, backupDir).split(path.sep).join('/') : null;
  const u = classifyUndo(touched.map(rel => {
    const before = bytesBefore.get(rel);
    const backupCopy = backupDir ? readIfFile(path.join(backupDir, rel)) : null;
    return { rel, before, after: readIfFile(P(rel)), tracked: trackedBefore.has(rel), unstaged: unstagedBefore.has(rel), backupHolds: before !== null && backupCopy !== null && backupCopy.equals(before) };
  }));
  if (nodeModules && !fs.existsSync(P(NODE_MODULES))) {
    if (nodeModules.checkout) u.checkout.push(NODE_MODULES);
    if (nodeModules.lost) u.notRestored = [NODE_MODULES + '/'];
  }
  u.isRepo = isRepo;
  u.backupDir = backupRel;
  u.createdDirs = [...dirsBefore].filter(([d, existed]) => !existed && fs.existsSync(P(d))).map(([d]) => d + '/')
    .sort((a, b) => (b.split('/').length - a.split('/').length) || a.localeCompare(b));
  // A folder of the toolkit copy this run made whole (issue #287) holds only
  // files it wrote: undone by deleting the folder, not a hundred-odd paths.
  u.createdTrees = LAYOUT_ROOTS.filter(root => dirsBefore.get(root) === false && fs.existsSync(P(root))).map(root => root + '/');
  const inTree = (rel) => u.createdTrees.some(t => rel === t || (rel + '/') === t || rel.startsWith(t));
  u.created = u.created.filter(rel => !inTree(rel));
  u.createdDirs = u.createdDirs.filter(d => !inTree(d));
  if (hook && !hook.exists && fs.existsSync(hook.abs)) u.created.push(hook.shown);
  const undo = undoLine(u);
  if (migrating) {
    if (undo) say('  ' + undo);
    say('  Next: run /tk:upgrade to audit your custom files against the ' + version + ' conventions' + (modified.length ? ' (it will carry your ' + modified.length + ' local edit(s) as findings)' : '') + '.');
  } else {
    say(mode !== 'fresh' ? '  Nothing to migrate; seed checked.'
      : priorStampCmp === -1 ? '  Next: run /tk:upgrade to audit this project\'s own files from ' + priorPluginStamp + ' against the ' + version + ' conventions.'
      : priorStampCmp === 1 ? '  Next: update the plugin to ' + priorPluginStamp + ' or later: ' + PLUGIN_UPDATE_STEPS + '. Pushes stay blocked until then.'
      : '  Next: /tk:explore. The codebase map generates on first use.');
    // A seed check that wrote nothing reads the same whether the plugin is
    // current or years behind: every version check here compares this PROJECT
    // with the INSTALLED plugin, and nothing compares that plugin with the
    // latest release (issue #203). The report was accurate and still left the
    // user believing they were up to date. Say it once, and only when the run
    // really changed nothing, so a run that did something stays quiet.
    // `undo` is that test, and it is the run's own record rather than a list of
    // signals kept in step by hand: undoLine returns null exactly when nothing
    // was created, checked out, restored or backed up. Enumerating the writes
    // instead missed three of them - the state file a newer plugin raises, and
    // both settings files - so an ordinary re-run straight after a plugin
    // update printed "your plugin may be older" beside its own Undo line.
    if (mode !== 'fresh' && !undo) {
      say('  Nothing changed here. If you expected it to, the plugin itself may be older than the latest release: ' + PLUGIN_UPDATE_STEPS + '.');
    }
    if (undo) say('  ' + undo);
  }
  process.stdout.write(out.join('\n') + '\n');
}

// Which undo list each path the run touched belongs to. `entries`: { rel,
// before, after (Buffers, null when no file), tracked (git tracked it before the
// run), unstaged (its working copy differed from the index before the run, a
// deletion included), backupHolds (the backup folder holds its bytes as they
// were) }. An unchanged path is in no list. A tracked path goes to checkout when
// the index copy is what it was: clean before, or missing from the working tree
// (a file deleted to be reseeded is restored, never deleted). An untracked path
// the run created is deleted. Every other change is copied back from the backup
// when it holds the file, else restored by hand.
function classifyUndo(entries) {
  const u = { checkout: [], created: [], restore: [], byHand: [] };
  for (const e of entries) {
    if (e.before === null && e.after === null) continue;
    if (e.before !== null && e.after !== null && e.before.equals(e.after)) continue;
    if (e.tracked && (e.before === null || !e.unstaged)) u.checkout.push(e.rel);
    else if (e.before === null) u.created.push(e.rel);
    else if (e.backupHolds) u.restore.push(e.rel);
    else u.byHand.push(e.rel);
  }
  return u;
}

if (require.main === module) main();

module.exports = {
  shellQuote, undoLine, classifyUndo, copyInstallMarkers, versionFileOwner, deadPermission,
  permissionRowKey, offeredRowsPath, readOfferedRows, writeOfferedRows, jsonFormat, formatJson, namedRows, createBackupDir,
  parseAgents, recordedAgents, planAgentsLayout, applyAgentsLayout, agentsLayoutReport, RETIRED_FILES, unsafeRuleProgram, unsafePluginFolder, PRE_PUSH_HOOK, PRE_PUSH_HOOK_BEFORE_325,
};
