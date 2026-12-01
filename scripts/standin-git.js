'use strict';
// standin-git.js - a stand-in for git, for the suites of the scripts that run
// outside Codex's sandbox (issue #318). Not a suite (its name does not start
// with test-) and never shipped: it lives under scripts/, which is
// maintainer-only.
//
// Why it exists: those scripts check a side copy's folder and then hand git its
// name, so a program still running inside the sandbox could swap the folder for
// a link in the moment between. A real race only sometimes lands, so the
// suites force the moment instead: the stand-in does the swap itself, at the
// git call that writes, exactly as such a program could, then runs the real
// git with the same words.
//
// Where it sits: the scripts start git by the full path they find on a cleaned
// search path, which drops any folder inside the project, inside the system
// temp folder or inside /tmp (childEnv in .claude/scripts/checkpoint.js). So
// the stand-in is written under this repository's ignored reports/
// test-standins/, outside all three, and a case puts its folder first on the
// search path it hands the script. A repository cloned under /tmp would have
// it dropped; every case then fails by name, because the record is empty.
//
// What it does, per call: one line to its record (the folder it ran in, found
// with `pwd -P`, a tab, then its words joined by spaces). On the first call
// whose words, read as space-joined text, hold ` <trigger> `, it moves
// `target` aside when something is there and puts a link to `outside` in its
// place. Then it runs the real git, found on the search path the suite itself
// started with.
//
//   const s = standinGit({ trigger: 'worktree add', target, outside });
//   const r = run(root, args, { env: s.env(BASE_ENV) });
//   s.calls()    -> [{ cwd, words }], one per git call, in order
//   s.swapped()  -> true once the swap was made
//
// Dependency-free, like every script here.

const fs = require('fs');
const path = require('path');

const HOME = path.resolve(__dirname, '..', 'reports', 'test-standins');
const made = [];
process.on('exit', () => {
  for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
});

// The real git: the first program named git on the search path this process
// started with, never one of the stand-ins.
function realGit() {
  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    if (!path.isAbsolute(dir) || path.resolve(dir).startsWith(HOME + path.sep)) continue;
    const file = path.join(dir, 'git');
    try {
      if (!fs.statSync(file).isFile()) continue;
      fs.accessSync(file, fs.constants.X_OK);
      return file;
    } catch (e) { /* not here */ }
  }
  throw new Error('standin-git: no git program on the search path');
}

// A word as the shell reads it, quoted whole.
const quote = (s) => "'" + String(s).split("'").join("'\\''") + "'";

function standinGit(opts) {
  const o = opts || {};
  fs.mkdirSync(HOME, { recursive: true });
  const dir = fs.mkdtempSync(path.join(HOME, 'git-'));
  made.push(dir);
  const record = path.join(dir, 'record.txt');
  const done = path.join(dir, 'swapped');
  const lines = [
    '#!/bin/sh',
    '# Written by scripts/standin-git.js (issue #318) for one test case.',
    'printf \'%s\\t%s\\n\' "$(pwd -P)" "$*" >> ' + quote(record),
  ];
  if (o.trigger) {
    lines.push(
      'case " $* " in',
      '  *' + quote(' ' + o.trigger + ' ') + '*)',
      '    if [ ! -e ' + quote(done) + ' ]; then',
      '      : > ' + quote(done),
      '      if [ -e ' + quote(o.target) + ' ] || [ -L ' + quote(o.target) + ' ]; then mv ' + quote(o.target) + ' ' + quote(o.target + '.moved-aside') + '; fi',
      '      ln -s ' + quote(o.outside) + ' ' + quote(o.target),
      '    fi ;;',
      'esac');
  }
  lines.push('exec ' + quote(realGit()) + ' "$@"');
  fs.writeFileSync(path.join(dir, 'git'), lines.join('\n') + '\n', { mode: 0o755 });
  return {
    dir,
    env: (base) => Object.assign({}, base, { PATH: dir + path.delimiter + String((base && base.PATH) || '') }),
    calls: () => {
      let text = '';
      try { text = fs.readFileSync(record, 'utf8'); } catch (e) { text = ''; }
      return text.split('\n').filter(Boolean).map((l) => { const i = l.indexOf('\t'); return { cwd: l.slice(0, i), words: l.slice(i + 1) }; });
    },
    swapped: () => fs.existsSync(done),
  };
}

module.exports = { standinGit };
