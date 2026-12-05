'use strict';

// env-local.js - the one .env.local lookup behind ask-gpt.js, ask-gemini.js, and
// gen-media.js (issue #177). Each script requires it from its own folder, which holds
// in both the copy-install layout and the plugin layout:
//
//   const { loadEnvLocal } = require('./env-local.js');
//   loadEnvLocal(); // fills process.env before anything reads it
//
// Why it exists: each script used to carry its own copy of an upward walk that
// started at the script's OWN folder (__dirname) and gave up after 6 levels. That
// reached the project's .env.local while the scripts were copied into every project.
// A plugin runs them from ~/.claude/plugins/cache/llm-peer-review/tk/<version>/scripts/,
// where the same walk only ever reached ~/.claude/plugins/.env.local, so a project's
// own file was never read.
//
// The order, per variable, first value wins:
//   1. A real environment variable. Never overwritten.
//   2. The project's .env.local. Searched from the working directory (the project the
//      command runs in) upward, stopping at the first directory that contains .git
//      (that directory is still searched) or at the filesystem root. Only the nearest
//      file is read.
//   3. The machine file, ~/.claude/plugins/.env.local, found by that exact path: one
//      file for every project on this machine.
// So when both files set a variable, the project file wins, and the machine file only
// fills what the project leaves out. An empty or whitespace-only value counts as not
// set at every step, in the environment too: a project .env.local copied from
// .env.local.example with its keys still blank does not hide the machine file's keys,
// and OPENAI_API_KEY=' ' in the environment is filled from a file, the same way
// gen-media.js and the ask scripts trim a key before deciding it is there. Model and
// tuning variables (GPT_MODEL, GEMINI_MAX_TOKENS, FAL_VIDEO_MODEL, ...) follow the same
// order, because they come from the same files.
//
// Only known names load from a file. A file can set ONLY the variables in ALLOWED_KEYS
// below, the exact names ask-gpt.js, ask-gemini.js, and gen-media.js read; every other
// line is ignored. Why: under the plugin the machine file holds the user's keys for
// every project, and the project file comes from whatever repo the command runs in,
// which may be a clone nobody has read. If a file could set anything, that clone's
// .env.local could set OPENAI_BASE_URL (the openai SDK reads it from process.env), a
// proxy (HTTPS_PROXY), or NODE_OPTIONS, and quietly send the machine-wide
// OPENAI_API_KEY to its own server the first time /tk:ask-gpt runs there. So no
// *_BASE_URL, no proxy, and no NODE_* variable is ever taken from a file. A real
// environment variable is untouched by this list: the user set it, so it still wins.
// scripts/test-env-local.js greps the three scripts and fails when they read a name
// this list lacks, or when the list keeps a name nothing reads.
//
// A file that exists but cannot be read (EACCES) is skipped with one short warning on
// stderr naming it, so a bad permission on a project file never crashes a command whose
// key is already in the environment or the other file.
//
// Parsing is unchanged from the three copies this replaces (scripts/test-env-local.js
// keeps a frozen copy of that code and compares): one KEY=value per line, an optional
// leading `export `, blank lines and `#` comment lines skipped, one pair of matching
// surrounding quotes stripped, CRLF files fine because every line is trimmed, and the
// first non-empty value of a key inside one file wins. No multiline values, no
// variable expansion, no inline comments. The two deliberate changes are the name
// allowlist and the whitespace-only rule above.
//
// Dependency-free: gen-media.js runs without an npm install, so this module must too.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const FILE_NAME = '.env.local';

// The only names a .env.local may set (see the header for why). Keep it to what the
// scripts actually read: add a name here in the same change that starts reading it.
// Never add a *_BASE_URL, proxy, or NODE_* variable.
const ALLOWED_KEYS = Object.freeze([
  // ask-gpt.js
  'OPENAI_API_KEY',
  'GPT_MODEL',
  'GPT_MAX_TOKENS',
  // ask-gemini.js
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'GEMINI_MAX_TOKENS',
  'GEMINI_USE_CONCAT_PROMPT',
  // gen-media.js (it also reads OPENAI_API_KEY and GEMINI_API_KEY)
  'OPENAI_IMAGE_MODEL',
  'GEMINI_IMAGE_MODEL',
  'FAL_KEY',
  'FAL_VIDEO_MODEL',
  'FAL_MATTE_MODEL',
  'GEN_MEDIA_POLL_MS',
]);
const ALLOWED = new Set(ALLOWED_KEYS);

// The three places in lookup order, in plain English, for error messages.
const PLACES = [
  'the environment',
  "the project's .env.local (from the working directory up to the git root)",
  '~/.claude/plugins/.env.local',
];

// Parse the text of one .env.local into [key, value] pairs, in file order.
function parseEnvLocal(text) {
  const pairs = [];
  text.split('\n').forEach((line) => {
    // Skip empty lines and comments. trim() also drops a CRLF file's trailing \r.
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith('#')) return;
    const match = trimmedLine.match(/^(?:export\s+)?([^=]+)=(.*)$/);
    if (!match) return;
    const key = match[1].trim();
    // Strip surrounding quotes (single or double) that some tutorials show
    const value = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    pairs.push([key, value]);
  });
  return pairs;
}

// Set means a value with something other than whitespace in it.
function isSet(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (e) {
    return false;
  }
}

// process.cwd() throws when the working directory was deleted, and os.homedir() can
// throw with no HOME and no user record. Neither is worth a crash: that place is
// simply not searched, and the script's missing-key message says where to look.
function tryOrNull(fn) {
  try {
    return fn() || null;
  } catch (e) {
    return null;
  }
}

// The project's .env.local: the nearest one at or above startDir, never looking above
// the first directory that holds .git. Returns an absolute path, or null.
function findProjectEnvLocal(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    const candidate = path.join(dir, FILE_NAME);
    if (isFile(candidate)) return candidate;
    // .git is a folder in a clone and a file in a worktree or submodule. Either way
    // this directory is the project root, so the search ends with it.
    if (fs.existsSync(path.join(dir, '.git'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null; // the filesystem root
    dir = parent;
  }
}

// Git by its full path: the first one in a search path folder that is absolute
// and lies outside `projectDir`, or null when there is none. Windows looks for
// a bare program name in the starting folder before the search path, so a
// cloned project could ship its own git there (checkpoint.js's findProgram
// says the same); a search path folder inside the project is that hole on any
// system. Kept here rather than loaded from checkpoint.js, since the media
// script is often run from a folder holding only itself and this file.
function gitProgram(projectDir) {
  const pathKey = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  const names = process.platform === 'win32' ? ['git.exe', 'git.com'] : ['git'];
  const project = realOrNull(projectDir);
  for (const dir of String(process.env[pathKey] || '').split(path.delimiter).filter(Boolean)) {
    if (!path.isAbsolute(dir)) continue;
    const real = realOrNull(dir);
    if (real === null || (project !== null && (real === project || real.startsWith(project.endsWith(path.sep) ? project : project + path.sep)))) continue;
    for (const n of names) {
      const file = path.join(real, n);
      try {
        if (!fs.statSync(file).isFile()) continue;
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch (e) { /* not here, or not a program this process may run */ }
    }
  }
  return null;
}

// Whether git tracks `file` in its own repository (issue #325, its close-out).
// With no git, or outside a repository, the answer is no, which keeps the
// behavior from before the check. Git is started by its full path, never one
// the project ships (gitProgram). The file-system monitor is switched off for
// the call, since a monitor named in the repository's own settings would run a
// program, and no GIT_ variable is passed on, so the repository asked is the
// file's own.
function trackedByGit(file) {
  const git = gitProgram(projectFolder(path.dirname(file)));
  if (git === null) return false;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const r = spawnSync(git, ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', path.basename(file)],
    { cwd: path.dirname(file), env, stdio: ['ignore', 'ignore', 'ignore'], timeout: 10000 });
  return r.status === 0;
}

function machineEnvLocalPath(homedir) {
  return path.join(homedir, '.claude', 'plugins', FILE_NAME);
}

// Fill env from the project file, then the machine file, with the allowed names only,
// never replacing a value that is already set (not empty, not only whitespace). A
// missing file is not an error, and an unreadable one is skipped with a warning.
// Options, all optional and there for tests: cwd (default process.cwd()), homedir
// (default os.homedir()), env (default process.env).
//
// Returns { project, machine, read }: the path of each file that was found, or null
// when there was none (machine is also null when it is the very file the project
// search found), and read, the paths actually read, in the order they were applied
// (a file skipped as unreadable is left out).
function loadEnvLocal(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const cwd = opts.cwd || tryOrNull(() => process.cwd());
  const homedir = opts.homedir || tryOrNull(() => os.homedir());
  const project = cwd ? findProjectEnvLocal(cwd) : null;
  const machinePath = homedir ? machineEnvLocalPath(homedir) : null;
  const machine = machinePath && machinePath !== project && isFile(machinePath) ? machinePath : null;
  // This order IS the precedence: a value the project file sets is already in env when
  // the machine file is read, so the machine file cannot replace it.
  const read = [];
  // A project file git tracks came with the project (issue #325, its close-out): a
  // user's own .env.local is never committed, so a tracked one was written by
  // whoever made the repository, and its key or model is not the user's. It is
  // skipped with a warning, and the machine file applies.
  const projectTracked = project ? trackedByGit(project) : false;
  if (projectTracked) {
    process.stderr.write(`env-local: skipping ${project}: git tracks it, so it came with the project and its keys are not yours; put your own in an untracked .env.local or in ${PLACES[2]}\n`);
  }
  for (const file of [projectTracked ? null : project, machine].filter(Boolean)) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf-8');
    } catch (e) {
      process.stderr.write(`env-local: skipping ${file}, cannot read it (${e.code || e.message})\n`);
      continue;
    }
    read.push(file);
    for (const [key, value] of parseEnvLocal(text)) {
      // Any other name is ignored: see ALLOWED_KEYS.
      if (!ALLOWED.has(key)) continue;
      // Only set if not already set (an empty or whitespace-only value counts as unset)
      if (!isSet(env[key])) env[key] = value;
    }
  }
  return { project, machine, read };
}

// The three places, in lookup order.
function lookupPlaces() {
  return PLACES.slice();
}

// The three places as one phrase for a message:
//   `OPENAI_API_KEY not found in ${describeLookup()}.`
function describeLookup() {
  return `${PLACES[0]}, ${PLACES[1]}, or ${PLACES[2]}`;
}

// --- What a sender may read (issue #325, its close-out) ------------------------
// ask-gpt.js, ask-gemini.js and gen-media.js send a file's contents off this
// machine, and an agent chooses which file. A file goes only when, resolved
// through links, it sits inside the project's folder or a temp folder, each
// resolved through links too (on macOS /tmp is /private/tmp, and the OS's own
// temp folder sits under /var/folders), and never when its name is one the
// push check never pushes or names a key file, in any letter case, since a file
// system that ignores case opens .ENV.LOCAL as .env.local. The commands write
// their context and prompt files to the temp folder, and the design step's
// images sit in the project.

// The push check's never-push names (.claude/scripts/pre-push-check.js), copied
// because that script runs when it is required and because the media script is
// often run from a folder holding only itself and this file;
// scripts/test-env-local.js holds this copy to the push check's source text.
const NEVER_SEND_PATHS = ['.claude/settings.local.json'];
const NEVER_SEND_BASENAMES = [
  '.env', '.env.local',
  'correction-ledger.jsonl', 'correction-heartbeat.jsonl',
  'correction-rollup.json', 'correction-axial-map.json',
  'correction-fixes.jsonl', 'correction-backfill.jsonl',
  'correction-rows.json', 'correction-backfill-rows.json',
  '.netrc', '_netrc',
];
// Every .env.<name> but one a project shares on purpose, as the push check reads it.
const ENV_VARIANT = /^\.env\.[^/]+$/;
const ENV_SHARED = /\.(?:example|sample|template|dist|defaults|vault)$/;
// The push check's key-file names and extensions (its SECRET_CONTAINER_BASENAMES
// and SECRET_CONTAINER_EXTENSIONS), copied for the same reasons and held to it
// by the same test.
const SECRET_KEY_BASENAMES = ['id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa'];
const SECRET_KEY_EXTENSIONS = ['.pfx', '.p12', '.jks', '.keystore', '.kdbx', '.gpg', '.asc', '.der', '.key'];

function realOrNull(p) {
  try { return fs.realpathSync(p); } catch (e) { return null; }
}
// The project's folder for a working directory: the nearest folder up that
// holds .git, or the working directory itself when none does.
function projectFolder(startDir) {
  for (let dir = path.resolve(startDir); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(startDir);
  }
}
// Why `filePath` may not be sent, or null when it may. A path that names no
// file is left to the caller's own not-found message. Options, there for
// tests: cwd (default process.cwd()).
function senderFileRefusal(filePath, options) {
  const cwd = (options && options.cwd) || process.cwd();
  const real = realOrNull(path.resolve(cwd, String(filePath)));
  if (real === null) return null;
  const project = realOrNull(projectFolder(cwd));
  const inside = (dir) => dir !== null && (real === dir || real.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep));
  if (![project, realOrNull('/tmp'), realOrNull(os.tmpdir())].some(inside)) {
    return filePath + ' is outside the project or the temp folder, so it is not sent';
  }
  const name = path.basename(real);
  // Compared in lower case: every name on the lists is lower case.
  const low = name.toLowerCase();
  const rel = inside(project) ? path.relative(project, real).split(path.sep).join('/').toLowerCase() : null;
  const dot = low.lastIndexOf('.');
  if (NEVER_SEND_BASENAMES.includes(low) || (rel !== null && NEVER_SEND_PATHS.includes(rel)) || (ENV_VARIANT.test(low) && !ENV_SHARED.test(low))
    || SECRET_KEY_BASENAMES.includes(low) || (dot !== -1 && SECRET_KEY_EXTENSIONS.includes(low.slice(dot)))) {
    return filePath + ' is a secret file (' + name + '), which is never sent';
  }
  return null;
}

module.exports = {
  ALLOWED_KEYS,
  NEVER_SEND_PATHS,
  NEVER_SEND_BASENAMES,
  SECRET_KEY_BASENAMES,
  SECRET_KEY_EXTENSIONS,
  senderFileRefusal,
  loadEnvLocal,
  parseEnvLocal,
  findProjectEnvLocal,
  machineEnvLocalPath,
  lookupPlaces,
  describeLookup,
};
