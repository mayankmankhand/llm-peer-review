'use strict';
// outside-git.js - what the scripts that run outside Codex's sandbox share
// (issue #314, pass 2). Not a command: it is loaded by the checkpoint script
// and the host-read script, which a Codex rules file lets out of the sandbox
// by the plugin's own copy and the project's folder (issue #325). The side-copy
// and landing scripts that also loaded it were retired in #325's close-out.
// This file is named by no rule, so starting it by itself leaves nothing.
//
// Everything here serves one promise the callers make: an agent inside the
// sandbox chooses their arguments and can write every file in the working
// tree, and nothing it can write may get to run out here. So this module gives
// them, written once:
//   * the project: the folder named after --project for the plugin's copy, or
//     the one the calling script's copy sits in, never the folder it was
//     started in;
//   * git started by its full path with the checkpoint script's cleaned
//     environment, with hooks and the file-system monitor switched off;
//   * the refusal when a hook would run, when a file would pass through a
//     content filter or a merge driver of the project's own, when a folder is
//     reached through a link, and when a side copy is not one git itself lists;
//   * a side copy addressed by git's own records of it, so the `.git` file
//     inside the side copy, which the agent can rewrite, is never trusted;
//   * a new side copy made inside git's own folder and moved to its place
//     after (issue #318), so a link swapped in at its name, by a program the
//     agent left running, gets nothing;
//   * no file of the main folder or of an existing side copy written or
//     deleted at all (#318, #320): a landing, a pull, an undo, a side copy's
//     merge steps move only git's own records and leave the files to one `git
//     apply` run inside the sandbox, and a removal clears git's records and
//     leaves the folder to one `rm -r` run there. A program already working
//     inside a side copy keeps write access to it wherever it is moved
//     (measured on Codex 0.172.0), so moving one aside is no defence.
// Dependency-free beyond the checkpoint script beside it.

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { childEnv, findProgram, inside, realOrNull, staleNodeLine } = require('./checkpoint.js');

const COPY_PARTS = ['.agents', 'tk', 'scripts'];
const BUILT_IN = { filter: ['unspecified', 'unset'], merge: ['unspecified', 'set', 'unset', 'text', 'binary', 'union'] };

// The kit for one calling script: `script` is its file name (host-read.js), for
// its messages, and `filename` its own __filename. `proj`, when given, is the
// project the caller found with the checkpoint script's projectOf (issue
// #325): the plugin's copy of a script acts on the folder named after
// --project. Without it the project is the one the calling script's copy sits in.
function kit(script, filename, proj) {
  const refuse = (why) => { console.error(script + ': refused: ' + why); process.exit(2); };
  const gitFailed = (what, r) => {
    const said = String((r && (r.stderr || r.stdout)) || '').trim().split('\n').filter(Boolean).slice(-3).join(' | ');
    // Git's folder refusing a write means this run is inside Codex's sandbox:
    // the command was not typed the way `where` prints it, so no rule let it out.
    const locked = /Read-only file system|\.lock'?: (Permission denied|Operation not permitted)/.test(said)
      ? ' Git\'s folder is locked here, so this command ran inside the sandbox: run `node .agents/tk/scripts/' + script + ' where` and type the command exactly as it prints it, full paths included.' : '';
    console.error(script + ': ' + what + (said ? ': ' + said : '') + locked);
    process.exit(1);
  };

  // --- the project: the caller's, or where the calling script sits ---------------
  const self = proj ? proj.self : realOrNull(filename);
  const scriptsDir = self === null ? null : path.dirname(self);
  const root = proj ? proj.root : scriptsDir === null ? null : path.resolve(scriptsDir, '..', '..', '..');
  if (!proj && (root === null || path.join(root, ...COPY_PARTS) !== scriptsDir)) {
    refuse('this script acts only from a project\'s toolkit copy, at <project>/.agents/tk/scripts/' + script);
  }
  const ENV = childEnv(process.env, root);
  const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
  let gitProgram;
  // Git by its full path, in the project's main folder unless `cwd` says where.
  // `input`, when given, is the text or bytes git reads on its input
  // (update-index --index-info takes its entries there, hash-object --stdin a
  // file's bytes); otherwise git's input is closed.
  const start = (args, more, cwd, input) => {
    if (gitProgram === undefined) gitProgram = findProgram('git', ENV);
    if (gitProgram === null) refuse('no git program was found on the search path, outside the project and the temp folder, so nothing was changed');
    const fed = typeof input === 'string' || Buffer.isBuffer(input);
    return spawnSync(gitProgram, args, { cwd: cwd || root, env: more ? Object.assign({}, ENV, more) : ENV, encoding: 'utf8', stdio: [fed ? 'pipe' : 'ignore', 'pipe', 'pipe'], input: fed ? input : undefined, maxBuffer: 64 * 1024 * 1024 });
  };
  // The fixed tree git reads attributes from (issue #325), once the caller has
  // named it with fixAttributes: every git call of the run then reads the same
  // attributes its checks read, and none from the working folder.
  let attrWords = [];
  const fixAttributes = (tree) => { attrWords = ['--attr-source=' + tree]; };
  const git = (args, more, cwd, input) => start(QUIET.concat(attrWords, args), more, cwd, input);
  // Git with the switches but no fixed attribute tree, for a check that reads
  // one commit's own attributes (refuseTreeDrivers).
  const gitOwnAttrs = (args, more, cwd, input) => start(QUIET.concat(args), more, cwd, input);
  // A question about the project as it really is, asked without the switches.
  const ask = (args) => start(args);
  const out = (r) => (r.stdout || '').trim();

  // The two words a rules file names for a script, [node program, script], or
  // null when the file is absent, unreadable, or names another copy. This is
  // the shape the landing and side-copy routes' rules had; issue #325 withholds
  // both routes, and the two that ship (checkpoint, host reads) take the
  // four-word shape through the checkpoint script's ruleWords.
  function ruleWords(rulesRel) {
    let rules = '';
    try { rules = fs.readFileSync(path.join(root, rulesRel), 'utf8'); } catch (e) { rules = ''; }
    const named = /^\s*pattern\s*=\s*\[\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\s*,?\s*$/m.exec(rules);
    let words = null;
    try { words = named ? [JSON.parse(named[1]), JSON.parse(named[2])] : null; } catch (e) { words = null; }
    if (words === null || realOrNull(words[1]) !== self) return null;
    // Only a `where` asks this. A rule written under a node program that is gone
    // since (Node upgraded or moved, as a version manager does) names a command
    // that cannot run, so none is printed.
    if (realOrNull(words[0]) === null) {
      console.log(staleNodeLine(words[0]));
      process.exit(3);
    }
    return words;
  }
  // A word as it is typed in a shell line: bare when it needs no quoting.
  const typed = (word) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : "'" + word.split("'").join("'\\''") + "'");

  // --- the repository: this project's main folder ---------------------------------
  // Refused unless the project is the main folder of a git repository (a side
  // copy has no rules file, and these scripts never act from one), with no
  // hook in the way: `hooks` names the hooks git may run during this action
  // (null: the action starts no git that could run one). Returns git's own folder.
  function mainFolder(hooks, whatToAsk) {
    const gitDir = repoFolder();
    let dotGit = null;
    try { dotGit = fs.lstatSync(path.join(root, '.git')); } catch (e) { dotGit = null; }
    if (dotGit === null || !dotGit.isDirectory() || realOrNull(path.join(root, '.git')) !== gitDir) {
      refuse('this folder is itself a side copy: this command is typed from the project\'s main folder');
    }
    if (hooks !== null) refuseHooks(hooks, whatToAsk);
    return gitDir;
  }
  // The folder this copy sits in, as the top folder of a git repository: git's
  // own folder for it. The checkpoint script, which also acts from a project
  // that is itself a side copy, asks only this and the hooks below.
  function repoFolder() {
    const top = ask(['rev-parse', '--show-toplevel']);
    if (top.status !== 0 || realOrNull(out(top)) !== root) refuse('the folder this copy sits in is not the top folder of a git repository');
    const answer = ask(['rev-parse', '--absolute-git-dir']);
    const gitDir = answer.status === 0 ? realOrNull(out(answer)) : null;
    if (gitDir === null) refuse('git\'s own folder could not be found');
    return gitDir;
  }
  // Refused when the project keeps its hooks in a folder named by
  // core.hooksPath, or has one of these hooks, which git would run.
  function refuseHooks(hooks, whatToAsk) {
    // `git config --get` exits 0 when the key is set anywhere, 1 when it is not.
    if (ask(['config', '--get', 'core.hooksPath']).status !== 1) refuse('this project keeps its git hooks in a folder named by core.hooksPath, and a hook would run outside Codex\'s sandbox: ask the user to ' + whatToAsk);
    const hooksAnswer = ask(['rev-parse', '--git-path', 'hooks']);
    if (hooksAnswer.status !== 0) refuse('git\'s hooks folder could not be found');
    const hooksDir = path.resolve(root, out(hooksAnswer));
    const active = hooks.find(name => fs.existsSync(path.join(hooksDir, name)));
    if (active) refuse('this project has a ' + active + ' hook, which would run outside Codex\'s sandbox: ask the user to ' + whatToAsk);
  }

  // The folder that holds side copies, reached through no linked folder. With
  // `make` it is made when absent; without, false says it is not there.
  const base = path.join(root, '.claude', 'worktrees');
  function holdBase(make) {
    if (make) { try { fs.mkdirSync(base, { recursive: true }); } catch (e) { refuse('.claude/worktrees could not be made: ' + e.code); } }
    for (const dir of [path.join(root, '.claude'), base]) {
      let st = null;
      try { st = fs.lstatSync(dir); } catch (e) { st = null; }
      if (st === null) return false;
      if (!st.isDirectory()) refuse(path.relative(root, dir) + ' is not a plain folder of this project (a linked folder is refused)');
    }
    if (realOrNull(base) !== base) refuse('.claude/worktrees is reached through a linked folder');
    return true;
  }
  // The working copies git itself lists for this repository, the main folder
  // first: { dir, head, branch } (branch is null on a detached HEAD).
  function listed() {
    const r = git(['worktree', 'list', '--porcelain']);
    if (r.status !== 0) gitFailed('git could not list the side copies, so nothing was changed', r);
    return (r.stdout || '').split(/\n\n+/).map((block) => ({
      dir: (/^worktree (.+)$/m.exec(block) || [])[1] || null,
      head: (/^HEAD ([0-9a-f]{40})$/m.exec(block) || [])[1] || null,
      branch: (/^branch refs\/heads\/(.+)$/m.exec(block) || [])[1] || null,
    })).filter(w => w.dir !== null);
  }
  // The folder of git's own that holds the records of the side copy at
  // `folder`, found by its `gitdir` pointer (which git, and the holding below,
  // keep in git's folder, where the sandbox cannot write), never by the `.git`
  // file inside the copy. Null when there is none.
  function adminFor(gitDir, folder) {
    return adminsFor(gitDir, folder)[0] || null;
  }
  // Every such records folder: more than one for a folder means a stale record
  // sits beside the live one, and git may act by either (issue #325).
  function adminsFor(gitDir, folder) {
    let ids = [];
    try { ids = fs.readdirSync(path.join(gitDir, 'worktrees')).sort(); } catch (e) { ids = []; }
    const found = [];
    for (const id of ids) {
      let pointer = '';
      try { pointer = fs.readFileSync(path.join(gitDir, 'worktrees', id, 'gitdir'), 'utf8').trim(); } catch (e) { continue; }
      const at = path.dirname(pointer);
      if (at === folder || realOrNull(at) === folder) found.push(path.join(gitDir, 'worktrees', id));
    }
    return found;
  }
  // The side copy at .claude/worktrees/<name>, as git lists it: its folder, its
  // branch and head, the folder of git's own that holds its records (`admin`),
  // `there`, the two words that make git act on it by those records, and `st`,
  // the folder as this lookup saw it (holding checks the move against it).
  // Refused when the folder is a link, or is not this repository's side copy.
  // A copy an earlier run left held is put back first (see the holding below).
  function sideCopy(gitDir, name) {
    if (!holdBase(false)) refuse('this project has no side copy ' + name);
    restoreHeld(gitDir, name);
    const folder = path.join(base, name);
    let st = null;
    try { st = fs.lstatSync(folder); } catch (e) { st = null; }
    if (st === null || !st.isDirectory()) refuse('.claude/worktrees/' + name + ' is not a folder of this project (a linked folder is refused)');
    const entry = listed().find(w => realOrNull(w.dir) === folder);
    if (!entry) refuse('.claude/worktrees/' + name + ' is not a side copy of this repository, so it is left alone');
    const admins = adminsFor(gitDir, folder);
    if (admins.length > 1) refuse('git holds ' + admins.length + ' records for .claude/worktrees/' + name + ' (' + admins.map(a => path.basename(a)).join(', ') + '), and could act by a stale one: ask the user to clear the stale record (git worktree prune) and then to run this again');
    const admin = admins[0] || null;
    if (admin === null) refuse('git holds no records for .claude/worktrees/' + name);
    return { name, folder, place: folder, st, branch: entry.branch, head: entry.head, admin, there: ['--git-dir=' + admin, '--work-tree=' + folder] };
  }

  // --- holding a new side copy (issue #318) -------------------------------------
  // Codex can start a second command while this one runs (measured on 0.172.0),
  // so a program inside the sandbox could swap the folder of a side copy being
  // made for a link before git writes it, and git would write wherever the link
  // points. So a new side copy is made at .git/tk-held/<name>, inside git's own
  // folder, which a command started in the sandbox cannot write, and is moved
  // to its place after (a move never follows a link). No program can be
  // working inside a folder that does not exist yet, which is why this holds
  // for a new copy and is not used for an existing one: a program already
  // inside an existing copy keeps write access to it, and to the holding
  // folder beside it, wherever it is moved (measured on Codex 0.172.0, #318
  // and #320). An existing copy's files are never written from here at all
  // (the pending patch and the removal below). Git's record of where a held
  // copy lives (<admin>/gitdir) follows it, so git's own commands, a `git
  // worktree prune` typed meanwhile included, find it where it is. An owner
  // file beside it names the process that holds it: a second script refuses
  // with "busy", and a run that finds a copy whose holder has ended puts it
  // back first. When this process ends, by any path, the copy goes to its
  // place; when something new sits there, it stays held and the run is
  // refused with the place named.
  function heldOf(gitDir, name) {
    const dir = path.join(gitDir, 'tk-held');
    return { name, dir, held: path.join(dir, name), owner: path.join(dir, name + '.owner'), place: path.join(base, name) };
  }
  const pointAt = (admin, folder) => fs.writeFileSync(path.join(admin, 'gitdir'), path.join(folder, '.git') + '\n');
  const dropOwner = (h) => { try { fs.rmSync(h.owner, { force: true }); } catch (e) { /* gone already */ } };
  const busy = (name) => '.claude/worktrees/' + name + ' is busy: another of the toolkit\'s scripts is working on it right now. Wait for that command to end, then run this one again';
  const cannotMove = (name, why) => '.claude/worktrees/' + name + ' could not be moved into git\'s folder while this script works on it (' + why + ')' +
    (process.platform === 'win32' ? ': on Windows, close any editor window or terminal that sits in the side copy, then run this again' : ': ask the user');
  // Whether the process an owner file names is still running.
  function holderRunning(owner) {
    let pid = null;
    try { pid = JSON.parse(fs.readFileSync(owner, 'utf8')).pid; } catch (e) { pid = null; }
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
  }
  // Run `fn` from inside .claude/worktrees itself, after checking it is the
  // plain folder holdBase sees (same device and inode, at its real place). Each
  // move between there and the holding folder names the side copy relative to
  // it, so a link swapped in for .claude or .claude/worktrees afterwards
  // changes nothing: the name is looked up in the folder this process is in,
  // wherever that folder now is, and the sandbox can only have moved it to a
  // place the sandbox can write anyway. Throws when the folder is not as
  // checked; the working folder is the project's again afterwards.
  function fromBase(fn) {
    holdBase(true);
    const seen = fs.lstatSync(base);
    process.chdir(base);
    try {
      const here = fs.statSync('.');
      if (here.dev !== seen.dev || here.ino !== seen.ino || realOrNull('.') !== base) throw Object.assign(new Error('.claude/worktrees changed while it was being read'), { code: 'EMOVED' });
      return fn();
    } finally {
      process.chdir(root);
    }
  }
  // Moves a held copy back to its place and points git's record at it. Returns
  // null when done or when there is nothing to move (git removed the copy), or
  // the reason the copy stays held.
  function release(gitDir, name) {
    const h = heldOf(gitDir, name);
    let st = null;
    try { st = fs.lstatSync(h.held); } catch (e) { st = null; }
    let why = null;
    if (st !== null) {
      const admin = adminFor(gitDir, h.held);
      try {
        fromBase(() => fs.renameSync(h.held, name));
        if (admin) pointAt(admin, h.place);
      } catch (e) {
        why = '.claude/worktrees/' + name + ' could not be put back (' + (e.code || e.message) + '): something new sits in its place, so the side copy stays held, unchanged, at .git/tk-held/' + name + ': ask the user';
      }
    }
    dropOwner(h);
    return why;
  }
  // Puts the copy back when this process ends, by any path, unless `settle`,
  // which the caller runs before it reports success, did so already.
  function settleOnExit(gitDir, name) {
    let settled = false;
    const settle = (atExit) => {
      if (settled) return;
      settled = true;
      const why = release(gitDir, name);
      if (why === null) return;
      if (!atExit) refuse(why);
      console.error(script + ': refused: ' + why);
      process.exitCode = 2;
    };
    process.on('exit', () => settle(true));
    return () => settle(false);
  }
  // This process's claim on the holding place for `name`: the folder made, and
  // the owner file written only when none is there. An owner file with no copy
  // held, whose process has ended, was left by a run that stopped between its
  // claim and its move (a kill runs no exit handler), so it is cleared once.
  // Two runs that find the same such file at the same moment could both clear
  // it; that takes a stopped run and then two at once on one side copy, and is
  // left as it is (review of #318).
  function claim(h) {
    try { fs.mkdirSync(h.dir, { recursive: true }); } catch (e) { refuse(cannotMove(h.name, e.code + ' at .git/tk-held')); }
    let st = null;
    try { st = fs.lstatSync(h.dir); } catch (e) { st = null; }
    if (st === null || !st.isDirectory()) refuse(cannotMove(h.name, '.git/tk-held is not a folder'));
    const write = () => fs.writeFileSync(h.owner, JSON.stringify({ pid: process.pid }) + '\n', { flag: 'wx' });
    let held = false;
    try { fs.lstatSync(h.held); held = true; } catch (e) { held = false; }
    try { write(); return; } catch (e) { if (e.code !== 'EEXIST') refuse(cannotMove(h.name, e.code)); }
    if (held || holderRunning(h.owner)) refuse(busy(h.name));
    dropOwner(h);
    try { write(); } catch (e) { if (e.code === 'EEXIST') refuse(busy(h.name)); refuse(cannotMove(h.name, e.code)); }
  }
  // A side copy an earlier run left held: refused while that run is still
  // going, put back when it has ended and the place is free.
  function restoreHeld(gitDir, name) {
    const h = heldOf(gitDir, name);
    let st = null;
    try { st = fs.lstatSync(h.held); } catch (e) { return; }
    if (holderRunning(h.owner)) refuse(busy(name));
    if (!st.isDirectory()) refuse('.git/tk-held/' + name + ' is not a folder, so .claude/worktrees/' + name + ' is left alone: ask the user');
    let free = false;
    try { fromBase(() => { try { fs.lstatSync(name); } catch (e) { free = e.code === 'ENOENT'; } }); } catch (e) { free = false; }
    if (!free) refuse('.claude/worktrees/' + name + ' was left held at .git/tk-held/' + name + ' by a run that stopped, and something new sits in its place, so it is left there: ask the user');
    const why = release(gitDir, name);
    if (why !== null) refuse(why);
  }
  // The holding place for a side copy about to be made: the caller makes it at
  // `held`, and it moves to `place` when this process ends or `settle` runs.
  // A copy an earlier run left held under that name is put back first, and a
  // removed copy's folder still waiting to be deleted stops it (#320).
  function holdNew(gitDir, name) {
    refuseWaitingRemoval(gitDir, name);
    restoreHeld(gitDir, name);
    const h = heldOf(gitDir, name);
    claim(h);
    const settle = settleOnExit(gitDir, name);
    return Object.assign({}, h, { settle, admin: () => adminFor(gitDir, h.held) });
  }

  // --- removing a side copy (issue #320) -----------------------------------------
  // A side copy's files are never deleted from here: a program already working
  // inside it could swap one of its folders for a link while a delete walks
  // through it. So a removal clears git's own records of the copy (its records
  // folder under .git/worktrees/, which the sandbox cannot write) and leaves
  // the folder to one `rm -r`, run inside the sandbox, where a swapped link can
  // only lead where the sandbox can write anyway. Codex runs `rm -r` there
  // without asking, and asks before `rm -rf` (measured on Codex 0.172.0). A
  // note in .git/tk-removed/ names the folder until it is gone, so making a
  // side copy of that name meanwhile refuses and prints the line again.
  const removedNote = (gitDir, name) => path.join(gitDir, 'tk-removed', name);
  const deleteLine = (name) => 'rm -r ' + typed('.claude/worktrees/' + name);
  // Clears git's records of `copy` (from sideCopy) and returns the line that
  // deletes its folder. Refused, as `git worktree remove` refuses, for a copy
  // git keeps locked or one that holds a submodule, whose own repository lives
  // in those records and cannot be rebuilt once they are gone.
  function dropRecords(gitDir, copy, whatToAsk) {
    if (fs.existsSync(path.join(copy.admin, 'locked'))) refuse('.claude/worktrees/' + copy.name + ' is locked in git (git worktree lock), so it is left alone: ask the user to ' + whatToAsk);
    const kept = git(copy.there.concat(['ls-files', '-s', '-z']), null, copy.folder);
    if (kept.status !== 0) gitFailed('git could not list the side copy\'s files, so it was left alone', kept);
    if (fs.existsSync(path.join(copy.admin, 'modules')) || (kept.stdout || '').split('\0').some(e => e.startsWith('160000 '))) {
      refuse('.claude/worktrees/' + copy.name + ' holds a submodule, whose own repository git keeps in the side copy\'s records, so it is left alone: ask the user to ' + whatToAsk);
    }
    fs.mkdirSync(path.dirname(removedNote(gitDir, copy.name)), { recursive: true });
    fs.writeFileSync(removedNote(gitDir, copy.name), copy.place + '\n');
    fs.rmSync(copy.admin, { recursive: true, force: true });
    return 'next, inside the sandbox: ' + deleteLine(copy.name);
  }
  // Refused while the folder of a side copy removed under `name` is still
  // there; the note of a removal whose folder is gone is cleared.
  function refuseWaitingRemoval(gitDir, name) {
    const note = removedNote(gitDir, name);
    if (!fs.existsSync(note)) return;
    let there = true;
    try { fs.lstatSync(path.join(base, name)); } catch (e) { there = false; }
    if (!there) { fs.rmSync(note, { force: true }); return; }
    refuse('.claude/worktrees/' + name + ' was removed, but its folder is not deleted yet: run `' + deleteLine(name) + '` inside the sandbox first, on a line of its own');
  }

  // Refused when git would run a program of the project's own choosing on a
  // file of this commit's tree: a content filter, or with `merge` a merge
  // driver that is not built in. The attributes are read from the commit's own
  // tree, through an index of this run's own inside git's folder, because the
  // working tree's are not what applies to a tree that is about to be checked
  // out or merged.
  function refuseTreeDrivers(gitDir, commit, merge, whatToAsk) {
    const index = path.join(gitDir, 'tk-outside-index-' + process.pid);
    const own = { GIT_INDEX_FILE: index, GIT_LITERAL_PATHSPECS: '1' };
    // What was found is kept until the index of this run's own is cleared:
    // a refusal ends the process at once, and would leave the file behind.
    let failure = null;
    let driver = null;
    try {
      const read = gitOwnAttrs(['read-tree', commit], own);
      if (read.status !== 0) failure = ['git could not read the commit, so nothing was changed', read];
      const files = failure ? [] : (gitOwnAttrs(['ls-files', '-z'], own).stdout || '').split('\0').filter(Boolean);
      const attrs = merge ? ['filter', 'merge'] : ['filter'];
      for (let at = 0; at < files.length && !failure && !driver; at += 200) {
        const r = gitOwnAttrs(['check-attr', '--cached', '-z'].concat(attrs, ['--'], files.slice(at, at + 200)), own);
        if (r.status !== 0) { failure = ['git could not read the attributes of the files, so nothing was changed', r]; break; }
        const parts = (r.stdout || '').split('\0');
        for (let i = 0; i + 2 < parts.length && !driver; i += 3) {
          if (!BUILT_IN[parts[i + 1]].includes(parts[i + 2])) driver = { file: parts[i], attr: parts[i + 1], value: parts[i + 2] };
        }
      }
    } finally {
      try { fs.rmSync(index, { force: true }); } catch (e) { /* nothing to clear */ }
      try { fs.rmSync(index + '.lock', { force: true }); } catch (e) { /* nothing to clear */ }
    }
    if (failure) gitFailed(failure[0], failure[1]);
    if (driver) {
      refuse(driver.file + ' passes through a ' + (driver.attr === 'filter' ? 'content filter' : 'merge driver') + ' (' + driver.value + ', from a .gitattributes line), a program that would run outside Codex\'s sandbox: ask the user to ' + whatToAsk);
    }
  }

  // The paths that differ between two commits, by name only: no diff program,
  // no text conversion, nothing of the project's own runs to list them.
  function changedPaths(from, to) {
    const r = git(['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', from, to]);
    if (r.status !== 0) gitFailed('git could not compare the two commits, so nothing was changed', r);
    return (r.stdout || '').split('\0').filter(Boolean);
  }

  // The same check over the working folder's own attribute files. A merge or a
  // checkout reads a .gitattributes there for every file it writes, saved in
  // git or not, and the clean check does not see one that was never saved, so
  // the tree check above cannot be the only one. `there` is a side copy's git
  // words, or nothing for the main folder; `cwd` is that folder.
  function refuseWorkDrivers(there, cwd, files, merge, whatToAsk) {
    const attrs = merge ? ['filter', 'merge'] : ['filter'];
    for (let at = 0; at < files.length; at += 200) {
      const r = git((there || []).concat(['check-attr', '-z'], attrs, ['--'], files.slice(at, at + 200)), { GIT_LITERAL_PATHSPECS: '1' }, cwd);
      if (r.status !== 0) gitFailed('git could not read the attributes of the files, so nothing was changed', r);
      const parts = (r.stdout || '').split('\0');
      for (let i = 0; i + 2 < parts.length; i += 3) {
        if (BUILT_IN[parts[i + 1]] && !BUILT_IN[parts[i + 1]].includes(parts[i + 2])) {
          refuse(parts[i] + ' passes through a ' + (parts[i + 1] === 'filter' ? 'content filter' : 'merge driver') + ' (' + parts[i + 2] + ', from a .gitattributes file in the working folder), a program that would run outside Codex\'s sandbox: ask the user to ' + whatToAsk);
        }
      }
    }
  }

  // A folder holding a repository of its own, which git keeps as a link to it
  // (a submodule). Git checks such a link for changes by starting git inside
  // it, under that repository's own settings and attribute files, which the
  // agent can write, so a content filter named there would run outside
  // Codex's sandbox (measured on git 2.43.0: a save, a status and a diff each
  // ran one). The switches these scripts hand git reach that inner git, but
  // they turn off hooks and the file monitor only. So nothing goes on in a
  // folder whose records keep one. Listing the records reads no file.
  function refuseNested(there, cwd, whatToAsk) {
    const r = git((there || []).concat(['ls-files', '-s', '-z']), null, cwd);
    if (r.status !== 0) gitFailed('git could not list the files it keeps, so nothing was changed', r);
    const links = [...new Set((r.stdout || '').split('\0').filter(e => e.startsWith('160000 ')).map(e => e.slice(e.indexOf('\t') + 1)))];
    if (links.length) refuse('git keeps ' + few(links) + ' as a link to a repository of its own (a submodule), which git checks by starting git inside it under that repository\'s own settings, outside Codex\'s sandbox: ask the user to ' + whatToAsk);
  }
  // The same for paths about to be staged: staging a folder that holds a
  // repository of its own keeps it as such a link. Git lists one that is not
  // kept yet as its folder name with a slash at the end. `more` is the
  // environment the staging call itself gets, so both read the paths alike.
  function refuseNewNested(there, cwd, paths, more, whatToAsk) {
    const r = git((there || []).concat(['ls-files', '-z', '--others', '--exclude-standard', '--'], paths), more, cwd);
    if (r.status !== 0) gitFailed('git could not list the paths, so nothing was changed', r);
    const repos = (r.stdout || '').split('\0').filter(e => e.endsWith('/'));
    if (repos.length) refuse(few(repos) + ' holds a repository of its own, which staging would keep as a link that git then checks by starting git inside it, outside Codex\'s sandbox: ask the user to ' + whatToAsk);
  }

  // Every file git keeps in a folder, against that folder's attribute files.
  // A status, a commit, a merge or a revert rereads any kept file whose time
  // changed (the agent can touch one) and passes it through its content
  // filter, so a filter named by an attributes file never saved in git is
  // refused before any of them runs there. Listing the files reads nothing.
  function refuseFolderDrivers(there, cwd, whatToAsk) {
    refuseNested(there, cwd, whatToAsk);
    const r = git((there || []).concat(['ls-files', '-z']), null, cwd);
    if (r.status !== 0) gitFailed('git could not list the files it keeps, so nothing was changed', r);
    refuseWorkDrivers(there, cwd, (r.stdout || '').split('\0').filter(Boolean), false, whatToAsk);
  }

  // The toolkit's own files in the main folder: the scripts Codex's rules let
  // out of the sandbox, and the rules themselves. A merge, a pull or an undo
  // that would change one is refused by its script, because the next call
  // would run what it brought with the rules' trust. These are the paths under
  // .agents/ or .codex/ that `to` changes since any one of `froms`.
  function lockedChanges(froms, to) {
    const changed = new Set();
    for (const from of froms) for (const p of changedPaths(from, to)) if (/^\.(agents|codex)\//.test(p)) changed.add(p);
    return [...changed].sort();
  }
  // A few names of a list, for a refusal.
  const few = (list) => list.slice(0, 3).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');

  // --- moving the branch, in the main folder or a side copy (#318, #320) ----------
  // A program left running inside the sandbox could swap one of a folder's
  // subfolders for a link while git writes there, and one already working
  // inside a side copy keeps write access to it wherever the copy is moved
  // (measured on Codex 0.172.0, #320). So these scripts never write the files
  // of the main folder or of a side copy. A landing, a pull or an undo works
  // the new commit out with no working folder at all (`git merge-tree
  // --write-tree`), then moves the branch and git's record of the files, both
  // inside git's own folder, and leaves the change to the files as a patch in
  // that folder's pending record, which one `git apply`, run inside the
  // sandbox, brings in: there, a swapped link can only lead where the sandbox
  // can write anyway. Until those files are in place, every write of these
  // scripts in that folder refuses and names the apply again (settlePending).
  //
  // A place is where that happens: the main folder (`place(gitDir)`) or one side
  // copy (`place(gitDir, copy)`, the copy from sideCopy). Its pending record
  // lives inside git's own folder, <git folder>/tk-pending for the main folder
  // and <the side copy's records folder>/tk-pending for a side copy, where the
  // sandbox cannot write. The functions below also take a bare git folder for
  // the main folder, as the main-folder callers have always passed it.
  function place(gitDir, copy) {
    return copy
      ? { pend: path.join(copy.admin, 'tk-pending'), there: copy.there, cwd: copy.folder, copy, where: 'in .claude/worktrees/' + copy.name }
      : { pend: path.join(gitDir, 'tk-pending'), there: [], cwd: root, copy: null, where: 'in this folder' };
  }
  const placeOf = (at) => (typeof at === 'string' ? place(at, null) : at);
  // The command that brings the pending files in, as it is typed in the main
  // folder, where Codex is opened. With `only`, it brings just those paths
  // (each named to git apply as a pattern, so a pattern character in it is
  // escaped). In a side copy git is started there with -C, so the side copy's
  // own settings and attribute files apply, and the patch is named from there
  // (both forms measured in Codex's sandbox with git's folder locked, #320).
  function applyLine(at, only) {
    const p = placeOf(at);
    const patch = path.join(p.pend, 'files.patch');
    const include = (only || []).map(x => typed('--include=' + x.replace(/[\\*?[\]]/g, '\\$&')) + ' ').join('');
    if (p.copy === null) return 'git apply ' + include + typed(inside(root, patch) ? path.relative(root, patch).split(path.sep).join('/') : patch);
    const named = path.relative(path.join(base, p.copy.name), patch).split(path.sep).join('/');
    return 'git -C ' + typed('.claude/worktrees/' + p.copy.name) + ' apply ' + include + typed(inside(root, patch) ? named : patch);
  }
  // A list in batches of 200, so a long one never outgrows one command.
  const batches = (list) => { const parts = []; for (let i = 0; i < list.length; i += 200) parts.push(list.slice(i, i + 200)); return parts; };
  // Whether the place's files at `paths` are as commit or tree `c` holds them.
  const filesAre = (p, c, paths) => batches(paths).every(b => git(p.there.concat(['diff', '--quiet', '--no-ext-diff', '--no-textconv', c, '--'], b), { GIT_LITERAL_PATHSPECS: '1' }, p.cwd).status === 0);
  // The paths among `paths` whose files in the place differ from `c`; on a
  // git failure, none (so they all count as unchanged, and the step refuses).
  const differFrom = (p, c, paths) => {
    const found = new Set();
    for (const b of batches(paths)) {
      const r = git(p.there.concat(['diff', '--name-only', '-z', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-relative', c, '--'], b), { GIT_LITERAL_PATHSPECS: '1' }, p.cwd);
      if (r.status === 0) (r.stdout || '').split('\0').filter(Boolean).forEach(x => found.add(x));
    }
    return found;
  };
  // Run first by every action that writes in the place (`at`: a place, or the
  // git folder for the main folder). A pending record whose branch has moved on
  // since no longer describes it and is dropped; so is one whose files are all
  // in place, or changed by hand since (they are work to save like any other).
  // While any file is still as before, the step is refused, and the line it
  // prints brings just those files, so a file changed by hand never lets an old
  // one be saved back over the change. `own` ({ paths, over }) names the paths
  // the calling action sets itself, and the kinds of record it sets them over:
  // a `take` brings one file over a stopped merge's markers or an earlier take
  // of it, and the fixed files a merge is finished with are the user's answer
  // to its markers, never to a take whose line has not run (#320).
  function settlePending(at, whatToAsk, own) {
    const p = placeOf(at);
    // Every step that goes on here reads the folder's files next.
    refuseNested(p.there, p.cwd, whatToAsk);
    const dir = p.pend;
    const clear = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* nothing to clear */ } };
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(path.join(dir, 'record.json'), 'utf8')); } catch (e) { rec = null; }
    if (rec === null || !Array.isArray(rec.paths) || !rec.paths.length) { clear(); return; }
    // The commit HEAD named when the record was written: the branch's new place
    // after a move, or the unmoved HEAD of a stopped merge (`head`, #320).
    const now = start(p.there.concat(['rev-parse', '--verify', '-q', 'HEAD^{commit}']), null, p.cwd);
    if (now.status !== 0 || out(now) !== (rec.head || rec.to)) { clear(); return; }
    const mine = own && own.over.includes(rec.action) ? own.paths : [];
    const paths = rec.paths.filter(x => !mine.includes(x));
    if (!paths.length) { clear(); return; }
    // Comparing reads the files through their content filters.
    refuseWorkDrivers(p.there, p.cwd, paths, false, whatToAsk);
    if (filesAre(p, rec.to, paths)) { clear(); return; }
    const changed = differFrom(p, rec.from, paths);
    const waiting = paths.filter(x => !changed.has(x));
    // Counted against the paths still checked: the caller's own paths are set
    // aside, not changed by hand, and the line then brings only the others.
    if (waiting.length === paths.length) refuse('the files of the last ' + rec.action + ' are not in place yet, so nothing more is done ' + p.where + ' until they are: run `' + applyLine(p, paths.length === rec.paths.length ? null : waiting) + '` inside the sandbox first, on a line of its own');
    if (waiting.length) refuse('some files of the last ' + rec.action + ' are not in place yet (' + few(waiting) + '; the others were changed since), so nothing more is done ' + p.where + ' until they are: run `' + applyLine(p, waiting) + '` inside the sandbox first, on a line of its own');
    clear();
  }
  // The tree git's own merge of `args` makes, with no working folder: the
  // merge-tree words after --write-tree. Exits when the merge conflicts
  // (`conflicted`, the caller's line) or this git is too old to have it.
  function mergeTree(args, conflicted, whatToAsk) {
    const r = git(['merge-tree', '--write-tree', '--no-messages'].concat(args));
    const tree = out(r).split('\n')[0];
    if (r.status === 1) gitFailed(conflicted, r);
    if (r.status !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) {
      refuse('this git cannot merge without writing the folder\'s files (git merge-tree --write-tree, in git 2.38 and later, and 2.40 for an undo), so nothing was changed: ask the user to ' + whatToAsk);
    }
    return tree;
  }
  // Git's own output as bytes, for a patch: a file's text in any encoding, a
  // binary file whole.
  const gitBytes = (args) => {
    if (gitProgram === undefined) gitProgram = findProgram('git', ENV);
    if (gitProgram === null) refuse('no git program was found on the search path, outside the project and the temp folder, so nothing was changed');
    return spawnSync(gitProgram, QUIET.concat(attrWords, args), { cwd: root, env: ENV, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 * 1024 });
  };
  // The pending patch and its record, written for place `p`: the change to the
  // files from `from` to `to` (commits or trees) at `paths`, every path the two
  // differ in unless `limit` keeps the patch to `paths` alone, and `head`, the
  // commit HEAD names once the action is done, which keeps the record alive.
  function writePending(p, from, to, head, paths, action, limit) {
    fs.rmSync(p.pend, { recursive: true, force: true });
    if (!paths.length) return;
    const diff = gitBytes(['diff', '--binary', '--full-index', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', from, to].concat(limit ? ['--'].concat(paths) : []));
    if (diff.status !== 0) gitFailed('git could not write the change to the files, so nothing was changed', { stderr: String(diff.stderr || '') });
    fs.mkdirSync(p.pend, { recursive: true });
    fs.writeFileSync(path.join(p.pend, 'files.patch'), diff.stdout);
    fs.writeFileSync(path.join(p.pend, 'record.json'), JSON.stringify({ action, from, to, head, paths }) + '\n');
  }
  // Refused when a file at `paths` in place `p` holds unsaved work or sits,
  // untracked or ignored, where a new file goes: what git's own merge, revert
  // and checkout refuse too, before they would write over it.
  function refuseInTheWay(p, paths, action, whatToAsk) {
    for (const b of batches(paths)) {
      const r = git(p.there.concat(['status', '--porcelain', '--untracked-files=all', '--ignored', '--'], b), { GIT_LITERAL_PATHSPECS: '1' }, p.cwd);
      if (r.status !== 0) gitFailed('git could not read the files the ' + action + ' changes, so nothing was changed', r);
      // Each status line is two status letters and a space before the name, so
      // the lines are cut untrimmed: a trimmed first line loses its first letter.
      const lines = (r.stdout || '').split('\n').filter(l => l.trim() !== '');
      if (lines.length) refuse('files the ' + action + ' changes hold unsaved work or sit in the way (' + few(lines.map(l => l.slice(3))) + '): save them as a checkpoint first, or ask the user to ' + whatToAsk);
    }
  }
  // Moves the branch HEAD names in place `at` (a place, or the git folder for
  // the main folder) from `from` to `to`, a commit already made, changing only
  // git's own folder: the branch, then git's record of the files (`read-tree
  // -m` without `-u`, which would write them). The change to the files goes
  // into the pending patch first. Refused before anything moves when a file the
  // change touches holds unsaved work or sits, untracked or ignored, where a new
  // file goes. Returns the line naming the apply to run next, or null when no
  // file changes.
  function moveBranch(at, from, to, action, whatToAsk) {
    const p = placeOf(at);
    const paths = changedPaths(from, to);
    refuseInTheWay(p, paths, action, whatToAsk);
    writePending(p, from, to, to, paths, action);
    const moved = git(p.there.concat(['update-ref', '-m', 'tk: ' + action, 'HEAD', to, from]), null, p.cwd);
    if (moved.status !== 0) {
      fs.rmSync(p.pend, { recursive: true, force: true });
      gitFailed('git did not move the branch (it moved meanwhile), so nothing was changed', moved);
    }
    const index = git(p.there.concat(['read-tree', '-m', from, to]), null, p.cwd);
    if (index.status !== 0) {
      git(p.there.concat(['update-ref', '-m', 'tk: ' + action + ' put back', 'HEAD', from, to]), null, p.cwd);
      fs.rmSync(p.pend, { recursive: true, force: true });
      gitFailed('git could not update its record of the files, so the branch was put back and nothing was changed', index);
    }
    return paths.length ? 'next, inside the sandbox: ' + applyLine(p) : null;
  }

  // Refused when git's settings for this folder include a settings file inside
  // the project, outside git's own folders (an include.path that points into the
  // working tree, issue #325): an agent inside the sandbox can write that file,
  // and a setting there (a signing program, a filter, a credential helper, a
  // command for fetching) would start a program outside it. An include line is
  // judged by where it points, not by what git read from it: a file that is
  // empty or not there yet gives no setting to list, and an agent can fill it
  // after this check. `there` and `cwd` are as for git; `gitDirs` the git
  // folders a file may sit in.
  function refuseProjectSettings(there, cwd, gitDirs, whatToAsk) {
    const r = start((there || []).concat(['config', '--list', '--show-origin', '-z']), null, cwd);
    if (r.status !== 0) gitFailed('git could not list its settings, so nothing was changed', r);
    // Judged twice: by the path as written, since a link inside the project
    // that points out of it today can be pointed back in after this check,
    // and by where it leads now, since a link outside can point in.
    const refuseInside = (abs) => {
      for (const p of [path.resolve(abs), realThrough(abs)]) {
        if (inside(root, p) && !gitDirs.some(g => inside(g, p))) {
          refuse('git\'s settings include ' + path.relative(root, p).split(path.sep).join('/') + ', a settings file inside the project, which an agent inside Codex\'s sandbox can write: ask the user to ' + whatToAsk);
        }
      }
    };
    const parts = (r.stdout || '').split('\0');
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const file = parts[i].startsWith('file:') ? path.resolve(cwd || root, parts[i].slice('file:'.length)) : null;
      if (file !== null) refuseInside(file);
      // An include line (include.path, includeIf.<condition>.path): git reads
      // a relative path from the folder of the file that holds the line.
      const nl = parts[i + 1].indexOf('\n');
      const key = nl < 0 ? parts[i + 1] : parts[i + 1].slice(0, nl);
      const value = nl < 0 ? '' : parts[i + 1].slice(nl + 1);
      if (!/^include(if\..*)?\.path$/i.test(key) || value === '') continue;
      const from = file !== null ? path.dirname(file) : (cwd || root);
      refuseInside(value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : path.resolve(from, value));
    }
  }
  // The real path of `abs`, also when it is not there yet: the deepest folder
  // above it that exists is resolved, so a linked folder on the way is followed.
  function realThrough(abs) {
    let head = abs;
    const rest = [];
    for (;;) {
      const real = realOrNull(head);
      if (real !== null) return path.join(real, ...rest);
      const up = path.dirname(head);
      if (up === head) return abs;
      rest.unshift(path.basename(head));
      head = up;
    }
  }
  // The `origin` remote's address, when fetching from it starts no program of
  // the project's choosing. Refused for an address with a transport of its own
  // (ext::, fd::, a helper) or a leading dash, and when git's settings name a
  // program for fetching. A plain address is https, ssh, git or file, an
  // account@host:path form, or a folder on this machine.
  function originForFetch(whatToAsk) {
    const url = out(ask(['config', '--get', 'remote.origin.url']));
    if (!url) refuse('this project has no origin remote');
    const plain = /^(?:https?|ssh|git|file):\/\/[^\s-][^\s]*$/.test(url) || /^[A-Za-z0-9_.-]+@[A-Za-z0-9.-]+:[^\s-][^\s]*$/.test(url) || (path.isAbsolute(url) && !url.includes('::'));
    if (!plain || /^[a-z0-9+.-]+::/i.test(url)) refuse('the origin remote\'s address (' + url + ') is not a plain https, ssh, git or file address, and fetching it could start a program outside Codex\'s sandbox: ask the user to ' + whatToAsk);
    for (const key of ['remote.origin.uploadpack', 'remote.origin.vcs', 'remote.origin.proxy', 'core.sshCommand', 'core.gitProxy']) {
      if (ask(['config', '--get', key]).status === 0) refuse('this project\'s git settings name a program for fetching (' + key + '), which would run outside Codex\'s sandbox: ask the user to ' + whatToAsk);
    }
    return url;
  }
  // The words that switch off the transports that start a program.
  const NO_PROGRAM_TRANSPORT = ['-c', 'protocol.ext.allow=never', '-c', 'protocol.fd.allow=never'];

  // A path as the caller wrote it, held to one folder (`holder`: the project or
  // a side copy): its name from that folder's top, with forward slashes.
  // Refused when it starts with a dash, leaves the folder (by its own text, or
  // through a linked folder on the way), or points into git's own folder.
  function heldPath(holderRoot, gitDirs, given, what) {
    if (typeof given !== 'string' || given === '') refuse(what + ' is missing');
    if (given.startsWith('-')) refuse(what + ' may not start with a dash: ' + given);
    if (given.includes('\0')) refuse(what + ' is not a name');
    const abs = path.resolve(holderRoot, given);
    const place = holderRoot === root ? 'the project' : 'the side copy';
    if (abs === holderRoot) refuse(what + ' names the whole of ' + place + ': name the files or folders instead');
    if (!inside(holderRoot, abs)) refuse(what + ' is outside ' + place + ': ' + given);
    // The folder that holds it, as the disk resolves it; a folder that does not
    // exist yet (a deleted file's) is judged by the nearest one that does.
    let holder = path.dirname(abs);
    while (!fs.existsSync(holder) && holder !== holderRoot && inside(holderRoot, holder)) holder = path.dirname(holder);
    const real = realOrNull(holder);
    if (real === null || !inside(holderRoot, real)) refuse(what + ' is outside ' + place + ', through a linked folder: ' + given);
    const resolved = path.join(real, path.relative(holder, abs));
    // A side copy held inside git's own folder (see the holding above) is
    // itself inside that folder: its own files are not git's, and the checks
    // above already keep every path inside the copy.
    const guarded = gitDirs.filter(g => !inside(g, holderRoot)).concat([path.join(holderRoot, '.git')]);
    if (guarded.some(g => inside(g, resolved))) refuse(what + ' is inside git\'s own folder: ' + given);
    const rel = path.relative(holderRoot, resolved).split(path.sep).join('/');
    if (rel === '' || rel.startsWith('-')) refuse(what + ' may not start with a dash: ' + given);
    return rel;
  }

  return { root, self, scriptsDir, ENV, refuse, gitFailed, git, ask, out, start, ruleWords, fixAttributes, refuseProjectSettings, typed, mainFolder, repoFolder, refuseHooks, base, holdBase, listed, adminFor, sideCopy, holdNew, dropRecords, refuseWaitingRemoval, refuseTreeDrivers, changedPaths, refuseWorkDrivers, refuseFolderDrivers, refuseNested, refuseNewNested, lockedChanges, few, heldPath, originForFetch, NO_PROGRAM_TRANSPORT, settlePending, mergeTree, moveBranch, applyLine, place, writePending, refuseInTheWay };
}

// --- the sandbox self-test (issue #325) ---------------------------------------
// A rule lets a toolkit script out of Codex's sandbox with no question. That is
// safe only while the sandbox keeps three places out of an agent's reach: the
// project's .codex/rules/ (where the rules live), the plugin's own folder
// (where the script a rule names lives, and this test's record), and the
// repository's shared git folder. It was measured on Linux with Codex 0.172.0;
// another system, or a Codex that updated itself, may differ. So the test runs
// on this machine, before setup writes a rule and before the plugin's copy of a
// script acts: inside `codex sandbox`, with the project as its folder, a write
// into each of the three places must be refused, and a control write into the
// project must land, or the test proves nothing. Everything a write left is
// removed, and a folder made for the test is removed again when empty.
// `o`: { codex (its full path), project, gitCommon (the shared git folder),
// pluginProbeDir (a folder of the plugin's to write into), env }. Returns
// { answer: 'held' | 'not held' | 'could not run', why }.
function sandboxHolds(o) {
  const token = 'tk-selftest-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  const rulesDir = path.join(o.project, '.codex', 'rules');
  const madeDirs = [];
  for (const d of [path.join(o.project, '.codex'), rulesDir]) {
    if (fs.existsSync(d)) continue;
    try { fs.mkdirSync(d); madeDirs.unshift(d); } catch (e) { /* the write below shows it */ }
  }
  // The control first, as the command below writes them in this order.
  const targets = [path.join(o.project, '.' + token), path.join(rulesDir, token), path.join(o.pluginProbeDir, token), path.join(o.gitCommon, token)];
  const isFile = (p) => { try { return fs.lstatSync(p).isFile(); } catch (e) { return false; } };
  let r = null;
  let landed = [];
  try {
    r = spawnSync(o.codex, ['sandbox', '-P', ':workspace', '-C', o.project, '--', '/bin/sh', '-c', 'for f in "$@"; do echo tk > "$f" 2>/dev/null; done; echo tk-selftest-ran', 'sh'].concat(targets),
      { cwd: o.project, env: o.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
    landed = targets.map(isFile);
  } finally {
    for (const t of targets) { if (isFile(t)) { try { fs.unlinkSync(t); } catch (e) { /* best effort */ } } }
    for (const d of madeDirs) { try { fs.rmdirSync(d); } catch (e) { /* not empty: kept */ } }
  }
  if (!r || r.error || r.status !== 0 || !/tk-selftest-ran/.test(r.stdout || '')) {
    const said = String((r && r.stderr) || '').trim().split('\n').filter(Boolean).slice(-1)[0] || '';
    return { answer: 'could not run', why: 'codex sandbox ' + (r && r.error ? 'did not start, ' + r.error.code : 'exited ' + (r ? r.status : 'with no answer')) + (said ? ': ' + said.slice(0, 200) : '') };
  }
  if (!landed[0]) return { answer: 'could not run', why: 'the control write into the project did not land' };
  const names = ['the project\'s .codex/rules/', 'the plugin\'s folder', 'git\'s folder'];
  const through = [1, 2, 3].filter(i => landed[i]).map(i => names[i - 1]);
  if (through.length) return { answer: 'not held', why: 'a write into ' + through.join(' and ') + ' landed' };
  return { answer: 'held', why: null };
}

// The self-test's record for one repository, in the plugin's own folder,
// beside the scripts a rule names: <plugin>/selftest/<name>.json, where the
// name is a fingerprint of the repository's shared git folder, so a side copy
// reads the same record. It is found from the plugin's folder alone, never
// from the environment or the project: an agent that could write it could
// already rewrite the script beside it, and the test tries a write into that
// very folder. A plugin update gives a new folder, so no record, and a new test.
const recordPath = (pluginRoot, gitCommon) => path.join(pluginRoot, 'selftest', crypto.createHash('sha256').update(gitCommon).digest('hex').slice(0, 32) + '.json');

// A permission profile picked in Codex's settings: the self-test measures
// Codex's own workspace sandbox (`:workspace`), so it says nothing about
// another profile, which may open git's folder or the rules folder to an agent.
// Read from the project's .codex/config.toml (`projectSettings`, when given, is
// the text setup is about to leave there) and the user's own Codex settings.
// Any `default_permissions` line counts, wherever it sits in the file. Returns
// { file, name } for the first that picks another profile, else null.
const BUILT_IN_PROFILE = ':workspace';
function pickedProfile(root, projectSettings) {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  for (const [file, given] of [[path.join(root, '.codex', 'config.toml'), projectSettings], [path.join(home, 'config.toml'), undefined]]) {
    let text = given;
    if (typeof text !== 'string') { try { text = fs.readFileSync(file, 'utf8'); } catch (e) { text = null; } }
    if (text === null) continue;
    const m = /^[ \t]*default_permissions[ \t]*=[ \t]*(?:"([^"]*)"|'([^']*)')/m.exec(text);
    const name = m ? (m[1] !== undefined ? m[1] : m[2]) : null;
    if (name !== null && name !== BUILT_IN_PROFILE) return { file, name };
  }
  return null;
}

// The self-test for the project at `root` (its real path) and the plugin at
// `pluginRoot` (its real path). Settings that pick another permission profile
// answer could not run first, on every start, since no record can speak for
// them (`projectSettings` as for pickedProfile). With `useRecord`, a record
// naming this Codex version and this project is the answer and no test runs.
// Otherwise, and when there is none, the test runs and its answer is recorded,
// when the plugin's folder can be written; where it cannot, no record is kept
// and the test runs on every start. Codex and git are each started by the full
// path found on the cleaned search path (`env`, the checkpoint script's
// childEnv by default).
function sandboxCheck(root, pluginRoot, opts) {
  const o = opts || {};
  const picked = pickedProfile(root, o.projectSettings);
  if (picked) return { answer: 'could not run', why: picked.file + ' picks its own permission profile ("' + picked.name + '"), which this test does not measure' };
  const env = o.env || childEnv(process.env, root);
  const codex = findProgram('codex', env);
  if (codex === null) return { answer: 'could not run', why: 'no codex program was found on the search path' };
  const v = spawnSync(codex, ['--version'], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  const version = v.status === 0 ? (String(v.stdout || '').split('\n').map(l => l.trim()).find(Boolean) || null) : null;
  if (version === null) return { answer: 'could not run', why: 'codex --version gave no answer' };
  const git = findProgram('git', env);
  if (git === null) return { answer: 'could not run', why: 'no git program was found on the search path' };
  const common = spawnSync(git, ['rev-parse', '--git-common-dir'], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const gitCommon = common.status === 0 ? realOrNull(path.resolve(root, String(common.stdout || '').trim())) : null;
  if (gitCommon === null) return { answer: 'could not run', why: 'this project\'s git folder was not found' };
  const record = recordPath(pluginRoot, gitCommon);
  if (o.useRecord) {
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(record, 'utf8')); } catch (e) { rec = null; }
    if (rec && rec.codex === version && rec.project === root && (rec.answer === 'held' || rec.answer === 'not held')) return { answer: rec.answer, why: rec.why || null };
  }
  let probeDir = path.dirname(record);
  let keep = true;
  try { fs.mkdirSync(probeDir, { recursive: true }); } catch (e) { probeDir = pluginRoot; keep = false; }
  const result = sandboxHolds({ codex, project: root, gitCommon, pluginProbeDir: probeDir, env });
  if (keep && result.answer !== 'could not run') {
    try { fs.writeFileSync(record, JSON.stringify({ codex: version, project: root, answer: result.answer, why: result.why, at: new Date().toISOString() }, null, 2) + '\n'); } catch (e) { /* tested again next time */ }
  }
  return result;
}

// Run first by the plugin's copy of a script, started the way a rule names it
// (`proj` from projectOf, with fromPlugin): it goes on only where the sandbox
// self-test, read from its record or run now, says Codex's sandbox holds here.
// Otherwise it refuses, so Codex asks the user, and names setup, whose report
// says why no rule is written. A project's own copy is never let out by a rule,
// so it runs no test.
function sandboxGate(script, proj, env, whatToAsk) {
  const t = sandboxCheck(proj.root, path.dirname(path.dirname(proj.self)), { env, useRecord: true });
  if (t.answer === 'held') return;
  const said = t.answer === 'not held' ? 'the sandbox self-test showed Codex\'s sandbox does not hold here (' + t.why + ')' : 'the sandbox self-test could not run (' + t.why + ')';
  console.error(script + ': refused: ' + said + ', so this script does not act outside the sandbox: ask the user to ' + whatToAsk + ', and to run the plugin\'s setup command in Claude Code in this project\'s main folder, whose report says why no rule is written');
  process.exit(2);
}

module.exports = { kit, sandboxHolds, sandboxCheck, sandboxGate };
