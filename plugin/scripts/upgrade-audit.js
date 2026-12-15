#!/usr/bin/env node
'use strict';
// upgrade-audit.js - the deterministic half of /tk:upgrade (issue #167, Step 6;
// repairs and safe receipts, issues #172 and #174; repair edge cases, finding
// keys and the rollback record, issues #179 and #183).
//
//   node ${CLAUDE_PLUGIN_ROOT}/scripts/upgrade-audit.js [--project <dir>]
//        [--plugin-root <dir>] [--conventions <file>] [--from <version>]
//        [--stamp [--adoption <file>] [--earlier-adoption <file> | --earlier-declined] [--refuted <file>]]
//   node ${CLAUDE_PLUGIN_ROOT}/scripts/upgrade-audit.js --release-notes [--earlier --out <file>]
//   node ${CLAUDE_PLUGIN_ROOT}/scripts/upgrade-audit.js [--from <version>] --receipt <id> [--release <version>]
//   node ${CLAUDE_PLUGIN_ROOT}/scripts/upgrade-audit.js --rollback-to <x.y.z>
//
// Reads the conventions document (the plugin's skills/shared/conventions.md by
// default), selects every convention whose `Since` version lies in the range
// (installed, current], plus every convention marked `Runs: every upgrade`,
// inventories the files the PROJECT owns (everything under .claude/commands,
// agents, skills and rules, plus CLAUDE.md - the plugin's own files never sit
// in the project), runs each convention's detector over its scope, and prints
// one candidate finding per line as JSONL on stdout. Each finding carries a
// runnable receipt, so the /tk:upgrade skill can hand them straight to the M2
// audit. A one-line summary goes to stderr.
//
// The range starts at the last version whose conventions this project has been
// audited against, read from .claude/.toolkit-state.json: `auditedVersion` when
// a previous /tk:upgrade stamped it, else `previousVersion` (a copy-install
// migration records the version it came from there, so the first upgrade after
// a migration audits everything since that copy-install rather than nothing),
// else `version`. The first of those keys that names a value decides, and the
// value is validated with the version helpers session-start.js uses: a value of
// any other shape is no usable start, so every convention up to the plugin
// version applies, and it is never echoed. --from overrides all three; with no
// state file at all every convention applies. `--stamp` is the end of a clean
// /tk:upgrade run: it sets `version` and `auditedVersion` to the plugin version
// and exits, and it refuses (one line, exit 0, nothing written) when the state
// already records a newer version than the plugin, so a stamp never lowers it.
// After recording, it also raises the version stamp of .claude/rules/toolkit.md
// when that file's text is the shipped seed's and its stamp is older (review
// fix R4): only the version inside the stamp line changes, never downward,
// never when the text differs, and a rerun finds nothing left to raise. Last,
// it writes the permission rows C-9 offers back as lost into the offered-rows
// record (see recordLostRowOffers), so none is offered again in this working
// copy, and, when the state file records other agents chosen in /tk:setup
// (issue #287), it rewrites the project's toolkit copy for them at the plugin
// version, the same way a setup rerun does, keeping and naming any file edited
// here (see refreshAgentsLayout); the audit run itself writes nothing.
//
// `--release-notes` (issue #257) prints, as one JSON object, the release-note
// entries in the audit's own range (after the recorded version, or --from, up
// to the plugin's), read from the plugin's CHANGELOG.md, which the build writes
// from the repository's released blocks. /tk:upgrade reads each entry against
// the project (its step 1b) and writes one row per entry; `--stamp --adoption
// <file>` reads those rows and refuses (exit 1, each problem named, nothing
// written) while an entry in the range has no row, a row names an entry outside
// it or repeats one, or a raised row has no decision. Otherwise it appends the
// rows to .claude/toolkit/adoption.md as one section, then stamps. A range with
// no entries, one whose section that file already holds, or a plugin that
// ships no notes needs no rows. See releaseEntries, notesRange, adoptionCheck.
//
// `--release-notes --earlier --out <file>` (issue #286) finds the entries a
// project audited before 8.0.6 never read: from the version it began on (its
// previousVersion, or the version its first committed state file records) to
// the start of the adoption record's oldest section, or of this upgrade's own
// range when the record has none. It writes them to <file>, one block per
// entry, and prints one JSON object with `offer`, the range, `count` and the
// line `ranges` to read the file by; with nothing to offer it prints `offer`
// false and a `note`, and writes no file. The stamp then takes the read's rows
// (`--earlier-adoption <file>`, checked like the normal rows) or the owner's no
// (`--earlier-declined`), and refuses while an earlier read applies and
// neither is given. Either answer is written as a section of its own, so the
// offer never comes back. See earlierRange, earlierFile, earlierCheck.
//
// `--rollback-to <x.y.z>` (issue #183) is the one path that lowers the record:
// run from the project root while this release is still the running plugin,
// before an older release is reinstalled, it sets each of auditedVersion,
// previousVersion and version that is above the target to the target (the older
// release's version guard and its --stamp read them), prints each change, and
// refuses with exit 1 when there is nothing it may lower (see rollbackRecord).
//
// Convention format (one section each, parsed here and written by hand there):
//
//   ### C-12: Criteria reach a worker by preload, not by paste
//   - **Since:** 7.0.0
//   - **Runs:** every upgrade            (optional: skip the range filter)
//   - **Scope:** prompt-files            (prompt-files | prompt-files+claude-md | prompt-files+session-files | claude-md | agents | settings-local | seed-stamp | seed-lines | seed-blocks | lessons | gitattributes | local-edits | review-kinds)
//   - **Detector:** regex                (regex | seed-stamp | dead-permissions | permission-rows | seed-lines | seed-blocks | lessons-shape | lessons-merge | unscoped-names | local-edits | agent-tools | review-kinds | agent-models | manual)
//   - **Severity:** suggest             (optional: warn, the default, or suggest; what a regex detector's findings carry)
//   - **Looks behind:** `PASTE THE SKILL'S REVIEW CRITERIA`
//   - **Looks behind:** `subagent_type=(tk:)?review-finder`
//   - **Fix:** dispatch the typed finder for the kind; move any pasted criteria into a skill it preloads
//
// `Looks behind` may repeat; each backticked value is a JavaScript regular
// expression applied per line. The non-regex detectors need no pattern:
// seed-stamp reports the seeded rules file when its stamp is unusable, or when
// the stamp is older than the plugin version AND its text, stamp line left out,
// differs from the plugin's shipped seed/rules-toolkit.md (a file whose text is
// the seed's is current whatever its stamp says), dead-permissions lists settings.local.json entries that point at
// removed scripts, permission-rows compares settings.local.json with the
// plugin's shipped seed (rows it lacks, retired rows it still has, and a
// `defaultMode` of acceptEdits as a question for the user, asked only when the
// range crosses the convention's Since) and with the migration record (rows of
// the project's own its `deadPermissions` list says it removed although their
// script stayed), comparing rows by permissionRowKey and leaving out every row
// the offered-rows record lists, seed-lines finds lines an older seed wrote into
// .gitattributes, .gitignore and artifacts/README.md, lines there that name a
// toolkit .claude/ path the project does not have (with the comment lines
// directly above such a .gitignore line), plus lines of the project's own a
// 7.0.x migration dropped from a file it replaced (still in the backup folder)
// and a migration record git still tracks (it asks git and reads only row
// counts from the record), unscoped-names finds toolkit command, skill and agent
// names used without the tk: scope in the project's prompt files and in the
// files its sessions read (CLAUDE.md, .claude/CLAUDE.md and CLAUDE.local.md at
// warn, LESSONS.md and DESIGN-PROFILE.md at suggest), local-edits reads
// .claude/.toolkit-migration.json, and agent-tools reads every project-owned
// agent whose name or description says it is a finder, reviewer, critic,
// skeptic, verifier, judge, or auditor and flags one with no `tools:` line or
// with Edit, Write, or NotebookEdit in it. agent-models (C-14) holds the
// project's own files to the model routing rule: an agent in one of those roles,
// or one a review kind names, with no `model:` line; a dispatch of a toolkit
// finder or the map helper whose block names no model; and a dispatch of a
// toolkit judge whose block names one (see c14Block and c14Names). seed-blocks
// (C-15) reads the files setup seeded (CLAUDE.md, LESSONS.md, DESIGN-PROFILE.md
// and .claude/toolkit/README.md) block by block (SEED_FILES, blocksOf) and
// flags a block that equals one an older seed shipped, per the plugin's
// seed/historical-seed-blocks.txt, and not the current seed's, with the
// current seed's nearest block as the fix (a file that is an older seed's line
// for line is one finding), plus ${CLAUDE_PLUGIN_ROOT} in a file of the
// project's own, where Claude Code never expands it. lessons-shape (C-16) reads
// LESSONS.md and flags a bullet beyond one sentence or 300 characters while
// LESSONS-detail.md is absent, and a bullet whose bold lead is in the plugin's
// seed/toolkit-lesson-leads.txt, the toolkit's own lessons that the
// copy-installers wrote into projects, and an index over its 44,000-byte cap,
// which the startup read cuts to its last part. lessons-merge (C-18) asks git for the
// merge attribute of LESSONS.md and LESSONS-detail.md and flags a lessons file
// the project has that git does not merge with union. paste-size (C-19) finds the
// project files a stage pastes whole from the plugin's own commands and skills
// (pastedProjectFiles) and flags each one over PASTE_LIMIT bytes, by size alone.
// `manual` is not run here
// at all: the /tk:upgrade skill judges those by hand (a judgment no grep
// expresses) and emits findings in the same shape.
//
// Every finding carries a stable `key` (issue #179): the same finding has the
// same key on every run, so /tk:upgrade's rerun decides FIXED by the key.
// Receipts run through bash in the project root and check what their detector
// checks, read from the same bytes (see the receipt builders), so after a
// correct fix a receipt comes back without its evidence exactly when the rerun
// drops the key. Every value a receipt names (a pattern, a file, a line, a
// permission row) is single-quoted by shq(): a pattern with a backtick, `$` or
// `"` in it would otherwise break the command and kill a true finding as
// RECEIPT FAILED.
//
// Call-back receipts (issue #228). The /tk:upgrade audit runs every receipt
// through the checks runner (run-checks.js), which runs only read-only commands
// it can judge word by word, and it refused nearly every check above (awk
// programs, brace groups, `node -e`, environment assignments), so every
// script finding died at the audit's first tier. A default run (no
// --plugin-root and no --conventions, the shape the skill runs) therefore
// prints each finding's receipt as a call-back the runner already allows: this
// script at the stable path ~/.claude/plugins/data/tk-llm-peer-review/current/
// scripts/, with `--receipt <id>` (the first 16 hex characters of the SHA-256
// of the finding's key), `--release <version>` (this plugin's version) and the
// run's own --from when it was given one.
// `--receipt` reruns the detection, finds the one finding whose key has that
// ID, and runs that finding's own check with bash in the project root, passing
// its output and exit code through, so the runner saves exactly what the check
// prints; an ID no finding has means the finding no longer stands (exit 1). The
// ID is a hash so that nothing the project controls (a file name, a line)
// reaches the call-back's text. A run given --plugin-root or --conventions (a
// maintainer's or a test's) keeps each finding's own check in its receipt: a
// call-back cannot carry those paths through the runner, which refuses a path
// outside the project, so it would rerun another build.
//
// The stable path is a link the plugin's SessionStart hook moves, so after an
// update taken mid-session it still leads to the previous release (or, before
// any session ran, nowhere). A default run checks first that the link leads to
// this very file. When it does not, the run writes each receipt as the
// finding's own check, as an explicit run does (the runner refuses most of
// those: a loud RECEIPT FAILED rather than a finding vouched for by another
// release), prints its findings as usual, so a rerun that only counts keys
// still counts them right, and, when it found anything, ends with one more
// stderr line saying a new session moves the link, and exit 1. --stamp,
// --rollback-to and --receipt write no call-back and never look at the link.
//
// The link can also move after the run, before its receipts are checked: a
// session started on another release relinks it. So a call-back names the
// release that wrote it, and a --receipt run of any other version runs
// nothing: one stderr line says the receipt was not run and why, and exit 3,
// where that release's detection might have called a true finding one that
// no longer stands. Both stop lines end with the same steps: start a new
// session, and if the upgrade stops the same way there, report the line as a
// toolkit issue, because then the hook could not make the link.
//
// The toolkit's own repository is never a project: when .claude-plugin/
// marketplace.json at the project root names the toolkit (see
// marketplaceNamesToolkit), every mode stops with one stderr line before it
// reads or writes anything else.
//
// Exit codes: 0 (findings are data, zero is a valid count; a stamp refused for
// a newer record is also 0), 1 on error, on a refused rollback, on a stamp
// refused for its adoption rows, or in the toolkit's own repository.
// Dependency-free, like every script under .claude/scripts/.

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

// Kept byte-identical to the copies in setup-project.js, pre-push-check.js and
// session-start.js, and pinned there by scripts/test-session-start.js. Each
// script under .claude/scripts/ is self-contained so it can ship and run on its
// own, so this is a fourth copy rather than the first cross-require (#203).
const PLUGIN_UPDATE_STEPS = 'run `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`'
  + ' (for a plugin installed for this project only, the same update with `--scope project`: `claude plugin update tk@llm-peer-review --scope project`),'
  + ' then restart Claude Code';

const PROJECT_PROMPT_DIRS = ['.claude/commands', '.claude/agents', '.claude/skills', '.claude/rules'];
const SEED_RULES = '.claude/rules/toolkit.md';
const STATE_REL = '.claude/.toolkit-state.json';
const MIGRATION_REL = '.claude/.toolkit-migration.json';
const MANIFEST_REL = '.claude/.toolkit-manifest.json';
const LOCAL_SETTINGS = '.claude/settings.local.json';
// The plugin's list of the paths a copy-install managed (C-10 reads its
// .claude/ entries as toolkit files a line may still name).
const MANAGED_PATHS = 'managed-paths.json';
// Files a session reads beside the prompt files (C-11, issue #179), with the
// severity of a finding in each: Claude Code loads the three CLAUDE files as
// instructions, so a stale name there steers every session (warn); session-init.js
// bundles LESSONS.md for the loop commands and /tk:explore reads DESIGN-PROFILE.md
// before design work, where a stale name is context rather than an instruction
// (suggest). LESSONS-detail.md stays out: it is opened on demand, and the 7.0.x
// seed copy of it names toolkit commands in dozens of historical write-ups.
const SESSION_READ_FILES = [['CLAUDE.md', 'warn'], ['.claude/CLAUDE.md', 'warn'], ['CLAUDE.local.md', 'warn'], ['LESSONS.md', 'suggest'], ['DESIGN-PROFILE.md', 'suggest']];
// The toolkit repository: a migrated file's base is its tagged copy there.
const TOOLKIT_REPO_URL = 'https://github.com/mayankmankhand/llm-peer-review';
// Same rule as setup-project.js: a legacy toolkit row shape, or a row naming a
// script under .claude/scripts/ that the project does not have. A custom
// script's row is live (review of the v7.0.0 release, R2). The script name
// stops before a colon that ends it: Claude Code writes "don't ask again" rows
// as `Bash(node .claude/scripts/our-report.js:*)`, and reading that name as
// `our-report.js:` made a kept script's row look dead.
const LEGACY_DEAD_PERMISSION = [
  // An old copy-install's absolute browse.js pipe row. Not a plugin cache row
  // (7.3.1 review, R1): those carry this machine's cache folder and are live.
  /^Bash\((echo|cat) \* \| node \/(?![^)]*\/plugins\/cache\/[^/)]+\/tk\/\*\/scripts\/browse\.js \*\)$)[^)]*\/(\.claude\/)?scripts\/browse\.js \*\)$/,
  /^Skill\(review-commands(:\*)?\)$/,
];
function deadPermission(row, exists) {
  // The legacy shapes are written in the ` *` spelling, so a row is compared by
  // its permissionRowKey, as setup-project.js does: the `:*` twin of the
  // browse.js pipe is dead too (issue #179).
  if (LEGACY_DEAD_PERMISSION.some(re => re.test(permissionRowKey(row)))) return true;
  const m = /(?:^|[\s(])\.claude\/scripts\/([^\s)'"*]+?):?(?=[\s)'"*]|$)/.exec(row);
  return m !== null && !exists('.claude/scripts/' + m[1]);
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

// >>> refuted finding keys (issue #213) >>>
// The refuted record lists the keys of findings the /tk:upgrade audit killed
// (tier 1 RECEIPT FAILED, tier 2 REFUTED, tier 3 REFUTED 2/3 or 3/3) in this
// working copy, so the next audit does not report them again: a history line
// that C-11 flags and a skeptic refutes was otherwise flagged, refuted and
// flagged again on every upgrade. Only a finding whose key digests the text it
// is about is remembered, a line or a seeded block (see keyMaker, digest and
// hashLines below): a changed line is a new finding and is reported, while a
// finding about a whole file (missing rows, the rules text, the lessons index)
// has a fixed key that would never change, so a kill recorded under it would
// hide that check for good; the stamp leaves such a key out and says so, and
// the audit never suppresses on one, whatever the record holds. A
// fix the owner declined is not a kill and is never written here, which is why
// a declined C-7, C-15 or C-16 finding still comes back as those conventions
// promise. Like the offered-rows record it lives in the git directory (`git
// rev-parse --git-path tk-refuted-findings.json`), never committed, so a fresh
// clone reports everything once more. Only --stamp writes it, from the file
// --refuted names (one key per line); the audit reads it, says how many
// findings it suppressed, and treats a record it cannot read as empty, saying
// so once. The block is written beside the offered-rows one rather than
// folded into it because that block must stay byte-identical to its copy in
// setup-project.js.
//
// Shape (version 1): { "version": 1, "refuted": ["C-11:CLAUDE.md:0123456789ab", ...] },
// sorted, each key once.
const REFUTED_FILE = 'tk-refuted-findings.json';
const REFUTED_VERSION = 1;
// A key the record may hold: its last segment (before keyMaker's #n suffix for
// a repeat) is a hex digest of the text the finding is about, a line (digest,
// twelve characters) or a seeded block (hashLines, HASH_LENGTH). A whole-file
// key ends in a fixed word instead (missing-ask-rows, rules-text, long-bullets).
function isContentKey(key) {
  return /:[0-9a-f]{12,64}(#\d+)?$/.test(String(key));
}
// The record's absolute path for the working copy at `dir`, or null outside a
// git repository (or when git cannot be run).
function refutedRecordPath(dir) {
  let out;
  try { out = execProgram('git', ['rev-parse', '--git-path', REFUTED_FILE], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { return null; }
  const printed = out.replace(/\r?\n$/, '');
  return printed === '' ? null : path.resolve(dir, printed);
}
// { status: 'absent' | 'unreadable' | 'ok', keys }: a Set of the recorded
// keys, empty unless the status is 'ok'.
function readRefutedKeys(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { return { status: e && e.code === 'ENOENT' ? 'absent' : 'unreadable', keys: new Set() }; }
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  const ok = data !== null && typeof data === 'object' && !Array.isArray(data) && data.version === REFUTED_VERSION
    && Array.isArray(data.refuted) && data.refuted.every(k => typeof k === 'string');
  return ok ? { status: 'ok', keys: new Set(data.refuted) } : { status: 'unreadable', keys: new Set() };
}
// Writes the record listing `keys` (sorted, each once) through a temporary
// file renamed over the record. True when written.
function writeRefutedKeys(file, keys) {
  const refuted = [...new Set(keys)].filter(k => typeof k === 'string' && k !== '').sort();
  const tmp = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify({ version: REFUTED_VERSION, refuted }, null, 2) + '\n');
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* nothing left to clean */ }
    return false;
  }
}
// The keys in a --refuted file: one per line, blanks dropped, a byte order
// mark and CRLF endings tolerated. Null when the file cannot be read.
function readRefutedFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
  return text.replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l !== '');
}
// The end of a clean /tk:upgrade, after --stamp recorded the version: the
// killed keys join the record. Nothing is written for an empty list.
function recordRefutedKeys(project, keys) {
  if (!keys.length) return;
  const content = keys.filter(isContentKey);
  const whole = keys.length - content.length;
  if (whole) console.error('upgrade-audit: left ' + whole + ' refuted finding key' + (whole === 1 ? '' : 's') + ' out of the refuted record: ' + (whole === 1 ? 'it names' : 'each names') + ' a whole file rather than the text it is about, so that finding returns on the next audit');
  if (!content.length) return;
  keys = content;
  const file = refutedRecordPath(project);
  if (file === null) {
    console.error('upgrade-audit: not a git repository, so the ' + keys.length + ' refuted finding key' + (keys.length === 1 ? ' is' : 's are') + ' not recorded: the next audit reports ' + (keys.length === 1 ? 'it' : 'them') + ' again');
    return;
  }
  const record = readRefutedKeys(file);
  const known = record.status === 'ok' ? record.keys : new Set();
  const fresh = keys.filter(k => !known.has(k));
  if (!fresh.length) { console.error('upgrade-audit: every refuted finding key was already in the refuted record'); return; }
  if (!writeRefutedKeys(file, [...known, ...fresh])) {
    console.error('upgrade-audit: could not write the refuted record, so the next audit reports the ' + fresh.length + ' refuted finding' + (fresh.length === 1 ? '' : 's') + ' again');
    return;
  }
  console.error('upgrade-audit: recorded ' + fresh.length + ' refuted finding key' + (fresh.length === 1 ? '' : 's') + ' in the refuted record, so the next audit skips ' + (fresh.length === 1 ? 'it while its line stays' : 'them while their lines stay') + ' unchanged');
}
// <<< refuted finding keys <<<
// The project script a permission row runs, as a plain project-relative path
// under .claude/scripts/, or null. The relative form is the extraction
// deadPermission uses (the same regex, copied from setup-project.js;
// scripts/test-upgrade-audit.js fails when the copies drift), and the absolute
// form ends the name the same way. An absolute path counts only inside this
// project root. The root is found in the row as a literal, as this script knows
// it and as its real path, quoted or not (issue #183): a path read as a token
// ended at its first blank, so a project folder with a space in its name never
// parsed. A row naming the root through another spelling (a symlinked temp or
// home folder with no blank in it) still counts when its real path is inside
// the root, so a row naming a script in some other checkout never qualifies.
const ROW_SCRIPT_REL = /(?:^|[\s(])\.claude\/scripts\/([^\s)'"*]+?):?(?=[\s)'"*]|$)/;
const ROW_SCRIPT_ABS = /(?:^|[\s(])(\/[^\s)'"*]*\/\.claude\/scripts\/[^\s)'"*]+?):?(?=[\s)'"*]|$)/;
const ROW_SCRIPT_NAME = /^([^\s)'"*]+?):?(?=[\s)'"*]|$)/;
function rowScriptRel(row, project) {
  const m = ROW_SCRIPT_REL.exec(row);
  if (m) { const rel = '.claude/scripts/' + m[1]; return safeRel(rel) ? rel : null; }
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return null; } };
  for (const root of [...new Set([project, real(project)])]) {
    if (!root) continue;
    const lead = root.replace(/\/+$/, '') + '/.claude/scripts/';
    for (let at = row.indexOf(lead); at !== -1; at = row.indexOf(lead, at + 1)) {
      // The root starts a word of the row: the row's start, a blank, `(`, `=`, a
      // quote, or the extra slash of a `//` rule form right after one of those.
      const boundary = (k) => k < 0 || /[\s("'=]/.test(row[k]);
      if (!(boundary(at - 1) || (row[at - 1] === '/' && boundary(at - 2)))) continue;
      const name = ROW_SCRIPT_NAME.exec(row.slice(at + lead.length));
      const rel = name ? '.claude/scripts/' + name[1] : null;
      if (rel !== null && safeRel(rel)) return rel;
    }
  }
  const a = ROW_SCRIPT_ABS.exec(row);
  if (!a) return null;
  const written = path.resolve(a[1]);
  for (const [root, abs] of [[project, written], [real(project), written], [real(project), real(written)]]) {
    if (!root || !abs) continue;
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (rel.startsWith('.claude/scripts/') && safeRel(rel)) return rel;
  }
  return null;
}
// Does a permission row name an absolute path? A token that starts at the
// filesystem root (`/home/...`, or Claude Code's `//home/...` rule form) or at a
// Windows drive (`C:\`, `C:/`). Used only to count such rows, never to echo one.
const ABSOLUTE_IN_ROW = /(?:^|[\s(='"])(?:\/+[^\s)'"*]|[A-Za-z]:[\\/])/;
function isFile(abs) { try { return fs.statSync(abs).isFile(); } catch (e) { return false; } }
// Single-quote a string for a POSIX shell, so a receipt can name rows verbatim.
function shq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
// A project-relative path from a record the project controls (the migration
// file): plain path characters only, no absolute path, no `..` segment. Anything
// else is skipped rather than echoed into a finding.
function safeRel(p) {
  return typeof p === 'string' && p.length <= 400 && /^[A-Za-z0-9._@+-]+(\/[A-Za-z0-9._@+-]+)*$/.test(p) && !p.split('/').includes('..');
}
// The same path with Windows separators turned into forward slashes, when the
// result is safe: setup-project.js records paths with path.relative, which
// writes backslashes on native Windows. Normalizing first keeps the checks
// that matter (a leading slash, a drive letter's colon, a `..` segment all still
// fail safeRel). Null for anything unsafe.
function safeRelPath(p) {
  if (typeof p !== 'string') return null;
  const n = p.replace(/\\/g, '/');
  return safeRel(n) ? n : null;
}

// The version helpers, copied function for function from the block in
// session-start.js (issue #174) so this script runs on its own;
// scripts/test-upgrade-audit.js fails when these copies drift from that block.
// A version read from the project is only ever used in one fixed, harmless
// shape, and a value of any other shape is never compared and never echoed.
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

// ---- release notes and the adoption record (issue #257) -----------------------------
// The conventions follow what changed in the toolkit's own files; the release
// notes say everything a release changed. The notes are the plugin's
// CHANGELOG.md: the repository's released blocks from v6.0.0 up to the plugin's
// version, newest first, as the build writes them. An entry is a top-level
// bullet of a version block, in any section, with every line nested under it,
// numbered in order within its version as `<version>#<n>`; a block with no
// bullets is one entry, its text.
const NOTES_FILE = 'CHANGELOG.md';
const NOTES_HEADING = /^## v(\d+\.\d+\.\d+)\b/;
const ADOPTION_REL = '.claude/toolkit/adoption.md';
const ADOPTION_HEADER = '# Adoption record\n\nWhat each `/tk:upgrade` read in the toolkit\'s release notes and decided for this project: one section per upgrade, one row per release-note entry in its range. The upgrade\'s stamp writes this file; no stage reads it as instructions.\n';
// A row of the --adoption file: `<id> no action: <why>` or `<id> raised: <what> Decision: <choice>`.
const ADOPTION_ROW = /^(\S+) (no action|raised): (.+)$/;
// How many missing entries a refused stamp names one by one before it counts the rest.
const MISSING_SHOWN = 20;
// Every entry the plugin ships, oldest first, or null when it ships no notes file.
function releaseEntries(pluginRoot) {
  const text = readText(path.join(pluginRoot, NOTES_FILE));
  if (text === null) return null;
  const lines = text.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = NOTES_HEADING.exec(lines[i]);
    if (!m) continue;
    let end = i + 1;
    while (end < lines.length && !/^## /.test(lines[end])) end++;
    blocks.push({ version: m[1], entries: blockEntries(m[1], lines.slice(i + 1, end)) });
    i = end - 1;
  }
  return blocks.sort((a, b) => compareVersions(a.version, b.version)).flatMap(b => b.entries);
}
// One version block's entries, from the lines under its heading.
function blockEntries(version, body) {
  const out = [];
  let section = null;
  let cur = null;
  const close = () => {
    if (!cur) return;
    while (cur.lines.length && !cur.lines[cur.lines.length - 1].trim()) cur.lines.pop();
    out.push({ id: version + '#' + (out.length + 1), version, section: cur.section, text: cur.lines.join('\n') });
    cur = null;
  };
  for (const line of body) {
    const h = /^###\s+(.+?)\s*$/.exec(line);
    if (h) { close(); section = h[1]; continue; }
    if (/^[-*]\s+\S/.test(line)) { close(); cur = { section, lines: [line] }; continue; }
    // A blank line, or one indented under the bullet, stays with it; any other line ends it.
    if (cur && (!line.trim() || /^\s+\S/.test(line))) { cur.lines.push(line); continue; }
    close();
  }
  close();
  const text = body.join('\n').trim();
  return out.length || !text ? out : [{ id: version + '#1', version, section: null, text }];
}
// The read's range, the audit's own: the entries after the start (the recorded
// version, or --from) up to the plugin's. A start that is missing or unusable,
// or older than the oldest block the plugin ships, cannot say which entries the
// project has read, so every shipped entry applies and `note` says why. `from`
// is the start as the record's heading names it: the version, or `unrecorded`,
// never an unusable value.
function notesRange(pluginRoot, fromVersion, toVersion) {
  const all = releaseEntries(pluginRoot);
  const from = fromVersion === null ? 'unrecorded' : fromVersion;
  if (all === null) return { shipped: false, from, to: toVersion, entries: [], note: 'this plugin ships no release notes (' + NOTES_FILE + ')' };
  const upTo = all.filter(e => compareVersions(e.version, toVersion) <= 0);
  const oldest = all.length ? all[0].version : null;
  if (fromVersion === null) return { shipped: true, from, to: toVersion, entries: upTo, note: 'no usable recorded version, so every entry the plugin ships applies' + (oldest ? ' (its notes start at v' + oldest + ')' : '') };
  if (oldest !== null && compareVersions(fromVersion, oldest) < 0) return { shipped: true, from, to: toVersion, entries: upTo, note: 'the start ' + fromVersion + ' is older than the oldest release notes the plugin ships (v' + oldest + '), so every entry the plugin ships applies' };
  return { shipped: true, from, to: toVersion, entries: upTo.filter(e => compareVersions(e.version, fromVersion) > 0) };
}
// --release-notes: the range and its entries as one JSON object on stdout, a
// one-line count on stderr. Nothing is written.
function printReleaseNotes(range) {
  const out = { from: range.from, to: range.to, entries: range.entries.map(e => ({ id: e.id, section: e.section, text: e.text })) };
  if (range.note) out.note = range.note;
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  console.error('upgrade-audit: ' + range.entries.length + ' release-note ' + (range.entries.length === 1 ? 'entry' : 'entries') + ' from ' + range.from + ' to ' + range.to + (range.note ? '; ' + range.note : ''));
}
// The stamp's check of the session's rows against the range, made before
// anything is written: `problems`, each one line naming its row or entry, and
// the record section to append (rows in entry order), or a note saying why no
// rows are needed (no notes shipped, no entries in the range, or the record
// already holds this range's section, a rerun).
function adoptionCheck(P, range, rowsText) {
  if (!range.shipped) return { problems: [], section: null, note: range.note + ', so the stamp records no adoption rows' };
  if (!range.entries.length) return { problems: [], section: null, note: 'no release-note entries from ' + range.from + ' to ' + range.to + ', so no adoption rows are needed' };
  const heading = '## ' + range.from + ' -> ' + range.to + ' (';
  const record = readText(P(ADOPTION_REL));
  if (record !== null && record.split(/\r?\n/).some(l => l.startsWith(heading))) return { problems: [], section: null, note: ADOPTION_REL + ' already holds the section for ' + range.from + ' -> ' + range.to + ', so no adoption rows are needed' };
  const { problems, rowOf } = checkRows(rowsText, range.entries, 'adoption', 'this range (' + range.from + ' -> ' + range.to + ')');
  const section = heading + new Date().toISOString().slice(0, 10) + ')\n\n' + range.entries.map(e => '- ' + rowOf.get(e.id)).join('\n') + '\n';
  return { problems, section, rows: range.entries.length, note: null };
}
// One rows file against the entries it must cover: a problem line per row that
// is malformed, names an entry outside `entries`, repeats one, or raises one
// with no decision, and per entry with no row. `kind` names the rows in each
// line (`adoption` for the normal read, `earlier` for the earlier read), and
// `rangeText` says which range an outside id missed.
function checkRows(rowsText, entries, kind, rangeText) {
  const ids = new Set(entries.map(e => e.id));
  const rowOf = new Map();
  const problems = [];
  rowsText.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const n = i + 1;
    const m = ADOPTION_ROW.exec(line);
    if (!m) { problems.push(kind + ' row ' + n + ' is not "<id> no action: <why>" or "<id> raised: <what> Decision: <choice>": ' + line.slice(0, 120)); return; }
    if (!ids.has(m[1])) { problems.push(kind + ' row ' + n + ' names ' + m[1].slice(0, 40) + ', which is not an entry in ' + rangeText); return; }
    if (rowOf.has(m[1])) { problems.push(kind + ' row ' + n + ' repeats ' + m[1]); return; }
    if (m[2] === 'raised' && !/ Decision: \S/.test(m[3])) problems.push(kind + ' row ' + n + ' raises ' + m[1] + ' with no " Decision: <choice>"');
    rowOf.set(m[1], line);
  });
  const missing = entries.filter(e => !rowOf.has(e.id)).map(e => e.id);
  for (const id of missing.slice(0, MISSING_SHOWN)) problems.push('no ' + kind + ' row for ' + id);
  if (missing.length > MISSING_SHOWN) problems.push('and ' + (missing.length - MISSING_SHOWN) + ' more entries with no ' + kind + ' row');
  return { problems, rowOf };
}

// ---- the earlier read (issue #286) ---------------------------------------------------
// The release read arrived in 8.0.6, so a project audited before it holds an
// adoption record that starts after the version the project began on, and
// nothing read the entries in between against it. The earlier range runs from
// that beginning to the start of the record's oldest section (or, with no
// section yet, to the start of this upgrade's own range). It is offered once:
// the stamp records the rows of a read, or a decline, as a section of its own
// whose heading ends `, earlier notes)` or `, earlier notes declined)`, and
// either one turns the offer off for good.
const EARLIER_HEADING = /^## (\S+) -> (\S+) \([^)]*, earlier notes( declined)?\)\s*$/;
const SECTION_HEADING = /^## (\S+) -> (\S+) \(/;
// The most bytes one read range of the earlier file holds, the size the
// lessons index is read in (session-init.js): a long Bash output shows only a
// 2 KB preview, so the file is read with the Read tool, range by range.
const EARLIER_RANGE_BYTES = 28500;

// The version this project began on: { version } (null when a migration
// recorded `unknown`), or { none: why }. A migration keeps its copy-install's
// version as previousVersion through every stamp; a fresh setup records none,
// so its start is the version the first committed state file names.
function startedAt(project, state) {
  if (state && typeof state === 'object' && typeof state.previousVersion === 'string' && state.previousVersion.trim() !== '') {
    return { version: validVersion(state.previousVersion) };
  }
  const log = git(['log', '--reverse', '--format=%H', '--', STATE_REL], project);
  const first = log ? log.split('\n')[0] : '';
  if (!/^[0-9a-f]{40,64}$/.test(first)) return { none: 'no record of the version this project began on: ' + STATE_REL + ' has no previousVersion and no committed history' };
  let firstState = null;
  // Both git calls run in the project folder, which main() takes from the
  // repository's top folder, so `./<path>` here and the path given to `git log`
  // above name the same file. A project kept below the top folder never gets
  // this far: main() stops there first (issue #291).
  try { firstState = JSON.parse(git(['show', first + ':./' + STATE_REL], project)); } catch (e) { firstState = null; }
  const version = referenceVersion(firstState);
  return version === null ? { none: 'the first committed ' + STATE_REL + ' records no usable version' } : { version };
}
// ---- run-once checks (issue #289) ----------------------------------------------------
// An entry marked `Runs: once` promises one run per project. The version range
// alone cannot keep that promise: a fresh setup records the project as audited
// at the running version, and a migration from a newer copy-install starts its
// range above the entry, so on a project that began at or after the entry's
// version the range never crosses it. The state file's `onceDone` list is the
// record of the entries a project has had; the stamp writes it.
const ONCE_KEY = 'onceDone';
// The ids the done record holds. It is read as data: anything that is not a
// convention id is dropped, so a crafted value is never printed or matched.
function onceDoneIds(state) {
  const list = state && typeof state === 'object' && Array.isArray(state[ONCE_KEY]) ? state[ONCE_KEY] : [];
  return list.filter(x => typeof x === 'string' && /^C-\d+$/.test(x));
}
const byConventionNumber = (a, b) => Number(a.slice(2)) - Number(b.slice(2));
// Which run-once entries a run lists. `skip` holds the ones the record says are
// done: they are never listed again, even when a lowered record makes the range
// cross them a second time. `owed` holds the ones the range does not reach
// (`afterFrom` is the range's own test) that the project never had: it began at
// or after their version, or it left no record of where it began, in which case
// each runs once more rather than never. A project that began before an entry
// and was audited past it crossed that entry in an earlier upgrade's range.
// `startedAt` is asked only when an entry needs it, since it runs git.
function onceSelection(all, state, project, afterFrom) {
  const done = new Set(onceDoneIds(state));
  const skip = new Set(all.filter(c => c.once && done.has(c.id)).map(c => c.id));
  let began = null;
  const owed = new Set();
  for (const c of all) {
    if (!c.once || skip.has(c.id) || afterFrom(c)) continue;
    if (began === null) began = startedAt(project, state);
    if (began.none !== undefined || (began.version !== null && compareVersions(c.since, began.version) <= 0)) owed.add(c.id);
  }
  return { skip, owed };
}

// The adoption record's sections: the normal ones (from, to) and the earlier
// read's, when one is recorded.
function adoptionSections(P) {
  const text = readText(P(ADOPTION_REL));
  const out = { sections: [], earlier: null };
  if (text === null) return out;
  for (const line of text.split(/\r?\n/)) {
    const e = EARLIER_HEADING.exec(line);
    if (e) { if (!out.earlier) out.earlier = { from: e[1], to: e[2], declined: !!e[3] }; continue; }
    const m = SECTION_HEADING.exec(line);
    if (m) out.sections.push({ from: m[1], to: m[2] });
  }
  return out;
}
// The earlier range: { applies: true, from, to, entries, note? }, or
// { applies: false, recorded?, note } saying why nothing is offered.
// `normalStart` is this upgrade's own start (null when unrecorded).
function earlierRange(P, project, pluginRoot, state, normalStart) {
  const rec = adoptionSections(P);
  if (rec.earlier) return { applies: false, recorded: true, note: ADOPTION_REL + ' already holds the earlier read (' + rec.earlier.from + ' -> ' + rec.earlier.to + (rec.earlier.declined ? ', declined' : '') + '), so it is not offered again' };
  let end = normalStart;
  if (rec.sections.length) {
    if (rec.sections.some(s => s.from === 'unrecorded')) return { applies: false, note: 'the first read in ' + ADOPTION_REL + ' started unrecorded, so it already covered every shipped entry' };
    const froms = rec.sections.map(s => validVersion(s.from)).filter(v => v !== null).sort(compareVersions);
    end = froms.length ? froms[0] : null;
  }
  if (end === null) return { applies: false, note: (rec.sections.length ? ADOPTION_REL + ' names no usable start' : 'this upgrade\'s own read starts unrecorded') + ', so it covers every shipped entry already' };
  const start = startedAt(project, state);
  if (start.none) return { applies: false, note: start.none + ', so no earlier read is offered' };
  const all = releaseEntries(pluginRoot);
  if (all === null) return { applies: false, note: 'this plugin ships no release notes (' + NOTES_FILE + ')' };
  const from = start.version === null ? 'unknown' : start.version;
  const entries = all.filter(e => compareVersions(e.version, end) <= 0 && (start.version === null || compareVersions(e.version, start.version) > 0));
  if (!entries.length) return { applies: false, note: 'no release-note entries from ' + from + ' to ' + end + ', so nothing earlier went unread' };
  const oldest = all[0].version;
  const note = start.version === null ? 'the version this project migrated from is recorded as unknown, so every entry up to ' + end + ' applies'
    : compareVersions(start.version, oldest) < 0 ? 'the start ' + start.version + ' is older than the oldest release notes the plugin ships (v' + oldest + '), so every entry from v' + oldest + ' applies' : null;
  return { applies: true, from, to: end, entries, note };
}
// The earlier file: one block per entry (`## <id>`, its section in brackets,
// a blank line, its text), and the line ranges that read it, each at most
// EARLIER_RANGE_BYTES and each after the first starting at a block.
function earlierFile(range) {
  const lines = ['# Earlier release notes: ' + range.from + ' -> ' + range.to, '',
    range.entries.length + ' release-note entries the adoption record never read against this project, oldest first. Each starts with a `## <id>` line, its section in brackets when it has one.', ''];
  const blocks = [];
  for (const e of range.entries) {
    const start = lines.length + 1;
    lines.push('## ' + e.id + (e.section ? ' (' + e.section + ')' : ''), '');
    for (const l of e.text.split('\n')) lines.push(l);
    lines.push('');
    blocks.push({ start, end: lines.length });
  }
  lines.pop();
  const bytes = (a, b) => lines.slice(a - 1, b).reduce((s, l) => s + Buffer.byteLength(l) + 1, 0);
  const ranges = [];
  let from = 1;
  let prevEnd = null;
  for (const b of blocks) {
    if (prevEnd !== null && bytes(from, Math.min(b.end, lines.length)) > EARLIER_RANGE_BYTES) { ranges.push({ from, to: prevEnd }); from = b.start; }
    prevEnd = Math.min(b.end, lines.length);
  }
  ranges.push({ from, to: lines.length });
  return { text: lines.join('\n') + '\n', ranges };
}
// --release-notes --earlier --out <file>: one JSON object on stdout, and the
// file written only when the read is offered.
function printEarlier(range, out) {
  if (!range.applies) {
    process.stdout.write(JSON.stringify({ offer: false, note: range.note }, null, 2) + '\n');
    console.error('upgrade-audit: no earlier read to offer: ' + range.note);
    return;
  }
  const file = path.resolve(out);
  const built = earlierFile(range);
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, built.text); } catch (e) { console.error('upgrade-audit: the --out file could not be written: ' + out); process.exit(1); }
  const json = { offer: true, from: range.from, to: range.to, count: range.entries.length, file, ranges: built.ranges };
  if (range.note) json.note = range.note;
  process.stdout.write(JSON.stringify(json, null, 2) + '\n');
  console.error('upgrade-audit: ' + range.entries.length + ' earlier release-note ' + (range.entries.length === 1 ? 'entry' : 'entries') + ' from ' + range.from + ' to ' + range.to + ' never read; written to ' + file + ' in ' + built.ranges.length + ' read range' + (built.ranges.length === 1 ? '' : 's'));
}
// The stamp's check of the earlier answer, made before anything is written:
// { problems, section, note }. Neither flag while the read applies is refused;
// a flag where no read applies is refused, unless the read is already recorded
// (a rerun), where it is ignored with a note.
function earlierCheck(range, earlierRowsText, declined) {
  const given = earlierRowsText !== null || declined;
  const flag = declined ? '--earlier-declined' : '--earlier-adoption';
  if (!range.applies) {
    if (!given) return { problems: [], section: null, note: null };
    if (range.recorded) return { problems: [], section: null, note: range.note.replace(/, so it is not offered again$/, '') + ', so ' + flag + ' is not needed' };
    return { problems: ['no earlier read applies here (' + range.note + '), so ' + flag + ' has nothing to record'], section: null, note: null };
  }
  if (!given) return { problems: ['an earlier read applies: ' + range.entries.length + ' release-note entries from ' + range.from + ' to ' + range.to + ' were never read against this project; give the stamp --earlier-adoption <rows file> after reading them, or --earlier-declined after a no'], section: null, note: null };
  const heading = '## ' + range.from + ' -> ' + range.to + ' (' + new Date().toISOString().slice(0, 10) + ', earlier notes';
  if (declined) return { problems: [], section: heading + ' declined)\n\n- declined: not read, on the owner\'s answer\n', note: 'recorded the decline of the earlier read (' + range.from + ' -> ' + range.to + ')' };
  const { problems, rowOf } = checkRows(earlierRowsText, range.entries, 'earlier', 'the earlier range (' + range.from + ' -> ' + range.to + ')');
  return { problems, section: heading + ')\n\n' + range.entries.map(e => '- ' + rowOf.get(e.id)).join('\n') + '\n', note: 'recorded ' + range.entries.length + ' earlier row' + (range.entries.length === 1 ? '' : 's') };
}
// Appends one section to the adoption record, creating it with its header when absent.
function writeAdoption(P, section) {
  const file = P(ADOPTION_REL);
  const old = readText(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, (old === null ? ADOPTION_HEADER : old.replace(/\s*$/, '\n')) + '\n' + section);
}

// --stamp [--adoption <file>] [--refuted <file>]: the adoption file holds the
// session's rows for the release read (see adoptionCheck); the refuted file
// names the keys of the findings this run's audit killed, one per line, and the
// stamp records them in the refuted record (see recordRefutedKeys). Both are
// read before anything is written, so a path that cannot be read stops the run
// with the state file untouched.
const USAGE = 'usage: node upgrade-audit.js [--project <dir>] [--plugin-root <dir>] [--conventions <file>] [--from <version>] [--stamp [--adoption <file>] [--earlier-adoption <file> | --earlier-declined] [--refuted <file>]]\n'
  + '       node upgrade-audit.js [--project <dir>] [--plugin-root <dir>] [--from <version>] --release-notes [--earlier --out <file>]\n'
  + '       node upgrade-audit.js [--project <dir>] [--from <version>] --receipt <id> [--release <version>]\n'
  + '       node upgrade-audit.js [--project <dir>] --rollback-to <x.y.z>';

function parseArgs(argv) {
  const o = { project: '', pluginRoot: '', conventions: '', from: '', stamp: false, refuted: null, rollbackTo: null, receipt: null, release: null, releaseNotes: false, adoption: null, earlier: false, out: null, earlierAdoption: null, earlierDeclined: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') o.project = argv[++i];
    else if (a === '--plugin-root') o.pluginRoot = argv[++i];
    else if (a === '--conventions') o.conventions = argv[++i];
    else if (a === '--from') o.from = argv[++i];
    else if (a === '--stamp') o.stamp = true;
    else if (a === '--refuted') o.refuted = argv[++i] === undefined ? '' : argv[i];
    else if (a === '--rollback-to') o.rollbackTo = argv[++i] === undefined ? '' : argv[i];
    else if (a === '--receipt') o.receipt = argv[++i] === undefined ? '' : argv[i];
    else if (a === '--release') o.release = argv[++i] === undefined ? '' : argv[i];
    else if (a === '--release-notes') o.releaseNotes = true;
    else if (a === '--adoption') o.adoption = argv[++i] === undefined ? '' : argv[i];
    else if (a === '--earlier') o.earlier = true;
    else if (a === '--out') o.out = argv[++i] === undefined ? '' : argv[i];
    else if (a === '--earlier-adoption') o.earlierAdoption = argv[++i] === undefined ? '' : argv[i];
    else if (a === '--earlier-declined') o.earlierDeclined = true;
    else if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
    else { console.error('upgrade-audit: unknown argument ' + a + '\n' + USAGE); process.exit(1); }
  }
  if (o.rollbackTo !== null && o.stamp) { console.error('upgrade-audit: --rollback-to lowers the record and --stamp raises it; run one of them\n' + USAGE); process.exit(1); }
  if (o.refuted !== null && !o.stamp) { console.error('upgrade-audit: --refuted names the keys the audit killed for --stamp to record; run it with --stamp\n' + USAGE); process.exit(1); }
  if (o.refuted === '') { console.error('upgrade-audit: --refuted takes the path of a file with one finding key per line\n' + USAGE); process.exit(1); }
  if (o.receipt !== null && (o.stamp || o.rollbackTo !== null)) { console.error('upgrade-audit: --receipt reruns one finding\'s check and writes nothing, so it does not run with ' + (o.stamp ? '--stamp' : '--rollback-to') + '\n' + USAGE); process.exit(1); }
  if (o.receipt !== null && !RECEIPT_ID.test(o.receipt)) { console.error('upgrade-audit: --receipt takes the 16-character ID a call-back receipt names\n' + USAGE); process.exit(1); }
  if (o.release !== null && o.receipt === null) { console.error('upgrade-audit: --release names the release that wrote a call-back receipt; run it with --receipt\n' + USAGE); process.exit(1); }
  if (o.release !== null && validVersion(o.release) === null) { console.error('upgrade-audit: --release takes a version such as 7.6.5\n' + USAGE); process.exit(1); }
  if (o.adoption !== null && !o.stamp) { console.error('upgrade-audit: --adoption names the rows file of the release read for --stamp to record; run it with --stamp\n' + USAGE); process.exit(1); }
  if (o.adoption === '') { console.error('upgrade-audit: --adoption takes the path of the rows file, one row per release-note entry\n' + USAGE); process.exit(1); }
  if (o.releaseNotes && (o.stamp || o.receipt !== null || o.rollbackTo !== null)) { console.error('upgrade-audit: --release-notes prints the entries to read and writes nothing, so it does not run with ' + (o.stamp ? '--stamp' : o.receipt !== null ? '--receipt' : '--rollback-to') + '\n' + USAGE); process.exit(1); }
  // The earlier read (issue #286): --earlier and --out belong to --release-notes,
  // the two answer flags to --stamp, and only one answer is given.
  if (o.earlier && !o.releaseNotes) { console.error('upgrade-audit: --earlier reads the release notes before the adoption record starts; run it with --release-notes\n' + USAGE); process.exit(1); }
  if (o.out !== null && !o.earlier) { console.error('upgrade-audit: --out names the file --release-notes --earlier writes the earlier entries to; run it with --earlier\n' + USAGE); process.exit(1); }
  if (o.earlier && !o.out) { console.error('upgrade-audit: --release-notes --earlier writes the earlier entries to a file, so it takes --out <file>\n' + USAGE); process.exit(1); }
  if ((o.earlierAdoption !== null || o.earlierDeclined) && !o.stamp) { console.error('upgrade-audit: --earlier-adoption and --earlier-declined record the answer to the earlier read for --stamp; run them with --stamp\n' + USAGE); process.exit(1); }
  if (o.earlierAdoption !== null && o.earlierDeclined) { console.error('upgrade-audit: --earlier-adoption records a read and --earlier-declined a no; give one of them\n' + USAGE); process.exit(1); }
  if (o.earlierAdoption === '') { console.error('upgrade-audit: --earlier-adoption takes the path of the rows file, one row per earlier release-note entry\n' + USAGE); process.exit(1); }
  return o;
}
function git(args, cwd) {
  try { return execProgram('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return null; }
}
function readJson(abs, fallback) { try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { return fallback; } }
function readLines(abs) { try { return fs.readFileSync(abs, 'utf8').split(/\r?\n/); } catch (e) { return null; } }
function readText(abs) { try { return fs.readFileSync(abs, 'utf8'); } catch (e) { return null; } }
// The same two helpers setup-project.js has, for the copy-for-other-agents block.
const isJsonObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const readIfFile = (abs) => { try { return fs.statSync(abs).isFile() ? fs.readFileSync(abs) : null; } catch (e) { return null; } };

// The seeded rules file's stamp (C-7): the first line carrying
// `<!-- Toolkit version: X`, the match the stamp check has always read.
const RULES_STAMP = /<!-- Toolkit version: ([^ |]+)/;
// The replacement scripts/setup/bump-version.sh makes on a stamp (setup-project.js
// makes the same one when it seeds the file), applied here to the stamp line alone.
const RULES_STAMP_BUMP = /<!-- Toolkit version: [^|]+\|/;
const RULES_SEED = path.join('seed', 'rules-toolkit.md');
// The rules text as C-7 compares it (review fix R4): trailing blanks and a CR
// dropped from each line, the stamp line left out, blank lines at the end
// dropped. CRLF endings, a trailing space and an older stamp are no difference,
// and neither is the seed's own stamp, which can lag the plugin version. The
// receipt reads both files with RULES_BODY_AWK, which does the same steps in
// the same order, so the receipt's diff and this comparison always agree.
// The project section (issue #199): the seed ends at the first line that starts,
// after any blanks, with `<!-- Project section:`. That line and everything under
// it is the project's own text, so it is left out of both files; a file with no
// marker compares whole. The blank lines left above the marker are dropped by the
// trailing-blank rule, in the JS and in the awk alike.
const RULES_PROJECT_MARKER = /^[ \t]*<!-- Project section:/;
function rulesBody(text) {
  let lines = String(text).split('\n');
  const at = lines.findIndex(l => RULES_STAMP.test(l));
  if (at >= 0) lines.splice(at, 1);
  const cut = lines.findIndex(l => RULES_PROJECT_MARKER.test(l));
  if (cut >= 0) lines = lines.slice(0, cut);
  const out = lines.map(l => l.replace(/[ \t\r]+$/, ''));
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
const RULES_BODY_AWK = '!s && /<!-- Toolkit version: [^ |]+/ { s = 1; next } /^[ \\t]*<!-- Project section:/ { exit } { sub(/[ \\t\\r]+$/, "") } $0 == "" { b++; next } { for (; b > 0; b--) print ""; print }';
function rulesMatchSeed(text, seedText) { return rulesBody(text) === rulesBody(seedText); }
// The stamp half of --stamp for the rules file: when its text is the shipped
// seed's and its stamp is older than the plugin, rewrite only the version in
// the stamp line. The file is read and written as latin1, so every other byte
// (CRLF endings, a byte order mark, any non-ASCII text) goes back exactly as it
// was. A missing file, no seed, an unusable, equal or newer stamp, or text that
// differs leaves the file alone, so a rerun is a no-op.
function restampRules(P, pluginRoot, toVersion) {
  const abs = P(SEED_RULES);
  if (!isFile(abs)) return;
  const seedText = readText(path.join(pluginRoot, RULES_SEED));
  const text = readText(abs);
  if (seedText === null || text === null) return;
  const m = RULES_STAMP.exec(text);
  const stamped = m ? validVersion(m[1]) : null;
  if (stamped === null || compareVersions(stamped, toVersion) >= 0 || !rulesMatchSeed(text, seedText)) return;
  const lines = fs.readFileSync(abs, 'latin1').split('\n');
  const at = lines.findIndex(l => RULES_STAMP.test(l));
  const line = at < 0 ? '' : lines[at].replace(RULES_STAMP_BUMP, '<!-- Toolkit version: ' + toVersion + ' |');
  if (at < 0 || line === lines[at]) return;
  lines[at] = line;
  try { fs.writeFileSync(abs, lines.join('\n'), 'latin1'); } catch (e) {
    console.error('upgrade-audit: could not restamp ' + SEED_RULES + ' (' + (e.code || 'write failed') + ')');
    process.exitCode = 1;
    return;
  }
  console.error('upgrade-audit: restamped ' + SEED_RULES + ' from ' + stamped + ' to ' + toVersion + ': its text matches the shipped seed');
}

function parseConventions(text) {
  const out = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const h = /^###\s+(C-\d+):\s*(.+?)\s*$/.exec(raw);
    if (h) { cur = { id: h[1], title: h[2], since: '0.0.0', always: false, once: false, scope: 'prompt-files', detector: 'regex', severity: 'warn', patterns: [], fix: '' }; out.push(cur); continue; }
    if (!cur) continue;
    const b = /^-\s+\*\*([A-Za-z ]+):\*\*\s*(.*)$/.exec(raw);
    if (!b) continue;
    const key = b[1].toLowerCase().trim(); const val = b[2].trim();
    if (key === 'since') cur.since = val;
    // `Runs: every upgrade` exempts a convention from the range filter: a check
    // that must hold after every update, whatever version the project came from.
    // `Runs: once` marks a check that promises one run per project (issue #289):
    // it is also listed when the project began at or after its version and the
    // state file's done record does not hold it (see onceSelection).
    else if (key === 'runs') { cur.always = /^every upgrade\b/i.test(val); cur.once = /^once\b/i.test(val); }
    else if (key === 'scope') cur.scope = val;
    else if (key === 'detector') cur.detector = val;
    // `Severity` is what a regex detector's findings carry: warn (the default)
    // or suggest; main() refuses any other value.
    else if (key === 'severity') cur.severity = val;
    else if (key === 'looks behind') { const m = /`(.+)`/.exec(val); if (m) cur.patterns.push(m[1]); }
    else if (key === 'fix') cur.fix = val;
  }
  return out;
}

// Does a folder hold any file, node_modules folders aside?
function hasFilesUnder(dir) {
  let names; try { names = fs.readdirSync(dir); } catch (e) { return false; }
  return names.some(name => {
    if (name === 'node_modules') return false;
    const abs = path.join(dir, name);
    let st; try { st = fs.statSync(abs); } catch (e) { return false; }
    return st.isDirectory() ? hasFilesUnder(abs) : true;
  });
}

function walkFiles(dir, rel, out) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const r = rel + '/' + name;
    if (name === 'node_modules' || name.startsWith('.toolkit-')) continue;
    if (fs.statSync(abs).isDirectory()) walkFiles(abs, r, out); else out.push(r);
  }
  return out;
}

// The command, skill and agent names under a root laid out like the plugin
// (commands/*.md, skills/<name>/SKILL.md, agents/*.md): each file or folder
// name, plus a frontmatter `name:` when it differs. Used on the plugin root for
// the names a project must scope with tk:, and on the project's .claude/ for
// the names the project owns itself (never flagged: they are its own pieces).
function frontmatterName(abs) {
  let text; try { text = fs.readFileSync(abs, 'utf8'); } catch (e) { return null; }
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const m = fm && /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(fm[1]);
  return m ? m[1] : null;
}
function piecesUnder(root) {
  const names = new Set();
  const list = (dir) => { try { return fs.readdirSync(dir).sort(); } catch (e) { return []; } };
  for (const n of list(path.join(root, 'commands'))) if (n.endsWith('.md')) names.add(n.slice(0, -3));
  for (const n of list(path.join(root, 'agents'))) if (n.endsWith('.md')) { names.add(n.slice(0, -3)); names.add(frontmatterName(path.join(root, 'agents', n))); }
  for (const d of list(path.join(root, 'skills'))) {
    const skill = path.join(root, 'skills', d, 'SKILL.md');
    if (d !== 'shared' && fs.existsSync(skill)) { names.add(d); names.add(frontmatterName(skill)); }
  }
  return [...names].filter(n => typeof n === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(n));
}

// Unscoped toolkit names on one line (C-11). URLs are blanked first, so a path
// segment of a link is never a mention. A slash mention needs a boundary before
// the slash (not a word character, dot, slash, colon, tilde, dash, backslash,
// @, $, brace, closing bracket or paren, %, #, =, &, ?, +, * or <, so file
// paths, globs, variables, closing tags such as </document> and `and/or` prose
// stay out) and after the name (not a word character, dash or slash, and not a
// dot that starts a file extension). A scoped `/tk:review` never matches: the
// name there follows a colon.
const URL_RE = /\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s<>"'`]*|\bwww\.[^\s<>"'`]*/g;
// The text just before a slash that makes `/<name>` a root-relative path, not
// a mention: a markdown link target `](` or reference definition `[x]: `, an
// attribute value (`href="`, `src='`, `to=`), a CSS `url(`, an HTTP route
// after its method (`GET /index`), or a directory after a shell command that
// takes one (`cd /worktree`). A mention in prose, a code span or parentheses
// such as "(run /review)" keeps its match.
const PATH_BEFORE_SLASH = /(?:\]\(\s*<?|^\s*\[[^\]]+\]:\s*<?|=\s*["']?|\burl\(\s*["']?|\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+|(?:^|[\s;&|`(])(?:cd|pushd|ls|cat|mkdir|rm|rmdir|cp|mv|touch)(?:\s+-[A-Za-z-]+)*\s+)$/;
function unscopedMatchers(names) {
  const alt = names.slice().sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return [
    { re: new RegExp('\\bSkill\\(\\s*["\'`]?(' + alt + ')(?![\\w-])', 'g'), grep: (m) => m[0], show: (m) => 'Skill(' + m[1] + ')' },
    { re: new RegExp('\\bsubagent_type\\s*[=:]\\s*["\'`]?(' + alt + ')(?![\\w-])', 'g'), grep: (m) => m[0], show: (m) => 'subagent_type=' + m[1] },
    { re: new RegExp('(^|[^\\w./:~\\\\@$})\\]%#=&?+*<-])\\/(' + alt + ')(?![\\w/-]|\\.\\w)', 'g'), grep: (m) => '/' + m[2], show: (m) => '/' + m[2],
      path: (text, m) => PATH_BEFORE_SLASH.test(text.slice(0, m.index + m[1].length)) },
  ];
}
// History, not instructions (C-11, issue #187): a line that records past work
// names a command as it was typed then, and scoping it rewrites the record. A
// lessons file is history as a whole; elsewhere a line is history when, after
// any list marker and optional bold, it starts with an ISO date or a version.
// A heading does not exempt the lines under it, so a live instruction under
// "## Setup (2026-09-12)" is still flagged.
const HISTORY_FILES = new Set(['LESSONS.md', 'LESSONS-detail.md']);
const HISTORY_LINE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?(?:\d{4}-\d{2}-\d{2}|v\d+\.\d+\.\d+)(?![\w.-])/;
// Each hit as { grep, show }: the exact text on the line (the receipt's fixed
// string) and the name as a reader would write it.
function unscopedTokens(line, matchers) {
  const text = line.replace(URL_RE, (u) => ' '.repeat(u.length));
  const tokens = [];
  for (const { re, grep, show, path: isPath } of matchers) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (isPath && isPath(text, m)) continue;
      const t = { grep: grep(m), show: show(m) };
      if (!tokens.some(x => x.grep === t.grep)) tokens.push(t);
    }
  }
  return tokens;
}

// One .gitignore line as a rule: whether it is a negation (`!`), and its
// matcher for one path level. Null for a comment or a blank. The pattern rule
// is the one gitignoreLineMatches in scripts/build-plugin.js uses on the seed:
// a trailing slash matches directories only; a pattern with an inner slash is
// anchored to the root, any other pattern matches a name at any depth; `**`,
// `*`, `?` glob.
function gitignoreRule(line) {
  let p = line.replace(/\s+$/, '');
  if (!p || p.startsWith('#')) return null;
  const negate = p.startsWith('!');
  if (negate) p = p.slice(1);
  if (!p) return null;
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.replace(/\/+$/, '');
  const anchored = p.includes('/');
  p = p.replace(/^\//, '');
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  const whole = new RegExp('^' + re + '$');
  // Level i is the path's first i segments; every level but the last is a directory.
  const matchesAt = (parts, i) => {
    if (dirOnly && i >= parts.length) return false;
    return whole.test(anchored ? parts.slice(0, i).join('/') : parts[i - 1]);
  };
  return { negate, matchesAt };
}
// The first level of `rel` a rule matches: 'dir' for a parent directory (so
// the whole folder is ignored), 'file' for the file itself, null for neither.
function gitignoreLevel(rule, rel) {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) if (rule.matchesAt(parts, i)) return i < parts.length ? 'dir' : 'file';
  return null;
}
// Does the whole .gitignore ignore `rel`, as git decides it? Directories are
// checked from the top: at each level the last matching line wins, a negation
// included, and once a parent directory is ignored nothing inside it can be
// re-included. So `.claude/.toolkit-*.json` followed by
// `!.claude/.toolkit-state.json` leaves the state file tracked, while
// `.claude/` followed by the same negation does not.
function gitignoreIgnores(lines, rel) {
  const rules = lines.map(gitignoreRule);
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) {
    let last = null;
    for (const rule of rules) if (rule !== null && rule.matchesAt(parts, i)) last = rule;
    if (last !== null && !last.negate) return true;
  }
  return false;
}

// Stale seeded lines (C-10): the project file, the shipped seed it came from,
// and which of its lines an older seed wrote that the current one does not.
// `fragment` is the text of a copy-install line an older seed wrote. `scripts`
// is the .gitattributes rule for .claude/scripts/: a migration keeps a
// project's own scripts there (C-8 treats their rows as live), and the rule
// keeps their line endings right, so it is stale only once the folder holds no
// files. Beside these, a line of any of the three files is stale when it names a
// toolkit .claude/ path the project does not have (see claudePathTokens), and in
// .gitignore (`comments`) the comment lines directly above a stale line belong
// to its finding, so no fix strands half of a comment.
const STALE_SEED_FILES = [
  { rel: '.gitattributes', seed: 'gitattributes', fragment: () => false, scripts: (l) => l.includes('.claude/scripts/') },
  { rel: '.gitignore', seed: 'gitignore', fragment: (l) => l.includes('.claude/.toolkit-manifest.json') || l.includes('Toolkit install manifest (auto-generated by setup') || l.includes('preserved by setup.sh'), harmful: stateFileIgnorers, comments: true },
  { rel: 'artifacts/README.md', seed: 'artifacts-README.md', fragment: (l) => l.includes('.claude/scripts/render-html.js') },
];
// The .claude/ paths a line names (C-10, issue #179): a token that starts
// `.claude/` (or `./.claude/`) right after a character no path continues
// through, so a home or plugin path such as
// `~/.claude/plugins/data/tk-llm-peer-review/current/scripts/render-html.js`,
// whose .claude follows a slash, is never one; and that ends on a character a
// file name ends with, so the period closing a sentence stays out. A caller
// compares each token with the toolkit's paths exactly, so a longer path such as
// `.claude/scripts/render-html.js.bak` is never taken for a toolkit file.
const CLAUDE_PATH_TOKEN = /(?<![\w.\/~$@%+-])(?:\.\/)?(\.claude\/[\w.@+\/-]*[\w@+-])/g;
function claudePathTokens(line) {
  const out = [];
  CLAUDE_PATH_TOKEN.lastIndex = 0;
  let m;
  while ((m = CLAUDE_PATH_TOKEN.exec(line)) !== null) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}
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
// The .gitignore lines that keep the state file out of git, by index, each with
// the level it matches ('dir' when it ignores the .claude folder itself, 'file'
// when it ignores the state file). None when the file as a whole leaves the
// state file tracked, for example through a later negation line.
function stateFileIgnorers(lines) {
  const out = new Map();
  if (!gitignoreIgnores(lines, STATE_REL)) return out;
  lines.forEach((line, i) => {
    const rule = gitignoreRule(line);
    const level = rule === null || rule.negate ? null : gitignoreLevel(rule, STATE_REL);
    if (level !== null) out.set(i, level);
  });
  return out;
}
// The shipped seed's line that replaces a stale one: the seed line opening with
// the same three words, else (issue #179) one closing with the same three words,
// which is how the seed reworded a line that named a copy-install path in its
// middle (`See .claude/rules/html-outputs.md for the full HTML output policy.`).
// None means the current seed dropped the line.
function seedReplacement(line, seedLines) {
  const words = (s) => s.trim().split(/\s+/);
  const head = (s) => words(s).slice(0, 3).join(' ');
  const tail = (s) => words(s).slice(-3).join(' ');
  const others = (seedLines || []).filter(s => s.trim() !== '' && s.trim() !== line.trim());
  return others.find(s => head(s) === head(line))
    || (words(line).length >= 3 ? others.find(s => words(s).length >= 3 && tail(s) === tail(line)) : null)
    || null;
}
// The seed's comment lines directly above its line reading `rule` (trimmed), in
// order, or null: what a stale comment block above that rule becomes.
function seedCommentsAbove(rule, seedLines) {
  const at = (seedLines || []).findIndex(s => s.trim() === rule.trim());
  let top = at;
  while (top > 0 && seedLines[top - 1].startsWith('#')) top--;
  return at > 0 && top < at ? seedLines.slice(top, at) : null;
}

// Lost project lines (C-10): files a 7.0.x migration replaced whole (it removed
// the file, then reseeded it), so a line of the project's own survives only in
// the backup folder. 7.1.0's setup line-merges these files instead
// (KEEP_ON_MIGRATION in setup-project.js), so only a 7.0.x record names one.
// Each entry names the shipped seed and every rule line an earlier toolkit
// release put in that file; a backup line in neither, and not in the live file,
// is the project's own. Adding another replaced file is one more entry.
//
// Every rule line the installers copied as a project's .gitattributes, from
// git history: the toolkit repository's own .gitattributes at v4.5.1, v4.6.0,
// v5.0.0, v5.2.0, v5.5.0, v6.0.0, v6.1.0, v6.1.1, v6.2.0, v6.3.0, v6.3.1,
// v6.3.2 and v6.3.3 (scripts/setup/setup.sh and setup.ps1 copy
// $TOOLKIT_ROOT/.gitattributes), and plugin/seed/gitattributes at v7.0.0 and
// v7.0.1. v0-web-app and v1.0.0 shipped none. Comments and blanks are skipped
// anyway, so only rules are listed.
const SHIPPED_GITATTRIBUTES = ['* text=auto', '*.sh text eol=lf', 'scripts/** text eol=lf', '.claude/scripts/** text eol=lf'];
const REPLACED_ON_MIGRATION = [
  { rel: '.gitattributes', seed: 'gitattributes', shipped: SHIPPED_GITATTRIBUTES },
];
// A line as git reads an attributes rule: CR, a leading UTF-8 byte order mark
// (git ignores one at the start of .gitattributes), surrounding blanks and
// repeated blanks do not matter. The receipt normalizes the same way (tr -d '\r',
// then awk drops a leading mark and '$1=$1' collapses spaces and tabs), so the
// two always agree.
function lineKey(l) { return String(l).replace(/\r/g, '').replace(/^\uFEFF/, '').replace(/^[ \t]+|[ \t]+$/g, '').replace(/[ \t]+/g, ' '); }
// The backup copy of a replaced file, as a project-relative path, when the
// record names the file (under `modified` with its backup path, or under
// `removed` as a bare path whose copy sits at the same path in the backup
// folder) and that copy exists; null otherwise. C-10 reads it for lost lines,
// and C-6 words its advice by whether it exists, so the two never disagree.
function replacedBackup(P, migration, rel) {
  if (!migration) return null;
  const backupDir = safeRelPath(migration.backupDir);
  const backups = [];
  for (const m of Array.isArray(migration.modified) ? migration.modified : []) {
    if (!m || safeRelPath(m.rel) !== rel) continue;
    const b = safeRelPath(m.backup);
    if (b) backups.push(b); else if (backupDir) backups.push(backupDir + '/' + rel);
  }
  for (const r of Array.isArray(migration.removed) ? migration.removed : []) {
    if (safeRelPath(r) === rel && backupDir) backups.push(backupDir + '/' + rel);
  }
  return backups.find(b => isFile(P(b))) || null;
}
// For each replaced file whose backup copy exists: the backup's lines of the
// project's own that the live file lacks, as { rel, backup, lost }.
function lostProjectLines(P, migration, pluginRoot) {
  const out = [];
  if (!migration) return out;
  for (const file of REPLACED_ON_MIGRATION) {
    const backup = replacedBackup(P, migration, file.rel);
    if (!backup) continue;
    const known = new Set([...(readLines(path.join(pluginRoot, 'seed', file.seed)) || []), ...file.shipped, ...(readLines(P(file.rel)) || [])].map(lineKey));
    const lost = [];
    for (const line of readLines(P(backup)) || []) {
      const key = lineKey(line);
      if (key === '' || key.startsWith('#') || known.has(key) || lost.includes(key)) continue;
      lost.push(key);
    }
    if (lost.length) out.push({ rel: file.rel, backup, lost });
  }
  return out;
}

// The line of a "defaultMode" key in settings JSON, by where it sits: `top` for
// the root object, `permissions` for the permissions object, so a file carrying
// both points each finding at its own line. A small scan that tracks the key
// each open object sits under; the last key of a spelling wins, as in JSON.parse.
function defaultModeLines(text) {
  const out = {};
  const stack = [];
  const colon = /\s*:/y;
  let key = null;
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') line++;
    else if (ch === '"') {
      let j = i + 1;
      let s = '';
      while (j < text.length && text[j] !== '"') { if (text[j] === '\\') j++; s += text[j]; j++; }
      i = j;
      colon.lastIndex = j + 1;
      if (!colon.test(text)) continue;
      key = s;
      if (s !== 'defaultMode') continue;
      if (stack.length === 1) out.top = line;
      else if (stack.length === 2 && stack[1] === 'permissions') out.permissions = line;
    } else if (ch === '{') { stack.push(key); key = null; }
    else if (ch === '[') { stack.push('['); key = null; }
    else if (ch === '}' || ch === ']') { stack.pop(); key = null; }
    else if (ch === ',') key = null;
  }
  return out;
}

// --- Finding keys and receipts (issue #179) -------------------------------------
// A finding's key: its convention, its file, what it is about, and for a finding
// about one line a digest of that line's text (and of the pattern that matched
// it). A line number never goes in, so a finding keeps its key while lines above
// it come and go, and /tk:upgrade's rerun decides FIXED by the key. The n-th
// identical line of one file gets `#n`, and its receipt asks for n copies.
function digest(s) { return crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 12); }
function keyMaker() {
  const seen = new Map();
  return (base) => { const n = (seen.get(base) || 0) + 1; seen.set(base, n); return { key: n === 1 ? base : base + '#' + n, n }; };
}

// --- Call-back receipts (issue #228) ----------------------------------------------
// The one spelling of this script the checks runner runs in a session: the
// stable link the SessionStart hook keeps pointing at the running release.
// CLAUDE_PLUGIN_ROOT is not set in a session's shell, and the runner has no
// rule for the versioned cache folder, so no other spelling would run.
const STABLE_AUDIT = '~/.claude/plugins/data/tk-llm-peer-review/current/scripts/upgrade-audit.js';
function stableAuditPath() { return path.join(os.homedir(), '.claude', 'plugins', 'data', 'tk-llm-peer-review', 'current', 'scripts', 'upgrade-audit.js'); }
function realpathOrNull(p) { try { return fs.realpathSync(p); } catch (e) { return null; } }
// The steps both link stops end with: a new session moves the link, and when
// one does not, the plugin's hook could not make it, which only the toolkit can
// fix, so starting yet another session would never help.
const LINK_STEPS = 'start a new session and run the upgrade again, and if it stops the same way there, the plugin\'s session hook could not make the link: report this line as a toolkit issue';
// A finding's receipt ID: the first 16 hex characters of its key's SHA-256.
// Keys are unique within a run (keyMaker), so an ID names one finding, and only
// these 16 characters of the key ever reach the call-back's text.
function receiptId(key) { return crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 16); }
const RECEIPT_ID = /^[0-9a-f]{16}$/;
// The finding as a default run prints it: its receipt's check is the call-back,
// with `release` (this plugin's version, which the call-back must match) and
// `from` (the run's validated --from, or '' when the range came from the state
// file, which the call-back reads again) so the rerun covers the same range.
function withCallBack(f, from, release) {
  const check = 'node ' + STABLE_AUDIT + ' --receipt ' + receiptId(f.key) + ' --release ' + release + (from ? ' --from ' + from : '');
  return Object.assign({}, f, { receipt: Object.assign({}, f.receipt, { check }) });
}
// --receipt <id>: run that reported finding's own check with bash in the
// project root and exit with its code. stdin is closed and stdout and stderr
// are passed straight through, so the runner saves exactly what the check
// prints and this script adds nothing. The environment loses what the runner
// strips from its own checks: a file bash would source first (BASH_ENV, ENV),
// exported functions, which could stand in for awk or grep, and the search
// path's empty and relative folders, which resolve against the project, so a
// program planted there could stand in the same way (the review of #329).
function runOneReceipt(project, reported, id) {
  const hits = reported.filter(f => receiptId(f.key) === id);
  if (hits.length === 0) { console.error('upgrade-audit: no finding of this run has the receipt ID ' + id + ', so the finding no longer stands'); process.exit(1); }
  if (hits.length > 1) { console.error('upgrade-audit: ' + hits.length + ' findings share the receipt ID ' + id + ', so none of their checks was run'); process.exit(2); }
  const env = Object.assign({}, process.env);
  delete env.BASH_ENV;
  delete env.ENV;
  for (const k of Object.keys(env)) if (k.startsWith('BASH_FUNC_')) delete env[k];
  // The same rule as the runner's: only folders named in full; none left, no variable.
  const win = process.platform === 'win32';
  const p = win ? path.win32 : path.posix;
  for (const key of Object.keys(env).filter(k => k.toUpperCase() === 'PATH')) {
    const kept = String(env[key]).split(p.delimiter).filter(d => p.isAbsolute(win ? d.replace(/^"(.*)"$/, '$1') : d));
    if (kept.length) env[key] = kept.join(p.delimiter); else delete env[key];
  }
  const r = spawnProgram('bash', ['-c', hits[0].receipt.check], { cwd: project, env, stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.error) { console.error('upgrade-audit: bash could not be started: ' + r.error.message); process.exit(1); }
  process.exit(typeof r.status === 'number' ? r.status : 128 + (os.constants.signals[r.signal] || 1));
}

// Receipts read the bytes their detector read and apply the detector's own
// condition, so after a correct fix a receipt comes back without its evidence
// exactly when the rerun drops the finding's key (issue #179; before, a whole-file
// grep kept printing a line the fix had not touched). Each program below is
// fixed text: every value a receipt names reaches it as a single-quoted argument
// or environment value, never spliced into the program. Where no shell tool can
// apply the condition (which permissions list holds a row), the receipt reads
// the JSON with node, which every toolkit run already has.
//
// One line, as the detectors split lines (a trailing CR dropped): prints each
// line whose text is exactly that line's, the way grep -n prints it, and exits 0
// only when at least N of them are there.
const LINE_AWK = String.raw`BEGIN { l = ENVIRON["L"]; n = ENVIRON["N"] + 0 } { sub(/\r$/, "") } $0 == l { c++; print NR ":" $0 } END { exit c < n }`;
function lineCheck(rel, line, n) { return 'L=' + shq(line) + ' N=' + n + ' awk ' + shq(LINE_AWK) + ' < ' + shq(rel); }
// A regex convention's hit: the line is there, and the pattern matches that
// line's own text.
function regexCheck(rel, line, n, pattern) { return lineCheck(rel, line, n) + " && printf '%s\\n' " + shq(line) + ' | grep -q -E -e ' + shq(pattern); }
// A .gitignore line that keeps the state file out of git (C-10): the line is
// there, and the file as a whole still ignores .claude/.toolkit-state.json as
// gitignoreRule and gitignoreIgnores judge it (at each of the path's two levels
// the last matching line wins, the folder level first). The suite runs this
// program and the JS over the same files, so the two cannot drift unnoticed.
const STATE_IGNORED_AWK = String.raw`function g(p,  r, i, c) { r = ""; for (i = 1; i <= length(p); i++) { c = substr(p, i, 1); if (c == "*" && substr(p, i + 1, 1) == "*") { if (substr(p, i + 2, 1) == "/") { r = r "(.*/)?"; i += 2 } else { r = r ".*"; i++ } } else if (c == "*") { r = r "[^/]*" } else if (c == "?") { r = r "[^/]" } else if (index(".+^$(){}|[]\\", c)) { r = r "\\" c } else { r = r c } } return "^" r "$" } BEGIN { l = ENVIRON["L"]; n = ENVIRON["N"] + 0 } { sub(/\r$/, "") } $0 == l { c++; print NR ":" $0 } { p = $0; sub(/[ \t\f\v]+$/, "", p); if (p == "" || substr(p, 1, 1) == "#") { next } x = substr(p, 1, 1) == "!"; if (x) { p = substr(p, 2) } if (p == "") { next } d = p ~ /\/$/; sub(/\/+$/, "", p); a = index(p, "/") > 0; sub(/^\//, "", p); r = g(p); if (".claude" ~ r) { s1 = x ? "n" : "i" } if (!d && (a ? ".claude/.toolkit-state.json" : ".toolkit-state.json") ~ r) { s2 = x ? "n" : "i" } } END { exit !(c >= n && (s1 == "i" || s2 == "i")) }`;
// An agent file's frontmatter as C-5, C-12 and C-14 read it: its name, its
// description, its model ('' when no model line carries a value), the index of
// the tools line among the frontmatter lines (-1 when absent), and the edit
// tools that line and its list items grant.
function agentFrontmatter(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const head = fm ? fm[1].split(/\r?\n/) : [];
  const field = (k) => { const m = head.find(l => new RegExp('^' + k + ':').test(l)); return m ? m.replace(new RegExp('^' + k + ':'), '').trim() : ''; };
  const toolsIdx = head.findIndex(l => /^tools:/.test(l));
  let tools = '';
  if (toolsIdx >= 0) { tools = head[toolsIdx].replace(/^tools:/, '').trim(); for (let i = toolsIdx + 1; i < head.length && /^\s+-\s/.test(head[i]); i++) tools += ' ' + head[i].replace(/^\s+-\s*/, ''); }
  return { name: field('name'), description: field('description'), model: field('model'), toolsIdx, edits: tools.split(/[\s,]+/).filter(x => /^(Edit|Write|NotebookEdit)$/.test(x)) };
}
// The roles C-5 covers by name or description. C-12 covers an agent a review
// kind names whatever it is called, and leaves these to C-5 so one agent is
// never reported twice.
const JUDGE_ROLE = /finder|review|critic|skeptic|verif|judge|audit/i;
// The project's own review kinds (C-12, issue #199): table rows /tk:review
// appends to its detection table, `| What changed | Specialist | Finder agent |`.
const REVIEW_KINDS = '.claude/toolkit/review-kinds.md';
// A table row's cells: split on a bar no backslash escapes, the outer bars dropped.
function tableCells(line) { return line.trim().replace(/^\|/, '').replace(/\|[ \t\r]*$/, '').split(/(?<!\\)\|/).map(s => s.trim()); }
function stateFileCheck(rel, line, n) { return 'L=' + shq(line) + ' N=' + n + ' awk ' + shq(STATE_IGNORED_AWK) + ' < ' + shq(rel); }
// A finder or judge agent's frontmatter (C-5), read as agent-tools reads it:
// line 1 exactly `---` (a CR allowed), line 2 always inside, then up to the
// first later line that starts with `---`, a trailing CR dropped. TOOLS_EDIT_AWK
// prints the first tools line and the list items right after it, and exits 0
// only when Edit, Write or NotebookEdit is among them; TOOLS_NONE_AWK prints the
// frontmatter and exits 0 only while no tools line is in it (a missing or
// unclosed frontmatter has none).
const TOOLS_EDIT_AWK = String.raw`NR == 1 { if ($0 != "---" && $0 != "---\r") { exit } o = 1; next } o && NR > 2 && /^---/ { e = 1; exit } o { sub(/\r$/, ""); h[++k] = $0 } END { if (!e) { exit 1 } for (i = 1; i <= k; i++) { if (h[i] ~ /^tools:/) { t = i; break } } if (!t) { exit 1 } v = substr(h[t], 7); ln = t + 1; print ln ":" h[t]; for (j = t + 1; j <= k && h[j] ~ /^[ \t]+-[ \t]/; j++) { w = h[j]; ln = j + 1; print ln ":" w; sub(/^[ \t]+-[ \t]*/, "", w); v = v " " w } m = split(v, a, /[ \t,]+/); for (i = 1; i <= m; i++) { if (a[i] == "Edit" || a[i] == "Write" || a[i] == "NotebookEdit") { print "edit tool: " a[i]; z = 1 } } exit !z }`;
// Does any agent file answer to the name W (C-12's missing-agent receipt)? Read as
// the detector reads it (review of #199, R9 and R10): the name a file declares in
// its frontmatter, and its file name only when it declares none. The frontmatter
// is line 1 exactly `---` up to the first later line that starts with `---`; a
// `name:` line anywhere else is prose. Exits 0 only while no file answers to W.
const AGENT_NAMED_AWK = String.raw`function fin() { if (f != "" && (d != "" ? d : b) == ENVIRON["W"]) found = 1 } FNR == 1 { fin(); f = FILENAME; b = f; sub(/.*\//, "", b); sub(/\.md$/, "", b); d = ""; c = ""; o = ($0 == "---" || $0 == "---\r"); e = 0; next } o && !e && /^---/ { e = 1; d = c; next } o && !e && /^name:/ && c == "" { c = $0; sub(/^name:/, "", c); sub(/^[ \t]+/, "", c); sub(/[ \t\r]+$/, "", c) } END { fin(); exit found }`;
const TOOLS_NONE_AWK = String.raw`{ x = $0; sub(/\r$/, "", x) } NR == 1 { print NR ": " x; if ($0 != "---" && $0 != "---\r") { exit } o = 1; next } o && NR > 2 && /^---/ { e = 1; print NR ": " x; exit } o { print NR ": " x; if (x ~ /^tools:/) { t = 1 } } END { exit (e && t) }`;
// C-14 (issue #209) holds a project's own files to the model routing rule in
// model-routing.md: a judge runs on the session model, a finder never above the
// session that dispatches it, and a call to a judge names no model. The name
// lists mirror scripts/test-model-roster.js, which holds the toolkit's own files
// to the same rule; test-upgrade-audit.js fails when this copy drifts from the
// toolkit's agents or from that test's JUDGES.
const C14_FINDERS = ['code', 'security', 'ux', 'plan', 'commands', 'deps', 'browser', 'copy'].map(k => 'review-' + k + '-finder').concat('index-mapper');
const C14_JUDGES = ['audit-skeptic', 'fix-verifier', 'plan-critic', 'design-critic', 'design-comparer', 'decision-checker'];
// A toolkit agent given to subagent_type, `tk:` scoped (group 1) or bare. The
// name must end there, so `index-mapper-v2` or another plugin's
// `other:plan-critic` is no match.
const C14_TARGET = new RegExp('subagent_type\\s*[=:]\\s*["\'`]?(tk:)?(' + C14_FINDERS.concat(C14_JUDGES).join('|') + ')(?![\\w-])', 'g');
// One dispatch's block (C-14): its own line and the lines after it, up to the
// next line that dispatches any agent, inside its paragraph, which ends at a
// blank line, a heading or a `---` line; the paragraph's first dispatch also
// takes the lines above it. So each model line belongs to exactly one call, and
// a paragraph holding a finder call and a judge call never mixes them up.
// Returns [from, to], both inclusive. Self-contained on purpose: C14_CALL_JS
// pastes its source into the receipt, so the receipt runs this very code.
function c14Block(lines, at) {
  const stop = (l) => /^\s*$/.test(l) || /^\s*#/.test(l) || /^\s*---\s*$/.test(l);
  const dispatches = (l) => /subagent_type\s*[=:]/.test(l) && !/^\s*\|/.test(l);
  let start = at;
  while (start > 0 && !stop(lines[start - 1])) start--;
  let end = at;
  while (end + 1 < lines.length && !stop(lines[end + 1])) end++;
  const from = lines.slice(start, at).some(dispatches) ? at : start;
  let to = at;
  while (to < end && !dispatches(lines[to + 1])) to++;
  return [from, to];
}
// Does a dispatch's block name a model (C-14)? On any line of the block a model
// parameter does: `model` with `=` or `:` and any value but `inherit`, which is
// no per-call value (a call written with it runs the agent file's model). For a
// judge call an alias on the dispatch line does too, so a doubtful judge call is
// reported and the audit decides. For a finder call an alias alone never
// counts, so a passing mention such as "it runs on Opus" cannot hide a call
// that passes no model; three more forms count as passing one there: `model`
// followed directly by an alias, `model` in backticks, and models.perRole, the
// words of the toolkit's own clause. They never make a judge call a finding, so
// a line that says not to pass a `model` is left alone. Self-contained, like
// c14Block.
function c14Names(lines, at, from, to, judge) {
  const alias = /\b(sonnet|opus|haiku|fable)\b/i;
  const param = /\bmodel\s*[=:]\s*["'`]?(?!inherit\b)[a-z]/i;
  const passed = /`model`|\bmodels\.perRole\b|\bmodel[\s"'`]{1,3}(sonnet|opus|haiku|fable)\b/i;
  if (judge && alias.test(lines[at])) return true;
  for (let i = from; i <= to; i++) if (param.test(lines[i]) || (!judge && passed.test(lines[i]))) return true;
  return false;
}
// The receipt for a C-14 dispatch finding, run with F (the file), L (the
// dispatch line), N (which line reading L, counted from the top) and K (finder
// or judge) in its environment: it prints the dispatch's block and exits 0 only
// while the finding's condition holds (a finder's block names no model, a
// judge's names one), so it fails once the fix lands, also when the fix adds
// the model on a line of its own and leaves the dispatch line as it was.
const C14_CALL_JS = 'const fs = require("fs"); ' + c14Block + ' ' + c14Names + ' ' + String.raw`const lines = fs.readFileSync(process.env.F, "utf8").split(/\r?\n/); const n = Number(process.env.N); let at = -1; for (let i = 0, c = 0; i < lines.length; i++) if (lines[i] === process.env.L && ++c === n) { at = i; break; } if (at < 0) { console.log("no line " + n + " of " + process.env.F + " reads the dispatch line"); process.exit(1); } const [from, to] = c14Block(lines, at); for (let i = from; i <= to; i++) console.log((i + 1) + ": " + lines[i]); const judge = process.env.K === "judge"; process.exit(c14Names(lines, at, from, to, judge) === judge ? 0 : 1);`;
function c14CallCheck(rel, line, n, judge) { return 'F=' + shq(rel) + ' L=' + shq(line) + ' N=' + n + ' K=' + (judge ? 'judge' : 'finder') + ' node -e ' + shq(C14_CALL_JS); }
// An agent's frontmatter with no model (C-14), read as agentFrontmatter reads
// it, the way TOOLS_NONE_AWK reads the tools line: it prints the frontmatter and
// exits 0 only while its first `model:` line carries no value or there is none
// (a missing or unclosed frontmatter has none).
const MODEL_NONE_AWK = String.raw`{ x = $0; sub(/\r$/, "", x) } NR == 1 { print NR ": " x; if ($0 != "---" && $0 != "---\r") { exit } o = 1; next } o && NR > 2 && /^---/ { e = 1; print NR ": " x; exit } o { print NR ": " x; if (!s && x ~ /^model:/) { s = 1; if (x ~ /^model:[ \t]*[^ \t]/) { t = 1 } } } END { exit (e && t) }`;
// The agent names the rows of the project's review-kinds file give, read as
// C-12 reads them: a row of three cells whose third gives subagent_type a name
// without a scope. A row C-12 reports for another reason still names its agent
// here, because C-14 asks only whether that agent states a model.
function reviewKindNames(P) {
  const names = new Set();
  if (!isFile(P(REVIEW_KINDS))) return names;
  const lines = fs.readFileSync(P(REVIEW_KINDS), 'utf8').split(/\r?\n/);
  const isRow = (l) => /^[ \t]*\|/.test(l);
  const isRule = (l) => isRow(l) && tableCells(l).every(x => /^:?-+:?$/.test(x));
  lines.forEach((line, i) => {
    if (!isRow(line) || isRule(line) || (i + 1 < lines.length && isRule(lines[i + 1]))) return;
    const cells = tableCells(line);
    const m = cells.length === 3 ? /subagent_type\s*[=:]\s*["'`]?([A-Za-z0-9:_-]+)/.exec(cells[2]) : null;
    if (m && !/:/.test(m[1])) names.add(m[1]);
  });
  return names;
}
// The seeded rules file's stamp (C-7), read as the seed-stamp detector reads it:
// the first line carrying `<!-- Toolkit version: `, the version up to a blank or
// `|`, trimmed and held to the version shape. It prints that line and exits 0
// only when the version is below T or unusable. (RULES_STAMP reads the whole
// text, so a version that ran to its line's end with no blank after it would run
// on into the next line there; no release writes a stamp that way.)
const STAMP_BEHIND_AWK = String.raw`!f && match($0, /<!-- Toolkit version: [^ |]+/) { f = 1; v = substr($0, RSTART + 22, RLENGTH - 22); x = $0; sub(/\r$/, "", x); print NR ":" x } END { if (!f) { print "no line carries the stamp <!-- Toolkit version: -->"; exit 0 } sub(/^[ \t\r]+/, "", v); sub(/[ \t\r]+$/, "", v); if (length(v) > 32 || v !~ /^[0-9]+(\.[0-9]+)?(\.[0-9]+)?(\.[0-9]+)?(-[0-9A-Za-z.]+)?$/) { exit 0 } split(v, s, "-"); p = split(s[1], a, "."); q = split(ENVIRON["T"], b, "."); for (i = 1; i <= (p > q ? p : q); i++) { x = (i <= p ? a[i] : 0) + 0; y = (i <= q ? b[i] : 0) + 0; if (x != y) { exit x > y } } exit 1 }`;
function stampBehindCheck(toVersion) { return 'T=' + shq(toVersion) + ' awk ' + shq(STAMP_BEHIND_AWK) + ' < ' + shq(SEED_RULES); }
// A settings.local.json list finding, read as the detectors read the file: the
// JSON, each permissions list holding its strings. No grep can tell which list a
// row sits in, and a row the owner moved to deny or ask is their decision.
const SETTINGS_JS = String.raw`const fs = require("fs"); let s = null; try { s = JSON.parse(fs.readFileSync(".claude/settings.local.json", "utf8")); } catch (e) { s = null; } const p = s !== null && typeof s === "object" && s.permissions !== null && typeof s.permissions === "object" ? s.permissions : {}; const list = (k) => (Array.isArray(p[k]) ? p[k].filter((x) => typeof x === "string") : []); const said = (label, out) => { out.forEach(([r]) => console.log(label + ": " + r)); process.exit(out.length ? 0 : 1); };`;
// Rows still in permissions.allow exactly as written, each with the script it
// names that must still be gone (C-8's dead entries) or none (C-9's retired
// rows, C-11's bare Skill rows).
function allowRowsCheck(label, pairs) {
  return 'node -e ' + shq(SETTINGS_JS + String.raw` said(process.argv[1], JSON.parse(process.argv[2]).filter(([r, f]) => list("allow").includes(r) && !(f && fs.existsSync(f))));`) + ' ' + shq(label) + ' ' + shq(JSON.stringify(pairs));
}
// Rows no permissions list holds in either spelling (C-9's missing and lost
// rows), each with the project script it runs, when it runs one, still a file.
// Rows compare by permissionRowKey's rule. The offered-rows record is not read:
// only /tk:setup and --stamp write it, and setup adds every row it records, so
// between an audit and its rerun the record never decides a listed row alone.
function absentRowsCheck(label, pairs) {
  return 'node -e ' + shq(SETTINGS_JS + String.raw` const key = (r) => { const m = /^(Bash|PowerShell)\(([\s\S]*):\*\)$/.exec(r); return m === null ? r : m[1] + "(" + m[2] + " *)"; }; const have = new Set(["allow", "ask", "deny"].flatMap((k) => list(k)).map(key)); said(process.argv[1], JSON.parse(process.argv[2]).filter(([r, f]) => !have.has(key(r)) && (!f || (fs.existsSync(f) && fs.statSync(f).isFile()))));`) + ' ' + shq(label) + ' ' + shq(JSON.stringify(pairs));
}
// acceptEdits where the finding says it sits (C-9): grep shows the line, and node
// exits 0 only while the key still reads acceptEdits at that level of the JSON,
// so moving a top-level key under permissions clears the top-level receipt.
function defaultModeCheck(where) {
  return 'grep -n -E -e ' + shq('"defaultMode"[[:space:]]*:[[:space:]]*"acceptEdits"') + ' -- ' + shq(LOCAL_SETTINGS) + ' ; node -e ' + shq(String.raw`const fs = require("fs"); let s = null; try { s = JSON.parse(fs.readFileSync(".claude/settings.local.json", "utf8")); } catch (e) { s = null; } const top = process.argv[1] === "top"; const o = s !== null && typeof s === "object" ? (top ? s : s.permissions) : null; const on = o !== null && o !== undefined && typeof o === "object" && o.defaultMode === "acceptEdits"; console.log((top ? "top level" : "under permissions") + ": " + (on ? "acceptEdits" : "not acceptEdits")); process.exit(on ? 0 : 1);`) + ' ' + where;
}

// The permissions lists of a parsed settings file, each holding its strings.
function settingsLists(settings) {
  const p = settings && typeof settings === 'object' && settings.permissions && typeof settings.permissions === 'object' ? settings.permissions : {};
  const list = (k) => (Array.isArray(p[k]) ? p[k].filter(x => typeof x === 'string') : []);
  return { allow: list('allow'), ask: list('ask'), deny: list('deny') };
}
// The copy-install migration's record, when it is a readable JSON object.
// Missing or malformed, it is no record: nothing that reads it reports.
function readMigration(P) {
  const read = readJson(P(MIGRATION_REL), null);
  return read && typeof read === 'object' && !Array.isArray(read) ? read : null;
}
// The shipped seed's retired permission rows (issue #173), by permissionRowKey,
// so `Bash(xdg-open:*)` is the retired `Bash(xdg-open *)` (issue #179); `#` lines
// are comments. Null when the plugin root ships no list.
function readRetiredKeys(pluginRoot) {
  const lines = readLines(path.join(pluginRoot, 'seed', 'retired-permission-rows.txt'));
  return lines === null ? null : new Set(lines.filter(l => l !== '' && !l.startsWith('#')).map(permissionRowKey));
}
// The rows of the project's own a migration removed although their script
// stayed (C-9, issue #179). Only a record's `deadPermissions` list names the
// rows a migration removed: 7.0.0 and 7.0.1 wrote one (7.0.0 listed every
// .claude/scripts/ row, 7.0.1 only the rows it found dead), while 7.1.0 and
// later keep a count, and a count names no row. The backup copy of
// settings.local.json is no source: it holds every row the file had before the
// migration, the ones the migration kept included, so a kept row the owner
// deleted afterwards read as lost. A row counts when it runs a file under this
// project's .claude/scripts/ that exists now (an absolute path only inside this
// project), the retired list does not name it, and setup would not remove it
// again as dead. Rows compare by permissionRowKey, so two spellings of one rule
// are one candidate, kept in the spelling the record lists first.
function lostRowCandidates(P, project, migration, retiredKeys) {
  const out = [];
  const exists = (rel) => fs.existsSync(P(rel));
  for (const row of Array.isArray(migration.deadPermissions) ? migration.deadPermissions : []) {
    if (typeof row !== 'string') continue;
    const key = permissionRowKey(row);
    const rel = rowScriptRel(row, project);
    if (rel === null || !isFile(P(rel)) || retiredKeys.has(key) || deadPermission(row, exists) || out.some(x => x.key === key)) continue;
    out.push({ row, rel, key });
  }
  return out;
}
// The end of a clean /tk:upgrade, after --stamp records the version: every
// candidate lostRowCandidates names goes into the offered-rows record, whether
// the file has the row now (put back by this run's fix, or never lost) or not
// (the owner declined it), as /tk:setup records a seed row that was present. So
// a row the owner removes afterwards is not offered again in this working copy,
// and a fresh clone, with no record, is offered it once. The audit run itself
// never writes the record: /tk:upgrade reruns the audit to decide FIXED, and a
// row recorded at the first run would drop out of the rerun whether or not its
// fix was applied. Nothing is recorded outside a git repository, with no record
// in the migration's rows, or while settings.local.json is missing or is no
// readable JSON object (no decision of the owner's can sit in it).
function recordLostRowOffers(P, project, pluginRoot) {
  const migration = readMigration(P);
  const retiredKeys = readRetiredKeys(pluginRoot);
  const local = readJson(P(LOCAL_SETTINGS), null);
  if (migration === null || retiredKeys === null || local === null || typeof local !== 'object' || Array.isArray(local)) return;
  const candidates = lostRowCandidates(P, project, migration, retiredKeys);
  const file = candidates.length ? offeredRowsPath(project) : null;
  if (file === null) return;
  const record = readOfferedRows(file);
  const known = record.status === 'ok' ? record.keys : new Set();
  const fresh = candidates.filter(x => !known.has(x.key));
  if (!fresh.length) return;
  if (!writeOfferedRows(file, [...known, ...fresh.map(x => x.key)])) {
    console.error('upgrade-audit: could not write the offered-rows record, so C-9 may offer the same ' + (fresh.length === 1 ? 'row' : fresh.length + ' rows') + ' again');
    return;
  }
  console.error('upgrade-audit: recorded ' + (fresh.length === 1 ? '1 permission row' : fresh.length + ' permission rows') + ' of the project\'s own that C-9 offers back in the offered-rows record, so this working copy is not offered '
    + (fresh.length === 1 ? 'it' : 'them') + ' again');
}

// Part of a clean /tk:upgrade's --stamp, before it records the version (issue
// #287; issue #325's close-out moved it ahead of the record): a project whose
// state file records other agents gets its toolkit copy for them rewritten from
// this plugin's layout, and each stderr line says what was written, what was
// already current and what was kept because it was edited here. A project that
// never chose, or chose none, gets nothing and no line. False when the copy
// could not be written, so the stamp records nothing.
function refreshAgentsLayout(project, pluginRoot, state) {
  const agents = recordedAgents(state);
  if (agents === null || !agents.length) return true;
  const plan = planAgentsLayout(project, pluginRoot, agents);
  try { applyAgentsLayout(project, plan); } catch (e) {
    console.error('upgrade-audit: could not write the toolkit copy for ' + agents.join(', ') + ' (' + (e.code || e.message) + ')');
    return false;
  }
  for (const line of agentsLayoutReport(plan, agents, true, true)) console.error('upgrade-audit: ' + line.replace(/^ {2}/, ''));
  return true;
}

// --rollback-to <x.y.z> (issue #183): the one path that lowers the recorded
// version. Run it from the project root while this release is still the running
// plugin and before the older release is reinstalled. That older release reads
// three keys: its version guard (the session-start.js notice and the
// pre-push-check.js block) takes the first present key of auditedVersion,
// previousVersion and version and blocks every push while that version is newer
// than itself, and its --stamp refuses to write while auditedVersion or version
// is newer, so a newer `version` alone would end every /tk:upgrade on it without
// its stamp. Neither ever lowers a key. So each of the three keys whose version
// is above the target is set to the target, and every other key, a key whose
// value is no usable version included, stays exactly as it was. It prints each
// key it changed, before and after. It refuses, with exit 1 and nothing written,
// when the target is not a plain x.y.z version, when there is no readable state
// file, and when no key records a usable version above the target. --stamp
// alone still never lowers anything.
function rollbackRecord(P, target) {
  const refuse = (why) => { console.error('upgrade-audit: not rolling back: ' + why); process.exit(1); };
  if (!/^\d+\.\d+\.\d+$/.test(target) || validVersion(target) === null) refuse('--rollback-to takes a release version such as 7.1.0');
  if (!fs.existsSync(P(STATE_REL))) refuse('this project has no ' + STATE_REL + ', so there is no recorded version to lower');
  const state = readJson(P(STATE_REL), null);
  if (state === null || typeof state !== 'object' || Array.isArray(state)) refuse(STATE_REL + ' is not a readable JSON object');
  const keys = ['auditedVersion', 'previousVersion', 'version'];
  if (keys.every(k => validVersion(state[k]) === null)) refuse(STATE_REL + ' records no usable version');
  const next = Object.assign({}, state);
  const changed = [];
  for (const k of keys) {
    const v = validVersion(state[k]);
    if (v !== null && compareVersions(v, target) === 1) { next[k] = target; changed.push(k + ': ' + v + ' -> ' + target); }
  }
  if (!changed.length) refuse(STATE_REL + ' records no version above ' + target + '; a rollback only lowers the record');
  try { fs.writeFileSync(P(STATE_REL), JSON.stringify(next, null, 2) + '\n'); } catch (e) { refuse('could not write ' + STATE_REL + ' (' + (e.code || 'write failed') + ')'); }
  console.error('upgrade-audit: rolled back ' + STATE_REL + ' to ' + target + ':');
  for (const line of changed) console.error('upgrade-audit:   ' + line);
  // The state file is committed so every collaborator's guard reads the same record.
  console.error('upgrade-audit: every other key is as it was. Commit ' + STATE_REL + ', then reinstall the ' + target + ' release: its version guard accepts a recorded version equal to its own.');
}

// --- seeded blocks (C-15) and the lessons index (C-16) --------------------------
// The text units the toolkit's project seeds are made of, read one way here and
// by scripts/seed-history.js, the maintainer script that writes the two history
// seeds from the seed files at every release tag (it requires this file for
// these readers; the audit runs only when the script is invoked directly):
//   seed/historical-seed-blocks.txt  one line per block, and per whole file, an
//                                    older release's seed shipped: hash, kind,
//                                    project file, first release
//   seed/toolkit-lesson-leads.txt    every bold lead the toolkit's own
//                                    LESSONS.md has carried
// A seeded block is one text unit a seed shipped. Three kinds:
//   opening-comment  the first HTML comment of the file (DESIGN-PROFILE.md and
//                    LESSONS.md: the comment that explains the file)
//   comments         every HTML comment of the file (CLAUDE.md: one per section)
//   paragraphs       every paragraph of the file, blank-line separated, a fenced
//                    code block never split (.claude/toolkit/README.md)
// A block equal to a block an older seed shipped, and not to the current
// seed's, is seed text that fell behind; a block equal to no seed version is
// the owner's own text and is never reported. Lines are compared with the byte
// order mark, the CR and trailing whitespace dropped, so a file saved with
// Windows line endings is the same seed.
const HISTORY_FILE = 'historical-seed-blocks.txt';
const LEADS_FILE = 'toolkit-lesson-leads.txt';
const HASH_LENGTH = 16;
// The project files setup seeds: the project path, the seed each comes from
// under the plugin's seed/ folder, the block kind, and every repository path a
// release may have shipped that seed at, newest layout first: the seed/ folder
// from v7.1.0, the committed plugin/seed/ copies of v7.0.x, and before the seed
// folder existed the repository's own root CLAUDE.md and LESSONS.md, which the
// copy-installers copied into projects, plus the copy-install's design profile
// template (v6.2.0 on).
const SEED_FILES = [
  { rel: 'CLAUDE.md', seed: 'CLAUDE.md', kind: 'comments', history: ['seed/CLAUDE.md', 'plugin/seed/CLAUDE.md', 'CLAUDE.md'] },
  { rel: 'LESSONS.md', seed: 'LESSONS.md', kind: 'opening-comment', history: ['seed/LESSONS.md', 'plugin/seed/LESSONS.md', 'LESSONS.md'] },
  { rel: 'DESIGN-PROFILE.md', seed: 'DESIGN-PROFILE.md', kind: 'opening-comment', history: ['seed/DESIGN-PROFILE.md', 'plugin/seed/DESIGN-PROFILE.md', '.claude/skills/shared/design-profile-template.md'] },
  { rel: '.claude/toolkit/README.md', seed: 'toolkit-README.md', kind: 'paragraphs', history: ['seed/toolkit-README.md', 'plugin/seed/toolkit-README.md'] },
];
const KIND_WORD = { 'opening-comment': 'the comment that explains the file', comments: 'a section comment', paragraphs: 'a paragraph' };
// The repository paths the toolkit's own lessons file has lived at: the root
// file every copy-installer copies into a fresh project, and the plugin seed of
// v7.0.x, which carried the same lessons (from v7.1.0 the seed is blank).
const LESSON_SOURCES = ['LESSONS.md', 'plugin/seed/LESSONS.md', 'seed/LESSONS.md'];
const PLUGIN_ROOT_VAR = '${CLAUDE_PLUGIN_ROOT}';
const STABLE_PLUGIN_PATH = '~/.claude/plugins/data/tk-llm-peer-review/current';
// How alike (Dice, below) a current block must be to an older one to be
// offered as its replacement.
const NEAR_BLOCK = 0.3;

function normalizeLines(text) {
  return String(text).replace(/^\uFEFF/, '').split('\n').map(l => l.replace(/\r$/, '').replace(/[ \t]+$/, ''));
}
function hashLines(lines) {
  return crypto.createHash('sha256').update(lines.join('\n') + '\n').digest('hex').slice(0, HASH_LENGTH);
}
// The whole file, trailing blank lines dropped, so a missing final newline does
// not make it a different file.
function fileHash(lines) {
  const l = lines.slice();
  while (l.length && l[l.length - 1] === '') l.pop();
  return hashLines(l);
}
// A block: 1-based first and last line, and the lines themselves.
function blockSpan(lines, a, b) { return { start: a + 1, end: b + 1, lines: lines.slice(a, b + 1) }; }
// HTML comments: from a line that opens with <!-- (after indentation) to the
// first line that holds -->, the same line for a one-line comment.
function commentBlocks(lines) {
  const out = [];
  let open = -1;
  for (let i = 0; i < lines.length; i++) {
    if (open < 0) {
      if (!/^\s*<!--/.test(lines[i])) continue;
      open = i;
    }
    if (lines[i].includes('-->')) { out.push(blockSpan(lines, open, i)); open = -1; }
  }
  return out;
}
// Paragraphs: runs of non-blank lines. A fenced code block belongs to the
// paragraph it starts in, blank lines inside it included.
function paragraphBlocks(lines) {
  const out = [];
  let start = -1;
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '' && !fenced) {
      if (start >= 0) { out.push(blockSpan(lines, start, i - 1)); start = -1; }
      continue;
    }
    if (start < 0) start = i;
    if (/^\s*(```|~~~)/.test(lines[i])) fenced = !fenced;
  }
  if (start >= 0) {
    let end = lines.length - 1;
    while (end > start && lines[end].trim() === '') end--;
    out.push(blockSpan(lines, start, end));
  }
  return out;
}
function blocksOf(kind, lines) {
  if (kind === 'comments') return commentBlocks(lines);
  if (kind === 'opening-comment') return commentBlocks(lines).slice(0, 1);
  if (kind === 'paragraphs') return paragraphBlocks(lines);
  throw new Error('upgrade-audit: unknown block kind ' + kind);
}
// How alike two blocks are, as the Dice coefficient of their word sets.
function similarity(a, b) {
  const words = (ls) => new Set(ls.join(' ').toLowerCase().match(/[a-z0-9][a-z0-9'.-]*/g) || []);
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return (2 * both) / (A.size + B.size);
}
// One entry per line of the history seed, `<hash> <block|file> <project path>
// <first release>`; comment lines start with #. Returns project file -> hash ->
// { kind, release }; the first line for a hash wins.
function parseHistory(text) {
  const byFile = new Map();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [hash, kind, rel, release] = line.split(/\s+/);
    if (!hash || !kind || !rel || !release) continue;
    if (!byFile.has(rel)) byFile.set(rel, new Map());
    const m = byFile.get(rel);
    if (!m.has(hash)) m.set(hash, { kind, release });
  }
  return byFile;
}
// The receipt for a block (or, with A=0, the whole file): prints its lines
// numbered, then `hash <h>`, and exits 0 only while the hash is still H. The
// same normalization as normalizeLines and fileHash, so a fix that changes one
// character of the block, or moves it, fails the receipt.
const BLOCK_JS = 'const fs=require("fs"),c=require("crypto");'
  + 'const L=fs.readFileSync(process.env.F,"utf8").replace(/^\\uFEFF/,"").split("\\n").map(l=>l.replace(/\\r$/,"").replace(/[ \\t]+$/,""));'
  + 'const a=+process.env.A,b=+process.env.B;const s=a?L.slice(a-1,b):L.slice();if(!a)while(s.length&&s[s.length-1]==="")s.pop();'
  + 's.forEach((l,i)=>console.log((a?a+i:i+1)+":"+l));'
  + 'const h=c.createHash("sha256").update(s.join("\\n")+"\\n").digest("hex").slice(0,' + HASH_LENGTH + ');console.log("hash "+h);process.exit(h===process.env.H?0:1)';
function blockCheck(rel, a, b, h) { return 'F=' + shq(rel) + ' A=' + a + ' B=' + b + ' H=' + shq(h) + ' node -e ' + shq(BLOCK_JS); }

// The bullets of a lessons index, HTML comments skipped (the seed's own comment
// shows an example bullet): each with its first and last line, its text (the
// continuation lines joined) and its bold lead when it opens with one.
function lessonBullets(lines) {
  const out = [];
  let inComment = false;
  let cur = null;
  const flush = () => { if (cur) { out.push(cur); cur = null; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inComment) { if (line.includes('-->')) inComment = false; continue; }
    if (/^\s*<!--/.test(line)) { flush(); if (!line.includes('-->')) inComment = true; continue; }
    const m = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (m) { flush(); cur = { start: i + 1, end: i + 1, text: m[1].trim() }; continue; }
    if (cur && line.trim() !== '' && !/^\s*#/.test(line)) { cur.text += ' ' + line.trim(); cur.end = i + 1; continue; }
    flush();
  }
  flush();
  for (const b of out) { const lead = /^\*\*(.+?)\*\*/.exec(b.text); b.lead = lead ? lead[1].trim() : null; }
  return out;
}
// A lead as compared: case, spacing and a closing period or colon set aside.
function leadKey(lead) { return String(lead).toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.:!]+$/, '').trim(); }
// Beyond one sentence, or over 300 characters: the index is the always-read
// surface, so a write-up there costs every session. A sentence ends at a
// period, question or exclamation mark (closing quotes, stars or a backtick
// allowed after it) followed by whitespace and more text. A period right
// after a single letter (e.g., i.e., a.m.) is an abbreviation, not an end, so
// a one-sentence bullet that uses one is not reported (review fix R4).
const SENTENCE_BREAK = /(?:[!?]|(?<!(?:^|[^A-Za-z])[A-Za-z])\.)[\]"')*`]*[ \t]+[^ \t]/g;
const LONG_BULLET_CHARS = 300;
// The lessons index's size cap (#281), the same number as LESSONS_CAP_BYTES in
// session-init.js, where the reason lives: one full read of it is about 2% of a
// session, and over it every session start reads only the last part. Both test
// suites pin the literal 44000.
const LESSONS_CAP_BYTES = 44000;
function isLongBullet(text) { return text.length > LONG_BULLET_CHARS || (text.match(SENTENCE_BREAK) || []).length > 0; }
// The receipt for the long-bullet finding: the same reading in awk (comments
// skipped, continuation lines joined, the same sentence break and abbreviation
// rule), printing each
// bullet beyond the rule as `<line>: <text>` and exiting 0 only while one is
// left. The caller prefixes the test that LESSONS-detail.md is still absent.
const LONG_BULLETS_AWK = String.raw`function brk(t,  n, i, m, pre) { n = 0; i = 1; while (match(substr(t, i), /[.!?][]"')*` + '`' + String.raw`]*[ \t]+[^ \t]/)) { m = i + RSTART - 1; pre = substr(t, 1, m - 1); if (!(substr(t, m, 1) == "." && pre ~ /(^|[^A-Za-z])[A-Za-z]$/)) n++; i = m + RLENGTH - 1 } return n }
function flush() { if (b) { if (length(t) > ` + LONG_BULLET_CHARS + String.raw` || brk(t) > 0) { print s ": " substr(t, 1, 160); f = 1 } b = 0 } }
{ sub(/[ \t\r]+$/, "") }
c { if (index($0, "-->")) c = 0; next }
/^[ \t]*<!--/ { flush(); if (!index($0, "-->")) c = 1; next }
/^[ \t]*[-*+][ \t]+/ { flush(); s = NR; t = $0; sub(/^[ \t]*[-*+][ \t]+/, "", t); b = 1; next }
b && $0 !~ /^[ \t]*$/ && $0 !~ /^[ \t]*#/ { x = $0; sub(/^[ \t]+/, "", x); t = t " " x; next }
{ flush() }
END { flush(); exit !f }`;

// --- the lessons files' merge rule (C-18) -----------------------------------------
// Git's union driver keeps the lines both sides added, so two branches that
// each add a lesson never conflict. The lines are the shipped seed's
// (seed/gitattributes) and this repository's own .gitattributes, word for word;
// scripts/test-upgrade-audit.js fails when the three drift.
const LESSONS_MERGE_FILES = ['LESSONS.md', 'LESSONS-detail.md'];
const LESSONS_MERGE_COMMENT = '# Lessons files keep both sides on a merge: two branches that each add a lesson never conflict';
const lessonsMergeLine = (rel) => rel + ' merge=union';

// --- a pasted project file over the paste limit (C-19) ----------------------------
// Stages paste some of the project's own files from .claude/toolkit/ whole, through
// an inline cat, and Claude Code replaces a pasted output over about 30,000 bytes
// with a 2 KB preview without saying so. Which files are pasted is read from the
// plugin's own commands and skills on every run, with the pattern
// scripts/test-prompt-parity.js uses for the toolkit's own files, so a file a later
// release starts pasting is covered with no edit here. The limit is that suite's
// PASTE_LIMIT, and the suite fails when the two numbers drift.
const PASTE_LIMIT = 28500;
const PASTE_RE = /!`cat ([^ `]+)[^`]*`/g;
function pastedProjectFiles(pluginRoot) {
  const pasted = new Set();
  for (const dir of ['commands', 'skills']) {
    for (const rel of walkFiles(path.join(pluginRoot, dir), dir, [])) {
      if (!/\.md$/.test(rel)) continue;
      for (const m of fs.readFileSync(path.join(pluginRoot, rel), 'utf8').matchAll(PASTE_RE)) {
        if (m[1].startsWith('.claude/toolkit/')) pasted.add(m[1]);
      }
    }
  }
  return [...pasted].sort();
}
const withCommas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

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

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cwd = opts.project ? path.resolve(opts.project) : process.cwd();
  const project = git(['rev-parse', '--show-toplevel'], cwd) || cwd;
  const P = (rel) => path.join(project, rel);
  // The source tree the plugin is built from is not a project: nothing here is
  // audited, stamped or rolled back, and the skill relays this line.
  if (marketplaceNamesToolkit(project)) { console.error('upgrade-audit: this is the toolkit\'s own repository (its marketplace file names the toolkit); nothing to audit.'); process.exit(1); }
  // Nor is a folder the audit cannot work from (issue #291; see wrongFolder): a
  // side copy, or a project kept below the repository's top folder. The audit,
  // the release-notes reads and the stamp stop there with one line. The
  // rollback and the receipt call-back are run by other steps from wherever the
  // record or the finding is, so they are not stopped. The line names no
  // command, because the plugin build rewrites command names only in prompts.
  if (opts.rollbackTo === null && opts.receipt === null) {
    const wrong = wrongFolder(cwd, project, [STATE_REL]);
    if (wrong !== null) {
      console.error('upgrade-audit: wrong folder: ' + (wrong.side
        ? 'this folder is a side copy (a git worktree) of the project, and the upgrade runs in the main copy, ' + shownFolder(wrong.side) + '. Open that folder and run it there. Nothing was read or changed here.'
        : 'this project\'s toolkit files are in ' + shownFolder(wrong.below) + ', below the top folder of its repository, ' + shownFolder(wrong.top) + '. Setup and the upgrade work only from a repository\'s top folder, so nothing was read or changed. See "Where to run setup and the upgrade" in the toolkit\'s install guide.'));
      process.exit(1);
    }
  }
  if (opts.rollbackTo !== null) { rollbackRecord(P, opts.rollbackTo); return; }
  const pluginRoot = path.resolve(opts.pluginRoot || path.join(__dirname, '..'));
  const conventionsPath = opts.conventions || path.join(pluginRoot, 'skills', 'shared', 'conventions.md');
  const toVersion = validVersion(readJson(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), {}).version);
  if (toVersion === null) { console.error('upgrade-audit: no usable version in ' + path.join(pluginRoot, '.claude-plugin', 'plugin.json')); process.exit(1); }
  // A call-back written by another release came through a link that moved
  // after its run (issue #228): this release's detection could miss the
  // finding and call it one that no longer stands, so nothing runs. The match
  // is exact, because a build whose version differs only by a suffix such as
  // -beta.1 may detect differently too.
  if (opts.release !== null && validVersion(opts.release) !== toVersion) {
    console.error('upgrade-audit: not run: this receipt was written by the ' + validVersion(opts.release) + ' audit, but ' + STABLE_AUDIT + ' now leads to the ' + toVersion + ' audit, because a session started on another release moved the link during this upgrade; ' + LINK_STEPS);
    process.exit(3);
  }
  const state = readJson(P(STATE_REL), null);
  // --from moves the start of every range: the audit's, the release read's and
  // the stamp's rows check. Its value is never echoed.
  if (opts.from && validVersion(opts.from) === null) { console.error('upgrade-audit: --from takes a version such as 7.0.0'); process.exit(1); }
  const startVersion = opts.from ? validVersion(opts.from) : referenceVersion(state);
  if (opts.releaseNotes) {
    if (opts.earlier) { printEarlier(earlierRange(P, project, pluginRoot, state, startVersion), opts.out); return; }
    printReleaseNotes(notesRange(pluginRoot, startVersion, toVersion));
    return;
  }
  if (opts.stamp) {
    // The --refuted and --adoption files are read before anything is written,
    // so a bad path stops the run with the state file untouched.
    const refutedKeys = opts.refuted === null ? [] : readRefutedFile(path.resolve(opts.refuted));
    if (refutedKeys === null) { console.error('upgrade-audit: the --refuted file could not be read: ' + opts.refuted); process.exit(1); }
    const rowsText = opts.adoption === null ? '' : readText(path.resolve(opts.adoption));
    if (rowsText === null) { console.error('upgrade-audit: the --adoption file could not be read: ' + opts.adoption); process.exit(1); }
    const earlierRowsText = opts.earlierAdoption === null ? null : readText(path.resolve(opts.earlierAdoption));
    if (opts.earlierAdoption !== null && earlierRowsText === null) { console.error('upgrade-audit: the --earlier-adoption file could not be read: ' + opts.earlierAdoption); process.exit(1); }
    // A stamp never lowers the record: a project audited (or set up) on a
    // newer plugin than this one keeps what it has. Only validated versions are
    // compared or printed.
    const recorded = state && typeof state === 'object' ? [validVersion(state.auditedVersion), validVersion(state.version)].filter(v => v !== null && compareVersions(v, toVersion) === 1) : [];
    if (recorded.length) {
      console.error('upgrade-audit: not stamping: ' + STATE_REL + ' already records ' + recorded[0] + ', newer than this plugin (' + toVersion + ')');
      return;
    }
    // The release read (issue #257): every entry in the range needs its row
    // before the version is recorded, and the rows become the project's
    // adoption record. Nothing is written while a row is missing or wrong.
    const adoption = adoptionCheck(P, notesRange(pluginRoot, startVersion, toVersion), rowsText);
    // The earlier read (issue #286) is worked out from the record as it stands,
    // before this upgrade's own section is appended, and checked in the same
    // pass, so nothing is written while either answer is missing or wrong.
    const earlierAnswer = earlierCheck(earlierRange(P, project, pluginRoot, state, startVersion), earlierRowsText, opts.earlierDeclined);
    if (adoption.problems.length || earlierAnswer.problems.length) {
      for (const p of adoption.problems.concat(earlierAnswer.problems)) console.error('upgrade-audit: ' + p);
      if (adoption.problems.length) console.error('upgrade-audit: not stamping: the adoption rows ' + (opts.adoption === null ? '(no --adoption file was given)' : 'in ' + opts.adoption) + ' do not cover this range, and nothing was written; write one row per entry --release-notes prints, then stamp again');
      if (earlierAnswer.problems.length) console.error('upgrade-audit: not stamping: the earlier read ' + (opts.earlierAdoption !== null ? 'rows in ' + opts.earlierAdoption + ' do not cover its range' : 'has no answer the stamp can record') + ', and nothing was written; write one row per entry --release-notes --earlier lists, or pass --earlier-declined after a no, then stamp again');
      process.exit(1);
    }
    // The copy for other agents is written before anything is recorded (issue
    // #325, its close-out): a copy that fails half way must not leave the record
    // saying this project is up to date, so the stamp stops here instead.
    if (!refreshAgentsLayout(project, pluginRoot, state)) {
      console.error('upgrade-audit: not stamping: the toolkit copy for other agents could not be written, so nothing was recorded; fix it, then run the stamp again');
      process.exit(1);
    }
    if (earlierAnswer.section !== null) writeAdoption(P, earlierAnswer.section);
    if (earlierAnswer.note !== null) console.error('upgrade-audit: ' + earlierAnswer.note);
    if (adoption.section !== null) {
      writeAdoption(P, adoption.section);
      console.error('upgrade-audit: recorded ' + adoption.rows + ' adoption row' + (adoption.rows === 1 ? '' : 's') + ' in ' + ADOPTION_REL);
    } else {
      console.error('upgrade-audit: ' + adoption.note);
    }
    // The end of a clean /tk:upgrade: this project is now audited up to the
    // plugin version, so the next run's range starts here.
    // The run-once checks' done record (issue #289). A clean upgrade leaves no
    // run-once entry up to the plugin's version outstanding: the audit listed
    // it for this run (in range or owed), or the record already held it, or the
    // project crossed it in an earlier upgrade's range. So every such entry is
    // recorded, the last kind too, which keeps a project whose history is lost
    // later from being asked again. An entry this run listed is recorded even
    // when its check could not be run, because the rule is one try per project.
    // An unreadable conventions file adds nothing and keeps what the record has.
    const had = onceDoneIds(state);
    let onceNow = [];
    try { onceNow = parseConventions(fs.readFileSync(conventionsPath, 'utf8')).filter(c => c.once && validVersion(c.since) !== null && compareVersions(c.since, toVersion) <= 0).map(c => c.id); } catch (e) { onceNow = []; }
    const onceDone = [...new Set(had.concat(onceNow))].sort(byConventionNumber);
    const newlyDone = onceDone.filter(id => had.indexOf(id) === -1);
    const next = Object.assign({}, state || {}, { version: toVersion, auditedVersion: toVersion, auditedAt: new Date().toISOString() }, onceDone.length ? { [ONCE_KEY]: onceDone } : {});
    fs.mkdirSync(path.dirname(P(STATE_REL)), { recursive: true });
    fs.writeFileSync(P(STATE_REL), JSON.stringify(next, null, 2) + '\n');
    console.error('upgrade-audit: stamped ' + STATE_REL + ' as audited up to ' + toVersion);
    if (newlyDone.length) console.error('upgrade-audit: recorded ' + newlyDone.length + ' run-once check(s) as done: ' + newlyDone.join(', '));
    // A rules file whose text is the shipped seed's is current (C-7 does not
    // report it), so its stamp follows the audit. One whose text differs keeps
    // its stamp, and C-7 reports it again on the next upgrade.
    restampRules(P, pluginRoot, toVersion);
    recordLostRowOffers(P, project, pluginRoot);
    recordRefutedKeys(project, refutedKeys);
    return;
  }
  // A default run prints call-back receipts, which reach this script through
  // the stable link (issue #228). When the link leads anywhere else, a call-back
  // would run another release or nothing, so this run writes each receipt as
  // the finding's own check instead (the runner refuses most of those: a loud
  // RECEIPT FAILED rather than a finding vouched for by another release), still
  // prints its findings, so a rerun that only counts keys counts them right,
  // and ends with one more stderr line and exit 1 when it found anything.
  // --receipt is the call-back itself, and a run given --plugin-root or
  // --conventions keeps each finding's own check anyway, so neither looks.
  let callBacks = !opts.pluginRoot && !opts.conventions;
  let staleLink = null;
  if (callBacks && opts.receipt === null) {
    const own = realpathOrNull(__filename);
    const linked = realpathOrNull(stableAuditPath());
    if (own === null || linked !== own) {
      callBacks = false;
      staleLink = 'upgrade-audit: these receipts are each finding\'s own check, not call-backs, because ' + STABLE_AUDIT + ' leads to ' + (linked || 'nothing') + ' rather than to this audit (' + (own || __filename) + '), and the checks runner refuses most of them; the link moves when a new session starts, so ' + LINK_STEPS;
    }
  }
  if (!fs.existsSync(conventionsPath)) { console.error('upgrade-audit: conventions file not found: ' + conventionsPath); process.exit(1); }
  // A recorded value of the wrong shape is no usable start: every convention up
  // to the plugin version applies, as with no state file, and the value is
  // never printed.
  const recordedFrom = referenceVersion(state);
  const unusableRecord = !opts.from && recordedFrom === null && state !== null && ['auditedVersion', 'previousVersion', 'version'].some(k => typeof state[k] === 'string' && state[k].trim() !== '');
  const fromVersion = startVersion;

  const all = parseConventions(fs.readFileSync(conventionsPath, 'utf8'));
  for (const c of all) if (validVersion(c.since) === null) { console.error('upgrade-audit: bad Since in ' + c.id); process.exit(1); }
  for (const c of all) if (c.severity !== 'warn' && c.severity !== 'suggest') { console.error('upgrade-audit: bad Severity in ' + c.id + ': ' + c.severity + ' (warn or suggest)'); process.exit(1); }
  const afterFrom = (c) => fromVersion === null || compareVersions(c.since, fromVersion) > 0;
  // A run-once entry the project is owed is listed whatever the range, and one
  // its record says is done is never listed (issue #289; see onceSelection).
  const once = onceSelection(all, state, project, afterFrom);
  const inRange = all.filter(c => (c.always || afterFrom(c) || once.owed.has(c.id)) && !once.skip.has(c.id) && compareVersions(c.since, toVersion) <= 0);
  const owedIds = inRange.filter(c => once.owed.has(c.id)).map(c => c.id);

  // Inventory: everything the project owns in the toolkit folders, plus CLAUDE.md
  // and (for C-11, issue #179) the other files its sessions read.
  const promptFiles = [];
  for (const dir of PROJECT_PROMPT_DIRS) for (const rel of walkFiles(P(dir), dir, [])) if (rel !== SEED_RULES && /\.md$/.test(rel)) promptFiles.push(rel);
  const claudeMd = fs.existsSync(P('CLAUDE.md')) ? ['CLAUDE.md'] : [];
  const sessionFiles = SESSION_READ_FILES.map(([rel]) => rel).filter(rel => isFile(P(rel)));
  const scopeFiles = { 'prompt-files': promptFiles, 'claude-md': claudeMd, 'prompt-files+claude-md': [...promptFiles, ...claudeMd], 'prompt-files+session-files': [...promptFiles, ...sessionFiles] };
  const sessionSeverity = new Map(SESSION_READ_FILES);
  const notes = [];
  // The refuted record (issue #213): findings whose key it lists are left out
  // of the output below, and the summary counts them.
  const refutedFile = refutedRecordPath(project);
  const refutedRecord = refutedFile === null ? { status: 'absent', keys: new Set() } : readRefutedKeys(refutedFile);
  if (refutedRecord.status === 'unreadable') notes.push('the refuted record ' + refutedFile + ' could not be read, so it suppresses nothing this run');
  const retiredKeys = readRetiredKeys(pluginRoot);
  const localExists = fs.existsSync(P(LOCAL_SETTINGS));
  const local = readJson(P(LOCAL_SETTINGS), null);
  const localAllow = (local && local.permissions && Array.isArray(local.permissions.allow) ? local.permissions.allow : []).filter(p => typeof p === 'string');
  const exists = (rel) => fs.existsSync(P(rel));
  const migration = readMigration(P);
  const migrationName = () => { const to = migration ? validVersion(migration.to) : null; return to ? 'the ' + to + ' migration' : 'the migration from the copy-install'; };

  const findings = [];
  // Every receipt is decided by the checks runner, which since 8.0.0 refuses a
  // prose expect (review R1 of the 8.0.0 cycle). Each check below exits 0 only
  // while its finding stands, so the expect is that exit code; the sentence a
  // site writes as `shows` says what the output holds, for the reader.
  const emit = (f) => findings.push(f.receipt ? Object.assign({}, f, { receipt: Object.assign({}, f.receipt, { expect: { exit: 0 } }) }) : f);
  const claim = keyMaker();
  for (const c of inRange) {
    if (c.detector === 'regex') {
      const files = scopeFiles[c.scope] || [];
      for (const rel of files) {
        const lines = fs.readFileSync(P(rel), 'utf8').split(/\r?\n/);
        for (const pat of c.patterns) {
          let re; try { re = new RegExp(pat); } catch (e) { console.error('upgrade-audit: bad pattern in ' + c.id + ': ' + pat); process.exit(1); }
          lines.forEach((line, i) => {
            if (!re.test(line)) return;
            const { key, n } = claim(c.id + ':' + rel + ':' + digest(pat + '\n' + line));
            emit({ id: c.id, key, severity: c.severity, convention: c.title, file: { relPath: rel, line: i + 1 },
              what: (c.severity === 'warn' ? 'Should fix. ' : 'Optional. ') + rel + ' line ' + (i + 1) + ' is behind convention ' + c.id + ' (' + c.title + ').',
              fix: c.fix, since: c.since,
              receipt: { check: regexCheck(rel, line, n, pat), shows: 'line ' + (i + 1) + ' matches: ' + line.trim().slice(0, 120) } });
          });
        }
      }
    } else if (c.detector === 'seed-stamp') {
      if (fs.existsSync(P(SEED_RULES))) {
        const text = fs.readFileSync(P(SEED_RULES), 'utf8');
        const m = RULES_STAMP.exec(text);
        const stamped = m ? validVersion(m[1]) : null;
        const seedAbs = path.join(pluginRoot, RULES_SEED);
        const seedText = stamped === null ? null : readText(seedAbs);
        // A stamp at or above the plugin version is current, as it always was.
        // An older stamp is a finding only when the text differs from the
        // shipped seed (review fix R4): every release moves the stamp, so the
        // stamp alone would report every project on every release. With no
        // shipped seed to compare, or no usable stamp, the stamp alone decides.
        const behind = stamped === null || compareVersions(stamped, toVersion) < 0;
        if (behind && stamped !== null && seedText === null) notes.push(c.id + ': no shipped seed/rules-toolkit.md under the plugin root, so the rules text was not compared and the stamp alone decides');
        if (behind && seedText !== null) {
          const at = text.split('\n').findIndex(l => RULES_STAMP.test(l)) + 1;
          if (!rulesMatchSeed(text, seedText)) emit({ id: c.id, key: claim(c.id + ':' + SEED_RULES + ':rules-text').key, severity: 'warn', convention: c.title, file: { relPath: SEED_RULES, line: at },
            what: 'Should fix. The seeded rules file\'s text differs from the rules seed this plugin (' + toVersion + ') ships: the seeded rules text changed since the project\'s copy (stamped ' + stamped + ') was written, or the project edited its copy. The comparison leaves the stamp line out of both files, so the seed file\'s own stamp plays no part.',
            fix: (c.fix || 'merge the shipped seed text into the rules file by hand and update its stamp, or delete the file and run /tk:setup for a fresh seed')
              + (seedText.split('\n').some(l => RULES_PROJECT_MARKER.test(l)) && !text.split('\n').some(l => RULES_PROJECT_MARKER.test(l))
                ? '; this file has no project marker: copy the seed\'s `<!-- Project section:` line to the end of the seeded text and move your own lines under it, where they are never compared' : ''), since: c.since,
            // Both halves of the detector: the stamp is still below the plugin
            // version (issue #179), and the text still differs. diff exits 1 on
            // a difference, so the check turns that 1 into a 0. An unreadable
            // input would make awk print nothing and diff exit 1 too, so both
            // files are tested first: a missing seed (a plugin update removed
            // its cache directory) or a run from the wrong directory fails the
            // receipt instead of confirming the finding.
            receipt: { check: 'if test -f ' + shq(seedAbs) + ' && test -r ' + shq(seedAbs) + ' && test -f ' + shq(SEED_RULES) + ' && test -r ' + shq(SEED_RULES)
                + ' ; then ' + stampBehindCheck(toVersion) + ' && { diff <(awk ' + shq(RULES_BODY_AWK) + ' ' + shq(seedAbs) + ') <(awk ' + shq(RULES_BODY_AWK) + ' ' + shq(SEED_RULES) + ') ; test $? -eq 1 ; } ; else echo ' + shq('receipt: cannot read the shipped seed or the project rules file') + ' >&2 ; false ; fi',
              shows: 'line ' + at + ' shows the stamp ' + stamped + ', below ' + toVersion + ' (the stamp check passes only while the stamp is below it); diff then prints the lines where the shipped seed (<) and the project copy (>) differ, with the stamp line and everything from the project marker down left out of both, trailing blanks and CR ignored; the check exits 0 only when they differ, and exits non-zero when either file cannot be read' } });
        } else if (behind) emit({ id: c.id, key: claim(c.id + ':' + SEED_RULES + ':stamp').key, severity: 'warn', convention: c.title, file: { relPath: SEED_RULES, line: 3 },
          what: 'Should fix. The seeded rules file is stamped ' + (stamped || 'with no usable version') + ' while the plugin is ' + toVersion + '.',
          fix: c.fix || 'delete the rules file and run /tk:setup for a fresh seed, or merge the new seed text by hand and update the stamp', since: c.since,
          receipt: { check: stampBehindCheck(toVersion), shows: 'the stamp line, whose version is below ' + toVersion + ' or not a usable version (or a line saying no line carries the stamp); the check exits 0 only then' } });
      }
    } else if (c.detector === 'dead-permissions') {
      const dead = localAllow.filter(p => deadPermission(p, exists));
      // The script each dead row names, which must still be gone; a legacy
      // shape names none and is dead as long as it is there.
      const scriptOf = (p) => (LEGACY_DEAD_PERMISSION.some(re => re.test(permissionRowKey(p))) ? '' : '.claude/scripts/' + ROW_SCRIPT_REL.exec(p)[1]);
      if (dead.length) emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':dead-rows').key, severity: 'suggest', convention: c.title, file: { relPath: LOCAL_SETTINGS },
        what: 'Optional. ' + dead.length + ' permission entr' + (dead.length === 1 ? 'y points' : 'ies point') + ' at scripts the plugin no longer places in the project.',
        fix: c.fix || 'remove them; the plugin commands carry their own allowed-tools', since: c.since,
        fields: [{ label: 'Entries', value: dead.join(' ; ') }],
        receipt: { check: allowRowsCheck('dead', dead.map(p => [p, scriptOf(p)])), shows: dead.length + ' line(s) reading dead: <row>, one per listed entry still in "permissions.allow" whose script is still gone' } });
    } else if (c.detector === 'permission-rows') {
      if (localExists && local === null) { notes.push(c.id + ' skipped: ' + LOCAL_SETTINGS + ' is not readable JSON'); continue; }
      // Rows compare by permissionRowKey (issue #179): Claude Code matches
      // `Bash(git status:*)` exactly as `Bash(git status *)`. A row counts as
      // present in any permissions list, allow, ask or deny, as setup counts it.
      const lists = settingsLists(local);
      const present = new Set([...lists.allow, ...lists.ask, ...lists.deny].map(permissionRowKey));
      // The offered-rows record shared with /tk:setup (issue #180): a row this
      // working copy was offered before is not reported again. It filters only
      // a file that exists, as setup does: a missing settings.local.json holds
      // no decision of the owner's. Unreadable, it counts as no record.
      const recordFile = localExists ? offeredRowsPath(project) : null;
      const record = recordFile === null ? { status: 'absent', keys: new Set() } : readOfferedRows(recordFile);
      const offered = record.status === 'ok' ? record.keys : new Set();
      // (a) Toolkit rows the project lacks, filtered exactly as setup filters
      //     the seed before its merge, so re-running /tk:setup adds each one.
      const seed = readJson(path.join(pluginRoot, 'seed', 'settings.local.json'), null);
      if (seed === null) notes.push(c.id + ': no shipped seed settings under the plugin root, missing rows not checked');
      else {
        const seedAllow = fillPluginCache(seed.permissions && Array.isArray(seed.permissions.allow) ? seed.permissions.allow : [], pluginRoot)
          .filter(p => typeof p === 'string' && !deadPermission(p, exists));
        const seedKeys = new Set();
        // A seed row is reported only when no list holds it and it was never offered here.
        const notYet = (k) => !present.has(k) && !offered.has(k);
        const missing = seedAllow.filter(p => { const k = permissionRowKey(p); if (seedKeys.has(k)) return false; seedKeys.add(k); return notYet(k); });
        if (!localExists) emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':no-file').key, severity: 'suggest', convention: c.title, file: { relPath: LOCAL_SETTINGS },
          what: 'Optional. The project has no ' + LOCAL_SETTINGS + ', so none of the toolkit\'s ' + seedAllow.length + ' permission rows are granted.',
          fix: 're-run /tk:setup, which writes the file from the shipped seed', since: c.since,
          receipt: { check: 'test ! -e ' + shq(LOCAL_SETTINGS) + ' && echo ' + shq('absent: ' + LOCAL_SETTINGS), shows: 'absent: ' + LOCAL_SETTINGS } });
        else if (missing.length) emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':missing-rows').key, severity: 'suggest', convention: c.title, file: { relPath: LOCAL_SETTINGS },
          what: 'Optional. ' + LOCAL_SETTINGS + ' lacks ' + missing.length + ' permission row' + (missing.length === 1 ? '' : 's') + ' the shipped toolkit seed carries, so those steps ask for permission.',
          fix: 're-run /tk:setup, which merges the missing toolkit rows into ' + LOCAL_SETTINGS + ' and keeps every row of yours', since: c.since,
          fields: [{ label: 'Missing rows', value: missing.join(' ; ') }],
          receipt: { check: absentRowsCheck('missing', missing.map(p => [p, ''])),
            shows: missing.length + ' line(s) reading missing: <row>, one per toolkit row that no permissions list (allow, ask or deny) holds in either spelling' } });
        // Seed ask rows the project lacks (issue #192): without them the broad
        // `Bash(git push *)` allow row lets a force push run unasked, so this is
        // its own Should fix finding, filtered like the allow rows above. The
        // harm clause follows from the rows (issue #216): the push sentence only
        // when a push-family row (a `git push` form, or the mirror remote) is
        // missing, and it names a force push or another push that deletes or
        // rewrites remote history, because the family holds delete, mirror and
        // prune rows too: an install missing only those still reads true (the
        // review of this change, R1). Any other row's harm is conditional, because the seed
        // allows no command those rows guard (only the bare `npm install`); the
        // ask row exists to keep asking when a project's own broader allow row
        // would match. A fixed sentence here was refuted by the audit's skeptic
        // on a run where the npm row was the only one missing.
        const seedAsk = (seed.permissions && Array.isArray(seed.permissions.ask) ? seed.permissions.ask : []).filter(p => typeof p === 'string');
        const missingAsk = seedAsk.filter(p => { const k = permissionRowKey(p); if (seedKeys.has(k)) return false; seedKeys.add(k); return notYet(k); });
        const pushFamily = missingAsk.some(p => /^Bash\(git (push|remote add) /.test(p));
        const askHarm = pushFamily
          ? 'so a force push, or another push that deletes or rewrites remote history, matches the allow row for git push and runs without asking.'
          : 'so any allow row that matches one of those commands lets it run without asking.';
        if (localExists && missingAsk.length) emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':missing-ask-rows').key, severity: 'warn', convention: c.title, file: { relPath: LOCAL_SETTINGS },
          what: 'Should fix. ' + LOCAL_SETTINGS + ' lacks ' + missingAsk.length + ' ask row' + (missingAsk.length === 1 ? '' : 's') + ' the shipped toolkit seed carries, ' + askHarm,
          fix: 're-run /tk:setup, which merges the missing rows into "permissions.ask" in ' + LOCAL_SETTINGS + ' and keeps every row of yours', since: c.since,
          fields: [{ label: 'Missing ask rows', value: missingAsk.join(' ; ') }],
          receipt: { check: absentRowsCheck('missing', missingAsk.map(p => [p, ''])),
            shows: missingAsk.length + ' line(s) reading missing: <row>, one per toolkit ask row that no permissions list (allow, ask or deny) holds in either spelling' } });
      }
      // (b) Rows the shipped retired list names, in either spelling:
      //     maintainer-only grants, old copy-install script rows and unscoped
      //     Skill rows an older seed wrote.
      if (retiredKeys === null) notes.push(c.id + ': no retired-permission-rows.txt under the plugin root, retired rows not checked');
      else {
        // A retired Skill row naming a command, skill or agent the project owns
        // is the project's own grant (the same exemption C-11 makes), so it stays.
        const owned = new Set(piecesUnder(P('.claude')));
        const ownRow = (p) => { const m = /^Skill\(([a-z0-9-]+)(:\*)?\)$/.exec(p); return m !== null && owned.has(m[1]); };
        const still = lists.allow.filter(p => retiredKeys.has(permissionRowKey(p)) && !ownRow(p));
        // One finding for every retired row (issue #198 undid #186's per-reason
        // groups). `Bash(npm install *)`, the one row a project might still need,
        // is not on the retired list at all, so nothing here asks to remove it.
        if (still.length) emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':retired-rows').key, severity: 'warn', convention: c.title, file: { relPath: LOCAL_SETTINGS },
          what: 'Should fix. ' + LOCAL_SETTINGS + ' still carries ' + still.length + ' permission row' + (still.length === 1 ? '' : 's') + ' the toolkit seed retired: grants for the toolkit\'s own repository or rows that no longer match anything.',
          fix: 'remove the listed rows from ' + LOCAL_SETTINGS + '; the current seed does not carry them and the plugin commands carry their own permissions', since: c.since,
          fields: [{ label: 'Retired rows', value: still.join(' ; ') }],
          receipt: { check: allowRowsCheck('retired', still.map(p => [p, ''])), shows: still.length + ' line(s) reading retired: <row>, one per listed row still in "permissions.allow"' } });
      }
      // (c) acceptEdits: a question, never an auto-fix, worded for where the key
      //     sits. The 7.0.x seed wrote it at the top level, where Claude Code
      //     does not document it (defaultMode belongs under permissions), so it
      //     may never have taken effect; under permissions it auto-accepts every
      //     file edit, which a user may have chosen. The rest of C-9 runs on every
      //     upgrade; this question is asked only when the range crosses the
      //     convention's Since (issue #179), so an answer is never asked twice.
      const modeAt = [];
      if (afterFrom(c) && local && local.defaultMode === 'acceptEdits') modeAt.push({ key: 'top',
        what: 'Optional. ' + LOCAL_SETTINGS + ' has a top-level "defaultMode": "acceptEdits", a leftover key an older toolkit seed wrote. Claude Code documents defaultMode under "permissions", so where it sits it may have no effect.',
        fix: 'a question for the user, never an auto-fix: ask whether to delete the leftover key, or move it under "permissions" if they want file edits auto-accepted; change nothing without their answer' });
      if (afterFrom(c) && local && local.permissions && local.permissions.defaultMode === 'acceptEdits') modeAt.push({ key: 'permissions',
        what: 'Optional. ' + LOCAL_SETTINGS + ' sets "defaultMode": "acceptEdits" under "permissions", which auto-accepts every file edit without a prompt.',
        fix: 'a question for the user, never an auto-fix: ask whether auto-accepting file edits is wanted; remove the key only on their answer' });
      if (modeAt.length) {
        const lineOf = defaultModeLines(fs.readFileSync(P(LOCAL_SETTINGS), 'utf8'));
        for (const { key: where, what, fix } of modeAt) {
          const at = lineOf[where];
          emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':default-mode-' + where).key, severity: 'suggest', convention: c.title, file: Object.assign({ relPath: LOCAL_SETTINGS }, at ? { line: at } : {}),
            what, fix, since: c.since,
            receipt: { check: defaultModeCheck(where), shows: 'the defaultMode line' + (at ? ' (line ' + at + ')' : '') + ', then "' + (where === 'top' ? 'top level' : 'under permissions') + ': acceptEdits"; the check exits 0 only while the key there still reads acceptEdits' } });
        }
      }
      // (d) Rows of the project's own a migration removed although their script
      //     stayed: 7.0.0 treated every .claude/scripts/ row as dead (7.0.1
      //     dropped one only when its script was gone), so a kept custom script
      //     lost its grant. Only the rows the migration record's
      //     deadPermissions list names are candidates (see lostRowCandidates),
      //     and one is reported only while no permissions list holds it in
      //     either spelling (a row the user moved to deny or ask stays where they
      //     put it) and the offered-rows record does not list it. The rows may
      //     carry this machine's absolute paths, so they appear only inside this
      //     project's own finding, never in a note.
      if (migration) {
        if (retiredKeys === null) notes.push(c.id + ': no retired-permission-rows.txt under the plugin root, rows a migration removed not checked');
        else {
          const lostRows = lostRowCandidates(P, project, migration, retiredKeys).filter(x => !present.has(x.key) && !offered.has(x.key));
          const n = lostRows.length;
          // Where else the rows can still be read: the migration's backup copy of
          // the file, named only for the rows it holds (it may be gone).
          const backupDir = safeRelPath(migration.backupDir);
          const backupKeys = new Set(settingsLists(backupDir ? readJson(P(backupDir + '/' + LOCAL_SETTINGS), null) : null).allow.map(permissionRowKey));
          const inBackup = lostRows.filter(x => backupKeys.has(x.key)).length;
          const them = (k) => (k === 1 ? 'it' : 'them');
          const source = 'the migration record ' + MIGRATION_REL + ' lists ' + them(n)
            + (inBackup === 0 ? '' : ', and the migration\'s backup copy of ' + LOCAL_SETTINGS + ' still has ' + (inBackup === n ? them(n) : inBackup + ' of them'));
          if (n) emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':lost-rows').key, severity: 'warn', convention: c.title, file: { relPath: LOCAL_SETTINGS },
            what: 'Should fix. ' + LOCAL_SETTINGS + ' lost ' + (n === 1 ? 'a permission row' : n + ' permission rows') + ' of the project\'s own: ' + migrationName() + ' removed '
              + (n === 1 ? 'it although the script it runs is' : 'them although the script each one runs is') + ' still in the project, so running ' + (n === 1 ? 'that script asks' : 'those scripts ask') + ' for permission again.',
            fix: 'add each listed row back to "permissions.allow" in ' + LOCAL_SETTINGS + ', exactly as listed (' + source + '); leave every other row as it is', since: c.since,
            fields: [{ label: 'Lost rows', value: lostRows.map(x => x.row).join(' ; ') }],
            receipt: { check: absentRowsCheck('restorable', lostRows.map(x => [x.row, x.rel])),
              shows: n + ' line(s) reading restorable: <row>, one per lost row whose script file exists and which no permissions list holds in either spelling' } });
        }
      }
    } else if (c.detector === 'seed-lines') {
      let keeps = null;
      const keepsScripts = () => (keeps === null ? (keeps = hasFilesUnder(P('.claude/scripts'))) : keeps);
      // (#179) The .claude/ paths of toolkit files a line may name: every one the
      // plugin's managed-paths.json lists (what the copy-installers placed in a
      // project) and every one the migration record's `removed` names. A line
      // naming one the project does not have points at nothing under the plugin.
      const managed = readJson(path.join(pluginRoot, MANAGED_PATHS), null);
      if (managed === null) notes.push(c.id + ': no ' + MANAGED_PATHS + ' under the plugin root, so only the migration record names removed toolkit paths');
      const toolkitPaths = new Set([...(managed && Array.isArray(managed.paths) ? managed.paths : []), ...(migration && Array.isArray(migration.removed) ? migration.removed : [])]
        .map(safeRelPath).filter(p => p !== null && p.startsWith('.claude/')));
      for (const sf of STALE_SEED_FILES) {
        const lines = readLines(P(sf.rel));
        if (lines === null) continue;
        const seedLines = readLines(path.join(pluginRoot, 'seed', sf.seed));
        const harmful = sf.harmful ? sf.harmful(lines) : new Map();
        const lastFileLevel = [...harmful].filter(([, level]) => level === 'file').map(([i]) => i).pop();
        const NEGATION = '!' + STATE_REL;
        // Why each line is stale, worked out for every line first, so the comment
        // lines above one stop at a line that has a finding of its own.
        const why = lines.map((line) => {
          if (line.trim() === '') return null;
          const named = claudePathTokens(line).filter(t => toolkitPaths.has(t));
          const absent = named.filter(t => !exists(t));
          const fragment = sf.fragment(line);
          const scripts = !!sf.scripts && sf.scripts(line);
          return fragment || (scripts && !keepsScripts()) || absent.length ? { named, absent, fragment, scripts } : null;
        });
        lines.forEach((line, i) => {
          if (line.trim() === '' || !(why[i] || harmful.has(i))) return;
          if (harmful.has(i)) {
            // A line that ignores the state file may be the user's own broad
            // pattern (.claude/, *.json), so it is never deleted: deleting it
            // would un-ignore everything else it covers. A pattern that
            // matches the file is kept with a negation after it; one that
            // matches the .claude folder cannot be negated (git never
            // re-includes a file inside an ignored folder), so it is a question.
            const dir = harmful.get(i) === 'dir';
            const { key, n } = claim(c.id + ':' + sf.rel + ':state-file:' + digest(line));
            emit({ id: c.id, key, severity: 'warn', convention: c.title, file: { relPath: sf.rel, line: i + 1 },
              what: 'Should fix. ' + sf.rel + ' line ' + (i + 1) + ' ignores ' + (dir ? 'the whole .claude folder, and with it ' : '') + STATE_REL + ', the state file the version guard and /tk:upgrade read, so it never reaches collaborators.',
              fix: dir
                ? 'a question for the user, never an auto-fix: git cannot re-include a file inside an ignored folder, so ask how they want the line narrowed (for `.claude/`, `.claude/*` keeps everything inside ignored) with `' + NEGATION + '` on a line after it; never delete the line'
                : 'keep the line and add `' + NEGATION + '` on a line after ' + (i === lastFileLevel ? 'it' : 'line ' + (lastFileLevel + 1) + ', the last line that ignores the state file') + ', which re-includes only the state file; never delete the line, which would un-ignore everything else it covers',
              since: c.since, fields: [{ label: 'Negation line', value: NEGATION }],
              // The fix keeps the line, so the line alone proves nothing after
              // it (issue #179): the receipt also judges the whole .gitignore.
              receipt: { check: stateFileCheck(sf.rel, line, n), shows: 'line ' + (i + 1) + ' matches: ' + line.trim().slice(0, 120) + '; the check exits 0 only while the .gitignore as a whole still ignores ' + STATE_REL } });
            return;
          }
          const w = why[i];
          // The comment lines directly above a stale .gitignore line belong to it
          // (issue #179): the v6.3.3 seed's correction-ledger comment named
          // .claude/scripts/pre-push-check.js on its last line, and flagging that
          // line alone stranded the four above it. The block stops at a blank, a
          // rule, or a line that has its own finding.
          let top = i;
          if (sf.comments) while (top > 0 && lines[top - 1].startsWith('#') && !why[top - 1] && !harmful.has(top - 1)) top--;
          let span = [top, i];
          let replacement = null;
          if (line.startsWith('#') && top < i) {
            // A comment block becomes the seed's comment lines above the rule
            // that follows it, or goes when the seed has none there.
            const below = lines[i + 1];
            if (below !== undefined && below.trim() !== '' && !below.startsWith('#')) replacement = seedCommentsAbove(below, seedLines);
          } else {
            const one = seedReplacement(line, seedLines);
            // A replaced line keeps the comment lines above it, which still
            // describe what replaces it.
            if (one !== null) { replacement = [one]; span = [i, i]; }
          }
          // The receipt: the line is still there, and one reason for the finding
          // still holds. A copy-install fragment is a reason for as long as the
          // line is there; a named toolkit path is one while any it names is
          // still missing; the .gitattributes scripts rule while the folder
          // still holds no files (hasFilesUnder: node_modules left out).
          const { key, n } = claim(c.id + ':' + sf.rel + ':line:' + digest(line));
          const reasons = w.fragment ? [] : w.named.map(t => 'test ! -e ' + shq(t))
            .concat(w.scripts ? ['! find -L .claude/scripts -type f ! -name node_modules ! -path ' + shq('*/node_modules/*') + ' 2>/dev/null | grep -q .'] : []);
          const range = span[0] === span[1] ? 'the line' : 'lines ' + (span[0] + 1) + ' to ' + (span[1] + 1);
          const plural = replacement !== null && replacement.length > 1;
          emit({ id: c.id, key, severity: 'suggest', convention: c.title, file: { relPath: sf.rel, line: i + 1 },
            what: 'Optional. ' + sf.rel + ' line ' + (i + 1) + (w.absent.length
              ? ' names ' + w.absent.join(' and ') + ', ' + (w.absent.length === 1 ? 'a toolkit file' : 'toolkit files') + ' this project does not have (the plugin keeps its own files outside the project), so the line points at nothing.'
              : ' is a line an older toolkit seed wrote that names the copy-install layout.')
              + (span[0] < i ? ' ' + (i - span[0] === 1 ? 'Line ' + (span[0] + 1) + ' directly above it is a comment line' : 'Lines ' + (span[0] + 1) + ' to ' + i + ' directly above it are comment lines') + ' that belong to it.' : ''),
            fix: replacement !== null
              ? 'replace ' + range + ' with the shipped seed\'s line' + (plural ? 's' : '') + ' (Seed line' + (plural ? 's below, in order' : ' below') + ')'
              : 'delete ' + range + ': the shipped seed has no line in ' + (span[0] === span[1] ? 'its' : 'their') + ' place',
            since: c.since,
            fields: replacement !== null ? [{ label: plural ? 'Seed lines' : 'Seed line', value: replacement.map(s => s.trim()).join(' ; ') }] : undefined,
            receipt: { check: lineCheck(sf.rel, line, n) + (reasons.length ? ' && { ' + reasons.join(' || ') + ' ; }' : ''),
              shows: 'line ' + (i + 1) + ' matches: ' + line.trim().slice(0, 120) + (reasons.length ? '; the check exits 0 only while ' + [w.named.length ? 'a toolkit path it names is still missing' : null, w.scripts ? '.claude/scripts/ still holds no files' : null].filter(Boolean).join(' or ') : '') } });
        });
      }
      // The toolkit's reports/ line (issue 325, ledger B7), named with the seed's
      // /reports/ in its place. A reports/ line of the project's own is never named.
      {
        const gi = readLines(P('.gitignore'));
        const at = gi === null ? -1 : toolkitReportsLine(gi);
        if (at !== -1) {
          const { key, n } = claim(c.id + ':.gitignore:reports-anchor:' + digest(gi[at]));
          emit({ id: c.id, key, severity: 'warn', convention: c.title, file: { relPath: '.gitignore', line: at + 1 },
            what: 'Should fix. .gitignore line ' + (at + 1) + ', reports/, is the line an older toolkit setup wrote. With no leading slash it ignores every folder named reports at any depth, a project folder such as src/reports/ included, so their files never reach git.',
            fix: 'replace the line with /reports/ (Seed line below), which ignores only the toolkit\'s own folder at the top; folders named reports deeper down then show in git again, so look at git status after the fix',
            since: c.since,
            fields: [{ label: 'Seed line', value: '/reports/' }],
            receipt: { check: lineCheck('.gitignore', gi[at], n), shows: 'line ' + (at + 1) + ' matches: reports/' } });
        }
      }
      // Lines of the project's own a 7.0.x migration dropped from a file it
      // replaced (a Git LFS rule in .gitattributes, say), still in the backup.
      // The receipt prints one `lost:` line per listed line that the backup
      // copy has and the live file lacks, both read as lineKey reads them (CR
      // dropped, a leading byte order mark dropped, blanks collapsed); a
      // missing live file lacks every line. stderr is redirected before the
      // input, so a missing file prints no shell error. It exits 0 only while it
      // printed a line (issue #179: a loop's own status was 0 with every line
      // back).
      for (const { rel, backup, lost } of lostProjectLines(P, migration, pluginRoot)) {
        const n = lost.length;
        const norm = (file) => "tr -d '\\r' 2>/dev/null < " + shq(file) + " | awk -v b=\"$b\" 'index($0, b) == 1 { $0 = substr($0, length(b) + 1) } { $1 = $1; print }' | grep -q -x -F -e \"$l\"";
        emit({ id: c.id, key: claim(c.id + ':' + rel + ':lost-lines').key, severity: 'warn', convention: c.title, file: { relPath: rel },
          what: 'Should fix. ' + rel + ' lost ' + (n === 1 ? 'a line' : n + ' lines') + ' of the project\'s own: ' + migrationName() + ' replaced the file with the toolkit seed and dropped '
            + (n === 1 ? 'it' : 'them') + '; the backup copy ' + backup + ' still has ' + (n === 1 ? 'it' : 'them') + '.',
          fix: 'append the listed line' + (n === 1 ? '' : 's') + ' back to ' + rel + ', exactly as listed; keep every line the file has now', since: c.since,
          fields: [{ label: 'Lost lines', value: lost.join(' ; ') }, { label: 'Backup copy', value: backup }],
          receipt: { check: "b=$(printf '\\357\\273\\277'); s=1; for l in " + lost.map(shq).join(' ') + '; do if ' + norm(backup) + ' && ! { ' + norm(rel) + '; }; then printf \'lost: %s\\n\' "$l"; s=0; fi; done; test "$s" -eq 0',
            shows: n + ' line(s) reading lost: <line>, one per listed line the backup copy has and ' + rel + ' lacks; the check exits 0 only while one is still lacking' } });
      }
      // A migration record git still tracks. A 7.0.x migration wrote the record
      // and projects committed it; 7.0.0 and 7.0.1 records list the permission
      // rows the migration removed, some with this machine's absolute paths, so
      // every later commit of the file carries them. 7.1.0's seed gitignores the
      // record, but ignoring a file never untracks one git already has. Git
      // itself decides (not a git repository, or no git at all: git() returns
      // null and nothing is reported), and the finding names only counts from
      // the record, never a row. The lost-row and lost-line checks read the
      // record from disk, so untracking it changes neither.
      const tracked = git(['ls-files', '--error-unmatch', '--', MIGRATION_REL], project);
      if (tracked !== null && tracked.split(/\r?\n/).includes(MIGRATION_REL)) {
        const rows = migration && Array.isArray(migration.deadPermissions) ? migration.deadPermissions.filter(p => typeof p === 'string') : null;
        const absolute = rows ? rows.filter(p => ABSOLUTE_IN_ROW.test(p)).length : 0;
        // Split the way the other C-10 findings split: a copy that spreads this
        // machine's paths through every commit does harm (warn); a copy in the
        // count format, or with no absolute path, is only clutter (suggest).
        const warn = absolute > 0;
        // Only a .gitignore reaches collaborators: .git/info/exclude and a
        // global excludes file (core.excludesFile) stay on this machine. Whether
        // a .gitignore ignores the record is git's answer from the .gitignore
        // files alone (issue #183): `ls-files -c -i --exclude-per-directory`
        // reads each folder's .gitignore, nested files, folder patterns and
        // negations included, and no other source. check-ignore -v, which also
        // judges a tracked file, only names the line: it reads every source, and
        // once this machine's own settings ignore the .claude folder it names
        // those instead of the project's line. Its verbose output is
        // `source:line:pattern<TAB>path`, the source relative to the top level
        // (an absolute or ../ path for a file outside the work tree), and it
        // also prints a winning `!` negation, which does not ignore the file.
        const why = git(['check-ignore', '-v', '--no-index', '--', MIGRATION_REL], project);
        const m = why === null ? null : /^(.*?):(\d+):(.*)\t/.exec(why.split(/\r?\n/)[0]);
        const listed = git(['ls-files', '-c', '-i', '--exclude-per-directory=.gitignore', '--', MIGRATION_REL], project);
        const inGitignore = listed !== null && listed.split(/\r?\n/).includes(MIGRATION_REL);
        const full = (git(['rev-parse', '--show-prefix'], project) || '') + MIGRATION_REL;
        const byGitignore = inGitignore && !!m && !m[3].startsWith('!') && (m[1] === '.gitignore'
          || (m[1].endsWith('/.gitignore') && full.startsWith(m[1].slice(0, -'.gitignore'.length))));
        const ignoredElsewhere = !inGitignore && !!m && !m[3].startsWith('!');
        // (A source git quotes, for unusual characters, never matches: the fix
        // then says a .gitignore ignores the file without naming its line.)
        const holds = rows === null
          ? (migration ? ' This copy holds no permission rows.' : '')
          : ' This copy lists ' + (rows.length === 1 ? '1 permission row' : rows.length + ' permission rows') + ', '
            + (absolute === 0 ? 'none with an absolute path' : absolute + (rows.length === 1 ? '' : ' of them') + ' with an absolute path on this machine') + '.';
        emit({ id: c.id, key: claim(c.id + ':' + MIGRATION_REL + ':tracked').key, severity: warn ? 'warn' : 'suggest', convention: c.title, file: { relPath: MIGRATION_REL },
          what: (warn ? 'Should fix. ' : 'Optional. ') + 'The migration record ' + MIGRATION_REL + ' is committed to git. It only matters on this machine (it pairs with the migration\'s backup folder, which git ignores), and older versions of it list this machine\'s permission rows, which every commit of the file would share.' + holds,
          fix: 'stop tracking the record and keep the file: run `git rm --cached ' + MIGRATION_REL + '` from the project root (the file stays on disk); '
            + (byGitignore
              ? m[1] + ' line ' + m[2] + ' already ignores the file, so it stays out of later commits'
              : inGitignore
                ? 'a .gitignore of the project already ignores the file, so it stays out of later commits'
                : 'add the seed\'s line `' + MIGRATION_REL + '` to .gitignore (re-running /tk:setup merges it) so it stays out of later commits'
                  + (ignoredElsewhere ? ' for every collaborator (git ignores it here only through this machine\'s own settings, .git/info/exclude or a global excludes file, which collaborators never get)' : ''))
            + '. Earlier commits keep their copy of the file; rewriting git history to remove it is a separate step the owner decides, never part of this fix.',
          since: c.since, fields: [{ label: 'Command', value: 'git rm --cached ' + MIGRATION_REL }],
          receipt: { check: 'git ls-files --error-unmatch -- ' + shq(MIGRATION_REL), shows: 'one line, ' + MIGRATION_REL + ', which git prints only because it tracks the file' } });
      }
    } else if (c.detector === 'unscoped-names') {
      const owned = new Set(piecesUnder(P('.claude')));
      const names = piecesUnder(pluginRoot).filter(n => !owned.has(n));
      if (!names.length) { notes.push(c.id + ': no command, skill or agent names under the plugin root'); continue; }
      const matchers = unscopedMatchers(names);
      for (const rel of scopeFiles[c.scope] || scopeFiles['prompt-files+claude-md']) {
        // A file a session reads carries its own severity (SESSION_READ_FILES);
        // every prompt file is warn.
        const severity = sessionSeverity.get(rel) || 'warn';
        const lines = fs.readFileSync(P(rel), 'utf8').split(/\r?\n/);
        // A lessons file records past work, so it is history as a whole (issue #187).
        if (HISTORY_FILES.has(rel)) continue;
        lines.forEach((line, i) => {
          if (HISTORY_LINE.test(line)) return;
          const tokens = unscopedTokens(line, matchers);
          if (!tokens.length) return;
          const { key, n } = claim(c.id + ':' + rel + ':' + digest(line));
          emit({ id: c.id, key, severity, convention: c.title, file: { relPath: rel, line: i + 1 },
            what: (severity === 'warn' ? 'Should fix. ' : 'Optional. ') + rel + ' line ' + (i + 1) + ' names a toolkit piece without the tk: scope (' + tokens.map(t => t.show).join(', ') + '), which does not resolve under the plugin.',
            fix: c.fix || 'scope the name with tk:', since: c.since,
            // The line itself (issue #179): a whole-file grep for the name also
            // matched docs/review.md on another line and outlived the fix.
            receipt: { check: lineCheck(rel, line, n), shows: 'line ' + (i + 1) + ' matches: ' + line.trim().slice(0, 120) } });
        });
      }
      // Bare Skill rows in the permissions list never match a tk: skill. A row
      // the retired list names is left to the permission-rows convention, whose
      // fix removes it.
      const nameSet = new Set(names);
      const bare = localAllow.filter(p => { const m = /^Skill\(([a-z0-9-]+)(:\*)?\)$/.exec(p); return m !== null && nameSet.has(m[1]) && !(retiredKeys && retiredKeys.has(permissionRowKey(p))); });
      if (bare.length) emit({ id: c.id, key: claim(c.id + ':' + LOCAL_SETTINGS + ':bare-skill-rows').key, severity: 'warn', convention: c.title, file: { relPath: LOCAL_SETTINGS },
        what: 'Should fix. ' + LOCAL_SETTINGS + ' carries ' + bare.length + ' Skill permission row' + (bare.length === 1 ? '' : 's') + ' without the tk: scope, which never match a plugin skill.',
        fix: 'scope each row with tk: (Skill(tk:<name>)), or drop it when the tk: row is already in the list', since: c.since,
        fields: [{ label: 'Rows', value: bare.join(' ; ') }],
        receipt: { check: allowRowsCheck('unscoped', bare.map(p => [p, ''])), shows: bare.length + ' line(s) reading unscoped: <row>, one per listed row still in "permissions.allow"' } });
    } else if (c.detector === 'agent-tools') {
      for (const rel of promptFiles.filter(r => r.startsWith('.claude/agents/'))) {
        const { name, description, toolsIdx, edits } = agentFrontmatter(fs.readFileSync(P(rel), 'utf8'));
        if (!JUDGE_ROLE.test((name || path.basename(rel, '.md')) + ' ' + description)) continue;
        if (toolsIdx >= 0 && !edits.length) continue;
        // The receipt reads the frontmatter as the detector does (issue #179): a
        // grep for any tools: line kept matching `tools: Read, Grep` after the
        // fix, and a list item anywhere in the body counted as a tool.
        emit({ id: c.id, key: claim(c.id + ':' + rel + ':edit-access').key, severity: 'warn', convention: c.title, file: { relPath: rel, line: toolsIdx >= 0 ? toolsIdx + 2 : 1 },
          what: 'Should fix. ' + rel + (toolsIdx >= 0 ? ' grants ' + edits.join(', ') + ' to a finder or judge role, so it can change files before any audit judges its output.' : ' declares no tools list, so its finder or judge role gets every tool, Edit included.'),
          fix: c.fix || 'declare tools: Read, Grep, Glob (Bash only for read-only checks); a finder or judge never edits', since: c.since,
          receipt: toolsIdx >= 0
            ? { check: 'awk ' + shq(TOOLS_EDIT_AWK) + ' < ' + shq(rel), shows: 'the frontmatter tools line and its list items, then an edit tool line naming Edit, Write or NotebookEdit; the check exits 0 only while an edit tool is in the list' }
            : { check: 'awk ' + shq(TOOLS_NONE_AWK) + ' < ' + shq(rel), shows: 'the frontmatter lines, none of them a tools: line; the check exits 0 only while the frontmatter has no tools line' } });
      }
    } else if (c.detector === 'review-kinds') {
      // Absent means the project adds no review kind: nothing to check.
      if (isFile(P(REVIEW_KINDS))) {
        const lines = fs.readFileSync(P(REVIEW_KINDS), 'utf8').split(/\r?\n/);
        const isRow = (l) => /^[ \t]*\|/.test(l);
        const isRule = (l) => isRow(l) && tableCells(l).every(x => /^:?-+:?$/.test(x));
        const agents = promptFiles.filter(r => r.startsWith('.claude/agents/')).map(rel => ({ rel, fm: agentFrontmatter(fs.readFileSync(P(rel), 'utf8')) }));
        lines.forEach((line, i) => {
          // The header is the row right above the rule line; both are skipped.
          if (!isRow(line) || isRule(line) || (i + 1 < lines.length && isRule(lines[i + 1]))) return;
          const at = { relPath: REVIEW_KINDS, line: i + 1 };
          const row = (slug, what, check, expect) => {
            const { key, n } = claim(c.id + ':' + REVIEW_KINDS + ':' + slug + ':' + digest(line));
            emit({ id: c.id, key, severity: 'warn', convention: c.title, file: at, what: 'Should fix. ' + REVIEW_KINDS + ' line ' + (i + 1) + ' ' + what,
              fix: c.fix || 'add the agent under .claude/agents/ with an output contract and no edit tools, fix the row\'s three cells, or remove the row', since: c.since,
              receipt: { check: lineCheck(REVIEW_KINDS, line, n) + (check ? ' && ' + check : ''), shows: 'line ' + (i + 1) + ' as written: ' + line.trim().slice(0, 120) + (expect ? '; ' + expect : '') } });
          };
          const cells = tableCells(line);
          if (cells.length !== 3) return row('cells', 'has ' + cells.length + ' cell(s), not the three /tk:review reads (What changed, Specialist, Finder agent), so the kind is never dispatched.');
          const m = /subagent_type\s*[=:]\s*["'`]?([A-Za-z0-9:_-]+)/.exec(cells[2]);
          if (!m) return row('agent-cell', 'names no agent in its third cell (expected `subagent_type=<name>`), so the kind is never dispatched.');
          const name = m[1];
          if (/:/.test(name)) return row('scoped', 'names `' + name + '`, a plugin agent: a project review kind names an agent of the project\'s own under .claude/agents/, and the toolkit\'s kinds are already in the table.');
          // The name a file declares wins; its file name counts only when it
          // declares none, which is how C-5 names an agent too.
          const hit = agents.find(a => (a.fm.name || path.basename(a.rel, '.md')) === name);
          if (!hit) return row('missing', 'names the agent `' + name + '`, which no file under .claude/agents/ defines, so /tk:review skips the kind.',
            '{ test ! -d .claude/agents || W=' + shq(name) + ' find .claude/agents -type f -name ' + shq('*.md') + ' -exec awk ' + shq(AGENT_NAMED_AWK) + ' {} + ; }',
            'the check exits 0 only while no agent file declares name: ' + name + ' in its frontmatter, or is named ' + name + '.md while declaring no name');
          // An agent C-5 covers by its role is left to C-5, but only in a run
          // where C-5 is in range. C-5 runs on every upgrade from 8.0.21
          // (#305); the test keeps this check reporting such an agent should
          // C-5 ever leave the range.
          if (inRange.some(x => x.detector === 'agent-tools') && JUDGE_ROLE.test((hit.fm.name || path.basename(hit.rel, '.md')) + ' ' + hit.fm.description)) return;
          if (hit.fm.toolsIdx >= 0 && !hit.fm.edits.length) return;
          row('edit-access', 'dispatches `' + name + '` (' + hit.rel + ') as a finder, and that agent ' + (hit.fm.toolsIdx >= 0 ? 'is granted ' + hit.fm.edits.join(', ') : 'declares no tools list, so it gets every tool, Edit included') + ': it can change files before the audit judges its findings. Its output contract is C-4\'s to judge.',
            'awk ' + shq(hit.fm.toolsIdx >= 0 ? TOOLS_EDIT_AWK : TOOLS_NONE_AWK) + ' < ' + shq(hit.rel),
            hit.fm.toolsIdx >= 0 ? 'then the agent\'s tools line with an edit tool in it; the check exits 0 only while one is there' : 'then the agent\'s frontmatter with no tools: line; the check exits 0 only while it has none');
        });
      }
    } else if (c.detector === 'agent-models') {
      const agents = promptFiles.filter(r => r.startsWith('.claude/agents/')).map(rel => ({ rel, fm: agentFrontmatter(fs.readFileSync(P(rel), 'utf8')) }));
      // The name an agent answers to: the one it declares, else its file name,
      // which is how C-12 finds the agent a review kind names.
      const answersTo = (a) => a.fm.name || path.basename(a.rel, '.md');
      const kinds = reviewKindNames(P);
      // An agent with no model follows CLAUDE_CODE_SUBAGENT_MODEL. Reported once
      // per file, when its role or a review kind says it judges work; a model
      // line with any value is the project's choice.
      for (const a of agents) {
        if (a.fm.model) continue;
        const role = JUDGE_ROLE.test(answersTo(a) + ' ' + a.fm.description);
        if (!role && !kinds.has(answersTo(a))) continue;
        emit({ id: c.id, key: claim(c.id + ':' + a.rel + ':no-model').key, severity: 'warn', convention: c.title, file: { relPath: a.rel, line: 1 },
          what: 'Should fix. ' + a.rel + ' declares no model, so ' + (role ? 'this finder or judge role' : 'the agent a review kind in ' + REVIEW_KINDS + ' names') + ' follows CLAUDE_CODE_SUBAGENT_MODEL whenever a user sets it, which can move it below the session model whose work it judges.',
          fix: 'add model: inherit to its frontmatter to keep it on the session model, or name the model you want', since: c.since,
          receipt: { check: 'awk ' + shq(MODEL_NONE_AWK) + ' < ' + shq(a.rel), shows: 'the frontmatter lines, none of them a model: line with a value; the check exits 0 only while the frontmatter declares no model' } });
      }
      // Dispatch lines. A bare name an agent of the project's own answers to is
      // that agent, never the toolkit's, so it is left alone.
      const owned = new Set(agents.map(answersTo));
      for (const rel of promptFiles) {
        const lines = fs.readFileSync(P(rel), 'utf8').split(/\r?\n/);
        lines.forEach((line, i) => {
          if (/^\s*\|/.test(line)) return; // a table row names agents; it dispatches none
          const seen = new Set();
          for (const m of line.matchAll(C14_TARGET)) {
            const name = m[2];
            if ((!m[1] && owned.has(name)) || seen.has(name)) continue;
            seen.add(name);
            const judge = C14_JUDGES.includes(name);
            const [from, to] = c14Block(lines, i);
            if (c14Names(lines, i, from, to, judge) !== judge) continue;
            // The receipt finds its line by text and by which line of that text
            // it is, counted from the top, so of two identical lines it reads
            // its own even when only one of them is a finding.
            const occurrence = lines.slice(0, i + 1).filter(l => l === line).length;
            emit({ id: c.id, key: claim(c.id + ':' + rel + ':' + (judge ? 'judge-call' : 'finder-call') + ':' + name + ':' + digest(line)).key, severity: 'warn', convention: c.title, file: { relPath: rel, line: i + 1 },
              what: judge
                ? 'Should fix. ' + rel + ' line ' + (i + 1) + ' names a model for ' + name + ', a toolkit judge: a model named in a call overrides the judge\'s model: inherit, which can move it below the work it judges.'
                : 'Should fix. ' + rel + ' line ' + (i + 1) + ' dispatches ' + name + ' with no model, so it runs on that agent file\'s model from any session, and from a session below that model it works above the judges that audit it.',
              fix: judge
                ? 'take the model off the call; the judge stays on the session model through its own model: inherit'
                : 'pass model set to its models.perRole value from node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/session-init.js --models, where session, or a model above your own, means your own model family\'s alias',
              since: c.since,
              receipt: { check: c14CallCheck(rel, line, occurrence, judge), shows: 'the dispatch\'s block, one numbered line each; the check exits 0 only while the block ' + (judge ? 'names a model for the judge' : 'names no model for the finder') } });
          }
        });
      }
    } else if (c.detector === 'seed-blocks') {
      // (C-15) The seeded files of the project's own, block by block, against
      // the plugin's current seed and the history of what older seeds shipped.
      const historyText = readText(path.join(pluginRoot, 'seed', HISTORY_FILE));
      const history = historyText === null ? null : parseHistory(historyText);
      if (history === null) notes.push(c.id + ': no seed/' + HISTORY_FILE + ' under the plugin root, so older seed text is not recognised');
      const waits = 'a file of the project\'s own, so the edit waits for the batch page\'s approval';
      for (const sf of SEED_FILES) {
        // Read as scripts/seed-history.js hashed the history: the byte order
        // mark, a CR and trailing blanks dropped, or a file saved with any of
        // them would never match an older seed (review fix R10).
        const text = history === null ? null : readText(P(sf.rel));
        const lines = text === null ? null : normalizeLines(text);
        if (lines === null) continue;
        const seedText = readText(path.join(pluginRoot, 'seed', sf.seed));
        const seedLines = seedText === null ? null : normalizeLines(seedText);
        if (seedLines === null) { notes.push(c.id + ': no seed/' + sf.seed + ' under the plugin root'); continue; }
        const older = history.get(sf.rel);
        if (!older) continue;
        const seedPath = path.join(pluginRoot, 'seed', sf.seed);
        const current = blocksOf(sf.kind, seedLines);
        const currentHashes = new Set(current.map(b => hashLines(b.lines)));
        // The whole file first: one that is an older seed's line for line is
        // one finding, not one per block.
        const whole = fileHash(lines);
        const wholeHit = older.get(whole);
        if (wholeHit && wholeHit.kind === 'file' && whole !== fileHash(seedLines)) {
          emit({ id: c.id, key: claim(c.id + ':' + sf.rel + ':file').key, severity: 'suggest', convention: c.title, file: { relPath: sf.rel, line: 1 },
            what: 'Optional. ' + sf.rel + ' is, line for line, the file the ' + wholeHit.release + ' seed wrote, and the current seed\'s text differs.',
            fix: 'replace the file with the current seed, ' + seedPath + ', or keep it as it is: nothing in it is yours yet; ' + waits, since: c.since,
            fields: [{ label: 'Seed file', value: seedPath }],
            receipt: { check: blockCheck(sf.rel, 0, 0, whole), shows: 'the file\'s lines, numbered, then "hash ' + whole + '", the hash of the file as the ' + wholeHit.release + ' seed wrote it; the check exits 0 only while the hash still matches' } });
          continue;
        }
        for (const b of blocksOf(sf.kind, lines)) {
          const h = hashLines(b.lines);
          const hit = older.get(h);
          if (!hit || hit.kind !== 'block' || currentHashes.has(h)) continue;
          // The current seed's nearest block is the replacement; with none
          // near, the seed file itself is named.
          let near = null;
          let score = 0;
          for (const cb of current) { const s = similarity(b.lines, cb.lines); if (s > score) { score = s; near = cb; } }
          if (score < NEAR_BLOCK) near = null;
          const lineRange = (x) => (x.start === x.end ? 'line ' + x.start : 'lines ' + x.start + ' to ' + x.end);
          const range = lineRange(b);
          emit({ id: c.id, key: claim(c.id + ':' + sf.rel + ':block:' + h).key, severity: 'suggest', convention: c.title, file: { relPath: sf.rel, line: b.start },
            what: 'Optional. ' + sf.rel + ' ' + range + ' ' + (b.start === b.end ? 'is' : 'are') + ' a block the ' + hit.release + ' seed wrote (' + KIND_WORD[sf.kind] + '), and the current seed\'s text there differs.',
            fix: near
              ? 'replace ' + range + ' with ' + lineRange(near) + ' of the current seed, ' + seedPath + ' (Seed block below), or keep yours; ' + waits
              : 'the current seed has no block near this one: read ' + seedPath + ' and take the text that fits, or keep yours; ' + waits,
            since: c.since,
            fields: near
              ? [{ label: 'Seed file', value: seedPath + ' ' + lineRange(near) }, { label: 'Seed block', value: near.lines.map(s => s.trim()).join(' ; ') }]
              : [{ label: 'Seed file', value: seedPath }],
            receipt: { check: blockCheck(sf.rel, b.start, b.end, h), shows: range + ', numbered, then "hash ' + h + '", the hash of the block as the ' + hit.release + ' seed wrote it; the check exits 0 only while the hash still matches' } });
        }
      }
      // ${CLAUDE_PLUGIN_ROOT} outside the plugin: Claude Code expands it only in
      // the plugin's own files, so in a file of the project's it names nothing.
      // Every file a session reads at its severity, the detail and artifacts
      // files beside them, and the project's prompt files at warn.
      const seen = new Set();
      const rootFiles = SESSION_READ_FILES.concat([['LESSONS-detail.md', 'suggest'], ['artifacts/README.md', 'suggest']], promptFiles.map(r => [r, 'warn']));
      for (const [rel, severity] of rootFiles) {
        if (seen.has(rel) || !isFile(P(rel))) continue;
        seen.add(rel);
        const prompt = promptFiles.includes(rel);
        fs.readFileSync(P(rel), 'utf8').split(/\r?\n/).forEach((line, i) => {
          if (!line.includes(PLUGIN_ROOT_VAR)) return;
          const { key, n } = claim(c.id + ':' + rel + ':plugin-root:' + digest(line));
          emit({ id: c.id, key, severity, convention: c.title, file: { relPath: rel, line: i + 1 },
            what: (severity === 'warn' ? 'Should fix. ' : 'Optional. ') + rel + ' line ' + (i + 1) + ' names ' + PLUGIN_ROOT_VAR + ', which Claude Code expands only inside the plugin\'s own files, so from this file it points at nothing.',
            fix: 'replace ' + PLUGIN_ROOT_VAR + ' with the stable path ' + STABLE_PLUGIN_PATH + (prompt ? '' : '; ' + waits), since: c.since,
            receipt: { check: lineCheck(rel, line, n), shows: 'line ' + (i + 1) + ' matches: ' + line.trim().slice(0, 120) } });
        });
      }
    } else if (c.detector === 'lessons-shape') {
      // (C-16) The lessons index: one-liners, none of the toolkit's own, and no
      // bigger than its cap.
      const lines = readLines(P('LESSONS.md'));
      if (lines !== null) {
        const bullets = lessonBullets(lines);
        const waits = 'files of the project\'s own, so the edit waits for the batch page\'s approval';
        // An index over the cap (#281): every session start reads only its last
        // part, so the lessons above it are never read. Size only, as C-19 measures
        // a pasted file; the startup read uses the same boundary (bytes > cap).
        const size = fs.statSync(P('LESSONS.md')).size;
        if (size > LESSONS_CAP_BYTES) {
          emit({ id: c.id, key: claim(c.id + ':LESSONS.md:over-cap').key, severity: 'warn', convention: c.title, file: { relPath: 'LESSONS.md' },
            what: 'Should fix. LESSONS.md is ' + withCommas(size) + ' bytes, over the ' + withCommas(LESSONS_CAP_BYTES) + '-byte cap: every session start reads only its last ' + withCommas(LESSONS_CAP_BYTES) + ' bytes, so the lessons above them are never read, and a full read of an index this size costs a session more than the cap allows.',
            fix: 'retire lessons in the trim order under "Trimming the index" in ' + path.join(pluginRoot, 'skills', 'shared', 'toolkit-reference.md') + ' (node ' + path.join(pluginRoot, 'scripts', 'session-init.js') + ' --lessons lists the candidates a script can see), with the owner picking each cut; a retired lesson keeps its write-up in LESSONS-detail.md, except a lesson copied from the toolkit\'s own log, whose write-up goes with it; ' + waits, since: c.since,
            fields: [{ label: 'Size', value: withCommas(size) + ' of ' + withCommas(LESSONS_CAP_BYTES) + ' bytes' }],
            receipt: { check: 'find -H LESSONS.md -size +' + LESSONS_CAP_BYTES + 'c | grep .', shows: 'the file\'s path, printed only while it is over ' + withCommas(LESSONS_CAP_BYTES) + ' bytes; the check exits 0 only while it is' } });
        }
        // Write-ups in the index, while there is no detail file to hold them.
        const long = isFile(P('LESSONS-detail.md')) ? [] : bullets.filter(b => isLongBullet(b.text));
        if (long.length) {
          const n = long.length;
          emit({ id: c.id, key: claim(c.id + ':LESSONS.md:long-bullets').key, severity: 'warn', convention: c.title, file: { relPath: 'LESSONS.md', line: long[0].start },
            what: 'Should fix. LESSONS.md holds ' + (n === 1 ? 'a bullet' : n + ' bullets') + ' beyond one sentence or over ' + LONG_BULLET_CHARS + ' characters while LESSONS-detail.md is absent, so every session reads the write-ups instead of a one-line index.',
            fix: 'create LESSONS-detail.md from the plugin seed (' + path.join(pluginRoot, 'seed', 'LESSONS-detail.md') + ') and move each listed bullet\'s write-up there under the same bold lead, leaving one bold line in the index; ' + waits, since: c.since,
            fields: [{ label: 'Lines', value: long.map(b => String(b.start)).join(', ') }],
            receipt: { check: 'test ! -e LESSONS-detail.md && awk ' + shq(LONG_BULLETS_AWK) + ' < LESSONS.md', shows: 'one line per bullet beyond one sentence or over ' + LONG_BULLET_CHARS + ' characters, as <line>: <text>; the check exits 0 only while LESSONS-detail.md is absent and such a bullet remains' } });
        }
        // The toolkit's own lessons, carried in by a copy-install.
        const leadsPath = path.join(pluginRoot, 'seed', LEADS_FILE);
        const leadLines = readLines(leadsPath);
        if (leadLines === null) notes.push(c.id + ': no seed/' + LEADS_FILE + ' under the plugin root, so inherited lessons are not checked');
        else {
          const leads = new Set(leadLines.filter(l => l.trim() && !l.startsWith('#')).map(leadKey));
          const inherited = bullets.filter(b => b.lead && leads.has(leadKey(b.lead)));
          if (inherited.length) {
            const n = inherited.length;
            emit({ id: c.id, key: claim(c.id + ':LESSONS.md:inherited').key, severity: 'warn', convention: c.title, file: { relPath: 'LESSONS.md', line: inherited[0].start },
              what: 'Should fix. LESSONS.md carries ' + (n === 1 ? 'a lesson' : n + ' lessons') + ' of the toolkit\'s own: the copy-install\'s installer wrote the toolkit\'s lessons file into projects, so ' + (n === 1 ? 'it describes' : 'these describe') + ' the toolkit\'s history, not this project\'s.',
              fix: 'remove each listed bullet, and its write-up under the same bold lead in LESSONS-detail.md when it is there; keep any you rely on; ' + waits, since: c.since,
              fields: [{ label: 'Lines', value: inherited.map(b => String(b.start)).join(', ') }, { label: 'Leads', value: inherited.slice(0, 12).map(b => b.lead).join(' ; ') + (n > 12 ? ' ; and ' + (n - 12) + ' more' : '') }],
              // The leads as compared: a closing period or colon set aside, case ignored.
              receipt: { check: 'grep -v ' + shq('^#') + ' -- ' + shq(leadsPath) + ' | sed ' + shq('s/[.:!]*$//') + ' | grep -n -i -F -f - -- LESSONS.md', shows: 'each LESSONS.md line that holds a lead from the toolkit\'s own lessons list, numbered; the check exits 0 only while one remains' } });
          }
        }
      }
    } else if (c.detector === 'lessons-merge') {
      // (C-18) The lessons files keep both sides on a merge. Git answers for
      // both names, so a rule in any attributes file git reads counts; only a
      // lessons file the project has raises the finding, and the fix lists a
      // line for each name git does not merge with union, so a detail file that
      // /tk:document creates later is covered too.
      const present = LESSONS_MERGE_FILES.filter(rel => isFile(P(rel)));
      if (present.length) {
        const out = git(['check-attr', 'merge', '--'].concat(LESSONS_MERGE_FILES), project);
        if (out === null) notes.push(c.id + ': git check-attr did not run (no git, or not a git repository), so the lessons files\' merge rule is not checked');
        else {
          const union = (rel) => out.split('\n').includes(rel + ': merge: union');
          const flagged = present.filter(rel => !union(rel));
          const add = LESSONS_MERGE_FILES.filter(rel => !union(rel)).map(lessonsMergeLine);
          if (flagged.length) {
            const n = flagged.length;
            const attrs = isFile(P('.gitattributes'));
            emit({ id: c.id, key: claim(c.id + ':.gitattributes:lessons-merge').key, severity: c.severity, convention: c.title, file: { relPath: '.gitattributes' },
              what: (c.severity === 'warn' ? 'Should fix. ' : 'Optional. ') + flagged.join(' and ') + (n === 1 ? ' is' : ' are') + ' not merged with git\'s union driver, so two branches that each add a lesson conflict there, and a conflict fixed by hand can drop either side.',
              fix: 'append the listed lines to .gitattributes' + (attrs ? '' : ' (create the file)') + ', under the listed comment line, and leave every other line as it is', since: c.since,
              fields: [{ label: 'Comment line', value: LESSONS_MERGE_COMMENT }, { label: 'Lines', value: add.join(' ; ') }],
              receipt: { check: 'git check-attr merge -- ' + flagged.map(shq).join(' ') + ' | grep -v -e ' + shq(': merge: union$'), shows: 'one line per lessons file whose merge attribute is not union; the check exits 0 only while one remains' } });
          }
        }
      }
    } else if (c.detector === 'paste-size') {
      // (C-19) Each project file a stage pastes whole, measured against the
      // paste limit. Size only: the text is never read, an absent file is no
      // finding, and a file nothing pastes is never measured. The receipt's
      // find follows a linked path (-H) as cat does when it pastes the file.
      for (const rel of pastedProjectFiles(pluginRoot)) {
        if (!isFile(P(rel))) continue;
        const size = fs.statSync(P(rel)).size;
        if (size <= PASTE_LIMIT) continue;
        emit({ id: c.id, key: claim(c.id + ':' + rel + ':paste-size').key, severity: c.severity, convention: c.title, file: { relPath: rel },
          what: (c.severity === 'warn' ? 'Should fix. ' : 'Optional. ') + rel + ' is ' + withCommas(size) + ' bytes, over the ' + withCommas(PASTE_LIMIT) + '-byte paste limit: a stage pastes it whole, and Claude Code replaces a pasted output over about 30,000 bytes with a 2 KB preview, so the stage runs with only the start of this file and skips the rest without a trace.',
          fix: c.fix, since: c.since,
          receipt: { check: 'find -H ' + shq(rel) + ' -size +' + PASTE_LIMIT + 'c | grep .', shows: 'the file\'s path, printed only while it is over ' + withCommas(PASTE_LIMIT) + ' bytes; the check exits 0 only while it is' } });
      }
    } else if (c.detector === 'local-edits') {
      // The evidence of a local edit is the copy-install's own record: the
      // migration file lists the path, and the manifest the old installer wrote
      // (kept in the backup folder) holds the hash it installed, which the
      // backup copy no longer matches. The current plugin copy is never the
      // base: it also carries every toolkit change since that install.
      const mig = migration;
      const from = validVersion(mig && mig.from) || validVersion(state && state.previousVersion);
      const backupDir = mig ? safeRelPath(mig.backupDir) : null;
      const manifestBackup = backupDir ? backupDir + '/' + MANIFEST_REL : null;
      let skipped = 0;
      for (const m of (mig && Array.isArray(mig.modified) ? mig.modified : [])) {
        const rel = m ? safeRelPath(m.rel) : null;
        if (rel === null) { skipped++; continue; }
        const backup = safeRelPath(m.backup);
        const tagged = from ? TOOLKIT_REPO_URL + '/blob/v' + from + '/' + rel : null;
        // The record and the manifest hold the path as it was written, so the
        // greps look for that spelling as it sits in a JSON file (a Windows
        // backslash doubled); the backup file itself is opened by its
        // normalized path, which bash takes on every platform.
        const recorded = JSON.stringify(m.rel).slice(1, -1);
        const checks = ['grep -n -F -e ' + shq(recorded) + ' -- ' + MIGRATION_REL];
        const hashes = backup && manifestBackup && fs.existsSync(P(backup)) && fs.existsSync(P(manifestBackup));
        if (hashes) {
          checks.push('grep -n -F -e ' + shq('"' + recorded + '": "') + ' -- ' + shq(manifestBackup));
          // The backup's hash line, kept only while it differs from the hash
          // the manifest recorded, so the chain exits 0 only while the edit is
          // still there: the expect is an exit code, never a judged sentence.
          const files = (readJson(P(manifestBackup), null) || {}).files;
          const installed = files && typeof files === 'object' && typeof files[m.rel] === 'string' && /^[0-9a-f]{64}$/.test(files[m.rel]) ? files[m.rel] : null;
          checks.push("tr -d '\\r' < " + shq(backup) + ' | { sha256sum 2>/dev/null || shasum -a 256; }' + (installed ? ' | grep -v -F -e ' + shq(installed) : ''));
        }
        // The convention's fix and the tagged base are two sentences.
        const baseFix = c.fix || 'compare your backup with the toolkit file at the tag it came from, never with the current plugin copy';
        const where = from ? 'the ' + from + ' copy-install' : 'a copy-install';
        // A file C-10 checks for lost lines (REPLACED_ON_MIGRATION, today only
        // .gitattributes) is not a toolkit script: the plugin ships no copy of
        // it (setup records its pluginCopy as null), it belongs to the project,
        // and a 7.0.x migration replaced it with the toolkit seed. "File it
        // upstream or carry it as a project-owned script" is wrong advice there,
        // so its fix says whose file it is and claims only what was checked.
        // With the backup copy, C-10 compared it line by line: the fix names how
        // many lines C-10 lists to put back, or says it found none and what it
        // does not count. Without the backup copy nothing was compared, so the
        // fix says the toolkit cannot tell and asks the user to check. The
        // finding is reworded rather than suppressed in favour of C-10, which
        // lists only lines still missing, so the record's evidence stays in the
        // audit either way. Every other entry (artifacts/README.md, VERSION,
        // anything under .claude/) has no line-level check behind it, so it
        // keeps the convention's advice and its tagged base unchanged.
        const replaced = REPLACED_ON_MIGRATION.find(x => x.rel === rel);
        const replacedCopy = replaced ? replacedBackup(P, migration, rel) : null;
        let ownFix = null;
        if (replaced) {
          const head = rel + ' belongs to the project, not the toolkit, so nothing goes upstream and nothing is carried as a script: the migration replaced it with the toolkit seed';
          const found = replacedCopy ? lostProjectLines(P, migration, pluginRoot).find(x => x.rel === rel) : null;
          const k = found ? found.lost.length : 0;
          ownFix = !replacedCopy
            ? head + ', and its backup copy is gone, so the toolkit cannot tell which lines were the project\'s. Ask the user to check whether a rule of theirs (a Git LFS line, for example) is missing from ' + rel + ', and add back any they name.'
            : k
              ? head + ' and dropped ' + (k === 1 ? 'a line' : k + ' lines') + ' of yours that the backup copy ' + replacedCopy + ' still has. Append back the ' + (k === 1 ? 'line' : k + ' lines') + ' the C-10 finding for ' + rel + ' lists.'
              : head + '. C-10 compared the backup copy ' + replacedCopy + ' with the live file and lists no line to put back: every line of the backup copy is blank, a comment, or already in the live file, the shipped seed, or a copy of the file an earlier toolkit release shipped.';
        }
        emit({ id: c.id, key: claim(c.id + ':' + rel).key, severity: 'warn', convention: c.title, file: { relPath: rel },
          what: 'Should fix. ' + rel + (replaced ? ', a file of the project\'s own, carried a local edit the toolkit seed replaced during the migration from ' : ' carried a local edit the plugin copy replaced during the migration from ') + where + '.',
          fix: replaced ? ownFix : tagged ? baseFix.replace(/[.\s]+$/, '') + '. Base for your backup: ' + tagged : baseFix, since: c.since,
          fields: [{ label: 'Your copy', value: backup || '(no backup recorded)' },
            { label: 'Toolkit copy it came from', value: tagged || '(no usable copy-install version recorded)' }],
          receipt: { check: checks.join(' && '),
            shows: hashes ? 'the migration record lists the file; the manifest line holds the hash the copy-install wrote, and the hash of your backup copy printed after it differs, which is the local edit'
              : 'the migration record lists the file as locally modified' } });
      }
      if (skipped) notes.push(c.id + ': skipped ' + skipped + ' migration record(s) whose path is not a plain project path');
    }
  }
  // A finding the audit killed on an earlier upgrade stays out while its key,
  // which digests the text it is about, is unchanged; a whole-file key never
  // suppresses, whatever the record holds. The summary says how many.
  const reported = findings.filter(f => !(isContentKey(f.key) && refutedRecord.keys.has(f.key)));
  const suppressed = findings.length - reported.length;
  // A call-back runs its finding's own check and prints nothing else: no
  // finding lines, no notes, no summary.
  if (opts.receipt !== null) { runOneReceipt(project, reported, opts.receipt); return; }
  const from = opts.from ? validVersion(opts.from) : '';
  for (const f of reported) process.stdout.write(JSON.stringify(callBacks ? withCallBack(f, from, toVersion) : f) + '\n');
  const start = fromVersion || (unusableRecord ? 'start (the recorded version is unusable)' : 'start');
  for (const n of notes) console.error('upgrade-audit: ' + n);
  console.error('upgrade-audit: ' + reported.length + ' candidate finding(s); ' + inRange.length + ' of ' + all.length + ' convention(s) in range ' + start + ' -> ' + toVersion + (inRange.length ? ' [' + inRange.map(c => c.id).join(', ') + ']' : '') + (owedIds.length ? '; ' + owedIds.length + ' run-once check(s) owed [' + owedIds.join(', ') + ']' : '') + '; ' + promptFiles.length + ' project-owned prompt file(s); ' + suppressed + ' suppressed by the refuted record');
  // Zero findings over an empty range is the run that reads the same whether
  // the plugin is current or five releases behind: the range is measured
  // against the INSTALLED plugin and never against the latest release (#203).
  // Gate on `fromVersion`, not on `start`, which falls back to a sentence when
  // no usable version was recorded and must never read as equal to toVersion.
  // Compare as versions, not as text, the way every other check in this file
  // does: validVersion accepts `7.1` and a `-rc` suffix, and string equality
  // would call those different from `7.1.0` and so stay silent on exactly the
  // empty range this line exists for. compareVersions returns null when either
  // value is unusable, which is never 0, so it carries the old guard too.
  // A run-once check still owed is work this run has, so the line stays out.
  if (reported.length === 0 && owedIds.length === 0 && compareVersions(fromVersion, toVersion) === 0) {
    console.error('upgrade-audit: nothing changed here. If you expected it to, the plugin itself may be older than the latest release: ' + PLUGIN_UPDATE_STEPS + '.');
  }
  // Last, so it is the line a reader sees: these receipts will not pass the
  // checks runner. With no finding there is no receipt to fail, and no stop.
  if (staleLink !== null && reported.length) { console.error(staleLink); process.exit(1); }
}

// The seeded-block and lessons readers, for scripts/seed-history.js (the
// maintainer script that writes the two history seeds) and its tests, so the
// history is hashed exactly as the audit hashes a project's file. The audit
// itself runs only when this script is invoked.
module.exports = { SEED_FILES, LESSON_SOURCES, HASH_LENGTH, normalizeLines, hashLines, fileHash, blocksOf, similarity, lessonBullets, leadKey, isLongBullet, LONG_BULLET_CHARS, SENTENCE_BREAK, parseHistory, isContentKey };

if (require.main === module) main();
