#!/usr/bin/env node
'use strict';
// sidecopy.js - make, rename or remove a side copy of the project from Codex,
// whose sandbox keeps git's folder locked (issue #314, pass 2).
//
// Why it exists: a side copy (a git worktree under .claude/worktrees/) is made
// by writing git's own folder, which Codex's workspace sandbox keeps read-only,
// so `git worktree add`, `git branch -m` and `git worktree remove` fail inside
// it. A Codex rules file in the project's main folder names THIS script, by
// this machine's node program and the script's own full path, with the decision
// `allow` ("Run the command outside the sandbox without prompting"). Like the
// checkpoint script beside it, it is started by an agent that sits inside the
// sandbox, chooses the arguments and can write every file in the working tree,
// and nothing that agent can write may get to run out here.
//
// Usage, by the full paths `where` prints (a relative path matches no rule):
//   node <project>/.agents/tk/scripts/sidecopy.js where
//   node <project>/.agents/tk/scripts/sidecopy.js add <n>
//   node <project>/.agents/tk/scripts/sidecopy.js rename <n> <branch>
//   node <project>/.agents/tk/scripts/sidecopy.js remove <name>
//   node <project>/.agents/tk/scripts/sidecopy.js prune
//
//   where   prints the commands to type, read from this project's rules file
//           (.codex/rules/tk-side-copies.rules, which the plugin's setup command
//           writes per machine). With no rules file, or one that names another
//           folder, it says so and exits 3: Codex then asks.
//   add     makes .claude/worktrees/worktree-<n> on a new branch worktree-<n>,
//           cut from the commit the main folder is on, and records that commit
//           as the branch's cut point (branch.worktree-<n>.tkCut), which the
//           landing reads.
//   rename  renames the branch of side copy <n> to its issue name,
//           worktree-<issue number>-<short label>. The recorded cut point moves
//           with it. A side copy with no branch gets the branch made there.
//   remove  removes the side copy .claude/worktrees/<name>, and only one that
//           holds no unsaved work. Its branch is kept. The files git ignores
//           in it go with the folder, so its records are brought home first.
//           It clears git's records of the copy and prints `next, inside the
//           sandbox: rm -r .claude/worktrees/<name>`, which deletes the folder
//           (issue #320); until it has run, add of that name refuses.
//   prune   clears git's records of side copies whose folders are gone.
//
// What keeps it safe to run outside the sandbox:
//   * The project is the one this copy of the script sits in, never the folder
//     it was started in: the script must be at <project>/.agents/tk/scripts/,
//     and <project> must be the main folder of a git repository (a side copy
//     has no rules file, and this script refuses to act from one).
//   * Its arguments have one fixed shape each: a number, an issue branch name,
//     a folder name with no slash. Nothing an argument holds is ever read by
//     git as an option or as a path of the caller's choosing.
//   * A side copy is only ever made in, or removed from, the project's own
//     .claude/worktrees/ folder, reached through no linked folder, and remove
//     takes only a folder git itself lists as this repository's side copy.
//     Git is told where that side copy's records are; the `.git` file inside
//     the side copy, which the agent can rewrite, is never trusted.
//   * While it makes a side copy, the copy sits inside git's own folder
//     (.git/tk-held/<name>), which a command started in the sandbox cannot
//     write, and moves to its place only after (issue #318): a link a program
//     left running inside the sandbox swaps in at the name gets nothing, and
//     the copy stays held, with the run refused, when something new sits in
//     its place.
//   * It never deletes a side copy's files (issue #320): a program already
//     working inside one keeps write access to it wherever it is moved
//     (measured on Codex 0.172.0), so remove clears git's records and leaves
//     the folder to one `rm -r` run inside the sandbox. A copy git keeps
//     locked, or one that holds a submodule, is refused, as git refuses them.
//   * Its child programs get the cleaned environment the checkpoint script
//     builds, and git is started by its full path.
//   * No hook runs: it refuses when the project has a hook git would run while
//     it checks files out, or keeps its hooks in a folder named by
//     core.hooksPath, and it starts git with hooks and the file-system monitor
//     switched off as well.
//   * It refuses to make a side copy of a tree in which any file passes through
//     a content filter (a .gitattributes line, which the agent can write,
//     choosing a program from git's settings): checking the files out would run
//     that program out here.
// What it relies on is what the checkpoint script relies on: Codex's sandbox
// keeping .agents/ and .codex/ read-only, and Codex's handling of a typed line.
// The maintainer's sandbox test, scripts/probe-codex-access.js, measures both,
// and tries each of this script's defences with the defence off first.
//
// Contract: stdout = `side copy made: <folder> on branch <name>, cut from
// <commit>`, `side copy branch renamed: <old> to <new>`, `side copy branch
// made: <name>`, `side copy removed: <folder>` with a second line `next, inside
// the sandbox: rm -r .claude/worktrees/<name>`, `side copies pruned`, or the
// lines of `where`; stderr = one line that starts `sidecopy.js: `. Exit 0 done;
// 1 git failed and nothing was changed; 2 refused (`sidecopy.js: refused:
// <why>`); 3 `where` found no rule for this copy. Dependency-free beyond the
// shared module beside it (outside-git.js), which holds the checks every script
// that runs outside the sandbox makes; git runs through spawnSync with argument
// arrays.

const fs = require('fs');
const path = require('path');
const { kit } = require('./outside-git.js');

const RULES_REL = '.codex/rules/tk-side-copies.rules';
// The hooks git may run while it makes a side copy or moves a branch.
const HOOKS = ['post-checkout', 'post-index-change', 'reference-transaction'];
const NUMBER = /^[1-9][0-9]{0,5}$/;
const ISSUE_BRANCH = /^worktree-[1-9][0-9]{0,6}-[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const USAGE = 'the five forms are `where`, `add <n>`, `rename <n> <branch>`, `remove <name>` and `prune`';

function main() {
  const k = kit('sidecopy.js', __filename);
  const { refuse, gitFailed, git, ask, out } = k;
  const args = process.argv.slice(2);
  const action = args[0];

  if (action === 'where') {
    if (args.length !== 1) refuse(USAGE);
    const words = k.ruleWords(RULES_REL);
    if (words === null) {
      console.log('No Codex rule names this script in this folder, so Codex will ask before a side copy is made, renamed or removed: use git as usual and let the user approve it. The plugin\'s setup command, run in Claude Code in this project\'s main folder, writes the rule (it is written per machine and never saved in git).');
      process.exit(3);
    }
    const command = k.typed(words[0]) + ' ' + k.typed(words[1]);
    console.log('Make a side copy: the folder .claude/worktrees/worktree-<n> on a new branch worktree-<n>, cut from where this folder is now. Type each command as it is printed, on a line of its own, from this project\'s main folder:');
    console.log('  ' + command + ' add <n>');
    console.log('Rename its branch once the issue is known, to worktree-<issue number>-<short label>:');
    console.log('  ' + command + ' rename <n> <branch>');
    console.log('Remove a side copy that holds no unsaved work (its branch is kept):');
    console.log('  ' + command + ' remove <name>');
    console.log('Clear git\'s records of side copies whose folders are gone:');
    console.log('  ' + command + ' prune');
    console.log('Save a checkpoint inside a side copy with the checkpoint command (`node .agents/tk/scripts/checkpoint.js where` prints it) and `--in <the side copy\'s folder>` right before `save` or `undo`.');
    process.exit(0);
  }
  if (!['add', 'rename', 'remove', 'prune'].includes(action)) refuse(USAGE);

  const gitDir = k.mainFolder(HOOKS, 'do this');
  const branchExists = (name) => ask(['show-ref', '--verify', '--quiet', 'refs/heads/' + name]).status === 0;

  if (action === 'prune') {
    if (args.length !== 1) refuse(USAGE);
    const r = git(['worktree', 'prune']);
    if (r.status !== 0) gitFailed('git could not prune the side copies', r);
    console.log('side copies pruned');
    process.exit(0);
  }

  if (action === 'add') {
    if (args.length !== 2 || !NUMBER.test(args[1])) refuse('add takes one number, 1 to 999999: ' + USAGE);
    const name = 'worktree-' + args[1];
    k.holdBase(true);
    const folder = path.join(k.base, name);
    // Made at the holding place inside git's own folder and moved into place
    // after (issue #318), so a link put at the name meanwhile gets nothing.
    const held = k.holdNew(gitDir, name);
    let there = null;
    try { there = fs.lstatSync(folder); } catch (e) { there = null; }
    if (there !== null) refuse('.claude/worktrees/' + name + ' is already there: pick the next number');
    if (branchExists(name)) refuse('the branch ' + name + ' is already there: pick the next number');
    const headAnswer = git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
    if (headAnswer.status !== 0) refuse('this project has no checkpoint yet, so there is nothing to copy');
    const head = out(headAnswer);
    // Checking the commit's files out would run any content filter they name.
    k.refuseTreeDrivers(gitDir, head, false, 'make this side copy');
    // Git's links between the copy and its records are written as full paths
    // whatever the user's settings say, because the copy moves after it is made.
    const made = git(['-c', 'worktree.useRelativePaths=false', 'worktree', 'add', '-q', '-b', name, held.held, head]);
    if (made.status !== 0) gitFailed('git did not make the side copy', made);
    const cut = git(['config', 'branch.' + name + '.tkCut', head]);
    held.settle();
    console.log('side copy made: ' + folder + ' on branch ' + name + ', cut from ' + head + (cut.status === 0 ? '' : ' (the cut point was not recorded: the landing finds it another way)'));
    process.exit(0);
  }

  if (action === 'rename') {
    if (args.length !== 3 || !NUMBER.test(args[1])) refuse('rename takes a side copy\'s number and its new branch name: ' + USAGE);
    const next = args[2];
    if (!ISSUE_BRANCH.test(next) || next.includes('..') || next.endsWith('.lock') || next.endsWith('.')) {
      refuse('the new name must be an issue branch name, worktree-<issue number>-<short label>, in letters, digits, dots, dashes and underscores: ' + next);
    }
    if (ask(['check-ref-format', '--branch', next]).status !== 0) refuse('git does not take ' + next + ' as a branch name');
    const copy = k.sideCopy(gitDir, 'worktree-' + args[1]);
    if (branchExists(next)) refuse('the branch ' + next + ' is already there');
    if (copy.branch === null) {
      // A side copy with no branch: the branch is made where it stands, which
      // changes no file, and its cut point is that commit.
      k.refuseFolderDrivers(copy.there, copy.folder, 'name this side copy\'s branch');
      const r = git(copy.there.concat(['checkout', '-q', '-b', next]), null, copy.folder);
      if (r.status !== 0) gitFailed('git did not make the branch', r);
      if (copy.head) git(['config', 'branch.' + next + '.tkCut', copy.head]);
      console.log('side copy branch made: ' + next);
      process.exit(0);
    }
    const r = git(['branch', '-m', copy.branch, next]);
    if (r.status !== 0) gitFailed('git did not rename the branch', r);
    const cut = ask(['config', '--get', 'branch.' + next + '.tkCut']);
    console.log('side copy branch renamed: ' + copy.branch + ' to ' + next + (cut.status === 0 ? '' : ' (no cut point is recorded for it: the landing finds it another way)'));
    process.exit(0);
  }

  // action === 'remove'
  if (args.length !== 2 || !FOLDER_NAME.test(args[1])) refuse('remove takes one side copy\'s folder name, with no slash: ' + USAGE);
  // No file of the side copy is deleted from here (issue #320): git's records
  // of it are cleared, and the folder goes by the line printed after, run
  // inside the sandbox.
  const copy = k.sideCopy(gitDir, args[1]);
  // Reading the side copy's state rereads its files: no filter may run.
  k.refuseFolderDrivers(copy.there, copy.folder, 'remove this side copy');
  // The files of an earlier undo, merge or abort must be in place first: until
  // then git's record is ahead of them, and the check for unsaved work below
  // would ask for a save instead of naming the line that brings them in.
  k.settlePending(k.place(gitDir, copy), 'remove this side copy');
  const status = git(copy.there.concat(['status', '--porcelain']), null, copy.folder);
  if (status.status !== 0) gitFailed('git could not read the side copy, so it was left alone', status);
  if (out(status) !== '') refuse('.claude/worktrees/' + args[1] + ' holds unsaved work (' + out(status).split('\n').length + ' changed or new file(s)): save it as a checkpoint first, or ask the user');
  const next = k.dropRecords(gitDir, copy, 'remove this side copy');
  console.log('side copy removed: ' + copy.place + (copy.branch ? ' (its branch ' + copy.branch + ' is kept)' : ''));
  console.log(next);
  process.exit(0);
}

if (require.main === module) main();
