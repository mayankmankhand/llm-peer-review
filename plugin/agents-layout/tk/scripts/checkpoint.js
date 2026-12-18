#!/usr/bin/env node
'use strict';
// checkpoint.js - save or undo one checkpoint from Codex, whose sandbox keeps
// git's folder locked (issue #314).
//
// Why it exists: Codex's workspace sandbox makes .git read-only, so `git add`,
// `git commit` and `git revert` fail inside it. A Codex rules file in the
// project names the PLUGIN'S OWN copy of this script by four fixed words, this
// machine's node program, the script's full path inside the plugin's folder,
// `--project` and the project's folder (issue #325), with the decision
// `allow`, which Codex's rules page defines as "Run the command outside the
// sandbox without prompting". So that copy runs outside the sandbox, started
// by an agent that sits inside it, and everything below is written for that:
// the agent chooses the arguments after those four words and can write every
// file in the working tree, and nothing it can write may get to run out here.
// No file of the project decides what runs: the rule names a script in the
// plugin's folder under the home folder, which the sandbox cannot write
// (measured on Codex 0.172.0), and a pull or a branch switch cannot change.
//
// Usage, by the full paths `where` prints (a relative path matches no rule):
//   node <project>/.agents/tk/scripts/checkpoint.js where
//   node <plugin>/scripts/checkpoint.js --project <project> save --message-file <file> -- <path> [<path> ...]
//   node <plugin>/scripts/checkpoint.js --project <project> undo <commit>
//   node <plugin>/scripts/checkpoint.js --project <project> --in <side copy> save ...
//   node <plugin>/scripts/checkpoint.js --project <project> --in <side copy> undo <commit>
// A project's own copy (<project>/.agents/tk/scripts/checkpoint.js) takes the
// same actions on its own project, without --project, when the user approves
// the command; no rule names it.
//
//   where  run from the project's own copy, prints the two commands to type,
//          read from this project's rules file (.codex/rules/tk-checkpoint.rules,
//          which the plugin's setup command writes per machine), so what is
//          typed is exactly what the rule names. With no rules file, or one
//          that names another project (a fresh clone, a moved project), it
//          says so and exits 3: Codex then asks before each checkpoint. A rule
//          whose node program or plugin script is gone since says that instead,
//          and exits 3 as well.
//   save   stages the named paths and commits exactly those, with the message
//          the file holds. Every other change in the tree stays as it was.
//   undo   reverses one commit of this branch with a new commit, as git revert
//          makes it, changing only git's own records (#318, #320): it prints
//          `next, inside the sandbox: <git apply line>`, which brings the
//          files. An undo that does not apply cleanly changes nothing.
//   --in   (issue #314, pass 2) the same two actions inside one of this
//          project's side copies: a folder directly under .claude/worktrees/
//          that git itself lists as this repository's, reached through no
//          link. The message file and the paths are then read from the side
//          copy's top folder, and the checkpoint lands on its branch. Git is
//          told where the side copy's records are; the `.git` file inside the
//          side copy, which the agent can rewrite, is never trusted. The
//          shared module beside this file (outside-git.js) finds the side copy.
//
// What keeps it safe to run outside the sandbox:
//   * The project is fixed, never the folder it was started in: the plugin's
//     copy acts only on the folder named after --project, by its full path and
//     reached through no link (the rule names it as a fixed word), and a
//     project's own copy only on the project it sits in. Either way it must be
//     the top folder of a git repository.
//   * Its arguments have one fixed shape each. A path or a commit that starts
//     with a dash is refused, so git never reads an argument as an option. A
//     path to save and the message file must lie inside the project, through no
//     linked folder, and outside git's own folder. A commit is 7 to 40 hex
//     digits, and must be on this branch.
//   * Its child programs get a cleaned environment: every GIT_ and NODE_
//     variable it inherited is dropped, and PATH keeps only full paths that are
//     outside the project and outside the temp folder, so a program named git
//     planted where the sandbox can write is never the one started. Git itself
//     is started by its full path, found on that PATH, never by its bare name,
//     which Windows would look for in the project folder first.
//   * No repository inside the project is read. Git checks a folder it keeps
//     as a link to a repository of its own (a submodule) by starting git
//     inside it, under that repository's own settings, which the agent can
//     write. So nothing is saved or undone while the folder's records keep
//     one, and a save never stages a folder that holds one.
//   * No hook runs. It refuses when the project has a hook git would run at a
//     commit, or keeps its hooks in a folder named by core.hooksPath, because a
//     hook is project code and would run out here; and it starts git with hooks
//     and the file-system monitor switched off as well.
//   * It refuses a path that passes through a content filter or a merge driver
//     of the project's own (a .gitattributes line, which the agent can write,
//     choosing a program from git's settings).
//   * Every .gitattributes line is read from one fixed tree, the last
//     checkpoint's (git --attr-source, so git 2.40 or later), so a line the
//     agent writes after the checks cannot send a file through a filter
//     (issue #325).
//   * It refuses when git's settings for the project take in a settings file
//     included from inside the project, which the agent can write.
//   * It refuses a file name git lists that is not valid UTF-8, since the
//     checks would then hand git another name than the one they checked.
//   * It changes nothing while a stopped merge, cherry-pick, revert or rebase
//     waits in the folder.
//   * An undo refuses a merge checkpoint, the project's first checkpoint, and,
//     in the main folder, a commit that changed the toolkit's own files in
//     .agents/ or .codex/, which Codex's rules trust.
//   * Started from the plugin's folder, it acts only where the sandbox
//     self-test says Codex's sandbox holds here (outside-git.js, sandboxGate):
//     read from its record in the plugin's selftest/ folder, or run now when
//     there is none or it names another Codex version or project folder.
// What it relies on: Codex's own sandbox keeping .codex/ and the plugin's
// folder read-only, so neither the rule nor the script it names can be
// changed from inside, and Codex's handling of a typed line (a setting put in front of a command, or
// a second command chained after it, does not leave the sandbox with it). The
// maintainer's sandbox test, scripts/probe-codex-access.js, measures both. The
// git program, the node program and the user's own git settings are trusted as
// they are in the user's own terminal.
//
// Contract: stdout = `checkpoint saved: <commit>`, `checkpoint undone: <commit>
// by <commit>`, or the lines of `where`; stderr = one line that starts
// `checkpoint.js: `. Exit 0 done; 1 git failed and nothing was saved; 2 refused
// (`checkpoint.js: refused: <why>`), with nothing staged and nothing saved; 3
// `where` found no rule for this copy. Dependency-free; git runs through
// spawnSync with argument arrays, never a shell string, never a piped stdin.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const COPY_PARTS = ['.agents', 'tk', 'scripts'];
const RULES_REL = path.join('.codex', 'rules', 'tk-checkpoint.rules');
// The hooks git may run while it stages, commits or reverts.
const COMMIT_HOOKS = ['pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'post-index-change', 'post-rewrite', 'reference-transaction'];
const MAX_MESSAGE_BYTES = 16 * 1024;
const USAGE = 'the three forms are `where`, `save --message-file <file> -- <path> [<path> ...]` and `undo <commit>`; inside a side copy, `--in <the side copy\'s folder>` goes right before `save` or `undo`';

function refuse(why) { console.error('checkpoint.js: refused: ' + why); process.exit(2); }
function gitFailed(what, r) {
  const said = String((r && (r.stderr || r.stdout)) || '').trim().split('\n').filter(Boolean).slice(-3).join(' | ');
  // Git's folder refusing a write means this run is inside Codex's sandbox: the
  // command was not typed the way `where` prints it, so no rule let it out.
  const locked = /Read-only file system|index\.lock'?: (Permission denied|Operation not permitted)/.test(said)
    ? ' Git\'s folder is locked here, so this command ran inside the sandbox: run `node .agents/tk/scripts/checkpoint.js where` and type the command exactly as it prints it, full paths included.' : '';
  console.error('checkpoint.js: ' + what + (said ? ': ' + said : '') + locked);
  process.exit(1);
}

// Whether `inner` is `outer` or lies inside it, both already absolute.
function inside(outer, inner) {
  const rel = path.relative(outer, inner);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
function realOrNull(p) { try { return fs.realpathSync(p); } catch (e) { return null; } }
// What a `where` prints when this machine's rule names a node program that is
// no longer there: the rule is written per machine, under the node setup ran
// with, so a Node upgrade through a version manager leaves it naming nothing.
function staleNodeLine(node) {
  return 'The Codex rule in this folder names a node program that is no longer there (' + node + '), most likely because Node was upgraded or moved since the rule was written, so the command it names would fail. Run the plugin\'s setup command again in Claude Code in this project\'s main folder: it writes the rule for the node program in use now. Until then Codex asks before this step: run the usual command and let the user approve it.';
}
// What a `where` prints when the rule names a plugin script that is no longer
// there (issue #325): the rule names one release's folder, and a plugin update
// or removal takes that folder away.
function scriptGoneLine(script) {
  return 'The Codex rule in this folder names the plugin\'s script at ' + script + ', which is no longer there, most likely because the plugin was updated or removed since the rule was written, so the command it names would fail. Run the plugin\'s upgrade command (or its setup command) in Claude Code in this project\'s main folder: it writes the rule for the plugin in use now. Until then Codex asks before this step: run the usual command and let the user approve it.';
}

// The project a run acts on, and its arguments after the project (issue #325).
// A copy inside a project's toolkit copy, <project>/.agents/tk/scripts/, acts
// on that project and takes no --project: it is the copy `where` runs from,
// and one an agent starts only with the user's yes, since no rule names it.
// Any other copy is the plugin's own, which a Codex rule names with
// `--project <the project's folder>` as fixed words after it. It acts only on
// the folder named there, given by its full path and reached through no link,
// never on the folder it was started in. `script` is the caller's file name,
// for its messages. Returns { root, self, fromPlugin, args }.
function projectOf(script, filename, args) {
  const refuseHere = (why) => { console.error(script + ': refused: ' + why); process.exit(2); };
  const self = realOrNull(filename);
  if (self === null) refuseHere('this script\'s own file could not be found');
  const scriptsDir = path.dirname(self);
  const copyRoot = path.resolve(scriptsDir, '..', '..', '..');
  if (path.join(copyRoot, ...COPY_PARTS) === scriptsDir) {
    if (args[0] === '--project') refuseHere('a project\'s own copy of this script acts on that project only, and takes no --project');
    return { root: copyRoot, self, fromPlugin: false, args };
  }
  if (args[0] !== '--project' || args.length < 2) {
    refuseHere('this is the plugin\'s copy of the script, which acts only on the project named after --project: run `node .agents/tk/scripts/' + script + ' where` from the project\'s main folder and type the command it prints');
  }
  const given = args[1];
  if (!path.isAbsolute(given) || given.includes('\0')) refuseHere('--project takes the project\'s full path: ' + given);
  const root = realOrNull(given);
  if (root === null || root !== path.resolve(given)) refuseHere('--project names a folder that is not there, or one reached through a linked folder: ' + given);
  if (inside(root, self)) refuseHere('this copy of the script sits inside the project it was asked to act on, where Codex\'s sandbox can write');
  return { root, self, fromPlugin: true, args: args.slice(2) };
}

// The four words this project's rules file at `rulesRel` names for `script`
// (issue #325): this machine's node program, the plugin's copy of the script,
// `--project` and this project's folder. Null when the file is absent,
// unreadable, or names another project, another script, or a script inside
// this project (as rules up to v8.1.0 did). Only a `where` asks this: a rule
// whose node program or script is gone since names a command that cannot run,
// so it prints why and exits 3, as a missing rule does.
function ruleWords(root, rulesRel, script) {
  let rules = '';
  try { rules = fs.readFileSync(path.join(root, rulesRel), 'utf8'); } catch (e) { rules = ''; }
  const named = /^\s*pattern\s*=\s*\[\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\s*,?\s*$/m.exec(rules);
  let words = null;
  try { words = named ? [1, 2, 3, 4].map(i => JSON.parse(named[i])) : null; } catch (e) { words = null; }
  if (words === null || words[2] !== '--project' || !path.isAbsolute(words[0]) || !path.isAbsolute(words[1]) || path.basename(words[1]) !== script) return null;
  if (realOrNull(words[3]) !== root || inside(root, path.resolve(words[1]))) return null;
  if (realOrNull(words[1]) === null) { console.log(scriptGoneLine(words[1])); process.exit(3); }
  if (realOrNull(words[0]) === null) { console.log(staleNodeLine(words[0])); process.exit(3); }
  return words;
}
// A word as it is typed in a shell line: bare when it needs no quoting.
const typedWord = (word) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : "'" + word.split("'").join("'\\''") + "'");

// The environment this script's child programs get. Every GIT_ and NODE_
// variable is dropped, PATH keeps only full paths outside the project and
// outside the temp folder, and three variables of its own are set: path
// arguments are names, never patterns; git never stops to ask; and git never
// looks for a repository above the project.
function childEnv(env, root) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!/^(GIT|NODE)_/i.test(k)) out[k] = v;
  // The temp folders Codex's sandbox leaves writable: the system's, and /tmp.
  const temps = [os.tmpdir()].concat(process.platform === 'win32' ? [] : ['/tmp']).map(t => realOrNull(t) || t);
  const pathKey = Object.keys(out).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  out[pathKey] = String(out[pathKey] || '').split(path.delimiter).filter(Boolean).filter((dir) => {
    if (!path.isAbsolute(dir)) return false;
    const real = realOrNull(dir) || path.resolve(dir);
    return !inside(root, real) && !temps.some(t => inside(t, real));
  }).join(path.delimiter);
  out.GIT_LITERAL_PATHSPECS = '1';
  out.GIT_TERMINAL_PROMPT = '0';
  out.GIT_CEILING_DIRECTORIES = path.dirname(root);
  return out;
}

// A program by its full path: the first file of that name, on the PATH given,
// that this process may run. Git is started by this path and never by its bare
// name: Windows looks for a bare name in the folder the child starts in, which
// is the project, before it looks along PATH, and a sandboxed agent can write
// a program named git there. Null when there is none.
// The optional third argument (issue 336) is { platform, cmd }: platform names
// whose file names are tried (default: this machine's, and a test names
// win32 to try the Windows names here), and cmd: true also tries <name>.cmd
// after .exe and .com on Windows. npm is npm.cmd there, a batch file that
// Windows Node will not start without a command shell, so only a caller that
// starts it another way asks for it (host-read.js, npmStart). Every other
// caller passes nothing and gets the answer it always had.
function findProgram(name, env, opts) {
  const o = opts || {};
  const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  const names = (o.platform || process.platform) === 'win32' ? [name + '.exe', name + '.com'].concat(o.cmd ? [name + '.cmd'] : []) : [name];
  for (const dir of String(env[pathKey] || '').split(path.delimiter).filter(Boolean)) {
    if (!path.isAbsolute(dir)) continue;
    for (const n of names) {
      const file = path.join(dir, n);
      try {
        if (!fs.statSync(file).isFile()) continue;
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch (e) { /* not here, or not a program this process may run */ }
    }
  }
  return null;
}

function main() {
  // --- the project: the one after --project, or the one this copy sits in -------
  const proj = projectOf('checkpoint.js', __filename, process.argv.slice(2));
  const root = proj.root;
  const ENV = childEnv(process.env, root);
  // Hooks and the file-system monitor are programs git starts by itself; both
  // are switched off for every git started here, and for the gits those start.
  const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
  // The folder whose files this run saves, and the words that make git act on
  // it: the project itself, until the side-copy form below names a side copy.
  let work = root;
  let there = [];
  let gitDirs = [];
  // Git by its full path (see findProgram), looked up at its first use, so
  // `where`, which starts nothing, never needs it.
  let gitProgram;
  const findGit = () => {
    if (gitProgram === undefined) gitProgram = findProgram('git', ENV);
    if (gitProgram === null) refuse('no git program was found on the search path, outside the project and the temp folder, so nothing was changed');
    return gitProgram;
  };
  const start = (args) => spawnSync(findGit(), there.concat(args), { cwd: work, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  // The fixed tree every git call of a save or an undo reads attributes from
  // (issue #325), set below once the folder is known.
  let attrSource = [];
  const git = (args) => start(QUIET.concat(attrSource, args));
  // A question about the project as it really is, asked without the two
  // switches above: with them, git would name /dev/null as the hooks folder.
  const ask = (args) => start(args);
  const out = (r) => (r.stdout || '').trim();

  const args = proj.args;
  // The side-copy form: `--in <folder>` in front of save or undo (issue #314, pass 2).
  let sideFolder = null;
  if (args[0] === '--in') {
    if (args.length < 3 || typeof args[1] !== 'string' || args[1] === '' || args[1].startsWith('-')) refuse(USAGE);
    sideFolder = args[1];
    args.splice(0, 2);
  }
  const action = args[0];

  if (action === 'where') {
    if (args.length !== 1 || sideFolder !== null) refuse(USAGE);
    if (proj.fromPlugin) refuse('where is run from the project\'s own copy: node .agents/tk/scripts/checkpoint.js where');
    // The four words this project's rule names (issue #325). A rule whose node
    // program or plugin script is gone since makes ruleWords say so and exit 3.
    const words = ruleWords(root, RULES_REL, 'checkpoint.js');
    if (words === null) {
      console.log('No Codex rule in this folder names the plugin\'s checkpoint script for this project, so Codex will ask before each checkpoint: save one with git as usual and let the user approve it. The plugin\'s setup command, run in Claude Code in this folder, writes the rule (it is written per machine and kept out of git).');
      process.exit(3);
    }
    const command = words.map(typedWord).join(' ');
    console.log('Save a checkpoint: write the commit message into a file inside this project (reports/checkpoint-message.txt, say), then type this command as it is printed, with that file and the paths to save. Paths are read from the project\'s top folder, whatever folder the command is started in.');
    console.log('  ' + command + ' save --message-file <file> -- <path> [<path> ...]');
    console.log('Undo a saved checkpoint, with a new commit that reverses it:');
    console.log('  ' + command + ' undo <commit>');
    process.exit(0);
  }
  if (action !== 'save' && action !== 'undo') refuse(USAGE);
  // The plugin's copy, started the way a Codex rule names it, acts only where
  // Codex's sandbox holds on this machine (issue #325): the gate refuses
  // otherwise. A project's own copy is let out by no rule, so it runs no test.
  if (proj.fromPlugin) require('./outside-git.js').sandboxGate('checkpoint.js', proj, ENV, action === 'save' ? 'save this checkpoint' : 'undo this checkpoint');

  // --- the repository, and the hooks it would run ---------------------------------
  // The shared module's checks, the same ones the other three scripts make. It
  // is loaded here, not at the top, because it loads this file back for five
  // helpers, which are set before main runs.
  const k = require('./outside-git.js').kit('checkpoint.js', __filename, proj);
  const gitDir = k.repoFolder();
  k.refuseHooks(COMMIT_HOOKS, 'save this checkpoint');

  gitDirs = [gitDir];
  // Where this run saves or undoes: the main folder, or the side copy (a place
  // of the shared module, which holds its pending record).
  let at = k.place(gitDir);
  if (sideFolder !== null) {
    // Only a folder git itself lists as this repository's side copy, directly
    // under .claude/worktrees/ and reached through no link. From here on git
    // acts on it by its own records of it: the `.git` file inside the side
    // copy, which the agent can rewrite, is never trusted. Neither a save nor
    // an undo writes the side copy's files from here (issue #320): a save only
    // reads them, and an undo changes git's records and prints the line that
    // brings the files, run inside the sandbox.
    const name = path.relative(path.join(root, '.claude', 'worktrees'), path.resolve(root, sideFolder));
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(name)) refuse('--in takes a side copy of this project, a folder directly under .claude/worktrees/: ' + sideFolder);
    const copy = k.sideCopy(gitDir, name);
    work = copy.folder;
    there = copy.there;
    gitDirs = [gitDir, copy.admin];
    at = k.place(gitDir, copy);
  }
  const place = sideFolder === null ? 'the project' : 'the side copy';
  const whatToAsk = action === 'save' ? 'save this checkpoint' : 'undo this checkpoint';
  // A merge, cherry-pick, revert or rebase stopped in this folder (issue #325):
  // a save would replace its conflict stages, and an undo would work against a
  // half-made state, so nothing is done until the user finishes or stops it.
  for (const [name, what] of [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase']]) {
    const p = ask(['rev-parse', '--git-path', name]);
    if (p.status === 0 && out(p) && fs.existsSync(path.resolve(work, out(p)))) refuse('a ' + what + ' is stopped in ' + place + ', and this would change it: ask the user to finish or stop the ' + what + ' first, then to ' + whatToAsk);
  }
  // Git settings included from a file inside the project, which the agent can
  // write (issue #325): a setting there could name a program git starts.
  k.refuseProjectSettings(there, work, gitDirs, whatToAsk);
  // Every git call from here on, this script's and the shared module's, reads
  // attributes from one fixed tree, this folder's last checkpoint (the empty
  // tree before the first), and never from the working folder (issue #325). So
  // a .gitattributes line written after the checks below cannot reach the
  // save, the undo, or a diff they start: the checks and git read the same
  // attributes. That needs git 2.40 or later (git --attr-source).
  const version = /git version (\d+)\.(\d+)/.exec(out(ask(['version'])));
  if (!version || Number(version[1]) < 2 || (Number(version[1]) === 2 && Number(version[2]) < 40)) {
    refuse('this git is older than 2.40, which cannot read attributes from a fixed tree (git --attr-source), so a filter named after the checks could still run: ask the user to ' + whatToAsk);
  }
  const headTree = ask(['rev-parse', '--verify', '-q', 'HEAD^{tree}']);
  const fixedTree = headTree.status === 0 ? out(headTree) : out(ask(['hash-object', '-t', 'tree', '/dev/null']));
  if (!/^[0-9a-f]{40,64}$/.test(fixedTree)) gitFailed('git could not name the tree to read attributes from, so nothing was changed', headTree);
  attrSource = ['--attr-source=' + fixedTree];
  k.fixAttributes(fixedTree);
  // The files of an earlier landing, pull or undo in this folder must be in
  // place before anything more is saved or undone here (#318, #320).
  k.settlePending(at, whatToAsk);

  // A path as the user wrote it, held to the project or the side copy, by the
  // shared module's check: its name from that folder's top, with forward
  // slashes. Refused when it starts with a dash, leaves the folder (by its own
  // text, or through a linked folder on the way), or points into git's own folder.
  const projectPath = (given, what) => k.heldPath(work, gitDirs, given, what);
  // Refused when git would run a program of the project's own choosing on one
  // of these files: a content filter, or a merge driver that is not built in.
  // Asked a hundred files at a time, so a long list never outgrows one command.
  function refuseDrivers(files, attrs) {
    for (let at = 0; at < files.length; at += 100) {
      const r = git(['check-attr', '-z'].concat(attrs || ['filter', 'merge'], ['--'], files.slice(at, at + 100)));
      if (r.status !== 0) gitFailed('git could not read the attributes of the paths, so nothing was saved', r);
      const parts = (r.stdout || '').split('\0');
      for (let i = 0; i + 2 < parts.length; i += 3) {
        const [file, attr, value] = [parts[i], parts[i + 1], parts[i + 2]];
        const builtIn = attr === 'merge' ? ['unspecified', 'set', 'unset', 'text', 'binary', 'union'] : ['unspecified', 'unset'];
        if (!builtIn.includes(value)) {
          refuse(file + ' passes through a ' + (attr === 'filter' ? 'content filter' : 'merge driver') + ' (' + value + ', from a .gitattributes line), a program that would run outside Codex\'s sandbox: ask the user to save this checkpoint');
        }
      }
    }
  }

  // The names a git listing gives, read as bytes (issue #325). Refused when one
  // is not valid UTF-8: every check here hands git the name decoded, and a byte
  // that does not decode turns it into another name, whose attributes git would
  // look up instead, while git itself stages the real file.
  function namesOf(args, what) {
    const r = spawnSync(findGit(), there.concat(QUIET, attrSource, args), { cwd: work, env: ENV, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) gitFailed(what, { stderr: String(r.stderr || '') });
    const names = [];
    let from = 0;
    for (let i = 0; i < r.stdout.length; i++) if (r.stdout[i] === 0) { names.push(r.stdout.subarray(from, i)); from = i + 1; }
    if (from < r.stdout.length) names.push(r.stdout.subarray(from));
    const bad = names.filter(b => !Buffer.from(b.toString('utf8'), 'utf8').equals(b));
    if (bad.length) refuse(bad.length + ' file name' + (bad.length > 1 ? 's' : '') + ' in ' + place + ' (' + JSON.stringify(bad[0].toString('utf8')) + (bad.length > 1 ? ' and more' : '') + ') are not valid UTF-8, so git would hand the checks another name: rename ' + (bad.length > 1 ? 'them' : 'it') + ', or ask the user to ' + whatToAsk);
    return names.map(b => b.toString('utf8')).filter(Boolean);
  }
  // Every file git keeps in this folder, for its content filter only: a commit
  // or a revert rereads any kept file whose time changed (the agent can touch
  // one) and passes it through that filter, so a filter named by an attributes
  // file never saved in git is refused before either runs. Listing reads nothing.
  function refuseFolderFilters() {
    refuseDrivers(namesOf(['ls-files', '-z'], 'git could not list the files it keeps, so nothing was changed'), ['filter']);
  }

  if (action === 'save') {
    if (args.length < 5 || args[1] !== '--message-file' || args[3] !== '--') refuse(USAGE);
    const messageRel = projectPath(args[2], 'the message file');
    const paths = [...new Set(args.slice(4).map(p => projectPath(p, 'a path to save')))];
    // The message, read here and handed to git as text, so git opens no file
    // the caller named.
    const messageAbs = path.join(work, messageRel);
    let stat = null;
    try { stat = fs.lstatSync(messageAbs); } catch (e) { stat = null; }
    if (stat === null || !stat.isFile()) refuse('the message file is not a file in ' + place + ': ' + args[2]);
    if (stat.size > MAX_MESSAGE_BYTES) refuse('the message file is over ' + MAX_MESSAGE_BYTES + ' bytes');
    const message = fs.readFileSync(messageAbs, 'utf8').replace(/\r\n/g, '\n').trim();
    if (message === '' || message.includes('\0')) refuse('the message file holds no message');
    // Every file the paths cover, a folder's files included: the ones git
    // already knows and the new ones it does not ignore.
    const covered = namesOf(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--'].concat(paths), 'git could not list the paths, so nothing was saved');
    // A folder holding a repository of its own, listed with a slash at the end:
    // staging would keep it as a link that git checks by starting git inside
    // it, under settings the agent can write (the shared module's refuseNested
    // refuses every step once one is kept).
    const repos = covered.filter(e => e.endsWith('/'));
    if (repos.length) refuse(repos.slice(0, 3).join(', ') + ' holds a repository of its own, which a save would keep as a link that git then checks by starting git inside it, outside Codex\'s sandbox: ask the user to save this checkpoint');
    refuseDrivers(covered);
    refuseFolderFilters();
    const add = git(['add', '-A', '--'].concat(paths));
    if (add.status !== 0) {
      // Nothing half staged: the paths go back to what the last checkpoint holds.
      git(['reset', '-q', '--'].concat(paths));
      gitFailed('git could not stage the paths, so nothing was saved', add);
    }
    // A folder that became a repository of its own after the listing above (a
    // program left running inside the sandbox can make one in that moment) is
    // now staged as a link to it, which the commit and every later git call
    // would check by starting git inside it (issue #325). Its entry is taken
    // out of git's record without reading the folder, the rest go back to the
    // last checkpoint, and the save is refused.
    const stagedNow = git(['ls-files', '-s', '-z', '--'].concat(paths));
    const links = (stagedNow.stdout || '').split('\0').filter(e => e.startsWith('160000 ')).map(e => e.slice(e.indexOf('\t') + 1));
    if (stagedNow.status !== 0 || links.length) {
      if (links.length) git(['update-index', '--force-remove', '--'].concat(links));
      git(['reset', '-q', '--'].concat(paths));
      if (stagedNow.status !== 0) gitFailed('git could not list what it staged, so nothing was saved', stagedNow);
      refuse(links.slice(0, 3).join(', ') + ' holds a repository of its own, made after the check, which a save would keep as a link that git then checks by starting git inside it, outside Codex\'s sandbox; it was unstaged and nothing was saved: ask the user to save this checkpoint');
    }
    const commit = git(['commit', '-q', '--only', '-m', message, '--'].concat(paths));
    if (commit.status !== 0) {
      git(['reset', '-q', '--'].concat(paths));
      gitFailed('git did not save the checkpoint (when it says nothing changed, the named paths hold no change)', commit);
    }
    const head = git(['rev-parse', 'HEAD']);
    console.log('checkpoint saved: ' + out(head));
    process.exit(0);
  }

  // action === 'undo'
  if (args.length !== 2) refuse(USAGE);
  const given = args[1];
  if (!/^[0-9a-f]{7,40}$/.test(given)) refuse('undo takes one commit, as 7 to 40 hex digits: ' + (given.startsWith('-') ? 'an argument may not start with a dash' : 'that is not one'));
  const resolved = git(['rev-parse', '--verify', '-q', given + '^{commit}']);
  if (resolved.status !== 0) refuse('no commit ' + given + ' in this project');
  const commit = out(resolved);
  if (git(['merge-base', '--is-ancestor', commit, 'HEAD']).status !== 0) refuse('commit ' + given + ' is not on this branch');
  // A merge checkpoint lists no changed file to the checks below, which would
  // let its undo past them (issue #325), so it is not undone from here.
  const parentsOf = out(git(['rev-list', '--parents', '-n', '1', commit])).split(' ').filter(Boolean);
  if (parentsOf.length > 2) refuse('commit ' + given + ' is a merge, which is not undone from here (the checks cannot list what a merge changed): ask the user to undo it');
  const names = namesOf(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--root', commit], 'git could not read commit ' + given);
  // In the main folder, the files under .agents/ and .codex/ are the toolkit's
  // scripts and Codex's rules, which the rules trust: undoing a change to one
  // would put an older script or rule back in its place.
  const locked = sideFolder === null ? names.filter(p => /^\.(agents|codex)\//.test(p)) : [];
  if (locked.length) {
    refuse('commit ' + given + ' changed the toolkit\'s own files in .agents/ or .codex/ (' + locked.slice(0, 3).join(', ') + (locked.length > 3 ? ' and ' + (locked.length - 3) + ' more' : '') + '), which Codex\'s rules trust, so it is not undone from here: ask the user to undo it');
  }
  refuseDrivers(names);
  refuseFolderFilters();
  // No file is written here, in the main folder or a side copy (#318, #320).
  // The undo is worked out with no working folder, as git's revert works it
  // out (a merge whose base is the commit, between HEAD and the commit's
  // parent), made as a commit with git's own revert message, and only git's own
  // records move; the files follow by the line it prints, run in the sandbox.
  const parent = git(['rev-parse', '--verify', '-q', commit + '^']);
  if (parent.status !== 0) refuse('commit ' + given + ' is the project\'s first checkpoint, which is not undone from here: ask the user to undo it');
  const headNow = out(git(['rev-parse', 'HEAD']));
  for (const c of [headNow, commit, out(parent)]) k.refuseTreeDrivers(gitDir, c, true, 'undo this checkpoint');
  const tree = k.mergeTree(['--merge-base=' + commit, headNow, out(parent)], 'git could not undo ' + given + ' cleanly, so nothing was changed (a later checkpoint changed the same lines); ask the user', 'undo this checkpoint');
  const subject = out(git(['log', '-1', '--format=%s', commit]));
  const made = git(['commit-tree', tree, '-p', headNow, '-m', 'Revert "' + subject + '"\n\nThis reverts commit ' + commit + '.']);
  if (made.status !== 0 || !/^[0-9a-f]{40,64}$/.test(out(made))) gitFailed('git did not make the undo commit, so nothing was changed', made);
  const next = k.moveBranch(at, headNow, out(made), 'undo', 'undo this checkpoint');
  console.log('checkpoint undone: ' + commit + ' by ' + out(made));
  if (next) console.log(next);
  process.exit(0);
}

// Set before main runs: the side-copy form loads the shared module, which loads
// this file back for these helpers.
module.exports = { childEnv, findProgram, inside, realOrNull, staleNodeLine, projectOf, ruleWords, typedWord };
if (require.main === module) main();
