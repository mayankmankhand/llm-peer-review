'use strict';
// outside-git.js - what the scripts that run outside Codex's sandbox share
// (issue #314, pass 2). Not a command: it is loaded by the side-copy script, the
// landing script and the checkpoint script's side-copy form, which a Codex
// rules file lets out of the sandbox by their own full paths. This file is
// named by no rule, so starting it by itself leaves nothing.
//
// Everything here serves one promise the callers make: an agent inside the
// sandbox chooses their arguments and can write every file in the working
// tree, and nothing it can write may get to run out here. So this module gives
// them, written once:
//   * the project, found from where the calling script sits and never from the
//     folder it was started in;
//   * git started by its full path with the checkpoint script's cleaned
//     environment, with hooks and the file-system monitor switched off;
//   * the refusal when a hook would run, when a file would pass through a
//     content filter or a merge driver of the project's own, when a folder is
//     reached through a link, and when a side copy is not one git itself lists;
//   * a side copy addressed by git's own records of it, so the `.git` file
//     inside the side copy, which the agent can rewrite, is never trusted.
// Dependency-free beyond the checkpoint script beside it.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { childEnv, findProgram, inside, realOrNull } = require('./checkpoint.js');

const COPY_PARTS = ['.agents', 'tk', 'scripts'];
const BUILT_IN = { filter: ['unspecified', 'unset'], merge: ['unspecified', 'set', 'unset', 'text', 'binary', 'union'] };

// The kit for one calling script: `script` is its file name (sidecopy.js), for
// its messages, and `filename` its own __filename.
function kit(script, filename) {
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

  // --- the project: where the calling script sits --------------------------------
  const self = realOrNull(filename);
  const scriptsDir = self === null ? null : path.dirname(self);
  const root = scriptsDir === null ? null : path.resolve(scriptsDir, '..', '..', '..');
  if (root === null || path.join(root, ...COPY_PARTS) !== scriptsDir) {
    refuse('this script acts only from a project\'s toolkit copy, at <project>/.agents/tk/scripts/' + script);
  }
  const ENV = childEnv(process.env, root);
  const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
  let gitProgram;
  // Git by its full path, in the project's main folder unless `cwd` says where.
  const start = (args, more, cwd) => {
    if (gitProgram === undefined) gitProgram = findProgram('git', ENV);
    if (gitProgram === null) refuse('no git program was found on the search path, outside the project and the temp folder, so nothing was changed');
    return spawnSync(gitProgram, args, { cwd: cwd || root, env: more ? Object.assign({}, ENV, more) : ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  };
  const git = (args, more, cwd) => start(QUIET.concat(args), more, cwd);
  // A question about the project as it really is, asked without the switches.
  const ask = (args) => start(args);
  const out = (r) => (r.stdout || '').trim();

  // The two words a rules file names for a script, [node program, script], or
  // null when the file is absent, unreadable, or names another copy.
  function ruleWords(rulesRel) {
    let rules = '';
    try { rules = fs.readFileSync(path.join(root, rulesRel), 'utf8'); } catch (e) { rules = ''; }
    const named = /^\s*pattern\s*=\s*\[\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\s*,?\s*$/m.exec(rules);
    let words = null;
    try { words = named ? [JSON.parse(named[1]), JSON.parse(named[2])] : null; } catch (e) { words = null; }
    return words !== null && realOrNull(words[1]) === self ? words : null;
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
  // The side copy at .claude/worktrees/<name>, as git lists it: its folder, its
  // branch and head, the folder of git's own that holds its records (`admin`),
  // and `there`, the two words that make git act on it by those records.
  // Refused when the folder is a link, or is not this repository's side copy.
  function sideCopy(gitDir, name) {
    if (!holdBase(false)) refuse('this project has no side copy ' + name);
    const folder = path.join(base, name);
    let st = null;
    try { st = fs.lstatSync(folder); } catch (e) { st = null; }
    if (st === null || !st.isDirectory()) refuse('.claude/worktrees/' + name + ' is not a folder of this project (a linked folder is refused)');
    const entry = listed().find(w => realOrNull(w.dir) === folder);
    if (!entry) refuse('.claude/worktrees/' + name + ' is not a side copy of this repository, so it is left alone');
    let admin = null;
    let ids = [];
    try { ids = fs.readdirSync(path.join(gitDir, 'worktrees')); } catch (e) { ids = []; }
    for (const id of ids) {
      let pointer = '';
      try { pointer = fs.readFileSync(path.join(gitDir, 'worktrees', id, 'gitdir'), 'utf8').trim(); } catch (e) { continue; }
      if (realOrNull(path.dirname(pointer)) === folder) admin = path.join(gitDir, 'worktrees', id);
    }
    if (admin === null) refuse('git holds no records for .claude/worktrees/' + name);
    return { name, folder, branch: entry.branch, head: entry.head, admin, there: ['--git-dir=' + admin, '--work-tree=' + folder] };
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
      const read = git(['read-tree', commit], own);
      if (read.status !== 0) failure = ['git could not read the commit, so nothing was changed', read];
      const files = failure ? [] : (git(['ls-files', '-z'], own).stdout || '').split('\0').filter(Boolean);
      const attrs = merge ? ['filter', 'merge'] : ['filter'];
      for (let at = 0; at < files.length && !failure && !driver; at += 200) {
        const r = git(['check-attr', '--cached', '-z'].concat(attrs, ['--'], files.slice(at, at + 200)), own);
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

  // Every file git keeps in a folder, against that folder's attribute files.
  // A status, a commit, a merge or a revert rereads any kept file whose time
  // changed (the agent can touch one) and passes it through its content
  // filter, so a filter named by an attributes file never saved in git is
  // refused before any of them runs there. Listing the files reads nothing.
  function refuseFolderDrivers(there, cwd, whatToAsk) {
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
    if (gitDirs.concat([path.join(holderRoot, '.git')]).some(g => inside(g, resolved))) refuse(what + ' is inside git\'s own folder: ' + given);
    const rel = path.relative(holderRoot, resolved).split(path.sep).join('/');
    if (rel === '' || rel.startsWith('-')) refuse(what + ' may not start with a dash: ' + given);
    return rel;
  }

  return { root, self, scriptsDir, ENV, refuse, gitFailed, git, ask, out, start, ruleWords, typed, mainFolder, repoFolder, refuseHooks, base, holdBase, listed, sideCopy, refuseTreeDrivers, changedPaths, refuseWorkDrivers, refuseFolderDrivers, lockedChanges, few, heldPath, originForFetch, NO_PROGRAM_TRANSPORT };
}

module.exports = { kit };
