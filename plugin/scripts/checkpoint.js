#!/usr/bin/env node
'use strict';
// checkpoint.js - save or undo one checkpoint from Codex, whose sandbox keeps
// git's folder locked (issue #314).
//
// Why it exists: Codex's workspace sandbox makes .git read-only, so `git add`,
// `git commit` and `git revert` fail inside it. A Codex rules file in the
// project names THIS script, by this machine's node program and the script's
// own full path, with the decision `allow`, which Codex's rules page defines as
// "Run the command outside the sandbox without prompting". So this is the one
// toolkit script that runs outside the sandbox, started by an agent that sits
// inside it, and everything below is written for that: the agent chooses the
// arguments and can write every file in the working tree, and nothing it can
// write may get to run out here.
//
// Usage, by the full paths `where` prints (a relative path matches no rule):
//   node <project>/.agents/tk/scripts/checkpoint.js where
//   node <project>/.agents/tk/scripts/checkpoint.js save --message-file <file> -- <path> [<path> ...]
//   node <project>/.agents/tk/scripts/checkpoint.js undo <commit>
//   node <project>/.agents/tk/scripts/checkpoint.js --in <side copy> save ...
//   node <project>/.agents/tk/scripts/checkpoint.js --in <side copy> undo <commit>
//
//   where  prints the two commands to type, read from this project's rules file
//          (.codex/rules/tk-checkpoint.rules, which the plugin's setup command
//          writes per machine), so what is typed is exactly what the rule
//          names. With no rules file, or one that names another folder (a fresh
//          clone, a moved project), it says so and exits 3: Codex then asks
//          before each checkpoint.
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
//   * The project is the one this copy of the script sits in, never the folder
//     it was started in: the script must be at <project>/.agents/tk/scripts/,
//     and <project> must be the top folder of a git repository.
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
// What it relies on: Codex's own sandbox keeping .agents/ and .codex/ read-only,
// so neither this file nor the rule that names it can be changed from inside,
// and Codex's handling of a typed line (a setting put in front of a command, or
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
function findProgram(name, env) {
  const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  const names = process.platform === 'win32' ? [name + '.exe', name + '.com'] : [name];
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
  // --- the project: where this copy sits ---------------------------------------
  const self = realOrNull(__filename);
  const scriptsDir = self === null ? null : path.dirname(self);
  const root = scriptsDir === null ? null : path.resolve(scriptsDir, '..', '..', '..');
  if (root === null || path.join(root, ...COPY_PARTS) !== scriptsDir) {
    refuse('this script acts only from a project\'s toolkit copy, at <project>/.agents/tk/scripts/checkpoint.js');
  }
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
  const start = (args) => {
    if (gitProgram === undefined) gitProgram = findProgram('git', ENV);
    if (gitProgram === null) refuse('no git program was found on the search path, outside the project and the temp folder, so nothing was changed');
    return spawnSync(gitProgram, there.concat(args), { cwd: work, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  };
  const git = (args) => start(QUIET.concat(args));
  // A question about the project as it really is, asked without the two
  // switches above: with them, git would name /dev/null as the hooks folder.
  const ask = (args) => start(args);
  const out = (r) => (r.stdout || '').trim();

  const args = process.argv.slice(2);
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
    const typed = (word) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : "'" + word.split("'").join("'\\''") + "'");
    let rules = '';
    try { rules = fs.readFileSync(path.join(root, RULES_REL), 'utf8'); } catch (e) { rules = ''; }
    const named = /^\s*pattern\s*=\s*\[\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\s*,?\s*$/m.exec(rules);
    let words = null;
    try { words = named ? [JSON.parse(named[1]), JSON.parse(named[2])] : null; } catch (e) { words = null; }
    if (words === null || realOrNull(words[1]) !== self) {
      console.log('No Codex rule names this script in this folder, so Codex will ask before each checkpoint: save one with git as usual and let the user approve it. The plugin\'s setup command, run in Claude Code in this folder, writes the rule (it is written per machine and kept out of git).');
      process.exit(3);
    }
    // A rule written under a node program that is gone since (Node upgraded or
    // moved, as a version manager does) names a command that cannot run.
    if (realOrNull(words[0]) === null) {
      console.log(staleNodeLine(words[0]));
      process.exit(3);
    }
    const command = typed(words[0]) + ' ' + typed(words[1]);
    console.log('Save a checkpoint: write the commit message into a file inside this project (reports/checkpoint-message.txt, say), then type this command as it is printed, with that file and the paths to save. Paths are read from the project\'s top folder, whatever folder the command is started in.');
    console.log('  ' + command + ' save --message-file <file> -- <path> [<path> ...]');
    console.log('Undo a saved checkpoint, with a new commit that reverses it:');
    console.log('  ' + command + ' undo <commit>');
    process.exit(0);
  }
  if (action !== 'save' && action !== 'undo') refuse(USAGE);

  // --- the repository, and the hooks it would run ---------------------------------
  // The shared module's checks, the same ones the other three scripts make. It
  // is loaded here, not at the top, because it loads this file back for five
  // helpers, which are set before main runs.
  const k = require('./outside-git.js').kit('checkpoint.js', __filename);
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
  // The files of an earlier landing, pull or undo in this folder must be in
  // place before anything more is saved or undone here (#318, #320).
  k.settlePending(at, action === 'save' ? 'save this checkpoint' : 'undo this checkpoint');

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

  // Every file git keeps in this folder, for its content filter only: a commit
  // or a revert rereads any kept file whose time changed (the agent can touch
  // one) and passes it through that filter, so a filter named by an attributes
  // file never saved in git is refused before either runs. Listing reads nothing.
  function refuseFolderFilters() {
    const kept = git(['ls-files', '-z']);
    if (kept.status !== 0) gitFailed('git could not list the files it keeps, so nothing was changed', kept);
    refuseDrivers((kept.stdout || '').split('\0').filter(Boolean), ['filter']);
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
    const covered = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--'].concat(paths));
    if (covered.status !== 0) gitFailed('git could not list the paths, so nothing was saved', covered);
    // A folder holding a repository of its own, listed with a slash at the end:
    // staging would keep it as a link that git checks by starting git inside
    // it, under settings the agent can write (the shared module's refuseNested
    // refuses every step once one is kept).
    const repos = (covered.stdout || '').split('\0').filter(e => e.endsWith('/'));
    if (repos.length) refuse(repos.slice(0, 3).join(', ') + ' holds a repository of its own, which a save would keep as a link that git then checks by starting git inside it, outside Codex\'s sandbox: ask the user to save this checkpoint');
    refuseDrivers((covered.stdout || '').split('\0').filter(Boolean));
    refuseFolderFilters();
    const add = git(['add', '-A', '--'].concat(paths));
    if (add.status !== 0) {
      // Nothing half staged: the paths go back to what the last checkpoint holds.
      git(['reset', '-q', '--'].concat(paths));
      gitFailed('git could not stage the paths, so nothing was saved', add);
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
  const changed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--root', commit]);
  if (changed.status !== 0) gitFailed('git could not read commit ' + given, changed);
  const names = (changed.stdout || '').split('\0').filter(Boolean);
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
// this file back for these five helpers.
module.exports = { childEnv, findProgram, inside, realOrNull, staleNodeLine };
if (require.main === module) main();
