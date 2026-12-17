#!/usr/bin/env node
'use strict';
// probe-practice.js - build the practice project one foreign-tool probe runs
// the toolkit in (issue #287), the same way for every attempt, so no attempt's
// starting state is typed by hand. Maintainer-only: it lives under scripts/ and
// never ships.
//
//   node scripts/probe-practice.js <probe folder> --agents <tool> [--project <folder>] [--fixture notebook|pocket]
//
// It makes <probe folder>/project/ (it refuses when that folder is already
// there: move an earlier attempt aside first) as a git repository of its own
// with three commits, from the quality check's Pocket fixture, or the one
// --fixture names (issue #315: a scored Codex review runs on both). With
// --project the repository is made in that folder instead, which must not
// exist yet, and <probe folder>/project is a link to
// it: a person trying the toolkit by hand works in a folder with a short path
// while the scoring script and the plan's checks still find it. The commits:
//   1. the fixture's base/ folder, with the quality check's own renames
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

const USAGE = 'usage: node scripts/probe-practice.js <probe folder> --agents <codex|antigravity|gemini> [--project <folder>] [--fixture notebook|pocket]';
const TOOLS = ['codex', 'antigravity', 'gemini'];
// The quality check's two practice projects; Pocket when --fixture is left out,
// so every caller older than #315 builds what it always built.
const FIXTURES = ['notebook', 'pocket'];
const repo = path.resolve(__dirname, '..');

function fail(msg) { console.error('probe-practice: ' + msg); process.exit(1); }

const argv = process.argv.slice(2);
let probe = null;
let tool = null;
let elsewhere = null;
let fixture = 'pocket';
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--agents') tool = argv[++i];
  else if (argv[i] === '--project') elsewhere = argv[++i];
  else if (argv[i] === '--fixture') fixture = argv[++i];
  else if (!argv[i].startsWith('--') && probe === null) probe = argv[i];
  else fail('unknown argument ' + argv[i] + '\n' + USAGE);
}
if (!probe || !TOOLS.includes(tool)) fail(USAGE);
if (!FIXTURES.includes(fixture)) fail('no fixture called ' + JSON.stringify(String(fixture)) + '; the fixtures are: ' + FIXTURES.join(', ') + '\n' + USAGE);
const FIXTURE = path.join(repo, 'scripts', 'fixtures', 'quality-check', fixture);
// The fixture's name as its commits carry it: `Pocket: the base app`.
const NAME = fixture[0].toUpperCase() + fixture.slice(1);

const probeDir = path.resolve(repo, probe);
const link = path.join(probeDir, 'project');
if (fs.existsSync(link)) fail(path.relative(repo, link) + ' is already there; move the earlier attempt aside first');
const project = elsewhere ? path.resolve(elsewhere) : link;
if (elsewhere && fs.existsSync(project)) fail(project + ' is already there; name a folder that does not exist yet');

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

fs.mkdirSync(probeDir, { recursive: true });
fs.mkdirSync(project, { recursive: true });
if (elsewhere) fs.symlinkSync(project, link, 'dir');
copyFixture(path.join(FIXTURE, 'base'), project);
git(['init', '-q']);
for (const [key, value] of [['user.name', 'practice'], ['user.email', 'practice@example.invalid'], ['commit.gpgsign', 'false'], ['maintenance.auto', 'false']]) git(['config', key, value]);
commit(NAME + ': the base app');

const setup = spawnSync('node', [path.join(repo, '.claude', 'scripts', 'setup-project.js'), '--project', project, '--plugin-root', path.join(repo, 'plugin'), '--agents', tool, '--git-hook'], { encoding: 'utf8' });
fs.writeFileSync(path.join(probeDir, 'setup.txt'), (setup.stdout || '') + (setup.stderr || ''));
if (setup.status !== 0) fail('setup exited ' + setup.status + '; its report is in ' + path.relative(repo, path.join(probeDir, 'setup.txt')));
const copyCommit = commit('Add the toolkit copy for ' + tool);

copyFixture(path.join(FIXTURE, 'change'), project);
const startCommit = commit(NAME + ': the prepared change');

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
console.log('practice project: ' + (elsewhere ? project + ', linked from ' + path.relative(repo, link) : path.relative(repo, project)) + ' (setup report: ' + path.relative(repo, path.join(probeDir, 'setup.txt')) + ')');
if (!same) process.exit(1);
