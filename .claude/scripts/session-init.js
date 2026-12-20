#!/usr/bin/env node

// session-init.js - Aggregates everything a cycle command (/explore, /create-plan,
// /pair-debug, /execute) reads at session start into ONE JSON object on stdout, so
// the command makes a single call instead of 4-5 sequential file/git roundtrips
// (CODEBASE_MAP.md staleness checks, LESSONS.md, plans/ listing, worktree detection).
//
// Contract (mirrors generate-index.js):
//   - stdout = exactly one JSON object (the data). Nothing else is ever written there.
//   - stderr = human-readable diagnostics only, and only when something is off
//     (LESSONS: "Diagnostic output to stderr when stdout is captured by another LLM").
//   - Strictly READ-ONLY: never writes a file, never mutates git state.
//   - Fail-soft: exits 0 even when optional inputs (map, lessons, plans) are absent.
//     A missing piece is reported as exists:false / empty, not an error, so callers
//     degrade gracefully. The only hard requirement is a working git checkout.
//   - Zero dependencies: only Node built-ins (child_process, fs, path).
//   - Size budget (harness research, P6-C1): Claude Code replaces a Bash result
//     over about 30 KB with a 2 KB preview and a saved file, so a command reading
//     this output loses everything past the preview. The session-start object
//     is kept under 16,000 characters, half that cut, wherever trimming can do it: a LESSONS.md over 8 KB comes
//     back as a handle instead of its content, and only the newest plans are listed
//     in full (both below); the total is then measured, and parts that add up past
//     it are trimmed in a fixed order (fitSessionStart). --scope cannot promise a size, since it lists every
//     file in the range, so it puts the fields a command acts on first: scopeLine
//     and uncommitted.baseline land inside the first 2,000 bytes, and each file
//     list comes after the fields that describe it. Every mode leads with the
//     fields a command reads first and ends with cwd, which it rarely needs.
//   - git always runs with an argument ARRAY, never a shell string, so nothing a
//     caller passes (a range typed into /review) can reach a shell.
//
// Modes:
//   node session-init.js                          the session-start object
//   node session-init.js --scope [<base>..<end>]  what a review covers (#182, below)
//   node session-init.js --scope [<range>] --out reports/receipts/<stamp>/scope.json
//                                                 the same, saved by the script (#250, below)
//   node session-init.js --models                 only the model mode (#205, below)
//   node session-init.js --session                only the session's size and its verdict (#338, below)
//   node session-init.js --cycle-start            where /document's cycle window starts (#265, below)
//   node session-init.js --lessons                duplicated lesson leads and leads with no write-up (#265, below), plus the index's bytes, cap and overCap (#277)
// Each takes an optional --mode <best|fit|cheap>, the mode a command's "mode:" word
// asked for, and each output carries the resolved "models" object.
//
// --out <file> (#250), with --scope only: /review saved the scope with a `>`
//   redirect, and a redirect stops a default-mode session for approval even when
//   this script's own permission row allows it. With --out the script writes the
//   whole scope object (the layout --scope prints) to the file, making its folders,
//   and prints the same object with every "files" and "commits" list left out, plus
//   "savedTo" (the path relative to the working-copy root), so the caller reads the
//   fields it acts on without a second call. The session-init permission rows allow
//   any arguments, so --out writes only under <root>/reports/receipts/ and only a
//   .json file: a path outside it, any symlink on the way down from the root
//   (checked before a folder is made, so nothing is created elsewhere), a target
//   that is itself a symlink (opened with O_NOFOLLOW where the platform has it), or
//   a folder that resolves outside it is refused. A refusal prints the full scope
//   object as without --out, plus "outError", and writes no file. --out without
//   --scope is the usual one-object error.
// Any other argument prints {"generatedAt", "cwd", "error"} and exits 0.
//
// models (#205): which model each helper runs on this cycle.
//
//   "models": {
//     "mode": "best" | "fit" | "cheap",
//     "source": "argument" | "plan" | "default",
//     "plan": "PLAN-issue-205.md" | null,       source "plan" only
//     "buildModel": "opus" | "session",          the model the plan is built on
//     "buildModelApplies": "above-opus",         fit and cheap only: opus is named
//                                                for a session above Opus; at or
//                                                below it the build stays (#333)
//     "perRole": { "review-code-finder": "sonnet", ..., "audit-skeptic": "session" },
//     "warning": "<one plain sentence>"          only when an input was ignored
//   }
//
//   The mode comes from, in order: --mode; else the newest plans/PLAN-*.md's
//   `**Models:** <mode>` line while that plan is unfinished; else fit. Unfinished
//   means the plan has no Start commit yet, no commit after it yet, or some commit
//   after it that is not on the remote (the same test --scope uses to call a plan
//   shipped). A plan whose start is missing or not an ancestor of HEAD does not apply.
//   perRole: the eight review finders and index-mapper move with the mode: best
//   gives the finders "session", cheap gives "sonnet", and fit gives the model each
//   one's agent file names, read from the agents/ folder beside this script's own
//   folder (the plugin's agents on a plugin install, .claude/agents/ in the toolkit
//   repo), the files the dispatch itself uses; "inherit" or no model line reads as
//   "session". Best gives index-mapper its agent file's model too, as fit does
//   (#208): on the measured chunk Sonnet at medium covered every file the session
//   model did, for less, so in best the session model adds cost and no coverage.
//   The judges and the correction extractor are always "session". "session" means
//   the dispatcher passes the alias of its own model family (the Agent tool's model
//   takes only sonnet, opus, haiku and fable), and a dispatcher never passes a model
//   above its own, so its judges never sit below the finders they audit. buildModel is "session" for best and
//   "opus" for fit and cheap, which also print buildModelApplies "above-opus":
//   nothing runs above the model the session started on, so only a session above
//   Opus moves the build to an Opus session (#333). The script cannot see the
//   session's model; the session applies the cap.
//   Run from the copy for Codex, Antigravity and Gemini CLI (.agents/tk/scripts/,
//   #337), each helper's file model comes from the copy's roster.json, so perRole
//   names the same tiers as in Claude Code; buildModel is "session" and there is
//   no buildModelApplies. The copy's page about models maps each tier to a model.
//
// session (#338): how large this session already is, and whether the newest plan's
// build belongs in a fresh session. The plan stage reads it at its close
// (--session, a call of its own, because the size at its start is long out of
// date). The session-start object carries it too, as a spare that no stage reads
// today: the build stage's own stop at its start was refused at the wording page
// of 2026-12-20, so typing the build command in a large session builds there.
//
//   "session": {
//     "size": 412345 | 0 | null,        the last main-session call's tokens: input,
//                                       cache read and cache creation; 0 for a record
//                                       with no call yet; null when unknown
//     "line": 200000,                   the fresh-start line
//     "large": true | false | null,     size >= line; null when unknown
//     "verdict": "fresh" | "here" | "unknown",
//     "reason": "<one plain sentence>"
//   }
//
//   fresh: the size is at or over the line and the newest plan has no step done
//     (progress 0 and no Start commit line). here: under the line, or the newest
//     plan is already under way (a step done, or a Start commit, so a build picked
//     up again is never stopped), or there is no plan. unknown: no session id, an
//     id that is not a plain name (its text is never printed), no record found, or
//     a record over 64 MB whose end holds no call. Nothing blocks on unknown.
//   The id is CLAUDE_CODE_SESSION_ID, which Claude Code sets for the commands a
//   session runs. The record is <id>.jsonl in any folder under Claude Code's
//   projects folder (a side copy's folder has another name), read from its end the
//   way scripts/hold-compression.js reads it: the newest assistant line that is not
//   a helper's (isSidechain), whose usage is not empty. A helper's own records sit
//   in a subfolder and are never opened.
//   Two seams for tests and practice runs, named here and in no doc:
//     CLAUDE_CONFIG_DIR     places the records folder (<it>/projects), as Claude Code
//                           itself reads it; unset, the .claude folder in the home folder
//     TK_FRESH_START_LINE   replaces 200,000 with a whole number (1 to 999,999,999)
//
// Session-start object, in this order: generatedAt, newestPlan, models, session,
// worktree, map, lessons, plans, plansOmitted (only when plans were left out), cwd.
// worktree is { isWorktree, gitDir, commonDir, branch, issueBranch }. issueBranch
// (#250) is true when the branch already has the toolkit's issue name,
// worktree-<number>-<label>, and false otherwise (another name, a detached HEAD,
// no git), so /explore, /create-plan and /document read the answer instead of
// piping the branch into grep, which stops a default-mode session for approval.
// lessons is { exists, path, hasDetail, bytes, cap, overCap, content } while LESSONS.md
// is 8 KB or less; cap is the index's size cap (44,000 bytes, #277) and overCap says
// whether bytes is past it, so /document can offer cuts. Over 8 KB, content is left
// out and the object carries a handle instead:
// { exists, path, hasDetail, bytes, cap, overCap, lines, ranges, head, note }, where ranges lists
// the line spans ({ from, to }, numbered from 1) that read the whole file, each
// 28,500 bytes or fewer (#253), head is the file's opening (at most 1,500
// characters, cut at a line end) and note says to read every range with the Read
// tool. map.overview over 8 KB is cut the same way, to its opening, and
// map.overviewCut (only then) says so. plans lists the newest 10 plans in full and the next 40 by name only
// ({ name }); plansOmitted counts the older ones beyond those 50.
// Each full plans[] entry is { name, progress, status, startCommit, models }. startCommit (#182)
// is the sha on the plan's `**Start commit:** <sha>` line (exactly that spelling, at
// the start of a line, 7 to 40 hex characters, nothing after it), which /execute
// writes into the plan header once when it starts; null when the plan has none.
// models (#205) is the lowercased word on the plan's `**Models:** <mode>` line, which
// /create-plan writes; null when the plan has none.
//
// --scope [<base>..<end>] (#182)
//   /execute commits every green step, so a review that looked only at uncommitted
//   work found nothing after a chained /execute. This mode names the commits a
//   review covers as well as the uncommitted work, in ONE JSON object:
//
//   {
//     "generatedAt": "2026-09-14T12:00:00.000Z",
//     "cwd": "/abs/folder/it/ran/in",
//     "root": "/abs/working/copy/root",        every path below is relative to it
//     "source": "argument" | "plan" | "unpushed" | "none",
//     "reason": null | "<code>",                set only when source is "none"
//     "message": null | "<one plain sentence>", set when source is "none", and when
//                                               the newest plan is shipped (it names
//                                               the range to pass; "plan" below)
//     "head": { "commit": "<sha>" | null, "branch": "main" | null,
//               "detached": false, "unborn": false },
//     "plan": null | {                          the newest plan, on a no-argument run
//       "name": "PLAN-issue-184.md",            (null when no plans/PLAN-*.md exists,
//                                               or when a range argument was given)
//       "startCommit": "<sha>" | null,          the full sha of its Start commit line
//       "commits": 12,                          commits after the start (when it resolves)
//       "unpushed": 3,                          source "plan" only: how many of them are
//                                               not on the remote (all, with no remote)
//       "reason": "plan-no-start" | "plan-start-missing" | "plan-start-not-ancestor"
//               | "plan-no-commits" | "plan-shipped"      only when the plan was NOT used
//     },
//     "range": null | {                         null when source is "none"
//       "base": "<sha>", "end": "<sha>",        the review covers base..end
//       "baseFrom": "argument" | "plan" | "upstream" | "default-branch",
//       "baseRef": "v7.1.0" | "PLAN-issue-184.md" | "refs/remotes/origin/main",
//                                               as typed, the plan file, or the ref used
//       "endRef": "HEAD",                                    as typed, or HEAD
//       "commitCount": 20,                      commits in base..end
//       "commits": [ { "sha": "<sha>", "subject": "Add x" } ],   newest 20 at most, newest first
//       "capped": true, "omitted": 5,           unpushed only: older commits left out
//       "fullBase": "<sha>",                    the base before the cap (equals base when
//                                               not capped); <fullBase>..HEAD includes them
//       "files": [ { "path": "docs/a b.md", "added": 3, "deleted": 1, "binary": false } ],
//       "added": 30, "deleted": 4
//     },
//     "uncommitted": {                          always reported, whatever the source
//       "staged":    { "files": [ ... ], "added": 60, "deleted": 0 },
//       "unstaged":  { "files": [ ... ], "added": 0, "deleted": 0 },
//       "untracked": { "files": [ ... ], "added": 80, "deleted": 0 },
//       "baseline": "<sha>" | null,             the starting snapshot (#202), below
//       "baselineError": "<one plain line>"     only when the snapshot could not be made
//     },
//     "totals": { "lines": 174, "added": 170, "deleted": 4, "fileCount": 3, "binaryCount": 1 },
//     "scopeLine": "Reviewing 2 commits (`1a2b3c4..5d6e7f8`), the range passed in. Models: fit (the default)."
//   }
//
//   scopeLine (#208) is the one line /review prints as its first words and opens its
//     report with, added after "models": the commit count, the range in short shas,
//     where it came from ("the range passed in"; "from `<plan>`'s start commit, M of
//     them unpushed"; "your unpushed commits; no plan names a start commit"; or
//     "your unpushed commits; `<plan>` was passed over because <reason>"), ", plus
//     uncommitted work" when there is any, and for a capped range "N older unpushed
//     commits were left out; pass `<fullBase>..HEAD` as the review's range to
//     include them." (the range, not a command name, which a plugin's tk: prefix
//     would change). With no
//     commits it reads "Reviewing uncommitted work only; no commits in range." or
//     "Nothing to review: no commits in range and no uncommitted changes.", either
//     followed by "message". A range argument that resolves to nothing reads "That
//     range cannot be reviewed: <message>", and an error "No commit range was
//     checked: <error> Reviewing uncommitted work only." Every form ends "Models:
//     <mode> (from the mode: word | from <plan> | the default)." plus any models
//     warning. It is left out only if building it throws.
//
//   source "argument": base and end are the argument's two sides resolved to full
//     commit shas (an empty side means HEAD, as in git). base must be an ancestor of
//     end. The whole range is reviewed; only the commit list stops at 20.
//   source "plan" (no argument, #184): the newest plans/PLAN-*.md by modification
//     time carries a Start commit that exists, is an ancestor of HEAD, has commits
//     after it, and at least one of those commits is not on the remote (with no
//     remote, no upstream and no default branch, every commit counts as unpushed).
//     base is that start, end is HEAD, never capped: a review covers its own plan's
//     commits, however many. Only the newest plan is consulted; an older plan with a
//     start line is never used. When the plan does not apply, "plan.reason" says why
//     and the unpushed source runs; when every commit after the start is already on
//     the remote ("plan-shipped"), "message" names the range to pass.
//   source "unpushed" (no argument, when no plan applies): base is the merge-base of HEAD with its upstream
//     (@{u}, trusted only when it resolves under refs/remotes/), else with the
//     remote's default branch (the target of refs/remotes/origin/HEAD, else
//     origin/main, else origin/master; a lone remote not named origin stands in for
//     origin). end is HEAD. When more than 20 commits are unpushed, base moves to
//     HEAD~20 (when the real base is its ancestor), so the review covers the newest
//     20: capped is true and omitted counts the older ones left out.
//   source "none", reason is one of: no-remote, no-base, detached-head, unborn-head,
//     not-ancestor, bad-revision (a side names no commit), invalid-range (not
//     <base>..<end>). Uncommitted work and totals are still reported.
//   A file entry is { path, added, deleted, binary }, plus oldPath for a rename or
//     copy. A binary (and anything unreadable) has null line counts. Untracked line
//     counts come from reading the file: one per newline, plus an unterminated last
//     line, as git counts a new file; a NUL in the first 8000 bytes means binary.
//   uncommitted.baseline (#202) is the review's starting snapshot: the commit id
//     `git stash create` prints, holding every tracked file as it stood (staged and
//     unstaged) when the scope was read. Why: /review measures "the diff of the
//     fixes" from it (`git diff <baseline>`), so uncommitted work that was already
//     there before the review is not handed to the fix verifier as if it were a
//     fix. Measured from the snapshot the diff is empty until a fix lands, and it
//     stays right when a fix is committed. null on a tree with no staged or unstaged
//     change (the pinned end is the starting point then, and no object is made).
//     Untracked files are not in the snapshot: the untracked list above is their
//     starting record. The snapshot is an unreferenced commit: no ref, no stash
//     list entry, no working file touched, and git's own cleanup removes it.
//   uncommitted.baselineError is present only when the tree had changes and the
//     snapshot could not be made (unmerged paths, a branch with no commit yet,
//     another git command holding the index lock): baseline is null, the field is
//     one plain line, and the rest of the object is reported as usual; exit 0.
//   totals.lines is added + deleted across range, staged, unstaged and untracked:
//     the number the review's size gate reads. fileCount and binaryCount count
//     distinct paths.
//   On a git failure: the same object with source "none", reason "error", and an
//     "error" field; exit 0.

const { spawnSync } = require("child_process");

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
const fs = require("fs");
const path = require("path");

const cwd = process.cwd();

// Run a git command, returning trimmed stdout or null on any failure. git's own
// stderr is discarded (stdio ignore) so a benign failure (e.g. shallow clone,
// no commits yet) never leaks onto our stdout or the user's terminal.
function git(args) {
  try {
    return execProgram("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

// Read a repo-relative file, returning its contents or null if it does not exist
// or cannot be read. Never throws.
function readFileSafe(relPath) {
  try {
    return fs.readFileSync(path.join(cwd, relPath), "utf8");
  } catch {
    return null;
  }
}

// A copy of obj with the named keys first, in that order, then every other key in
// its original order. Key order is all this changes: the values are the same.
function ordered(obj, keys) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const out = {};
  for (const k of keys) if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
  for (const k of Object.keys(obj)) if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = obj[k];
  return out;
}

// The key order each mode prints in (see "Size budget" above): what a command acts
// on first, long lists after the fields that describe them, cwd and root last.
const SESSION_START_ORDER = ["generatedAt", "error", "newestPlan", "models", "session", "worktree", "map", "lessons", "plans", "plansOmitted", "cwd"];
const SCOPE_ORDER = ["generatedAt", "error", "scopeLine", "source", "reason", "message", "head", "totals", "plan", "uncommitted", "range", "models", "cwd", "root"];
const UNCOMMITTED_ORDER = ["baseline", "baselineError", "staged", "unstaged", "untracked"];
const FILE_GROUP_ORDER = ["added", "deleted", "files"];
const RANGE_ORDER = ["base", "end", "baseFrom", "baseRef", "endRef", "commitCount", "capped", "omitted", "fullBase", "added", "deleted", "commits", "files"];

function layoutScope(payload) {
  const out = ordered(payload, SCOPE_ORDER);
  if (out.uncommitted && typeof out.uncommitted === "object") {
    const u = ordered(out.uncommitted, UNCOMMITTED_ORDER);
    for (const k of ["staged", "unstaged", "untracked"]) u[k] = ordered(u[k], FILE_GROUP_ORDER);
    out.uncommitted = u;
  }
  if (out.range && typeof out.range === "object") out.range = ordered(out.range, RANGE_ORDER);
  return out;
}

function emit(payload, layout) {
  const shaped = layout ? layout(payload) : payload;
  process.stdout.write(JSON.stringify(shaped, null, 2) + "\n");
}

// ==========================================================================
// Default mode: the session-start object
// ==========================================================================

// `**Start commit:** <sha>`, written once into the plan header by /execute (#182).
// Exactly that spelling at the start of a line, one sha of 7 to 40 hex characters,
// and nothing after it but spaces (and a CR, for a plan saved with Windows line
// endings), so a sentence that merely mentions the field never matches.
const START_COMMIT_LINE = /^\*\*Start commit:\*\*[ \t]+([0-9a-fA-F]{7,40})[ \t]*\r?$/m;

// `**Models:** <mode>`, written into the plan header by /create-plan (#205). The
// same shape: that spelling at the start of a line, one word, nothing after it.
const MODELS_LINE = /^\*\*Models:\*\*[ \t]+([A-Za-z]+)[ \t]*\r?$/m;

// The toolkit's issue branch name, worktree-<number>-<label> (the branch naming
// rule in the toolkit reference), the same pattern /explore, /create-plan and
// /document tested with grep before #250. A detached HEAD prints "HEAD" and fails it.
const ISSUE_BRANCH = /^worktree-[0-9]+-[A-Za-z0-9._-]+$/;

function sessionStart() {
  // --- Worktree state -------------------------------------------------------
  // A worktree is detected when the per-worktree git dir differs from the shared
  // common dir - the same check the commands do with rev-parse. The two are
  // compared after resolving them against cwd: from a subfolder of the main copy
  // git prints --git-dir absolute and --git-common-dir relative ("../../.git"), so
  // the raw strings differ for one folder and the main copy would read as a
  // worktree (#226). The raw values are still reported as git printed them.
  const gitDir = git(["rev-parse", "--git-dir"]);
  const commonDir = git(["rev-parse", "--git-common-dir"]);
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const worktree = {
    isWorktree: gitDir !== null && commonDir !== null &&
      path.resolve(cwd, gitDir) !== path.resolve(cwd, commonDir),
    gitDir,
    commonDir,
    branch,
    issueBranch: typeof branch === "string" && ISSUE_BRANCH.test(branch),
  };

  // --- Codebase map summary + freshness ------------------------------------
  // The full map body (often ~18KB) is intentionally NOT embedded - the command
  // reads it directly when it needs module-level detail. What the script provides
  // is the freshness verdict (so the command skips its own rev-parse/rev-list
  // roundtrips) plus the System Overview paragraph as a lightweight summary.
  const MAP_FILE = "CODEBASE_MAP.md";
  const mapRaw = readFileSafe(MAP_FILE);
  const headCommit = git(["rev-parse", "HEAD"]);
  let map;
  if (mapRaw === null) {
    map = { exists: false, malformed: false };
  } else {
    // Header shape: <!-- Commit: <hash> (generated_while_dirty: N files) -->
    const commitMatch = mapRaw.match(/<!--\s*Commit:\s*([0-9a-f]+)/i);
    const mapCommit = commitMatch ? commitMatch[1] : null;
    const generatedWhileDirty = /generated_while_dirty/i.test(mapRaw);

    // commits-behind: how many commits HEAD has moved past the map's commit.
    // Null when either hash is missing or the range query fails (rebased history,
    // shallow clone).
    let commitsBehind = null;
    if (mapCommit && headCommit) {
      const countStr = git(["rev-list", "--count", `${mapCommit}..HEAD`]);
      if (countStr !== null && /^\d+$/.test(countStr)) {
        commitsBehind = parseInt(countStr, 10);
      }
    }
    // commitFound (issue #329): whether git knows the commit the map names.
    // Null only in a repository with no commit, where there is nothing to ask.
    // Once HEAD exists, a map naming no commit (one written before the first
    // commit says "(no commits yet)") or a commit git does not know (rewritten
    // history) is stale: it used to read as "can't tell, don't warn", so such a
    // map was never refreshed. A shallow clone holds only recent history, so a
    // commit it lacks may still exist: there the answer is null, can't tell,
    // or every fresh shallow clone would rebuild a map that is current.
    let commitFound = null;
    if (headCommit) {
      if (mapCommit === null) commitFound = false;
      else if (git(["rev-parse", "--verify", "--quiet", `${mapCommit}^{commit}`]) !== null) commitFound = true;
      else commitFound = git(["rev-parse", "--is-shallow-repository"]) === "true" ? null : false;
    }

    // Lightweight summary: the System Overview paragraph, if the map has one.
    // Stop at the next heading of ANY level (## or ###) so a sub-heading nested
    // under System Overview cannot drag a whole section into the summary (R4).
    let overview = null;
    const ovMatch = mapRaw.match(/##\s*System Overview\s*\n+([\s\S]*?)(?:\n#{2,3}\s|\s*$)/i);
    if (ovMatch) overview = ovMatch[1].trim();
    // A very long overview would cost the output its budget (Size budget, above):
    // over 8 KB it is cut to its opening, and overviewCut says so in one sentence.
    let overviewCut = null;
    const overviewBytes = overview === null ? 0 : Buffer.byteLength(overview, "utf8");
    if (overviewBytes > LESSONS_INLINE_BYTES) {
      overview = headAtLineEnd(overview, LESSONS_HEAD_CHARS).trimEnd();
      overviewCut = "overview holds the opening of a " + overviewBytes + "-byte System Overview; read CODEBASE_MAP.md for the rest.";
    }

    // Malformed: the three byte tests generate-index.js --finalize runs on the
    // temp file (over 200 bytes, a "<!-- Generated:" first line, a "# Codebase
    // Map" title line), run here on the live map so a command reads a verdict
    // instead of judging the file by eye (issue #221, G7). Kept to those three,
    // in that script's exact form, so the two always agree; the Module Guide
    // test stays out because the empty-repo minimal map has none by design.
    const mapLines = mapRaw.split(/\r?\n/);
    const malformed =
      Buffer.byteLength(mapRaw, "utf8") <= 200 ||
      !mapLines[0].startsWith("<!-- Generated:") ||
      !mapLines.some((l) => l.trimEnd() === "# Codebase Map");

    map = {
      exists: true,
      path: MAP_FILE,
      commit: mapCommit,
      headCommit,
      commitsBehind,
      commitFound,
      // Commands warn only at >=10 commits behind, or when the map's commit is
      // not found; single-commit drift is noise.
      stale: (commitsBehind !== null && commitsBehind >= 10) || commitFound === false,
      generatedWhileDirty,
      malformed,
      overview,
    };
    if (overviewCut) map.overviewCut = overviewCut;
  }

  // --- Lessons index --------------------------------------------------------
  // LESSONS.md is meant to be the short index (one line per lesson); the full
  // write-ups live in LESSONS-detail.md and are opened on demand by the command, not
  // here. A small index is bundled whole to save the separate read. A long one is
  // not: it alone could push this output past the host's cut (Size budget, above),
  // so it comes back as a handle and the command reads the file itself.
  const LESSONS_FILE = "LESSONS.md";
  const lessonsRaw = readFileSafe(LESSONS_FILE);
  let lessons = { exists: false };
  if (lessonsRaw !== null) {
    lessons = {
      exists: true,
      path: LESSONS_FILE,
      hasDetail: fs.existsSync(path.join(cwd, "LESSONS-detail.md")),
    };
    const bytes = Buffer.byteLength(lessonsRaw, "utf8");
    // The size and the cap come with both shapes (#277), so /document can offer
    // cuts without reading the file for its size.
    Object.assign(lessons, { bytes, cap: LESSONS_CAP_BYTES, overCap: bytes > LESSONS_CAP_BYTES });
    if (bytes <= LESSONS_INLINE_BYTES) {
      lessons.content = lessonsRaw;
    } else if (bytes > LESSONS_CAP_BYTES) {
      // Over the cap (#281): the ranges read only the last part, the longest run
      // of whole lines at the end that fits in the cap (most indexes add lessons at
      // the bottom), and skipped names the lines left out, so a session pays for at
      // most the cap's worth and says what it did not read.
      const tail = lessonTail(lessonsRaw, LESSONS_CAP_BYTES);
      const total = countLines(lessonsRaw);
      const skipped = { from: 1, to: tail.from - 1, bytes: bytes - tail.bytes };
      Object.assign(lessons, {
        lines: total,
        ranges: lessonRanges(tail.text, tail.from),
        skipped,
        head: headAtLineEnd(lessonsRaw, LESSONS_HEAD_CHARS),
        note: "LESSONS.md is " + bytes + " bytes, over its cap of " + LESSONS_CAP_BYTES + ", so the ranges read only its last part, lines " + tail.from + " to " + total
          + "; lines 1 to " + skipped.to + " (" + skipped.bytes + " bytes) are skipped. Retiring lessons in the documentation step brings the whole file back into the read. " + LESSONS_READ_NOTE,
      });
    } else {
      Object.assign(lessons, {
        lines: countLines(lessonsRaw),
        ranges: lessonRanges(lessonsRaw),
        head: headAtLineEnd(lessonsRaw, LESSONS_HEAD_CHARS),
        note: "LESSONS.md is over 8 KB, so its content is left out here. " + LESSONS_READ_NOTE,
      });
    }
  }

  // --- Plans ----------------------------------------------------------------
  // Newest first. The newest few in full, the next ones by name (enough to see
  // which names are taken), and a count for the rest.
  const all = readPlans(cwd);
  const plans = all.plans
    .slice(0, PLANS_IN_FULL)
    .concat(all.plans.slice(PLANS_IN_FULL, PLANS_IN_FULL + PLANS_BY_NAME).map((x) => ({ name: x.name })));
  const plansOmitted = all.plans.length - plans.length;

  const out = {
    generatedAt: new Date().toISOString(),
    cwd,
    worktree,
    map,
    lessons,
    plans,
    newestPlan: all.newestPlan,
    session: sessionVerdict(all.plans[0] || null),
  };
  if (plansOmitted > 0) out.plansOmitted = plansOmitted;
  return out;
}

// ==========================================================================
// session (#338): the session's size and whether its build belongs in a
// fresh session (see "session" in the header)
// ==========================================================================

// The fresh-start line, measured on 2026-12-20 over the last 41 plans here: a
// median of 407,000 tokens when the plan was ready, 36 of them at or over it.
const FRESH_START_LINE = 200000;
// A plain name: what Claude Code's session ids are, and nothing that can climb out
// of the projects folder or name another file.
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
// How much of the record's end is read, widening only when no call is found (the
// windows scripts/hold-compression.js uses).
const RECORD_WINDOWS = [256 * 1024, 4 * 1024 * 1024, 64 * 1024 * 1024];

function freshStartLine() {
  const v = String(process.env.TK_FRESH_START_LINE || "").trim();
  return /^[1-9][0-9]{0,8}$/.test(v) ? parseInt(v, 10) : FRESH_START_LINE;
}

// <id>.jsonl in any folder directly under the projects folder, or null.
function findRecord(id) {
  const configured = String(process.env.CLAUDE_CONFIG_DIR || "").trim();
  const projects = path.join(configured !== "" ? configured : path.join(require("os").homedir(), ".claude"), "projects");
  let folders;
  try { folders = fs.readdirSync(projects, { withFileTypes: true }); } catch { return null; }
  for (const d of folders) {
    if (!d.isDirectory()) continue;
    const file = path.join(projects, d.name, id + ".jsonl");
    try { if (fs.statSync(file).isFile()) return file; } catch { /* not in this folder */ }
  }
  return null;
}

// The last main-session call's tokens, read from the record's end. 0 when the whole
// record was read and holds no call yet; null when only its last 64 MB could be read
// and they hold none.
function lastCallSize(file) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    for (const win of RECORD_WINDOWS) {
      const len = Math.min(win, size);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString("utf8").split("\n");
      const first = len < size ? 1 : 0; // a cut window's first line is partial
      for (let i = lines.length - 1; i >= first; i--) {
        const l = lines[i];
        if (!l || l.startsWith('{"type":') || !l.includes('"usage"') || !l.includes('"assistant"') || l.includes('"isSidechain":true')) continue;
        let o;
        try { o = JSON.parse(l); } catch { continue; }
        if (o.type !== "assistant" || o.isSidechain || !o.message || !o.message.usage) continue;
        const u = o.message.usage;
        const n = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        if (n > 0) return n;
      }
      if (len >= size) return 0;
    }
    return null;
  } finally { fs.closeSync(fd); }
}

const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

// newest is the newest plans[] entry ({ name, progress, startCommit }) or null.
// Fail-soft like the rest of this script: anything unforeseen reads as unknown.
function sessionVerdict(newest) {
  const line = freshStartLine();
  const unknown = (reason) => ({ size: null, line, large: null, verdict: "unknown", reason });
  try {
    const id = String(process.env.CLAUDE_CODE_SESSION_ID || "").trim();
    if (id === "") return unknown("No session id: CLAUDE_CODE_SESSION_ID is not set, so this session's size cannot be read.");
    if (!SESSION_ID.test(id)) return unknown("The session id is not a plain name, so no record was looked for.");
    const file = findRecord(id);
    if (file === null) return unknown("No record of this session was found in Claude Code's projects folder.");
    const size = lastCallSize(file);
    if (size === null) return unknown("The end of this session's record holds no call to read its size from.");
    const large = size >= line;
    const held = "This session holds " + thousands(size) + " tokens, ";
    let verdict = "here";
    let reason;
    if (!large) reason = held + "under the line of " + thousands(line) + ".";
    else if (newest === null) reason = held + "at or over the line of " + thousands(line) + ", but there is no plan to build.";
    else if ((newest.progress || 0) > 0 || newest.startCommit) reason = held + "at or over the line of " + thousands(line) + ", but the newest plan, " + newest.name + ", is already under way.";
    else { verdict = "fresh"; reason = held + "at or over the line of " + thousands(line) + ", and the newest plan, " + newest.name + ", has no step done."; }
    return { size, line, large, verdict, reason };
  } catch (e) {
    return unknown("This session's size could not be read: " + String(e && e.message) + ".");
  }
}

// LESSONS.md is bundled whole up to this size; over it, a handle (above). The map's
// System Overview is cut at the same size.
const LESSONS_INLINE_BYTES = 8 * 1024;
// The index's size cap (#277), set by what a read costs (#281): one full read of
// 44,000 bytes is about 2% of a session, the 8 to 9% one project measured for its
// 206 KB index scaled down at 2.7 to 2.8 bytes per token. Over it, the startup read
// keeps the last part (lessonTail, below). /document reads overCap and offers the
// owner candidate cuts; nothing is cut on its own, since the file is the owner's.
// upgrade-audit.js carries the same number for its over-cap finding (C-16), and both
// test suites pin the literal.
const LESSONS_CAP_BYTES = 44000;
const LESSONS_HEAD_CHARS = 1500;

// The line ranges that read a handled LESSONS.md (#253): all of it, or over the cap
// its last part (#281). In 8 of 9 sessions that got a bare "read the file
// itself", no stage read the index in full, and a cat through Bash over about
// 30,000 bytes is cut to a 2 KB preview. So the handle names the reads: each range
// ends at a line end and holds 28,500 bytes or fewer, the margin the toolkit keeps
// under that cut; a single line over the limit is a range of its own. Lines count
// from 1, as the Read tool's offset does; a tail's ranges start at its first line
// (first), so they keep the file's own numbers. A repeat read is not free: the Read
// tool returns the full text again, and every chained stage would pay for it
// (#281), so the note says when to skip one. The note names no command: the plugin
// build rewrites command names in prompts, not here.
const LESSONS_RANGE_BYTES = 28500;
const LESSONS_READ_NOTE = "Read it with the Read tool, one call per entry in ranges (offset is from, limit is to - from + 1); a cat through Bash is cut to a 2 KB preview. Skip these reads when the text they return is still visible earlier in this conversation; after the conversation was compacted, read them again.";
function lessonRanges(text, first = 1) {
  const ranges = [];
  let from = first;
  let bytes = 0;
  let line = first - 1;
  for (const piece of text.split(/(?<=\n)/)) {
    if (piece === "") continue;
    line++;
    const size = Buffer.byteLength(piece, "utf8");
    if (line > from && bytes + size > LESSONS_RANGE_BYTES) {
      ranges.push({ from, to: line - 1 });
      from = line;
      bytes = 0;
    }
    bytes += size;
  }
  if (line >= from) ranges.push({ from, to: line });
  return ranges;
}

// The last part of an index over its cap (#281): the longest run of whole lines,
// counted back from the end, that fits in the cap. A last line over the cap on its
// own is still kept, alone, the way a range holds a single long line, so the file's
// last line is never the one skipped. from is the run's first line, counted from 1.
function lessonTail(text, cap) {
  const pieces = text.split(/(?<=\n)/).filter((p) => p !== "");
  let start = pieces.length;
  let bytes = 0;
  for (let i = pieces.length - 1; i >= 0; i--) {
    const size = Buffer.byteLength(pieces[i], "utf8");
    if (i < pieces.length - 1 && bytes + size > cap) break;
    bytes += size;
    start = i;
  }
  return { from: start + 1, text: pieces.slice(start).join(""), bytes };
}

// Plans listed in full, then by name only; any older ones are counted.
const PLANS_IN_FULL = 10;
const PLANS_BY_NAME = 40;

// Lines as git counts them: one per newline, plus an unterminated last line.
// The session-start budget (Size budget, above), measured on the object as it is
// printed, models included. Each part has its own cap, but parts under their caps
// can still add up past the budget, so the total is checked and the object shrinks
// in a fixed order until it fits: the lessons index becomes a handle, then the map
// overview is cut to its opening, then name-only plan entries move to plansOmitted.
// The newest 10 plans, the models and the worktree are never trimmed, so an object
// whose untrimmable parts alone exceed the budget is printed as it is.
const SESSION_START_BUDGET = 16000;
function fitSessionStart(payload) {
  const size = (o) => JSON.stringify(ordered(o, SESSION_START_ORDER), null, 2).length + 1;
  if (size(payload) <= SESSION_START_BUDGET) return payload;
  const lessons = payload.lessons;
  if (lessons && typeof lessons.content === "string") {
    const raw = lessons.content;
    delete lessons.content;
    Object.assign(lessons, {
      bytes: Buffer.byteLength(raw, "utf8"),
      lines: countLines(raw),
      ranges: lessonRanges(raw),
      head: headAtLineEnd(raw, LESSONS_HEAD_CHARS),
      note: "LESSONS.md is left out here to keep this output under its size budget. " + LESSONS_READ_NOTE,
    });
    if (size(payload) <= SESSION_START_BUDGET) return payload;
  }
  const map = payload.map;
  if (map && typeof map.overview === "string" && !map.overviewCut) {
    const bytes = Buffer.byteLength(map.overview, "utf8");
    const cut = headAtLineEnd(map.overview, LESSONS_HEAD_CHARS).trimEnd();
    if (cut.length < map.overview.length) {
      map.overview = cut;
      map.overviewCut = "overview holds the opening of a " + bytes + "-byte System Overview; read CODEBASE_MAP.md for the rest.";
      if (size(payload) <= SESSION_START_BUDGET) return payload;
    }
  }
  while (Array.isArray(payload.plans) && payload.plans.length > PLANS_IN_FULL && size(payload) > SESSION_START_BUDGET) {
    payload.plans.pop();
    payload.plansOmitted = (payload.plansOmitted || 0) + 1;
  }
  return payload;
}

function countLines(text) {
  if (text === "") return 0;
  const newlines = (text.match(/\n/g) || []).length;
  return text.endsWith("\n") ? newlines : newlines + 1;
}

// The opening of text, at most max characters, cut after the last whole line that
// fits. A first line longer than max is cut at max (never inside a character pair).
function headAtLineEnd(text, max) {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf("\n", max - 1);
  if (cut !== -1) return text.slice(0, cut + 1);
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

// List plans/PLAN-*.md newest-first by mtime, each with its progress percentage,
// a coarse status derived from the "Overall Progress" line the plan carries, and
// the commit /execute started it from (#182). Shared by the session-start object
// (reads under the launch folder, as it always has) and by --scope, which consults
// the newest plan first (#184) and reads under the git root, so a run from a
// subfolder finds the same plan (review of #184, R7).
function readPlans(base) {
  const PLANS_DIR = "plans";
  let plans = [];
  let newestPlan = null;
  try {
    const withMeta = fs
      .readdirSync(path.join(base, PLANS_DIR))
      .filter((f) => /^PLAN-.*\.md$/.test(f))
      .map((name) => {
        const full = path.join(base, PLANS_DIR, name);
        let progress = null;
        let startCommit = null;
        let models = null;
        let mtime = 0;
        try {
          mtime = fs.statSync(full).mtimeMs;
          const body = fs.readFileSync(full, "utf8");
          // Anchor to the start of a line (multiline flag) so a prose mention of
          // "Overall Progress" mid-sentence cannot win over the real header (R5).
          const pm = body.match(/^\s*\**Overall Progress:\**\s*`?(\d{1,3})%/im);
          if (pm) progress = parseInt(pm[1], 10);
          const sc = body.match(START_COMMIT_LINE);
          if (sc) startCommit = sc[1].toLowerCase();
          const mo = body.match(MODELS_LINE);
          if (mo) models = mo[1].toLowerCase();
        } catch {
          // Unreadable plan: keep it in the list with null progress rather than
          // dropping it, so the command still sees the file exists.
        }
        let status;
        if (progress === 100) status = "done";
        else if (progress === null || progress === 0) status = "todo";
        else status = "in-progress";
        return { name, progress, status, startCommit, models, mtime };
      });

    withMeta.sort((a, b) => b.mtime - a.mtime);
    newestPlan = withMeta.length ? withMeta[0].name : null;
    // Drop the internal mtime from the payload - sorting was its only purpose.
    plans = withMeta.map(({ mtime, ...rest }) => rest);
  } catch {
    // No plans/ directory yet - an empty list is the correct answer, not an error.
    plans = [];
    newestPlan = null;
  }
  return { plans, newestPlan };
}

// ==========================================================================
// --scope mode: what a review covers (#182)
// ==========================================================================

// The newest commits a review names, and how many unpushed commits it takes on
// before it leaves the older ones out (the same 20 /document falls back to).
const SCOPE_COMMIT_CAP = 20;
// git's own binary test for a new file: a NUL among the first 8000 bytes.
const BINARY_SNIFF_BYTES = 8000;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

// Git for --scope: an argument ARRAY, run from the working copy's root, with raw
// bytes back, so a path with a space or a non-ASCII byte reaches fs exactly as git
// printed it. core.quotePath=false as pre-push-check.js sets (the -z forms below
// print paths verbatim anyway). Never throws: callers get ok:false and decide.
//
// Read-only in practice, not just in intent. Porcelain `git diff` rewrites
// .git/index when a file was touched without changing, even with
// GIT_OPTIONAL_LOCKS=0 (seen on git 2.43), and a held index lock makes a commit
// running at the same moment fail. So the diffs are plumbing (diff-tree,
// diff-index, diff-files), which never refresh the index, and git status runs with
// GIT_OPTIONAL_LOCKS=0, which is exactly what that variable exists to stop.
// The one exception is startingSnapshot() below, which says why.
function gitScope(args, where, input) {
  // The child's stdin is never a pipe: a sandbox that blocks socket pairs
  // (Codex's, measured 2026-11-29) refuses a synchronous start whose stdin is
  // one. Input, when there is any, is fed from a file.
  let dir = null;
  let fd = null;
  if (input !== undefined) {
    dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "tk-stdin-"));
    fs.writeFileSync(path.join(dir, "in"), input);
    fd = fs.openSync(path.join(dir, "in"), "r");
  }
  try {
    const r = spawnProgram("git", ["-c", "core.quotePath=false", ...args], {
      cwd: where,
      env: Object.assign({}, process.env, { GIT_OPTIONAL_LOCKS: "0" }),
      stdio: [fd === null ? "ignore" : fd, "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
    });
    if (r.error) return { ok: false, status: null, stdout: Buffer.alloc(0), stderr: String(r.error.message) };
    return { ok: r.status === 0, status: r.status, stdout: r.stdout, stderr: String(r.stderr || "") };
  } finally {
    if (fd !== null) { fs.closeSync(fd); fs.rmSync(dir, { recursive: true, force: true }); }
  }
}

// A Node child, its output captured in files, never pipes: inside a sandbox
// that blocks socket pairs (Codex's, measured 2026-11-29) what a Node child
// prints to a pipe never arrives, though the child exits 0. Returns the
// child's status, any start error, and what it printed.
function nodeCaptured(args, cwd) {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "tk-capture-"));
  const out = fs.openSync(path.join(dir, "out"), "w");
  const err = fs.openSync(path.join(dir, "err"), "w");
  try {
    const r = spawnSync(process.execPath, args, { cwd, stdio: ["ignore", out, err] });
    return { status: r.status, error: r.error, stdout: fs.readFileSync(path.join(dir, "out"), "utf8"), stderr: fs.readFileSync(path.join(dir, "err"), "utf8") };
  } finally {
    fs.closeSync(out);
    fs.closeSync(err);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// stdout as text with its one trailing newline removed (a path may end in a space,
// so no trim).
function gitText(args, where) {
  const r = gitScope(args, where);
  return r.ok ? r.stdout.toString("utf8").replace(/\r?\n$/, "") : null;
}

// First line of git's complaint, for an error field.
function gitComplaint(r, what) {
  const first = String(r.stderr || "").split("\n").find((l) => l.trim()) || "exit " + r.status;
  return what + " failed: " + first.trim().slice(0, 200);
}

// Split -z output into its NUL-terminated fields, as Buffers.
function splitNul(buf) {
  const fields = [];
  let start = 0;
  while (start < buf.length) {
    const nul = buf.indexOf(0, start);
    if (nul === -1) {
      fields.push(buf.subarray(start));
      break;
    }
    fields.push(buf.subarray(start, nul));
    start = nul + 1;
  }
  return fields;
}

// --numstat -z: "<added>\t<deleted>\t<path>\0" per file, or for a rename or copy
// "<added>\t<deleted>\t\0<old path>\0<new path>\0". "-" counts mean a binary and
// become null. Splitting on NUL and tab bytes keeps a path byte-exact (neither byte
// occurs inside a UTF-8 character). Null when the output has an unexpected shape.
function parseNumstat(buf) {
  const fields = splitNul(buf);
  const files = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    const t1 = f.indexOf(9);
    const t2 = t1 === -1 ? -1 : f.indexOf(9, t1 + 1);
    if (t2 === -1) return null;
    const added = f.subarray(0, t1).toString("latin1");
    const deleted = f.subarray(t1 + 1, t2).toString("latin1");
    let pathBuf = f.subarray(t2 + 1);
    let oldBuf = null;
    if (pathBuf.length === 0) {
      if (i + 2 >= fields.length) return null;
      oldBuf = fields[++i];
      pathBuf = fields[++i];
    }
    const binary = added === "-" && deleted === "-";
    if (!binary && !(/^\d+$/.test(added) && /^\d+$/.test(deleted))) return null;
    const entry = { path: pathBuf.toString("utf8") };
    if (oldBuf) entry.oldPath = oldBuf.toString("utf8");
    entry.added = binary ? null : Number(added);
    entry.deleted = binary ? null : Number(deleted);
    entry.binary = binary;
    // The path's exact bytes as a latin1 key, for matching against git status.
    // Not enumerable, so it never reaches the JSON.
    Object.defineProperty(entry, "key", { value: pathBuf.toString("latin1") });
    files.push(entry);
  }
  return files;
}

// git status --porcelain=v2 -z (git 2.11+), for two things the diffs cannot say:
// which paths really differ from the index (status refreshes its view in memory,
// so a file that was only touched drops out, where diff-files still lists a touched
// binary), and which files are untracked. Entry shapes, fields split on spaces with
// the path last:
//   1 XY sub mH mI mW hH hI <path>
//   2 XY sub mH mI mW hH hI Xscore <path>\0<original path>
//   u XY sub m1 m2 m3 mW h1 h2 h3 <path>
//   ? <path>
// Y (the second status letter) is "." when the work tree matches the index.
// Unstaged paths come back as latin1 keys (one character per byte, so two different
// names never collide); untracked paths as raw Buffers. Null on an unexpected shape.
function parseStatus(buf) {
  const FIELDS_BEFORE_PATH = { "1": 8, "2": 9, u: 10 };
  const fields = splitNul(buf);
  const unstaged = new Set();
  const untracked = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    const type = String.fromCharCode(f[0]);
    if (type === "?") {
      untracked.push(f.subarray(2));
      continue;
    }
    const skip = FIELDS_BEFORE_PATH[type];
    if (skip === undefined) continue; // "!" ignored and "#" headers are never requested
    let at = 0;
    for (let s = 0; s < skip; s++) {
      at = f.indexOf(0x20, at) + 1;
      if (at === 0) return null;
    }
    if (type === "2") i++; // the original path is its own field
    if (f[3] !== 0x2e) unstaged.add(f.subarray(at).toString("latin1"));
  }
  return { unstaged, untracked };
}

// Lines an untracked file adds, counted as git counts a new file: one per newline,
// plus a last line with no newline. null line counts for a binary, and for anything
// that is not a regular file or a symlink, which is never read (a FIFO would block).
// A symlink is not followed: git records its target as one line. The file is read
// in chunks, so a large one costs time, not memory.
function untrackedEntry(rootBytes, relBuf) {
  const entry = { path: relBuf.toString("utf8"), added: null, deleted: null, binary: false };
  const abs = Buffer.concat([rootBytes, Buffer.from("/"), relBuf]);
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return entry;
  }
  if (st.isSymbolicLink()) return Object.assign(entry, { added: 1, deleted: 0 });
  if (!st.isFile()) return entry;
  let fd;
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0) | (fs.constants.O_NOFOLLOW || 0);
    fd = fs.openSync(abs, flags);
    if (!fs.fstatSync(fd).isFile()) return entry; // swapped since the lstat
    const chunk = Buffer.allocUnsafe(64 * 1024);
    let total = 0;
    let newlines = 0;
    let lastByte = -1;
    for (;;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (n === 0) break;
      const view = chunk.subarray(0, n);
      if (total < BINARY_SNIFF_BYTES && view.subarray(0, BINARY_SNIFF_BYTES - total).includes(0)) {
        entry.binary = true;
        return entry;
      }
      for (let at = view.indexOf(10); at !== -1; at = view.indexOf(10, at + 1)) newlines++;
      lastByte = view[n - 1];
      total += n;
    }
    entry.added = newlines + (total > 0 && lastByte !== 10 ? 1 : 0);
    entry.deleted = 0;
    return entry;
  } catch {
    return entry;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // nothing to do
      }
    }
  }
}

function sumLines(files) {
  let added = 0;
  let deleted = 0;
  for (const f of files) {
    if (typeof f.added === "number") added += f.added;
    if (typeof f.deleted === "number") deleted += f.deleted;
  }
  return { files, added, deleted };
}

// The review's starting snapshot (#202): `git stash create` builds a commit holding
// every tracked file as it stands now, prints its id, and stops there. No ref, no
// stash list entry, no working file touched; the commit is unreferenced, so git's
// own cleanup removes it. /review measures "the diff of the fixes" from this id, so
// work that was already uncommitted when the review began is not shown to the fix
// verifier as if it were a fix.
//
// The one exception to "read-only in practice" above, and why it is called only on
// a tree with real changes: stash create takes .git/index.lock and rewrites
// .git/index while it runs (seen on git 2.43, GIT_OPTIONAL_LOCKS=0 does not stop
// it). So a commit running at that same moment can fail, and when something else
// holds the lock, stash create itself exits 1 and prints nothing.
//
// Never fails the scope: a failure is { baseline: null, baselineError } and the
// review falls back to measuring from the pinned end. It does fail on unmerged
// paths ("needs merge") and on a branch with no commit yet. It needs no user.name
// or user.email (git falls back to a made-up identity for a stash).
function startingSnapshot(root) {
  const r = gitScope(["stash", "create"], root);
  if (!r.ok) return { baseline: null, baselineError: gitComplaint(r, "git stash create") };
  const id = r.stdout.toString("utf8").trim();
  // Nothing printed means git found nothing to snapshot: the same as a clean tree.
  if (id === "") return { baseline: null };
  if (!SHA.test(id)) return { baseline: null, baselineError: "git stash create printed something that is not a commit id" };
  return { baseline: id };
}

// Staged, unstaged and untracked work, whatever the range turned out to be, plus
// the starting snapshot of the tracked part of it.
function uncommittedWork(root, rootBytes, head) {
  // Staged: the index against HEAD, or against the empty tree on a branch with no
  // commits yet (hashed, not written, so it is right for SHA-256 repositories too).
  let against = head.commit;
  if (!against) {
    const empty = gitScope(["hash-object", "-t", "tree", "--stdin"], root, "");
    if (!empty.ok) return { error: gitComplaint(empty, "git hash-object") };
    against = empty.stdout.toString("utf8").trim();
  }
  const stagedRun = gitScope(["diff-index", "--cached", "--numstat", "-z", "-M", against], root);
  if (!stagedRun.ok) return { error: gitComplaint(stagedRun, "git diff-index") };
  const staged = parseNumstat(stagedRun.stdout);

  const filesRun = gitScope(["diff-files", "--numstat", "-z"], root);
  if (!filesRun.ok) return { error: gitComplaint(filesRun, "git diff-files") };
  const worktreeFiles = parseNumstat(filesRun.stdout);

  const statusRun = gitScope(["status", "--porcelain=v2", "-z", "--untracked-files=all"], root);
  if (!statusRun.ok) return { error: gitComplaint(statusRun, "git status") };
  const status = parseStatus(statusRun.stdout);

  if (staged === null || worktreeFiles === null || status === null) {
    return { error: "git printed a file list in an unexpected shape" };
  }
  const unstaged = worktreeFiles.filter((f) => status.unstaged.has(f.key));
  const untracked = status.untracked.map((relBuf) => untrackedEntry(rootBytes, relBuf));
  // Snapshot only a tree with tracked changes. `unstaged` is already filtered by git
  // status, so a file that was only touched does not count, and a clean tree never
  // reaches stash create (which would take the index lock for nothing).
  const snapshot = staged.length > 0 || unstaged.length > 0 ? startingSnapshot(root) : { baseline: null };
  return Object.assign(
    {
      staged: sumLines(staged),
      unstaged: sumLines(unstaged),
      untracked: sumLines(untracked),
    },
    snapshot
  );
}

function none(reason, message) {
  return { none: { reason, message } };
}

// Resolve a revision to a full commit sha, or null. Tags peel to their commit.
function resolveCommit(rev, root) {
  const sha = gitText(["rev-parse", "--verify", "-q", rev + "^{commit}"], root);
  return sha !== null && SHA.test(sha) ? sha : null;
}

// true when `older` is an ancestor of (or the same commit as) `newer`: nothing is
// reachable from older that newer lacks. null when git cannot tell.
function isAncestor(older, newer, root) {
  const count = gitText(["rev-list", "--count", newer + ".." + older], root);
  return count === null ? null : count === "0";
}

function quoteRev(rev) {
  return JSON.stringify(rev.length > 80 ? rev.slice(0, 80) + "..." : rev);
}

// <base>..<end> as typed. Git's own range syntax: an empty side means HEAD. Refused:
// no "..", three dots (a symmetric difference, not a line of history), a second
// "..", and a side starting with "-", which git would read as an option.
function parseRangeArgument(given) {
  const at = given.indexOf("..");
  if (at === -1) return null;
  const base = given.slice(0, at);
  const end = given.slice(at + 2);
  if (end.startsWith(".") || end.includes("..")) return null;
  if (base.startsWith("-") || end.startsWith("-")) return null;
  return { base: base || "HEAD", end: end || "HEAD" };
}

function scopeFromArgument(given, head, root) {
  const typed = parseRangeArgument(given);
  if (!typed) {
    return none("invalid-range", "The range " + quoteRev(given) + " is not <base>..<end> with two dots, for example abc1234..HEAD.");
  }
  const base = resolveCommit(typed.base, root);
  const end = resolveCommit(typed.end, root);
  for (const [side, rev, sha] of [["base", typed.base, base], ["end", typed.end, end]]) {
    if (sha !== null) continue;
    if (head.unborn && (rev === "HEAD" || rev === "@")) {
      return none("unborn-head", "This branch has no commits yet, so " + quoteRev(given) + " has no commits to review.");
    }
    return none("bad-revision", "The range " + side + " " + quoteRev(rev) + " does not name a commit in this repository.");
  }
  const ancestor = isAncestor(base, end, root);
  if (ancestor === null) return { error: "git rev-list failed while checking the range" };
  if (!ancestor) {
    return none("not-ancestor", "The base " + quoteRev(typed.base) + " is not an ancestor of " + quoteRev(typed.end) + ", so the range is not one line of history. Pass a base that the end descends from.");
  }
  return { range: { source: "argument", base, end, fullBase: base, baseFrom: "argument", baseRef: typed.base, endRef: typed.end, capped: false } };
}

function scopeUnpushed(head, root) {
  if (head.unborn) return none("unborn-head", "This branch has no commits yet, so there are no commits to review.");
  if (head.detached) {
    return none("detached-head", "HEAD is detached (not on a branch), so there is no upstream to compare it with. Pass a range, for example <base>..HEAD.");
  }
  const base = unpushedBase(root);
  if (base.error || base.none) return base;
  return capUnpushed(head, root, base);
}

// Where "pushed" is measured from: the merge-base of HEAD with its upstream, else
// with the remote's default branch. Shared by the unpushed source and the plan
// source (#184). Returns { fullBase, baseFrom, baseRef }, { none }, or { error }.
function unpushedBase(root) {
  let fullBase = null;
  let baseFrom = null;
  let baseRef = null;

  // 1. The upstream, trusted only when it is a remote-tracking ref: a branch set to
  //    track a local branch would call commits "pushed" that never left the machine.
  const upstream = gitText(["rev-parse", "--symbolic-full-name", "@{u}"], root);
  if (upstream && upstream.startsWith("refs/remotes/")) {
    const mb = gitText(["merge-base", "HEAD", upstream], root);
    if (mb && SHA.test(mb)) {
      fullBase = mb;
      baseFrom = "upstream";
      baseRef = upstream;
    }
  }

  // 2. The remote's default branch. Full ref names throughout: a local branch
  //    literally named "origin/main" would otherwise win the name lookup.
  if (fullBase === null) {
    const listed = gitText(["remote"], root);
    if (listed === null) return { error: "git remote failed" };
    const remotes = listed.split("\n").filter(Boolean);
    if (remotes.length === 0) {
      return none("no-remote", "This repository has no remote, so no commit counts as unpushed. Pass a range, for example <base>..HEAD.");
    }
    const remote = remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : null;
    if (remote !== null) {
      const prefix = "refs/remotes/" + remote + "/";
      const candidates = [];
      const remoteHead = gitText(["symbolic-ref", "-q", prefix + "HEAD"], root);
      if (remoteHead && remoteHead.startsWith(prefix)) candidates.push(remoteHead);
      for (const name of ["main", "master"]) {
        if (!candidates.includes(prefix + name)) candidates.push(prefix + name);
      }
      for (const ref of candidates) {
        const mb = gitText(["merge-base", "HEAD", ref], root);
        if (mb && SHA.test(mb)) {
          fullBase = mb;
          baseFrom = "default-branch";
          baseRef = ref;
          break;
        }
      }
    }
    if (fullBase === null) {
      const tried = remote === null ? "several remotes, none named origin" : "tried " + remote + "/HEAD, " + remote + "/main and " + remote + "/master";
      return none("no-base", "No upstream branch and no default branch on the remote to compare with (" + tried + "). Pass a range, for example <base>..HEAD.");
    }
  }
  return { fullBase, baseFrom, baseRef };
}

// The cap. More than 20 unpushed commits: review the newest 20 along the branch's
// own line (first parents), starting at HEAD~20, but only when the real base is an
// ancestor of it, so the shorter range never reaches commits that are already
// pushed. Otherwise the whole range stays.
function capUnpushed(head, root, { fullBase, baseFrom, baseRef }) {
  const end = head.commit;
  const totalText = gitText(["rev-list", "--count", fullBase + ".." + end], root);
  if (totalText === null || !/^\d+$/.test(totalText)) return { error: "git rev-list failed while counting unpushed commits" };
  const total = Number(totalText);
  let base = fullBase;
  let capped = false;
  if (total > SCOPE_COMMIT_CAP) {
    const boundary = resolveCommit(end + "~" + SCOPE_COMMIT_CAP, root);
    if (boundary !== null && boundary !== fullBase && isAncestor(fullBase, boundary, root) === true) {
      base = boundary;
      capped = true;
    }
  }
  return { range: { source: "unpushed", base, end, fullBase, baseFrom, baseRef, endRef: "HEAD", capped, total } };
}

// The plan source (#184). A review typed with no range used to take the newest
// unpushed commits and never look at the plan, so on a pushed branch it found
// nothing and after a long cycle it dropped the oldest commits. The newest plan's
// start commit now comes first, while some commit after it is still unpushed; once
// every commit after the start is on the remote the plan counts as shipped and the
// unpushed fallback runs, with a message naming the plan's range to pass.
//
// Returns { plan, range } when the plan applies; { plan } carrying plan.reason when
// it does not (the caller falls through to the unpushed source); { plan: null }
// when there is no plan at all; { error } when git failed.
function scopePlan(head, root) {
  const { plans } = readPlans(root);
  if (plans.length === 0) return { plan: null };
  const newest = plans[0];
  const plan = { name: newest.name, startCommit: newest.startCommit };
  const skip = (reason) => ({ plan: Object.assign(plan, { reason }) });
  if (newest.startCommit === null) return skip("plan-no-start");
  const start = resolveCommit(newest.startCommit, root);
  if (start === null) return skip("plan-start-missing");
  plan.startCommit = start;
  if (head.unborn) return skip("plan-start-not-ancestor");
  if (start === head.commit) return skip("plan-no-commits");
  const ancestor = isAncestor(start, head.commit, root);
  if (ancestor === null) return { error: "git rev-list failed while checking the plan's start commit" };
  if (!ancestor) return skip("plan-start-not-ancestor");

  const totalText = gitText(["rev-list", "--count", start + ".." + head.commit], root);
  if (totalText === null || !/^\d+$/.test(totalText)) return { error: "git rev-list failed while counting the plan's commits" };
  plan.commits = Number(totalText);

  // How many commits after the start are not on the remote: reachable from HEAD but
  // from neither the start nor the pushed base. With no remote, no upstream and no
  // default branch, nothing is known to be pushed, so all of them count.
  const base = unpushedBase(root);
  if (base.error) return { error: base.error };
  let unpushed = plan.commits;
  if (!base.none) {
    const count = gitText(["rev-list", "--count", head.commit, "^" + start, "^" + base.fullBase], root);
    if (count === null || !/^\d+$/.test(count)) return { error: "git rev-list failed while counting the plan's unpushed commits" };
    unpushed = Number(count);
  }
  if (unpushed === 0) return skip("plan-shipped");
  plan.unpushed = unpushed;
  return {
    plan,
    range: { source: "plan", base: start, end: head.commit, fullBase: start, baseFrom: "plan", baseRef: newest.name, endRef: "HEAD", capped: false },
  };
}

// The one plain sentence a shipped plan leaves behind: the range to pass by hand.
function shippedMessage(plan) {
  const short = plan.startCommit.slice(0, 7);
  const n = plan.commits;
  return "The newest plan " + plan.name + " starts at " + short + " and all of its " + n + " commit" + (n === 1 ? "" : "s") +
    " are already on the remote; pass " + short + "..HEAD as the review's range to cover them.";
}

// The range's commits, files and line counts.
function describeRange(r, root) {
  const spec = r.base + ".." + r.end;
  const countText = gitText(["rev-list", "--count", spec], root);
  if (countText === null || !/^\d+$/.test(countText)) return { error: "git rev-list failed on " + spec };
  const commitCount = Number(countText);

  // --no-show-signature: log.showSignature=true would otherwise print gpg lines
  // into the output. A subject never holds a newline, so one line is one commit.
  const log = gitScope(
    ["log", "--no-color", "--no-show-signature", "--topo-order", "--format=%H%x09%s", "--max-count=" + SCOPE_COMMIT_CAP, spec],
    root
  );
  if (!log.ok) return { error: gitComplaint(log, "git log") };
  const commits = [];
  for (const line of log.stdout.toString("utf8").split("\n")) {
    if (line === "") continue;
    const tab = line.indexOf("\t");
    const sha = tab === -1 ? line : line.slice(0, tab);
    if (!SHA.test(sha)) return { error: "git log printed an unexpected line" };
    commits.push({ sha, subject: tab === -1 ? "" : line.slice(tab + 1) });
  }

  // The plumbing form of `git diff --numstat -z <base> <end>`, with rename
  // detection asked for explicitly so the counts do not depend on diff.renames.
  const diff = gitScope(["diff-tree", "-r", "--numstat", "-z", "-M", r.base, r.end], root);
  if (!diff.ok) return { error: gitComplaint(diff, "git diff-tree") };
  const files = parseNumstat(diff.stdout);
  if (files === null) return { error: "git diff-tree printed a file list in an unexpected shape" };
  const counted = sumLines(files);

  return {
    base: r.base,
    end: r.end,
    baseFrom: r.baseFrom,
    baseRef: r.baseRef,
    endRef: r.endRef,
    commitCount,
    commits,
    capped: r.capped,
    omitted: r.capped ? Math.max(0, r.total - commitCount) : 0,
    fullBase: r.fullBase,
    files: counted.files,
    added: counted.added,
    deleted: counted.deleted,
  };
}

function scopeTotals(range, uncommitted) {
  const lists = [range ? range.files : [], uncommitted.staged.files, uncommitted.unstaged.files, uncommitted.untracked.files];
  let added = 0;
  let deleted = 0;
  const paths = new Set();
  const binaries = new Set();
  for (const list of lists) {
    for (const f of list) {
      if (typeof f.added === "number") added += f.added;
      if (typeof f.deleted === "number") deleted += f.deleted;
      paths.add(f.path);
      if (f.binary) binaries.add(f.path);
    }
  }
  return { lines: added + deleted, added, deleted, fileCount: paths.size, binaryCount: binaries.size };
}

function scope(args) {
  const out = {
    generatedAt: new Date().toISOString(),
    cwd,
    root: null,
    source: "none",
    reason: null,
    message: null,
    head: null,
    plan: null,
    range: null,
    uncommitted: null,
    totals: null,
  };
  const fail = (error) => Object.assign(out, { source: "none", reason: "error", message: error, plan: null, range: null, uncommitted: null, totals: null, error });

  if (args.length > 1) return fail("--scope takes at most one argument, a <base>..<end> range");
  const given = args.length === 1 ? args[0].trim() : "";

  const top = gitScope(["rev-parse", "--show-toplevel"], cwd);
  if (!top.ok) return fail(gitComplaint(top, "git rev-parse --show-toplevel (is this a git working tree?)"));
  // The root as text for git's cwd and the JSON, and as its exact bytes for the
  // untracked file reads, so a non-UTF-8 folder name still opens.
  let rootBytes = top.stdout;
  while (rootBytes.length && (rootBytes[rootBytes.length - 1] === 10 || rootBytes[rootBytes.length - 1] === 13)) {
    rootBytes = rootBytes.subarray(0, rootBytes.length - 1);
  }
  const root = rootBytes.toString("utf8");
  out.root = root;

  // HEAD: a branch (symbolic-ref exits 1 when detached) and a commit (rev-parse
  // --verify exits 1 when the branch has no commits yet).
  const branchRun = gitScope(["symbolic-ref", "-q", "HEAD"], root);
  if (!branchRun.ok && branchRun.status !== 1) return fail(gitComplaint(branchRun, "git symbolic-ref HEAD"));
  const commitRun = gitScope(["rev-parse", "--verify", "-q", "HEAD^{commit}"], root);
  if (!commitRun.ok && commitRun.status !== 1) return fail(gitComplaint(commitRun, "git rev-parse HEAD"));
  const branchRef = branchRun.ok ? branchRun.stdout.toString("utf8").trim() : null;
  const commit = commitRun.ok ? commitRun.stdout.toString("utf8").trim() : null;
  if (commit !== null && !SHA.test(commit)) return fail("git rev-parse HEAD printed an unexpected value");
  if (branchRef === null && commit === null) return fail("HEAD is neither a branch nor a commit");
  out.head = {
    commit,
    branch: branchRef === null ? null : branchRef.replace(/^refs\/heads\//, ""),
    detached: branchRef === null,
    unborn: commit === null,
  };

  // A typed range always wins. With none, the newest plan comes first (#184), then
  // the unpushed commits.
  let found;
  if (given) {
    found = scopeFromArgument(given, out.head, root);
  } else {
    const viaPlan = scopePlan(out.head, root);
    if (viaPlan.error) return fail(viaPlan.error);
    out.plan = viaPlan.plan;
    found = viaPlan.range ? { range: viaPlan.range } : scopeUnpushed(out.head, root);
  }
  if (found.error) return fail(found.error);
  if (found.none) {
    out.reason = found.none.reason;
    out.message = found.none.message;
  } else {
    const range = describeRange(found.range, root);
    if (range.error) return fail(range.error);
    out.source = found.range.source;
    out.range = range;
    if (out.plan !== null && out.plan.reason === "plan-shipped") out.message = shippedMessage(out.plan);
  }

  const uncommitted = uncommittedWork(root, rootBytes, out.head);
  if (uncommitted.error) return fail(uncommitted.error);
  out.uncommitted = uncommitted;
  out.totals = scopeTotals(out.range, uncommitted);
  return out;
}

// ==========================================================================
// models: which model each helper runs on this cycle (#205)
// ==========================================================================

const MODES = ["best", "fit", "cheap"];
const ALIASES = ["sonnet", "opus", "haiku", "fable"];
// The helpers a mode moves: the eight review finders and the map helper.
const MOVING_ROLES = [
  "review-code-finder", "review-security-finder", "review-ux-finder", "review-plan-finder",
  "review-commands-finder", "review-deps-finder", "review-browser-finder", "review-copy-finder",
  "index-mapper",
];
// The helpers best leaves on their agent file's model, as fit does, instead of the
// session model (#208): the map helper's file names the model it was measured on.
const BEST_KEEPS_FILE_MODEL = ["index-mapper"];
// The helpers no mode moves: a judge never runs below the work it judges.
const FIXED_ROLES = ["audit-skeptic", "fix-verifier", "plan-critic", "design-critic", "design-comparer", "decision-checker"];
// The helpers that keep their agent file's model in every mode: the correction
// extractor was measured on Haiku against the session model (issue 221, four
// identical runs), so no mode moves it up or down.
const FILE_PINNED_ROLES = ["correction-extractor"];
// The agent files the dispatch uses: beside this script's own folder, so a plugin
// install reads the plugin's agents and the toolkit repo reads .claude/agents/.
const AGENTS_DIR = path.join(__dirname, "..", "agents");
// Run from the copy for Codex, Antigravity and Gemini CLI (issue #337): the copy
// keeps its scripts in .agents/tk/scripts/ with version.json beside that folder,
// which neither the plugin nor the toolkit repo has. The copy carries no agent
// files; its roster.json, written by the build from Claude Code's agent files,
// gives each helper's tier, so a mode resolves to the same tiers as in Claude
// Code, and the copy's page about models maps each tier to a model (the owner's
// tier map). The build stays in the session there.
const IN_COPY = path.basename(path.dirname(__dirname)) === "tk" && fs.existsSync(path.join(__dirname, "..", "version.json"));
const COPY_ROSTER = IN_COPY ? (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "roster.json"), "utf8")); } catch { return {}; } })() : null;

// The model an agent file names, as a dispatch passes it. "inherit", no model
// line, no file, or a value that is not an alias all read as "session".
function agentFileModel(name) {
  if (IN_COPY) {
    const value = typeof COPY_ROSTER[name] === "string" ? COPY_ROSTER[name].toLowerCase() : null;
    return ALIASES.includes(value) ? value : "session";
  }
  try {
    const text = fs.readFileSync(path.join(AGENTS_DIR, name + ".md"), "utf8");
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    const m = fm && /^model:[ \t]*([A-Za-z0-9.-]+)[ \t]*\r?$/m.exec(fm[1]);
    const value = m ? m[1].toLowerCase() : null;
    return ALIASES.includes(value) ? value : "session";
  } catch {
    return "session";
  }
}

// HEAD as scopePlan reads it, or null when git cannot say.
function headAt(root) {
  const branchRun = gitScope(["symbolic-ref", "-q", "HEAD"], root);
  const commitRun = gitScope(["rev-parse", "--verify", "-q", "HEAD^{commit}"], root);
  if (!branchRun.ok && branchRun.status !== 1) return null;
  if (!commitRun.ok && commitRun.status !== 1) return null;
  const commit = commitRun.ok ? commitRun.stdout.toString("utf8").trim() : null;
  if (commit !== null && !SHA.test(commit)) return null;
  return { commit, unborn: commit === null };
}

// The newest plan's mode while that plan is unfinished: { mode, plan }, or {}
// when no plan applies, with a warning when its Models line was ignored.
function planMode(root) {
  const { plans } = readPlans(root);
  if (plans.length === 0 || plans[0].models === null) return {};
  const newest = plans[0];
  if (!MODES.includes(newest.models)) {
    return { warning: "The newest plan, " + newest.name + ", names the mode \"" + newest.models + "\", which is not best, fit or cheap, so it was ignored." };
  }
  const applies = { mode: newest.models, plan: newest.name };
  // Not begun: /execute writes the start line when it starts building.
  if (newest.startCommit === null) return applies;
  const head = headAt(root);
  if (head === null) return { warning: "git could not read HEAD, so " + newest.name + "'s mode was not used." };
  const found = scopePlan(head, root);
  if (found.error) return { warning: "git could not tell whether " + newest.name + " has shipped (" + found.error + "), so its mode was not used." };
  if (found.range) return applies;
  const reason = found.plan && found.plan.reason;
  // Begun, with no commit after its start yet: still being built.
  if (reason === "plan-no-commits") return applies;
  // Shipped (every commit after the start is pushed), or not about this branch.
  return {};
}

// The resolved models object. requested is the --mode value, or null.
function resolveModels(requested, root) {
  const warnings = [];
  let mode = null;
  let source = "default";
  let plan = null;
  if (requested !== null) {
    if (MODES.includes(requested)) {
      mode = requested;
      source = "argument";
    } else {
      warnings.push("\"" + requested + "\" is not a mode (best, fit or cheap), so it was ignored.");
    }
  }
  if (mode === null && root !== null) {
    const p = planMode(root);
    if (p.warning) warnings.push(p.warning);
    if (p.mode) {
      mode = p.mode;
      source = "plan";
      plan = p.plan;
    }
  }
  if (mode === null) mode = "fit";
  const perRole = {};
  for (const role of MOVING_ROLES) {
    if (mode === "cheap") perRole[role] = "sonnet";
    else if (mode === "best" && !BEST_KEEPS_FILE_MODEL.includes(role)) perRole[role] = "session";
    else perRole[role] = agentFileModel(role);
  }
  for (const role of FIXED_ROLES) perRole[role] = "session";
  for (const role of FILE_PINNED_ROLES) perRole[role] = agentFileModel(role);
  // Issue 333: nothing runs above the model the session started on. This script
  // cannot see that model, so fit and cheap keep naming opus and say beside it
  // that the name applies only to a session above Opus; the session applies the
  // cap, as it already does for helpers (model-routing.md, "Model modes").
  const out = mode === "best" || IN_COPY
    ? { mode, source, plan, buildModel: "session", perRole }
    : { mode, source, plan, buildModel: "opus", buildModelApplies: "above-opus", perRole };
  if (warnings.length) out.warning = warnings.join(" ");
  return out;
}

// The working copy's root for the models lookup, or null outside a git checkout.
function modelsRoot() {
  const top = gitScope(["rev-parse", "--show-toplevel"], cwd);
  if (!top.ok) return null;
  return top.stdout.toString("utf8").replace(/[\r\n]+$/, "");
}

// ==========================================================================
// scopeLine: the one line /review prints first (#208)
// ==========================================================================
//
// /review used to compose this line itself from a dozen of the fields above,
// before it dispatched anything, and in 3 of 4 measured runs the chat never led
// with it (the report always did). Built here, the wording is fixed and the run
// only has to print it. It reads the scope object after withModels added models.

// Why a plan was passed over, in the words the line uses.
const PASSED_OVER = {
  "plan-no-start": "it has no start commit yet",
  "plan-shipped": "every commit since its start is already pushed",
  "plan-start-missing": "its start commit is not in this repository",
  "plan-start-not-ancestor": "its start commit is not on this branch",
  "plan-no-commits": "nothing has been committed since its start",
};

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s");
}

// A message as a sentence: trimmed, ending in a full stop.
function asSentence(text) {
  const s = String(text).trim();
  return /[.!?]$/.test(s) ? s : s + ".";
}

// Where the range came from, in plain words.
function whyClause(o) {
  if (o.source === "argument") return "the range passed in";
  if (o.source === "plan") return "from `" + o.plan.name + "`'s start commit, " + o.plan.unpushed + " of them unpushed";
  if (o.plan && o.plan.reason) {
    return "your unpushed commits; `" + o.plan.name + "` was passed over because " + (PASSED_OVER[o.plan.reason] || o.plan.reason);
  }
  return "your unpushed commits; no plan names a start commit";
}

// "Models: <mode> (<where it came from>).", plus any models warning.
function modelsClause(m) {
  if (!m || !m.mode) return "Models: unresolved" + (m && m.error ? " (" + m.error + ")" : "") + ".";
  const from = m.source === "argument" ? "from the mode: word" : m.source === "plan" ? "from " + m.plan : "the default";
  return "Models: " + m.mode + " (" + from + ")." + (m.warning ? " " + m.warning : "");
}

// given: whether a range argument was typed.
function scopeLine(o, given) {
  let line;
  if (o.error) {
    line = "No commit range was checked: " + asSentence(o.error) + " Reviewing uncommitted work only.";
  } else if (given && o.source === "none") {
    line = "That range cannot be reviewed: " + asSentence(o.message || "it resolves to no commits");
  } else {
    const r = o.range;
    const u = o.uncommitted;
    const dirty = !!u && u.staged.files.length + u.unstaged.files.length + u.untracked.files.length > 0;
    const note = o.message ? " " + asSentence(o.message) : "";
    if (r && r.commitCount > 0) {
      line = "Reviewing " + plural(r.commitCount, "commit") + " (`" + r.base.slice(0, 7) + ".." + r.end.slice(0, 7) + "`), " +
        whyClause(o) + (dirty ? ", plus uncommitted work." : ".");
      if (r.capped) {
        // Name the range, never the command: the plugin build copies scripts
        // unchanged, so a command name here would miss the plugin's tk: prefix.
        line += " " + plural(r.omitted, "older unpushed commit") + (r.omitted === 1 ? " was" : " were") +
          " left out; pass `" + r.fullBase + "..HEAD` as the review's range to include them.";
      }
    } else if (dirty) {
      line = "Reviewing uncommitted work only; no commits in range." + note;
    } else {
      line = "Nothing to review: no commits in range and no uncommitted changes." + note;
    }
  }
  return line + " " + modelsClause(o.models);
}

// The line rides on the scope object. A failure building it must never cost the
// rest: review.md has a fixed line for an output without one.
function withScopeLine(payload, given) {
  try {
    payload.scopeLine = scopeLine(payload, given);
  } catch (e) {
    // Left out on purpose; see above.
  }
  return payload;
}

// --- Dispatch ---------------------------------------------------------------
// No process.exit after writing: stdout into a pipe is asynchronous on macOS, and
// exiting early could cut a long JSON object short.
//
// --mode <m> may sit anywhere among the arguments; it is taken out first, so the
// rest parse exactly as before.
const rawArgs = process.argv.slice(2);
let requestedMode = null;
let modeError = null;
// --out <file> (#250) is taken out the same way, so --scope's own argument parses as before.
let outGiven = false;
let outPath = null;
const cliArgs = [];
for (let i = 0; i < rawArgs.length; i++) {
  if (rawArgs[i] === "--mode") {
    if (i + 1 >= rawArgs.length) modeError = "--mode needs a value: best, fit or cheap";
    else requestedMode = rawArgs[++i].trim().toLowerCase();
  } else if (rawArgs[i] === "--out") {
    outGiven = true;
    if (i + 1 < rawArgs.length) outPath = rawArgs[++i];
  } else {
    cliArgs.push(rawArgs[i]);
  }
}

// --out (#250): save the scope object under <root>/reports/receipts/ and nowhere
// else. Returns { savedTo } or { error }. Every check runs before anything is made
// or written, apart from the folders, which are made only after each existing step
// down from the root has been seen not to be a symlink; the resolved folder is then
// checked once more, so a link put in place meanwhile is still caught.
function saveScope(payload, given, root) {
  if (typeof given !== "string" || given.trim() === "") return { error: "--out needs a file path under reports/receipts/" };
  if (typeof root !== "string" || root === "") return { error: "--out needs a git working tree, and this is not one" };
  const receipts = path.join(root, "reports", "receipts");
  const target = path.resolve(root, given);
  if (!target.startsWith(receipts + path.sep) || path.extname(target).toLowerCase() !== ".json") {
    return { error: "--out writes only a .json file under reports/receipts/: " + given };
  }
  const folder = path.dirname(target);
  // Each existing step from the root down to the folder, before any is made.
  const steps = path.relative(root, folder).split(path.sep);
  let at = root;
  for (const step of steps) {
    at = path.join(at, step);
    let stat;
    try { stat = fs.lstatSync(at); } catch { break; }
    if (stat.isSymbolicLink()) return { error: "--out refuses a symlink on the way to the file: " + path.relative(root, at) };
    if (!stat.isDirectory()) return { error: "--out needs folders on the way to the file, not a file: " + path.relative(root, at) };
  }
  try {
    fs.mkdirSync(folder, { recursive: true });
    const realReceipts = path.join(fs.realpathSync(root), "reports", "receipts");
    const realFolder = fs.realpathSync(folder);
    if (realFolder !== realReceipts && !realFolder.startsWith(realReceipts + path.sep)) {
      return { error: "--out resolves outside reports/receipts/: " + given };
    }
    let existing = null;
    try { existing = fs.lstatSync(target); } catch { existing = null; }
    if (existing !== null && existing.isSymbolicLink()) return { error: "--out refuses a file that is a symlink: " + given };
    // O_NOFOLLOW where the platform has it (not on Windows), so a link made after
    // the check above is still not followed.
    const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0);
    const fd = fs.openSync(target, flags, 0o644);
    try { fs.writeSync(fd, JSON.stringify(payload, null, 2) + "\n"); } finally { fs.closeSync(fd); }
  } catch (e) {
    return { error: "--out could not write " + given + ": " + String(e && e.message) };
  }
  return { savedTo: path.relative(root, target).split(path.sep).join("/") };
}

// ==========================================================================
// --cycle-start: where /document's cycle window starts (#265)
// ==========================================================================
//
// /document summarizes the commits since its last run, kept as a marker per
// working copy (artifacts/html/.last-cycle). A fresh worktree has none, and the
// fallback after it, the last merged PR, reaches far back in a repo that lands
// its cycles as local commits on main (#265: 59 commits instead of the cycle's
// own). Two closer starts come first. In order, each taken only when HEAD
// contains it:
//   marker       this working copy's own marker
//   plan         the `**Start commit:**` line of the newest plan in this working
//                copy's plans/ (plans are ignored, so a fresh worktree's plans/
//                holds only the plans its own cycle wrote)
//   main-marker  the main copy's marker, read from a worktree
// Nothing usable prints a null start, and /document goes on to its own fallbacks.
//
//   {"start": "<sha>" | null, "source": "marker" | "plan" | "main-marker" | null,
//    "plan": "<PLAN-name.md>" | null}
const MARKER_TEXT = /^[0-9a-fA-F]{7,40}$/;
function markerIn(dir) {
  try {
    const text = fs.readFileSync(path.join(dir, "artifacts", "html", ".last-cycle"), "utf8").trim();
    return MARKER_TEXT.test(text) ? text : null;
  } catch {
    return null;
  }
}
// The main copy: the folder holding the shared git folder, or the folder its
// core.worktree names (a submodule), as render-html.js and merge-check.js find it.
function mainCopyOf(root) {
  const common = gitText(["rev-parse", "--git-common-dir"], root);
  if (common === null) return null;
  const commonAbs = path.resolve(root, common);
  const wt = gitText(["--git-dir=" + commonAbs, "config", "--get", "core.worktree"], root);
  return wt ? path.resolve(commonAbs, wt) : path.dirname(commonAbs);
}
function cycleStart() {
  const out = { start: null, source: null, plan: null };
  const root = modelsRoot();
  if (root === null) return Object.assign(out, { error: "not inside a git working tree" });
  const head = resolveCommit("HEAD", root);
  if (head === null) return Object.assign(out, { error: "HEAD names no commit yet" });
  const usable = (sha) => {
    const c = sha ? resolveCommit(sha, root) : null;
    return c !== null && isAncestor(c, head, root) === true ? c : null;
  };
  let c = usable(markerIn(root));
  if (c) return Object.assign(out, { start: c, source: "marker" });
  const newest = readPlans(root).plans[0] || null;
  if (newest && (c = usable(newest.startCommit))) return Object.assign(out, { start: c, source: "plan", plan: newest.name });
  const main = mainCopyOf(root);
  if (main && path.resolve(main) !== path.resolve(root) && (c = usable(markerIn(main)))) return Object.assign(out, { start: c, source: "main-marker" });
  return out;
}

// ==========================================================================
// --lessons: the lesson-index check /document runs (#265)
// ==========================================================================
//
// /document compared the leads with grep, sort and comm through `>` redirects,
// and default permission mode asks before every redirect. The same comparison,
// with no redirect: a lead is a bullet line in LESSONS.md that opens with a bold
// span (indexLines, below, which skips HTML comments), and it has a
// write-up when the same bold text appears anywhere in LESSONS-detail.md (the
// old `comm -23` against every bold span there). Leads print without their
// asterisks. A missing detail file leaves every lead without a write-up. A bold
// span never crosses a line end, as with grep: otherwise a lone `**` (a glob
// such as `**/x`) pairs with the next line's bold text and hides real write-ups.
// candidates lists what a script can see of the trim order (lessonCandidates,
// below), and notes says when a list could not be made.
//
//   {"duplicates": ["<lead>", ...], "noWriteUp": ["<lead>", ...], "detailFile": true | false,
//    "bytes": <n>, "cap": 44000, "overCap": true | false,
//    "candidates": {"afterLead": [<line>, ...], "loneHeadings": [...], "toolkitLeads": [...],
//                   "superseded": [...], "longLeads": [...]}, "notes": ["..."]}
function lessonsCheck() {
  const root = modelsRoot() || cwd;
  const read = (name) => {
    try { return fs.readFileSync(path.join(root, name), "utf8"); } catch { return null; }
  };
  const index = read("LESSONS.md");
  if (index === null) return { duplicates: [], noWriteUp: [], detailFile: false, bytes: null, cap: LESSONS_CAP_BYTES, overCap: false, error: "no LESSONS.md in " + root };
  // The cap travels with this mode too: /document runs it after writing the
  // cycle's lessons, and a crossing those lessons cause has to show here, not
  // at the next session start (#277, review R7).
  const bytes = Buffer.byteLength(index, "utf8");
  const strip = (bold) => bold.slice(2, -2);
  const leads = indexLines(index).filter((l) => l.lead !== undefined).map((l) => l.lead);
  const detail = read("LESSONS-detail.md");
  const written = new Set(((detail || "").match(/\*\*[^*\r\n]+\*\*/g) || []).map(strip));
  const seen = new Set();
  const twice = new Set();
  for (const l of leads) {
    if (seen.has(l)) twice.add(l);
    seen.add(l);
  }
  const out = {
    duplicates: Array.from(twice).sort(),
    noWriteUp: Array.from(seen).filter((l) => !written.has(l)).sort(),
    detailFile: detail !== null,
    bytes,
    cap: LESSONS_CAP_BYTES,
    overCap: bytes > LESSONS_CAP_BYTES,
  };
  const toolkit = readToolkitLeads();
  out.candidates = lessonCandidates(index, detail, toolkit);
  if (toolkit === null) out.notes = ["The toolkit's own lessons list (seed/" + TOOLKIT_LEADS_FILE + ") is not beside this script, so copied toolkit lessons are not listed here; that list ships with the plugin only."];
  return out;
}

// Trim candidates (#281): the steps of the trim order ("Trimming the index" in the
// toolkit reference) that a script can see, as line numbers only, so the output
// stays small on a large index. The owner still picks every cut.
//   afterLead     a bullet with text after its bold lead (step 0)
//   loneHeadings  a heading of level 2 or deeper over exactly one lesson (step 0)
//   toolkitLeads  a lead on the toolkit's own lessons list, compared as the upgrade
//                 check's C-16 compares them; present only where the list ships
//                 (step 1)
//   superseded    a lesson whose index line or write-up says superseded (step 4)
//   longLeads     a lead over 120 bytes, its bold markers left out (step 7)
// Leads and headings come from indexLines (below), the one reading lessonsCheck
// uses too. A write-up is the detail file's top-level bullet that opens with the
// same bold lead, plus the lines under it, indented notes included, up to the next
// top-level bullet or heading (review of #281, R9).
const LESSONS_LONG_LEAD_BYTES = 120;
function lessonCandidates(index, detail, toolkit) {
  const says = (text) => /\bsuperseded\b/i.test(text);
  const supersededLeads = new Set();
  let current = null;
  for (const line of (detail || "").split(/\r?\n/)) {
    const m = /^[-*+]\s+\*\*([^*\r\n]+)\*\*/.exec(line);
    if (m) current = m[1];
    else if (/^(?:#|[-*+]\s)/.test(line)) current = null;
    if (current !== null && says(line)) supersededLeads.add(current);
  }
  const c = { afterLead: [], loneHeadings: [], superseded: [], longLeads: [] };
  if (toolkit !== null) c.toolkitLeads = [];
  // A heading over exactly one lesson. A parent heading (the next heading sits
  // deeper) keeps its place, since its subsections still need it.
  let heading = null;
  const close = (nextLevel) => { if (heading && heading.lessons === 1 && !(nextLevel > heading.level)) c.loneHeadings.push(heading.line); };
  for (const l of indexLines(index)) {
    if (l.level !== undefined) { close(l.level); heading = { line: l.line, level: l.level, lessons: 0 }; continue; }
    if (heading) heading.lessons++;
    if (l.after.trim() !== "") c.afterLead.push(l.line);
    if (toolkit !== null && toolkit.has(leadKey(l.lead))) c.toolkitLeads.push(l.line);
    if (says(l.after) || supersededLeads.has(l.lead)) c.superseded.push(l.line);
    if (Buffer.byteLength(l.lead, "utf8") > LESSONS_LONG_LEAD_BYTES) c.longLeads.push(l.line);
  }
  close(0); // the end of the file: no heading below
  return c;
}

// The lines of a lessons index as every list here reads them (#281): HTML comments
// skipped, since the seed's own comment shows an example line; a heading of level
// 2 or deeper, with its level; and a lead, a bullet that opens with a bold span,
// with the text after it. A bullet is dash, star or plus, indented or not, as the
// upgrade check's C-16 reads one (review of #281, R10). Lines count from 1.
const INDEX_LEAD = /^\s*[-*+]\s+\*\*([^*\r\n]+)\*\*(.*)$/;
function indexLines(index) {
  const out = [];
  let inComment = false;
  index.split(/\r?\n/).forEach((line, i) => {
    if (inComment) { if (line.includes("-->")) inComment = false; return; }
    if (/^\s*<!--/.test(line)) { if (!line.includes("-->")) inComment = true; return; }
    const h = /^(#{2,})\s/.exec(line);
    if (h) { out.push({ line: i + 1, level: h[1].length }); return; }
    const m = INDEX_LEAD.exec(line);
    if (m) out.push({ line: i + 1, lead: m[1], after: m[2] });
  });
  return out;
}

// The toolkit's own lessons list, as the upgrade check's C-16 reads it, or null
// where it does not ship. It sits in the plugin's seed folder, beside the plugin's
// scripts folder; this repository's .claude/scripts has no seed folder beside it,
// which is what keeps step 1 off in the toolkit's own repository, where every
// lesson is the toolkit's.
const TOOLKIT_LEADS_FILE = "toolkit-lesson-leads.txt";
function readToolkitLeads() {
  let text;
  try { text = fs.readFileSync(path.join(__dirname, "..", "seed", TOOLKIT_LEADS_FILE), "utf8"); } catch { return null; }
  return new Set(text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#")).map(leadKey));
}
// A lead as compared: case, spacing and a closing period or colon set aside. The
// same reading as leadKey in upgrade-audit.js, which C-16 uses on the same list.
function leadKey(lead) { return String(lead).toLowerCase().replace(/\s+/g, " ").trim().replace(/[.:!]+$/, "").trim(); }

// ==========================================================================
// --must-check <plan file>: a plan's must-check list, for /review (#302)
// ==========================================================================
//
// /review seeds one finding from each line of a plan's `## Must-check for
// review` section (M14). It listed the section with a sed command whose quoted
// script stopped every default-mode session for approval; this mode prints the
// same lines from a script the permission rows already allow. The heading is
// matched as that sed matched it, as any line starting `## Must-check for
// review` (the plan template's heading carries a parenthetical after it), and
// the section runs to the next `## ` line, as sectionBody reads one. Every line
// in between is printed verbatim, blank lines, comments and indented lines
// included, as sed printed them; only the first such section is read. Like the
// other modes outside --chain it fails soft: a bad call, a missing file or a
// path outside the project is an error field, and the exit code stays 0.
//   {"mustCheck": {"plan": "...", "found": true | false, "lines": ["..."]}}
//   {"mustCheck": {"plan": "...", "error": "usage" | "not_found" | "outside_project", "detail": "..."}}
const MUST_CHECK_HEADING = /^## Must-check for review/;
function mustCheck(args) {
  const plan = args.length === 1 ? String(args[0]) : "";
  if (!plan || plan.startsWith("--")) return { mustCheck: { plan: plan || null, error: "usage", detail: "usage: session-init.js --must-check <plan file>" } };
  // Containment by real path, never by the text of the path: a link inside the
  // project that points out of it is outside too.
  const root = modelsRoot() || cwd;
  let rootReal = root;
  try { rootReal = fs.realpathSync(root); } catch { /* keep the path git printed */ }
  let real;
  try { real = fs.realpathSync(path.resolve(cwd, plan)); } catch { return { mustCheck: { plan, error: "not_found", detail: plan + " does not exist" } }; }
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) return { mustCheck: { plan, error: "outside_project", detail: plan + " is outside the project at " + root } };
  let text;
  try { text = fs.readFileSync(real, "utf8"); } catch (e) { return { mustCheck: { plan, error: "not_found", detail: plan + " could not be read: " + e.message } }; }
  const all = text.split(/\r?\n/);
  // A file's closing newline ends its last line; it does not add an empty one.
  if (all.length && all[all.length - 1] === "") all.pop();
  const start = all.findIndex((l) => MUST_CHECK_HEADING.test(l));
  if (start === -1) return { mustCheck: { plan, found: false, lines: [] } };
  const lines = [];
  for (let i = start + 1; i < all.length && !/^## /.test(all[i]); i++) lines.push(all[i]);
  return { mustCheck: { plan, found: true, lines } };
}

// ==========================================================================
// --chain <stage>: the countable part of M14's stage handoffs (#272)
// ==========================================================================
//
// M14's transitions used to be judged from chat by each stage. This mode reads
// what is on disk and prints pass with the handoff, or each condition that
// failed, so the stage chains on `pass` and names the condition otherwise:
//   explore   --summary <file>            the closing summary /explore wrote
//   execute   [--plan <file>]             the newest plan (by mtime) or the named
//                                         one: its progress, its tally, its start
//                                         commit, the tree
//   review    --report <file> [--ledger <file>] [--plan <file>]
//                                         the report's Digest and the fix loop's
//                                         ledger; with --plan, the goal check
//                                         of the summary that plan names
// Since issues 333, 328 and 218 a summary carries the owner's exit (stop, issue,
// build or plan), the goal with its check, and the owner's own words. Stop and
// issue hand off with questions still open; build and plan need the goal and the
// words, and a command check's before run on record. The build's and the
// review's hand-offs read that goal's check (M14, "The goal check").
// A missing input is refused (error not_found), and so is one of the wrong
// shape (error bad_shape, with the detail naming what is missing): a pass is
// never vacuous. Those refusals are the one place this script exits 1, so a
// shell reading the exit code never takes a refusal for a pass; every other
// mode keeps exit 0 (fail-soft, section 11 of its suite). Two stops the script
// cannot see stay the runner's to name (M14): a specialist that failed its
// retry with its page unanswered, and an M11 tripwire hit.
//
//   {"stage": "...", "pass": true | false, "failed": [{"condition": "...", "detail": "..."}],
//    "handoff": {...}, "notes": ["..."]}
//   {"stage": "...", "error": "usage" | "not_found" | "bad_shape", "detail": "..."}
const CHAIN_USAGE = "usage: session-init.js --chain explore --summary <file> | --chain execute [--plan <file>] | --chain review --report <file> [--ledger <file>] [--plan <file>]";
function chainArgs(argv) {
  const opts = { stage: argv[0] || null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--summary" || a === "--plan" || a === "--report" || a === "--ledger") {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) return { stage: opts.stage, error: "usage", detail: a + " needs a file path" };
      opts[a.slice(2)] = v;
      i++;
    } else return { stage: opts.stage, error: "usage", detail: "unknown argument: " + a };
  }
  return opts;
}
function readText(file) {
  try { return fs.readFileSync(file, "utf8"); } catch { return null; }
}
function refuse(stage, error, detail) { return { stage, error, detail }; }
function chainVerdict(stage, failed, handoff, notes) { return { stage, pass: failed.length === 0, failed, handoff, notes }; }
// A `## ` section's body (up to the next `## ` heading) and its `- ` bullets.
function sectionBody(text, heading) {
  const re = new RegExp("^## +" + heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[ \t]*\r?$", "mi");
  const m = re.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const next = /^## /m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}
// M14 says "one bullet per question", so a dash, a star or a number counts
// (R14 of the #272 review): a question in any of them is a question.
function bullets(body) {
  return (body.match(/^(?:[-*]|\d+\.) .*$/gm) || []).map((l) => l.replace(/^(?:[-*]|\d+\.) /, "").trim()).filter((l) => l !== "");
}

// #275: the three items M14's `## Reaches` section names, one bullet each. A
// bullet's label is matched with the case ignored and the bold markers
// optional, so `- **Other installs:** ...` and `- other installs: ...` are the
// same item. Returns one line per item that is missing or answered with a
// bare "none" (a reason after the none is what the rule asks for).
const REACH_LABELS = ["Other installs", "Other sessions and unreleased work", "What the user gets back"];
function reachItems(body) {
  const items = bullets(body);
  const problems = [];
  for (const label of REACH_LABELS) {
    const re = new RegExp("^(?:\\*\\*)?" + label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:\\*\\*)?[ \t]*:(?:\\*\\*)?[ \t]*([\\s\\S]*)$", "i");
    const hit = items.map((i) => i.match(re)).find((m) => m);
    if (!hit) { problems.push(label + " is missing"); continue; }
    const answer = hit[1].trim();
    // a none followed by nothing, or by punctuation alone (`none -`, the
    // template with its reason forgotten), is a bare none (R9, #275 review)
    if (answer === "" || /^none[\s.:;,-]*$/i.test(answer)) problems.push(label + " reads none with no reason");
    // A placeholder is no answer (issue 325, ledger E5).
    else if (/^(?:tbd|tba|n\/?a|\?+|todo|unknown|-+)\.?$/i.test(answer)) problems.push(label + " reads a placeholder (" + answer + ")");
  }
  return problems;
}

// Issues 333, 328 and 218: the exits, the goal and the owner's own words (M14).
// The words below are the rule's own (hitl-stages.md, "The exits" and "The goal
// check"); scripts/test-prompt-parity.js holds the three files to the same set.
const EXITS = ["stop", "issue", "build", "plan"];
const CHECK_KINDS = ["command", "reader", "owner", "none"];
const REQUEST_HEADING = "The request, in the owner's words";
// What the owner is asked when a goal stays unmet. Commands are not named: the
// plugin build renames them in prompts, never in scripts.
const THREE_ANSWERS = "Answer one of three ways: keep fixing (the work goes on and the goal check runs again), change the goal (back to exploration, which writes a new summary), or accept it unmet in your own words";

// The `**Next step:**` line, read by its first word: { present, word, raw },
// word null when the line is missing or names no exit.
function nextStep(text) {
  const m = text.match(/^\*\*Next step:\*\*[ \t]*([^\r\n]*)/im);
  if (!m) return { present: false, word: null, raw: "" };
  const raw = m[1].trim();
  const first = (raw.match(/^[A-Za-z]+/) || [""])[0].toLowerCase();
  return { present: true, word: EXITS.includes(first) ? first : null, raw };
}

// The `## Goal and check` section: null when there is none, else { goal, check,
// kind, problem }. The check opens with its kind; a check of none needs its
// reason after it, as a Reaches item does.
function readGoal(text) {
  const body = sectionBody(text, "Goal and check");
  if (body === null) return null;
  const goal = ((body.match(/^\*\*Goal:\*\*[ \t]*([^\r\n]*)/im) || [])[1] || "").trim();
  const check = ((body.match(/^\*\*Check:\*\*[ \t]*([^\r\n]*)/im) || [])[1] || "").trim();
  const first = (check.match(/^[A-Za-z]+/) || [""])[0].toLowerCase();
  const kind = CHECK_KINDS.includes(first) ? first : null;
  let problem = null;
  if (!goal) problem = "the ## Goal and check section has no **Goal:** line";
  else if (!check) problem = "the ## Goal and check section has no **Check:** line";
  else if (!kind) problem = "the **Check:** line opens with \"" + check.slice(0, 40) + "\", not one of " + CHECK_KINDS.slice(0, 3).join(", ") + " or none";
  else if (kind === "none" && /^none[\s.:;,-]*$/i.test(check)) problem = "the check reads none with no reason; write none - <reason>";
  return { goal, check, kind, problem };
}

// The goal step of a command check, as the checks runner's tally reads the
// summary: { status, reasons }, or { error } when the tally cannot read it as
// a one-step plan.
function goalStep(root, summaryAbs) {
  const t = nodeCaptured([path.join(__dirname, "run-checks.js"), "--plan", summaryAbs, "--tally"], root);
  let tj = null;
  try { tj = JSON.parse(t.stdout); } catch { tj = null; }
  if (!tj || !Array.isArray(tj.steps)) return { error: "run-checks.js --tally could not read it: " + (String(t.stderr || "").trim().split("\n")[0] || "no output") };
  if (Array.isArray(tj.problems) && tj.problems.length) return { error: "its check lines do not lint: " + tj.problems.map((p) => (p.line ? "line " + p.line + ": " : "") + p.problem).join(" | ") };
  if (tj.steps.length !== 1) return { error: "a command check is one step line, and it has " + tj.steps.length };
  return { status: tj.steps[0].status, reasons: tj.steps[0].reasons || [] };
}
const stepReading = (s) => s.status + (s.reasons.length ? " (" + s.reasons.join("; ") + ")" : "");

// The goal of the summary a plan names on its `**Exploration summary:**` line,
// for the build's and the review's hand-offs. null when there is nothing to
// check: no such line, no goal section, or a check of none. { error } when the
// named summary cannot be read. Otherwise { summary, kind, ok, why }. With
// commandOnly (the review), a reader or owner check is not run again, so it
// reads null too.
function planGoal(planText, root, commandOnly) {
  const m = planText.match(/^\*\*Exploration summary:\*\*[ \t]*`?([^`\r\n]+?)`?[ \t]*$/im);
  if (!m) return null;
  const rel = m[1].trim();
  const abs = path.resolve(root, rel);
  const text = readText(abs);
  if (text === null) return { error: "the plan's **Exploration summary:** line names " + rel + ", which could not be read" };
  const goal = readGoal(text);
  if (goal === null || goal.kind === "none") return null;
  if (goal.problem) return { summary: rel, kind: goal.kind, ok: false, why: goal.problem };
  if (goal.kind === "command") {
    const s = goalStep(root, abs);
    if (s.error) return { summary: rel, kind: "command", ok: false, why: s.error };
    return { summary: rel, kind: "command", ok: s.status === "proved", why: "the goal step reads " + stepReading(s) };
  }
  if (commandOnly) return null;
  // A reader or an owner check is met by its result line in the plan: the
  // runner cannot run either, and the session that built the work types the
  // line (a stated limit, M14). An accept in the owner's words never passes.
  // The result lines are written in order (not met, then met or an accept), so
  // the last one decides: a met line a later line takes back no longer counts.
  const lines = planText.split(/\r?\n/).filter((l) => /^\s*-\s+Goal check:/i.test(l));
  const last = lines.length ? lines[lines.length - 1] : null;
  const met = last !== null && /^\s*-\s+Goal check:\s*met\b/i.test(last) ? last : null;
  if (!met) {
    let why = "the plan has no `- Goal check: met` line for its " + goal.kind + " check";
    if (last !== null && /accepted unmet by the owner/i.test(last)) why = "the plan records the goal as accepted unmet by the owner, which never passes on its own";
    else if (last !== null) why = "the plan's last `- Goal check:` line does not read met: " + last.trim().slice(0, 80);
    return { summary: rel, kind: goal.kind, ok: false, why };
  }
  if (goal.kind === "reader") {
    const r = met.match(/\breport:\s*`?([^`\s]+)`?/i);
    if (!r) return { summary: rel, kind: "reader", ok: false, why: "a reader check's met line names its report: `- Goal check: met - report: <path>`" };
    let isFile = false;
    try { isFile = fs.statSync(path.resolve(root, r[1])).isFile(); } catch { isFile = false; }
    if (!isFile) return { summary: rel, kind: "reader", ok: false, why: "the `- Goal check: met` line names report " + r[1] + ", which does not exist" };
  }
  return { summary: rel, kind: goal.kind, ok: true, why: "met" };
}

// explore -> create-plan: the closing summary file, in the shape M14 gives
// (**Mode:**, **Scope dial:**, **Models:**, ## Direction, ## Reaches,
// ## Open questions).
function chainExplore(opts) {
  if (!opts.summary) return refuse("explore", "usage", "--chain explore needs --summary <file>. " + CHAIN_USAGE);
  const text = readText(path.resolve(cwd, opts.summary));
  if (text === null) return refuse("explore", "not_found", opts.summary + " could not be read");
  const mode = (text.match(/^\*\*Mode:\*\*[ \t]+(scoping|vision)\b/im) || [])[1];
  if (!mode) return refuse("explore", "bad_shape", opts.summary + " has no **Mode:** line (scoping or vision)");
  const open = sectionBody(text, "Open questions");
  if (open === null) return refuse("explore", "bad_shape", opts.summary + " has no ## Open questions section");
  const reachBody = sectionBody(text, "Reaches");
  if (reachBody === null) return refuse("explore", "bad_shape", opts.summary + " has no ## Reaches section (one bullet each: " + REACH_LABELS.join("; ") + ")");
  const dialLine = (text.match(/^\*\*Scope dial:\*\*[ \t]+([^\r\n]+)/im) || [])[1];
  const dial = dialLine ? dialLine.trim() : "not offered";
  const models = (text.match(/^\*\*Models:\*\*[ \t]+(best|fit|cheap)\b/im) || [])[1] || null;
  const direction = sectionBody(text, "Direction");
  const directions = direction === null ? [] : bullets(direction);
  // Every non-empty line of the section is a question unless it reads none,
  // bare or as a list item (issue 325, ledger E4: only margin bullets counted).
  const questions = open.split(/\r?\n/)
    .map((l) => l.replace(/^\s+/, "").replace(/^(?:[-*+]|\d+[.)])\s+/, "").replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, "").trim())
    .filter((l) => l !== "" && !/^<!--.*-->$/.test(l) && !/^none\.?$/i.test(l));
  const failed = [];
  const notes = [];
  // The conditions a summary meets before a plan: the plan and build exits.
  const planConditions = () => {
    if (questions.length) failed.push({ condition: "open-questions", detail: questions.length + " open question" + (questions.length === 1 ? "" : "s") + ": " + questions[0] });
    const reach = reachItems(reachBody);
    if (reach.length) failed.push({ condition: "reaches", detail: reach.length + " Reaches item" + (reach.length === 1 ? "" : "s") + " to answer: " + reach[0] });
    // The dial is read by its first word (issue 325, ledger E3): "Expand." and
    // "Expand (the 10-star version)" read as never offered.
    const dialWord = (dial.match(/^[A-Za-z]+/) || [""])[0];
    if (mode.toLowerCase() === "vision") {
      if (/^(hold|reduce)$/i.test(dialWord)) notes.push("the scope dial reads " + dial);
      else if (/^expand$/i.test(dialWord)) failed.push({ condition: "scope-dial", detail: "the scope dial reads Expand; the conversation has not narrowed" });
      else if (directions.length === 1) notes.push("the dial was never offered and one direction is named, read as Hold");
      else if (directions.length > 1) failed.push({ condition: "scope-dial", detail: "offer the dial: " + directions.length + " directions are named and the dial was never offered" });
      else failed.push({ condition: "scope-dial", detail: "no direction is named and the dial was never offered" });
    }
  };
  if (!models) notes.push("no **Models:** line; /create-plan writes fit");
  const handoff = { summary: opts.summary, mode: mode.toLowerCase(), dial, models: models ? models.toLowerCase() : null };
  // Issues 333, 328 and 218. Every summary carries the owner's exit and what that
  // exit needs, however old: one with no **Next step:** line is refused, so a
  // session that skipped the exits cannot move on (the owner's B, 2026-12-16;
  // a summary with none of the newer parts used to pass as plan with no goal).
  const next = nextStep(text);
  const goal = readGoal(text);
  const requestBody = sectionBody(text, REQUEST_HEADING);
  if (!next.word) {
    failed.push({ condition: "next-step", detail: (next.present ? "the **Next step:** line reads \"" + next.raw.slice(0, 40) + "\", which is not an exit" : "there is no **Next step:** line")
      + "; show the exits line (stop, issue, build or plan), wait for the owner's word, and write it as the **Next step:** line" });
    return chainVerdict("explore", failed, handoff, notes);
  }
  handoff.next = next.word;
  // Stop and issue end here or file the summary, so nothing in it has to be
  // settled; the shape refusals above still apply.
  if (next.word === "stop" || next.word === "issue") {
    notes.push("the exit is " + next.word + ": the open questions, the Reaches items and the dial are not checked");
    return chainVerdict("explore", failed, handoff, notes);
  }
  planConditions();
  if (goal === null) failed.push({ condition: "goal", detail: "there is no ## Goal and check section; write **Goal:** and **Check:**, which opens with command, reader, owner or none" });
  else if (goal.problem) failed.push({ condition: "goal", detail: goal.problem });
  else if (goal.kind === "command") {
    // The runner's before phase, run once by exploration, must be on record and
    // have shown the check's stated failure: its tally then reads the one step
    // unproved for the one reason that no after run exists yet.
    const root = modelsRoot();
    const s = root === null ? { error: "not inside a git working tree, so the checks runner cannot read it" } : goalStep(root, path.resolve(cwd, opts.summary));
    if (s.error) failed.push({ condition: "goal", detail: "the command check could not be read: " + s.error });
    else if (!(s.status === "unproved" && s.reasons.length === 1 && s.reasons[0] === "no after record")) {
      failed.push({ condition: "goal", detail: "the goal step reads " + stepReading(s) + "; run its before phase once, before the work, and it must show its stated failure" });
    }
  }
  if (goal !== null) Object.assign(handoff, { goal: goal.goal || null, check: goal.kind });
  const said = requestBody === null ? [] : requestBody.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && !/^<!--.*-->$/.test(l));
  if (!said.length) failed.push({ condition: "request", detail: "build and plan need the ## " + REQUEST_HEADING + " section, each request quoted as the owner typed or dictated it, at least one line" });
  return chainVerdict("explore", failed, handoff, notes);
}

// execute -> review: the plan at 100%, every step proved or noTarget in the
// tally, a commit after the start, and no file the plan committed modified
// again. A tracked file the plan never committed (a settings file) is a note.
function chainExecute(opts) {
  const root = modelsRoot();
  if (root === null) return refuse("execute", "not_found", "not inside a git working tree");
  let planAbs;
  let planRel;
  if (opts.plan) {
    planAbs = path.resolve(cwd, opts.plan);
    planRel = opts.plan;
  } else {
    const newest = readPlans(root).plans[0] || null;
    if (!newest) return refuse("execute", "not_found", "no plans/PLAN-*.md in " + root);
    planAbs = path.join(root, "plans", newest.name);
    planRel = "plans/" + newest.name;
  }
  const text = readText(planAbs);
  if (text === null) return refuse("execute", "not_found", planRel + " could not be read");
  const pm = text.match(/^\s*\**Overall Progress:\**\s*`?(\d{1,3})%/im);
  if (!pm) return refuse("execute", "bad_shape", planRel + " has no Overall Progress line");
  const progress = parseInt(pm[1], 10);
  const failed = [];
  const notes = [];
  if (progress !== 100) failed.push({ condition: "progress", detail: "the plan is at " + progress + "%" });
  const tally = nodeCaptured([path.join(__dirname, "run-checks.js"), "--plan", planAbs, "--tally"], root);
  let tj = null;
  try { tj = JSON.parse(tally.stdout); } catch { tj = null; }
  if (!tj || !Array.isArray(tj.steps)) return refuse("execute", "bad_shape", "run-checks.js --tally could not read " + planRel + ": " + (String(tally.stderr || "").trim().split("\n")[0] || "no output"));
  const notGreen = tj.steps.filter((s) => s.status !== "proved" && s.status !== "noTarget");
  if (notGreen.length) failed.push({ condition: "steps", detail: notGreen.map((s) => "step " + s.step + " (" + s.name + "): " + s.status + (s.reasons && s.reasons.length ? ", " + s.reasons.join("; ") : "")).join(" | ") });
  if (Array.isArray(tj.problems) && tj.problems.length) failed.push({ condition: "tally-problems", detail: tj.problems.map((p) => (p.line ? "line " + p.line + ": " : "") + p.problem).join(" | ") });
  const sc = text.match(START_COMMIT_LINE);
  const start = sc ? resolveCommit(sc[1], root) : null;
  const head = resolveCommit("HEAD", root);
  if (!sc) failed.push({ condition: "start-commit", detail: planRel + " has no **Start commit:** line; /execute writes it before the first step" });
  else if (!start) failed.push({ condition: "start-commit", detail: "the start commit " + sc[1] + " names no commit here" });
  else {
    // HEAD must hold the start commit (issue 325, ledger E6): a plan started on
    // another branch counted that branch's commits as its own.
    if (gitText(["merge-base", "--is-ancestor", start, "HEAD"], root) === null) {
      failed.push({ condition: "start-commit", detail: "the start commit " + start.slice(0, 7) + " is not behind HEAD: HEAD does not hold it, so this branch is not the one the plan started on" });
    }
    const count = gitText(["rev-list", "--count", start + "..HEAD"], root);
    if (count === null || count === "0") failed.push({ condition: "commits", detail: "no commit after the start commit " + start.slice(0, 7) + "; every green step is committed (M4)" });
    // Names are read with -z (issue 325, ledger E7): without it git status
    // quotes a name holding a space and git diff does not, so the two never met.
    const committed = new Set((gitText(["diff", "--name-only", "-z", start + "..HEAD"], root) || "").split("\0").filter(Boolean));
    const modified = [];
    let untracked = 0;
    const entries = (gitText(["status", "--porcelain", "-z"], root) || "").split("\0");
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e) continue;
      if (e.startsWith("??")) { untracked++; continue; }
      modified.push(e.slice(3));
      // A rename or copy puts its source path in the next entry.
      if (/[RC]/.test(e.slice(0, 2))) i++;
    }
    const again = modified.filter((p) => committed.has(p));
    const other = modified.filter((p) => !committed.has(p));
    if (again.length) failed.push({ condition: "uncommitted", detail: "modified again after the plan committed it: " + again.join(", ") });
    if (other.length) notes.push("uncommitted tracked changes the plan never committed: " + other.join(", "));
    if (untracked) notes.push(untracked + " untracked file" + (untracked === 1 ? "" : "s"));
  }
  // Issue 333: the goal of the summary the plan names must be met before the
  // review is paid for. A plan with no summary line, a summary with no goal
  // section, or a check of none changes nothing.
  const goal = planGoal(text, root, false);
  if (goal && goal.error) return refuse("execute", "not_found", goal.error);
  if (goal && !goal.ok) {
    failed.push({ condition: "goal-check", detail: "the " + goal.kind + " goal check of " + goal.summary + " is not met: " + goal.why + ". " + THREE_ANSWERS
      + "; after an accept, you type the next stage yourself, the review of " + (start ? start.slice(0, 7) + "..HEAD" : "the plan's commits") });
  } else if (goal) notes.push("the " + goal.kind + " goal check of " + goal.summary + " is met");
  return chainVerdict("execute", failed, { plan: path.basename(planRel), start, head, range: start ? start + "..HEAD" : null }, notes);
}

// #271: the plain-words clause of a digest line, read from the text after the
// R-number and its colon. A digest line reads
// `R<n>: <VERDICT>[ (<qualifier>)] - <plain words>[ - <receipt>]`: the verdict
// is the leading run of upper-case words (FIXED, NOT FIXED, PAGED, OPEN), one
// parenthetical qualifier such as `(round 2)` may follow it, and ` - ` then
// introduces the clause, which runs to the next ` - ` (the receipt) or the end
// of the line. The clause is the part written for the owner, so it must be
// there and read as words: no backtick, no path or file name, no commit hash,
// no `--flag`, no `name()` (the two shapes the finding contract bans in prose).
// Those belong in the receipt. Any other text after the verdict (`FIXED in
// round 2 (prose)`) is a missing clause, so a bare qualifier never passes for
// plain words. Returns { clause } or { error } with the reason in words.
const CODE_EXTENSION = /\.(?:m?js|cjs|ts|md|json|sh|html|css|py|ya?ml|txt)$/i;
const COMMIT_HASH = /^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}$/;
function plainWordsClause(text) {
  const head = text.match(/^(?:[A-Z][A-Z ]*[A-Z]|[A-Z])(?:\s*\([^)]*\))?\s*([\s\S]*)$/);
  const rest = head ? head[1] : text;
  const sep = rest.match(/^-\s+([\s\S]*)$/);
  if (!sep) {
    return { error: "no plain words after the verdict" + (rest ? " (found `" + rest.slice(0, 60) + "`)" : "") + "; write `R<n>: <VERDICT> - <what it is, in plain words> - <receipt>`" };
  }
  const clause = sep[1].split(/\s-\s/)[0].trim();
  if (!clause) return { error: "no plain words after the verdict; the clause before the next ' - ' is empty" };
  if (clause.indexOf("`") >= 0) {
    return { error: "the plain-words clause holds a file name, hash, flag, function name or backticked term (" + clause.match(/`[^`]*`?/)[0] + "); it belongs in the receipt after the next ' - '" };
  }
  const tokens = clause.split(/\s+/).map(function (raw) { var t = raw.replace(/^[("'[]+|[)"'\],.;:!?]+$/g, ""); return /\(\)/.test(raw) && /\($/.test(t) ? t + ")" : t; });
  const term = tokens.find(function (t) {
    return (t.indexOf("/") >= 0 && t.indexOf(".") >= 0) || CODE_EXTENSION.test(t) || COMMIT_HASH.test(t) || /^--[a-z]/.test(t) || /\(\)$/.test(t);
  });
  if (term) return { error: "the plain-words clause holds a file name, hash, flag, function name or backticked term (" + term + "); it belongs in the receipt after the next ' - '" };
  return { clause: clause };
}

// #316: what one Digest line that opens with a finding number is. A note about
// a finding ("R3 was dropped on its check") used to be refused as a verdict in
// the wrong shape, which blocked the hand-off twice after a lesson had already
// told the writer to start such a note with words. The line is read in this
// order, and returns { ids, verdict } for a verdict line, { ids, note: true }
// for a note, or { error } for a refusal:
//   1. a colon after the number, then a word in capitals (two letters or
//      more): a verdict line, read exactly as before;
//   2. a colon, then fixed, not fixed, paged or open in anything but capitals,
//      bare or behind markup (`R3: Not fixed`, `R3: **PAGED**`): refused, with
//      a message that says to write the verdict in capitals;
//   3. no colon, and the number is followed directly by a word in capitals, or
//      by one of those four words in any case, behind a dash or markup too
//      (`R1 FIXED`, `R3 fixed in round 2`, `R3 - NOT FIXED`): refused as a
//      verdict that lost its colon;
//   4. anything else: a note.
// So the four verdict words never pass as a note when they lead the line's
// text, and a NOT FIXED or PAGED line cannot slip through mistyped. A colon
// with nothing after it is neither, and is refused as before.
const VERDICT_WORD = /^(?:not\s+fixed|fixed|paged|open)\b/i;
const CAPS_WORD = /^[A-Z]{2,}(?![A-Za-z0-9])/;
// A Digest line in any list shape, rewritten to the `R<n>: ...` shape
// digestLine reads (issue 325, ledger E1): indentation, a dash, star or plus,
// a number, bold or italic marks around the finding number, and a table row
// (`| R2 | PAGED | words |`). Null when the line names no finding.
function digestShape(raw) {
  let s = raw.replace(/^\s+/, "");
  if (s.startsWith("|")) {
    const cells = s.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
    const id = cells[0].replace(/^(?:\*\*|__|`|\*|_)+|(?:\*\*|__|`|\*|_)+$/g, "");
    if (!/^R\d+(?:,\s*R\d+)*$/.test(id)) return null;
    return id + ": " + cells.slice(1).filter((c) => c !== "").join(" - ");
  }
  s = s.replace(/^(?:[-*+]|\d+[.)])\s+/, "");
  // A bold or italic opening before the number closes after the number, its
  // colon or its verdict: **R2**:, **R2:** and **R2: FIXED** all read as R2: ...
  s = s.replace(/^(\*\*|__|\*|_)(R\d[^]*?)\1/, "$2");
  return /^R\d/.test(s) ? s : null;
}
// The verdicts a settled finding takes in a digest, besides FIXED: the audit's
// own outcomes (M2) and the words real digests use for a finding the owner
// settled. Anything else blocks.
const DIGEST_SETTLED = ["REFUTED", "REFUTED 2/3", "REFUTED 3/3", "RECEIPT FAILED", "OPEN", "UNAUDITED", "LOGGED", "RECORDED",
  "KEPT", "DELIBERATE", "ACCEPTED", "APPROVED", "DECIDED", "DEFERRED"];
// Words in a note that say the finding still waits.
const DIGEST_WAITS = /\b(?:paged|not\s+(?:yet\s+)?fixed|reverted|needs\s+the\s+(?:user|owner)|waiting\s+on\s+the\s+(?:user|owner))\b/i;

function digestLine(line) {
  const head = line.match(/^(?:- )?(R\d+(?:,\s*R\d+)*)([\s\S]*)$/);
  const ids = head[1];
  const shown = line.trim().slice(0, 120);
  const bare = function (s) { return s.replace(/^[\s*_`"'(\[\-.)=>~]+/, ""); };
  const colon = head[2].match(/^:([\s\S]*)$/);
  if (colon) {
    const text = colon[1].trim();
    if (!text) return { error: "a Digest line is not in the shape `- R<n>: <VERDICT>`: " + shown };
    if (CAPS_WORD.test(text)) return { ids: ids, verdict: text };
    if (VERDICT_WORD.test(bare(text))) {
      return { error: ids + ": the verdict is not written in capitals (found `" + text.slice(0, 40) + "`); write it bare and in capitals, `R<n>: FIXED - <plain words>`, or start a note with other words" };
    }
    return { ids: ids, note: true };
  }
  if (CAPS_WORD.test(head[2].replace(/^\s+/, "")) || VERDICT_WORD.test(bare(head[2]))) {
    return { error: "a Digest line is not in the shape `- R<n>: <VERDICT>`: " + shown + " (a verdict needs the colon after the finding number; a note starts with other words)" };
  }
  // Words between the number and the colon (`R3 and R4: NOT FIXED`, `R3 (round
  // 2): PAGED`) do not make a verdict a note: a colon and then a verdict word,
  // in any case and behind markup, is refused wherever it stands.
  if (/:[\s*_`"'(\[\-.)=>~]*(?:not\s+fixed|fixed|paged|open)\b/i.test(head[2])) {
    return { error: "a Digest line puts words between the finding number and the colon before its verdict: " + shown + " (write the numbers first, `R3: <VERDICT>` or `R3, R4: <VERDICT>`; a note holds no colon and verdict word)" };
  }
  return { ids: ids, note: true };
}

// review -> document: no PAGED or NOT FIXED line in the report's Digest, and
// every digest line carries its plain-words clause after the verdict (#271,
// `plainWordsClause` above: missing, or holding a file name, hash or code
// term, is a bad_shape refusal); with a ledger, every finding's latest verdict
// is FIXED for its round, and the last checkpoint came after the last verdict.
// The checkpoint's dirty count is a note, as M4 flags it. A line that opens
// with a finding number and is no verdict is a note (#316, `digestLine` above):
// skipped, with its finding numbers listed in the notes.
// Issue 334: a finding the owner settled (M5) keeps NOT FIXED as its latest
// verdict, as the separate check found it, and passes with a note when the
// ledger holds the owner's settled entry for that same round, a Digest verdict
// line names it and is not FIXED, and the last checkpoint came after the entry.
// The note and the handoff's `settled` list name it and what stays open, for
// the line that announces the write-up.
function chainReview(opts) {
  if (!opts.report) return refuse("review", "usage", "--chain review needs --report <file>. " + CHAIN_USAGE);
  const text = readText(path.resolve(cwd, opts.report));
  if (text === null) return refuse("review", "not_found", opts.report + " could not be read");
  const digest = sectionBody(text, "Digest");
  if (digest === null) return refuse("review", "bad_shape", opts.report + " has no ## Digest section");
  const failed = [];
  const notes = [];
  let fixedLines = 0;
  let otherLines = 0;
  const noteIds = [];
  let findingLines = 0;
  const digestVerdict = {};
  for (const raw of digest.split("\n")) {
    // The review prompt shows the line as `R<n>: <VERDICT>` and the rule as a
    // dash bullet; both carry the verdict, so both are read (R7 of the #272
    // review). Since issue 325 (ledger E1) every list shape is read too: a line
    // in another shape was skipped, so a PAGED there passed.
    const line = digestShape(raw);
    if (line === null) continue;
    findingLines++;
    const read = digestLine(line);
    if (read.error) return refuse("review", "bad_shape", read.error);
    if (read.note) {
      // A note that says a finding still waits blocks as its verdict would
      // (issue 325, the first audit's A5: "R3 is still PAGED" passed).
      const waits = line.match(DIGEST_WAITS);
      if (waits) failed.push({ condition: "digest", detail: read.ids + ": a note says " + waits[0] + "; a finding that waits takes PAGED or NOT FIXED as its verdict" });
      else noteIds.push(read.ids);
      continue;
    }
    const m = [line, read.ids, read.verdict];
    const verdict = m[2];
    // #271: the words after the verdict are for the owner; a line without
    // them, or with a code term in them, is refused before any condition is
    // judged, as the shape refusal above is.
    const words = plainWordsClause(verdict);
    if (words.error) return refuse("review", "bad_shape", m[1] + ": " + words.error);
    // The verdict's leading capitals words (REFUTED 2/3, RECEIPT FAILED). Only
    // the words a settled finding takes pass (issue 325, ledger E2): NOT YET
    // FIXED, STILL PAGED and REVERTED passed when only two words blocked.
    const head = (verdict.match(/^[A-Z]+(?: (?:[A-Z]+|\d\/\d))*(?![A-Za-z0-9])/) || [""])[0];
    for (const id of m[1].split(/,\s*/)) digestVerdict[id] = head;
    if (head === "PAGED") failed.push({ condition: "digest", detail: m[1] + ": PAGED, a page is waiting on the human" });
    else if (head === "NOT FIXED") failed.push({ condition: "digest", detail: m[1] + ": NOT FIXED in the digest" });
    else if (head === "FIXED") fixedLines++;
    else if (DIGEST_SETTLED.indexOf(head) !== -1) otherLines++;
    else failed.push({ condition: "digest", detail: m[1] + ": " + (head || verdict.slice(0, 30)) + " is not a word for a settled finding (" + DIGEST_SETTLED.concat(["FIXED"]).join(", ") + "); a finding that still waits takes PAGED or NOT FIXED" });
  }
  // An empty Digest passed (issue 325, ledger E1): a run with no findings says so.
  if (findingLines === 0 && !/\bno findings?\b/i.test(digest)) {
    return refuse("review", "bad_shape", opts.report + "'s ## Digest names no finding: write one line per finding, or `No findings.` when the run had none");
  }
  notes.push("digest: " + fixedLines + " FIXED line" + (fixedLines === 1 ? "" : "s") + ", " + otherLines + " other");
  if (noteIds.length) notes.push("digest lines read as notes, not verdicts: " + noteIds.join("; "));
  let lastGreen = null;
  let handoffSettled = null;
  if (opts.ledger) {
    let ledger;
    try { ledger = require(path.join(__dirname, "merge-findings.js")).readLedger(path.resolve(cwd, opts.ledger), true); }
    catch (e) { return refuse("review", e && e.error === "not_found" ? "not_found" : "bad_shape", String(e && e.message)); }
    lastGreen = ledger.lastGreen || null;
    const ids = Object.keys(ledger.findings).sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10));
    let lastVerdictAt = null;
    let lastSettled = null;
    const settled = [];
    for (const id of ids) {
      const f = ledger.findings[id];
      const inRound = (f.verdicts || []).filter((v) => v.round === f.round);
      const latest = inRound[inRound.length - 1] || null;
      for (const v of f.verdicts || []) if (v.at && (lastVerdictAt === null || v.at > lastVerdictAt)) lastVerdictAt = v.at;
      // The owner's settled entry counts only for the round the finding is in.
      const own = f.settled && f.settled.by === "owner" && f.settled.round === f.round ? f.settled : null;
      if (own) {
        settled.push({ id, round: own.round, leftOpen: String(own.leftOpen || "").replace(/\s+/g, " ").trim() });
        if (own.at && (lastSettled === null || own.at > lastSettled.at)) lastSettled = { id, at: own.at };
      }
      if (!latest) failed.push({ condition: "ledger", detail: id + " has no verdict in round " + f.round });
      else if (latest.verdict === "NOT FIXED" && own) notes.push(id + " settled by the owner at round " + own.round + "; left open: " + settled[settled.length - 1].leftOpen);
      else if (latest.verdict === "NOT FIXED") failed.push({ condition: "ledger", detail: id + " NOT FIXED at round " + f.round + (f.round >= 2 ? "; the M5 revert to the last green (" + (lastGreen || "none recorded") + ") is open" : "; round 2 has not run") });
      else if (latest.verdict !== "FIXED") failed.push({ condition: "ledger", detail: id + " is " + latest.verdict + " in round " + f.round });
    }
    const checkpoints = Array.isArray(ledger.checkpoints) ? ledger.checkpoints : [];
    const last = checkpoints[checkpoints.length - 1] || null;
    if (ids.length && !last) failed.push({ condition: "checkpoint", detail: "no checkpoint recorded; commit the fixes and run --checkpoint --ledger (M4)" });
    else if (last && lastVerdictAt && last.at < lastVerdictAt) failed.push({ condition: "checkpoint", detail: "verdicts recorded after the last checkpoint " + String(last.sha).slice(0, 7) + "; commit the fixes and record the checkpoint (M4)" });
    for (const s of settled) {
      if (!(s.id in digestVerdict)) failed.push({ condition: "settled", detail: s.id + " is settled by the owner in the ledger, and no Digest line names it; give it a verdict line, DECIDED with what the owner chose and what stays open" });
      // M5 and M14: a settled finding's line reads DECIDED. Any other word, a
      // settled one such as REFUTED or OPEN included, tells the reader something
      // the ledger does not say (the review of issue 334, R11).
      else if (digestVerdict[s.id] !== "DECIDED") failed.push({ condition: "settled", detail: s.id + " is settled by the owner in the ledger, and its Digest line says " + (digestVerdict[s.id] || "no verdict word") + "; a settled finding takes DECIDED with what the owner chose and what stays open, never FIXED" });
    }
    if (last && lastSettled && last.at < lastSettled.at) failed.push({ condition: "checkpoint", detail: "the settled entry for " + lastSettled.id + " was recorded after the last checkpoint " + String(last.sha).slice(0, 7) + "; record the checkpoint after it (M4)" });
    if (settled.length) handoffSettled = settled;
    if (last && last.dirty) notes.push("the last checkpoint " + String(last.sha).slice(0, 7) + " left " + last.dirty + " uncommitted tracked change" + (last.dirty === 1 ? "" : "s") + ", as M4 flags it");
    if (!ids.length) notes.push("the ledger names no finding");
  } else notes.push("no ledger given; its conditions were not checked");
  // Issue 333: given the plan, a command goal check must still read proved after
  // the review's fixes. The tally sees only the newest record, so it cannot tell
  // a run after the fixes from one skipped; the review's own line runs it (M14).
  if (opts.plan) {
    const planText = readText(path.resolve(cwd, opts.plan));
    if (planText === null) return refuse("review", "not_found", opts.plan + " could not be read");
    const root = modelsRoot();
    if (root === null) return refuse("review", "not_found", "not inside a git working tree, so the plan's goal check cannot be read");
    const goal = planGoal(planText, root, true);
    if (goal && goal.error) return refuse("review", "not_found", goal.error);
    if (goal && !goal.ok) failed.push({ condition: "goal-check", detail: "the command goal check of " + goal.summary + " no longer reads proved: " + goal.why + ". " + THREE_ANSWERS + "; the hand-off to the write-up holds until then" });
    else if (goal) notes.push("the command goal check of " + goal.summary + " still reads proved");
  }
  const handoff = { report: opts.report, ledger: opts.ledger || null, lastGreen };
  if (handoffSettled) handoff.settled = handoffSettled;
  return chainVerdict("review", failed, handoff, notes);
}
function chainCheck(argv) {
  const parsed = chainArgs(argv);
  if (parsed.error) return refuse(parsed.stage, parsed.error, parsed.detail + ". " + CHAIN_USAGE);
  if (parsed.stage === "explore") return chainExplore(parsed);
  if (parsed.stage === "execute") return chainExecute(parsed);
  if (parsed.stage === "review") return chainReview(parsed);
  return refuse(parsed.stage, "usage", (parsed.stage ? "unknown stage: " + parsed.stage : "--chain needs a stage") + ". " + CHAIN_USAGE);
}

// The printed object after a save: the scope without its long lists, which the
// saved file holds. Only arrays under these names go; every count stays.
function withoutLists(value) {
  if (Array.isArray(value)) return value.map(withoutLists);
  if (value === null || typeof value !== "object") return value;
  const out = {};
  for (const k of Object.keys(value)) {
    if ((k === "files" || k === "commits") && Array.isArray(value[k])) continue;
    out[k] = withoutLists(value[k]);
  }
  return out;
}
// Every output carries the models object; a failure there must never cost the rest.
function withModels(payload) {
  try {
    payload.models = resolveModels(requestedMode, modelsRoot());
    if (modeError) payload.models.warning = (payload.models.warning ? payload.models.warning + " " : "") + modeError + ".";
  } catch (e) {
    payload.models = { error: String(e && e.message) };
  }
  return payload;
}
if (outGiven && cliArgs[0] !== "--scope") {
  emit({ generatedAt: new Date().toISOString(), error: "--out works only with --scope (session-init.js --scope [<base>..<end>] --out reports/receipts/<stamp>/scope.json)", cwd });
} else if (cliArgs.length === 0) {
  emit(fitSessionStart(withModels(sessionStart())), (o) => ordered(o, SESSION_START_ORDER));
} else if (cliArgs[0] === "--models" && cliArgs.length === 1) {
  emit(withModels({ generatedAt: new Date().toISOString(), cwd }), (o) => ordered(o, ["generatedAt", "models", "cwd"]));
} else if (cliArgs[0] === "--session" && cliArgs.length === 1) {
  // Only the session object (#338): the plan stage's closing reads one field of it.
  emit({ session: sessionVerdict(readPlans(cwd).plans[0] || null) });
} else if (cliArgs[0] === "--cycle-start" && cliArgs.length === 1) {
  emit(withModels(Object.assign({ generatedAt: new Date().toISOString() }, cycleStart(), { cwd })), (o) => ordered(o, ["generatedAt", "error", "start", "source", "plan"]));
} else if (cliArgs[0] === "--lessons" && cliArgs.length === 1) {
  emit(withModels(Object.assign({ generatedAt: new Date().toISOString() }, lessonsCheck(), { cwd })), (o) => ordered(o, ["generatedAt", "error", "duplicates", "noWriteUp", "bytes", "cap", "overCap", "notes", "candidates"]));
} else if (cliArgs[0] === "--chain") {
  const result = chainCheck(cliArgs.slice(1));
  // A refused input exits 1 (#272): the one mode where the exit code matters,
  // because a shell must never read a refusal as a pass.
  if (result.error) process.exitCode = 1;
  emit(withModels(Object.assign({ generatedAt: new Date().toISOString() }, result, { cwd })), (o) => ordered(o, ["generatedAt", "stage", "error", "detail", "pass", "failed", "handoff", "notes"]));
} else if (cliArgs[0] === "--must-check") {
  emit(Object.assign({ generatedAt: new Date().toISOString() }, mustCheck(cliArgs.slice(1)), { cwd }), (o) => ordered(o, ["generatedAt", "mustCheck"]));
} else if (cliArgs[0] === "--scope") {
  let result;
  try {
    result = scope(cliArgs.slice(1));
  } catch (e) {
    // Fail soft on anything unforeseen too: the caller always gets one JSON object.
    result = { generatedAt: new Date().toISOString(), cwd, source: "none", reason: "error", message: String(e && e.message), error: String(e && e.message) };
  }
  const full = layoutScope(withScopeLine(withModels(result), cliArgs.length > 1 && String(cliArgs[1]).trim() !== ""));
  if (!outGiven) {
    emit(full);
  } else {
    const saved = saveScope(full, outPath, result.root);
    if (saved.error) emit(Object.assign({}, full, { outError: saved.error }), (o) => ordered(o, ["generatedAt", "error", "outError"]));
    else emit(Object.assign(withoutLists(full), { savedTo: saved.savedTo }), (o) => ordered(o, ["generatedAt", "error", "scopeLine", "savedTo"]));
  }
} else {
  emit({ generatedAt: new Date().toISOString(), error: "unknown argument: " + cliArgs[0] + " (expected no argument, --scope [<base>..<end>], --models, --session, --cycle-start, --lessons, --must-check <plan file> or --chain <stage>, each with an optional --mode <best|fit|cheap>)", cwd });
}
