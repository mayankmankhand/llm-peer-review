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
//   * While an action works in a side copy, makes one or removes one, the copy
//     sits inside git's own folder (.git/tk-held/<name>), which a command
//     started in the sandbox cannot write (one already inside the copy still
//     can; see the kit's holding section), and goes back to its place after
//     (issue #318): a link a
//     program left running inside the sandbox swaps in at the name gets
//     nothing, and the copy stays held, with the run refused, when something
//     new sits in its place.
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
// inside the sandbox: git apply <patch>`, when files change; stderr = one line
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
    const found = k.sideCopy(gitDir, 'merge-' + args[1]);
    if (!fs.existsSync(path.join(found.admin, TEMP_MARK))) refuse('.claude/worktrees/merge-' + args[1] + ' was not made by this script\'s temp-copy, so it is left alone');
    // Held inside git's own folder while git removes it (issue #318).
    const copy = k.hold(gitDir, found);
    // Forced, as the landing skill says for a side copy the run itself made:
    // a dependency install or a copied settings file may have left changes.
    const r = git(['worktree', 'remove', '--force', copy.folder]);
    if (r.status !== 0) gitFailed('git did not remove the temporary side copy', r);
    copy.settle();
    console.log('temporary side copy removed: ' + copy.place);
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
  // Held inside git's own folder from here on (issue #318): every git call
  // below acts on it there, where a link swapped in at its name cannot reach,
  // and it goes back to its place when the action ends.
  const copy = k.hold(gitDir, k.sideCopy(gitDir, sideName(args[1])));
  const inCopy = (a, more) => git(copy.there.concat(a), more, copy.folder);
  if (copy.branch === null && action !== 'abort-merge') refuse('.claude/worktrees/' + copy.name + ' is on no branch, so there is nothing to bring up to date');
  k.refuseFolderDrivers(copy.there, copy.folder, 'do this step of the landing');

  if (action === 'merge-main') {
    if (args.length > 3 || (args.length === 3 && args[2] !== 'origin')) refuse('merge-main takes a side copy\'s folder name, and the word origin for origin\'s main: ' + USAGE);
    if (copy.branch === main) refuse('this side copy is on ' + main + ' itself');
    if (merging(copy)) refuse('a merge is already stopped in this side copy: fix its files and run finish-merge, or abort-merge');
    clean(copy.there, copy.folder, 'the side copy');
    const theirs = commitOf(args[2] === 'origin' ? 'refs/remotes/origin/' + main : 'refs/heads/' + main);
    if (theirs === null) refuse('no ' + (args[2] === 'origin' ? 'origin/' : '') + main + ' in this project');
    k.refuseTreeDrivers(gitDir, copy.head, true, 'merge main in');
    k.refuseTreeDrivers(gitDir, theirs, true, 'merge main in');
    k.refuseWorkDrivers(copy.there, copy.folder, k.changedPaths(copy.head, theirs), true, 'merge main in');
    const merged = inCopy(['merge', '--no-ff', '--no-edit', theirs]);
    if (merged.status !== 0) {
      const stuck = out(inCopy(['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
      if (!merging(copy) || !stuck.length) gitFailed('git did not merge ' + main + ' into ' + copy.branch + ', so nothing was changed', merged);
      copy.settle();
      console.log('merge stopped on conflicts: ' + stuck.join(', '));
      process.exit(0);
    }
    const now = out(inCopy(['rev-parse', 'HEAD']));
    copy.settle();
    console.log('merged ' + main + ' into ' + copy.branch + ': ' + now);
    process.exit(0);
  }
  if (action === 'abort-merge') {
    if (args.length !== 2) refuse('abort-merge takes a side copy\'s folder name: ' + USAGE);
    if (!merging(copy)) refuse('no merge is stopped in this side copy');
    const r = inCopy(['merge', '--abort']);
    if (r.status !== 0) gitFailed('git could not give the merge up', r);
    copy.settle();
    console.log('merge given up');
    process.exit(0);
  }
  // Refused when git would run a filter on one of these files of the side copy.
  const refuseFilters = (files) => {
    const r = inCopy(['check-attr', '-z', 'filter', '--'].concat(files), { GIT_LITERAL_PATHSPECS: '1' });
    if (r.status !== 0) gitFailed('git could not read the attributes of the paths, so nothing was changed', r);
    const parts = (r.stdout || '').split('\0');
    for (let i = 0; i + 2 < parts.length; i += 3) {
      if (!['unspecified', 'unset'].includes(parts[i + 2])) refuse(parts[i] + ' passes through a content filter (' + parts[i + 2] + ', from a .gitattributes line), a program that would run outside Codex\'s sandbox: ask the user to do this step of the landing');
    }
  };
  if (action === 'take') {
    if (args.length !== 4 || !['ours', 'theirs', 'main'].includes(args[2])) refuse('take takes a side copy, one of ours, theirs or main, and one path: ' + USAGE);
    const file = k.heldPath(copy.folder, [gitDir, copy.admin], args[3], 'the path');
    refuseFilters([file]);
    const r = args[2] === 'main'
      ? inCopy(['checkout', 'refs/heads/' + main, '--', file], { GIT_LITERAL_PATHSPECS: '1' })
      : inCopy(['checkout', '--' + args[2], '--', file], { GIT_LITERAL_PATHSPECS: '1' });
    if (r.status !== 0) gitFailed('git did not take that side of ' + file, r);
    copy.settle();
    console.log('kept ' + (args[2] === 'main' ? main + '\'s file' : args[2]) + ' of ' + file);
    process.exit(0);
  }
  // action === 'finish-merge'
  if (args.length > 2 && args[2] !== '--') refuse('finish-merge takes a side copy, then `--` and the fixed files: ' + USAGE);
  if (!merging(copy)) refuse('no merge is stopped in this side copy');
  const files = [...new Set(args.slice(3).map(p => k.heldPath(copy.folder, [gitDir, copy.admin], p, 'a fixed file')))];
  if (files.length) {
    refuseFilters(files);
    const add = inCopy(['add', '-A', '--'].concat(files), { GIT_LITERAL_PATHSPECS: '1' });
    if (add.status !== 0) gitFailed('git could not stage the fixed files, so the merge is still stopped', add);
  }
  const stuck = out(inCopy(['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
  if (stuck.length) refuse('these files still hold a conflict, so the merge is still stopped: ' + stuck.join(', '));
  const done = inCopy(['commit', '-q', '--no-edit']);
  if (done.status !== 0) gitFailed('git did not finish the merge', done);
  const finished = out(inCopy(['rev-parse', 'HEAD']));
  copy.settle();
  console.log('merge finished: ' + finished);
  process.exit(0);
}

if (require.main === module) main();
