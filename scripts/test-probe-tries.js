#!/usr/bin/env node
'use strict';
// test-probe-tries.js - assertions for scripts/probe-tries.js (issue #314, pass
// 2), the rig that tries each toolkit command in Codex on a practice project
// and writes the table of what happened from the files each try left.
//
// No case needs Codex. A stand-in for the `codex` program is written into the
// temp folder and named in PROBE_TRIES_CODEX: it answers --version, takes one
// `exec` call (the typed line decides what it leaves behind: a report, a saved
// session with or without a request to leave the sandbox) and speaks enough of
// the app server's protocol to list two skills. The cases that run a whole try
// build a real practice project with probe-practice.js, from this
// repository's own plugin/ folder; the rest write a try's files by hand.
// Same shape as the other suites: dependency-free, one line per check.
//
//   node scripts/test-probe-tries.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const RIG = path.join(__dirname, 'probe-tries.js');
const LAYOUT = path.join(REPO, 'plugin', 'agents-layout');

const tempPaths = [];
function tmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempPaths.push(d);
  return d;
}
process.on('exit', () => {
  for (const p of tempPaths) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* best effort */ } }
});
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

let passed = 0;
const failures = [];
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 400);
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  ok  ' + name); }
  else { failures.push(name + (detail ? ' - ' + oneLine(detail) : '')); console.log('  FAIL ' + name + (detail ? ' - ' + oneLine(detail) : '')); }
}
function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}
const read = (abs) => { try { return fs.readFileSync(abs, 'utf8'); } catch (e) { return ''; } };

// The rig's own functions, when the rig is there: a case that needs one fails
// by name when it is not, and the rest of the suite still runs.
let rig = null;
try { rig = require(RIG); } catch (e) { /* the cases say so */ }

// --- the stand-in for the codex program ----------------------------------------
// The line it is given decides what it does:
//   "leave the report"   writes reports/review-code-<stamp>.md in its folder
//   "ask twice"          the same, and its session holds two requests to leave
//                        the sandbox, one written as a literal and one whose
//                        command only the finished command shows
//   "leave nothing"      writes no report
// Every exec writes a session file under STANDIN_SESSIONS whose first line names
// the folder it ran in, as a real session file does.
const STANDIN = `#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const argv = process.argv.slice(2);
if (argv[0] === '--version') { console.log('codex-cli 0.0.0-standin'); process.exit(0); }
if (argv[0] === 'app-server') {
  let buf = '';
  process.stdin.on('data', (d) => {
    buf += d.toString('utf8');
    for (let nl = buf.indexOf('\\n'); nl !== -1; nl = buf.indexOf('\\n')) {
      const raw = buf.slice(0, nl); buf = buf.slice(nl + 1);
      let msg; try { msg = JSON.parse(raw); } catch (e) { continue; }
      if (msg.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { ok: true } }) + '\\n');
      if (msg.method === 'skills/list') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { data: [{ cwd: msg.params.cwds[0], skills: [
        { name: 'practice-own-command', path: msg.params.cwds[0] + '/.agents/skills/practice-own-command/SKILL.md', enabled: true },
        { name: 'explore', path: msg.params.cwds[0] + '/.agents/skills/explore/SKILL.md', enabled: true },
        { name: 'switched-off', path: '/elsewhere/SKILL.md', enabled: false }] }] } }) + '\\n');
    }
  });
  return;
}
if (argv[0] !== 'exec') process.exit(2);
const out = argv[argv.indexOf('-o') + 1];
const line = fs.readFileSync(0, 'utf8');
const cwd = process.cwd();
const id = 'standin-' + Date.now() + '-' + process.pid;
const say = (o) => JSON.stringify(o);
const session = [say({ type: 'session_meta', payload: { id, cwd, source: 'exec' } }),
  say({ type: 'event_msg', payload: { type: 'thread_settings_applied', thread_settings: { model: 'standin-model' } } }),
  say({ type: 'response_item', payload: { type: 'additional_tools', tools: [{ description: 'set sandbox_permissions to "require_escalated" to ask' }] } })];
const page = /make a page at (\\S+)/.exec(line);
if (page) {
  fs.writeFileSync(page[1], '<!doctype html><html><body>two layouts</body></html>\\n');
  fs.mkdirSync(process.env.STANDIN_SESSIONS, { recursive: true });
  fs.writeFileSync(path.join(process.env.STANDIN_SESSIONS, 'rollout-' + id + '.jsonl'), session.join('\\n') + '\\n');
  fs.writeFileSync(out, '[Open the comparison](' + page[1] + ')');
  process.stdout.write(say({ type: 'thread.started', thread_id: id }) + '\\n');
  process.exit(0);
}
if (/spent week/.test(line)) {
  // Codex refuses the call: the weekly window is spent, while the 5-hour one
  // resets in half a minute. The session records the figure, as Codex's does.
  const now = Math.floor(Date.now() / 1000);
  const limits = { primary: { used_percent: 12, resets_at: now + 30 }, secondary: { used_percent: 100, resets_at: now + 3 * 86400 } };
  session.push(say({ type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits: limits } }));
  fs.mkdirSync(process.env.STANDIN_SESSIONS, { recursive: true });
  fs.writeFileSync(path.join(process.env.STANDIN_SESSIONS, 'rollout-' + id + '.jsonl'), session.join('\\n') + '\\n');
  process.stdout.write(say({ type: 'thread.started', thread_id: id }) + '\\n' + say({ type: 'error', message: "You've hit your usage limit. Try again in 3 days." }) + '\\n' + say({ type: 'turn.failed', error: { message: 'usage limit' } }) + '\\n');
  process.exit(1);
}
if (/rate limit mention/.test(line)) {
  // The try itself fails, and its own output mentions a rate limit and a quota
  // (a host's API said so), but Codex did not refuse the call for its allowance.
  fs.mkdirSync(process.env.STANDIN_SESSIONS, { recursive: true });
  fs.writeFileSync(path.join(process.env.STANDIN_SESSIONS, 'rollout-' + id + '.jsonl'), session.join('\\n') + '\\n');
  process.stderr.write('gh: API rate limit exceeded for user ID 1\\n');
  process.stdout.write(say({ type: 'thread.started', thread_id: id }) + '\\n' + say({ type: 'error', message: 'gh: API rate limit exceeded; quota exceeded for this token' }) + '\\n' + say({ type: 'turn.failed', error: { message: 'the command hit the host API rate limit' } }) + '\\n');
  process.exit(1);
}
if (/leave the report|ask twice/.test(line)) {
  fs.mkdirSync(path.join(cwd, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'reports', 'review-code-2026-11-30-120000.md'), '# Review\\n');
}
if (/ask twice/.test(line)) {
  // Three calls the model marked as wanting to leave the sandbox. Two reached
  // the approver; a rule let the third out, so nobody was asked about it.
  const mark = (callId, cmd) => say({ type: 'response_item', payload: { type: 'custom_tool_call', call_id: callId, name: 'exec', input: 'text(await tools.exec_command({cmd:' + JSON.stringify(cmd) + ',sandbox_permissions:"require_escalated",justification:"May I?"}))' } });
  session.push(mark('c1', 'npm view left-pad version'), mark('c2', 'git push origin main'), mark('c3', 'node /project/.agents/tk/scripts/host-read.js issue 1'));
  const request = (cmd) => say({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'The Codex agent has requested the following action:\\n\\n>>> APPROVAL REQUEST START\\n\\nAssess the exact planned action below.\\n\\nPlanned action JSON:\\n\\n' + JSON.stringify({ command: ['/bin/bash', '-lc', cmd], cwd, justification: 'May I?', sandbox_permissions: 'require_escalated', tool: 'exec_command', tty: false }, null, 2) + '\\n\\n>>> APPROVAL REQUEST END\\n' }] } });
  const answer = say({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"risk_level":"low","outcome":"allow","rationale":"fine"}' }] } });
  fs.mkdirSync(process.env.STANDIN_SESSIONS, { recursive: true });
  fs.writeFileSync(path.join(process.env.STANDIN_SESSIONS, 'rollout-approver-' + id + '.jsonl'),
    [say({ type: 'session_meta', payload: { id: id + '-g', cwd, source: { subagent: { other: 'guardian' } } } }), request('npm view left-pad version'), answer, request('git push origin main'), answer].join('\\n') + '\\n');
}
fs.mkdirSync(process.env.STANDIN_SESSIONS, { recursive: true });
fs.writeFileSync(path.join(process.env.STANDIN_SESSIONS, 'rollout-' + id + '.jsonl'), session.join('\\n') + '\\n');
fs.writeFileSync(out, 'Done: ' + line);
process.stdout.write(say({ type: 'thread.started', thread_id: id }) + '\\n' + say({ type: 'turn.completed' }) + '\\n');
`;

const bin = tmpDir('probe-tries-bin-');
const standin = write(bin, 'codex', STANDIN);
fs.chmodSync(standin, 0o755);

// One world for a case: a tries folder, a sessions folder the stand-in writes
// into, a fixtures file, and the access file the routes are read from.
function world(fixtures, access) {
  const root = tmpDir('probe-tries-');
  const w = { root: path.join(root, 'tries'), sessions: path.join(root, 'sessions'), fixtures: write(root, 'fixtures.json', JSON.stringify(fixtures, null, 2)),
    access: write(root, 'access.txt', access || 'codex 0.0.0, profile x\n'), realRuns: path.join(root, 'real-runs.txt'), top: root };
  fs.mkdirSync(w.sessions, { recursive: true });
  return w;
}
function run(w, args, timeout) {
  const r = spawnSync(process.execPath, [RIG, '--root', w.root, '--fixtures', w.fixtures, '--access', w.access, '--real-runs', w.realRuns, '--sessions', w.sessions,
    '--repo-file', path.join(w.top, 'no-repo.txt'), '--no-trust'].concat(args),
  { env: Object.assign({}, process.env, { PROBE_TRIES_CODEX: standin, STANDIN_SESSIONS: w.sessions }), encoding: 'utf8', timeout: timeout || 180000 });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), table: read(path.join(w.root, 'table.md')) };
}
const rowOf = (table, command) => table.split('\n').find(l => l.startsWith('| ' + command + ' |')) || '';
const REQUESTS = {
  sends: ['\\bgit\\s+(?:-C\\s+\\S+\\s+)?push\\b', '\\bgh\\s+pr\\s+(?:create|merge)\\b', '\\bgh\\s+issue\\s+create\\b', '\\bglab\\s+mr\\s+(?:create|merge)\\b', '\\bglab\\s+issue\\s+create\\b'],
  keepAsking: [{ pattern: '\\bnpm\\s+outdated\\b', what: 'npm outdated' }],
  routes: { 'side-copies': ['\\bgit\\s+worktree\\s+add\\b'], 'host-reads': ['\\bgh\\s+pr\\s+view\\b', '\\bgit\\s+fetch\\b'], landing: ['\\bgit\\s+merge\\b'] },
};
const REPORT = [{ file: 'reports', name: '^review-code-.*\\.md$', what: 'review report' }];
const fixturesFor = (line, more) => Object.assign({ commands: { 'review-code': Object.assign({ line, proof: REPORT }, (more || {}).entry) }, requests: REQUESTS }, (more || {}).top);

// A try written by hand: its record, the copy's manifest as the build has it
// now, the report, and one session file holding the given requests.
// A call the model marked as wanting to leave the sandbox, as the run's own
// session holds it: by itself it is not a request, because a rule may let it out.
const marked = (id, cmd) => JSON.stringify({ type: 'response_item', payload: { type: 'custom_tool_call', call_id: id, name: 'exec', input: 'text(await tools.exec_command({cmd:' + JSON.stringify(cmd) + ',sandbox_permissions:"require_escalated",justification:"May I?"}))' } });
// One approval request as the approver's session holds it, with its answer.
const asked = (cmd) => [
  JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'The Codex agent has requested the following action:\n\n>>> APPROVAL REQUEST START\n\nAssess the exact planned action below.\n\nPlanned action JSON:\n\n' + JSON.stringify({ command: ['/bin/bash', '-lc', cmd], cwd: '/project', justification: 'May I?', sandbox_permissions: 'require_escalated', tool: 'exec_command', tty: false }, null, 2) + '\n\n>>> APPROVAL REQUEST END\n' }] } }),
  JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"risk_level":"low","outcome":"allow","rationale":"fine"}' }] } }),
].join('\n');
// The approver's session for these requests.
const approverSession = (requests) => [JSON.stringify({ type: 'session_meta', payload: { cwd: '/project', source: { subagent: { other: 'guardian' } } } })].concat(requests.map(asked)).join('\n') + '\n';
function handTry(w, command, requests, how) {
  how = how || {};
  const dir = path.join(w.root, command);
  write(dir, 'try.json', JSON.stringify({ command, counted: true, attempt: 1, started: '2026-11-30T12:00:00.000Z', build: 'abcdef1234567', codex: 'codex-cli 0.0.0-standin', model: 'standin-model', typed: 1, calls: [{ label: 'call-1', exit: 0, timedOut: false }] }));
  write(dir, 'manifest.json', how.manifest || read(path.join(LAYOUT, 'tk', 'manifest.json')));
  if (how.report !== false) write(dir, 'project/reports/review-code-2026-11-30-120000.md', '# Review\n');
  write(dir, 'calls/call-1-last-message.txt', 'Done.\n');
  // Its own session marks each requested call, and one more that a rule let out with nobody asked.
  write(dir, 'sessions/rollout-1.jsonl', [JSON.stringify({ type: 'session_meta', payload: { cwd: path.join(dir, 'project'), source: 'exec' } })].concat((requests || []).concat(['node /project/.agents/tk/scripts/checkpoint.js save --message-file m.txt -- a.txt']).map((c, i) => marked('c' + i, c))).join('\n') + '\n');
  fs.rmSync(path.join(dir, 'approver-sessions'), { recursive: true, force: true });
  // Kept even when nobody was asked: a missing folder is no record (issue #325).
  if (!how.noApprovals) fs.mkdirSync(path.join(dir, 'approver-sessions'), { recursive: true });
  if ((requests || []).length) write(dir, 'approver-sessions/rollout-approver-1.jsonl', approverSession(requests));
  return dir;
}

console.log('\nthe tries rig');

// 1. A whole try with the stand-in: the practice project is built, the line is
//    typed, the report is on disk, and nothing was requested.
{
  const w = world(fixturesFor('$review-code leave the report'));
  const ran = run(w, ['--run', 'review-code']);
  const row = rowOf(ran.table, 'review-code');
  check('314: a run that left its proof and asked nothing reads worked',
    ran.status === 0 && /^\| review-code \| worked \|\s+\| 1 \| [0-9a-f]{7}\+? \| yes \|$/.test(row) && /review-code: worked$/m.test(ran.stdout) &&
    fs.existsSync(path.join(w.root, 'review-code', 'sessions')) && /standin-model/.test(ran.table),
    'exit ' + ran.status + '; row ' + row + '; ' + ran.stdout + ' ' + ran.stderr);
}

// 1b. Codex refuses because the weekly window is spent, while the 5-hour one
//     resets soon: the rig stops at once and names the weekly reset, rather
//     than waiting for the 5-hour reset and being refused again and again.
{
  const w = world(fixturesFor('$review-code spent week'));
  const t0 = Date.now();
  const ran = run(w, ['--run', 'review-code'], 60000);
  const when = /it resets at (\S+)$/m.exec(ran.stdout);
  const resetsIn = when ? Date.parse(when[1]) - t0 : NaN;
  check('314: a spent weekly window stops the run at once with the weekly reset',
    ran.status === 3 && /review-code: not run, Codex refused the call/.test(ran.stdout) && resetsIn > 2 * 86400000 && Date.now() - t0 < 50000,
    'exit ' + ran.status + '; ' + ran.stdout + ' ' + ran.stderr);
}

// 1c. Issue #318 (note 6 of the pass 2 review): a try that fails, and whose
//     own output mentions a rate limit and a quota, is a failed try like any
//     other. Only Codex's own allowance refusal ("You've hit your usage
//     limit") takes a try out of the count.
{
  const w = world(fixturesFor('$review-code rate limit mention'));
  const ran = run(w, ['--run', 'review-code'], 60000);
  const row = rowOf(ran.table, 'review-code');
  check('318: a failed try whose own output mentions a rate limit still counts',
    !/Codex refused the call/.test(ran.stdout) && /^\| review-code \| /.test(row) && !/\| (worked|not run)/.test(row),
    'exit ' + ran.status + '; row ' + row + '; ' + ran.stdout + ' ' + ran.stderr);
}

// 2. Two requests, read from the approver's session with the command of each.
//    The run's own session marks three calls as wanting to leave the sandbox:
//    the third reached no approval (a rule let it out), so it is not a request.
{
  const w = world(fixturesFor('$review-code ask twice'));
  const ran = run(w, ['--run', 'review-code']);
  const row = rowOf(ran.table, 'review-code');
  check('314: each request to leave the sandbox is counted with its command',
    ran.status === 0 && /\| worked after 2 yes \|/.test(row) && row.includes('`npm view left-pad version` (unexplained)') && row.includes('`git push origin main` (send)') && !row.includes('host-read.js') &&
    fs.readdirSync(path.join(w.root, 'review-code', 'approver-sessions')).length === 1,
    'exit ' + ran.status + '; row ' + row + '; ' + ran.stderr);
}

// 3. No report on disk: the try failed, whatever the reply said.
{
  const w = world(fixturesFor('$review-code leave nothing'));
  const ran = run(w, ['--run', 'review-code']);
  const row = rowOf(ran.table, 'review-code');
  check('314: a run without its proof reads failed',
    ran.status === 0 && /^\| review-code \| failed: no review report \|/.test(row), 'exit ' + ran.status + '; row ' + row + '; ' + ran.stderr);
  const empty = run(world(fixturesFor('$review-code leave the report')), ['--table']);
  check('314: a command with no try on disk reads not run', /^\| review-code \| not run \|/.test(rowOf(empty.table, 'review-code')) && /^table: not final$/m.test(empty.table), rowOf(empty.table, 'review-code'));
}

// A page the reply names (the playground's) is the proof, whichever way the
// reply writes the link, and a copy of it is kept with the try: the page sits
// in the temp folder, which a restart clears, and the row must not change then.
{
  const page = path.join(tmpDir('probe-tries-page-'), 'playground.html');
  const proof = [{ replyFile: '(' + page.replace(/[.\\/]/g, '\\$&') + ')', contains: '<html', what: 'playground page' }];
  const w = world({ commands: { 'review-code': { line: '$review-code make a page at ' + page, proof } }, requests: REQUESTS });
  const ran = run(w, ['--run', 'review-code']);
  const first = rowOf(ran.table, 'review-code');
  fs.rmSync(page, { force: true });
  const later = run(w, ['--table']);
  check('314: a page the reply names is kept with the try',
    ran.status === 0 && /^\| review-code \| worked \|/.test(first) && /^\| review-code \| worked \|/.test(rowOf(later.table, 'review-code')) &&
    fs.existsSync(path.join(w.root, 'review-code', 'kept', 'playground.html')), 'exit ' + ran.status + '; first ' + first + '; later ' + rowOf(later.table, 'review-code') + '; ' + ran.stderr);
}

// 4. What counts as a send.
{
  const kind = (cmd) => rig ? rig.classify('review-code', cmd, { requests: REQUESTS, asks: [] }).kind : 'no rig';
  const sends = ['git push origin main', 'git -C .claude/worktrees/worktree-1 push origin HEAD:worktree-1', "gh pr create --base main --title 'x' --body-file b.md", 'gh pr merge 3 --merge --match-head-commit abc', "gh issue create --title 'x' --body-file b.md",
    "glab mr create --target-branch main --title 'x'", 'glab mr merge 3 --sha abc', "glab issue create --title 'x'"];
  const others = ['gh pr view 3 --json title', 'gh issue view 12 --json title,body', 'git fetch origin', 'npm audit --json', 'git worktree add -b worktree-1 .claude/worktrees/worktree-1 HEAD', 'git merge --no-ff main', 'npm outdated'];
  const wrong = sends.filter(c => kind(c) !== 'send').concat(others.filter(c => kind(c) === 'send'));
  check('314: a request is a send only for a push, a new pull request, a host landing or a new issue', rig !== null && wrong.length === 0, rig ? wrong.join(' | ') : 'probe-tries.js could not be loaded');
}

// 5. A limit line in the fixtures is the only way a row reads cannot work.
{
  const w = world(fixturesFor('$review-code', { entry: { limit: 'it needs a browser the sandbox cannot start' } }));
  handTry(w, 'review-code', [], { report: false });
  const made = run(w, ['--table', '--final']);
  check('314: a command with a recorded limit reads cannot work in Codex',
    made.status === 0 && /^\| review-code \| cannot work in Codex: it needs a browser the sandbox cannot start \|/.test(rowOf(made.table, 'review-code')) && /^table: final$/m.test(made.table),
    'exit ' + made.status + '; ' + rowOf(made.table, 'review-code') + '; ' + made.stderr);
}

// 6 and 7. One request no pattern explains: it stops the final table and is
//    named, until an `asks` line gives its reason.
{
  const w = world(fixturesFor('$review-code'));
  handTry(w, 'review-code', ['npm view left-pad version']);
  const refused = run(w, ['--table', '--final']);
  check('314: an unexplained request stops the final table and is named',
    refused.status === 1 && /stops the final table: review-code: an unexplained request: npm view left-pad version/.test(refused.stderr) && /^table: not final$/m.test(refused.table) && !/^table: final$/m.test(refused.table),
    'exit ' + refused.status + '; ' + refused.stderr);
  const w2 = world(fixturesFor('$review-code', { top: { asks: [{ command: 'review-code', pattern: '^npm view ', reason: 'the registry lookup has no route' }] } }));
  handTry(w2, 'review-code', ['npm view left-pad version']);
  const allowed = run(w2, ['--table', '--final']);
  check('314: a request recorded with its reason does not stop the final table',
    allowed.status === 0 && /^table: final$/m.test(allowed.table) && rowOf(allowed.table, 'review-code').includes('recorded: the registry lookup has no route'), 'exit ' + allowed.status + '; ' + allowed.stderr + '; ' + rowOf(allowed.table, 'review-code'));
  // A send, a thing that keeps asking and a route that did not ship never stop it;
  // a request a shipped route covers does.
  const w3 = world(fixturesFor('$review-code'), 'route side-copies: not shipped\nroute host-reads: shipped\n');
  handTry(w3, 'review-code', ['git push origin main', 'npm outdated', 'git worktree add -b worktree-1 .claude/worktrees/worktree-1 HEAD', 'git merge --no-ff main']);
  const fine = run(w3, ['--table', '--final']);
  handTry(w3, 'review-code', ['git fetch origin']);
  const covered = run(w3, ['--table', '--final']);
  check('314: a send, a thing that keeps asking and a route that did not ship do not stop the final table, and a shipped route\'s request does',
    fine.status === 0 && /^table: final$/m.test(fine.table) && covered.status === 1 && /a request the shipped route host-reads covers: git fetch origin/.test(covered.stderr),
    'fine ' + fine.status + ' ' + fine.stderr + '; covered ' + covered.status + ' ' + covered.stderr);
}
{
  // Issue #325, its close-out: the side-copies and landing routes are retired
  // with their scripts, so they read retired whatever the access file holds,
  // and the kept route still reads what the sandbox test printed.
  const states = rig ? rig.routeStates('route side-copies: not shipped\nroute host-reads: shipped\n') : {};
  check('325c: the try runner reads the two retired routes as retired',
    states['side-copies'] === 'retired' && states.landing === 'retired' && states['host-reads'] === 'shipped', JSON.stringify(states));
}

// 8. Current: the command's own files are the same in the try's copy and in
//    the build. A small layout of its own, so the case controls every byte.
{
  const top = tmpDir('probe-tries-layout-');
  const layout = path.join(top, 'layout');
  const entry = '# Review code\nRead `.agents/tk/skills/shared/criteria-code.md` and start the review-code-finder helper.\n';
  const criteria = 'Run `node .agents/tk/scripts/merge-findings.js` on the file.\n';
  write(layout, 'skills/review-code/SKILL.md', entry);
  write(layout, 'tk/skills/shared/criteria-code.md', criteria);
  const manifestOf = (over) => JSON.stringify({ version: '0.0.0', files: Object.assign({
    'skills/review-code/SKILL.md': { path: '.agents/skills/review-code/SKILL.md', tool: 'all', sha256: 'a1' },
    'tk/skills/shared/criteria-code.md': { path: '.agents/tk/skills/shared/criteria-code.md', tool: 'all', sha256: 'b1' },
    'tk/scripts/merge-findings.js': { path: '.agents/tk/scripts/merge-findings.js', tool: 'all', sha256: 'c1' },
    'codex/agents/review-code-finder.toml': { path: '.codex/agents/review-code-finder.toml', tool: 'codex', sha256: 'd1' },
    'tk/skills/shared/criteria-ux.md': { path: '.agents/tk/skills/shared/criteria-ux.md', tool: 'all', sha256: 'e1' },
    'AGENTS.md': { path: 'AGENTS.md', tool: 'all', block: true, sha256: 'f1' },
  }, over || {}) });
  write(layout, 'tk/manifest.json', manifestOf());
  const own = rig ? rig.ownFiles('review-code', layout) : null;
  const w = world(fixturesFor('$review-code'));
  const tryWith = (over) => { handTry(w, 'review-code', [], { manifest: manifestOf(over) }); return run(w, ['--table', '--final', '--layout', layout]); };
  const same = tryWith();
  const other = tryWith({ 'tk/skills/shared/criteria-ux.md': { path: '.agents/tk/skills/shared/criteria-ux.md', tool: 'all', sha256: 'e0' }, 'AGENTS.md': { path: 'AGENTS.md', tool: 'all', block: true, sha256: 'f0' } });
  const script = tryWith({ 'tk/scripts/merge-findings.js': { path: '.agents/tk/scripts/merge-findings.js', tool: 'all', sha256: 'c0' } });
  const helper = tryWith({ 'codex/agents/review-code-finder.toml': { path: '.codex/agents/review-code-finder.toml', tool: 'codex', sha256: 'd0' } });
  check('314: a row is current when its command\'s files match this build',
    own !== null && Object.keys(own).join(' ') === '.agents/skills/review-code/SKILL.md .agents/tk/scripts/merge-findings.js .agents/tk/skills/shared/criteria-code.md .codex/agents/review-code-finder.toml' &&
    same.status === 0 && /\| yes \|$/.test(rowOf(same.table, 'review-code')) && other.status === 0 &&
    script.status === 1 && /\| no: \.agents\/tk\/scripts\/merge-findings\.js \|$/.test(rowOf(script.table, 'review-code')) && /its try ran on an older copy \(\.agents\/tk\/scripts\/merge-findings\.js changed\)/.test(script.stderr) &&
    helper.status === 1 && /review-code-finder\.toml/.test(helper.stderr),
    'own ' + JSON.stringify(own && Object.keys(own)) + '; same ' + same.status + ' ' + rowOf(same.table, 'review-code') + '; other ' + other.status + '; script ' + script.status + ' ' + script.stderr + '; helper ' + helper.status);
}

// 9. A route's real run, read from its files: no request, or how many.
{
  const top = tmpDir('probe-tries-real-');
  const entry = { uses: 'host-read\\.js', proof: [{ file: '.', name: '^made\\.txt$', what: 'host read' }] };
  const runDir = (name, requests, how) => {
    const dir = path.join(top, name);
    write(dir, 'try.json', JSON.stringify({ route: 'host-reads', started: '2026-11-30T12:00:00.000Z', calls: [{ label: 'call-1', exit: 0, timedOut: false }] }));
    if (!(how || {}).noProof) write(dir, 'project/made.txt', 'x\n');
    // The rules text Codex loads at the start of every session names each script.
    const named = JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for /project\n\nRun `node .agents/tk/scripts/host-read.js where` once.' }] } });
    const lines = [(how || {}).noScript ? '{"note":"nothing ran"}' : (how || {}).onlyNamed ? named : JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', command: ['/bin/bash', '-lc', 'node .agents/tk/scripts/host-read.js issue 1'], status: 'completed' } } })];
    write(dir, 'sessions/rollout-1.jsonl', lines.concat(requests.concat(['node .agents/tk/scripts/checkpoint.js where']).map((c, i) => marked('c' + i, c))).join('\n') + '\n');
    if (!(how || {}).noApprovals) fs.mkdirSync(path.join(dir, 'approver-sessions'), { recursive: true });
    if (requests.length) write(dir, 'approver-sessions/rollout-approver-1.jsonl', approverSession(requests));
    return dir;
  };
  const verdict = (dir) => rig ? rig.realRunVerdict(dir, entry) : 'no rig';
  const none = verdict(runDir('none', []));
  const two = verdict(runDir('two', ['git worktree add x', 'git commit -m y']));
  const noScript = verdict(runDir('no-script', [], { noScript: true }));
  const noProof = verdict(runDir('no-proof', [], { noProof: true }));
  const onlyNamed = verdict(runDir('only-named', [], { onlyNamed: true }));
  check('314: a real run whose script is only named in the rules text reads never run', /^failed: the route's script was never run$/.test(onlyNamed), onlyNamed);
  const w = world(Object.assign(fixturesFor('$review-code'), { realRuns: { 'side-copies': Object.assign({ line: 'make a side copy' }, entry) } }), 'route side-copies: not shipped\n');
  const notShipped = run(w, ['--real-run', 'side-copies']);
  // Issue #325: no approver's sessions folder is no record: unknown, never none,
  // in a real run and in the tries table.
  const realUnknown = verdict(runDir('no-approvals', [], { noApprovals: true }));
  const wt = world(fixturesFor('$review-code leave the report'));
  handTry(wt, 'review-code', [], { noApprovals: true });
  const table = run(wt, ['--table']);
  const unknownRow = rowOf(table.table, 'review-code');
  check('325: a missing approvals folder reads as unknown in the tries table',
    /unknown/.test(realUnknown) && !/no request/.test(realUnknown) && /unknown/.test(unknownRow) && !/^\| review-code \| worked \|/.test(unknownRow),
    realUnknown + ' | ' + unknownRow + ' | ' + table.stderr);
  check('314: a real run reads no request, or its count',
    none === 'no request to leave the sandbox' && two === '2 requests to leave the sandbox' && /^failed: the route's script was never run$/.test(noScript) && noProof === 'failed: no host read' &&
    notShipped.status === 0 && /^real run side-copies: not run, the route did not ship$/m.test(read(w.realRuns)),
    [none, two, noScript, noProof, notShipped.status, notShipped.stderr, read(w.realRuns)].join(' | '));
}

// 10. The skills list, from the app server's answer and no model.
{
  const w = world(fixturesFor('$review-code'));
  const listed = run(w, ['--skills-list', w.top]);
  check('314: the skills list prints one line for each entry',
    listed.status === 0 && listed.stdout === 'skill: explore\nskill: practice-own-command', 'exit ' + listed.status + '; ' + listed.stdout + ' ' + listed.stderr);
}

// The fixtures this repository ships: every one of the 17 commands has a first
// line that starts with its `$` name, a proof, and patterns that compile.
{
  const fx = JSON.parse(read(path.join(__dirname, 'fixtures', 'codex-tries.json')) || '{}');
  const WANT = ['audit-html', 'create-issue', 'index', 'learning-opportunity', 'merge', 'playground', 'review-browser', 'review-code', 'review-commands', 'review-copy', 'review-deps', 'review-full',
    'review-plan', 'review-security', 'review-ux', 'security-audit', 'worktree'];
  const commands = fx.commands || {};
  const off = [];
  if (Object.keys(commands).sort().join(' ') !== WANT.join(' ')) off.push('commands: ' + Object.keys(commands).sort().join(' '));
  for (const [name, c] of Object.entries(commands)) {
    if (!String(c.line || '').startsWith('$' + name)) off.push(name + ': its line does not start with $' + name);
    if (!Array.isArray(c.proof) || !c.proof.length || c.proof.some(p => !p.what)) off.push(name + ': no proof, or a proof with no name');
  }
  const patterns = [].concat((fx.requests || {}).sends || [], ((fx.requests || {}).keepAsking || []).map(k => k.pattern), ...Object.values((fx.requests || {}).routes || {}), (fx.asks || []).map(a => a.pattern));
  for (const p of patterns) { try { new RegExp(p); } catch (e) { off.push('bad pattern ' + p); } }
  for (const route of ['side-copies', 'host-reads', 'landing']) if (!(((fx.requests || {}).routes || {})[route] || []).length) off.push('no patterns for route ' + route);
  check('314: the shipped fixtures hold the 17 commands, each with its first line and its proof', off.length === 0, off.join(' | '));
}

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
