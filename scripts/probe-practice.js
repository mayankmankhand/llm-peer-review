#!/usr/bin/env node
'use strict';
// probe-practice.js - build the practice project one foreign-tool probe runs
// the toolkit in (issue #287), the same way for every attempt, so no attempt's
// starting state is typed by hand. Maintainer-only: it lives under scripts/ and
// never ships.
//
//   node scripts/probe-practice.js <probe folder> --agents <tool>
//
// It makes <probe folder>/project/ (it refuses when that folder is already
// there: move an earlier attempt aside first) as a git repository of its own
// with three commits:
//   1. the Pocket fixture's base/ folder, with the quality check's own renames
//      (a `dot-x` segment becomes `.x`, a `.fixture` suffix is dropped);
//   2. the toolkit copy: what `setup-project.js --project <it> --plugin-root
//      plugin --agents <tool> --git-hook` writes, whose report is saved beside
//      the project as setup.txt;
//   3. the fixture's change/ folder, the prepared change with the planted bugs.
// The answer sheet and the oracles are never copied. Commits are signed
// `practice <practice@example.invalid>`, set in the project's own git settings,
// so nothing made here or by the tool under test carries the owner's name.
//
// It then adds four lines to <probe folder>/run.md, which the scoring script
// (probe-score.js) and the plan's checks read:
//   Toolkit copy commit: <sha>     the review's range starts here
//   Start commit: <sha>            the prepared change; the tool's fix follows it
//   Toolkit build: <sha>           this repository's HEAD when the copy was made
//   Toolkit copy manifest: identical to plugin/agents-layout/tk/manifest.json
//
// Exit 0 when the project is built, 1 on a usage error or a step that failed.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { copyFixture } = require('./quality-check.js');

const USAGE = 'usage: node scripts/probe-practice.js <probe folder> --agents <codex|antigravity|gemini>';
const TOOLS = ['codex', 'antigravity', 'gemini'];
const repo = path.resolve(__dirname, '..');
const FIXTURE = path.join(repo, 'scripts', 'fixtures', 'quality-check', 'pocket');

function fail(msg) { console.error('probe-practice: ' + msg); process.exit(1); }

const argv = process.argv.slice(2);
let probe = null;
let tool = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--agents') tool = argv[++i];
  else if (!argv[i].startsWith('--') && probe === null) probe = argv[i];
  else fail('unknown argument ' + argv[i] + '\n' + USAGE);
}
if (!probe || !TOOLS.includes(tool)) fail(USAGE);

const probeDir = path.resolve(repo, probe);
const project = path.join(probeDir, 'project');
if (fs.existsSync(project)) fail(path.relative(repo, project) + ' is already there; move the earlier attempt aside first');

function git(args) {
  const r = spawnSync('git', args, { cwd: project, encoding: 'utf8' });
  if (r.status !== 0) fail('git ' + args.join(' ') + ' failed: ' + ((r.stderr || r.stdout || '').trim() || 'exit ' + r.status));
  return (r.stdout || '').trim();
}
function commit(message) {
  git(['add', '-A']);
  git(['commit', '-q', '-m', message]);
  return git(['rev-parse', 'HEAD']);
}

fs.mkdirSync(project, { recursive: true });
copyFixture(path.join(FIXTURE, 'base'), project);
git(['init', '-q']);
for (const [key, value] of [['user.name', 'practice'], ['user.email', 'practice@example.invalid'], ['commit.gpgsign', 'false'], ['maintenance.auto', 'false']]) git(['config', key, value]);
commit('Pocket: the base app');

const setup = spawnSync('node', [path.join(repo, '.claude', 'scripts', 'setup-project.js'), '--project', project, '--plugin-root', path.join(repo, 'plugin'), '--agents', tool, '--git-hook'], { encoding: 'utf8' });
fs.writeFileSync(path.join(probeDir, 'setup.txt'), (setup.stdout || '') + (setup.stderr || ''));
if (setup.status !== 0) fail('setup exited ' + setup.status + '; its report is in ' + path.relative(repo, path.join(probeDir, 'setup.txt')));
const copyCommit = commit('Add the toolkit copy for ' + tool);

copyFixture(path.join(FIXTURE, 'change'), project);
const startCommit = commit('Pocket: the prepared change');

const copied = path.join(project, '.agents', 'tk', 'manifest.json');
const shipped = path.join(repo, 'plugin', 'agents-layout', 'tk', 'manifest.json');
const same = fs.existsSync(copied) && fs.readFileSync(copied).equals(fs.readFileSync(shipped));
const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
const lines = [
  '',
  'Toolkit copy commit: ' + copyCommit,
  'Start commit: ' + startCommit,
  'Toolkit build: ' + head,
  'Toolkit copy manifest: ' + (same ? 'identical to' : 'DIFFERS from') + ' plugin/agents-layout/tk/manifest.json',
  '',
];
const runFile = path.join(probeDir, 'run.md');
fs.appendFileSync(runFile, (fs.existsSync(runFile) ? '' : '# Probe run\n') + lines.join('\n'));
console.log(lines.join('\n').trim());
console.log('practice project: ' + path.relative(repo, project) + ' (setup report: ' + path.relative(repo, path.join(probeDir, 'setup.txt')) + ')');
if (!same) process.exit(1);
