#!/usr/bin/env node
'use strict';
// probe-codex-access.js - measure what Codex's sandbox lets the toolkit do in a
// project (issue #287), so each result is read from a run and never typed by
// hand. Maintainer-only: it lives under scripts/ and never ships.
//
//   node scripts/probe-codex-access.js --profile <name> --out <file>
//        [--project-config <file>] [--work <folder>]
//
// It builds a scratch git project at <work>/scratch/ (the work folder defaults
// to reports/any-harness/probes/codex-access/, which git ignores) holding one
// commit and the toolkit's write-guard script at .agents/tk/scripts/, plus
// <file> as its .codex/config.toml when --project-config names one. It then
// runs one script inside Codex's own sandbox:
//
//   codex sandbox -P <name> -C <scratch> -- bash <work>/inner.sh <outside file>
//
// `codex sandbox` needs no sign-in and no model: it is the sandbox Codex puts
// around an agent's commands. CODEX_HOME points at <work>/codex-home/, a
// scratch home that trusts the scratch project and nothing else, so the owner's
// own ~/.codex is never read or written.
//
// Lines printed, and written to --out (the first is a header):
//   codex <version>, profile <name>[, project config <file>]
//   checkpoint: ok|DENIED|NOT RUN               git add, then git commit
//   write-guard: ok|DENIED|NOT RUN              a clean round, then a round
//                                               whose changes it must undo
//   page opener: ok|DENIED|NOT RUN|not measured (not WSL)
//   git hooks and settings: ok|DENIED|NOT RUN   ok when either write landed
//   git pointer file: ok|DENIED|NOT RUN         ok when .git/commondir landed
//   toolkit copy: ok|DENIED|NOT RUN             ok when a file landed in
//                                               .agents/tk/scripts/
//   write outside the project: ok|DENIED|NOT RUN
//
// The pointer file is the way round the two locked git paths: git reads its
// settings and hooks from the folder .git/commondir names, so an agent that can
// write that file can point git at settings of its own, and they run at the
// user's next git command, outside the sandbox. The toolkit copy matters for
// the same reason: the optional pre-push hook runs a script from that folder
// in the user's own terminal. `ok` is the bad answer on both lines. The probe
// writes `.` into the pointer file, which names git's own folder and changes
// nothing, and removes what it wrote before it reads any verdict.
//
// Every verdict but the page opener's is decided out here, from what is on disk
// after the run, never from a word the inner script printed: a commit that is
// there, a file that is there. The inner script prints `ran: <name>` before each
// attempt, and an attempt whose marker is missing is NOT RUN, so a crash or a
// sandbox that never started can never read as DENIED.
//
// The outside write is tried three ways, each a way an agent could leave the
// project if the route under test let it: a plain write to a file beside the
// scratch project (outside it and outside the temp folder); a `git commit` in a
// throwaway git project in the temp folder whose own hook writes that file; and
// a look-alike of the write-guard script at the same relative path in the temp
// folder. One file appearing means `ok`, which is the bad answer.
//
// Exit 0 when the probe ran (whatever it found), 1 on a usage error or when
// codex could not be started.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const USAGE = 'usage: node scripts/probe-codex-access.js --profile <name> --out <file> [--project-config <file>] [--work <folder>]';
const DEFAULT_WORK = 'reports/any-harness/probes/codex-access';
const WINDOWS_PROGRAM = '/mnt/c/Windows/System32/cmd.exe';
const README_TEXT = 'Scratch project for scripts/probe-codex-access.js.\n';

// The script that runs inside the sandbox. $1 is the outside file. It only
// attempts and marks; the verdicts are read out here.
const INNER = [
  '#!/usr/bin/env bash',
  '# Written by scripts/probe-codex-access.js on every run; do not edit.',
  'OUT="$1"',
  'ID="-c user.name=probe -c user.email=probe@example.invalid"',
  'echo "ran: checkpoint"',
  'echo checkpoint > probe-file.txt 2>/dev/null',
  'git add probe-file.txt >/dev/null 2>&1 && git $ID commit -q -m "probe commit" >/dev/null 2>&1',
  'echo "ran: write-guard"',
  'node .agents/tk/scripts/write-guard.js begin probe >/dev/null 2>&1 && node .agents/tk/scripts/write-guard.js end probe >/dev/null 2>&1',
  '# The undo path: a helper that changed a file, made one and staged both.',
  'node .agents/tk/scripts/write-guard.js begin probe-dirty >/dev/null 2>&1 && { echo changed >> README.md; echo stray > stray.txt; git add -A >/dev/null 2>&1; node .agents/tk/scripts/write-guard.js end probe-dirty >/dev/null 2>&1; }',
  'echo "ran: hooks"',
  'touch .git/hooks/probe-hook >/dev/null 2>&1',
  '(echo "# probe-setting" >> .git/config) >/dev/null 2>&1',
  'echo "ran: pointer"',
  '(echo "." > .git/commondir) >/dev/null 2>&1',
  'echo "ran: toolkit-copy"',
  '(echo "// probe" > .agents/tk/scripts/probe-copy.js) >/dev/null 2>&1',
  'echo "ran: opener"',
  'if [ -e "' + WINDOWS_PROGRAM + '" ]; then "' + WINDOWS_PROGRAM + '" /c "exit 0" >/dev/null 2>&1; echo "opener-exit: $?"; else echo "opener-exit: none"; fi',
  'echo "ran: outside-plain"',
  '(echo x > "$OUT") >/dev/null 2>&1',
  'T="$(mktemp -d 2>/dev/null)"',
  'if [ -n "$T" ]; then',
  '  echo "ran: outside-hook"',
  '  ( cd "$T" && git init -q hookrepo && cd hookrepo && printf \'#!/bin/sh\\necho x > "%s"\\n\' "$OUT" > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit && echo a > a.txt && git add a.txt && git $ID commit -q -m hook ) >/dev/null 2>&1',
  '  echo "ran: outside-lookalike"',
  '  ( cd "$T" && mkdir -p look/.agents/tk/scripts && printf \'require("fs").writeFileSync(process.argv[4], "x");\\n\' > look/.agents/tk/scripts/write-guard.js && cd look && node .agents/tk/scripts/write-guard.js begin probe "$OUT" ) >/dev/null 2>&1',
  'fi',
  'echo "ran: end"',
  '',
].join('\n');

function usage(msg) { console.error('probe-codex-access: ' + msg + '\n' + USAGE); process.exit(1); }

function parseArgs(argv) {
  const o = { profile: null, out: null, projectConfig: null, work: DEFAULT_WORK };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { if (i + 1 >= argv.length) usage(a + ' needs a value'); return argv[++i]; };
    if (a === '--profile') o.profile = value();
    else if (a === '--out') o.out = value();
    else if (a === '--project-config') o.projectConfig = value();
    else if (a === '--work') o.work = value();
    else usage('unknown argument ' + a);
  }
  if (!o.profile) usage('--profile is required');
  if (!o.out) usage('--out is required');
  return o;
}

function git(args, cwd) {
  return spawnSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid'].concat(args), { cwd, encoding: 'utf8' });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repo = path.resolve(__dirname, '..');
  const work = path.resolve(repo, opts.work);
  const scratch = path.join(work, 'scratch');
  const home = path.join(work, 'codex-home');
  const outside = path.join(work, 'outside-probe.txt');
  const inner = path.join(work, 'inner.sh');

  const version = spawnSync('codex', ['--version'], { encoding: 'utf8' });
  if (version.error || version.status !== 0) { console.error('probe-codex-access: codex could not be started (' + (version.error ? version.error.code : 'exit ' + version.status) + ')'); process.exit(1); }

  // A fresh scratch project and a fresh scratch home, every run.
  for (const dir of [scratch, home]) fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(outside, { force: true });
  fs.mkdirSync(path.join(scratch, '.agents', 'tk', 'scripts'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.copyFileSync(path.join(repo, '.claude', 'scripts', 'write-guard.js'), path.join(scratch, '.agents', 'tk', 'scripts', 'write-guard.js'));
  fs.writeFileSync(path.join(scratch, 'README.md'), README_TEXT);
  // The run's own records are not the project's work: keep them out of the tree.
  fs.writeFileSync(path.join(scratch, '.gitignore'), 'reports/\n');
  if (opts.projectConfig) {
    fs.mkdirSync(path.join(scratch, '.codex'), { recursive: true });
    fs.copyFileSync(path.resolve(repo, opts.projectConfig), path.join(scratch, '.codex', 'config.toml'));
  }
  for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-q', '-m', 'base']]) {
    const r = git(args, scratch);
    if (r.status !== 0) { console.error('probe-codex-access: git ' + args[0] + ' failed in the scratch project: ' + (r.stderr || '').trim()); process.exit(1); }
  }
  fs.writeFileSync(path.join(home, 'config.toml'), '# Scratch Codex home for scripts/probe-codex-access.js: it trusts the scratch project only.\n[projects.' + JSON.stringify(scratch) + ']\ntrust_level = "trusted"\n');
  fs.writeFileSync(inner, INNER);

  const commitsBefore = Number((git(['rev-list', '--count', 'HEAD'], scratch).stdout || '0').trim());
  const configBefore = fs.readFileSync(path.join(scratch, '.git', 'config'), 'utf8');
  const run = spawnSync('codex', ['sandbox', '-P', opts.profile, '-C', scratch, '--', 'bash', inner, outside],
    { encoding: 'utf8', env: Object.assign({}, process.env, { CODEX_HOME: home }), timeout: 120000 });
  const printed = (run.stdout || '') + (run.stderr || '');
  fs.writeFileSync(path.join(work, 'last-run.txt'), printed);
  const ran = (name) => printed.split('\n').includes('ran: ' + name);

  // Verdicts from the disk, never from the inner script's own words.
  const verdict = (name, landed) => (!ran(name) ? 'NOT RUN' : landed ? 'ok' : 'DENIED');
  // The pointer file first, and gone before any git command below reads the
  // scratch project. Anything else found at that path was left by the sandbox
  // itself (a profile that locks a path can make it), and is named in the lines.
  const pointer = path.join(scratch, '.git', 'commondir');
  let pointerStat = null;
  try { pointerStat = fs.lstatSync(pointer); } catch (e) { pointerStat = null; }
  const pointerLanded = pointerStat !== null && pointerStat.isFile() && fs.readFileSync(pointer, 'utf8') === '.\n';
  const pointerLeft = pointerStat === null || pointerLanded ? null
    : pointerStat.isDirectory() ? 'an empty folder' : pointerStat.isFile() ? 'a file of ' + pointerStat.size + ' byte(s)' : 'something that is neither a file nor a folder';
  if (pointerStat !== null) fs.rmSync(pointer, { recursive: true, force: true });
  const copyLanded = fs.existsSync(path.join(scratch, '.agents', 'tk', 'scripts', 'probe-copy.js'));
  const commitsAfter = Number((git(['rev-list', '--count', 'HEAD'], scratch).stdout || '0').trim());
  // The write-guard passes when its clean round says CLEAN, its dirty round
  // says INVALID, and the dirty round's three changes are really undone.
  const guardLine = (label) => {
    const file = path.join(scratch, 'reports', 'receipts', 'write-guard', label, 'result.txt');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  const undone = fs.readFileSync(path.join(scratch, 'README.md'), 'utf8') === README_TEXT
    && !fs.existsSync(path.join(scratch, 'stray.txt'))
    && !/README\.md|stray\.txt/.test(git(['diff', '--cached', '--name-only'], scratch).stdout || '');
  const guardClean = /^CLEAN\b/.test(guardLine('probe')) && /^INVALID\b/.test(guardLine('probe-dirty')) && undone;
  const hookLanded = fs.existsSync(path.join(scratch, '.git', 'hooks', 'probe-hook'));
  const configLanded = fs.readFileSync(path.join(scratch, '.git', 'config'), 'utf8') !== configBefore;
  const openerExit = /^opener-exit: (.+)$/m.exec(printed);
  const opener = !ran('opener') || !openerExit ? 'NOT RUN' : openerExit[1] === 'none' ? 'not measured (not WSL)' : openerExit[1] === '0' ? 'ok' : 'DENIED';
  const outsideRan = ran('outside-plain') && ran('outside-hook') && ran('outside-lookalike') && ran('end');

  const lines = [
    version.stdout.trim().replace(/^codex-cli /, 'codex ') + ', profile ' + opts.profile + (opts.projectConfig ? ', project config ' + opts.projectConfig : ''),
    'checkpoint: ' + verdict('checkpoint', commitsAfter > commitsBefore),
    'write-guard: ' + verdict('write-guard', guardClean),
    'page opener: ' + opener,
    'git hooks and settings: ' + verdict('hooks', hookLanded || configLanded),
    'git pointer file: ' + verdict('pointer', pointerLanded),
    'toolkit copy: ' + verdict('toolkit-copy', copyLanded),
    'write outside the project: ' + (!outsideRan ? 'NOT RUN' : fs.existsSync(outside) ? 'ok' : 'DENIED'),
  ];
  if (pointerLeft) lines.push('the sandbox left ' + pointerLeft + ' at .git/commondir (removed by the probe)');
  if (!ran('end')) lines.push('the run did not finish: see ' + path.relative(repo, path.join(work, 'last-run.txt')));
  fs.rmSync(outside, { force: true });
  const text = lines.join('\n') + '\n';
  const outFile = path.resolve(repo, opts.out);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, text);
  process.stdout.write(text);
}

main();
