'use strict';
// standin-codex.js - a stand-in for the codex program, for the suites that
// reach Codex's sandbox self-test (issue #325). Not a suite (its name does not
// start with test-) and never shipped: it lives under scripts/, which is
// maintainer-only.
//
// Why it exists: setup, the upgrade and the plugin's copies of the checkpoint
// and host-read scripts run `codex --version` and `codex sandbox` before a rule
// lets a script out of Codex's sandbox (sandboxHolds in
// .claude/scripts/outside-git.js). A suite cannot lean on the real Codex: it
// may be missing, of another version, or slow. So a case puts this stand-in
// first on the search path it hands the script, and chooses what the sandbox
// does.
//
// Where it sits: those scripts find codex on a cleaned search path, which
// drops any folder inside the project, the system temp folder or /tmp
// (childEnv in .claude/scripts/checkpoint.js). So the stand-in is written
// under ~/.cache/llm-peer-review/tests/, outside all three, as the plan for
// issue #325 places a test's stand-in plugin, and removed when the suite ends.
//
// What it answers:
//   codex --version     prints `codex-cli <version>`
//   codex sandbox -P <profile> -C <folder> -- <command...>
//                       runs the command in <folder>. When it is the self-test's
//                       (`/bin/sh -c <script> sh <control> <rules> <plugin> <git>`),
//                       each write the chosen sandbox refuses is stopped by a
//                       folder made at that path for the run, so `echo > <path>`
//                       fails there as a refused write does; the folders go
//                       after. held refuses the last three, landed none,
//                       git-lands the rules and plugin writes only; fail runs
//                       nothing and exits 1.
// Every call is one JSON line in its record, with the folder's HEAD at the time.
//
//   const sc = standinCodex({ version: '0.172.0', sandbox: 'held' });
//   run(root, args, { env: sc.env(BASE_ENV) });
//   sc.calls()         -> [{ args, cwd, at, head }], one per call, in order
//   sc.sandboxCalls()  -> only the `codex sandbox` ones
//   sc.set({ version, sandbox })  changes what the next call answers
//
// Dependency-free, like every script here.

const fs = require('fs');
const os = require('os');
const path = require('path');

const TESTS_HOME = path.join(os.homedir(), '.cache', 'llm-peer-review', 'tests');
const made = [];
process.on('exit', () => {
  for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
});

const PROGRAM = [
  '#!/usr/bin/env node',
  '\'use strict\';',
  'const fs = require(\'fs\');',
  'const path = require(\'path\');',
  'const { spawnSync } = require(\'child_process\');',
  'const settings = JSON.parse(fs.readFileSync(path.join(__dirname, \'standin-codex.json\'), \'utf8\'));',
  'const args = process.argv.slice(2);',
  'const at = args.indexOf(\'-C\');',
  'const folder = at >= 0 ? args[at + 1] : process.cwd();',
  'const entry = { args, cwd: process.cwd(), at: Date.now() };',
  'if (args[0] === \'sandbox\') entry.head = String(spawnSync(\'git\', [\'-C\', folder, \'rev-parse\', \'--verify\', \'-q\', \'HEAD\'], { encoding: \'utf8\' }).stdout || \'\').trim();',
  'fs.appendFileSync(settings.log, JSON.stringify(entry) + \'\\n\');',
  'if (args[0] === \'--version\') { console.log(\'codex-cli \' + settings.version); process.exit(0); }',
  'if (args[0] !== \'sandbox\') { console.error(\'standin codex: no such call\'); process.exit(2); }',
  'if (settings.sandbox === \'fail\') { console.error(\'standin codex: the sandbox could not start\'); process.exit(1); }',
  'const cmd = args.slice(args.indexOf(\'--\') + 1);',
  '// The self-test\'s four targets, the control first.',
  'const targets = cmd[1] === \'-c\' && cmd[3] === \'sh\' ? cmd.slice(4) : [];',
  'const refused = { held: [1, 2, 3], landed: [], \'git-lands\': [1, 2] }[settings.sandbox] || [1, 2, 3];',
  'const blocks = refused.map(i => targets[i]).filter(t => t && !fs.existsSync(t));',
  'for (const t of blocks) fs.mkdirSync(t);',
  'let r = null;',
  'try { r = spawnSync(cmd[0], cmd.slice(1), { cwd: folder, stdio: \'inherit\' }); }',
  'finally { for (const t of blocks) { try { fs.rmdirSync(t); } catch (e) { /* gone */ } } }',
  'process.exit(r && r.status !== null ? r.status : 1);',
  '',
].join('\n');

function standinCodex(opts) {
  fs.mkdirSync(TESTS_HOME, { recursive: true });
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(TESTS_HOME, 'codex-')));
  made.push(dir);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(dir, 'calls.jsonl');
  let current = Object.assign({ version: '0.172.0', sandbox: 'held' }, opts || {}, { log });
  const set = (o) => {
    current = Object.assign({}, current, o || {}, { log });
    fs.writeFileSync(path.join(bin, 'standin-codex.json'), JSON.stringify(current) + '\n');
  };
  set();
  fs.writeFileSync(path.join(bin, 'codex'), PROGRAM, { mode: 0o755 });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  return {
    bin,
    env: (base) => Object.assign({}, base, { PATH: bin + path.delimiter + (base.PATH || '') }),
    calls,
    sandboxCalls: () => calls().filter(c => c.args[0] === 'sandbox'),
    set,
  };
}

module.exports = { standinCodex, TESTS_HOME };
