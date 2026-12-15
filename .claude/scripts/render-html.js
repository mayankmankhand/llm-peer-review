#!/usr/bin/env node
'use strict';
//
// render-html.js - inject a compact findings JSON into a prebuilt HTML shell and
// write a self-contained artifact: uniquely-timestamped by default, or
// identity-keyed with --stable. (issues #120, #127, #129)
//
// Why this exists:
//   Toolkit commands (/review, /document, /explore, /ask-*, /audit-html) used to
//   make Claude hand-write the entire ~13KB HTML file - all CSS, structure, and
//   every finding card - as model output. That was slow (#120). Worse, the files
//   were named by date only, so a same-day re-run collided; Claude's Write tool
//   refuses to overwrite a file it has not read this session, forcing a
//   Read-then-Write of the old file and doubling the cost (#127, and a second
//   cause of #120).
//
//   This script flips the model: Claude emits ONLY the small JSON payload. The
//   boilerplate lives once in a prebuilt shell (.claude/skills/shared/shells/
//   <shell>-shell.html). This script reads the shell, inlines the shared design
//   tokens (tokens.css) and the JSON data into the shell's two slots, computes a
//   YYYY-MM-DD-HHMMSS filename (collision-proof, with a -N guard for same-second
//   runs), and writes the file. A script overwriting a file has no
//   "read-before-overwrite" constraint, so the Read-then-Write cycle is gone.
//
//   The output is a single self-contained file: inline CSS, inline JSON, inline
//   renderer JS. No CDN, works offline on file://.
//
//   The page's <title> is taken from the payload ("title", or "topic" for the
//   debate and explore shells) so each artifact carries its own name rather than
//   the shell's generic default. That tag is the page identity in a browser tab
//   and, when the artifact is published to a hosted page, its name there too.
//
// Usage:
//   node .claude/scripts/render-html.js --shell <review|debate|document|explore|audit|plan|docview> \
//                                       --name <basename> [--data <file>] \
//                                       [--out-dir <dir>] [--stable] [--no-abs]
//   echo '<json>' | node .claude/scripts/render-html.js --shell review --name review --stable
//
//   Artifact index (issue #154; stamp and sync from the holistic pass) - three
//   extra modes that do not render anything:
//   node .claude/scripts/render-html.js --index-add --type <shell> --name <name> \
//                                       [--local <path>] --url <url>
//   node .claude/scripts/render-html.js --index-url --name <name>
//   node .claude/scripts/render-html.js --index-sync
//
//   --index-add   append one JSONL row {at, type, name, local, url} to
//                 artifacts/html/index.jsonl (the log of every artifact
//                 published to a hosted page). Timestamps itself, so callers
//                 never shell out to `date`. When --local names a file that
//                 exists, it also stamps that file (see "The hosted stamp"
//                 below); a missing file is a one-line stderr warning and the
//                 row is still appended. --local is optional, but when given it
//                 must name an .html (or .htm) mirror and resolve under the
//                 repo root, through any symlink, or the command fails before
//                 anything is written. --url must be an https:// URL with no
//                 whitespace, quotes, backslash, or angle brackets: it is
//                 written into an HTML comment, so nothing that could close
//                 the comment is admitted.
//   --index-url   print the most recently recorded URL for --name, or nothing at
//                 all when there is no record. Exit 0 either way, so an absent
//                 index reads as "no record" rather than an error.
//   --index-sync  regenerate every stamp from the index: newest row per local
//                 file wins, one stamp per file that still exists. Prints
//                 "index-sync: <n> stamped, <m> missing" on stdout, with
//                 ", <k> skipped" appended only when a row was refused (not an
//                 .html mirror, or resolving outside the repository), lists
//                 the missing and skipped paths on stderr, and exits 0 either
//                 way.
//
//   node .claude/scripts/render-html.js --fold-cycle --branch <b>
//   --fold-cycle  fold a landed branch's cycle page into the main cycle page
//                 and print one JSON line (issue #269; the block that runs it
//                 sits beside --standing and says what it merges).
//
//   The hosted stamp. After a publish, line 1 of the local mirror is
//     <!-- hosted: <url> -->
//   and the file's own first line (the doctype) becomes line 2. The index row
//   is the record; the stamp is a derived copy of it, there so anyone opening
//   the local file finds its hosted page without opening the index. Mirrors
//   are never hand-edited: a URL changes by appending a row (--index-add), and
//   --index-sync catches every mirror up to the index. The stamp is one short
//   line so the <title> stays inside the first 8KB the hosted publisher scans.
//
//   --shell    which template under .claude/skills/shared/shells/ to use
//   --name     filename prefix, e.g. review and cycle (the standing pages, with
//              --stable; note --shell document renders under the name `cycle`),
//              debate-gpt, explore-<slug>, audit-html, PLAN-issue-<n>. The
//              timestamp is appended unless --stable is set.
//   --data     path to a JSON file. If omitted or "-", JSON is read from stdin.
//   --out-dir  output directory. Default: artifacts/html. Resolved against the
//              current working directory (relative or absolute both work) and
//              created if missing. Lets plan views land in plans/ instead.
//   --no-abs   strip the paths that identify this machine out of the payload
//              before rendering (issue #155 item 2): every absPath key goes, and
//              in ordinary text the repo root becomes a relative path and the
//              home directory becomes "~", both as a prefix (~/...) and as a
//              bare whole token (holistic review, R14); /tmp and /usr are left
//              alone. Five shells turn a finding's file reference into a
//              vscode://file/<absPath> editor link, so a rendered page carries
//              this machine's directory layout and account name. That is
//              harmless in a local file and is a disclosure once the page is
//              published, so the publish path passes this flag and the local
//              fallback does not. Each of the five shells treats a missing
//              absPath as "render this reference as plain text" rather than
//              building an editor link from the relative path, which would leak
//              nothing but be dead for every viewer. A file object that carried
//              only absPath gets a relPath derived from it first - repo-relative
//              under the main or working copy, "external file" elsewhere - so
//              the reference is not hidden (holistic review, R27). Images are
//              embedded as data: URIs BEFORE the strip runs, so a screenshot
//              under the home directory still embeds (holistic review, R1). See
//              "Viewing the Artifact" in .claude/skills/shared/html-viewing.md.
//   --stable   write exactly <name>.html in the out dir - no timestamp, no -N
//              collision guard - overwriting any existing file. This exists for
//              identity-keyed outputs that pair with a markdown file and are
//              REPLACED on re-run, like plans/PLAN-issue-<n>.html next to
//              PLAN-issue-<n>.md: a re-plan must refresh the one view, not pile
//              up timestamped copies. (issue #129)
//
// Output: writes <out-dir>/<name>-<timestamp>.html, or <out-dir>/<name>.html with
//   --stable (out-dir defaults to artifacts/html under the CURRENT working
//   directory, i.e. the project root), and prints that path to stdout. The two
//   standing pages bound for that folder are the exception: a --stable review
//   or cycle page is written to the MAIN copy's artifacts/html from any
//   worktree, and a bare `--name review` becomes this branch's page (issue
//   #237; see standingPage below). Only the
//   path goes to stdout (callers capture it to hand to open-artifact.sh);
//   diagnostics go to stderr. Exit 0 on success, 1 on any error.
//
// Zero external dependencies (Node built-ins only), so it adds nothing to the
// quarantined .claude/scripts/package.json.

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

// A page is written only to a real file (issue 325, ledger I1). A link at the
// path, or a linked folder between the project and the path, sent the write to
// wherever the link pointed. The first link on the way, or null: every folder
// from the project down to the path when the path is inside the project, else
// the path alone.
function linkOnTheWay(file) {
  const abs = path.resolve(file);
  const root = process.cwd();
  const rel = path.relative(root, abs);
  const steps = [];
  if (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    let at = root;
    for (const part of rel.split(path.sep)) { at = path.join(at, part); steps.push(at); }
  } else {
    steps.push(abs);
  }
  for (const p of steps) {
    try { if (fs.lstatSync(p).isSymbolicLink()) return p; } catch (e) { return null; }
  }
  return null;
}
// Write text to a real file: refuse a link on the way, then write a new file
// beside the path and rename it over the path, so a link made between the check
// and the write is replaced, never written through.
function writeReal(file, text) {
  const link = linkOnTheWay(file);
  if (link) die('refused to write ' + file + ': ' + link + ' is a link, so the write would land wherever it points. Make it a real file or folder, then render again.');
  const tmp = path.join(path.dirname(file), '.' + path.basename(file) + '.' + process.pid + '-' + Date.now() + '.tmp');
  fs.writeFileSync(tmp, text, { encoding: 'utf-8', flag: 'wx' });
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch (e2) { /* already gone */ } throw e; }
}

function die(msg) {
  console.error('render-html.js: ' + msg);
  process.exit(1);
}

// --- parse args (no dependency on an arg-parsing library) ---
const argv = process.argv.slice(2);
const opts = {
  shell: '', name: '', data: '', outDir: 'artifacts/html', stable: false,
  noAbs: false,
  // index modes (issue #154; --index-sync from the holistic pass; --standing
  // and its --branch from issue #237; --fold-cycle from issue #269)
  indexAdd: false, indexUrl: false, indexSync: false, type: '', local: '', url: '',
  standing: false, branch: '', foldCycle: false
};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--shell') opts.shell = argv[++i] || '';
  else if (a === '--name') opts.name = argv[++i] || '';
  else if (a === '--data') opts.data = argv[++i] || '';
  else if (a === '--out-dir') opts.outDir = argv[++i] || '';
  else if (a === '--stable') opts.stable = true; // boolean flag, takes no value
  else if (a === '--no-abs') opts.noAbs = true; // boolean flag, takes no value
  else if (a === '--index-add') opts.indexAdd = true; // boolean flag
  else if (a === '--index-url') opts.indexUrl = true; // boolean flag
  else if (a === '--index-sync') opts.indexSync = true; // boolean flag
  else if (a === '--standing') opts.standing = true; // boolean flag
  else if (a === '--fold-cycle') opts.foldCycle = true; // boolean flag
  else if (a === '--branch') opts.branch = argv[++i] || '';
  else if (a === '--type') opts.type = argv[++i] || '';
  else if (a === '--local') opts.local = argv[++i] || '';
  else if (a === '--url') opts.url = argv[++i] || '';
  else die('unknown argument: ' + a);
}

// ==========================================================================
// Index modes (issue #154). These run INSTEAD of a render and return early.
//
// Why the index lives in this script rather than a shell one-liner or a new
// file: an `echo ... >>` append plus a `grep`/`tail` lookup would each need
// their own permission entry, and a brand-new script would need a permission
// entry AND matching copy steps in both installers (setup.sh and setup.ps1),
// which is exactly the mirror-drift trap that has bitten this repo before.
// This script is already permitted and already propagated, so extending it
// costs nothing downstream. It also keeps structural data in deterministic
// code rather than in model-composed shell.
//
//   Append one record (after a successful publish):
//     node .claude/scripts/render-html.js --index-add --type review \
//          --name review --local <path> --url <url>
//
//   Look up the most recent URL recorded for a name (used by the identity-keyed
//   types, plan and docview, to update their existing page instead of making a
//   new one). Prints the URL, or NOTHING when there is no record yet, so a
//   caller can branch on empty output. Exit 0 either way; a missing index file
//   is "no record", not an error.
//     node .claude/scripts/render-html.js --index-url --name PLAN-issue-154
//
//   Regenerate every mirror's line-1 stamp from the index (after a re-render
//   dropped one, a restored backup, or a row appended by hand):
//     node .claude/scripts/render-html.js --index-sync
//
// The file is append-only JSONL at artifacts/html/index.jsonl - one self-
// contained JSON object per line. It is never read-then-rewritten, so two
// sessions publishing at once cannot clobber each other's history, and it never
// grows a re-read cost the way a markdown table would.
// ==========================================================================
// The index is keyed to the REPOSITORY, not the working directory (issue #155
// item 5). A worktree is a second working copy of the same repo, so resolving
// against process.cwd() gave each worktree its own empty index: the --index-url
// lookup found no record for a plan that had already been published, and the
// identity-keyed types created a duplicate hosted page instead of updating the
// one that existed. `git rev-parse --git-common-dir` names the SHARED .git for
// the whole repo (".git" in the main copy, an absolute path to it from inside a
// worktree), so its parent is the main working copy in both cases.
//
// Falling back to cwd is deliberate rather than fatal: this script must stay
// usable outside a repo, and an index in the wrong place is a far smaller
// failure than a render that refuses to run. child_process is core Node, so
// this keeps the zero-dependency promise above.
//
// A submodule is the exception to "the parent of the shared .git" (review of
// #237, R2): its git folder lives inside the superproject at
// .git/modules/<name>, whose parent is a folder every submodule shares, so
// their indexes and standing pages overwrote one another. git records where
// such a working copy really is as core.worktree, relative to the git folder;
// when that is set, it names the main copy. An ordinary repository leaves it
// unset, so nothing changes there.
function mainRepoRoot() {
  try {
    const common = execProgram('git', ['rev-parse', '--git-common-dir'],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim();
    if (!common) return process.cwd();
    const commonAbs = path.resolve(process.cwd(), common);
    const worktree = gitRead(['--git-dir=' + commonAbs, 'config', '--get', 'core.worktree']);
    return worktree ? path.resolve(commonAbs, worktree) : path.dirname(commonAbs);
  } catch (e) {
    return process.cwd(); // not a repo, or no git on PATH
  }
}
const REPO_ROOT = mainRepoRoot();
const INDEX_PATH = path.resolve(REPO_ROOT, 'artifacts/html', 'index.jsonl');

// The working copy this command runs in. In the main copy it IS the repo root;
// in a worktree it is the worktree, whose own plans/ and artifacts/html/ hold
// the files a render there wrote. The index is shared (above), but the mirror
// is local to the copy that rendered it, so stamping must accept both roots:
// a worktree's artifact refused as "outside the repo" was the first thing the
// holistic-pass review caught in this design.
function workRoot() {
  try {
    const top = execProgram('git', ['rev-parse', '--show-toplevel'],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim();
    return top ? path.resolve(top) : process.cwd();
  } catch (e) {
    return process.cwd();
  }
}
const WORK_ROOT = workRoot();

// ==========================================================================
// The hosted stamp (holistic pass, plan Step 3). The index row is the record;
// line 1 of the local mirror carries a DERIVED copy of its URL:
//     <!-- hosted: https://claude.ai/code/artifact/... -->
// so anyone opening the local file, or grepping the directory, finds the page
// it was published to without opening the index. Mirrors are never hand-
// edited: a URL changes by appending a row (--index-add), and --index-sync
// regenerates every stamp from the index. Markdown twins (PLAN-*.md) are not
// stamped: Claude reads those.
//
// One short line, always the FIRST line. The hosted publisher scans only the
// first 8KB of a file for its <title>, so a stamp anywhere else, or a long
// one, could push the title out of that window and rename the page.
// ==========================================================================
// Admits a trailing CR: a mirror re-saved with CRLF line endings keeps its
// stamp, and without this the next publish saw no stamp and added a second one
// (holistic-pass review, R15).
const STAMP_RE = /^<!-- hosted: \S+ -->\r?$/;

function hostedStamp(url) { return '<!-- hosted: ' + url + ' -->'; }

// The stamp is one line inside an HTML comment, so a URL carrying whitespace
// or a comment-closing sequence could split the line or close the comment
// early and inject markup into every mirror. The old denylist named "-->" and
// missed "--!>", which browsers also treat as closing a comment (holistic-pass
// review, R12), so this is an allowlist instead: https, then no whitespace, no
// angle brackets, no quotes, no backslash. No caller in this repo publishes
// over plain http, and the hosted pages the stamp exists for are https only,
// so http is not admitted.
const STAMPABLE_URL_RE = /^https:\/\/[^\s<>"'`\\]+$/;
function stampableUrl(url) {
  return typeof url === 'string' && STAMPABLE_URL_RE.test(url);
}

// A stamp is an HTML comment on line 1, so it only belongs in an HTML file: a
// markdown twin, a JSON payload, or a script with a shebang would be corrupted
// by it, and nothing stopped a --local or a hand-written row from naming one
// (holistic-pass review, R14, R18). --index-add refuses anything else before
// the row is written; --index-sync skips such a row with a note.
function htmlMirror(p) {
  const ext = path.extname(p).toLowerCase();
  return ext === '.html' || ext === '.htm';
}

// --index-sync rewrites whichever files the index names, so a --local must
// never be able to point it at a file elsewhere on the disk: anything that
// resolves outside the repository is refused, at --index-add time (a die,
// before the row is written) and at sync time (skipped with a note). "The
// repository" means the main copy OR the working copy this command runs in.
//
// An absolute --local is the path the render printed, but it is normalized
// rather than trusted as-is: an absolute row carrying ".." after the root
// prefix passed the old string-prefix test and stamped a file outside the
// repository (holistic-pass review, R11). Normalizing also makes two spellings
// of one file ("/a/./b.html" and "/a/b.html") one sync key. A relative path is
// resolved against the working copy that rendered it. At sync time a relative
// row is tried against the main root first and then this working copy, so a
// row written from a worktree still finds its file when synced from that
// worktree.
function resolveLocal(local) { return path.resolve(WORK_ROOT, local); }
function resolveForSync(local) {
  if (path.isAbsolute(local)) return path.resolve(local);
  const inMain = path.resolve(REPO_ROOT, local);
  if (REPO_ROOT === WORK_ROOT || fs.existsSync(inMain)) return inMain;
  return path.resolve(WORK_ROOT, local);
}

// Windows compares paths case-insensitively, and the cwd and git's canonical
// spelling of one directory can differ in case there, so a worktree publish
// died before the append (holistic-pass review, R16). The comparison folds
// case on win32 only; posix behavior is unchanged. The platform is a parameter
// so the suite can exercise the win32 branch from Linux, and
// RENDER_HTML_PLATFORM is the hook that feeds it; nothing else reads it.
const PLATFORM = process.env.RENDER_HTML_PLATFORM || process.platform;
function pathKey(p, platform) {
  return (platform || PLATFORM) === 'win32' ? p.toLowerCase() : p;
}

// A candidate that exists is resolved through the filesystem, and so is the
// root, before the prefix test: a symlink inside the repository pointing at a
// file outside it is judged by where it lands (holistic-pass review, R17),
// and realpath on BOTH sides keeps a root reached through a symlink (/tmp
// against /private/tmp on macOS) from false-negating. A candidate that does
// not exist has nothing to resolve and is checked on its normalized string
// form alone; stampFile cannot write a file that is not there anyway.
function realOrSelf(p) { try { return fs.realpathSync(p); } catch (e) { return p; } }
function underRoot(abs, root, platform) {
  let candidate = path.resolve(abs);
  let base = path.resolve(root);
  if (fs.existsSync(candidate)) { candidate = realOrSelf(candidate); base = realOrSelf(base); }
  candidate = pathKey(candidate, platform);
  base = pathKey(base, platform);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  return candidate.startsWith(prefix);
}
function underRepoRoot(abs) { return underRoot(abs, REPO_ROOT) || underRoot(abs, WORK_ROOT); }

// ==========================================================================
// Standing pages per branch (issue #237). Cycles running in parallel
// worktrees all published to one standing review page, and a worktree render
// read the page it replaced from its own artifacts/html/, which is empty in a
// fresh worktree, so the shared page lost its open findings unless someone
// copied the newest one in by hand. Two rules close that:
//
// 1. The review page is one page per BRANCH. Callers still pass the bare name
//    `review`: on the default branch it stays `review`, on any other branch it
//    becomes `review-<branch>` (plus a short hash when the branch's name had
//    to be sanitized), and a detached checkout gets
//    `review-detached-<short sha>`. One shared page is wrong for findings: a
//    run resolves an open finding on a file it reviewed and did not find
//    again, and a sibling worktree's copy of that file never had the other
//    branch's change, so it would mark that branch's findings fixed. The rule
//    covers the render, --index-url and --index-add alike, so every lookup
//    and every record keys the page the render wrote. Since issue #269 the
//    cycle page follows the same rule (`cycle`, `cycle-<branch>`,
//    `cycle-detached-<short sha>`): one shared log let worktrees running
//    cycles on the same day replace each other's headline on one link, and a
//    publish was refused when the live page came from another session. A
//    branch's first cycle page starts from the main page (cyclePredecessor),
//    and /merge folds it back with --fold-cycle. No other name changes.
// 2. The standing review and cycle pages live in the MAIN copy's
//    artifacts/html/ (REPO_ROOT, the root the index already uses), read and
//    written there whichever working copy renders them. A worktree folder is
//    deleted when its cycle ends, so a page inside it, or an index row
//    pointing into it, outlives nothing; the main copy outlives every
//    worktree, which is also how /merge finds a landed branch's page.
//
// Rule 2 fires only for a render bound for the working copy's own
// artifacts/html (the default, or the prompts' explicit
// `--out-dir artifacts/html`); any other --out-dir keeps its name and folder.
// When the default branch cannot be told (no origin/HEAD, no main, no master)
// or this is not a repository, the name stays `review` or `cycle`, as before.
function gitRead(args) {
  const r = spawnProgram('git', args,
    { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? (r.stdout || '').trim() : null; // null: failed; '': ok, no output
}

// The default branch, found the way merge-check.js finds it: the local name
// of origin/HEAD, else `main`, else `master`; '' when none resolves.
function defaultBranch() {
  const head = gitRead(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (head) return head.replace(/^[^/]+\//, '');
  for (const b of ['main', 'master']) {
    if (gitRead(['show-ref', '--verify', '--quiet', 'refs/heads/' + b]) !== null) return b;
  }
  return '';
}

// The same sanitizing the render applies to --name, so a branch's page name is
// one string in the file name, the index and the lookup alike.
function safeFileName(n) { return n.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[-_.]+/, '_'); }

// The two standing pages the branch rule covers, each with the shell that
// renders it (the cycle page renders through the document shell).
const STANDING_SHELL = { review: 'review', cycle: 'document' };
// How many past cycles the cycle page's log keeps: the page is a summary, not
// an archive. Declared up here because --fold-cycle, which runs before the
// render code below is reached, caps the main page's log too.
const CYCLE_LOG_MAX = 12;

// Which page a bare `review` or `cycle` means here: { name, label }, where
// label is the branch ('' when the name is unchanged). `branch` names a branch
// other than the current one.
function standingPage(name, branch) {
  if (!Object.prototype.hasOwnProperty.call(STANDING_SHELL, name)) return { name: name, label: '' };
  let b = branch || gitRead(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!b) {
    const sha = gitRead(['rev-parse', '--short', 'HEAD']);
    return sha ? { name: name + '-detached-' + sha, label: 'detached ' + sha } : { name: name, label: '' };
  }
  const main = defaultBranch();
  if (!main || b === main) return { name: name, label: '' };
  // Two branches never share a page (review of #237, R3): a name the sanitizer
  // changed (`feature/x` would meet `feature-x`) or one shaped like the
  // detached form gets a short hash of the branch's real name appended.
  const safe = safeFileName(b);
  const tag = (safe !== b || /^detached-/.test(b))
    ? '-' + require('crypto').createHash('sha1').update(b).digest('hex').slice(0, 6) : '';
  return { name: name + '-' + safe + tag, label: b };
}

// The page a cycle render (or --standing) reads as the one it replaces. A
// branch's own page when it has one; otherwise, for a branch page, the main
// page, so a branch's first cycle summary starts from the repository's log and
// its open doc mismatches instead of from nothing (issue #269). `seeded` tells
// the since-line to say so. Only the data island is read, never the file, so
// the main page's hosted stamp is never carried onto a branch's page. A branch
// page that /merge already folded into the main page counts as no page: a
// later cycle on a reused branch name starts again from the main page.
function cyclePredecessor(file, page) {
  let own = priorPayload(file);
  if (own.state === 'ok' && own.data.foldedAt) own = { state: 'none' };
  if (own.state !== 'none' || !page.label) return own;
  const fromMain = priorPayload(path.join(path.dirname(file), 'cycle.html'));
  return fromMain.state === 'ok' ? Object.assign(fromMain, { seeded: page.label }) : own;
}

// The JSON a page carries in its data island: every "<" escaped, so the JSON can
// live inside a <script> block without "</script>" ever ending it early (the
// shell's JSON.parse decodes it back), and the two line separators JavaScript
// strings cannot hold raw escaped too.
function islandJson(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// A page this script wrote, with only its data island swapped for `data`. The
// shell, the tokens and a hosted stamp on line 1 stay as they are, so a fold
// changes what a page says and nothing about how it looks or where it lives.
function withIsland(html, data) {
  return html.replace(/(<script[^>]*id="render-data"[^>]*>)[\s\S]*?(<\/script>)/, function (all, open, close) {
    return open + islandJson(data) + close;
  });
}

// The file a branch's page lives in, or '' for an unchanged name. A branch
// name can match a name older timestamped pages were recorded under (a branch
// called `orchestrator` meets `review-orchestrator`), so a branch page's index
// lookup accepts only rows recorded for this exact file (review of #237, R3).
function standingFileOf(page) { return page.label ? safeFileName(page.name) + '.html' : ''; }

// True when an --out-dir resolves to this working copy's own artifacts/html,
// the folder every toolkit prompt renders a standing page into. Both sides go
// through realpath, as in underRoot, so a root reached through a symlink
// still matches.
function isStandardDir(outDir) {
  return pathKey(path.resolve(realOrSelf(process.cwd()), outDir)) ===
         pathKey(path.join(realOrSelf(WORK_ROOT), 'artifacts', 'html'));
}

// Put the stamp on line 1 of one file, replacing an existing stamp rather
// than adding a second, and leaving everything after it byte-identical.
// Returns true when the file carries the stamp, false when it could not be
// read (missing or unreadable) - the caller decides whether that is a warning
// (--index-add) or a count (--index-sync). A write failure is fatal: the file
// was there and readable a moment ago, so something is genuinely wrong.
function stampFile(abs, url) {
  // A link is never stamped: the stamp would land in the link's target. The
  // record still lands, as for a file that cannot be read (issue 325, I1).
  const link = linkOnTheWay(abs);
  if (link) { process.stderr.write('note: ' + link + ' is a link, so the hosted stamp was not written there\n'); return false; }
  let raw;
  try { raw = fs.readFileSync(abs, 'utf-8'); } catch (e) { return false; }
  // A UTF-8 BOM is dropped rather than carried along. Kept, it landed on line
  // 2 in front of the doctype, where a browser sees it as text before the
  // doctype (holistic-pass review, R19). Every shell declares its charset in
  // a <meta>, so the BOM was never doing anything. `raw` stays as read so the
  // no-change test below still writes when only the BOM went.
  const content = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
  const nl = content.indexOf('\n');
  const first = nl === -1 ? content : content.slice(0, nl);
  // When line 1 is a stamp, the WHOLE line is replaced, a trailing CR from a
  // CRLF re-save included: the stamp is always written in its own LF form,
  // and everything from the first "\n" on is left byte-identical.
  const stamped = STAMP_RE.test(first)
    ? hostedStamp(url) + (nl === -1 ? '\n' : content.slice(nl))
    : hostedStamp(url) + '\n' + content;
  if (stamped === raw) return true; // already current: no write, no mtime churn
  try { writeReal(abs, stamped); }
  catch (e) { die('could not write the hosted stamp to ' + abs + ': ' + e.message); }
  return true;
}

// Every parseable row of the index, in file order; [] when there is no index.
// A malformed line is skipped rather than fatal - a half-written line from an
// interrupted run must not break every later lookup or sync.
function readIndexRows() {
  if (!fs.existsSync(INDEX_PATH)) return [];
  const rows = [];
  for (const line of fs.readFileSync(INDEX_PATH, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch (e) { continue; }
    if (rec && typeof rec === 'object') rows.push(rec);
  }
  return rows;
}

const indexModes = [opts.indexAdd, opts.indexUrl, opts.indexSync, opts.standing, opts.foldCycle].filter(Boolean).length;
if (indexModes > 1) die('--index-add, --index-url, --index-sync, --standing, and --fold-cycle are mutually exclusive');
if (opts.branch && !opts.standing && !opts.foldCycle) die('--branch is read only by --standing and --fold-cycle');

// The index modes return early, before any render validation, so a command line
// that mixes them with render flags would silently win: exit 0, nothing rendered,
// and an index path printed on stdout - which callers feed straight to
// open-artifact.sh, opening a JSONL file in the browser instead of an artifact.
// Every caller here is a model composing a command from a prompt file, which is
// exactly where two documented invocations get merged into one, so fail loudly
// rather than half-succeeding. (issue #154 review, R11)
if (indexModes) {
  const renderFlags = [];
  if (opts.shell) renderFlags.push('--shell');
  if (opts.data) renderFlags.push('--data');
  if (opts.stable) renderFlags.push('--stable');
  if (opts.noAbs) renderFlags.push('--no-abs');
  if (opts.outDir !== 'artifacts/html') renderFlags.push('--out-dir');
  if (renderFlags.length) {
    die('index modes take no render arguments (got ' + renderFlags.join(', ') +
        '); run the render and the index step as separate commands');
  }
}

// A bare `review` means this branch's page in the index modes too (issue #237),
// so a lookup or a record keys the same page the render wrote.
let standingFile = '';
if (opts.indexAdd || opts.indexUrl) {
  const page = standingPage(opts.name);
  opts.name = page.name;
  standingFile = standingFileOf(page);
}

if (opts.indexAdd) {
  if (!opts.name) die('--index-add requires --name');
  if (!opts.url) die('--index-add requires --url');
  if (!stampableUrl(opts.url)) {
    die('--url must be an https:// URL with no whitespace, quotes, backslash, or angle brackets: ' + opts.url);
  }
  // --local stays optional (older callers omit it). When given, it is checked
  // BEFORE the row is written, so a bad path leaves the index untouched.
  let localAbs = '';
  if (opts.local) {
    if (!htmlMirror(opts.local)) die('--local must name an .html mirror, not ' + opts.local);
    localAbs = resolveLocal(opts.local);
    if (!underRepoRoot(localAbs)) {
      die('--local must resolve inside the repository (main copy ' + REPO_ROOT +
          (WORK_ROOT !== REPO_ROOT ? ' or this working copy ' + WORK_ROOT : '') + '); got ' + localAbs);
    }
  }
  // Timestamp is produced here so callers never have to shell out to `date`.
  const record = {
    at: new Date().toISOString(),
    type: opts.type || '',
    name: opts.name,
    local: opts.local || '',
    url: opts.url
  };
  // JSON.stringify handles quoting/escaping, so a name or path containing a
  // quote or backslash cannot corrupt the line.
  fs.mkdirSync(path.dirname(INDEX_PATH), { recursive: true });
  const indexLink = linkOnTheWay(INDEX_PATH);
  if (indexLink) die('refused to add to ' + INDEX_PATH + ': ' + indexLink + ' is a link, so the record would land wherever it points');
  fs.appendFileSync(INDEX_PATH, JSON.stringify(record) + '\n', 'utf-8');
  // The row is the record and the stamp is derived from it, so the row goes in
  // first and a file that cannot be stamped costs the stamp, never the record.
  // Missing is ordinary, not an error: a worktree caller passing a relative
  // path names a file the main copy does not have, and a timestamped artifact
  // may already have been cleaned up. Warn on stderr; stdout stays the index
  // path so callers that capture it are unaffected.
  if (localAbs && !stampFile(localAbs, opts.url)) {
    process.stderr.write('index-add: local file not found, row recorded without a stamp: ' +
                         localAbs + '\n');
  }
  process.stdout.write(INDEX_PATH + '\n');
  process.exit(0);
}

// Scan forward and keep the last match: the newest record for a name wins,
// which is what makes a re-published stable artifact resolve to its current
// page. '' when the name has no record. With `fileName`, only rows recorded
// for a local file of that name count (a branch's page; see standingFileOf).
function newestUrl(name, fileName) {
  let found = '';
  for (const rec of readIndexRows()) {
    if (rec.name !== name || typeof rec.url !== 'string' || !rec.url) continue;
    if (fileName && (typeof rec.local !== 'string' || rec.local.split(/[\\/]/).pop() !== fileName)) continue;
    found = rec.url;
  }
  return found;
}

// One JSON line about a standing page (issue #237), so a prompt reads facts
// instead of composing paths: which page the name means here (or on --branch),
// the file it lives in (always the main copy's artifacts/html), whether that
// file exists, how many open findings it holds, and its newest hosted URL.
// The review prompts use `exists` as their render gate, and /merge uses
// `open` and `url` for its one line about a landed branch. `open` is counted
// on the review page only (0 when it does not exist yet), and is null for any
// other page or a review page that cannot be read.
//     node .claude/scripts/render-html.js --standing --name review [--branch <b>]
if (opts.standing) {
  if (!opts.name) die('--standing requires --name');
  const page = standingPage(opts.name, opts.branch);
  const file = path.join(REPO_ROOT, 'artifacts', 'html', safeFileName(page.name) + '.html');
  const exists = fs.existsSync(file);
  let open = null;
  if (opts.name === 'review') {
    const prior = priorPayload(file);
    if (prior.state === 'none') open = 0;
    else if (prior.state === 'ok') open = openFindings(prior.data).length;
  }
  const line = { name: page.name, file: file, exists: exists,
                 open: open, url: newestUrl(page.name, standingFileOf(page)) };
  // The cycle page also lists the doc-code mismatches still open (issue #262),
  // each marked with whether its reported-at commit is in HEAD's history: only
  // those may be re-checked and closed from here. null when the page cannot be
  // read, [] when there is no page yet. A branch with no page yet lists the
  // main page's, the ones its first render will start from (issue #269).
  if (opts.name === 'cycle') {
    const prior = cyclePredecessor(file, page);
    line.mismatches = prior.state === 'none' ? [] : prior.state !== 'ok' ? null
      : (Array.isArray(prior.data.docMismatches) ? prior.data.docMismatches : [])
          .filter(function (m) { return m && typeof m === 'object'; })
          .map(function (m) { return Object.assign({}, m, { key: mismatchKey(m), inHistory: commitInHistory(m.at) }); });
  }
  process.stdout.write(JSON.stringify(line) + '\n');
  process.exit(0);
}

// Fold a landed branch's cycle page into the main page (issue #269). /merge
// runs it once per landed branch, after the landing, so the main page stays
// the history of everything that landed: the branch's cycles join the main
// log (newest first, CYCLE_LOG_MAX kept, none twice), the mismatches it found
// join the main page's, the ones it fixed close there, and a seeded one the
// main page closed meanwhile stays closed. Only the two pages' data islands
// change (withIsland), so the main page keeps its headline, its look and its
// hosted stamp. Nothing is published: the hosted main page catches up at its
// next /document publish. The branch page is marked foldedAt, so a second
// fold adds nothing and a later cycle on the same branch name starts from the
// main page. With no main page yet, the branch's page becomes it, minus its
// own hosted stamp and its branch-only keys. Prints one JSON line: folded (log
// entries added, the branch's headline among them), mismatches (added),
// closed, file (the main page) and url (the branch page's hosted link).
//     node .claude/scripts/render-html.js --fold-cycle --branch <b>
if (opts.foldCycle) {
  if (!opts.branch) die('--fold-cycle requires --branch <branch>');
  const page = standingPage('cycle', opts.branch);
  if (!page.label) {
    die('--fold-cycle --branch ' + opts.branch + ' names the main cycle page itself (or the default branch ' +
        'cannot be told), so there is nothing to fold');
  }
  const dir = path.join(REPO_ROOT, 'artifacts', 'html');
  const branchFile = path.join(dir, safeFileName(page.name) + '.html');
  const mainFile = path.join(dir, 'cycle.html');
  const result = { folded: 0, mismatches: 0, closed: 0, file: mainFile,
                   url: newestUrl(page.name, standingFileOf(page)) };
  const done = function () { process.stdout.write(JSON.stringify(result) + '\n'); process.exit(0); };

  const branch = priorPayload(branchFile);
  if (branch.state === 'none') done();
  if (branch.state !== 'ok') die('the branch\'s cycle page cannot be read: ' + branchFile);
  const bd = branch.data;
  if (bd.foldedAt) done();
  const main = priorPayload(mainFile);
  if (main.state === 'unreadable') die('the main cycle page cannot be read: ' + mainFile);
  const branchHtml = fs.readFileSync(branchFile, 'utf-8');
  const branchLog = Array.isArray(bd.cycleLog) ? bd.cycleLog.filter(isPlainObject) : [];
  const branchItems = Array.isArray(bd.docMismatches) ? bd.docMismatches.filter(isPlainObject) : [];
  let md, mainHtml;

  if (main.state === 'none') {
    md = Object.assign({}, bd);
    ['docMismatchesSeeded', 'docMismatchesClosed', 'foldedAt'].forEach(function (k) { delete md[k]; });
    md.sinceLast = 'The first cycle summary on the main page, folded in from branch ' + opts.branch + '.';
    result.folded = 1 + branchLog.length;
    result.mismatches = branchItems.length;
    const nl = branchHtml.indexOf('\n');
    mainHtml = nl !== -1 && STAMP_RE.test(branchHtml.slice(0, nl)) ? branchHtml.slice(nl + 1) : branchHtml;
  } else {
    md = main.data;
    mainHtml = fs.readFileSync(mainFile, 'utf-8');
    // The log: the branch's headline and its log entries, less any the main
    // page already shows (a branch seeded from it carries the main page's).
    const entryKey = function (e) { return String(e.date || '') + '\n' + String(e.line || ''); };
    const mainLog = Array.isArray(md.cycleLog) ? md.cycleLog.filter(isPlainObject) : [];
    const have = new Set(mainLog.map(entryKey));
    have.add(entryKey({ date: cycleDate(md), line: typeof md.title === 'string' ? md.title.trim() : '' }));
    const headline = typeof bd.title === 'string' ? bd.title.trim() : '';
    const candidates = headline && !/^cycle summary$/i.test(headline)
      ? [{ date: cycleDate(bd), pill: typeof bd.pill === 'string' ? bd.pill : '', line: headline }] : [];
    const added = candidates.concat(branchLog).filter(function (e) {
      const k = entryKey(e);
      if (have.has(k)) return false;
      have.add(k);
      return true;
    });
    result.folded = added.length;
    if (added.length) {
      md.cycleLog = added.concat(mainLog)
        .sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); })
        .slice(0, CYCLE_LOG_MAX);
    }
    // The mismatches: close what the branch fixed, then add what it found.
    const seeded = new Set(stringList(bd.docMismatchesSeeded));
    const fixedOnBranch = new Set(stringList(bd.docMismatchesClosed));
    let items = Array.isArray(md.docMismatches) ? md.docMismatches.filter(isPlainObject) : [];
    const before = items.length;
    items = items.filter(function (m) { return !fixedOnBranch.has(mismatchKey(m)); });
    result.closed = before - items.length;
    const open = new Set(items.map(mismatchKey));
    branchItems.forEach(function (m) {
      const k = mismatchKey(m);
      if (open.has(k) || seeded.has(k)) return;
      items.push(m);
      open.add(k);
      result.mismatches++;
    });
    md.docMismatches = items;
    if (!items.length) delete md.docMismatches;
  }

  writeReal(mainFile, withIsland(mainHtml, md));
  writeReal(branchFile, withIsland(branchHtml, Object.assign({}, bd, { foldedAt: new Date().toISOString() })));
  done();
}

if (opts.indexUrl) {
  if (!opts.name) die('--index-url requires --name');
  const found = newestUrl(opts.name, standingFile);
  if (found) process.stdout.write(found + '\n');
  process.exit(0);
}

if (opts.indexSync) {
  // One stamp per FILE, newest row for that file wins. For the identity-keyed
  // types (plan, docview, and since #161 the standing review page) every row
  // names the same mirror, so this is "newest URL per name" - the rule
  // --index-url applies - and a stamp can never disagree with a lookup. For
  // the timestamped types every run has its own mirror AND its own page under
  // a shared name ("debate-gpt", "explore-<slug>"), so keying by name would stamp each older mirror
  // with the newest run's URL. Keying by file is right for both, and it is
  // what --index-add already does one row at a time. Null-prototype map, so a
  // path can never read a value off Object.prototype. The key is the
  // normalized path, case-folded on win32 (holistic-pass review, R16); the
  // value keeps the row's own spelling for the stamp and the messages.
  const byFile = Object.create(null);
  for (const rec of readIndexRows()) {
    if (typeof rec.local === 'string' && rec.local && stampableUrl(rec.url)) {
      const abs = resolveForSync(rec.local);
      byFile[pathKey(abs)] = { abs: abs, url: rec.url };
    }
  }
  let stamped = 0, missing = 0, skipped = 0;
  for (const key of Object.keys(byFile)) {
    const abs = byFile[key].abs;
    if (!htmlMirror(abs)) {
      skipped++;
      process.stderr.write('index-sync: skipped, not an .html mirror: ' + abs + '\n');
    } else if (!underRepoRoot(abs)) {
      skipped++;
      process.stderr.write('index-sync: skipped, resolves outside the repository: ' + abs + '\n');
    } else if (stampFile(abs, byFile[key].url)) {
      stamped++;
    } else {
      missing++;
      process.stderr.write('index-sync: local file not found: ' + abs + '\n');
    }
  }
  // "<n> stamped, <m> missing" is the line the docs quote; the skip count is
  // appended only when there is one, so that line stays exact whenever
  // nothing was refused.
  process.stdout.write('index-sync: ' + stamped + ' stamped, ' + missing + ' missing' +
                       (skipped ? ', ' + skipped + ' skipped' : '') + '\n');
  process.exit(0);
}

if (!opts.shell) die('missing --shell <review|debate|document|explore|audit|plan|docview>');
if (!opts.name) die('missing --name <basename>');
if (!opts.outDir) die('--out-dir given without a directory');

// Sanitize the name into a safe filename fragment - no slashes, no path traversal.
// Distinct names can collapse to the same prefix (e.g. "a/b" and "a-b" both
// become "a-b"); the -N timestamp guard below is the backstop against collisions
// (in --stable mode there is no guard: overwriting is the intended behavior).
//
// A standing review or cycle page bound for this working copy's artifacts/html
// is read and written in the main copy's instead, and a bare `review` or
// `cycle` becomes this branch's page (issues #237 and #269; the rules sit
// beside standingPage above).
let pageDir = path.resolve(process.cwd(), opts.outDir);
let branchLabel = '';
let pageRef = { name: opts.name, label: '' };
if (opts.stable && (opts.shell === 'review' || opts.shell === 'document') && isStandardDir(opts.outDir)) {
  pageDir = path.join(REPO_ROOT, 'artifacts', 'html');
  if (STANDING_SHELL[opts.name] === opts.shell) {
    pageRef = standingPage(opts.name);
    opts.name = pageRef.name;
    branchLabel = pageRef.label;
  }
}
const safeName = safeFileName(opts.name);
if (!safeName) die('--name produced an empty filename');

// Validate the shell against the allowlist before it is used to build a path.
const SHELLS = ['review', 'debate', 'document', 'explore', 'audit', 'plan', 'docview'];
if (!SHELLS.includes(opts.shell)) {
  die('invalid --shell "' + opts.shell + '"; valid shells: ' + SHELLS.join(', '));
}

// --- resolve the shell template and shared tokens (they live next to this script) ---
const shellsDir = path.join(__dirname, '..', 'skills', 'shared', 'shells');
const shellPath = path.join(shellsDir, opts.shell + '-shell.html');
const tokensPath = path.join(shellsDir, 'tokens.css');
if (!fs.existsSync(shellPath)) die('shell template not found: ' + shellPath);
if (!fs.existsSync(tokensPath)) die('tokens.css not found: ' + tokensPath);

// --- read the JSON data (from --data file, or stdin) ---
let rawData;
try {
  if (!opts.data || opts.data === '-') rawData = fs.readFileSync(0, 'utf-8'); // fd 0 = stdin
  else rawData = fs.readFileSync(opts.data, 'utf-8');
} catch (e) {
  die('could not read data: ' + e.message);
}

let parsed;
try {
  parsed = JSON.parse(rawData);
} catch (e) {
  die('data is not valid JSON: ' + e.message);
}

// ==========================================================================
// Payload transforms (issue #155 items 2 and 3). Both rewrite the parsed data
// in place, before it is serialized into the page, so every shell gets the same
// treatment without any shell knowing these exist. Item 3 (images) runs before
// item 2 (the strip); the call site at the end of this section says why.
// ==========================================================================

// --- item 2: strip absolute local paths when the page is destined to be published ---
//
// Five shells (review, document, explore, debate, audit) render a finding's file
// reference as <a href="vscode://file/<absPath>"><relPath></a>, and each one
// documents that the href falls back to relPath when absPath is absent. So the
// whole fix is to delete the field: the link degrades to plain relative text and
// nothing else in the page changes. Deleting the KEY (rather than blanking it)
// is what triggers each shell's `file.absPath || file.relPath` fallback.
//
// Recursive because the field is nested at different depths per shell - inside
// findings, inside change rows, inside audit candidates - and a top-level-only
// walk would silently miss most of them.
// The repo root and the home directory, computed once. Anything under them that
// appears as literal text in a payload string is rewritten; the repo prefix
// becomes a relative path and the home prefix becomes "~".
//
// These two prefixes are the scope on purpose: together they are what identifies
// the machine and its owner. A path elsewhere on the filesystem (/tmp, /usr) is
// left alone because it discloses nothing about this user - browse.js screenshot
// paths under /tmp are the common case, and their images are inlined as data
// URIs anyway. Say "removes the paths that identify this machine", never "removes
// every absolute path", wherever this flag is described.
const HOME_DIR = (function () {
  try { const h = require('os').homedir(); return h && h !== '/' ? h : ''; } catch (e) { return ''; }
})();

const ABS_PREFIXES = (function () {
  const out = [];
  try { const r = mainRepoRoot(); if (r && r !== '/') out.push([r + path.sep, '']); } catch (e) {}
  // A worktree nested inside the main copy (.claude/worktrees/<name>) has a
  // longer root than the main copy, so with only the main root here a path
  // came out as ".claude/worktrees/<name>/src/x.js" instead of "src/x.js".
  // Longest first strips the worktree's own root, the same way REL_ROOTS
  // below derives a relPath.
  if (WORK_ROOT && WORK_ROOT !== '/' && WORK_ROOT !== REPO_ROOT) out.push([WORK_ROOT + path.sep, '']);
  if (HOME_DIR) out.push([HOME_DIR + path.sep, '~' + path.sep]);
  // Longest first, so the repo root (usually inside home) wins over the home prefix.
  return out.sort(function (a, b) { return b[0].length - a[0].length; });
})();

// Both prefix pairs end in a separator, so a BARE home path with nothing after
// it - a shell prompt, "HOME=/home/user", "$HOME is /home/user" - slid through
// and leaked the account name (holistic review, R14). This second pass turns
// the bare form into "~", and only as a whole token: when the next character
// continues the same path segment (/home/user2, /home/user-old, /home/user.bak
// are other directories) the match is refused, while a sentence-ending period
// is part of no path and does not block it. It runs AFTER the prefix pairs,
// longest-first order intact, so anything under home is already ~/... by the
// time it looks; and it names only the home directory, so /tmp and /usr stay
// untouched as promised above.
function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
const BARE_HOME_RE = HOME_DIR
  ? new RegExp(escapeRegExp(HOME_DIR) + '(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_-])', 'g')
  : null;

function scrubAbsInString(str) {
  let out = str;
  for (const [prefix, replacement] of ABS_PREFIXES) {
    if (out.indexOf(prefix) !== -1) out = out.split(prefix).join(replacement);
  }
  if (BARE_HOME_RE && out.indexOf(HOME_DIR) !== -1) out = out.replace(BARE_HOME_RE, '~');
  return out;
}

// A file object that carried only absPath (no relPath) lost its whole reference
// here: the key was deleted, the object shrank to {line}, and every shell's
// `relPath || absPath` guard then hid it entirely (holistic review, R27). So
// before the key goes, a missing relPath is derived from it: the path made
// relative to whichever repository root contains it - the main copy or this
// working copy, longest first so a worktree nested inside the main copy strips
// its own root - or the literal "external file" when it is under neither. That
// text carries no path at all on purpose: a bare basename would read like a
// repo-relative reference and point at nothing. path.resolve first, so a ".."
// after the root prefix cannot pass as inside it; pathKey folds case on win32
// the way the containment checks above do.
const REL_ROOTS = [REPO_ROOT, WORK_ROOT]
  .filter(function (r, i, all) { return r && r !== '/' && all.indexOf(r) === i; })
  .sort(function (a, b) { return b.length - a.length; });

function relPathFromAbs(abs) {
  const candidate = path.resolve(abs);
  for (const root of REL_ROOTS) {
    const prefix = root.endsWith(path.sep) ? root : root + path.sep;
    if (pathKey(candidate).startsWith(pathKey(prefix))) return candidate.slice(prefix.length);
  }
  return 'external file';
}

// Deleting the absPath KEY is what triggers each shell's plain-text branch, so
// that stays - provided relPath is there for the shell to fall back to, which
// relPathFromAbs above guarantees. But a key-name denylist alone cannot support
// what the --no-abs description in html-viewing.md promises: absolute paths
// also appear as ordinary TEXT inside prose fields, receipt commands, and <pre>
// evidence blocks, and those shipped untouched (issue #155 review, R6). The
// page is published to a private hosted page without an ask, so this function
// is the only thing standing between the page and this machine's paths - it
// has to be true.
function stripAbsPaths(node) {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      if (typeof node[i] === 'string') node[i] = scrubAbsInString(node[i]);
      else stripAbsPaths(node[i]);
    }
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const key of Object.keys(node)) {
    if (key === 'absPath') {
      // A relPath the payload already carries wins; only a missing or blank
      // one is derived (holistic review, R27). Object.keys was snapshotted
      // above, so the derived value is not re-visited by the scrub - and it
      // needs no scrub, being repo-relative or a fixed label.
      if (typeof node.absPath === 'string' && node.absPath &&
          !(typeof node.relPath === 'string' && node.relPath.trim())) {
        node.relPath = relPathFromAbs(node.absPath);
      }
      delete node[key];
    } else if (typeof node[key] === 'string') {
      node[key] = scrubAbsInString(node[key]);
    } else {
      stripAbsPaths(node[key]);
    }
  }
}

// --- item 3: embed local images as data: URIs ---
//
// browse.js writes screenshots to /tmp and returns the filesystem path, which a
// review payload carries inside a trusted-HTML field as <img src="/tmp/...">.
// That renders locally (a file:// page can reach /tmp) and is always broken once
// the page is published, because a hosted page cannot read this machine's disk
// and the artifact CSP blocks off-origin images regardless. A data: URI is the
// only form that works in BOTH viewports, and it also makes the local file
// genuinely self-contained, which is what the shells claim to be.
//
// Budget: published artifacts cap at 16MB and base64 inflates by ~4/3. A single
// `responsive` action produces three full-page PNGs, so a naive embed can blow
// the cap on its own. Everything over budget is dropped with a VISIBLE note -
// the failure this replaces was a silently broken image, and swapping it for a
// silently missing one would be no improvement.
const EMBED_BUDGET_BYTES = 12 * 1024 * 1024; // encoded; leaves headroom for the page itself
let embedBudgetLeft = EMBED_BUDGET_BYTES;

const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml'
};

function humanSize(bytes) { return (bytes / (1024 * 1024)).toFixed(1) + 'MB'; }

// Whether a local image may be inlined (issue 325, ledger I2): any file named
// like an image was read, wherever it lived and through links, into a page
// that may be published. Now its real path, links followed, must be inside the
// project (the folder the render runs from), or it is the browser driver's own
// screenshot: a plain file named browse-screenshot-<number>[-<viewport>].png
// directly in the temp folder browse.js writes to (/tmp, or the user's temp
// folder on Windows). A path that cannot be resolved is left to the read below,
// which reports it unavailable as before.
const BROWSE_SHOT_RE = /^browse-screenshot-\d+(?:-[a-z]+)?\.png$/;
function imageAllowed(src) {
  const abs = path.resolve(src);
  let real;
  try { real = fs.realpathSync(abs); } catch (e) { return true; }
  let root;
  try { root = fs.realpathSync(process.cwd()); } catch (e) { root = process.cwd(); }
  if (real === root || real.startsWith(root + path.sep)) return true;
  const shotDir = process.platform === 'win32' ? require('os').tmpdir() : '/tmp';
  let shotReal;
  try { shotReal = fs.realpathSync(shotDir); } catch (e) { return false; }
  let isPlain = false;
  try { isPlain = fs.lstatSync(abs).isFile(); } catch (e) { return false; }
  return isPlain && path.dirname(real) === shotReal && BROWSE_SHOT_RE.test(path.basename(abs));
}

// Replace one <img src="..."> whose src is a local file. Returns the tag to use.
function embedOneImage(tag, quote, src) {
  // Anything already inline or remote is left exactly as it is.
  if (/^(data:|https?:|file:)/i.test(src)) return tag;
  const ext = path.extname(src).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) return tag; // not an image type we can inline; leave it alone
  if (!imageAllowed(src)) {
    process.stderr.write('note: image outside the project, omitted: ' + src + '\n');
    return '<em class="img-omitted">image unavailable (' + path.basename(src) + ', outside the project)</em>';
  }
  let buf;
  try {
    buf = fs.readFileSync(src);
  } catch (e) {
    // Missing or unreadable: never abort the render over one screenshot.
    process.stderr.write('note: image not readable, omitted: ' + src + '\n');
    return '<em class="img-omitted">image unavailable (' + path.basename(src) + ')</em>';
  }
  const encodedSize = Math.ceil(buf.length / 3) * 4;
  if (encodedSize > embedBudgetLeft) {
    process.stderr.write('note: image over embed budget, omitted: ' + src +
                         ' (' + humanSize(buf.length) + ')\n');
    return '<em class="img-omitted">image omitted (' + path.basename(src) +
           ', ' + humanSize(buf.length) + ' - over the embed budget)</em>';
  }
  embedBudgetLeft -= encodedSize;
  // Anchor the swap to the src attribute. A plain string replace hits the FIRST
  // occurrence anywhere in the tag, so a duplicate path in an earlier attribute
  // would take the data URI and leave src pointing at the local file.
  const uri = 'data:' + mime + ';base64,' + buf.toString('base64');
  const q = quote || '"';
  return tag.replace(/(\ssrc=)(?:(["']).*?\2|[^\s>]+)/i, function (m, lead) {
    return lead + q + uri + q;
  });
}

// Walk every string in the payload looking for <img> tags. Strings are where
// these live: the shells take "trusted inline HTML" in field values, so an
// image arrives as markup inside a value, not as a structured path field.
function embedImages(node) {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      if (typeof node[i] === 'string') node[i] = embedInString(node[i]);
      else embedImages(node[i]);
    }
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const key of Object.keys(node)) {
    if (typeof node[key] === 'string') node[key] = embedInString(node[key]);
    else embedImages(node[key]);
  }
}

// Attributes are consumed as (quoted-value | non-'>') so a ">" INSIDE a quoted
// value (alt="cart > checkout") no longer ends the tag early, and src accepts an
// unquoted value. Both shapes previously fell through with no data URI, no note,
// and no stderr line - the silent breakage this feature exists to remove
// (issue #155 review, R20).
const IMG_RE = /<img\b(?:"[^"]*"|'[^']*'|[^>])*?\ssrc=(?:(["'])(.*?)\1|([^\s>]+))(?:"[^"]*"|'[^']*'|[^>])*>/gi;

function embedInString(str) {
  if (str.indexOf('<img') === -1) return str;
  const out = str.replace(IMG_RE, function (tag, quote, quoted, bare) {
    return embedOneImage(tag, quote || '', quoted !== undefined ? quoted : bare);
  });
  // A tag the regex still cannot parse must not fail silently: say so once.
  if (out.indexOf('<img') !== -1 && !/<img\b[^>]*src=(?:["']?)data:/i.test(out)) {
    IMG_RE.lastIndex = 0;
    if (!IMG_RE.test(out)) process.stderr.write('note: an <img> tag could not be parsed for embedding\n');
    IMG_RE.lastIndex = 0;
  }
  return out;
}

// --- item 4: the review finding contract (issue #161) ---
//
// Three prompt-side attempts to bound review length have all lost: a ~800-word
// budget inlined into nine skills, and a "one line" spec for the `what` field,
// are both ignored by the measured output (2,359 words per page, 61% of `what`
// fields over 20 words). A cap a model is asked to respect is not a cap. These
// run here, in code, where the count is mechanical.
//
// Two rules, and the second is the one with teeth:
//   1. Per-field caps are COUNTED and reported to stderr. They are not
//      annotated onto the page: a page carrying "[24 words, cap 18]" next to
//      inflated prose is still a page of inflated prose.
//   2. The PAGE budget is enforced by DEMOTION. Findings are ranked, and the
//      lowest-ranked are demoted to one-line rows until the page fits. Nothing
//      is ever truncated and nothing is ever dropped: a demoted finding still
//      renders, as its first sentence alone, and the markdown on disk carries
//      every finding in full regardless.
// So verbosity is paid for in visibility rather than in a footnote: an inflated
// finding pushes other findings off the open page, which is a cost the author
// of the payload can see in the stderr line the very next run.
const REVIEW_CAPS = {
  what: 18, context: 22, fix: 20,   // per-finding prose, in words
  bottomLineWords: 25,               // each first-screen sentence, in words
  pageWords: 700,                    // total open prose on the page
  openFindings: 9,                   // hard ceiling regardless of word count
  receiptLines: 6, receiptCols: 160  // the attached machine output
};

// Labels from the retired four-field template. A payload still carrying them
// was authored against a contract that no longer exists, so rendering it would
// silently ship the old format. They are refused - but the RENDER is not, because
// aborting would leave a 21-finding run with no artifact at all. The fields are
// dropped, the render continues, and the refusal is named on stderr.
const RETIRED_FIELD_LABELS = /^\s*(why it matters|example|suggested fix)\s*:?\s*$/i;

const SEV_ORDER = { block: 0, warn: 1, suggest: 2 };
const reviewNotes = [];

function proseWords(str) {
  if (typeof str !== 'string') return 0;
  return str.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;
}

// Every finding on the OPEN page. The Audited out group is deliberately excluded:
// those are findings the audit killed, they are not part of the reader's budget,
// and they are not ranked against surviving work.
function openFindings(data) {
  const out = [];
  const groups = Array.isArray(data.groups) ? data.groups : [];
  groups.forEach(function (g) {
    if (g && typeof g.label === 'string' && /^audited out$/i.test(g.label.trim())) return;
    (Array.isArray(g && g.findings) ? g.findings : []).forEach(function (f) { if (f) out.push(f); });
  });
  if (Array.isArray(data.findings)) data.findings.forEach(function (f) { if (f) out.push(f); });
  return out;
}

// Rank by LOCUS, not by the severity label. severity-anchors.md states that a
// self-assigned severity is unreliable in both directions and that paging
// deliberately ignores it; ranking the page by it would repeat that mistake.
// `locus: "user"` marks a finding only the human can answer (a fact they hold,
// a reversal of intent, a file that always asks). Severity breaks ties, and the
// payload's own order breaks those - so a payload that sets no locus at all
// degrades to exactly today's behavior rather than to something surprising.
function rankFindings(findings) {
  return findings
    .map(function (f, i) { return { f: f, i: i }; })
    .sort(function (a, b) {
      const al = a.f.locus === 'user' ? 0 : 1, bl = b.f.locus === 'user' ? 0 : 1;
      if (al !== bl) return al - bl;
      const as = SEV_ORDER[a.f.severity] === undefined ? 9 : SEV_ORDER[a.f.severity];
      const bs = SEV_ORDER[b.f.severity] === undefined ? 9 : SEV_ORDER[b.f.severity];
      if (as !== bs) return as - bs;
      return a.i - b.i;
    })
    .map(function (x) { return x.f; });
}

// --- the receipts folder (issue #162: R1, and the wiring the v6.3.0 review found missing) ---
//
// The renderer attaches only output it read off disk, but "off disk" alone
// guaranteed nothing: the first real run of v6.3.0 filled six receipts from
// files typed by hand, and the page could not tell them from real ones. So the
// file has to come from where the tier-1 runner saves each check's output as
// it runs - reports/receipts/ under the working copy, the folder M2 in
// hitl-loop.md names - and it has to be a plain file of sane size. Anything
// else is dropped with a note naming the file. The guarantee is process-level:
// the runner writes there at check time, and nothing here can prove a file was
// not typed. It is not cryptographic, and the note is what makes a refused
// file visible instead of silent.
const RECEIPTS_DIR = path.join('reports', 'receipts');
const RECEIPT_MAX_BYTES = 64 * 1024;

// A check is whatever a finder authored, and a finder hunting hardcoded
// secrets will naturally grep for one; its receipt would then carry the key
// onto a page that may be published. The pre-push tripwire never sees a
// publish, so the same shapes it scans for are masked here before a line is
// kept (review of the #162 cycle, R12). The list mirrors PATTERNS in
// pre-push-check.js, by the same 16 names in the same order, and
// scripts/test-render-html.js holds the two together: a pattern added to either
// fails that test until the other catches up. (It had drifted to 8 of 15 while
// this comment only asked for both to be updated together.) Global flags, so a
// second secret on one line is not left readable beside the first. Two
// deliberate differences, both toward masking more:
//   - url-with-credentials has no mailto:/tel: skip (issue #168). The tripwire
//     skips those to stop blocking pushes on mangled mail links; here
//     over-masking one costs nothing.
//   - netrc-record masks everywhere. The tripwire steps aside in markdown
//     files, where documentation shows such records; a receipt is a check's
//     output, not a document, so there is no prose to spare.
//   - unquoted-secret masks in any text. The tripwire reads it only in
//     env-style files; a page has no file type, and its line-start anchor
//     rarely fires on a receipt line, where secret-named-value below already
//     masks the same values.
// secret-assignment carries the tripwire's hide rule, so only the value is
// masked and the key name, the operator and both quotes stay readable.
const RECEIPT_SECRET_PATTERNS = [
  { name: 'private-key-block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { name: 'openai-key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'google-api-key', re: /\bAIza[0-9A-Za-z\-_]{35}\b/g },
  { name: 'fal-key', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}\b/gi },
  { name: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'gitlab-pat', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'gitlab-token', re: /\b(?:gldt|glrt|glsoat|glptt|glcbt)-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { name: 'pypi-token', re: /\bpypi-[A-Za-z0-9_-]{16,}\b/g },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { name: 'netrc-record', re: /\b(?:machine\s+[\w.-]+\s+(?:login\s+\S+\s+)?|login\s+\S+\s+)password\s+(?=\S*[0-9])\S{8,}/gi },
  { name: 'url-with-credentials', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:[^\s/:@'"]+@[^\s/]+/gi },
  {
    name: 'secret-assignment',
    re: /((?:password|passwd|pwd|secret(?:[_-]?(?:access[_-]?)?key)?|token|api[_-]?key)["']?\s*[:=]\s*(["']))(?!(?:\$\{[a-z_]\w*\}|\$\{\{\s*[a-z_]\w*(?:\.[a-z_]\w*)*\s*\}\}|(?:[a-z]+[-_])*your(?:[-_][a-z]+)*)\2)(?=[^"']{8,}["']|(?:\\[\s\S]|(?!\2)[^\\]){8,}\2)(?:\\[\s\S]|(?!\2)[^\\])*(\2?)/gi,
    // The value only: group 1 is the key through the opening quote and group 3
    // the closing quote (empty when the line ends first).
    hide: function (m) { return [m.index + m[1].length, m.index + m[0].length - m[3].length]; }
  },
  {
    name: 'unquoted-secret',
    re: /^\s*(?:-\s+)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_]*\s*[=:]\s*)(?!["'$])(?!(?:[a-z]+[-_])*your(?:[-_][a-z]+)*(?:\s|$))(?=[^\s#;]*\d)([^\s#;"']{8,})/gi,
    // The value only: group 2.
    hide: function (m) { return [m.index + m[0].length - m[2].length, m.index + m[0].length]; }
  }
];

// What the page hides and a push never blocks on, kept apart so the list above
// stays the push checker's. A blocked push stops someone and a hidden value costs
// little, so these reach further: a key held on one line, as a service account file
// does, and a PGP block, which the shared pattern never named; and any value after a
// name holding a secret-sounding word (pass, password, pwd, secret, token, a word
// ending in _key, credentials, cookie), in any case, quoted or not, with or without
// spaces around = or :. An unquoted value that reads as code stays readable, so a
// receipt showing `token = getToken();` still proves its point: one that starts with
// $ or <, holds a bracket, or has a dot and no digit. The shell's PWD and OLDPWD
// hold folders, not secrets. A value under 8 characters stays, as in the shared list.
const RECEIPT_ONLY_PATTERNS = [
  { name: 'private-key-line', re: /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----.*/g },
  {
    name: 'secret-named-value',
    re: /((?<![\w.-])([\w.-]*?(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|[_-]key|credentials?|cookie)[\w.-]*)["']?\s*[:=]\s*)(?:(["'`])(?=(?:\\[\s\S]|(?!\3)[^\\]){8,})((?:\\[\s\S]|(?!\3)[^\\])*)\3?|(?![$<])(?!\S*[()[\]{}])(?=\S*[0-9]|[^\s.]*(?:\s|$))\S{8,})/gi,
    // The value only: after the operator and any opening quote, up to the closing
    // quote. Group 2 is the name, group 3 the quote, group 4 a quoted value.
    hide: function (m) {
      if (/^(?:old)?pwd$/i.test(m[2])) return [0, 0];
      const start = m.index + m[1].length + (m[3] ? 1 : 0);
      return [start, m[3] ? start + m[4].length : m.index + m[0].length];
    }
  }
];
// A private key's body is plain base64 no pattern can tell from other text, so
// loadReceipt hides each line from a BEGIN line through its END line.
const KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;

// Masks one receipt line the way mask() in pre-push-check.js does: every
// pattern reads the ORIGINAL line and marks the characters it hides (all but a
// match's first 4 or, under a hide rule, the value alone), so one pattern's
// rewrite never changes what the next one sees. Each hidden run prints as
// [redacted]. Returns the masked line and how many matches it hid.
function maskReceiptLine(line) {
  const hidden = new Array(line.length).fill(false);
  let count = 0;
  RECEIPT_SECRET_PATTERNS.concat(RECEIPT_ONLY_PATTERNS).forEach(function (p) {
    for (const m of line.matchAll(p.re)) {
      const span = p.hide ? p.hide(m) : [m.index + 4, m.index + m[0].length];
      if (span[1] <= span[0]) continue;
      count += 1;
      for (let i = span[0]; i < span[1]; i++) hidden[i] = true;
    }
  });
  if (!count) return { line: line, count: 0 };
  let out = '';
  for (let i = 0; i < line.length; i++) {
    if (!hidden[i]) out += line[i];
    else if (i === 0 || !hidden[i - 1]) out += '[redacted]';
  }
  return { line: out, count: count };
}

// Returns null when the file may be read, else one short reason. The folder is
// judged through realpath on both sides (underRoot), so a symlink inside it
// that lands outside is refused for where it lands. Either root counts, the
// main copy's or this working copy's, for the same reason the stamp accepts
// both: a worktree writes its receipts beside its own artifacts.
function receiptFileProblem(p) {
  const abs = path.resolve(WORK_ROOT, p);
  const roots = [path.join(REPO_ROOT, RECEIPTS_DIR), path.join(WORK_ROOT, RECEIPTS_DIR)];
  if (!roots.some(function (r) { return underRoot(abs, r); })) return 'outside ' + RECEIPTS_DIR + path.sep;
  let st;
  try { st = fs.statSync(abs); } catch (e) { return 'unreadable'; }
  if (!st.isFile()) return 'not a regular file';
  if (st.size > RECEIPT_MAX_BYTES) return 'larger than ' + (RECEIPT_MAX_BYTES / 1024) + ' KB';
  return null;
}

// Pull the check's real output in from the file the tier-1 runner wrote.
//
// This is the whole point of the slot. Every other byte of the payload was typed
// by a model, so a pasted stdout is indistinguishable from an invented one - and
// a fabricated evidence block is worse than a vague paragraph, because it looks
// authoritative. Reading the bytes here makes the claim true: the renderer, not
// the model, put those characters on the page. Mirrors how images are embedded.
//
// A missing, unreadable, or refused file degrades to no receipt. It never fails
// the render: the evidence is an attachment, and a run that loses one is still
// a valid report.
function loadReceipt(f) {
  const r = f.receipt;
  if (!r || typeof r !== 'object') return;

  // The page prints the check above its output, and a check for a hardcoded key
  // often names that key, so the command is masked like its output, carried or not.
  const typedCmd = r.cmd;
  if (typeof r.cmd === 'string') {
    const masked = maskReceiptLine(r.cmd);
    r.cmd = masked.line;
    if (masked.count) reviewNotes.push('receipt for ' + (f.id || '?') + ': ' + masked.count + ' secret-shaped token(s) redacted from its command before rendering');
  }

  // A finding carried forward from the previous page arrives in rendered form:
  // its stdout is what the run that produced it read off disk, and there is no
  // file to re-read. The flag is renderer-set (the payload's copy is stripped
  // before this runs), so it cannot be used to smuggle inline text past the
  // guard below.
  if (f.carried) { delete r.stdoutFile; return; }

  // Inline `stdout` with no file behind it is model-typed text wearing machine
  // output's clothes, which is the one thing this slot exists to prevent. It is
  // dropped rather than rendered: a fabricated receipt is strictly worse than no
  // receipt, because the monospace block is exactly what makes a reader stop
  // doubting. Only bytes THIS RUN read off disk survive to the page.
  const hasFile = typeof r.stdoutFile === 'string' && r.stdoutFile;
  if (!hasFile && r.stdout !== undefined) {
    reviewNotes.push('receipt for ' + (f.id || '?') + ' supplied stdout inline with no ' +
                     'stdoutFile; dropped (only output the renderer read off disk is shown)');
    delete r.stdout;
  }

  if (hasFile) {
    const problem = receiptFileProblem(r.stdoutFile);
    let raw = null;
    if (!problem) {
      try { raw = fs.readFileSync(path.resolve(WORK_ROOT, r.stdoutFile), 'utf-8'); } catch (e) { raw = null; }
    }
    if (problem && problem !== 'unreadable') {
      reviewNotes.push('receipt for ' + (f.id || '?') + ' refused (' + problem + '), receipt dropped: ' + r.stdoutFile);
      delete f.receipt;
      return;
    }
    if (raw === null) {
      reviewNotes.push('receipt output unreadable, receipt dropped: ' + r.stdoutFile);
      delete f.receipt;
      return;
    }
    let lines = raw.replace(/\s+$/, '').split('\n');
    // The runner saves raw stdout, but a wrapped capture may already carry the
    // command line. Rendering ours on top of theirs echoes it twice, which is
    // exactly what an unedited terminal dump looks like. Drop the duplicate.
    if (lines.length && typedCmd && lines[0].replace(/^\$\s*/, '').trim() === String(typedCmd).trim()) {
      lines = lines.slice(1);
    }
    // The runner appends "exit N" as the file's last line. It is the machine's
    // own exit status, so it wins over whatever the payload typed, and it comes
    // off the list BEFORE the six-line cut: testing the last line after the
    // cut lost the status on exactly the long outputs where it mattered most
    // (v6.3.0 review, R6).
    // "xexit 0" is what the save form writes when the check's own output ended
    // without a newline: the status landed on the last output line. The status
    // is still the machine's, so it is taken from wherever it sits, and the
    // output before it is kept (review of the #162 cycle, R13).
    const last = lines.length ? lines[lines.length - 1] : '';
    const exitLine = /^([\s\S]*?)\s*exit\s+(\d+)\s*$/i.exec(last);
    if (exitLine) {
      r.exit = Number(exitLine[2]);
      if (exitLine[1].trim()) lines[lines.length - 1] = exitLine[1]; else lines.pop();
    }
    let redacted = 0;
    let inKey = false;
    const kept = lines.slice(0, REVIEW_CAPS.receiptLines)
      .map(function (l) {
        if (inKey) {
          inKey = !KEY_END.test(l);
          redacted += 1;
          return '[redacted]';
        }
        inKey = KEY_BEGIN.test(l) && !KEY_END.test(l);
        const masked = maskReceiptLine(l);
        redacted += masked.count;
        l = masked.line;
        return l.length > REVIEW_CAPS.receiptCols ? l.slice(0, REVIEW_CAPS.receiptCols - 1) + '…' : l;
      });
    if (redacted) {
      reviewNotes.push('receipt for ' + (f.id || '?') + ': ' + redacted + ' secret-shaped token(s) redacted before rendering');
    }
    if (lines.length > REVIEW_CAPS.receiptLines) {
      kept.push('... ' + (lines.length - REVIEW_CAPS.receiptLines) + ' more lines');
    }
    r.stdout = kept;
  }
  // The path is this machine's and never belongs on the page, published or not.
  delete r.stdoutFile;
  if (!Array.isArray(r.stdout) || !r.stdout.length) {
    // Nothing to show. An authored check with no captured output is not evidence.
    if (!r.cmd) delete f.receipt;
  }
}

// Drop any field row still wearing a retired label. Returns how many went.
function refuseRetiredLabels(f) {
  if (!Array.isArray(f.fields)) return 0;
  const kept = f.fields.filter(function (row) {
    return !(row && typeof row.label === 'string' && RETIRED_FIELD_LABELS.test(row.label));
  });
  const dropped = f.fields.length - kept.length;
  if (kept.length) f.fields = kept; else delete f.fields;
  return dropped;
}

// The Audited out group: findings the audit killed, rendered behind the page's
// one disclosure. They are not ranked and not budgeted, but they obey the same
// receipt and label rules as the open page - an invented receipt is likeliest
// on exactly the finding the audit already rejected (v6.3.0 review, R7).
function auditedFindings(data) {
  const out = [];
  (Array.isArray(data.groups) ? data.groups : []).forEach(function (g) {
    if (!(g && typeof g.label === 'string' && /^audited out$/i.test(g.label.trim()))) return;
    (Array.isArray(g.findings) ? g.findings : []).forEach(function (f) { if (f) out.push(f); });
  });
  return out;
}

function applyReviewContract(data) {
  const findings = openFindings(data);
  let retired = 0;
  const over = [];

  // The receipt and label rules run over EVERY finding, killed ones included.
  auditedFindings(data).forEach(function (f) {
    loadReceipt(f);
    retired += refuseRetiredLabels(f);
  });

  findings.forEach(function (f) {
    loadReceipt(f);
    retired += refuseRetiredLabels(f);

    // Count the prose. Attachments are evidence, not prose, and never counted.
    const w = { what: proseWords(f.what), context: proseWords(f.context), fix: proseWords(f.fix) };
    f._words = w.what + w.context + w.fix;
    ['what', 'context', 'fix'].forEach(function (k) {
      if (w[k] > REVIEW_CAPS[k]) over.push((f.id || '?') + ' ' + k + ' ' + w[k] + '/' + REVIEW_CAPS[k]);
    });
  });

  if (retired) {
    reviewNotes.push('refused ' + retired + ' field row(s) using the retired four-field labels ' +
                     '(Why it matters / Example / Suggested fix); they were dropped, not rendered');
  }

  // The bottom line is the first screen, and its 25-word slot was the one cap
  // left to the prompt (issue #221, D11 and G2): a sentence that runs long
  // pushes the page's one job below the fold. An entry over the cap is cut to
  // its first 25 words, the cut is marked on the page with three plain dots so
  // the reader sees a shortened sentence rather than a complete-looking one,
  // and the slot is named on stderr beside the other caps.
  // Words are whitespace-separated tokens, the count the review prompt asks for.
  if (Array.isArray(data.bottomLine)) {
    data.bottomLine = data.bottomLine.map(function (s, i) {
      if (typeof s !== 'string') return s;
      const words = s.trim().split(/\s+/).filter(Boolean);
      if (words.length <= REVIEW_CAPS.bottomLineWords) return s;
      reviewNotes.push('over cap: bottomLine[' + i + '] ' + words.length + '/' + REVIEW_CAPS.bottomLineWords +
                       ' words, trimmed to the first ' + REVIEW_CAPS.bottomLineWords);
      // Three ASCII periods, never the Unicode ellipsis: the marker has to read
      // the same on the page, on a terminal and in a diff.
      return words.slice(0, REVIEW_CAPS.bottomLineWords).join(' ') + '...';
    });
  }
  if (!findings.length) return;

  // Demote from the bottom of the ranking until the page fits.
  const ranked = rankFindings(findings);

  // Write the ranking back into the payload, or it changes nothing: the shell
  // renders groups[] in the order it receives them, so a ranking computed and
  // left in a local variable is exactly the "renders in payload order" bug this
  // is meant to fix. The specialist groups collapse into one ranked list -
  // grouping by specialist put a Suggest above eight Warns in a real artifact,
  // and each finding already carries its own [specialist] tag, so nothing is
  // lost. The Audited out group is preserved untouched, after the survivors.
  if (Array.isArray(data.groups)) {
    const audited = data.groups.filter(function (g) {
      return g && typeof g.label === 'string' && /^audited out$/i.test(g.label.trim());
    });
    data.groups = [{ label: '', findings: ranked }].concat(audited);
  } else if (Array.isArray(data.findings)) {
    data.findings = ranked;
  }

  // The budget is spent on Blocks first, in rank order, and only then on the
  // rest: a floor on demotion, not on order. Ranking by locus stands, so a
  // Block still renders below a user-locus Suggest; but when the page is full
  // it is the lowest-ranked non-Block that goes to a one-line row, and a Block
  // is demoted only once every open finding is a Block. Without this, nine
  // optional items could bury a blocker on a page whose job is surfacing it
  // (v6.3.0 review, R9).
  const isBlock = function (f) { return f.severity === 'block'; };
  const order = ranked.filter(isBlock).concat(ranked.filter(function (f) { return !isBlock(f); }));
  let spent = 0, open = 0, demoted = 0;
  order.forEach(function (f) {
    const fits = (spent + f._words) <= REVIEW_CAPS.pageWords && open < REVIEW_CAPS.openFindings;
    if (fits) { spent += f._words; open += 1; delete f.demoted; }
    else { f.demoted = true; demoted += 1; }
    delete f._words;
  });

  over.forEach(function (o) { reviewNotes.push('over cap: ' + o); });
  reviewNotes.push('open prose ' + spent + '/' + REVIEW_CAPS.pageWords + ' words, ' +
                   open + ' open, ' + demoted + ' demoted to one-line rows');
}

// Embed FIRST, then strip. The scrub rewrites the home-directory prefix to ~/,
// and a screenshot left under the home directory but outside the repo was
// rewritten before the embedder read it, so the publish-bound render alone
// showed "image unavailable" while the local render embedded it fine
// (holistic review, R1). A data: URI carries no path, so once the image is
// inline there is nothing left for the scrub to touch.
// --- item 5: the standing review page (issue #161) ---
//
// A new timestamped page every run is a backlog, and no per-page redesign
// touches a backlog: cut every page to 600 words and after forty cycles there
// are forty unread pages. Reading one changes nothing about the next, so
// reading is unpaid work with no terminus.
//
// So the review page is identity-keyed like a plan view: one page per repo, at
// one URL, replaced in place. What that buys is a page that can go EMPTY, and
// going empty means something.
//
// The other half is memory. Because the file at the stable path is the previous
// run's page, this run can read it and say what changed. A finding the reader
// already saw and left alone should not present itself as news.
// The key rule itself (path plus the first claim words, the severity lead and
// the line number left out, the payload's own `key` winning) lives in
// merge-findings.js, the pass that merges findings on it (issue #211), so the
// identity this page uses to recognise a finding across runs and the identity
// that pass merges on are one rule in one place.
const { stableFindingKey } = require('./merge-findings.js');

// Pull the payload back out of a page this script wrote earlier. Three states,
// because two of them used to collapse into one: no page at all is a first
// run, and says so; a page that exists but cannot be read (a hand-edited file,
// a page from an older version) is NOT a first run, and calling it one told
// the reader nothing here was new when in fact nothing could be compared
// (v6.3.0 review, R8).
function priorPayload(file) {
  if (!fs.existsSync(file)) return { state: 'none' };
  let html;
  try { html = fs.readFileSync(file, 'utf-8'); } catch (e) { return { state: 'unreadable' }; }
  const m = html.match(/<script[^>]*id="render-data"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { state: 'unreadable' };
  try { return { state: 'ok', data: JSON.parse(m[1]) }; } catch (e) { return { state: 'unreadable' }; }
}

// ---- the cycle summary's standing-page memory (issue #163) ----------------
// The review page's memory speaks in findings ("new / still open / resolved").
// A cycle summary has no standing backlog: its items are events that happened
// once. So it reuses priorPayload() above verbatim and nothing else - not
// carryForward (lens-merging is a review concept; a /document run always sees
// the whole cycle), not stableFindingKey, not openFindings. Its log keeps
// CYCLE_LOG_MAX entries (declared beside standingPage).

// The date this cycle is filed under. /document may set `date` outright; if it
// does not, the subtitle it already writes begins with one.
function cycleDate(d) {
  if (!d || typeof d !== 'object') return '';
  if (typeof d.date === 'string' && d.date.trim()) return d.date.trim();
  const m = typeof d.subtitle === 'string' ? d.subtitle.match(/\d{4}-\d{2}-\d{2}/) : null;
  return m ? m[0] : '';
}

// How many commits and files this cycle touched, for the sinceLast line.
function cycleCounts(d) {
  let commits = Number(d && d.commitCount);
  if (!(commits > 0) && Array.isArray(d && d.commitChart)) {
    commits = d.commitChart.reduce(function (n, r) { return n + (Number(r && r.count) || 0); }, 0);
  }
  let files = 0;
  const fbc = d && d.filesByCategory;
  if (fbc && typeof fbc === 'object') {
    Object.keys(fbc).forEach(function (k) { if (Array.isArray(fbc[k])) files += fbc[k].length; });
  }
  return { commits: commits > 0 ? commits : 0, files: files };
}

function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

// Build this run's log from the page it replaces: the cycle that page showed
// becomes the newest log entry, ahead of the entries it was already carrying.
// The renderer owns this key outright - a supplied cycleLog is replaced, the
// same way sinceLast is - so /document never has to remember past cycles.
function carryCycleLog(data, prior) {
  const carried = (prior.state === 'ok' && Array.isArray(prior.data.cycleLog))
    ? prior.data.cycleLog.filter(function (e) { return e && typeof e === 'object'; })
    : [];

  const log = [];
  if (prior.state === 'ok') {
    const p = prior.data;
    const line = typeof p.title === 'string' ? p.title.trim() : '';
    // A page whose title was never set to a real cycle name contributes no
    // entry: "Cycle Summary" in a history list tells the reader nothing.
    if (line && !/^cycle summary$/i.test(line)) {
      log.push({ date: cycleDate(p), pill: typeof p.pill === 'string' ? p.pill : '', line: line });
    }
  }
  data.cycleLog = log.concat(carried).slice(0, CYCLE_LOG_MAX);
  if (!data.cycleLog.length) delete data.cycleLog; // an empty section renders nothing
}

// ---- docs and code disagree (issue #262) ---------------------------------
// A mismatch /document reported but did not fix (the code looks wrong, or it
// is unclear which side is) stays on the cycle page until a later run finds the
// doc and the code agreeing. Unlike the cycle log, this IS a standing backlog,
// and the renderer owns the carrying for the same reason it owns the log: a
// run that leaves an item out of its payload cannot lose it. Only a key listed
// in docMismatchesFixed closes one.
//
// The key is the doc and its quoted text, never the line number: lines move
// with every edit above them, and a key that moved with them would close the
// item and open a copy (the lesson of #210-213: key on the text a finding is
// about). Each item records the commit it was reported at, and a key listed as
// fixed closes it only when that commit is in HEAD's history. The page is one
// log for the whole repository, written from every worktree, so without that
// rule a sibling branch that never had the change would read the two agreeing
// and close another branch's report (the lesson of #237).
const MISMATCH_TEXT = ['doc', 'docText', 'code', 'codeText', 'why'];
const MISMATCH_LINES = ['docLine', 'codeLine'];

function mismatchKey(m) { return String(m.doc || '') + '\n' + String(m.docText || '').trim(); }

// Keep only the fields the page shows, as strings and line numbers, so a payload
// cannot smuggle anything else onto the page.
function cleanMismatch(m) {
  const out = {};
  MISMATCH_TEXT.forEach(function (k) { if (typeof m[k] === 'string' && m[k].trim()) out[k] = m[k].trim(); });
  MISMATCH_LINES.forEach(function (k) { const n = Number(m[k]); if (Number.isInteger(n) && n > 0) out[k] = n; });
  return out;
}

// Whether `at` is in HEAD's history. No recorded commit (a render outside a
// repository) means no branch to protect, so it counts as in history. A value
// that is not a commit hash never reaches git as an argument. A commit outside
// HEAD's history is out of reach only while another branch still holds it: a
// branch rebased, or squash-merged and deleted, leaves its commit on no branch
// (or gone), and an item recorded there could otherwise never close.
function commitInHistory(at) {
  if (!at) return true;
  if (!/^[0-9a-f]{7,40}$/.test(at)) return false;
  if (gitRead(['merge-base', '--is-ancestor', at, 'HEAD']) !== null) return true;
  return !gitRead(['branch', '--all', '--contains', at, '--format=%(refname)']);
}

function isPlainObject(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
function stringList(x) { return Array.isArray(x) ? x.filter(function (s) { return typeof s === 'string'; }) : []; }

// Returns the keys this run closed, for trackBranchMismatches below.
function carryDocMismatches(data, prior) {
  const fixed = new Set(Array.isArray(data.docMismatchesFixed) ? data.docMismatchesFixed.map(String) : []);
  const carried = (prior.state === 'ok' && Array.isArray(prior.data.docMismatches))
    ? prior.data.docMismatches.filter(isPlainObject) : [];
  const reported = Array.isArray(data.docMismatches) ? data.docMismatches.filter(isPlainObject) : [];
  const since = cycleDate(data) || new Date().toISOString().slice(0, 10);
  const at = gitRead(['rev-parse', 'HEAD']) || '';

  const out = [];
  const byKey = new Map();
  const closed = [];
  carried.forEach(function (m) {
    const key = mismatchKey(m);
    if (byKey.has(key)) return;
    if (fixed.has(key) && commitInHistory(m.at)) { closed.push(key); return; }
    const item = Object.assign(cleanMismatch(m), { key: key, since: String(m.since || ''), at: String(m.at || '') });
    byKey.set(key, item);
    out.push(item);
  });
  reported.forEach(function (m) {
    const clean = cleanMismatch(m);
    const key = mismatchKey(clean);
    if (!clean.doc || !clean.docText) return; // nothing to key on, nothing to show
    // Reported again: take this run's lines and text, keep when and where it
    // was first reported.
    if (byKey.has(key)) { Object.assign(byKey.get(key), clean); return; }
    const item = Object.assign(clean, { key: key, since: since, at: at });
    byKey.set(key, item);
    out.push(item);
  });
  data.docMismatches = out;
  if (!out.length) delete data.docMismatches; // an empty section renders nothing
  return closed;
}

// A branch's page remembers two key lists for /merge's fold (issue #269): the
// open mismatches it started from (docMismatchesSeeded: the main page's, when
// its first page was seeded) and the ones it closed (docMismatchesClosed). The
// fold closes on the main page what the branch fixed, and leaves out a seeded
// item the main page no longer holds: the main page closed it meanwhile, and
// it must not come back. The renderer owns both lists and foldedAt, the way it
// owns the log, so a payload never sets them; the main page carries none.
function trackBranchMismatches(data, prior, closedNow, branch) {
  delete data.docMismatchesSeeded;
  delete data.docMismatchesClosed;
  delete data.foldedAt;
  if (!branch || prior.state !== 'ok') {
    if (branch && closedNow.length) data.docMismatchesClosed = closedNow;
    return;
  }
  const was = prior.data;
  const seeded = prior.seeded
    ? (Array.isArray(was.docMismatches) ? was.docMismatches.filter(isPlainObject).map(mismatchKey) : [])
    : stringList(was.docMismatchesSeeded);
  const closed = Array.from(new Set((prior.seeded ? [] : stringList(was.docMismatchesClosed)).concat(closedNow)));
  if (seeded.length) data.docMismatchesSeeded = seeded;
  if (closed.length) data.docMismatchesClosed = closed;
}

// One sentence about what changed since the reader last opened this page. The
// three prior states stay distinct here for the same reason they do on the
// review page: "no page yet" and "a page I could not read" are different facts.
// A branch's first page read the main page (issue #269), which its reader
// never opened as this page, so it says where its history came from instead.
// `branch` is the page's branch label, '' on the default branch.
function markCycleChanged(data, prior, branch) {
  const c = cycleCounts(data);
  const scope = c.commits || c.files
    ? plural(c.commits, 'saved checkpoint') + ' across ' + plural(c.files, 'file')
    : '';

  if (prior.state === 'none') {
    data.sinceLast = 'First cycle summary recorded for this ' + (branch ? 'branch' : 'repository')
      + (scope ? ': ' + scope + '.' : '.');
    return;
  }
  if (prior.seeded) {
    data.sinceLast = 'First cycle summary on branch ' + prior.seeded
      + ', starting from the main page\'s earlier cycles and open doc mismatches'
      + (scope ? '. This cycle: ' + scope + '.' : '.');
    return;
  }
  if (prior.state === 'unreadable') {
    data.sinceLast = 'The previous page could not be read, so nothing here is compared against it'
      + (scope ? '. This cycle: ' + scope + '.' : '.');
    return;
  }
  const wasTitle = typeof prior.data.title === 'string' ? prior.data.title.trim() : '';
  const showed = wasTitle && !/^cycle summary$/i.test(wasTitle) ? ' It previously showed ' + wasTitle + '.' : '';
  data.sinceLast = (scope
    ? 'Since you last opened this page: ' + scope + '.'
    : 'Since you last opened this page.') + showed;
}

// The seeded must-check findings (review.md Phase 3) carry the judge that
// raised the gap as their specialist. They are re-read from the plan the Plan
// Compliance row selects, so they belong to the plan lens; before issue #219
// no lens token ever matched them and they were carried forever. Since #231
// the plan's tally and its [check] lines seed `check-first` findings, re-read
// the same way. Hyphenated tokens are otherwise matched whole on purpose:
// `security-audit` must never be resolved by a `security` run
// (security-audit/SKILL.md).
//
// A plan run re-reads only its own plan, though (issue #310): the #300 review
// would have closed three findings the #293 plan still owed by listing the
// plan lens. So the payload names the plan it seeded from in `mustCheckPlan`,
// the renderer stamps that path on each must-check finding the payload brings
// (`seededFrom`, set here and never taken from a payload), and carryForward
// closes a carried must-check finding only for the plan it belongs to.
const SEEDED_SPECIALISTS = ['plan-critic', 'design-critic', 'interaction-pass', 'check-first'];
function isSeeded(specs) {
  return specs.some(function (sp) { return SEEDED_SPECIALISTS.indexOf(sp) !== -1; });
}

// The payload's `mustCheckPlan` as { rel, text }: its path from the copy that
// holds it, with forward slashes (the stamp), and the plan's text (the Source
// line test). Null, with a note, when it is absent, outside the project or
// unreadable: a plan the renderer cannot read closes nothing, so every
// must-check finding is carried as still open. The key on the page is
// rewritten to `rel`, or dropped when it cannot be used.
function mustCheckPlanOf(data) {
  if (data.mustCheckPlan === undefined || data.mustCheckPlan === null) return null;
  const raw = typeof data.mustCheckPlan === 'string' ? data.mustCheckPlan.trim() : '';
  delete data.mustCheckPlan;
  const abs = raw ? path.resolve(WORK_ROOT, raw) : '';
  let why = null;
  let text = null;
  if (!raw) why = 'is not a path';
  else if (!underRepoRoot(abs)) why = 'names a file outside the project';
  else {
    try { text = fs.readFileSync(abs, 'utf-8').replace(/\r\n/g, '\n'); } catch (e) { why = 'names a file that could not be read'; }
  }
  if (why) {
    reviewNotes.push('mustCheckPlan ' + why + ', so it is treated as absent: no must-check finding is stamped or closed by this run');
    return null;
  }
  const root = underRoot(abs, WORK_ROOT) ? WORK_ROOT : REPO_ROOT;
  const rel = path.relative(path.resolve(root), abs).split(path.sep).join('/');
  data.mustCheckPlan = rel;
  return { rel: rel, text: text };
}

// The finding's Source row, the must-check line as the plan holds it, or ''.
function sourceLineOf(f) {
  const row = (Array.isArray(f.fields) ? f.fields : []).find(function (r) {
    return r && typeof r.label === 'string' && /^source$/i.test(r.label.trim()) && typeof r.value === 'string';
  });
  return row ? row.value.trim() : '';
}

// Why a carried must-check finding stays open, or null when this run closes
// it: only when the plan lens ran, the run names its plan, and the finding
// belongs to that plan (its stamp names it, or the plan holds its Source line
// word for word, which is how a follow-up plan takes over an older plan's
// open lines). No other lens closes one, merged or not.
function mustCheckReason(f, planRan, plan) {
  if (!planRan) return 'mcLens';
  if (!plan) return 'mcNoPlan';
  if (f.seededFrom === plan.rel) return null;
  const source = sourceLineOf(f);
  if (source && plan.text.indexOf(source) !== -1) return null;
  return 'mcOther';
}

// The row a carried must-check finding shows on the page, saying in plain
// words why it stayed open (review of #310, R15): the reason used to reach
// only the terminal. The renderer owns the row; carryForward replaces it on
// every carry, and a payload's own copy is stripped.
const MUST_CHECK_OPEN_LABEL = 'Still open because';
function mustCheckOpenRow(f, reason) {
  let value = 'the plan check did not run this time, and only it can close a must-check item.';
  if (reason === 'mcNoPlan') value = 'this review named no plan, and only a review that names the plan this item came from can close it.';
  if (reason === 'mcOther') {
    value = 'it came from another plan (' + (f.seededFrom ? '<code>' + escapeHtmlText(f.seededFrom) + '</code>' : 'an earlier one') +
      '), and only a review of that plan, or of a later plan that copies this item, can close it.';
  }
  return { label: MUST_CHECK_OPEN_LABEL, value: value };
}
function withoutOpenRow(fields) {
  return (Array.isArray(fields) ? fields : []).filter(function (r) { return !(r && r.label === MUST_CHECK_OPEN_LABEL); });
}

// Which lenses a finding belongs to: its `specialist` ("code", "code, ux",
// "[code, ux]"), falling back to the group it sits in. Lowercased tokens, plus
// `plan` for a seeded finding.
function specialistsOf(f, groupLabel) {
  const raw = (typeof f.specialist === 'string' && f.specialist) || groupLabel || '';
  const specs = raw.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
  return isSeeded(specs) && specs.indexOf('plan') === -1 ? specs.concat('plan') : specs;
}

// A path as a payload might spell it, reduced to the form session-init's scope
// prints: forward slashes, no leading "./".
function normRelPath(p) {
  return String(p).trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');
}
function openFindingsWithLabels(data) {
  const out = [];
  (Array.isArray(data.groups) ? data.groups : []).forEach(function (g) {
    if (g && typeof g.label === 'string' && /^audited out$/i.test(g.label.trim())) return;
    const label = g && typeof g.label === 'string' ? g.label : '';
    (Array.isArray(g && g.findings) ? g.findings : []).forEach(function (f) { if (f) out.push({ f: f, label: label }); });
  });
  if (Array.isArray(data.findings)) data.findings.forEach(function (f) { if (f) out.push({ f: f, label: '' }); });
  return out;
}

// The highest R<n> a payload holds, in any string at any depth: a finding's id,
// and every number the run's own text names. A split note that says "seeded as
// R12", or a line of the fixed list, can name a finding that has since left the
// payload, and a carried finding given that number makes the text point at it.
// That happened in four reviews, the last on 2026-11-18, so a number the run
// wrote counts as taken, the same as an id it used. Reading too much only
// leaves a gap in the carried numbers; reading too little puts a finding under
// a number that means something else.
//   - Tags are dropped first, so an image's address or its embedded bytes are
//     never read as text the page prints. A tag opens only where a letter, a
//     slash, an exclamation mark or a question mark follows the bracket, as it
//     does in a browser: "5 < 10, see R7 > 3" is printed as written, and the
//     wider pattern proseWords() counts with would drop that R7 with the signs
//     (review of this change, R10).
//   - A number is a capital R at the start of a word, one to four digits, then
//     the end of the word: PR223, r40, R12a and R12345 are not finding numbers.
function highestNamedId(value) {
  let max = 0;
  (function walk(v) {
    if (typeof v === 'string') {
      const text = v.replace(/<[A-Za-z\/!?][^>]*>/g, ' ');
      const re = /\bR(\d{1,4})\b/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (Number(m[1]) > max) max = Number(m[1]);
      }
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (v && typeof v === 'object') {
      Object.keys(v).forEach(function (k) { walk(v[k]); });
    }
  })(value);
  return max;
}

// Merge by lens (issue #162, R18). The standing page is the repository's open
// findings, and a direct single-lens run (/review-code) sees only its own
// lens. Replacing the page with that would report every other lens's open
// finding as resolved, and a focused run cannot pass the full set because it
// never saw it. So a payload names the lenses that ran in `lenses`, and every
// open finding on the previous page whose lenses are all outside that list is
// carried forward, marked, ranked and budgeted with the rest, and counted as
// still open. A payload with no `lenses` is a full run and replaces the whole
// page, which is what every run did before this key existed.
//
// A lens running is not evidence about a file it never looked at (issue #219):
// a security pass over one range reported resolved a user-locus security
// finding raised on another. So a payload also names the files it reviewed in
// `reviewedFiles`, and a finding from a lens that ran is resolved only when its
// file is in that list. One on an unreviewed file, or with no file to match,
// is carried like one from a lens that did not run. Seeded must-check findings
// follow their own rule, file or no file (mustCheckReason above, issue #310):
// they close only when the plan lens runs and the run names (`plan`, from
// mustCheckPlanOf) the plan they belong to; any other run carries them. A
// finding with no file on a full check is the other exception: it looks at the
// project rather than a list of files and raises the finding again if it still
// holds, so nothing else would ever end it. `completeness` and `operations` are
// the rows only a full check sets. A payload with `lenses` and no
// `reviewedFiles` (a project's own command written before the key) resolves by
// lens alone, as before, and says so on stderr.
function carryForward(data, prior, plan) {
  if (!Array.isArray(data.lenses) || !data.lenses.length) return;
  const lenses = data.lenses.map(function (l) { return String(l).toLowerCase().trim(); }).filter(Boolean);
  const scoped = Array.isArray(data.reviewedFiles);
  const fullCheck = lenses.indexOf('completeness') !== -1 || lenses.indexOf('operations') !== -1;
  const planRan = lenses.indexOf('plan') !== -1;
  // Said whenever the list is missing, before the previous page is even read:
  // this note is how a caller's missing list shows, so it cannot wait for a
  // finding that happens to resolve (review of the #219 cycle, R4).
  if (!scoped) {
    reviewNotes.push('the payload sets lenses (' + lenses.join(', ') + ') but no reviewedFiles, so an open finding ' +
                     'from a lens that ran resolves by lens alone, whatever files this run reviewed');
  }
  if (prior.state !== 'ok') return;
  const reviewed = {};
  if (scoped) {
    data.reviewedFiles.forEach(function (p) {
      if (typeof p === 'string' && p.trim()) reviewed[normRelPath(p)] = true;
    });
  }
  const present = {};
  openFindings(data).forEach(function (f) { present[stableFindingKey(f)] = true; });

  const carried = [];
  const why = { lens: 0, file: 0, nofile: 0, mcLens: 0, mcNoPlan: 0, mcOther: 0 };
  openFindingsWithLabels(prior.data).forEach(function (item) {
    const specs = specialistsOf(item.f, item.label);
    const key = stableFindingKey(item.f);
    // A finding no lens can be read from is carried rather than resolved: the
    // page never reports as done what it cannot attribute to a lens that ran.
    // The copy below keeps the finding's own seededFrom, older stamp or none:
    // a run that carries a finding never stamps it.
    let reason = null;
    if (isSeeded(specs)) reason = mustCheckReason(item.f, planRan, plan);
    else {
      const ran = specs.some(function (sp) { return lenses.indexOf(sp) !== -1; });
      reason = ran ? null : 'lens';
      if (ran && scoped) {
        const rel = item.f.file && typeof item.f.file.relPath === 'string' ? normRelPath(item.f.file.relPath) : '';
        if (!rel) { if (!fullCheck) reason = 'nofile'; }
        else if (!reviewed[rel]) reason = 'file';
      }
    }
    if (!reason) return;
    if (present[key]) return;
    const copy = JSON.parse(JSON.stringify(item.f));
    delete copy.isNew; delete copy.demoted; delete copy._key;
    copy.carried = true;
    if (reason === 'mcLens' || reason === 'mcNoPlan' || reason === 'mcOther') {
      copy.fields = withoutOpenRow(copy.fields).concat(mustCheckOpenRow(copy, reason));
    }
    present[key] = true;
    why[reason] += 1;
    carried.push(copy);
  });
  if (!carried.length) return;

  // IDs reset per run, so a carried R1 would sit beside this run's R1 and
  // "fix R1" would point at two things. Carried findings continue the sequence
  // after this run's last number (review of the #162 cycle, R9). The key, not
  // the id, is a finding's identity across runs, so renumbering loses nothing.
  // "Last number" is the highest one anywhere in the payload, not only among
  // its ids: highestNamedId() says why.
  const maxId = highestNamedId(data);
  carried.forEach(function (f, i) { f.id = 'R' + (maxId + 1 + i); });

  if (Array.isArray(data.groups)) data.groups.push({ label: '', findings: carried });
  else if (Array.isArray(data.findings)) data.findings = data.findings.concat(carried);
  else data.groups = [{ label: '', findings: carried }];

  // The first screen was written before the carry happened, by an author who
  // never saw the previous page. A carried Block under a headline that says
  // "safe to ship" is a page contradicting itself, so the renderer says so
  // first, and the disposition counts the carried findings (R8).
  const carriedBlocks = carried.filter(function (f) { return f.severity === 'block'; }).length;
  if (carriedBlocks && Array.isArray(data.bottomLine)) {
    data.bottomLine.unshift(carriedBlocks === 1
      ? 'A blocker carried from an earlier run, not re-checked by this one, is still open below.'
      : carriedBlocks + ' blockers carried from earlier runs, not re-checked by this one, are still open below.');
    data.bottomLine = data.bottomLine.slice(0, 3);
  }
  if (typeof data.disposition === 'string' && data.disposition.trim()) {
    data.disposition = data.disposition.replace(/\s+$/, '') + ' ' + carried.length +
      (carried.length === 1 ? ' carried' : ' carried') + ' from earlier runs, not re-checked.';
  }
  const reasons = [];
  if (why.lens) reasons.push(why.lens + ' from lenses this run did not check (' + lenses.join(', ') + ' ran)');
  if (why.file) reasons.push(why.file + ' on files it did not review');
  if (why.nofile) reasons.push(why.nofile + ' with no file to match against reviewedFiles');
  if (why.mcLens) reasons.push(why.mcLens + ' must-check finding(s), which only the plan check closes, and it did not run');
  if (why.mcNoPlan) reasons.push(why.mcNoPlan + ' must-check finding(s), because the payload names no mustCheckPlan, and only a run that names the plan a finding came from closes it');
  if (why.mcOther) reasons.push(why.mcOther + ' must-check finding(s) from another plan than ' + plan.rel);
  reviewNotes.push('carried ' + carried.length + ' open finding(s) forward: ' + reasons.join(', '));
}

function markWhatChanged(data, prior) {
  const findings = openFindings(data);
  findings.forEach(function (f) { f._key = stableFindingKey(f); });

  if (prior.state === 'none') {
    data.sinceLast = findings.length
      ? 'First review recorded for this repository.'
      : 'First review recorded for this repository. Nothing open.';
    return;
  }
  if (prior.state === 'unreadable') {
    data.sinceLast = findings.length
      ? 'The previous page could not be read, so nothing here is marked new.'
      : 'Nothing open. The previous page could not be read.';
    // A single-lens run has nothing to carry from a page it cannot read, and
    // the other lenses' open findings vanish with it. Say so rather than let
    // the drop pass as a clean slate (review of the #162 cycle, R20).
    if (Array.isArray(data.lenses) && data.lenses.length) {
      data.sinceLast += ' Open findings from lenses other than ' + data.lenses.join(', ') +
        ' could not be carried, because only that page held them.';
    }
    return;
  }
  const before = {};
  openFindings(prior.data).forEach(function (f) { before[stableFindingKey(f)] = true; });

  let fresh = 0, carried = 0;
  findings.forEach(function (f) {
    if (!before[f._key]) { f.isNew = true; fresh += 1; }
    else if (f.carried) { carried += 1; }
  });
  const still = findings.length - fresh;
  const gone = Object.keys(before).filter(function (k) {
    return !findings.some(function (f) { return f._key === k; });
  }).length;

  const stillClause = still + ' still open from last time' +
    (carried ? ' (' + carried + ' carried, not re-checked by this run)' : '');
  const parts = [];
  if (fresh) parts.push(fresh + (fresh === 1 ? ' new finding' : ' new findings'));
  if (still) parts.push(stillClause);
  if (gone) parts.push(gone + ' resolved since');
  // A page whose findings are exactly the ones the reader already saw says so
  // first: a finding they left alone must not present itself as news, and a
  // moved line is the same finding (R10), so it lands here rather than as one
  // resolved and one new.
  if (!fresh && !gone && still) {
    data.sinceLast = 'Nothing has changed since you last opened this page: ' + stillClause + '.';
  } else {
    data.sinceLast = parts.length
      ? 'Since you last opened this page: ' + parts.join(', ') + '.'
      : 'Nothing has changed since you last opened this page.';
  }
  if (!findings.length) data.sinceLast = 'Nothing open. ' + (gone ? gone + ' resolved since you last looked.' : '');
}

// The review contract runs FIRST: it reads each receipt's output off disk, and
// the strip below would rewrite those paths out from under it.
if (opts.shell === 'review') {
  // A branch's page says which branch it is (issue #237), in the heading and in
  // the <title> that names the hosted page, so several pages in the gallery do
  // not all read "Review". A payload whose title already ends with the branch
  // (copied from the last page) is left as it is rather than doubled.
  if (branchLabel) {
    const base = (typeof parsed.title === 'string' && parsed.title.trim()) ? parsed.title.trim() : 'Review';
    const suffix = ' - ' + branchLabel;
    parsed.title = base.slice(-suffix.length) === suffix ? base : base + suffix;
  }
  // Three flags are the renderer's to set and never the payload's. A payload
  // that arrives carrying them is stripped before anything reads them, or
  // `carried: true` beside an inline stdout would walk straight past the
  // receipt guard. The must-check stamp `seededFrom` (issue #310) is the
  // renderer's too, set below from mustCheckPlan alone.
  openFindings(parsed).concat(auditedFindings(parsed)).forEach(function (f) {
    delete f.carried; delete f.isNew; delete f.demoted; delete f.seededFrom;
    if (Array.isArray(f.fields)) f.fields = withoutOpenRow(f.fields);
  });
  // The shell lets `specialist` default to the group label, but the contract
  // pass collapses the groups into one unlabeled list before the page is
  // written, and the next run then found no lens on such a finding and carried
  // it forever (review of the #162 cycle, R1). Stamp the label on first.
  (Array.isArray(parsed.groups) ? parsed.groups : []).forEach(function (g) {
    if (!g || typeof g.label !== 'string' || !g.label.trim()) return;
    if (/^audited out$/i.test(g.label.trim())) return;
    (Array.isArray(g.findings) ? g.findings : []).forEach(function (f) {
      if (f && typeof f === 'object' && !f.specialist) f.specialist = g.label.trim();
    });
  });
  // Stamp this run's plan on each must-check finding the payload itself
  // brings (issue #310), after the labels above so a group label counts. A
  // finding carried from the previous page is added later and keeps its own.
  const mustCheckPlan = mustCheckPlanOf(parsed);
  if (mustCheckPlan) {
    openFindings(parsed).forEach(function (f) {
      if (isSeeded(specialistsOf(f, ''))) f.seededFrom = mustCheckPlan.rel;
    });
  }
  // In stable mode the output path is deterministic, so the page this run is
  // about to replace can be read before it is overwritten. That is the whole
  // memory mechanism: the previous page IS the record of what the reader last
  // saw. A timestamped run has no predecessor to compare against and simply
  // skips this, which is why the standing page and the memory are one change
  // rather than two.
  let prior = { state: 'none' };
  if (opts.stable) {
    prior = priorPayload(path.join(pageDir, safeName + '.html'));
    carryForward(parsed, prior, mustCheckPlan);
  }
  applyReviewContract(parsed);
  if (opts.stable) {
    markWhatChanged(parsed, prior);
    openFindings(parsed).forEach(function (f) { delete f._key; });
  }
}
// The cycle summary is the second identity-keyed page (issue #163). Same memory
// mechanism as review, different vocabulary: events, not open findings. The path
// is derived from outDir + safeName exactly as above, so it follows the --name
// the caller passed (`cycle`, or this branch's `cycle-<branch>`) rather than
// hardcoding a filename. A branch's first page starts from the main page.
if (opts.shell === 'document' && opts.stable) {
  const priorCycle = cyclePredecessor(path.join(pageDir, safeName + '.html'), pageRef);
  carryCycleLog(parsed, priorCycle);
  const closedNow = carryDocMismatches(parsed, priorCycle);
  trackBranchMismatches(parsed, priorCycle, closedNow, pageRef.label);
  markCycleChanged(parsed, priorCycle, pageRef.label);
}
// The fixed list is an instruction to the carry above, never page content.
if (opts.shell === 'document') delete parsed.docMismatchesFixed;
// The debate page carries the same finding shape in its Recommended Actions,
// and the retired labels were refused only on the review shell (v6.3.0
// review, R23). Same rule, same note.
if (opts.shell === 'debate' && parsed.synthesis && Array.isArray(parsed.synthesis.actions)) {
  let retired = 0;
  parsed.synthesis.actions.forEach(function (a) { if (a && typeof a === 'object') retired += refuseRetiredLabels(a); });
  if (retired) {
    reviewNotes.push('refused ' + retired + ' field row(s) using the retired four-field labels ' +
                     '(Why it matters / Example / Suggested fix); they were dropped, not rendered');
  }
}
embedImages(parsed);
if (opts.noAbs) stripAbsPaths(parsed);

// Re-stringify with every "<" escaped (islandJson) so the JSON can live inside
// a <script> block without "</script>" ever terminating it early.
const safeJson = islandJson(parsed);

const shellHtml = fs.readFileSync(shellPath, 'utf-8');
const tokensCss = fs.readFileSync(tokensPath, 'utf-8');

// --- inject into the shell's two slots ---
// Function-form replacements so "$" sequences in the CSS/JSON are inserted
// literally (string-form replacement would treat $& / $1 / $$ specially).
// Each placeholder must appear EXACTLY ONCE. The first-occurrence replace means
// a duplicate leaves a raw literal in the rendered output with no error signal.
function countOccurrences(str, sub) { return str.split(sub).length - 1; }
// Walks the shell's comment markers as a state machine and returns the first
// defect as { line, what }, or null when every comment opens once and closes
// once. Three defects, all with the same symptom: an opener while a comment is
// already open (HTML comments do not nest - the inner closer ends the OUTER
// comment), a closer while no comment is open (a stray "-->" typed into prose
// ends the header just the same), and a comment that never closes. The
// symptom is what matters, so all three are refused, not just the one that
// shipped (review of #159, R3).
function findCommentDefect(html) {
  const marker = /<!--|-->/g;
  let open = false, m;
  while ((m = marker.exec(html)) !== null) {
    const line = html.slice(0, m.index).split('\n').length;
    if (m[0] === '<!--') {
      if (open) return { line: line, what: 'a comment opener inside an open comment' };
      open = true;
    } else {
      if (!open) return { line: line, what: 'a comment closer with no comment open' };
      open = false;
    }
  }
  if (open) return { line: html.split('\n').length, what: 'a comment that never closes' };
  return null;
}
// The markup fields of every page pass through one cleaner before innerHTML
// (issue 325, ledger I3, for the review, explore and debate pages; the plan,
// audit, cycle and document view pages since the review of issue 325): it
// keeps the tags those pages are written with (code, strong, em, b, i, br,
// pre, a with a safe href, img with a data: or https src) and turns every
// other tag into text, so a script, an event handler or a javascript: link in
// a payload, in a project's markdown, or in text an earlier page carries
// forward, never runs. An image it cannot keep shows the "image unavailable"
// note the page maker writes for an image it cannot inline. The function is
// placed into each shell as source text, so it uses only what a shell's
// script may: no Set, no RegExp constructor, no parseInt.
function sanitizeHtml(markup) {
  var s = markup == null ? '' : String(markup);
  var keep = { code: [], strong: [], em: [], b: [], i: [], br: [], pre: [], a: ['href', 'title'], img: ['src', 'alt'] };
  function plain(x) { return x.replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function decoded(v) {
    return v.replace(/&#x([0-9a-f]+);?/gi, function (m, h) { return String.fromCharCode(Number('0x' + h)); })
      .replace(/&#([0-9]+);?/g, function (m, d) { return String.fromCharCode(Number(d)); })
      .replace(/&colon;/gi, ':').replace(/&tab;|&newline;/gi, '').replace(/[\s\u0000-\u001f]+/g, '');
  }
  function safeHref(v) {
    var d = decoded(v);
    if (/^(?:https?:\/\/|vscode:\/\/|mailto:|#)/i.test(d)) return true;
    return !/^[^\/?#]*:/.test(d);
  }
  function safeSrc(v) {
    return /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+\/=]+$/.test(v) || /^https:\/\/[^\s"'<>]+$/.test(v);
  }
  function tag(m) {
    var name = m[2].toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(keep, name)) return plain(m[0]);
    var rest = m[3].replace(/\/\s*$/, '');
    if (m[1]) return /^\s*$/.test(rest) ? '</' + name + '>' : plain(m[0]);
    var out = '<' + name;
    var attr = /\s+([a-zA-Z][a-zA-Z0-9:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    var used = 0;
    var a;
    while ((a = attr.exec(rest)) !== null) {
      used += a[0].length;
      var key = a[1].toLowerCase();
      var v = a[2] != null ? a[2] : a[3] != null ? a[3] : a[4] != null ? a[4] : '';
      if (keep[name].indexOf(key) === -1) continue;
      if (key === 'href' && !safeHref(v)) continue;
      if (key === 'src' && !safeSrc(v)) return '<em class="img-omitted">image unavailable</em>';
      out += ' ' + key + '="' + v.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '"';
    }
    if (used !== rest.replace(/\s+$/, '').length) return plain(m[0]);
    if (name === 'img' && out.indexOf(' src=') === -1) return '<em class="img-omitted">image unavailable</em>';
    return out + '>';
  }
  var re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s[^<>]*)?)>/g;
  var res = '';
  var last = 0;
  var m;
  while ((m = re.exec(s)) !== null) {
    res += plain(s.slice(last, m.index)) + tag(m);
    last = re.lastIndex;
  }
  return res + plain(s.slice(last));
}
const SANITIZED_SHELLS = ['review', 'explore', 'debate', 'plan', 'audit', 'document', 'docview'];
if (SANITIZED_SHELLS.indexOf(opts.shell) !== -1 && countOccurrences(shellHtml, '/*__SANITIZE__*/') !== 1)
  die('shell must contain /*__SANITIZE__*/ exactly once: ' + shellPath);
if (countOccurrences(shellHtml, '/*__TOKENS__*/') !== 1)
  die('shell must contain /*__TOKENS__*/ exactly once: ' + shellPath);
if (countOccurrences(shellHtml, '__RENDER_DATA__') !== 1)
  die('shell must contain __RENDER_DATA__ exactly once: ' + shellPath);
// A shell's header comment must open once and close once. Anything else ends
// the header early, and everything after that point renders as visible page
// text above the title with no other error signal anywhere - the render
// succeeds and prints a path (issue #159, v6.1.0 plan-shell regression).
// Refuse it here, naming the line.
const defect = findCommentDefect(shellHtml);
if (defect)
  die('shell has a malformed HTML comment - ' + defect.what + ' - which ends the ' +
      'header comment early and renders the rest as page text: ' +
      shellPath + ':' + defect.line);
const out = shellHtml
  .replace('/*__TOKENS__*/', function () { return tokensCss; })
  .replace('/*__SANITIZE__*/', function () { return sanitizeHtml.toString(); })
  .replace('__RENDER_DATA__', function () { return safeJson; });

// --- name the page from the payload (issue #154) ---
// The <title> tag is the page's identity wherever it is viewed: the browser tab
// locally, and the hosted page's name when the artifact is published. A publish
// cannot override it - a title supplied alongside the file is only a fallback
// for a file that has none, and the tag always wins - so the tag is the ONLY
// place a per-artifact name can come from. Without this, every published review
// is called "Review" and every plan "Plan", which makes a list of them useless.
//
// Each shell ships a sensible static default in its <head>; this swaps in the
// payload's own name when it has one. Two field names cover all seven shells:
//   review, document, audit, docview, plan -> "title"
//   debate, explore                        -> "topic"
// When the payload carries neither, the shell's default stands and the output is
// byte-identical to what it was before this step.
function escapeHtmlText(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const rawTitle = [parsed.title, parsed.topic].find(function (t) {
  return typeof t === 'string' && t.trim() !== '';
});

let finalHtml = out;
if (rawTitle) {
  // Every shell carries exactly one <title> in its <head>, so a first-occurrence
  // replace is unambiguous. Non-greedy so a malformed shell cannot swallow the
  // rest of the document. Function-form replacement so "$" sequences in the
  // title are inserted literally, matching the two slot injections above.
  let replaced = false;
  finalHtml = out.replace(/<title>[\s\S]*?<\/title>/, function () {
    replaced = true;
    return '<title>' + escapeHtmlText(rawTitle.trim()) + '</title>';
  });
  // Not fatal: a missing <title> costs the page its name, not its content. Warn
  // on stderr so stdout stays the output path and nothing downstream breaks.
  if (!replaced) {
    console.error('render-html.js: warning: no <title> found in ' + opts.shell +
                  '-shell.html; page keeps the shell default');
  }
}

// --- compute the output path ---
function pad(n) { return String(n).padStart(2, '0'); }
const d = new Date();
const ts = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '-' +
           pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());

// path.resolve handles both relative (against the cwd, i.e. the project root)
// and absolute --out-dir values. --out-dir is a trusted local argument; only
// --name needed sanitizing above. pageDir is that folder, or the main copy's
// artifacts/html for a standing review or cycle page (issue #237).
const outDir = pageDir;
fs.mkdirSync(outDir, { recursive: true });

let outPath;
if (opts.stable) {
  // Stable mode: identity-keyed filename, overwritten freely on every run.
  // The point is replacement (a re-plan refreshes plans/PLAN-issue-<n>.html in
  // place), so no timestamp and no -N guard. (issue #129)
  outPath = path.join(outDir, safeName + '.html');
} else {
  // Collision-proof: the common case is <name>-<ts>.html. A same-second re-run
  // gets -2, -3, ... so a fast double run never overwrites a prior artifact.
  outPath = path.join(outDir, safeName + '-' + ts + '.html');
  let n = 2;
  while (fs.existsSync(outPath)) {
    outPath = path.join(outDir, safeName + '-' + ts + '-' + n + '.html');
    n++;
  }
}

writeReal(outPath, finalHtml);

// The contract accounting goes to STDERR, beside the path, never into it.
// stdout carries the path alone because callers capture it; stderr is where a
// human (and the session handing over the link) sees a verbosity regression on
// the run that caused it, rather than six weeks later in an audit nobody runs.
if (reviewNotes.length) {
  reviewNotes.forEach(function (n) { console.error('render-html.js: ' + n); });
}

process.stdout.write(outPath + '\n'); // stdout = the path only; callers capture it
