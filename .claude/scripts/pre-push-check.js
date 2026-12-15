#!/usr/bin/env node

// pre-push-check.js - the M11 pre-push tripwire (issue #149), hardened from the
// prose instructions each session used to improvise. Run from the project root
// before ANY push, naming where the push goes (issue #178):
//
//   node .claude/scripts/pre-push-check.js <remote> <branch-or-tag>
//       Claude's M11 call, for a push of HEAD to that branch or tag.
//   node .claude/scripts/pre-push-check.js --remote <remote>
//       The repo hook's call: git's pre-push ref lines on stdin, one per
//       pushed ref, "<local ref> <local sha> <remote ref> <remote sha>".
//   node .claude/scripts/pre-push-check.js
//       No destination named: HEAD's upstream, as before 7.2.0, when that is a
//       remote-tracking branch; otherwise the new-ref rule against origin.
//
// What it checks, over the commits the push adds to its destination (section 1
// below says how that range is worked out):
//   1. Secret scan   - every outgoing commit's ADDED lines against a fixed
//                      pattern list. Per-commit on purpose: a secret added in
//                      one commit and removed in a later one is invisible in
//                      the endpoint diff but still lands in public history.
//   2. Never-push    - every name in the NEVER_PUSH_PATHS and
//                      NEVER_PUSH_BASENAMES lists below (the local settings
//                      file, env files, the correction ledger's files, netrc)
//                      NEWLY introduced by the outgoing commits (they must never
//                      leave the machine). A path that already exists at the
//                      base of EVERY destination is published history rather
//                      than news - this repo tracks settings.local.json as the
//                      seed template - and re-alarming on it every time would
//                      train the override reflex the tripwire exists to
//                      prevent. With no remote base nothing can be proven
//                      published, so every match blocks.
//   3. Settings diff - .claude/settings.json changed in this push: the hunks
//                      are printed so the human can approve the permission
//                      change knowingly (M11's origin: silently added grants).
//                      A change the remote's default branch already has is
//                      not news (issue #243): it was reviewed when it landed
//                      there, and a branch that merged it never made it. So
//                      the hit counts only when the settings file differs
//                      between HEAD and its merge base with that branch, and
//                      that diff is what is printed. No default branch, more
//                      than one merge base, or git failing: today's per-base
//                      diff, and the push blocks.
//   4. Version guard - only when this copy runs from inside the tk plugin (a
//                      .claude-plugin/plugin.json sits one folder above it;
//                      the source copy and non-plugin installs have none and
//                      skip this entirely). The version the scan ran as goes
//                      to stderr, and the push is a hit when that version is
//                      OLDER than the one the project recorded in
//                      .claude/.toolkit-state.json (issue #174): an older
//                      plugin scans with older patterns than the project was
//                      set up or audited with. Newer or equal never blocks;
//                      session-start.js tells the user to run /tk:upgrade.
//                      A recorded value that is not a plain version (see the
//                      helpers) is no reference: never printed, never a block.
//
// Fail closed, never open. A file this script cannot parse is REPORTED as
// unscannable, not skipped: a scanner that stays silent about what it could
// not read manufactures false confidence, and its exit 0 is what authorizes
// the push. Three parsing hazards are handled explicitly:
//   - Quoted paths. git C-quotes a path containing a non-ASCII byte (unless
//     core.quotePath=false, which git() sets), or a quote, backslash, or
//     control character (which stay quoted regardless). Both the patch header
//     and the file list decode such paths instead of dropping them.
//   - Content that looks like structure. An added line whose text begins with
//     "++ " renders as "+++ ..." - indistinguishable from a file header by
//     prefix alone. The parser tracks hunk line counts, so a line is only ever
//     read as a header when it is genuinely outside a hunk.
//   - Binary files. git prints one "Binary files ... differ" line and no
//     hunks, so there are no added lines to scan. A binary is reported as
//     unscannable when its name marks it as a secret container (see
//     SECRET_CONTAINER_* below), or as a container of arbitrary bytes: an
//     archive, a database, or a binary with no extension at all (see
//     BYTE_CONTAINER_EXTENSIONS below, issue #200). Media binaries (icons,
//     fonts, images) stay silent, with the line drawn there on purpose.
//
// Contract (mirrors session-init.js / generate-index.js):
//   - stdout = the hit report, and ONLY on a hit. Clean runs print nothing.
//   - stderr = diagnostics only (LESSONS: stdout may be captured by an LLM),
//     including the "tk pre-push check <version>" line of a plugin run and one
//     "pre-push-check: scanned <n> commits for <what> (<base>)" line naming
//     the destinations and bases a finished scan covered.
//   - Exit codes: 0 clean (push may proceed silently)
//                 1 hit   (block the push and page the human - M11)
//                 2 error (could not check: arguments or ref lines that do not
//                          validate, a remote that does not exist, a remote sha
//                          this clone lacks, a pushed ref that is not HEAD, or
//                          git failing; fall back to the M11 prose checks,
//                          NEVER push unchecked)
//   - Strictly read-only, zero dependencies, no shell interpolation: git runs
//     via execFileSync with argument arrays (LESSONS: never interpolate
//     variables into inline shell strings).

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

// Repo-relative paths of this script. Its pattern list would match itself, so
// the scanner skips these files (the alternative - an allowlist - was
// explicitly scoped out; this is the single hard-coded exception). Two paths
// since v7.0.0: the source copy, and the copy the plugin generator commits
// under plugin/ (issue #167) - an exact-path exemption would have scanned that
// second copy against its own patterns and blocked every push.
const SELF_PATHS = [".claude/scripts/pre-push-check.js", "plugin/scripts/pre-push-check.js"];

// Files that must never appear in a push, checked against every outgoing
// commit's file list. settings.local.json is matched by full repo path;
// .env / .env.local by basename so they are caught in any subdirectory.
//
// The correction-* files are the issue #157 ledger. They normally live at
// ~/.claude/, outside every repo, so git cannot commit them and .gitignore has
// nothing to act on. They are listed here anyway because this is the layer that
// still catches them: .gitignore does not stop `git add -f`, and a copy made into
// a repo for any reason would carry verbatim fragments of what the user typed.
const NEVER_PUSH_PATHS = [".claude/settings.local.json"];
// Every .env.<name> (issue 325, ledger F4: .env.production and
// .env.development.local were pushed), except a name ending in .example,
// .sample or .template (.env.example, .env.local.example), which a project
// shares on purpose, and since the review of issue 325 .dist, .defaults (a
// template and its defaults) and .vault (dotenv-vault's encrypted copy).
const ENV_VARIANT = /^\.env\.[^/]+$/;
const ENV_SHARED = /\.(?:example|sample|template|dist|defaults|vault)$/;
const NEVER_PUSH_BASENAMES = [
  ".env", ".env.local",
  "correction-ledger.jsonl", "correction-heartbeat.jsonl",
  "correction-rollup.json", "correction-axial-map.json",
  // Since #229: the fix records, and the backfill side file, which carries
  // filled-in private text (what was asked, and the user's own rewrite).
  "correction-fixes.jsonl", "correction-backfill.jsonl",
  // The load-bearing two. Every name above lives at ~/.claude/, outside any repo,
  // so git could not commit it anyway. These are the hand-off files: /document
  // writes correction-rows.json before --add, and the error-analysis backfill
  // writes correction-backfill-rows.json before --add-backfill. Each carries the
  // private fields UNtruncated, each goes into a fresh mktemp folder under /tmp,
  // and its path is chosen at runtime rather than fixed in code, so a session can
  // still put one inside a repo. The script deletes a hand-off after a successful
  // write, but only from the temp directory; this catches every other case. The
  // names are kept distinctive on purpose (#238): a generic rows.json could not be
  // listed here without blocking ordinary files.
  "correction-rows.json", "correction-backfill-rows.json",
  // A committed .netrc is never legitimate: the whole file is credentials, so
  // there is no line pattern to match and the name alone is the check (#164).
  // _netrc is the Windows spelling of the same file.
  //
  // .npmrc and .pypirc are deliberately NOT here. Both are routinely committed
  // with no credential in them at all (registry URLs, save-exact, index-url), so
  // flagging them by name would block ordinary pushes and train the "push anyway"
  // reflex this tripwire exists to prevent. Their token lines are caught by the
  // npm-token and pypi-token patterns instead - one pattern per registry, because
  // the two token formats share nothing. An earlier draft of this comment claimed
  // npm-token covered both, which was false and left .pypirc with no cover at all.
  ".netrc", "_netrc"
];

// The shared settings file: legitimate to push, but a change rides along
// silently far too easily - so any change in the outgoing range is a hit
// and the human approves it by saying "push anyway".
const SETTINGS_PATH = ".claude/settings.json";

// Binary files whose NAME says what they may hold. The line scanner cannot
// read a binary at all: git emits a single "Binary files ... differ" line for
// it and no hunks, and until the holistic review (R20) the parser had no branch
// for that line, so a committed .pfx passed in silence - the opposite of the
// fail-closed contract above. Reporting every binary would re-alarm on each
// icon and font and train the "push anyway" reflex the tripwire exists to
// prevent; reporting none is the silence being fixed. So the line is drawn at
// the name, and an added or modified binary on the reporting side of it is
// reported as unscannable (exit 1, check it by hand).
//
// The line has two parts. Both apply ONLY on the binary branch:
//
//   1. Secret containers (R20): SECRET_CONTAINER_EXTENSIONS and
//      SECRET_CONTAINER_BASENAMES. The name says key material.
//
//   2. Byte containers (issue #200): BYTE_CONTAINER_EXTENSIONS, plus any binary
//      with no extension. R20 drew the line at names that SAY key material, and
//      that left a gap: a name can also say "anything could be in here". A .zip
//      or a .tar.gz carries whole files, a .sqlite carries whole tables, and
//      either can hold a .env or a key with a name and a history this scanner
//      never sees. A binary with no extension ("credentials", ".secrets", a
//      core dump, a copied keyring) declares nothing about itself, so there is
//      no ground for calling it inert. The question asked of a binary name is
//      therefore not "does this look like a secret" but "does this name bound
//      what the bytes can be". An archive, a database and a bare name do not.
//
// Why media still stays silent: a .png, .ico, .woff2 or .mp4 name does bound the
// bytes - to pixels, glyphs, frames - and those are the binaries a normal repo
// commits again and again. An alarm on each of them is an alarm nobody reads,
// and the person who learns to say "push anyway" to an icon says it to a .pfx
// too. So the byte-container list is kept NARROW on purpose: general-purpose
// archives and general-purpose databases only. What it covers:
//   - archives: zip, tar, the single-file compressors that wrap a tar (gz, bz2,
//     xz, zst, lz4, lzma) with their short spellings (tgz, tbz, tbz2, txz), 7z,
//     rar, and whole-disk images (iso, dmg), which are archives of a filesystem;
//   - databases: sqlite, sqlite3, db, mdb, and the two names a copy of one
//     usually travels under, .dump and .bak;
//   - database SIBLINGS: SQLite keeps rows that are not yet in the main file in
//     app.sqlite-wal (and app.db-journal, and a -shm index beside them), so the
//     sibling holds the same tables the main file does. See the matching note
//     below for how the -wal style suffix is read.
// Formats that are technically zip containers but whose name declares a
// document or a package are DELIBERATELY left out, for the same reason media
// is - they are committed routinely and the name does say what they are:
// office documents (.docx, .xlsx, .pptx, .odt), .jar, .whl, .apk. That is an
// honest limit, not a claim that they cannot hold a secret: this rule narrows
// the silence, it does not end it. A secret renamed logo.png still passes;
// nothing short of reading the bytes would catch that, and this script does not.
//
// Matching is on the FINAL extension, case-insensitive, so backup.tar.gz hits
// through .gz, site.tar.zst through .zst, site.zip.bak through .bak, and
// BACKUP.ZIP counts. One suffix is read through: a final extension ending in
// -wal, -shm or -journal is a database sibling, and that suffix sits INSIDE the
// final extension (app.sqlite-wal ends in ".sqlite-wal", not ".sqlite"), so a
// plain list lookup would never see it. The suffix is dropped before the
// lookup, which makes app.sqlite-wal, app.sqlite3-shm and app.db-journal all
// resolve to their database's entry rather than needing a row per pairing.
// What final-extension matching still misses is a container renamed past its
// own extension with a suffix the list does not know (site.zip.old,
// app.sqlite.1): the name no longer says archive, and the list does not guess.
//
// "No extension" means the basename has no dot after its first character:
// "credentials" and ".secrets" qualify, "logo.png" does not.
//
// Named exemptions (EXEMPT_BINARY_BASENAMES) are checked BEFORE both the
// extension rule and the no-extension rule, and AFTER isSecretContainer(), which
// always wins. They are the inert binaries an operating system writes into
// folders on its own, where re-alarming would train exactly the reflex
// described above:
//   .DS_Store  macOS writes it into every folder Finder opens; without the
//              exemption the no-extension rule would report it.
//   Thumbs.db  the Windows thumbnail cache, the twin of .DS_Store; without the
//              exemption the .db entry would report it as a database.
// Both are matched on the EXACT spelling, case included. Windows file names
// are case-insensitive, so a lowercase thumbs.db is possible there, but
// Explorer itself always writes the capital T and git records the name as it
// was created, so the cache arrives as "Thumbs.db". An exemption is a hole in
// a fail-closed check and should be as narrow as it can be: a thumbs.db in any
// other spelling is more likely a database somebody named than the cache, and
// the cost of being wrong is one extra "check it by hand", against a database
// passing in silence. Both files should still be gitignored; that is
// housekeeping, not this script's job.
//
// A TEXT file under any of these names (a PEM .key, an armored .asc, a LICENSE
// or Makefile with no extension) never reaches these lists - it has hunks, its
// added lines go through PATTERNS like any other text, and for key material
// the private-key-block pattern is the better check.
//
// The exception is a text file git was TOLD to call binary. A .gitattributes
// line such as "*.json -diff" or "package-lock.json binary" (common for
// lockfiles, generated files and data files) makes diff-tree print the same
// "Binary files ... differ" line and no hunks, for a file that is plain text.
// Its name is on neither list, so before this was handled nothing reported it
// and no pattern ever read it: a config.json holding a key passed with exit 0.
// So a binary the two lists leave silent gets one more question, asked of its
// bytes rather than its name: is it really binary? Git's own test is used (a
// NUL byte in the first 8000 bytes, see FIRST_BYTES_FOR_BINARY_TEST). A blob
// that passes as text was forced binary by attributes, and it is scanned for
// real: the diff for that one path is asked for again with --text, and its
// added lines go through the same parser and the same PATTERNS as every other
// text file - a lockfile marked -diff is scanned, not alarmed on. A true binary
// (a .png has a NUL in its first bytes) stays silent as before. --text is never
// passed to the main diff-tree call: it would turn every true binary into a
// wall of garbage hunks and the binary branch above would never run. A name
// that IS on one of the lists is reported without this question, forced or not:
// that is the fail-closed side, and it costs one "check it by hand".
const SECRET_CONTAINER_EXTENSIONS = [
  ".pfx", ".p12", ".jks", ".keystore", ".kdbx", ".gpg", ".asc", ".der", ".key",
];
const SECRET_CONTAINER_BASENAMES = ["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"];
const BYTE_CONTAINER_EXTENSIONS = [
  // general-purpose archives
  ".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar",
  // newer compressors, their short tar spellings, and disk images
  ".zst", ".lz4", ".lzma", ".txz", ".tbz2", ".tbz", ".iso", ".dmg",
  // general-purpose databases
  ".sqlite", ".sqlite3", ".db", ".mdb",
  // what a copy of a database is usually called
  ".dump", ".bak",
];
// Dropped from the end of the final extension before the lookup above, so a
// database's write-ahead log, shared-memory index and rollback journal resolve
// to the database's own entry (.sqlite-wal -> .sqlite, .db-journal -> .db).
const DATABASE_SIBLING_SUFFIX = /-(?:wal|shm|journal)$/;
const EXEMPT_BINARY_BASENAMES = [".DS_Store", "Thumbs.db"];

// Secret patterns scanned against ADDED lines only. Hand-picked common
// formats, not exhaustive by design (decision: self-contained beats a
// gitleaks dependency). Names appear in the report; keep them readable.
const PATTERNS = [
  { name: "private-key-block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: "openai-key", re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: "google-api-key", re: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  // fal.ai keys (the design workflow's FAL_KEY): a UUID, a colon, 32 hex characters.
  { name: "fal-key", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}\b/ },
  { name: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  // GitLab tokens (issue #164). glpat- is the personal access token the toolkit
  // itself authenticates with through glab, so on a GitLab-hosted install it is
  // the single most likely credential to appear in the tree. The five prefixes on
  // the second line are GitLab's deploy, runner, service-account, pipeline-trigger
  // and cluster-agent tokens, which share the same body shape.
  { name: "gitlab-pat", re: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { name: "gitlab-token", re: /\b(?:gldt|glrt|glsoat|glptt|glcbt)-[A-Za-z0-9_-]{20,}\b/ },
  // npm automation and granular access tokens: npm_ plus exactly 36 characters.
  // The shape that actually occurs is an .npmrc line
  // (//registry.npmjs.org/:_authToken=npm_...), which secret-assignment below
  // cannot catch: the value is unquoted AND the key is not one of its names.
  { name: "npm-token", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  // PyPI API tokens: the literal prefix pypi- then a long base64url body. Added
  // because .pypirc is deliberately absent from the never-push list above, so this
  // pattern is the only thing standing between a publish token and a push. The
  // legacy npm token (a bare hex UUID with no prefix) is knowingly NOT matched: a
  // pattern for it would fire on every UUID in the tree.
  { name: "pypi-token", re: /\bpypi-[A-Za-z0-9_-]{16,}\b/ },
  // A JSON Web Token: three dot-separated base64url segments. Anchored on BOTH
  // the header and the payload starting with eyJ (what base64 makes of a JSON
  // object opening with a brace and a quote), because one eyJ alone is ordinary
  // base64 and would fire on any encoded blob.
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  // A .netrc credential record. Anchored on the RECORD SHAPE, never on the bare
  // word "password": netrc keywords are whitespace-separated pairs, so a real
  // credential line carries "machine <host>" or "login <user>" first. A pattern
  // matching the bare word fires on ordinary English - the reporter's first
  // attempt flagged the sentence "(password) is Enterprise-only ...", and
  // excluding English one phrase at a time is unwinnable.
  //
  // The concession is that a bare "password hunter2" line no longer matches, and
  // neither does a record split one keyword per line. A file actually NAMED .netrc
  // is caught by name above whatever its layout; what stays uncovered is a
  // multi-line record written into a file with another name, such as a setup
  // script heredoc. This pattern catches the single-line form of that case only.
  //
  // The value must ALSO look like a credential: eight characters or more and at
  // least one digit. Without that, the keyword pair alone matched ordinary English
  // - "The login and password fields are required." and "machine learning login and
  // password fields" both fired, because any filler word satisfies the middle slot
  // and any six-letter word satisfies the value. A false positive is not mere noise
  // here: this scanner has no allow-list, so a spurious block teaches the "push
  // anyway" reflex it exists to prevent.
  //
  // The residue after the shape and value requirements was documentation that SHOWS
  // a record rather than describing one: a realistic example carries a digit, so it
  // matched, and the only way past a block is --no-verify - the reflex this scanner
  // exists to prevent. Asking every downstream project to adopt a writing convention
  // is not a fix. So the pattern takes file context too (issue #166): it does not
  // apply to markdown, which is where documentation lives.
  //
  // What that costs, stated plainly: a real netrc record pasted into a markdown file
  // is missed by THIS pattern. What still covers that file: a file actually named
  // .netrc or _netrc is blocked by name whatever its extension or contents, and every
  // other pattern (url-with-credentials, secret-assignment, and each token format)
  // still scans markdown unchanged. Only this one heuristic steps aside, and only
  // where prose is expected.
  //
  // The narrower rule - fire inside a fenced code block, skip in prose - is not
  // available: the scanner reads `git diff --unified=0`, which yields added lines
  // with no surrounding context, so there is no way to know whether a line sits
  // inside a fence. A guess would fail open or fail loud, and both are worse.
  {
    name: "netrc-record",
    re: /\b(?:machine\s+[\w.-]+\s+(?:login\s+\S+\s+)?|login\s+\S+\s+)password\s+(?=\S*[0-9])\S{8,}/i,
    skipFile: (f) => /\.(?:md|markdown|mdx)$/i.test(f),
  },
  // A URL carrying user:password before the host. The lookahead after :// skips a
  // mail client's mangled link (issue #168): some clients linkify an address that
  // is already a mailto: link and write https://mailto:user@example.com, which
  // otherwise reads as username "mailto", password "user". tel: gets the same
  // treatment. The word must be followed by its colon, so a real username that
  // only STARTS with one (mailtoadmin, telco) is still caught.
  //
  // The concession: a real credential whose username is exactly "mailto" or "tel"
  // is missed. It has the same shape as a mangled link, so no pattern can tell the
  // two apart, and a downstream project cannot patch this around a false positive
  // because the plugin does not keep local edits.
  //
  // render-html.js keeps the broader form in its receipt masker on purpose: there
  // it only hides text on a published page, where masking a mailto link costs
  // nothing.
  { name: "url-with-credentials", re: /\b[a-z][a-z0-9+.-]*:\/\/(?!(?:mailto|tel):)[^\s/:@'"]+:[^\s/:@'"]+@[^\s/]+/i },
  // A key name, then = or :, then a quoted value of 8 characters or more.
  //
  // A placeholder is not a value (issue #178). The pattern never looked at the
  // value, so `const ROOT_TOKEN = '${CLAUDE_PLUGIN_ROOT}'` blocked a push while
  // the 7-character '${NAME}' passed: length alone decided. The negative
  // lookahead right after the opening quote refuses the match when the WHOLE
  // value, up to the quote that opened it, is exactly one of three shapes:
  //   ${IDENT}           a shell or compose variable; IDENT is a letter or _
  //                      followed by letters, digits and _
  //   ${{ a.b }}         a GitHub Actions expression over a dotted path of such
  //                      identifiers, inner spaces optional
  //   your-key-here      letter segments joined by - or _, no digit, one whole
  //                      segment being "your" (sk-proj-your-key-here included)
  // Anything more is treated as a value: a default (${X:-lit}), a literal before
  // or after (lit${X}, ${X}lit, ${{ a.b }}lit), an expression holding a literal
  // (${{ a || 'lit' }}), angle brackets, a digit. A refused position does not
  // end the search - the regex is tried at every later position, so a real
  // assignment after a placeholder on the same line still hits - and the token
  // patterns above still scan inside placeholder text, so a real sk- body under
  // a "your" name is still caught.
  //
  // What is detected: 8 or more characters, then a closing quote, read two ways
  // and either one is enough. The old rule, (?=[^"']{8,}["']), lets a quote of
  // either kind end the value, so it missed "it's-a-long-real-secret" (issue
  // #191). The added rule runs the value to the SAME quote that opened it (a
  // backslash escapes one character), which catches that shape. The old rule is
  // kept beside it rather than replaced, so every line it flagged is still a hit,
  // among them a value closed by the other quote with no matching quote after.
  // The rest of the match, to the same quote, only decides what mask() hides:
  // the tail after an apostrophe is never printed (#178).
  {
    name: "secret-assignment",
    // The key names gained secret_key and secret_access_key (issue 325, ledger
    // F4: SECRET_KEY and aws_secret_access_key were missed); the old names are
    // all still here.
    re: /((?:password|passwd|pwd|secret(?:[_-]?(?:access[_-]?)?key)?|token|api[_-]?key)["']?\s*[:=]\s*(["']))(?!(?:\$\{[a-z_]\w*\}|\$\{\{\s*[a-z_]\w*(?:\.[a-z_]\w*)*\s*\}\}|(?:[a-z]+[-_])*your(?:[-_][a-z]+)*)\2)(?=[^"']{8,}["']|(?:\\[\s\S]|(?!\2)[^\\]){8,}\2)(?:\\[\s\S]|(?!\2)[^\\])*(\2?)/i,
    // What mask() hides of a match: the value only. Group 1 is the key through
    // the opening quote and group 3 the closing quote (empty when the line ends
    // first), so the key, the operator and both quotes stay readable.
    hide: (m) => [m.index + m[1].length, m.index + m[0].length - m[3].length],
    // A quoted value followed by + is a piece of a joined string, not a whole
    // secret (issue 325: `const token = 'tk-selftest-' + ...` blocked the v8.1.1
    // push). Judged per match, so a real value later on the same line still hits.
    skipMatch: (line, m) => m[3] !== "" && /^\s*\+/.test(line.slice(m.index + m[0].length)),
  },
  // A secret written without quotes (issue 325, ledger F4), read only in
  // env-style files, where KEY=value is how a secret is written: .env files,
  // .ini, .properties, .cfg, .conf and shell files, and since the review of
  // issue 325 YAML files (key: value, or - KEY=value in a compose list) and
  // .npmrc. The name must hold a secret word, and the value needs a digit (the
  // netrc rule's test for a real value), is not a variable ($X) and is not a
  // "your-..." placeholder. A name whose last part is Name, Ref, Path, File,
  // Id, Dir or Url points at a secret rather than holding one (secretName:
  // tls-secret-2024, DB_PASSWORD_FILE=/run/secrets/db2), so it is skipped; the
  // part starts after _, - or . or at a capital, so BOT_TOKEN_PAID still counts.
  {
    name: "unquoted-secret",
    skipMatch: (line, m) => /[_.-](?:name|ref|path|file|id|dir|url)\s*[=:]\s*$/i.test(m[1]) || /[a-z0-9](?:Name|Ref|Path|File|Id|Dir|Url)\s*[=:]\s*$/.test(m[1]),
    re: /^\s*(?:-\s+)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_]*\s*[=:]\s*)(?!["'$])(?!(?:[a-z]+[-_])*your(?:[-_][a-z]+)*(?:\s|$))(?=[^\s#;]*\d)([^\s#;"']{8,})/i,
    onlyFile: (file) => ENV_STYLE_FILE.test(file),
    hide: (m) => [m.index + m[0].length - m[2].length, m.index + m[0].length],
  },
];

// Global twins of the patterns above, DERIVED from PATTERNS with .map(), so a new
// pattern is masked automatically and there is no second list to keep in sync.
// Used only for masking: a non-global regex finds one occurrence, which would
// leave a second secret on the same line readable in the report. Each twin
// carries its pattern's hide rule, if it has one.
// The files the unquoted-secret pattern reads.
const ENV_STYLE_FILE = /(?:^|\/)\.env(?:\.[^/]+)?$|\.(?:ini|properties|cfg|conf|env|sh|bash|zsh|yml|yaml)$|(?:^|\/)\.(?:bashrc|zshrc|profile|bash_profile|npmrc)$/;

// Whether a pattern hits a text, through its skipMatch when it has one: each
// match is judged on its own, so a skipped one does not hide a later one.
function patternHits(p, text) {
  if (!p.skipMatch) return p.re.test(text);
  if (!p.global) p.global = new RegExp(p.re.source, p.re.flags.includes("g") ? p.re.flags : p.re.flags + "g");
  p.global.lastIndex = 0;
  let m;
  while ((m = p.global.exec(text)) !== null) {
    if (!p.skipMatch(text, m)) return true;
    if (m[0] === "") p.global.lastIndex++;
  }
  return false;
}

const MASK_PATTERNS = PATTERNS.map((p) => ({
  re: new RegExp(p.re.source, p.re.flags.includes("g") ? p.re.flags : p.re.flags + "g"),
  hide: p.hide,
}));

// Run git with an argument ARRAY (never a shell string). core.quotePath=false
// keeps non-ASCII paths unescaped; paths containing a quote, backslash, or
// control character are still C-quoted and are decoded by unquotePath below.
// Returns stdout, or null on any failure - callers decide whether null is
// benign or fatal. A blob's raw bytes are read by readBlobHead below, which
// caps the read; this helper reads text in full.
function git(args) {
  try {
    return execProgram("git", ["-c", "core.quotePath=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

function fail(msg) {
  process.stderr.write("pre-push-check: " + msg + "\n");
  process.stderr.write("pre-push-check: falling back - run the M11 prose checks; do not push unchecked.\n");
  process.exit(2);
}

// Decode a path git wrapped in double quotes with C-style escapes. Returns the
// real path, the input unchanged when it was not quoted, or null when the
// quoted form cannot be decoded - callers treat null as unscannable (a hit),
// never as "nothing to see here".
function unquotePath(p) {
  if (!p.startsWith('"')) return p;
  if (p.length < 2 || !p.endsWith('"')) return null;
  const body = p.slice(1, -1);
  const SIMPLE = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
  const bytes = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "\\") {
      bytes.push(...Buffer.from(body[i], "utf8"));
      continue;
    }
    const esc = body[++i];
    if (esc === undefined) return null;
    if (esc >= "0" && esc <= "7") {
      const oct = body.slice(i, i + 3);
      if (!/^[0-7]{3}$/.test(oct)) return null;
      bytes.push(parseInt(oct, 8));
      i += 2;
    } else if (Object.prototype.hasOwnProperty.call(SIMPLE, esc)) {
      bytes.push(SIMPLE[esc]);
    } else {
      return null;
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

// Split a "diff --git a/P b/P" header into its two raw sides plus the decoded
// path. P appears twice, so the split point is the MIDDLE of the text rather
// than a space: a path may contain spaces, and "a and b.pfx" is a legal name
// that also defeats splitting the binary notice below on " and ". Returns null
// when the halves do not decode to the same path - diff-tree without -M never
// reports a rename, so that is a parse failure, and the caller reports it
// rather than guessing (holistic review, R20).
function headerSides(rest) {
  if (rest.length % 2 === 0) return null; // "X X" is always odd in length
  const mid = (rest.length - 1) / 2;
  if (rest[mid] !== " ") return null;
  const sides = { a: rest.slice(0, mid), b: rest.slice(mid + 1) };
  const a = unquotePath(sides.a);
  const b = unquotePath(sides.b);
  if (a === null || b === null) return null;
  if (!a.startsWith("a/") || !b.startsWith("b/") || a.slice(2) !== b.slice(2)) return null;
  sides.path = b.slice(2);
  return sides;
}

// Is this repo path named like a secret container? Basename first (id_rsa has
// no extension), then extension, both case-insensitive so Client.PFX counts.
function isSecretContainer(repoPath) {
  const basename = repoPath.split("/").pop().toLowerCase();
  if (SECRET_CONTAINER_BASENAMES.includes(basename)) return true;
  const dot = basename.lastIndexOf(".");
  return dot !== -1 && SECRET_CONTAINER_EXTENSIONS.includes(basename.slice(dot));
}

// Is this repo path named like a container of arbitrary bytes (issue #200)?
// Returns the reason to print, or null when the name is on the silent side of
// the line. Called only for a binary that isSecretContainer() did not claim, so
// id_rsa keeps its own, more specific message - and so that no exemption here
// can ever silence a secret container. The named exemptions come first, ahead
// of BOTH rules (Thumbs.db would otherwise hit .db, .DS_Store the no-extension
// rule), and are checked against the basename as spelled (an exemption should
// be as narrow as it can be); the extension is compared lowercased, like the
// list above, with a database-sibling suffix dropped first.
function byteContainerReason(repoPath) {
  const basename = repoPath.split("/").pop();
  if (EXEMPT_BINARY_BASENAMES.includes(basename)) return null;
  if (basename.indexOf(".", 1) === -1) {
    // No dot after the first character: "credentials", ".secrets".
    return "binary with no extension; cannot be scanned";
  }
  const ext = basename.slice(basename.lastIndexOf(".")).toLowerCase().replace(DATABASE_SIBLING_SUFFIX, "");
  if (BYTE_CONTAINER_EXTENSIONS.includes(ext)) return "binary archive or database; cannot be scanned";
  return null;
}

// Git's own binary test (buffer_is_binary in xdiff-interface.c): a NUL byte in
// the first 8000 bytes means binary. Reused rather than reinvented, so "really
// binary" here means exactly what it means to git when no attribute interferes.
// UTF-16 text is full of NULs and counts as binary under this test, as it does
// for git itself; that limit is inherited, not introduced.
const FIRST_BYTES_FOR_BINARY_TEST = 8000;

// Read only the head of a blob, as raw bytes. The binary test above needs the
// first 8000 bytes and nothing more, and a media file can be far larger than
// git()'s 64 MB buffer (GitHub takes files up to 100 MB), so reading it in full
// turned every large image or video into an unscannable hit that blocked the
// push (v7.4.1 review, R2). maxBuffer is the cap: when the blob is longer, Node
// stops git and hands back the bytes read so far with error code ENOBUFS, and
// that truncated head is exactly what the test wants. Any other failure (a
// missing object, a killed git) returns null, which the caller reports rather
// than skips.
function readBlobHead(sha, repoPath) {
  const r = spawnProgram("git", ["-c", "core.quotePath=false", "cat-file", "blob", sha + ":" + repoPath], {
    encoding: "buffer",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: FIRST_BYTES_FOR_BINARY_TEST,
  });
  const head = r.stdout ? r.stdout.subarray(0, FIRST_BYTES_FOR_BINARY_TEST) : null;
  if (r.error && r.error.code === "ENOBUFS" && head && head.length === FIRST_BYTES_FOR_BINARY_TEST) return head;
  if (r.error || r.status !== 0) return null;
  return head;
}

// A binary notice for a name neither list claims: decide from the BYTES whether
// the file is really binary, and if it is text that .gitattributes forced
// binary, scan it (see the comment above SECRET_CONTAINER_EXTENSIONS). The blob
// read is the added side, <sha>:<path>; the caller has already ruled out a
// deletion, so it exists. Every failure reports the file rather than skipping
// it. --literal-pathspecs stops a path holding * or [ from being read as a glob.
function scanForcedText(sha, repoPath, hits) {
  const short = sha.slice(0, 7);
  const blob = readBlobHead(sha, repoPath);
  if (blob === null) {
    hits.unscannable.push(repoPath + " @ " + short + " (binary; its contents could not be read to tell a true binary from a text file marked binary)");
    return;
  }
  if (blob.includes(0)) return; // a true binary: stays silent
  const patch = git(["--literal-pathspecs", "diff-tree", "-r", "-p", "--text", "--unified=0", "--no-color", "--root", "-m", sha, "--", repoPath]);
  if (patch === null) {
    hits.unscannable.push(repoPath + " @ " + short + " (text file marked binary by .gitattributes; cannot be line-scanned)");
    return;
  }
  scanPatch(patch, sha, hits, null);
}

// Does this path already exist at the range base? If so a push cannot leak it:
// it is already on the remote. Returns false when there is no base, so an
// unprovable case still blocks (fail closed).
function existsInBase(path, base) {
  if (base === null) return false;
  return git(["cat-file", "-e", base + ":" + path]) !== null;
}

// Mask EVERY secret on the line, not just the match that triggered the report:
// one line can carry two credentials, and a separate report line is emitted per
// matching pattern - so masking only the trigger republishes its neighbour.
//
// Every pattern reads the ORIGINAL line, the text the scan read, and marks the
// characters it hides; each marked run is then printed as **** (issue #178). A
// match keeps its first 4 characters unless its pattern has a hide rule
// (secret-assignment hides its whole value and nothing else). Rewriting the
// line one pattern at a time instead would let one rewrite change what the
// next pattern sees, so the mask could stop following the scan's own rule.
function mask(line) {
  const hidden = new Array(line.length).fill(false);
  for (const p of MASK_PATTERNS) {
    for (const m of line.matchAll(p.re)) {
      const [from, to] = p.hide ? p.hide(m) : [m.index + 4, m.index + m[0].length];
      for (let i = from; i < to; i++) hidden[i] = true;
    }
  }
  let out = "";
  for (let i = 0; i < line.length; i++) {
    if (!hidden[i]) out += line[i];
    else if (i === 0 || !hidden[i - 1]) out += "****";
  }
  return out.trim().slice(0, 200);
}

// --- Version guard helpers (issue #174) -------------------------------------
// Copies of the block below live in session-start.js and setup-project.js
// (scripts/setup/setup.sh copies this file alone into non-plugin installs). It
// keeps single quotes, unlike the rest of this file, so it stays byte-identical
// to the other two copies.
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

// The version of the plugin this copy runs from, or null for the source copy
// and every non-plugin install (no manifest one folder above the script).
function runningPluginVersion() {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(__dirname, "..", ".claude-plugin", "plugin.json"), "utf8"));
    return meta && typeof meta.version === "string" ? meta.version : null;
  } catch {
    return null;
  }
}

// --- 1. Which commits would a push publish? -------------------------------
// What a push publishes is what its DESTINATION lacks (issue #178). Before 7.2.0
// the script read no arguments and scanned @{u}..HEAD whatever the push named,
// so HEAD pushed to another branch (HEAD:develop, HEAD:main), to a second
// remote, or from a branch tracking a local branch published commits no scan
// had read. Now the push names its destinations and each one gets a base:
//   existing ref - the remote's own sha from git's ref line, or, for Claude's
//                  <remote> <branch> call, refs/remotes/<remote>/<branch>; the
//                  scan is <base>..HEAD. A remote sha this clone does not have
//                  cannot be ranged, so it exits 2 (fetch first) rather than
//                  being guessed at as a new ref.
//   new ref      - a branch the remote does not have yet, or a tag (Claude's
//                  call makes no network request to look one up): everything
//                  since HEAD forked from the remote's default branch, found as
//                  refs/remotes/<remote>/HEAD, else main, else master. That
//                  HEAD ref exists after a clone but NOT after a hand-added
//                  remote, which is why the names are probed too. With none of
//                  them, all of HEAD's history.
//   deleted ref  - publishes nothing, so nothing is scanned for it.
// The commit lists are merged and each commit is scanned once. Every pushed ref
// must be HEAD, because the build check and the version guard below read HEAD.
// Two costs are accepted: commits already on another branch of the remote are
// scanned again, and a new ref on a remote with no default branch scans all
// history.
//
// With no arguments HEAD's upstream (@{u}) is the destination, as before, but
// only when it is a remote-tracking ref (refs/remotes/...). A branch tracking a
// LOCAL branch resolved @{u} to that branch, so the unpushed commits behind it
// were never scanned; it now takes the new-ref rule against origin.
const ZERO_OID = /^0+$/;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function usage(msg) {
  fail(msg + " Usage: pre-push-check.js <remote> <branch-or-tag> | --remote <remote> (git's ref lines on stdin) | no arguments (HEAD's upstream).");
}

// The full sha of the commit a revision names, or null. Callers pass only a
// validated object id, HEAD, or a name under refs/, so nothing here can be
// read by git as an option.
function commitOf(rev) {
  const out = git(["rev-parse", "--verify", "-q", rev + "^{commit}"]);
  return out === null ? null : out.trim();
}

function checkRemote(remote) {
  if (remote === undefined || remote === "" || remote.startsWith("-")) usage("invalid remote " + JSON.stringify(remote) + ".");
  const remotes = git(["remote"]);
  if (remotes === null || !remotes.split("\n").includes(remote)) {
    fail("no remote named " + JSON.stringify(remote) + " in this repository (see `git remote`); a push to a URL cannot be checked.");
  }
}

// The base of a ref the remote does not have yet: the merge-base of HEAD with
// the remote's default branch, or null (all history) when there is none. The
// settings gate (issue #243) finds the default branch through this same lookup.
// Every candidate is a remote-tracking ref, never a local branch: a local main
// can hold commits nobody has pushed or reviewed, and a push of main itself
// would compare with its own tip and show nothing.
function newRefBase(remote) {
  const candidates = [];
  const remoteHead = git(["symbolic-ref", "-q", "refs/remotes/" + remote + "/HEAD"]);
  if (remoteHead !== null) candidates.push(remoteHead.trim());
  candidates.push("refs/remotes/" + remote + "/main", "refs/remotes/" + remote + "/master");
  for (const candidate of candidates) {
    const mergeBase = git(["merge-base", "HEAD", candidate]);
    if (mergeBase !== null) return { base: mergeBase.trim(), from: candidate };
  }
  return { base: null, from: null };
}

function newRef(label, remote, prefix) {
  const found = newRefBase(remote);
  const note = found.base === null
    ? prefix + "no remote base - full history"
    : prefix + "base " + found.base.slice(0, 7) + " from " + found.from;
  return { label, base: found.base, note };
}

// No arguments: HEAD's upstream, trusted only under refs/remotes/. The remote
// it names rides along for the settings gate (issue #243); the branch's own
// config says which remote that is, since a remote name may hold a slash.
function upstreamDestination() {
  const branch = git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (branch === null) {
    fail("detached HEAD - cannot determine what a push would publish.");
  }
  const upstream = git(["rev-parse", "--symbolic-full-name", "@{u}"]);
  const ref = upstream === null ? "" : upstream.trim();
  if (ref.startsWith("refs/remotes/")) {
    const base = commitOf(ref);
    const remote = git(["config", "--get", "branch." + branch.trim() + ".remote"]);
    if (base !== null) return { label: "upstream " + ref, base, note: "base " + base.slice(0, 7), remote: remote === null ? null : remote.trim() };
  }
  return Object.assign(newRef("origin, no remote upstream", "origin", ""), { remote: "origin" });
}

// <remote> <branch-or-tag>: the push sends HEAD there. A plain name only, so
// the check never has to guess what a full ref, a refspec or HEAD would mean.
function namedDestination(remote, name, head) {
  if (name.startsWith("-") || name.startsWith("refs/") || name === "HEAD" || git(["check-ref-format", "refs/heads/" + name]) === null) {
    usage("invalid destination " + JSON.stringify(name) + ": name a branch or tag, such as main or v1.2.0.");
  }
  const isTag = git(["rev-parse", "--verify", "-q", "refs/tags/" + name]) !== null;
  const tracking = commitOf("refs/remotes/" + remote + "/" + name);
  const isBranch = tracking !== null || git(["rev-parse", "--verify", "-q", "refs/heads/" + name]) !== null;
  if (isTag && isBranch) fail(JSON.stringify(name) + " names both a tag and a branch here, so what the push updates is unclear.");
  if (isTag) {
    const tagged = commitOf("refs/tags/" + name);
    if (tagged !== head) {
      fail("tag " + name + " is on " + (tagged === null ? "no commit" : tagged.slice(0, 12)) + ", not the checked-out commit " + head.slice(0, 12) + ": this check scans what HEAD adds, so check out the tagged commit and run it there.");
    }
    return newRef(remote + " refs/tags/" + name, remote, "new ref, ");
  }
  if (tracking !== null) return { label: remote + " refs/heads/" + name, base: tracking, note: "base " + tracking.slice(0, 7) };
  return newRef(remote + " refs/heads/" + name, remote, "new ref, ");
}

// --remote <remote>: git's pre-push lines on stdin, validated field by field
// before any of them reaches git.
function refLineDestinations(remote, head) {
  if (process.stdin.isTTY) usage("--remote expects git's pre-push ref lines on stdin.");
  let text;
  try {
    text = fs.readFileSync(0, "utf8");
  } catch {
    fail("could not read the ref lines on stdin.");
  }
  const destinations = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line === "") continue;
    const fields = line.split(" ");
    const [localRef, localSha, remoteRef, remoteSha] = fields;
    if (fields.length !== 4 || localRef === "" || localRef.startsWith("-") || !OBJECT_ID.test(localSha) || !OBJECT_ID.test(remoteSha)
      || !/^refs\/(?:heads|tags)\//.test(remoteRef) || git(["check-ref-format", remoteRef]) === null) {
      usage("invalid ref line " + JSON.stringify(line) + ": expected <local ref> <local sha> <remote ref under refs/heads/ or refs/tags/> <remote sha>.");
    }
    const label = remote + " " + remoteRef;
    if (ZERO_OID.test(localSha)) {
      destinations.push({ label, deleted: true, note: "deleted, nothing to scan" });
      continue;
    }
    if (commitOf(localSha) !== head) {
      fail(remoteRef + " would receive " + localSha.slice(0, 12) + ", which is not the checked-out commit " + head.slice(0, 12) + ": this check scans what HEAD adds, so check that commit out and push from it.");
    }
    if (ZERO_OID.test(remoteSha)) {
      destinations.push(newRef(label, remote, "new ref, "));
      continue;
    }
    const base = commitOf(remoteSha);
    if (base === null) {
      fail(remote + " has " + remoteRef + " at " + remoteSha.slice(0, 12) + ", a commit this clone does not have, so what the push adds cannot be worked out. Fetch first (git fetch " + remote + "), then push again.");
    }
    destinations.push({ label, base, note: "base " + base.slice(0, 7) });
  }
  return destinations;
}

// The commits the destination's branches and tags point at, from git
// ls-remote, as { all, heads } (heads: each branch's { name, sha }), or null
// when it cannot be read. GIT_TERMINAL_PROMPT=0 keeps a remote that wants a
// password from waiting on a terminal.
function destinationCommits(remote) {
  const r = spawnProgram("git", ["-c", "core.quotePath=false", "ls-remote", "--heads", "--tags", remote], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 30000,
    maxBuffer: 64 * 1024 * 1024,
    env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: "0" }),
  });
  if (r.error || r.status !== 0) return null;
  const rows = r.stdout.split("\n").map((l) => l.split("\t")).filter((x) => OBJECT_ID.test(x[0]));
  return {
    all: [...new Set(rows.map((x) => x[0]))],
    heads: rows.filter((x) => /^refs\/heads\//.test(x[1] || "")).map((x) => ({ name: x[1].slice("refs/heads/".length), sha: x[0] })),
  };
}

// Whether the destination holds a commit: one of its refs is that commit, or
// a commit this clone has whose history holds it.
function destinationHolds(base, held) {
  if (held.includes(base)) return true;
  for (const s of held) {
    const c = commitOf(s);
    if (c !== null && git(["merge-base", "--is-ancestor", base, c]) !== null) return true;
  }
  return false;
}

// Resolve the destinations the arguments name, then the merged commit list.
// `summary` is the stderr line's description of what was checked, and `remote`
// the remote the push goes to, which the settings gate reads (issue #243).
function outgoingCommits(argv) {
  let destinations;
  let remote = null;
  if (argv.length === 0) {
    destinations = [upstreamDestination()];
  } else if (argv[0] === "--remote" || argv.length === 2) {
    if (argv.length !== 2) usage("--remote takes one remote name.");
    remote = argv[0] === "--remote" ? argv[1] : argv[0];
    checkRemote(remote);
  } else {
    usage("expected no arguments, two, or --remote with one.");
  }
  let head = null;
  if (remote !== null) {
    head = commitOf("HEAD");
    if (head === null) fail("no commit at HEAD - nothing a push could publish.");
    destinations = argv[0] === "--remote" ? refLineDestinations(remote, head) : [namedDestination(remote, argv[1], head)];
  }
  const range = destinations.filter((d) => !d.deleted);
  // A base is used only when the destination holds it (issue 325, ledger F1).
  // A remote re-pointed at another repository keeps the old one's tracking
  // refs, and a new ref's base came from them, so the whole history went out
  // unscanned. The destination says what it holds through one git ls-remote
  // (the push needs the network anyway); when that read fails, or the
  // destination holds no commit that holds the base, every commit is scanned.
  const remoteName = remote !== null ? remote : (destinations[0] && destinations[0].remote) || null;
  if (remoteName !== null && range.some((d) => d.base !== null)) {
    const held = destinationCommits(remoteName);
    for (const d of range) {
      if (d.base === null) continue;
      if (held === null) {
        d.note = "the destination could not be read (git ls-remote " + remoteName + " failed), so full history";
        d.base = null;
      } else if (!destinationHolds(d.base, held.all)) {
        // A branch tip this clone has not fetched may well hold the base: the
        // destination moved ahead since the last fetch (review of issue 325).
        // Whether it holds the base cannot be worked out without it, and a
        // full-history scan would report what was pushed long ago, so this
        // asks for a fetch, as a pushed branch that moved ahead already does.
        // Only a branch this clone tracks counts: a fetch brings it, while one
        // it does not track (a single-branch clone) would ask for ever.
        const tracked = new Set((git(["for-each-ref", "--format=%(refname)", "refs/remotes/" + remoteName + "/"]) || "").split("\n").filter(Boolean));
        const unknown = held.heads.filter((h) => tracked.has("refs/remotes/" + remoteName + "/" + h.name) && commitOf(h.sha) === null);
        if (unknown.length) {
          fail(remoteName + " has " + (unknown.length === 1 ? unknown[0].name + " at " + unknown[0].sha.slice(0, 12) + ", a commit" : unknown.length + " branches at commits") + " this clone does not have, so whether it holds base " + d.base.slice(0, 7) + " cannot be worked out. Fetch first (git fetch " + remoteName + "), then push again.");
        }
        d.note = "the destination does not hold base " + d.base.slice(0, 7) + " - full history";
        d.base = null;
      }
    }
  }
  const commits = [];
  const seen = new Set();
  for (const d of range) {
    const out = git(["rev-list", d.base === null ? "HEAD" : d.base + "..HEAD"]);
    if (out === null) fail("git rev-list failed - cannot enumerate outgoing commits.");
    for (const sha of out.split("\n").filter(Boolean)) {
      if (!seen.has(sha)) {
        seen.add(sha);
        commits.push(sha);
      }
    }
  }
  const summary = destinations.length === 0
    ? remote + " (no refs pushed)"
    : destinations.map((d) => d.label + " (" + d.note + ")").join(", ");
  return { commits, destinations: range, summary, remote: argv.length === 0 ? destinations[0].remote : remote };
}

// --- 2. Scan one commit ---------------------------------------------------
// diff-tree flags: -r recurse, -p patch, --unified=0 exact hit lines, --root
// so the very first commit of a repo diffs against the empty tree, -m so a
// merge commit shows real per-parent patches (an "evil merge" can introduce a
// secret no parent had; the cost is a possible duplicate report, accepted).
function scanCommit(sha, hits) {
  const patch = git(["diff-tree", "-r", "-p", "--unified=0", "--no-color", "--root", "-m", sha]);
  if (patch === null) fail("git diff-tree failed on commit " + sha + ".");
  const short = sha.slice(0, 7);
  scanPatch(patch, sha, hits, new Set());

  // The commit's message is pushed too, and was never scanned (issue 325,
  // ledger F4). Every pattern that is not tied to a kind of file reads it.
  const message = git(["log", "-1", "--format=%B", sha]);
  if (message === null) fail("git log failed on commit " + sha + ".");
  for (const text of message.split("\n")) {
    for (const p of PATTERNS) {
      if (p.onlyFile || p.skipFile) continue;
      if (patternHits(p, text)) hits.secrets.push("[" + p.name + "] commit message @ " + short + ": " + mask(text));
    }
  }

  // File-level checks ride on the same commit walk. -z keeps paths raw and
  // NUL-separated, so nothing here needs unquoting.
  const names = git(["diff-tree", "-r", "--name-only", "--no-commit-id", "--root", "-m", "-z", sha]);
  if (names === null) fail("git diff-tree --name-only failed on commit " + sha + ".");
  for (const f of new Set(names.split("\0").filter(Boolean))) {
    const basename = f.split("/").pop();
    if (NEVER_PUSH_PATHS.includes(f) || NEVER_PUSH_BASENAMES.includes(basename) || (ENV_VARIANT.test(basename) && !ENV_SHARED.test(basename))) {
      hits.neverPushRaw.push({ path: f, short: short });
    }
    if (f === SETTINGS_PATH) hits.settingsCommits.add(short);
  }
}

// The patch parser, shared by two callers so there is ONE scanner: scanCommit
// hands it the commit's whole patch, and scanForcedText hands it the --text
// patch of a single file that .gitattributes had hidden behind a binary notice.
// `rescanned` tells the two apart. From scanCommit it is a Set of the paths
// already handed to scanForcedText for this commit (-m prints one section per
// parent of a merge, and the --text diff covers every parent at once, so one
// rescan per path is enough). From scanForcedText it is null: that patch was
// made with --text, so a binary notice inside it should be impossible, and one
// that appears anyway is reported instead of starting another rescan.
function scanPatch(patch, sha, hits, rescanned) {
  const short = sha.slice(0, 7);

  let file = null; // repo-relative path of the file the current hunk touches
  let newLine = 0; // line number in the NEW file, tracked from @@ headers
  let pending = 0; // added lines still expected in the current hunk
  let section = null; // the current "diff --git" header's sides, for binary notices

  for (const line of patch.split("\n")) {
    // A "diff --git" line always starts a new file section: use it to resync
    // in case a malformed hunk left a stale count behind.
    if (line.startsWith("diff --git ")) {
      pending = 0;
      file = null;
      section = headerSides(line.slice(11));
      continue;
    }

    if (pending > 0) {
      // Inside a hunk, every line is content - never structure. This is what
      // stops an added line reading "++ foo" from impersonating a header.
      if (line.startsWith("+")) {
        pending--;
        const added = line.slice(1);
        if (file !== null && !SELF_PATHS.includes(file)) {
          for (const p of PATTERNS) {
            // A pattern may exempt itself by FILE, not by content: see netrc-record
            // (issue #166). Content-based allow-listing is still refused - that is
            // what teaches the "push anyway" reflex - but a heuristic whose false
            // positives all land in one file type may decline that file type.
            if (p.skipFile && p.skipFile(file)) continue;
            if (p.onlyFile && !p.onlyFile(file)) continue;
            if (patternHits(p, added)) {
              hits.secrets.push("[" + p.name + "] " + file + " @ " + short + " line " + newLine + ": " + mask(added));
            }
          }
        }
        newLine++;
      }
      continue; // removed lines and "\ No newline" markers carry no new content
    }

    // Outside a hunk: headers, hunk starts, and the one-line binary notice.
    if (line.startsWith("+++ ")) {
      const raw = line.slice(4);
      if (raw === "/dev/null") {
        file = null; // deletion: nothing added to scan
        continue;
      }
      const decoded = unquotePath(raw);
      if (decoded === null || !decoded.startsWith("b/")) {
        // Unparseable path: report it rather than silently skipping the file.
        hits.unscannable.push(raw + " @ " + short + " (path could not be parsed)");
        file = null;
      } else {
        file = decoded.slice(2);
      }
      continue;
    }
    if (line.startsWith("Binary files ")) {
      // A binary section has this line instead of "+++" and hunks, so nothing
      // above ever sees it. The notice is matched EXACTLY against the header's
      // sides rather than split on " and ", which a path can contain; the three
      // shapes git prints are add, modify and delete. Anything else is a parse
      // failure and is reported, never skipped (holistic review, R20).
      const notice = line.slice(13);
      if (rescanned === null) {
        hits.unscannable.push(notice + " @ " + short + " (still binary under --text; cannot be line-scanned)");
        continue;
      }
      if (section === null) {
        hits.unscannable.push(notice + " @ " + short + " (binary; path could not be parsed)");
        continue;
      }
      const added = notice === "/dev/null and " + section.b + " differ";
      const modified = notice === section.a + " and " + section.b + " differ";
      const deleted = notice === section.a + " and /dev/null differ";
      if (!added && !modified && !deleted) {
        hits.unscannable.push(notice + " @ " + short + " (binary; path could not be parsed)");
      } else if (!deleted && isSecretContainer(section.path)) {
        // Deleting a binary publishes nothing new. Adding or changing one that
        // is named like key material cannot be read here, so the human must.
        hits.unscannable.push(section.path + " @ " + short + " (binary secret container; cannot be scanned)");
      } else if (!deleted) {
        // Same reasoning, second part of the line (issue #200): an archive, a
        // database, or a binary with no extension could hold anything. Media
        // names return null here and stay silent.
        const reason = byteContainerReason(section.path);
        if (reason !== null) {
          hits.unscannable.push(section.path + " @ " + short + " (" + reason + ")");
        } else if (!rescanned.has(section.path)) {
          // A name neither list claims. Usually media, which stays silent - but
          // it may be a text file that .gitattributes marked -diff or binary,
          // which no pattern has read yet. The bytes decide, not the name.
          rescanned.add(section.path);
          scanForcedText(sha, section.path, hits);
        }
      }
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      newLine = parseInt(hunk[1], 10);
      pending = hunk[2] === undefined ? 1 : parseInt(hunk[2], 10);
    }
  }
}

// --- Main -----------------------------------------------------------------
// Name the version that ran first, on stderr, so it shows on every outcome
// (clean, hit, or could-not-check) without breaking the silent-stdout contract.
const RUNNING_VERSION = runningPluginVersion();
if (RUNNING_VERSION !== null) process.stderr.write("tk pre-push check " + RUNNING_VERSION + "\n");

const { commits, destinations, summary, remote } = outgoingCommits(process.argv.slice(2));
// One stderr line naming what the scan covered, on every run that got this far
// (issue #178): a range is only trustworthy when a reader can see it.
function reportScanned() {
  process.stderr.write("pre-push-check: scanned " + commits.length + " commit" + (commits.length === 1 ? "" : "s") + " for " + summary + "\n");
  // --remote with no ref lines still passes (issue #190): git sends none for a
  // push that updates nothing. A caller that sent nothing by mistake passes the
  // same way, so the run says plainly that nothing was checked.
  if (destinations.length === 0 && summary.endsWith("(no refs pushed)")) {
    process.stderr.write("pre-push-check: warning: no ref lines arrived on stdin, so nothing was scanned. Git sends none when a push updates nothing; any other caller must pipe git's pre-push lines in.\n");
  }
}
if (commits.length === 0) {
  reportScanned();
  process.exit(0); // nothing outgoing, nothing to say on stdout
}

const hits = { secrets: [], neverPushRaw: [], neverPush: [], unscannable: [], settingsCommits: new Set(), settingsGate: null, buildStale: null, versionBehind: null };
for (const sha of commits) scanCommit(sha, hits);
reportScanned();

// Version guard (issue #174). The state file is read from the repository root
// the scan covers, falling back to the working folder outside a readable repo.
// No state file, no reference, or an unparseable version: no verdict, no block.
if (RUNNING_VERSION !== null) {
  const topLevel = git(["rev-parse", "--show-toplevel"]);
  const root = topLevel === null ? process.cwd() : topLevel.trim();
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(path.join(root, ".claude", ".toolkit-state.json"), "utf8"));
  } catch {
    state = null;
  }
  // Both sides validated: the report prints them, and only a version of the
  // fixed shape is ever printed (the same rule as session-start.js).
  const reference = referenceVersion(state);
  const running = validVersion(RUNNING_VERSION);
  if (reference !== null && running !== null && compareVersions(running, reference) === -1) {
    hits.versionBehind = { running: running, reference: reference };
  }
}

// Generated-plugin freshness (issue #167). Only the toolkit repository carries
// both the marketplace file and the maintainer generator; every downstream copy
// of this script sees neither and skips the check, so a downstream push never
// fails on a script it does not have.
//
// The check runs against the commit being pushed, not the working folder. The
// outgoing range always ends at HEAD, and build-plugin.js resolves its source
// and plugin/ from its own location, so running HEAD's copy of the generator
// inside HEAD's exported tree checks exactly what lands. Run in place, it read
// the working folder: an uncommitted edit blocked a clean push, and a stale
// plugin/ that was committed passed once the working copy had been rebuilt
// (review of the v7.0.0 release, R3).
const BUILD_CHECK_MARKER = ".claude-plugin/marketplace.json";
const BUILD_SCRIPT = "scripts/build-plugin.js";

// Write every file of HEAD's tree under dir, with no shell and no tar: one
// `git ls-tree` for the list, one `git cat-file --batch` for the contents.
// Returns false when git cannot supply the tree.
function exportHeadTree(dir) {
  const path = require("path");
  // Each start names its stdin, never as a pipe: a sandbox that blocks socket
  // pairs (Codex's, measured 2026-11-29) refuses a synchronous start whose
  // stdin is one. The list for cat-file is fed from a file.
  const ls = spawnProgram("git", ["ls-tree", "-r", "-z", "HEAD"], { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  if (ls.status !== 0) return false;
  const blobs = ls.stdout.toString("utf8").split("\0").filter(Boolean).map((entry) => {
    const tab = entry.indexOf("\t");
    const meta = entry.slice(0, tab).split(" ");
    return { type: meta[1], sha: meta[2], name: entry.slice(tab + 1) };
  }).filter((e) => e.type === "blob");
  const feed = fs.mkdtempSync(path.join(require("os").tmpdir(), "pre-push-stdin-"));
  let cat;
  try {
    fs.writeFileSync(path.join(feed, "shas"), blobs.map((e) => e.sha).join("\n") + "\n");
    const fd = fs.openSync(path.join(feed, "shas"), "r");
    try {
      cat = spawnProgram("git", ["cat-file", "--batch"], { maxBuffer: 1024 * 1024 * 1024, stdio: [fd, "pipe", "pipe"] });
    } finally {
      fs.closeSync(fd);
    }
  } finally {
    fs.rmSync(feed, { recursive: true, force: true });
  }
  if (cat.status !== 0) return false;
  const buf = cat.stdout;
  let offset = 0;
  for (const e of blobs) {
    const newline = buf.indexOf(10, offset);
    if (newline === -1) return false;
    const size = parseInt(buf.slice(offset, newline).toString("utf8").split(" ")[2], 10);
    if (!Number.isFinite(size)) return false;
    const start = newline + 1;
    const abs = path.join(dir, e.name);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf.slice(start, start + size));
    offset = start + size + 1;
  }
  return true;
}

function buildCheckAtHead() {
  const os = require("os");
  const path = require("path");
  const { spawnSync } = require("child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pre-push-build-"));
  let exported = false;
  let result = null;
  try {
    exported = exportHeadTree(dir);
    const script = path.join(dir, BUILD_SCRIPT);
    if (exported && fs.existsSync(script)) {
      // The child's output is captured in files, never pipes: in a sandbox that
      // blocks socket pairs, what a Node child prints to a pipe never arrives.
      const cap = fs.mkdtempSync(path.join(os.tmpdir(), "pre-push-capture-"));
      let r;
      let printed = "";
      try {
        const out = fs.openSync(path.join(cap, "out"), "w");
        const err = fs.openSync(path.join(cap, "err"), "w");
        try {
          r = spawnSync(process.execPath, [script, "--check", "--quiet"], { cwd: dir, stdio: ["ignore", out, err] });
        } finally {
          fs.closeSync(out);
          fs.closeSync(err);
        }
        printed = (fs.readFileSync(path.join(cap, "err"), "utf8") || fs.readFileSync(path.join(cap, "out"), "utf8")).trim();
      } finally {
        fs.rmSync(cap, { recursive: true, force: true });
      }
      if (r.status !== 0) result = printed || "build-plugin --check failed with status " + r.status;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (!exported) fail("could not export the pushed commit's tree for the generated-plugin check.");
  return result;
}

if (fs.existsSync(BUILD_CHECK_MARKER) && fs.existsSync(BUILD_SCRIPT)) {
  hits.buildStale = buildCheckAtHead();
}

// Keep only never-push paths this push would actually publish for the first
// time; one base lookup per distinct path, after the walk rather than inside it.
// A path counts as published only when it exists at EVERY destination's base
// (issue #178): a .env already on origin/topic is still news to develop.
const publishedAlready = new Map();
for (const candidate of hits.neverPushRaw) {
  if (!publishedAlready.has(candidate.path)) {
    publishedAlready.set(candidate.path, destinations.every((d) => existsInBase(candidate.path, d.base)));
  }
  if (!publishedAlready.get(candidate.path)) {
    hits.neverPush.push(candidate.path + " @ " + candidate.short);
  }
}

// Settings changes the default branch already has (issue #243). A branch that
// merges main and is pushed carries main's commits in its outgoing range, so a
// settings change reviewed when it landed on main blocked the push of a branch
// that never made it, and every such false block makes "push anyway" more
// automatic for the real one. Skipping commits that main already holds cannot
// fix it: the merge commit is not on main, and diffed against its first parent
// (-m above) it shows main's change. So the gate compares content instead: the
// settings file from HEAD's merge base with the remote's default branch to HEAD,
// which after a merge of that branch is exactly what the branch adds. Empty
// means every settings change in the push is already there: not a hit.
//
// Every doubt blocks. No remote to ask, no default branch, more than one merge
// base (git would pick one, and which one decides whether main's change shows),
// or git failing: null, and the per-base report below runs as before. A
// remote-tracking default branch older than what the branch merged moves the
// merge base back, so the newer change shows and blocks.
function settingsGate(pushRemote) {
  if (pushRemote === null) return null;
  const found = newRefBase(pushRemote);
  if (found.base === null) return null;
  const bases = git(["merge-base", "--all", "HEAD", found.from]);
  if (bases === null || bases.trim().split("\n").length !== 1) return null;
  const diff = git(["diff", "--no-color", found.base, "HEAD", "--", SETTINGS_PATH]);
  if (diff === null) return null;
  return { from: found.from, diff: diff };
}

if (hits.settingsCommits.size > 0) {
  const gate = settingsGate(remote);
  if (gate !== null && gate.diff.trim() === "") hits.settingsCommits.clear();
  else hits.settingsGate = gate;
}

const clean =
  hits.secrets.length === 0 &&
  hits.neverPush.length === 0 &&
  hits.unscannable.length === 0 &&
  hits.settingsCommits.size === 0 &&
  hits.buildStale === null &&
  hits.versionBehind === null;
if (clean) process.exit(0); // silent when clean, by contract

const out = [];
out.push("PRE-PUSH TRIPWIRE HIT - push blocked (M11)");
out.push("");
if (hits.secrets.length > 0) {
  out.push("Possible secrets in outgoing commits (matched value masked):");
  for (const s of hits.secrets) out.push("  " + s);
  out.push("");
}
if (hits.neverPush.length > 0) {
  out.push("Never-push files in outgoing commits:");
  for (const s of hits.neverPush) out.push("  " + s);
  out.push("");
}
if (hits.unscannable.length > 0) {
  out.push("Files this scanner could not read - NOT scanned, check them by hand:");
  for (const s of hits.unscannable) out.push("  " + s);
  out.push("");
}
if (hits.settingsCommits.size > 0 && hits.settingsGate !== null) {
  // The gate ran (issue #243): what the branch adds over the default branch,
  // which is the change to approve. Hunks the default branch already has stay out.
  out.push("Shared settings file (" + SETTINGS_PATH + ") changes in this push:");
  out.push("  What this push adds over " + hits.settingsGate.from.replace(/^refs\/remotes\//, "") + ", the remote's default branch:");
  out.push(hits.settingsGate.diff.trimEnd());
  out.push("");
} else if (hits.settingsCommits.size > 0) {
  out.push("Shared settings file (" + SETTINGS_PATH + ") changes in this push:");
  // The gate could not run. One diff per distinct base, each against what that
  // destination has (issue #178). With a single base the output is what it always was.
  const byBase = new Map();
  for (const d of destinations) {
    const key = d.base === null ? "" : d.base;
    if (!byBase.has(key)) byBase.set(key, []);
    byBase.get(key).push(d.label);
  }
  for (const [key, labels] of byBase) {
    if (byBase.size > 1) out.push("  For " + labels.join(", ") + (key === "" ? " (no remote base):" : " (base " + key.slice(0, 7) + "):"));
    const diffArgs = key === ""
      ? ["show", "HEAD", "--no-color", "--", SETTINGS_PATH]
      : ["diff", "--no-color", key + "..HEAD", "--", SETTINGS_PATH];
    const diff = git(diffArgs);
    if (diff !== null && diff.trim() !== "") out.push(diff.trimEnd());
    else if (byBase.size > 1 && diff !== null) out.push("  (no change against this base)");
    else out.push("  (touched in: " + [...hits.settingsCommits].join(", ") + ")");
  }
  out.push("");
}
if (hits.buildStale !== null) {
  out.push("Generated plugin/ is stale against .claude/ in the commit being pushed (run: node scripts/build-plugin.js, then commit):");
  for (const line of hits.buildStale.split("\n")) out.push("  " + line);
  out.push("");
}
if (hits.versionBehind !== null) {
  out.push("Toolkit plugin is older than this project's recorded version (issue #174):");
  out.push("  This check ran as tk " + hits.versionBehind.running + ", but .claude/.toolkit-state.json records toolkit " + hits.versionBehind.reference + ".");
  out.push("  An older plugin scans with older checks than this project was set up or audited with.");
  out.push("  Fix: " + PLUGIN_UPDATE_STEPS + ", then push again.");
  out.push("  If the newer version is already installed, opening a session in this project makes it the one running.");
  out.push("");
}
out.push("Commits scanned: " + commits.length + (destinations.some((d) => d.base === null) ? " (no remote base - full history)" : ""));
// Silent when clean, by contract: an empty report writes nothing, not a bare
// newline, so a caller capturing stdout sees exactly what the report holds.
if (out.length) process.stdout.write(out.join("\n") + "\n");
process.exit(1);
