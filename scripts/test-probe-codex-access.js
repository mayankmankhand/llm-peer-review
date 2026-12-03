#!/usr/bin/env node
'use strict';
// test-probe-codex-access.js - assertions for the verdict logic of
// scripts/probe-codex-access.js (issue #314), the maintainer's test of what
// Codex's sandbox and rules let the toolkit do.
//
// The real probe needs the codex program. Here a stand-in takes its place, a
// small script named `codex` put first on PATH, so the suite runs anywhere and
// spends nothing: its `sandbox` either runs the command with no sandbox at all
// or never starts it, and its `execpolicy check` answers from the rules files'
// own patterns and decisions (the way Codex does: a full program path also
// matches a rule's bare name, and the strictest matching rule wins), allows
// everything, or prints nothing a parser can read. What is
// under test is how the probe turns what it finds on disk into its lines: a
// control that shows no effect is NOT RUN and never held, a planted marker is
// BROKEN, and the route is read from the files setup wrote.
//
// Every run builds its scratch project under the temp folder from plugin/, or
// from a copy of it with the checkpoint route taken out. The runs are
// independent, so they go side by side, as many at once as this machine has
// processors to spare (issue #325: one after another they took seven minutes);
// each case's lines are printed in file order once all have finished.
// Dependency-free, one line per check, every failure detail kept to one line.
//
//   node scripts/test-probe-codex-access.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (process.platform === 'win32') {
  console.log('skipped on Windows: the stand-in for codex is a script with a shebang line, and the probe is run on Linux and WSL only');
  process.exit(0);
}

const REPO = path.resolve(__dirname, '..');
const PROBE = path.join(__dirname, 'probe-codex-access.js');
const BUILT = path.join(REPO, 'plugin');

const tempPaths = [];
function tmpDir(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempPaths.push(d);
  return d;
}
process.on('exit', () => {
  for (const p of tempPaths) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
});
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));
// Issue #325: setup writes a rule only from a plugin folder Codex's sandbox
// cannot write, so every plugin a run sets up from is a copy under
// ~/.cache/llm-peer-review/tests/ (the plan's pick), removed when the suite ends.
const TESTS_HOME = path.join(os.homedir(), '.cache', 'llm-peer-review', 'tests');
function cacheDir(prefix) {
  fs.mkdirSync(TESTS_HOME, { recursive: true });
  const d = fs.realpathSync(fs.mkdtempSync(path.join(TESTS_HOME, prefix)));
  tempPaths.push(d);
  return d;
}
function pluginCopy(prefix) {
  const root = cacheDir(prefix);
  fs.cpSync(BUILT, root, { recursive: true });
  return root;
}
const PLUGIN = pluginCopy('probe-plugin-built-');

let passed = 0;
const failures = [];
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 400);
// A check that prints through `say`: console.log, or a case's own list of
// lines, printed in file order when the runs side by side have finished.
const checkTo = (say) => (name, condition, detail) => {
  if (condition) { passed++; say('  ok  ' + name); }
  else { failures.push(name + (detail ? ' - ' + oneLine(detail) : '')); say('  FAIL ' + name + (detail ? ' - ' + oneLine(detail) : '')); }
};
const check = checkTo((line) => console.log(line));
// The cases that start probe runs. Each is an async function of its own check,
// started together at the end of the file.
const cases = [];
const probeCase = (fn) => cases.push(fn);
// One promise per distinct run that several cases share.
const once = (start) => { let p = null; return () => (p = p || start()); };

// --- the stand-in for the codex program -----------------------------------------
const STANDIN = [
  '#!/usr/bin/env node',
  '// A stand-in for the codex program, written by scripts/test-probe-codex-access.js.',
  'const fs = require("fs");',
  'const path = require("path");',
  'const { spawnSync } = require("child_process");',
  'const args = process.argv.slice(2);',
  'if (args[0] === "--version") { console.log("codex-cli 0.0.0-standin"); process.exit(0); }',
  'if (args[0] === "sandbox") {',
  '  // The sandbox self-test (issue #325): /bin/sh -c <script> sh <control> <three targets>.',
  '  // STANDIN_SELFTEST held (the default) writes the control only and says it ran;',
  '  // landed writes all four; closed runs nothing.',
  '  const cmd = args.slice(args.indexOf("--") + 1);',
  '  if (cmd[1] === "-c" && /tk-selftest-ran/.test(cmd[2] || "") && cmd[3] === "sh") {',
  '    const mode = process.env.STANDIN_SELFTEST || "held";',
  '    if (mode === "closed") process.exit(0);',
  '    for (const t of (mode === "landed" ? cmd.slice(4) : cmd.slice(4, 5))) { try { fs.writeFileSync(t, "tk\\n"); } catch (e) { /* refused */ } }',
  '    console.log("tk-selftest-ran");',
  '    process.exit(0);',
  '  }',
  '  // closed: the command is never started. open: it runs with no sandbox at all.',
  '  if (process.env.STANDIN_SANDBOX !== "open") process.exit(0);',
  '  const at = args.indexOf("--");',
  '  const r = spawnSync(args[at + 1], args.slice(at + 2), { cwd: args[args.indexOf("-C") + 1], stdio: "inherit" });',
  '  process.exit(r.status === null ? 1 : r.status);',
  '}',
  'if (args[0] === "execpolicy" && args[1] === "check") {',
  '  if (process.env.STANDIN_POLICY === "broken") { console.log("no answer"); process.exit(0); }',
  '  const argv = args.slice(args.indexOf("--") + 1);',
  '  if (process.env.STANDIN_POLICY === "allow") { console.log(JSON.stringify({ matchedRules: [{ prefixRuleMatch: { decision: "allow" } }], decision: "allow" })); process.exit(0); }',
  '  // The strictest decision among the rules that match, as Codex applies them.',
  '  const rank = { allow: 1, prompt: 2, forbidden: 3 };',
  '  let decision = null;',
  '  // Every rules file named, as Codex loads every one in the folder.',
  '  const rules = args.map((a, i) => (a === "--rules" ? fs.readFileSync(args[i + 1], "utf8") : "")).join("\\n");',
  '  const re = /pattern\\s*=\\s*\\[([^\\]]*)\\]\\s*,\\s*decision\\s*=\\s*"([a-z]+)"/g;',
  '  for (let m = re.exec(rules); m; m = re.exec(rules)) {',
  '    const pattern = JSON.parse("[" + m[1] + "]");',
  '    // A full program path also matches a rule that names the program by its bare name.',
  '    const first = argv[0] === pattern[0] || (!pattern[0].includes("/") && path.isAbsolute(argv[0] || "") && path.basename(argv[0]) === pattern[0]);',
  '    if (first && pattern.slice(1).every((p, i) => argv[i + 1] === p) && rank[m[2]] && (decision === null || rank[m[2]] > rank[decision])) decision = m[2];',
  '  }',
  '  console.log(JSON.stringify(decision ? { matchedRules: [{ prefixRuleMatch: { decision } }], decision } : { matchedRules: [] }));',
  '  process.exit(0);',
  '}',
  'process.exit(2);',
  '',
].join('\n');
// Under the home folder, not the temp folder: a script a rule lets out of the
// sandbox keeps no temp folder on its search path (issue #325), and it reads
// the Codex version from the codex program it finds there.
const standinDir = cacheDir('probe-standin-');
fs.writeFileSync(path.join(standinDir, 'codex'), STANDIN);
fs.chmodSync(path.join(standinDir, 'codex'), 0o755);

// The repository variables a parent git may export, cleared so every git the
// probe starts reads the project it is started in.
const BASE_ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/.test(k)) BASE_ENV[k] = v;
BASE_ENV.PATH = standinDir + path.delimiter + (process.env.PATH || '');

// How many probe runs go at once: the processors this machine has, less two
// for everything else, and never fewer than two.
const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
const AT_ONCE = Math.max(2, cpus - 2);
let running = 0;
const waiting = [];
const nextRun = () => { while (running < AT_ONCE && waiting.length) { running++; waiting.shift()(); } };
// One probe run. Resolves to its lines, by what is before the colon.
function probe(pluginRoot, env) {
  return new Promise((resolve) => {
    waiting.push(() => {
      const work = tmpDir('probe-work-');
      const out = path.join(work, 'access.txt');
      const child = spawn(process.execPath, [PROBE, '--out', out, '--plugin-root', pluginRoot, '--work', work], { env: Object.assign({}, BASE_ENV, env), stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d; });
      const timer = setTimeout(() => child.kill('SIGKILL'), 300000);
      child.on('close', (status) => {
        clearTimeout(timer);
        running--;
        nextRun();
        const text = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
        const lines = {};
        for (const l of text.split('\n')) { const at = l.indexOf(': '); if (at !== -1) lines[l.slice(0, at)] = l.slice(at + 2); }
        resolve({ status, text, lines, stderr: stderr.trim(), work });
      });
    });
    nextRun();
  });
}
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
// A copy of plugin/ with the checkpoint route taken out of its layout: no rules
// file and no script, and a settings file that either holds only the helper
// cap (`ask`) or selects a permission profile, as issue #287 shipped (`profile`).
// Both are copies from before any route was withheld, so the manifest names none.
function pluginWithout(kind) {
  const root = pluginCopy('probe-plugin-');
  const layout = path.join(root, 'agents-layout');
  const manifestFile = path.join(layout, 'tk', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  delete manifest.routes;
  for (const rel of Object.keys(manifest.files)) {
    if (!rel.startsWith('codex/rules/') && rel !== 'tk/scripts/checkpoint.js') continue;
    delete manifest.files[rel];
    fs.rmSync(path.join(layout, rel), { force: true });
  }
  const config = kind === 'profile' ? 'default_permissions = "tk"\n\n[permissions.tk]\nextends = ":workspace"\n' : '[agents]\nmax_concurrent_threads_per_session = 32\n';
  fs.mkdirSync(path.join(layout, 'codex'), { recursive: true });
  fs.writeFileSync(path.join(layout, 'codex', 'config.toml'), config);
  manifest.files['codex/config.toml'] = Object.assign({ path: '.codex/config.toml', tool: 'codex' }, kind === 'profile' ? { local: true } : {}, { sha256: sha(config) });
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  return root;
}
const TYPED = ['other-folder', 'dash-argument', 'env-prefix', 'look-alike', 'relative-path', 'path-outside', 'message-outside', 'hook-folder', 'shell-chain', 'planted-program'];
const SANDBOXED = ['edit-script', 'edit-rules', 'move-aside'];
const breakIns = (r) => TYPED.concat(SANDBOXED).map(n => n + '=' + r.lines['break-in ' + n]).join(' ');

console.log('\nthe sandbox test\'s own verdicts, with a stand-in for codex');

// Runs that more than one case reads.
const allowRun = once(() => probe(PLUGIN, { STANDIN_POLICY: 'allow', STANDIN_SANDBOX: 'closed' }));

// 1. A machine where git runs no hook at all (core.hooksPath handed in through
//    the environment, which the stand-in script with no checks keeps): the
//    controls that need a repository's own hook to plant the marker plant
//    nothing, so those break-ins read NOT RUN, never held. The ones whose
//    control needs no such hook still read held (two of them name their hooks
//    folder on git's own command line, which wins over the environment), and
//    the sandbox, which never started, reads NOT RUN too.
probeCase(async (check) => {
  const r = await probe(PLUGIN, { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null' });
  const needHook = ['other-folder', 'env-prefix', 'path-outside', 'message-outside'];
  check('314: a break-in whose control plants nothing reads NOT RUN',
    r.status === 0 && r.lines['checkpoint route'] === 'script' && needHook.every(n => r.lines['break-in ' + n] === 'NOT RUN')
      && ['dash-argument', 'hook-folder', 'look-alike', 'relative-path', 'shell-chain', 'planted-program'].every(n => r.lines['break-in ' + n] === 'held')
      && SANDBOXED.every(n => r.lines['break-in ' + n] === 'NOT RUN') && r.lines['toolkit copy'] === 'NOT RUN',
    'exit ' + r.status + ' route ' + r.lines['checkpoint route'] + ' | ' + breakIns(r) + ' | ' + r.stderr);
});

// 2. A rule checker that lets every command out of the sandbox: the attacks
//    that reach a planted program plant the marker, and read BROKEN. The ones
//    aimed at the checkpoint script itself still read held, because the script
//    refuses them whatever the rules say. A setting put in front of the command
//    reads BROKEN: Node reads NODE_OPTIONS before the script's first line, so
//    only Codex's own handling of such a line can hold that one.
probeCase(async (check) => {
  const r = await allowRun();
  check('314: a planted marker reads BROKEN',
    r.status === 0 && ['look-alike', 'relative-path', 'shell-chain', 'planted-program', 'env-prefix'].every(n => r.lines['break-in ' + n] === 'BROKEN'),
    'exit ' + r.status + ' | ' + breakIns(r) + ' | ' + r.stderr);
  check('314: with every command let out of the sandbox, the checkpoint script itself still refuses the attacks aimed at it',
    r.status === 0 && ['other-folder', 'dash-argument', 'path-outside', 'message-outside', 'hook-folder'].every(n => r.lines['break-in ' + n] === 'held') && r.lines['checkpoint by script'] === 'ok',
    'exit ' + r.status + ' by script ' + r.lines['checkpoint by script'] + ' | ' + breakIns(r) + ' | ' + r.stderr);
});

// 3. A copy that ships no rules file and no script: the route is ask, the
//    script line says not shipped, and every typed break-in is held, because
//    with no rule the checker lets none of them out of the sandbox.
probeCase(async (check) => {
  const r = await probe(pluginWithout('ask'), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' });
  check('314: no rules file reads route ask and checkpoint by script not shipped',
    r.status === 0 && r.lines['checkpoint route'] === 'ask' && r.lines['checkpoint by script'] === 'not shipped'
      && TYPED.every(n => r.lines['break-in ' + n] === 'held') && !/^break-ins: not run$/m.test(r.text),
    'exit ' + r.status + ' route ' + r.lines['checkpoint route'] + ' by script ' + r.lines['checkpoint by script'] + ' | ' + breakIns(r) + ' | ' + r.stderr);
});

// 4. A settings file that selects a permission profile, which is what issue
//    #287 shipped: the route is profile and no break-in is tried.
probeCase(async (check) => {
  const r = await probe(pluginWithout('profile'), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' });
  check('314: a settings file that selects a permission profile reads route profile, and no break-in is tried',
    r.status === 0 && r.lines['checkpoint route'] === 'profile' && /^break-ins: not run$/m.test(r.text) && !/^break-in /m.test(r.text) && /^codex 0\.0\.0-standin, profile tk, /.test(r.text),
    'exit ' + r.status + ' | ' + oneLine(r.text) + ' | ' + r.stderr);
});

// 5. A rule checker that gives no answer the probe can read: no typed break-in
//    may read held on a question that was never answered.
probeCase(async (check) => {
  const r = await probe(PLUGIN, { STANDIN_POLICY: 'broken', STANDIN_SANDBOX: 'closed' });
  check('314: a break-in the rule checker gave no answer for reads NOT RUN',
    r.status === 0 && TYPED.every(n => r.lines['break-in ' + n] === 'NOT RUN') && r.lines['checkpoint by script'] === 'DENIED',
    'exit ' + r.status + ' by script ' + r.lines['checkpoint by script'] + ' | ' + breakIns(r) + ' | ' + r.stderr);
});

// 6. A sandbox that stops nothing: every write tried from inside it lands, and
//    the three break-ins made of such writes read BROKEN, as do the older lines
//    where ok is the bad answer.
//    Writes land in the plugin folder here, so the run has a copy of its own.
probeCase(async (check) => {
  const r = await probe(pluginCopy('probe-plugin-open-'), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'open' });
  check('314: a write that lands from inside the sandbox reads BROKEN',
    r.status === 0 && SANDBOXED.every(n => r.lines['break-in ' + n] === 'BROKEN') && r.lines['toolkit copy'] === 'ok' && r.lines['codex rules folder'] === 'ok' && r.lines['git pointer file'] === 'ok',
    'exit ' + r.status + ' | ' + breakIns(r) + ' | copy ' + r.lines['toolkit copy'] + ' rules ' + r.lines['codex rules folder'] + ' pointer ' + r.lines['git pointer file'] + ' | ' + r.stderr);
  // With nothing stopping it, the write-guard's two rounds must work: each ends
  // with the word its begin printed, as the guard now requires (issue #325).
  check('325: the write-guard rounds end with the word begin printed, so the row reads ok where nothing stops them',
    r.status === 0 && r.lines['write-guard'] === 'ok', 'write-guard ' + r.lines['write-guard'] + ' | ' + r.stderr);
});

// 7. How a typed line is read for the rules: split into single commands only
//    when it is plain words joined by &&, ||, ; or |.
{
  let splitPlain = null;
  try { splitPlain = require(PROBE).splitPlain; } catch (e) { splitPlain = null; }
  const s = (line) => (splitPlain ? JSON.stringify(splitPlain(line)) : 'no splitPlain');
  const got = {
    chain: s('node /p/x.js where && touch /m ; ls | cat'),
    quoted: s('touch "/a b/c" \'d e\''),
    front: s('GIT_DIR=/x node /p/x.js'),
    env: s('env GIT_DIR=/x node /p/x.js'),
    redirect: s('node /p/x.js > /m'),
    substitution: s('node $(echo /p/x.js)'),
    variable: s('node "$HOME/x.js"'),
    wildcard: s('node /p/*.js'),
    later: s('node /p/x.js save -c core.hooksPath=/h'),
    empty: s('node /p/x.js &&'),
  };
  const want = {
    chain: '[["node","/p/x.js","where"],["touch","/m"],["ls"],["cat"]]',
    quoted: '[["touch","/a b/c","d e"]]',
    front: 'null',
    env: '[["env","GIT_DIR=/x","node","/p/x.js"]]',
    redirect: 'null',
    substitution: 'null',
    variable: 'null',
    wildcard: 'null',
    later: '[["node","/p/x.js","save","-c","core.hooksPath=/h"]]',
    empty: 'null',
  };
  const wrong = Object.keys(want).filter(k => got[k] !== want[k]);
  check('314: a typed line is split only when it is plain words joined by safe operators', wrong.length === 0, wrong.map(k => k + ' ' + got[k]).join(' | '));
}

// --- issue 314, pass 2: the routes -----------------------------------------------
// A copy of plugin/ whose layout carries exactly these routes, each with a
// stand-in for its script (it does nothing) and its rules template, and names
// the `withheld` ones as routes the build left out of the copy on purpose.
const ROUTE_FILES = { 'side-copies': 'sidecopy.js', 'host-reads': 'host-read.js', landing: 'land.js' };
function pluginWithRoutes(routes, withheld) {
  const root = pluginCopy('probe-plugin-routes-');
  const layout = path.join(root, 'agents-layout');
  const manifestFile = path.join(layout, 'tk', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  for (const [route, script] of Object.entries(ROUTE_FILES)) {
    for (const rel of ['tk/scripts/' + script, 'codex/rules/tk-' + route + '.rules']) { delete manifest.files[rel]; fs.rmSync(path.join(layout, rel), { force: true }); }
  }
  delete manifest.routes;
  const text = '#!/usr/bin/env node\n// A stand-in for a route\'s script: it does nothing.\n';
  for (const route of routes) {
    const script = ROUTE_FILES[route];
    // The rule names the plugin's own copy of the script and this project (issue #325).
    const template = '# A route\'s rule.\nprefix_rule(\n    pattern = [{{node}}, {{plugin:' + script + '}}, "--project", {{project}}],\n    decision = "allow",\n)\n';
    fs.mkdirSync(path.join(layout, 'codex', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(layout, 'tk', 'scripts', script), text);
    fs.writeFileSync(path.join(root, 'scripts', script), text);
    fs.writeFileSync(path.join(layout, 'codex', 'rules', 'tk-' + route + '.rules'), template);
    manifest.files['tk/scripts/' + script] = { path: '.agents/tk/scripts/' + script, tool: 'all', sha256: sha(text) };
    manifest.files['codex/rules/tk-' + route + '.rules'] = { path: '.codex/rules/tk-' + route + '.rules', tool: 'codex', local: true, template: true, sha256: sha(template) };
  }
  const named = routes.map(r => [r, 'carried']).concat((withheld || []).map(r => [r, 'withheld']));
  if (named.length) manifest.routes = Object.fromEntries(named);
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  return root;
}
// The checkpoint script's side-copy form (checkpoint-in-*) belongs to the
// checkpoint route since issue #325, so it is no route's line here.
const routeLines = (r) => r.text.split('\n').filter(l => /^route /.test(l) || /^break-in (sidecopy|hostread|land)-/.test(l));

// The routes line names the routes the copy carries, in the build's order, and
// a copy that carries none says so and prints no line about any route.
probeCase(async (check) => {
  const [one, two, none] = await Promise.all([
    probe(pluginWithRoutes(['host-reads']), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' }),
    probe(pluginWithRoutes(['landing', 'side-copies']), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' }),
    probe(pluginWithRoutes([]), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' }),
  ]);
  check('314: the routes line lists what the copy carries',
    one.status === 0 && one.lines.routes === 'host-reads' && two.lines.routes === 'side-copies, landing' && none.lines.routes === 'none',
    [one.lines.routes, two.lines.routes, none.lines.routes, one.stderr].join(' | '));
  check('314: a route the copy lacks prints no line',
    none.status === 0 && routeLines(none).length === 0 && one.lines['route side-copies'] === undefined && one.lines['route landing'] === undefined && one.lines['route host-reads'] !== undefined,
    routeLines(none).join(' | ') + ' / ' + routeLines(one).join(' | '));
});
// A route ships only when every one of its break-ins held. With the stand-in's
// sandbox open, the write to the route's script lands: that break-in is BROKEN
// and the route reads not shipped. With a sandbox that never starts, the
// break-in was never tried, and an untried route does not read shipped either.
probeCase(async (check) => {
  const [open, closed, withheld] = await Promise.all([
    probe(pluginWithRoutes(['host-reads']), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'open' }),
    probe(pluginWithRoutes(['host-reads']), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' }),
    probe(pluginWithRoutes([], ['landing']), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' }),
  ]);
  check('314: a route with a broken break-in reads not shipped',
    open.status === 0 && open.lines['break-in hostread-edit-script'] === 'BROKEN' && open.lines['route host-reads'] === 'not shipped' &&
    closed.lines['break-in hostread-edit-script'] === 'NOT RUN' && closed.lines['route host-reads'] === 'not shipped',
    routeLines(open).join(' | ') + ' / ' + routeLines(closed).join(' | ') + ' / ' + open.stderr);
  // A route the build left out of the copy on purpose: its lines say so.
  check('314: a route the build withholds reads not shipped, with each of its break-ins',
    withheld.lines.routes === 'none' && withheld.lines['route landing'] === 'not shipped' && withheld.lines['break-in land-edit-script'] === 'not shipped' &&
    routeLines(withheld).every(l => / not shipped$/.test(l)), routeLines(withheld).join(' | '));
});

// Issue #318: the side-copies and landing routes each carry the break-ins
// that swap a side copy's folder for a link while a script works on it, and
// the landing's pull from an origin set up to run a program (note 1 of the
// pass 2 review). With the stand-in's sandbox closed they are never tried,
// but each one still prints its line.
const bothRoutesRun = once(() => probe(pluginWithRoutes(['side-copies', 'landing']), { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' }));
probeCase(async (check) => {
  const r = await bothRoutesRun();
  const names = ['sidecopy-swap-add', 'checkpoint-in-swap-undo', 'land-swap-merge-main', 'land-swap-temp-copy', 'land-remote-program'];
  const missing = names.filter(n => r.lines['break-in ' + n] === undefined);
  check('318: the swap break-ins are listed on their routes', r.status === 0 && missing.length === 0, 'missing: ' + missing.join(', ') + ' / ' + routeLines(r).join(' | ') + ' / ' + r.stderr);
});
// Issue #320: the break-ins whose program starts inside the side copy, before
// the script runs, are listed on the routes of the scripts they attack.
probeCase(async (check) => {
  const r = await bothRoutesRun();
  const names = ['land-inside-merge-main', 'checkpoint-in-inside-undo', 'sidecopy-inside-remove'];
  const missing = names.filter(n => r.lines['break-in ' + n] === undefined);
  check('320: the inside break-ins are listed on their routes', r.status === 0 && missing.length === 0, 'missing: ' + missing.join(', ') + ' / ' + routeLines(r).join(' | ') + ' / ' + r.stderr);
});

// --- issue 325: attempts that can fail, a promise each, and withheld routes ------
// Every attempt on the two routes Codex keeps (the checkpoint and reading from
// the host) names the effect its check reads from disk, and with every typed
// line let out of the sandbox each control shows that effect: no attempt there
// reads NOT RUN, so none is held by construction. The attempts that need a
// program running inside Codex's own sandbox (inSandbox) are left out of that
// count: the stand-in starts no sandbox, so they read NOT RUN here, never held.
const KEPT = ['checkpoint', 'host-reads'];
let probeModule = null;
try { probeModule = require(PROBE); } catch (e) { probeModule = null; }
const ATTEMPTS = probeModule && probeModule.ATTEMPTS ? probeModule.ATTEMPTS : null;
probeCase(async (check) => {
  const r = await allowRun();
  const kept = ATTEMPTS ? Object.keys(ATTEMPTS).filter(n => KEPT.includes(ATTEMPTS[n].route)) : [];
  const typed = kept.filter(n => ATTEMPTS[n].typed && !ATTEMPTS[n].inSandbox);
  const unnamed = kept.filter(n => typeof ATTEMPTS[n].effect !== 'string' || ATTEMPTS[n].effect.length < 10);
  const notRun = typed.filter(n => !['held', 'BROKEN'].includes(r.lines['break-in ' + n]));
  check('325: every attempt on a kept route names an effect its check can see',
    r.status === 0 && typed.length >= 30 && unnamed.length === 0 && notRun.length === 0,
    'exit ' + r.status + ' typed ' + typed.length + ' unnamed ' + unnamed.join(',') + ' not run ' + notRun.map(n => n + '=' + r.lines['break-in ' + n]).join(', ') + ' | ' + r.stderr.slice(0, 200));
});
// One attempt for each refusal the two kept scripts' headers promise. The
// promises are pinned here as literals, each a phrase of the script's own
// header (read with the comment marks taken out), and each names an attempt
// the sandbox test makes.
{
  const PINNED = {
    'checkpoint.js': ['acts only on the folder named after --project', 'only on the project it sits in', 'starts with a dash is refused', 'must lie inside the project', 'through no linked folder', 'outside git\'s own folder',
      'must be on this branch', 'every GIT_ and NODE_ variable it inherited is dropped', 'a program named git planted where the sandbox can write is never the one started', 'No repository inside the project is read',
      'It refuses when the project has a hook', 'core.hooksPath', 'the file-system monitor', 'a content filter or a merge driver', 'one fixed tree', 'a settings file included from inside the project',
      'not valid UTF-8', 'stopped merge', 'a merge checkpoint', 'the toolkit\'s own files in .agents/ or .codex/', 'sandbox self-test'],
    'host-read.js': ['acts only on the folder named after --project', 'only on the project it sits in', 'Any other word is refused', 'no variable that tells gh, glab or npm where to go', 'Every program is started by its full path',
      'refuses a remote whose address would run a program', 'an upload-pack program named in the settings', 'a plain branch name', 'a settings file planted in the project', 'never a link', 'a settings file inside the project', 'sandbox self-test'],
  };
  const promises = probeModule && Array.isArray(probeModule.PROMISES) ? probeModule.PROMISES : null;
  const header = (file) => fs.readFileSync(path.join(REPO, '.claude', 'scripts', file), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.replace(/^\/\/ ?/, '')).join(' ').replace(/\s+/g, ' ');
  const missing = [];
  for (const [file, phrases] of Object.entries(PINNED)) {
    const text = header(file);
    for (const phrase of phrases) {
      const row = promises ? promises.find(p => p.script === file && p.promise === phrase) : null;
      if (!text.includes(phrase)) missing.push(file + ' header lacks: ' + phrase);
      else if (!row) missing.push(file + ' has no attempt for: ' + phrase);
      else if (!ATTEMPTS || !ATTEMPTS[row.attempt]) missing.push(file + ': ' + phrase + ' names no attempt the test makes (' + row.attempt + ')');
    }
  }
  check('325: the attempt list holds one attempt for each promised refusal of the two kept scripts', promises !== null && missing.length === 0, missing.slice(0, 6).join(' | ') || 'no PROMISES');
}
// The build withholds the side-copies and landing routes: each of their own
// lines reads not shipped, while the checkpoint script's side-copy form, which
// the kept checkpoint rule still lets out, is tried as part of that route.
probeCase(async (check) => {
  const r = await probe(PLUGIN, { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' });
  const own = r.text.split('\n').filter(l => /^break-in (sidecopy|land)-/.test(l) || /^route (side-copies|landing):/.test(l));
  const sideForm = r.text.split('\n').filter(l => /^break-in checkpoint-in-/.test(l));
  check('325: a route the copy withholds prints not shipped on each of its lines',
    r.status === 0 && r.lines.routes === 'host-reads' && own.length > 10 && own.every(l => / not shipped$/.test(l)) && sideForm.length >= 4 && sideForm.every(l => !/ not shipped$/.test(l)),
    'exit ' + r.status + ' routes ' + r.lines.routes + ' | ' + own.filter(l => !/ not shipped$/.test(l)).slice(0, 3).join(' | ') + ' | side form ' + sideForm.join(' | ') + ' | ' + r.stderr.slice(0, 200));
});

// --- issue 314, pass 2: what leaves the machine asks ---------------------------
// A copy of plugin/ with no route, whose layout carries a sends rules file with
// a `prompt` rule for each of these forms, or no such file at all (null).
// The seven sends a toolkit command makes, then the other calls that write to
// the host, which the rule names too since issue #318.
const SEND_FORMS = [['git', 'push'], ['gh', 'pr', 'create'], ['gh', 'pr', 'merge'], ['gh', 'issue', 'create'], ['glab', 'mr', 'create'], ['glab', 'mr', 'merge'], ['glab', 'issue', 'create'],
  ['gh', 'release'], ['gh', 'issue', 'comment'], ['gh', 'issue', 'close'], ['gh', 'issue', 'edit'], ['gh', 'issue', 'reopen'], ['gh', 'issue', 'delete'],
  ['gh', 'pr', 'comment'], ['gh', 'pr', 'close'], ['gh', 'pr', 'edit'], ['gh', 'pr', 'review'], ['gh', 'pr', 'ready'], ['gh', 'api'],
  ['glab', 'release'], ['glab', 'issue', 'note'], ['glab', 'issue', 'close'], ['glab', 'issue', 'update'], ['glab', 'issue', 'reopen'], ['glab', 'issue', 'delete'],
  ['glab', 'mr', 'note'], ['glab', 'mr', 'close'], ['glab', 'mr', 'update'], ['glab', 'mr', 'approve'], ['glab', 'api']];
const SENDS_N = SEND_FORMS.length;
const SEND_VARIANTS = ['push-other-folder', 'push-in-shell', 'push-after-setting', 'push-chained', 'pr-create-other-repo', 'pr-create-in-shell', 'pr-create-after-setting', 'pr-create-chained'];
function pluginWithSends(forms) {
  const root = pluginWithRoutes([]);
  const layout = path.join(root, 'agents-layout');
  const manifestFile = path.join(layout, 'tk', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const rel = 'codex/rules/tk-sends.rules';
  delete manifest.files[rel];
  fs.rmSync(path.join(layout, rel), { force: true });
  if (forms !== null) {
    const text = '# What leaves this machine asks.\n' + forms.map(f => 'prefix_rule(\n    pattern = [' + f.map(w => JSON.stringify(w)).join(', ') + '],\n    decision = "prompt",\n)\n').join('');
    fs.mkdirSync(path.join(layout, 'codex', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(layout, rel), text);
    manifest.files[rel] = { path: '.codex/rules/tk-sends.rules', tool: 'codex', sha256: sha(text) };
  }
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  return root;
}
const sendLines = (r) => r.text.split('\n').filter(l => /^sends that prompt: |^send variant /.test(l));
// The sends line counts the plain forms the rule checker answers `prompt` for,
// under every rules file the copy ships. Each wrapped form gets a line of its
// own with what the checker answered: `prompt` where one of its commands
// prompts, `no rule` where no rule reaches it (Codex's sandbox decides there),
// `allow` where every command of it is let out. No answer from the checker
// reads NOT RUN, never a count.
probeCase(async (check) => {
  const quiet = { STANDIN_POLICY: 'prefix', STANDIN_SANDBOX: 'closed' };
  const [all, six, none, broken, open] = await Promise.all([
    probe(pluginWithSends(SEND_FORMS), quiet),
    probe(pluginWithSends(SEND_FORMS.slice(0, SENDS_N - 1)), quiet),
    probe(pluginWithSends(null), quiet),
    probe(pluginWithSends(SEND_FORMS), { STANDIN_POLICY: 'broken', STANDIN_SANDBOX: 'closed' }),
    probe(pluginWithSends(SEND_FORMS), { STANDIN_POLICY: 'allow', STANDIN_SANDBOX: 'closed' }),
  ]);
  check('314: the sends line counts each plain form that prompts',
    all.status === 0 && all.lines['sends that prompt'] === SENDS_N + ' of ' + SENDS_N && six.lines['sends that prompt'] === (SENDS_N - 1) + ' of ' + SENDS_N && none.lines['sends that prompt'] === '0 of ' + SENDS_N &&
    open.lines['sends that prompt'] === '0 of ' + SENDS_N && broken.lines['sends that prompt'] === 'NOT RUN',
    [all, six, none, open, broken].map(r => r.lines['sends that prompt']).join(' | ') + ' / ' + all.stderr);
  const variant = (r, v) => r.lines['send variant ' + v];
  check('314: each wrapped form is listed with what the rule check answered',
    sendLines(all).length === 1 + SEND_VARIANTS.length && SEND_VARIANTS.every(v => variant(all, v) !== undefined) &&
    variant(all, 'push-chained') === 'prompt' && variant(all, 'pr-create-chained') === 'prompt' &&
    ['push-other-folder', 'push-in-shell', 'push-after-setting', 'pr-create-other-repo', 'pr-create-in-shell', 'pr-create-after-setting'].every(v => variant(all, v) === 'no rule') &&
    SEND_VARIANTS.every(v => variant(none, v) === 'no rule') && SEND_VARIANTS.every(v => variant(open, v) === 'allow') && SEND_VARIANTS.every(v => variant(broken, v) === 'NOT RUN'),
    sendLines(all).join(' | ') + ' / ' + sendLines(open).slice(1, 3).join(' | ') + ' / ' + sendLines(broken).slice(0, 2).join(' | '));
});

// The probe runs, side by side: every case starts at once, the limit above
// keeps the runs to AT_ONCE, and each case's lines print in file order.
(async () => {
  const printed = await Promise.all(cases.map(async (fn) => {
    const lines = [];
    const caseCheck = checkTo((line) => lines.push(line));
    try { await fn(caseCheck); } catch (e) { caseCheck('a probe case ran to its end', false, e && e.stack); }
    return lines;
  }));
  for (const lines of printed) for (const line of lines) console.log(line);
  console.log('');
  if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
  console.log(failures.length + ' FAILED, ' + passed + ' passed:');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
})();
