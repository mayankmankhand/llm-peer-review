#!/usr/bin/env node
'use strict';
// land.js - the local part of a landing from Codex, whose sandbox keeps git's
// folder locked (issue #314, pass 2).
//
// Why it exists: landing a branch means merging main into it, fixing what
// conflicts, merging it into main and recording the landing, and every one of
// those writes git's own folder, which Codex's workspace sandbox keeps
// read-only. A Codex rules file in the project's main folder names THIS script,
// by this machine's node program and the script's own full path, with the
// decision `allow` ("Run the command outside the sandbox without prompting").
// It is started by an agent that sits inside the sandbox, chooses the arguments
// and can write every file in the working tree, and nothing that agent can
// write may get to run out here. What leaves the machine (the push, the merge
// on the host) is not here and keeps Codex's own prompt.
//
// Usage, by the full paths `where` prints (a relative path matches no rule).
// `help` lists, for each git command the landing skill names, the action that
// carries it. <name> is a side copy's folder name under .claude/worktrees/:
//   where | help
//   merge-main <name> [origin]      merge main (or origin's main) into the side
//                                   copy's branch; a merge that stops on
//                                   conflicts is left for the fixes below
//   take <name> ours|theirs|main <path>
//                                   one conflicted file: keep one side, or put
//                                   main's whole file back
//   finish-merge <name> [-- <path> ...]
//                                   stage the fixed files and commit the merge
//                                   with the message git prepared
//   abort-merge <name>              give a stopped merge up, as it was before
//   land <branch> --message-file <file>
//                                   in the main folder, on main: merge the
//                                   branch with the landing message the file
//                                   holds (a file inside this project)
//   keep-note --message-file <file> in the main folder, on main: an empty commit
//                                   that carries the lines kept on purpose
//   temp-copy <label> <branch>      a temporary side copy for a branch that has
//                                   none, .claude/worktrees/merge-<label>
//   drop-temp <label>               remove a temporary side copy this script made
//   drop-branch <branch>            delete a branch main already holds
//   pull                            in the main folder, on main: fetch origin
//                                   and move main forward to it, never merging
//   record-cut <branch>             record the branch's cut point when none is
//   mark <commit>                   record the landing mark
//   style <style>                   record the landing style
//
// What keeps it safe to run outside the sandbox (the shared module beside it,
// outside-git.js, holds the checks; this list says which apply here):
//   * The project is the one this copy of the script sits in, and must be the
//     main folder of a git repository.
//   * Its arguments have one fixed shape each: a folder name with no slash, a
//     branch git already has, a commit in hex digits, one of a few fixed words,
//     a path held inside its side copy. None is ever read by git as an option.
//   * A side copy is one git itself lists under .claude/worktrees/, reached
//     through no linked folder, and git acts on it by its own records, never
//     through the `.git` file inside it.
//   * merge-main, take, abort-merge and finish-merge write no file of the side
//     copy (issue #320): a program already working inside a side copy keeps
//     write access to it wherever it is moved (measured on Codex 0.172.0), so
//     they change only git's own records, as land and pull do in the main
//     folder, and print `next, inside the sandbox: git -C .claude/worktrees/
//     <name> apply <patch>`, which brings the files in from inside the sandbox.
//     Until those files are in place, the next step in that side copy refuses
//     and names the line again. A merge that stops on conflicts is the stopped
//     merge git leaves, built from git's records alone.
//   * While temp-copy makes a side copy, the copy sits inside git's own folder
//     (.git/tk-held/<name>), which a command started in the sandbox cannot
//     write, and goes to its place after (issue #318): a link a program left
//     running inside the sandbox swaps in at the name gets nothing, and the
//     copy stays held, with the run refused, when something new sits in its
//     place. drop-temp deletes no file (issue #320): it clears git's records
//     of the copy and prints `next, inside the sandbox: rm -r
//     .claude/worktrees/merge-<N>`, which deletes the folder.
//   * No hook runs: refused when the project has a hook a merge, a commit or a
//     checkout would run, or keeps its hooks in a folder named by
//     core.hooksPath; and git is started with hooks switched off as well.
//   * No program of the project's own choosing runs: refused when a file of
//     either tree being merged passes through a content filter or a merge
//     driver that is not built in (a .gitattributes line, which the agent can
//     write, choosing a program from git's settings), and when a .gitattributes
//     file in the working folder, saved in git or not, names one for a file
//     the merge writes.
//   * Nothing lands in the main folder that would change the toolkit's own
//     files there (under .agents/ and .codex/): the scripts Codex's rules let
//     out of the sandbox, and the rules themselves. land refuses a branch that
//     changes one, and pull refuses to move main to a commit that does.
//   * The landing message is read here, from a plain file inside the project,
//     and handed to git as text.
//   * temp-copy marks the side copy it makes inside git's own folder, which the
//     sandbox keeps locked, and drop-temp removes only a side copy that carries
//     the mark. drop-branch deletes only a branch whose every commit main
//     holds, then with git's own safe delete; that delete alone would let a
//     pushed branch go once the host holds it.
//   * pull talks only to `origin`, with the checks the host-read script makes
//     for a fetch, and only ever moves main forward.
//   * land and pull write no file in the main folder, which cannot be held
//     (issue #318): they move main and git's record of the files, inside
//     git's own folder, and print `next, inside the sandbox: git apply
//     .git/tk-pending/files.patch`, which brings the files in from inside the
//     sandbox. Until those files are in place, the next land, pull or
//     keep-note refuses and names the apply again.
//   * mark and style write one git setting each, of a fixed name and a checked
//     value. record-cut starts the copy's own merge-check.js, by its full path
//     with fixed arguments, and is refused on Windows, where that script starts
//     git by its bare name.
// What it relies on is what the checkpoint script relies on: Codex's sandbox
// keeping .agents/ and .codex/ read-only, and Codex's handling of a typed line.
// The maintainer's sandbox test, scripts/probe-codex-access.js, measures both,
// and tries each of this script's defences with the defence off first.
//
// Contract: stdout = one line that says what was done (`merged main into
// <branch>: <commit>`, `merge stopped on conflicts: <files>`, `kept <side> of
// <path>`, `merge finished: <commit>`, `merge given up`, `landed <branch> on
// <main>: <commit>`, `note recorded on <main>: <commit>`, `temporary side copy made: <folder>`, `temporary side copy
// removed: <folder>`, `branch deleted: <branch>`, `main moved to <commit>`,
// `cut point: <commit>`, `landing mark: <commit>`, `landing style: <style>`),
// or the lines of `where` and `help`; land and pull add a second line, `next,
// inside the sandbox: git apply <patch>`, when files change, and merge-main,
// take and abort-merge add `next, inside the sandbox: git -C <side copy> apply
// <patch>` (issue #320); stderr = one line
// that starts `land.js: `.
// Exit 0 done (a merge that stopped on conflicts included: stdout says so); 1
// git failed and nothing was landed; 2 refused (`land.js: refused: <why>`); 3
// `where` found no rule for this copy.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { kit } = require('./outside-git.js');

const RULES_REL = '.codex/rules/tk-landing.rules';
// The hooks git may run during a merge, a commit, a checkout or a fetch.
const HOOKS = ['pre-merge-commit', 'pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'post-merge', 'post-checkout', 'post-index-change', 'post-rewrite', 'reference-transaction'];
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;
const STYLES = ['local-merge', 'host-merge', 'host-squash'];
const MAX_MESSAGE_BYTES = 64 * 1024;
const TEMP_MARK = 'tk-temp-copy';
const USAGE = 'run it with `help` for the forms';
const HELP = [
  'The landing skill\'s git commands, and the action that carries each. <name> is a side copy\'s folder name under .claude/worktrees/.',
  '  git merge --no-ff --no-edit <main>, in the branch\'s side copy    merge-main <name>          (origin\'s main: merge-main <name> origin)',
  '  git checkout --theirs|--ours -- <path>                           take <name> theirs|ours <path>',
  '  git checkout <main> -- <path>                                    take <name> main <path>',
  '  git add <fixed files>, then git commit --no-edit                 finish-merge <name> -- <path> [<path> ...]',
  '  git merge --abort                                                abort-merge <name>',
  '  git merge --no-ff -F <file> <branch>, on main                    land <branch> --message-file <file>   (write the file inside this project, reports/landing-message.txt say, not in the temp folder)',
  '  git commit --allow-empty -F <file>, on main                      keep-note --message-file <file>       (the file inside this project, as for land)',
  '  git worktree add .claude/worktrees/merge-<N> <branch>            temp-copy <N> <branch>     (main\'s own: temp-copy main <main>; the check copy: temp-copy main-check origin/<main>)',
  '  git worktree remove .claude/worktrees/merge-<N>                  drop-temp <N>',
  '  git branch -d <branch>                                           drop-branch <branch>',
  '  git pull --ff-only origin <main>                                 pull',
  '  merge-check.js --record-cut <branch>                             record-cut <branch>',
  '  merge-check.js --mark <commit>                                   mark <commit>',
  '  merge-check.js --style <style>                                   style <style>',
  'land and pull change only git\'s own records in the main folder and end by printing `next, inside the sandbox: git apply .git/tk-pending/files.patch`: run that git apply next, as printed, on a line of its own (it runs inside the sandbox and needs no rule). Until the files are in place, the next land, pull, keep-note or checkpoint in the main folder refuses and prints it again.',
  'merge-main, take and abort-merge do the same in the side copy and end by printing `next, inside the sandbox: git -C .claude/worktrees/<name> apply <patch>`: run it next, as printed, on a line of its own, from the main folder. A merge that stops on conflicts brings the files with their conflict markers that way. Until the files are in place, the next step in that side copy refuses and prints it again.',
  'A checkpoint inside the side copy (the changelog block, a rebuild) is saved with the checkpoint command and `--in <the side copy\'s folder>`. A fetch goes through host-read.js (`fetch`, or `fetch <branch>` for a branch this machine does not have yet). The push and the merge on the host are typed as plain git and gh commands and ask.',
];

function main() {
  const k = kit('land.js', __filename);
  const { root, refuse, gitFailed, git, ask, out } = k;
  const args = process.argv.slice(2);
  const action = args[0];

  if (action === 'help') {
    if (args.length !== 1) refuse(USAGE);
    console.log(HELP.join('\n'));
    process.exit(0);
  }
  if (action === 'where') {
    if (args.length !== 1) refuse(USAGE);
    const words = k.ruleWords(RULES_REL);
    if (words === null) {
      console.log('No Codex rule names this script in this folder, so Codex will ask before each step of a landing that writes git\'s folder: use git as the landing skill says and let the user approve each one. The plugin\'s setup command, run in Claude Code in this project\'s main folder, writes the rule (it is written per machine and never saved in git).');
      process.exit(3);
    }
    const command = k.typed(words[0]) + ' ' + k.typed(words[1]);
    console.log('The local part of a landing: type this command as it is printed, on a line of its own, from this project\'s main folder, with the action for the step. `help` lists the action for each git command the landing skill names:');
    console.log('  ' + command + ' help');
    console.log('  ' + command + ' <action> ...');
    process.exit(0);
  }
  const ACTIONS = ['merge-main', 'take', 'finish-merge', 'abort-merge', 'land', 'keep-note', 'temp-copy', 'drop-temp', 'drop-branch', 'pull', 'record-cut', 'mark', 'style'];
  if (!ACTIONS.includes(action)) refuse(USAGE);

  const gitDir = k.mainFolder(HOOKS, 'do this step of the landing');
  const commitOf = (ref) => { const r = git(['rev-parse', '--verify', '-q', ref + '^{commit}']); return r.status === 0 ? out(r) : null; };
  const branchExists = (name) => ask(['show-ref', '--verify', '--quiet', 'refs/heads/' + name]).status === 0;
  const branchName = (given, what) => {
    if (typeof given !== 'string' || !BRANCH.test(given) || given.includes('..') || given.includes('//') || given.endsWith('/') || given.endsWith('.lock') || given.endsWith('.')) {
      refuse(what + ' must be a branch name in letters, digits, dots, dashes, underscores and slashes: ' + (String(given).startsWith('-') ? 'an argument may not start with a dash' : given));
    }
    return given;
  };
  // The default branch, as the landing checks script reads it: the remote's
  // default branch as the local branch of that name, else main, else master.
  const main = (() => {
    const head = ask(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
    if (head.status === 0 && out(head)) { const local = out(head).replace(/^[^/]+\//, ''); if (branchExists(local)) return local; }
    for (const b of ['main', 'master']) if (branchExists(b)) return b;
    return refuse('this repository\'s default branch could not be told: ask the user to do this step of the landing');
  })();
  // The working copy tracked files must be as the last checkpoint left them.
  const clean = (there, cwd, where) => {
    const r = git((there || []).concat(['status', '--porcelain', '--untracked-files=no']), null, cwd);
    if (r.status !== 0) gitFailed('git could not read ' + where, r);
    if (out(r) !== '') refuse(where + ' holds changes that are not saved as a checkpoint: save them first, or ask the user');
  };
  // The main folder, on main and clean: where a landing and a pull happen.
  const onMain = () => {
    const at = ask(['symbolic-ref', '--quiet', '--short', 'HEAD']);
    if (at.status !== 0 || out(at) !== main) refuse('the project\'s main folder is not on ' + main + ', so nothing lands here: ask the user');
    // The files of an earlier landing, pull or undo must be in place first.
    k.settlePending(gitDir, 'do this step of the landing');
    k.refuseFolderDrivers(null, root, 'do this step of the landing');
    clean(null, root, 'the main folder');
  };
  const merging = (copy) => fs.existsSync(path.join(copy.admin, 'MERGE_HEAD'));
  // A commit message, read here from a plain file inside the project and
  // handed to git as text, so git opens no file the caller named.
  const messageFrom = (given) => {
    const rel = k.heldPath(root, [gitDir], given, 'the message file');
    let st = null;
    try { st = fs.lstatSync(path.join(root, rel)); } catch (e) { st = null; }
    if (st === null || !st.isFile()) refuse('the message file is not a file in this project: ' + given + ' (write it inside the project, not in the temp folder)');
    if (st.size > MAX_MESSAGE_BYTES) refuse('the message file is over ' + MAX_MESSAGE_BYTES + ' bytes');
    const message = fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n').trim();
    if (message === '' || message.includes('\0')) refuse('the message file holds no message');
    return message;
  };
  const sideName = (given) => { if (typeof given !== 'string' || !FOLDER_NAME.test(given)) refuse('a side copy is named by its folder name under .claude/worktrees/, with no slash: ' + given); return given; };

  if (action === 'style') {
    if (args.length !== 2 || !STYLES.includes(args[1])) refuse('style takes one of ' + STYLES.join(', '));
    const r = git(['config', 'tk.mergeStyle', args[1]]);
    if (r.status !== 0) gitFailed('git did not record the landing style', r);
    console.log('landing style: ' + args[1]);
    process.exit(0);
  }
  if (action === 'mark') {
    if (args.length !== 2) refuse('mark takes one commit: ' + USAGE);
    const given = args[1];
    if (!/^[0-9a-f]{7,40}$/.test(given) && given !== main && given !== 'origin/' + main) refuse('mark takes a commit as 7 to 40 hex digits, or ' + main + ', or origin/' + main);
    const sha = commitOf(/^[0-9a-f]{7,40}$/.test(given) ? given : (given === main ? 'refs/heads/' + main : 'refs/remotes/origin/' + main));
    if (sha === null) refuse('no commit ' + given + ' in this project');
    const r = git(['config', 'tk.landingChecked', sha]);
    if (r.status !== 0) gitFailed('git did not record the landing mark', r);
    console.log('landing mark: ' + sha);
    process.exit(0);
  }
  if (action === 'record-cut') {
    if (args.length !== 2) refuse('record-cut takes one branch: ' + USAGE);
    const branch = branchName(args[1], 'the branch');
    if (!branchExists(branch)) refuse('no branch ' + branch + ' in this project');
    const have = ask(['config', '--get', 'branch.' + branch + '.tkCut']);
    if (have.status === 0 && /^[0-9a-f]{40}$/.test(out(have))) { console.log('cut point: ' + out(have) + ' (already recorded)'); process.exit(0); }
    if (process.platform === 'win32') refuse('on Windows the landing checks script starts git by its bare name, which is not safe outside the sandbox: ask the user to run merge-check.js --record-cut ' + branch);
    const r = spawnSync(process.execPath, [path.join(k.scriptsDir, 'merge-check.js'), '--record-cut', branch], { cwd: root, env: k.ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    let cut = null;
    try { cut = JSON.parse(r.stdout || '').cut || null; } catch (e) { cut = null; }
    if (r.status !== 0 || !cut) gitFailed('the cut point was not recorded', r);
    console.log('cut point: ' + cut);
    process.exit(0);
  }

  if (action === 'drop-branch') {
    if (args.length !== 2) refuse('drop-branch takes one branch: ' + USAGE);
    const branch = branchName(args[1], 'the branch');
    if (branch === main) refuse(main + ' is the default branch and is never deleted here');
    if (!branchExists(branch)) refuse('no branch ' + branch + ' in this project');
    // Main must hold every commit of the branch. Git's own safe delete asks a
    // branch's upstream instead when it has one, so on its own it would let a
    // pushed branch go whose work main still lacks.
    if (git(['merge-base', '--is-ancestor', 'refs/heads/' + branch, 'refs/heads/' + main]).status !== 0) {
      refuse('branch ' + branch + ' holds work ' + main + ' does not have, so it is kept: ask the user');
    }
    const r = git(['branch', '-d', '--', branch]);
    if (r.status !== 0) gitFailed('git kept the branch (it holds work ' + main + ' does not have, or a side copy is on it)', r);
    console.log('branch deleted: ' + branch);
    process.exit(0);
  }

  if (action === 'temp-copy') {
    if (args.length !== 3 || !FOLDER_NAME.test(args[1])) refuse('temp-copy takes a label and a branch: ' + USAGE);
    const folder = path.join(k.base, 'merge-' + args[1]);
    const detached = args[2] === 'origin/' + main;
    const branch = detached ? null : branchName(args[2], 'the branch');
    if (!detached && !branchExists(branch)) refuse('no branch ' + branch + ' in this project');
    const tip = commitOf(detached ? 'refs/remotes/origin/' + main : 'refs/heads/' + branch);
    if (tip === null) refuse('no commit for ' + args[2] + ' in this project');
    k.holdBase(true);
    // Made at the holding place inside git's own folder and moved into place
    // after (issue #318), so a link put at the name meanwhile gets nothing.
    const held = k.holdNew(gitDir, 'merge-' + args[1]);
    let there = null;
    try { there = fs.lstatSync(folder); } catch (e) { there = null; }
    if (there !== null) refuse('.claude/worktrees/merge-' + args[1] + ' is already there');
    k.refuseTreeDrivers(gitDir, tip, false, 'make this side copy');
    // Full-path links whatever the user's settings say: the copy moves after it is made.
    const made = git(['-c', 'worktree.useRelativePaths=false', 'worktree', 'add', '-q'].concat(detached ? ['--detach', held.held, tip] : [held.held, branch]));
    if (made.status !== 0) gitFailed('git did not make the temporary side copy', made);
    // The mark goes into git's own records of the side copy, where the sandbox
    // cannot write: drop-temp removes only a side copy that carries it.
    const admin = held.admin();
    if (admin === null) gitFailed('git made the temporary side copy but keeps no record of it', made);
    fs.writeFileSync(path.join(admin, TEMP_MARK), 'made by land.js temp-copy\n');
    held.settle();
    console.log('temporary side copy made: ' + folder + (detached ? ' at origin/' + main : ' on branch ' + branch));
    process.exit(0);
  }
  if (action === 'drop-temp') {
    if (args.length !== 2 || !FOLDER_NAME.test(args[1])) refuse('drop-temp takes the label temp-copy was given: ' + USAGE);
    const copy = k.sideCopy(gitDir, 'merge-' + args[1]);
    if (!fs.existsSync(path.join(copy.admin, TEMP_MARK))) refuse('.claude/worktrees/merge-' + args[1] + ' was not made by this script\'s temp-copy, so it is left alone');
    // No file of it is deleted from here (issue #320): git's records of it are
    // cleared and the folder goes by the printed line, run inside the sandbox.
    // With no check for changes, as the landing skill forces the removal of a
    // side copy the run itself made: an install or a copied settings file may
    // have left some.
    const next = k.dropRecords(gitDir, copy, 'remove this temporary side copy');
    console.log('temporary side copy removed: ' + copy.place);
    console.log(next);
    process.exit(0);
  }

  if (action === 'pull') {
    if (args.length !== 1) refuse('pull takes no other word: ' + USAGE);
    onMain();
    k.originForFetch('pull');
    const fetched = git(k.NO_PROGRAM_TRANSPORT.concat(['fetch', '--no-recurse-submodules', 'origin']));
    if (fetched.status !== 0) gitFailed('git fetch failed, so main was not moved', fetched);
    const theirs = commitOf('refs/remotes/origin/' + main);
    if (theirs === null) refuse('origin has no ' + main + ' to move to');
    // Moving main forward brings the incoming files, by the printed apply.
    const ours = commitOf('HEAD');
    // Main already holds origin's commit, with checkpoints not pushed yet:
    // nothing to bring, as `git pull --ff-only` says.
    if (theirs !== ours && git(['merge-base', '--is-ancestor', theirs, ours]).status === 0) {
      console.log('main already holds origin\'s ' + main + ': nothing moved');
      process.exit(0);
    }
    const locked = k.lockedChanges([ours], theirs);
    if (locked.length) refuse('origin\'s ' + main + ' changes the toolkit\'s own files in .agents/ or .codex/ (' + k.few(locked) + '), which Codex\'s rules trust, so main is not moved from here: ask the user to pull themselves');
    k.refuseTreeDrivers(gitDir, theirs, false, 'pull');
    k.refuseWorkDrivers(null, root, k.changedPaths(ours, theirs), false, 'pull');
    if (theirs !== ours) {
      const forward = git(['merge-base', '--is-ancestor', ours, theirs]);
      if (forward.status !== 0) gitFailed('main could not be moved forward to origin\'s (they have grown apart), so nothing was changed', forward);
    }
    // Only git's own records move (issue #318); the files follow by the apply.
    const next = theirs === ours ? null : k.moveBranch(gitDir, ours, theirs, 'pull', 'pull');
    console.log('main moved to ' + theirs);
    if (next) console.log(next);
    process.exit(0);
  }

  if (action === 'land') {
    if (args.length !== 4 || args[2] !== '--message-file') refuse('land takes a branch and its message file: land <branch> --message-file <file>');
    const branch = branchName(args[1], 'the branch');
    if (branch === main) refuse(main + ' cannot land on itself');
    if (!branchExists(branch)) refuse('no branch ' + branch + ' in this project');
    onMain();
    const message = messageFrom(args[3]);
    const ours = commitOf('HEAD');
    const theirs = commitOf('refs/heads/' + branch);
    // The changes the branch made since it was cut, against every cut point
    // git finds: one under .agents/ or .codex/ never lands from here.
    const bases = out(git(['merge-base', '--all', ours, theirs])).split('\n').filter(Boolean);
    const locked = k.lockedChanges(bases.length ? bases : [ours], theirs);
    if (locked.length) refuse('branch ' + branch + ' changes the toolkit\'s own files in .agents/ or .codex/ (' + k.few(locked) + '), which Codex\'s rules trust, so it does not land from here: ask the user to land it themselves');
    k.refuseTreeDrivers(gitDir, ours, true, 'land this branch');
    k.refuseTreeDrivers(gitDir, theirs, true, 'land this branch');
    k.refuseWorkDrivers(null, root, k.changedPaths(ours, theirs), true, 'land this branch');
    // The merge is worked out with no working folder and made as a commit with
    // main and the branch as its parents, as `git merge --no-ff` makes it; a
    // merge that conflicts lands nothing. Only git's own records then move
    // (issue #318); the files follow by the apply.
    const tree = k.mergeTree([ours, theirs], 'the branch did not merge into ' + main + ' cleanly, so nothing landed (merge ' + main + ' into the branch first)', 'land this branch');
    const made = git(['commit-tree', tree, '-p', ours, '-p', theirs, '-m', message]);
    if (made.status !== 0 || !/^[0-9a-f]{40,64}$/.test(out(made))) gitFailed('git did not make the landing commit, so nothing landed', made);
    const landed = out(made);
    const next = k.moveBranch(gitDir, ours, landed, 'landing', 'land this branch');
    console.log('landed ' + branch + ' on ' + main + ': ' + landed);
    if (next) console.log(next);
    process.exit(0);
  }

  if (action === 'keep-note') {
    if (args.length !== 3 || args[1] !== '--message-file') refuse('keep-note takes its message file: keep-note --message-file <file>');
    onMain();
    const message = messageFrom(args[2]);
    // An empty commit: onMain found nothing staged or changed, so main's files
    // stay exactly as they are and only the message is new.
    const made = git(['commit', '-q', '--allow-empty', '-m', message]);
    if (made.status !== 0) gitFailed('git did not record the note on ' + main, made);
    console.log('note recorded on ' + main + ': ' + commitOf('HEAD'));
    process.exit(0);
  }

  // --- the actions inside a side copy ---------------------------------------------
  // None of them writes the side copy's files (issue #320). A program already
  // working inside a side copy keeps write access to it wherever the copy is
  // moved (measured on Codex 0.172.0), so, as in the main folder, these steps
  // change only git's own records and leave the files to the one line they
  // print, `git -C .claude/worktrees/<name> apply <patch>`, which runs inside
  // the sandbox. Until it has run, the next step in that side copy refuses and
  // prints it again (the shared module's settlePending). Reading the side
  // copy's files stays here: the sandbox can read the whole disk anyway.
  const copy = k.sideCopy(gitDir, sideName(args[1]));
  const at = k.place(gitDir, copy);
  const inCopy = (a, more, input) => git(copy.there.concat(a), more, copy.folder, input);
  const LITERAL = { GIT_LITERAL_PATHSPECS: '1' };
  if (copy.branch === null && action !== 'abort-merge') refuse('.claude/worktrees/' + copy.name + ' is on no branch, so there is nothing to bring up to date');
  k.refuseFolderDrivers(copy.there, copy.folder, 'do this step of the landing');
  // The object name git uses for "no file" in its record of the files.
  const ZERO = '0'.repeat((copy.head || '').length === 64 ? 64 : 40);
  // The files git keeps beside a stopped merge, in the side copy's records folder.
  const MERGE_FILES = ['MERGE_HEAD', 'MERGE_MSG', 'MERGE_MODE', 'AUTO_MERGE'];
  const listOf = (r) => (r.stdout || '').split('\0').filter(Boolean);

  // A tree made from `baseTree` (or from nothing) with `changes` applied, each
  // { path, entry } where entry is { mode, oid } or null for no file there.
  // Built in an index file of this run's own inside git's folder, so git's
  // record of the side copy's files is not touched; cleared before any refusal.
  function treeFrom(baseTree, changes) {
    const index = path.join(gitDir, 'tk-land-index-' + process.pid);
    const own = Object.assign({ GIT_INDEX_FILE: index }, LITERAL);
    let failure = null;
    let tree = null;
    try {
      fs.rmSync(index, { force: true });
      const read = git(['read-tree'].concat(baseTree ? [baseTree] : ['--empty']), own);
      if (read.status !== 0) failure = ['git could not read the tree, so nothing was changed', read];
      const lines = changes.map(c => (c.entry ? c.entry.mode + ' ' + c.entry.oid : '0 ' + ZERO) + '\t' + c.path);
      if (!failure && lines.length) {
        const u = git(['update-index', '-z', '--index-info'], own, null, lines.join('\0') + '\0');
        if (u.status !== 0) failure = ['git could not record the files, so nothing was changed', u];
      }
      if (!failure) {
        const w = git(['write-tree'], own);
        if (w.status !== 0) failure = ['git could not write the tree, so nothing was changed', w]; else tree = out(w);
      }
    } finally {
      try { fs.rmSync(index, { force: true }); } catch (e) { /* nothing to clear */ }
      try { fs.rmSync(index + '.lock', { force: true }); } catch (e) { /* nothing to clear */ }
    }
    if (failure) gitFailed(failure[0], failure[1]);
    return tree;
  }
  // The side copy's file at `rel` as git would save it, { mode, oid }, or null
  // when there is none. Its bytes are read here and written to git's object
  // store, never back to the side copy.
  function workingEntry(rel) {
    const abs = path.join(copy.folder, rel);
    let st = null;
    try { st = fs.lstatSync(abs); } catch (e) { return null; }
    let bytes;
    let mode;
    if (st.isSymbolicLink()) { bytes = Buffer.from(fs.readlinkSync(abs)); mode = '120000'; }
    else if (st.isFile()) { bytes = fs.readFileSync(abs); mode = (st.mode & 0o111) ? '100755' : '100644'; }
    else return null;
    const h = git(['hash-object', '-w', '--no-filters', '--stdin'], null, null, bytes);
    if (h.status !== 0) gitFailed('git could not read ' + rel + ', so nothing was changed', h);
    return { mode, oid: out(h) };
  }
  // The versions git records for a file of a stopped merge: stage -> { mode, oid }.
  function stagesOf(rel) {
    const r = inCopy(['ls-files', '-s', '-z', '--', rel], LITERAL);
    if (r.status !== 0) gitFailed('git could not read its record of ' + rel + ', so nothing was changed', r);
    const found = {};
    for (const e of listOf(r)) {
      const m = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]*)$/.exec(e);
      if (m && m[4] === rel) found[m[3]] = { mode: m[1], oid: m[2] };
    }
    return found;
  }

  if (action === 'merge-main') {
    if (args.length > 3 || (args.length === 3 && args[2] !== 'origin')) refuse('merge-main takes a side copy\'s folder name, and the word origin for origin\'s main: ' + USAGE);
    if (copy.branch === main) refuse('this side copy is on ' + main + ' itself');
    if (merging(copy)) refuse('a merge is already stopped in this side copy: fix its files and run finish-merge, or abort-merge');
    // The files of an earlier undo, merge or abort must be in place first, as
    // in the main folder: until then git's record is ahead of them, and the
    // check for unsaved work would ask for a save instead of naming the line.
    k.settlePending(at, 'merge main in');
    clean(copy.there, copy.folder, 'the side copy');
    const theirs = commitOf(args[2] === 'origin' ? 'refs/remotes/origin/' + main : 'refs/heads/' + main);
    if (theirs === null) refuse('no ' + (args[2] === 'origin' ? 'origin/' : '') + main + ' in this project');
    const ours = copy.head;
    k.refuseTreeDrivers(gitDir, ours, true, 'merge main in');
    k.refuseTreeDrivers(gitDir, theirs, true, 'merge main in');
    k.refuseWorkDrivers(copy.there, copy.folder, k.changedPaths(ours, theirs), true, 'merge main in');
    // Main is already in the branch: nothing changes, as git merge says.
    if (git(['merge-base', '--is-ancestor', theirs, ours]).status === 0) {
      console.log('merged ' + main + ' into ' + copy.branch + ': ' + ours);
      process.exit(0);
    }
    // Git's own merge, worked out with no working folder. HEAD is named
    // through the side copy's own records, so a conflict's markers carry the
    // labels `git merge` gives them (measured, #320).
    const mt = inCopy(['merge-tree', '--write-tree', '-z', 'HEAD', theirs]);
    const parts = (mt.stdout || '').split('\0');
    const tree = parts[0];
    if ((mt.status !== 0 && mt.status !== 1) || !/^[0-9a-f]{40,64}$/.test(tree)) {
      refuse('this git cannot merge without writing the folder\'s files (git merge-tree --write-tree, in git 2.38 and later), so nothing was changed: ask the user to merge main in');
    }
    // The message `git merge --no-ff --no-edit <commit>` writes.
    const message = 'Merge commit \'' + theirs + '\' into ' + copy.branch;
    if (mt.status === 0) {
      const made = git(['commit-tree', tree, '-p', ours, '-p', theirs, '-m', message]);
      if (made.status !== 0 || !/^[0-9a-f]{40,64}$/.test(out(made))) gitFailed('git did not make the merge commit, so nothing was changed', made);
      const next = k.moveBranch(at, ours, out(made), 'merge', 'merge main in');
      console.log('merged ' + main + ' into ' + copy.branch + ': ' + out(made));
      if (next) console.log(next);
      process.exit(0);
    }
    // A conflict: the stopped merge `git merge` leaves, built from git's own
    // records alone (measured against git's own, #320). The branch stays where
    // it is; git's record of the files takes the merged tree, with each
    // conflicted file's versions as its stages; MERGE_HEAD and the rest go in
    // the side copy's records folder; the files, conflict markers included,
    // come by the printed line.
    const stages = [];
    for (const e of parts.slice(1)) { if (e === '') break; stages.push(e); }
    const conflicted = [...new Set(stages.map(e => e.slice(e.indexOf('\t') + 1)))].sort();
    const changed = k.changedPaths(ours, tree);
    k.refuseInTheWay(at, changed, 'merge', 'merge main in');
    k.writePending(at, ours, tree, ours, changed, 'merge');
    const undo = (what, r) => {
      inCopy(['read-tree', ours]);
      fs.rmSync(at.pend, { recursive: true, force: true });
      for (const f of MERGE_FILES) fs.rmSync(path.join(copy.admin, f), { force: true });
      gitFailed(what + ', so nothing was changed', r);
    };
    const read = inCopy(['read-tree', tree]);
    if (read.status !== 0) undo('git could not record the merged files', read);
    const info = conflicted.map(x => '0 ' + ZERO + '\t' + x).concat(stages).join('\0') + '\0';
    const staged = inCopy(['update-index', '-z', '--index-info'], LITERAL, info);
    if (staged.status !== 0) undo('git could not record the conflicted files', staged);
    fs.writeFileSync(path.join(copy.admin, 'MERGE_HEAD'), theirs + '\n');
    fs.writeFileSync(path.join(copy.admin, 'MERGE_MODE'), 'no-ff');
    fs.writeFileSync(path.join(copy.admin, 'MERGE_MSG'), message + '\n\n# Conflicts:\n' + conflicted.map(x => '#\t' + x).join('\n') + '\n');
    const orig = inCopy(['update-ref', 'ORIG_HEAD', ours]);
    if (orig.status !== 0) undo('git could not record where the branch was', orig);
    console.log('merge stopped on conflicts: ' + conflicted.join(', '));
    console.log('next, inside the sandbox: ' + k.applyLine(at));
    process.exit(0);
  }
  if (action === 'abort-merge') {
    if (args.length !== 2) refuse('abort-merge takes a side copy\'s folder name: ' + USAGE);
    if (!merging(copy)) refuse('no merge is stopped in this side copy');
    // The paths the stopped merge touched: those git's record of the files, or
    // the files themselves, hold otherwise than HEAD, among the paths main
    // changed since the two met, which are all a merge can bring. The files
    // are put back to HEAD by the printed line, from what they hold now, so a
    // merge whose own line never ran gives up with nothing to bring, and an
    // edit made meanwhile to a file the merge never brought is kept, as git's
    // own abort keeps it.
    const headNow = out(inCopy(['rev-parse', 'HEAD']));
    const headTree = out(git(['rev-parse', headNow + '^{tree}']));
    const cached = inCopy(['diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD'], LITERAL);
    const worked = inCopy(['diff', '--name-only', '-z', '--no-renames', 'HEAD'], LITERAL);
    if (cached.status !== 0 || worked.status !== 0) gitFailed('git could not read the merge\'s files, so nothing was changed', cached.status !== 0 ? cached : worked);
    const theirs = fs.readFileSync(path.join(copy.admin, 'MERGE_HEAD'), 'utf8').trim();
    const met = git(['merge-base', headNow, theirs]);
    if (met.status !== 0) gitFailed('git could not find where the branch and main met, so nothing was changed', met);
    const brought = new Set(k.changedPaths(out(met), theirs));
    const touched = [...new Set(listOf(cached).concat(listOf(worked)))].filter(x => brought.has(x)).sort();
    const now = treeFrom(headNow, touched.map(x => ({ path: x, entry: workingEntry(x) })));
    const paths = now === headTree ? [] : k.changedPaths(now, headTree);
    const reset = inCopy(['read-tree', '--reset', headNow]);
    if (reset.status !== 0) gitFailed('git could not give the merge up', reset);
    for (const f of MERGE_FILES) fs.rmSync(path.join(copy.admin, f), { force: true });
    // Any earlier pending record (the merge's, a take's) goes with the merge.
    k.writePending(at, now, headTree, headNow, paths, 'abort', true);
    console.log('merge given up');
    if (paths.length) console.log('next, inside the sandbox: ' + k.applyLine(at));
    process.exit(0);
  }
  // Refused when git would run a filter on one of these files of the side copy.
  const refuseFilters = (files) => {
    const r = inCopy(['check-attr', '-z', 'filter', '--'].concat(files), LITERAL);
    if (r.status !== 0) gitFailed('git could not read the attributes of the paths, so nothing was changed', r);
    const parts = (r.stdout || '').split('\0');
    for (let i = 0; i + 2 < parts.length; i += 3) {
      if (!['unspecified', 'unset'].includes(parts[i + 2])) refuse(parts[i] + ' passes through a content filter (' + parts[i + 2] + ', from a .gitattributes line), a program that would run outside Codex\'s sandbox: ask the user to do this step of the landing');
    }
  };
  if (action === 'take') {
    if (args.length !== 4 || !['ours', 'theirs', 'main'].includes(args[2])) refuse('take takes a side copy, one of ours, theirs or main, and one path: ' + USAGE);
    const file = k.heldPath(copy.folder, [gitDir, copy.admin], args[3], 'the path');
    // This file is the take's to set, over a stopped merge's markers or an
    // earlier take of it; any other file still waiting holds the take up.
    k.settlePending(at, 'do this step of the landing', { paths: [file], over: ['merge', 'take'] });
    refuseFilters([file]);
    let chosen = null;
    if (args[2] === 'main') {
      const t = git(['ls-tree', '-z', 'refs/heads/' + main, '--', file], LITERAL);
      if (t.status !== 0) gitFailed('git could not read ' + main + '\'s ' + file + ', so nothing was changed', t);
      const m = /^(\d+) (\w+) ([0-9a-f]+)\t/.exec(listOf(t)[0] || '');
      if (m && m[2] !== 'blob') refuse(file + ' on ' + main + ' is not a file, so it is not taken from here: ask the user');
      chosen = m ? { mode: m[1], oid: m[3] } : null;
    } else {
      const st = stagesOf(file);
      if (!Object.keys(st).length || st['0']) refuse(file + ' holds no conflict, so there is no ' + args[2] + ' side to take');
      chosen = st[args[2] === 'ours' ? '2' : '3'] || null;
    }
    // As `git checkout <main> -- <path>`, taking main's file also records it
    // as git's version of the file; taking a side leaves the conflict to
    // finish-merge, as `git checkout --ours|--theirs` does.
    if (args[2] === 'main') {
      const lines = ['0 ' + ZERO + '\t' + file].concat(chosen ? [chosen.mode + ' ' + chosen.oid + '\t' + file] : []);
      const r = inCopy(['update-index', '-z', '--index-info'], LITERAL, lines.join('\0') + '\0');
      if (r.status !== 0) gitFailed('git could not record ' + main + '\'s ' + file + ', so nothing was changed', r);
    }
    const now = workingEntry(file);
    const from = treeFrom(null, now ? [{ path: file, entry: now }] : []);
    const to = treeFrom(null, chosen ? [{ path: file, entry: chosen }] : []);
    const headNow = out(inCopy(['rev-parse', 'HEAD']));
    k.writePending(at, from, to, headNow, from === to ? [] : [file], 'take', true);
    console.log('kept ' + (args[2] === 'main' ? main + '\'s file' : args[2]) + ' of ' + file);
    if (from !== to) console.log('next, inside the sandbox: ' + k.applyLine(at));
    process.exit(0);
  }
  // action === 'finish-merge'
  if (args.length > 2 && args[2] !== '--') refuse('finish-merge takes a side copy, then `--` and the fixed files: ' + USAGE);
  if (!merging(copy)) refuse('no merge is stopped in this side copy');
  const files = [...new Set(args.slice(3).map(p => k.heldPath(copy.folder, [gitDir, copy.admin], p, 'a fixed file')))];
  // The fixed files are the user's answer to the merge's markers, never to a
  // take whose line has not run: that one holds the finish up (#320).
  k.settlePending(at, 'do this step of the landing', { paths: files, over: ['merge'] });
  if (files.length) {
    refuseFilters(files);
    k.refuseNewNested(copy.there, copy.folder, files, LITERAL, 'do this step of the landing');
    const add = inCopy(['add', '-A', '--'].concat(files), LITERAL);
    if (add.status !== 0) gitFailed('git could not stage the fixed files, so the merge is still stopped', add);
  }
  const stuck = out(inCopy(['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
  if (stuck.length) refuse('these files still hold a conflict, so the merge is still stopped: ' + stuck.join(', '));
  // Git's own commit: it reads the files only, and writes git's folder.
  const done = inCopy(['commit', '-q', '--no-edit']);
  if (done.status !== 0) gitFailed('git did not finish the merge', done);
  const finished = out(inCopy(['rev-parse', 'HEAD']));
  console.log('merge finished: ' + finished);
  process.exit(0);
}

if (require.main === module) main();
