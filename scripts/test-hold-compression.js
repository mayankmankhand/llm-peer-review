#!/usr/bin/env node
'use strict';
// test-hold-compression.js - tests for scripts/hold-compression.js (issue 293), the maintainer-only
// script that holds an automatic compression while a loop stage is running and lets it through at
// the stage's closing call. Every case builds its own throwaway project and session record under the
// system temp folder; nothing here reads this repository's real sessions or writes its real log.
//
// A case name starts with "293:" so the plan's checks can find it in the test gate's failure list;
// the cases of issue 341 and of the review's six older findings start with "341:" and "R<n>:".
//
// Issue 341: a review's or an exploration's closing check ends the stage only when its own result
// reads pass and the report it names is not older than the stage. The script reads the time in a
// report's name as this machine's local time, so the suite fixes the zone to UTC and every case
// reads the same on any machine (its children inherit it).
process.env.TZ = 'UTC';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'hold-compression.js');
// Loaded inside a guard, so a missing or broken script fails every case by name instead of
// stopping the suite before any case prints.
let hc = {};
let loadError = null;
try { hc = require(SCRIPT); } catch (e) { loadError = e; }

let passed = 0, failed = 0;
function must(cond, detail) {
  if (!cond) throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
}
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    failed++;
    const why = loadError ? 'the script did not load: ' + loadError.message : (e && e.message) || String(e);
    console.log('not ok - ' + name + ' :: ' + String(why).slice(0, 400));
  }
}

// ---- record rows, shaped as Claude Code writes them -----------------------------------------------

let clock = Date.parse('2026-11-14T00:00:00.000Z');
let counter = 0;
const ts = () => new Date(clock += 1000).toISOString();
const uid = () => 'u' + (++counter);

const userRow = (content, extra) => Object.assign({ parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content }, uuid: uid(), timestamp: ts() }, extra || {});
// A command the owner typed: the shape of a real typed /explore row.
const typed = (name, args) => userRow('<command-message>' + name + '</command-message>\n<command-name>/' + name + '</command-name>\n<command-args>' + (args || '') + '</command-args>');
const assistant = (blocks, size, extra) => Object.assign({
  parentUuid: 'p' + counter, isSidechain: false, type: 'assistant',
  message: { model: 'claude-opus-5-5', id: 'msg_' + uid(), role: 'assistant', content: blocks,
    usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: size - 10, output_tokens: 40 } },
  uuid: uid(), timestamp: ts(),
}, extra || {});
const bash = (command) => ({ type: 'tool_use', id: 'toolu_' + uid(), name: 'Bash', input: { command, description: 'x' } });
const skill = (name, args) => ({ type: 'tool_use', id: 'toolu_' + uid(), name: 'Skill', input: args ? { skill: name, args } : { skill: name } });
const write = (filePath) => ({ type: 'tool_use', id: 'toolu_' + uid(), name: 'Write', input: { file_path: filePath, content: 'abc1234\n' } });
const result = (text) => userRow([{ tool_use_id: 'toolu_x', type: 'tool_result', content: text }]);
// A closing check's own result, as Claude Code records it: a tool result naming the call's id, with
// the check's JSON (pass true or false) as its text.
const checkResult = (call, pass) => userRow([{ tool_use_id: call.id, type: 'tool_result', content: '{\n  "generatedAt": "x",\n  "pass": ' + (pass === false ? 'false' : 'true') + ',\n  "failed": []\n}' }]);
// A closing call and its passing result: the two rows that end a stage (issue 341).
const closed = (call, size) => [assistant([call], size), checkResult(call, true)];
const boundary = (pre, post) => ({ parentUuid: null, logicalParentUuid: 'p', isSidechain: false, type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: pre, postTokens: post }, uuid: uid(), timestamp: ts() });
const blob = (text) => ({ type: 'api-request-blob', sessionId: 's', hash: 'h' + uid(), message: { role: 'user', content: [{ type: 'text', text }] } });

// The report it names carries a time after every stage start in this suite (the clock runs on
// 2026-11-14, UTC), so it reads as a report of the running stage.
const CHAIN_REVIEW = 'node .claude/scripts/session-init.js --chain review --report reports/review-orchestrator-2026-11-15-000000.md --ledger reports/receipts/x/ledger.json';

// ---- a throwaway project, one session record, and the hook calls ----------------------------------

function sandbox(env) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hold-293-'));
  const project = path.join(root, 'project');
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  const dir = path.join(root, 'home', 'projects', 'proj');
  fs.mkdirSync(dir, { recursive: true });
  const session = 'sess-' + uid();
  const record = path.join(dir, session + '.jsonl');
  fs.writeFileSync(record, '');
  // Every record here is complete before the attempt, so the wait for Claude Code's pending write
  // is switched off; the case that tests that wait turns it back on.
  const opts = { env: env === undefined ? { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' } : env, projectDir: project, dataDir: path.join(project, 'reports', 'hold-compression'), settle: { floorMs: 0, quietMs: 0, capMs: 0 } };
  const logFile = path.join(opts.dataDir, 'log.jsonl');
  const rows = () => { try { return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } };
  const sb = {
    root, project, record, session, opts, rows,
    add(...items) { fs.appendFileSync(record, items.map((r) => JSON.stringify(r) + '\n').join('')); return sb; },
    input(extra) { return JSON.stringify(Object.assign({ session_id: session, transcript_path: record, cwd: project, hook_event_name: 'PreCompact', trigger: 'auto', custom_instructions: '' }, extra || {})); },
    start(source) {
      return hc.run('start', JSON.stringify({ session_id: session, transcript_path: record, cwd: project, hook_event_name: 'SessionStart', source: source || 'startup' }), opts);
    },
    // One attempt at an automatic compression. Returns the exit code and the log row it wrote.
    pre(extra) {
      const before = rows().length;
      const r = hc.run('pre', sb.input(extra), opts);
      const after = rows();
      return { exit: r.exit, stdout: r.stdout, row: after.length > before ? after[after.length - 1] : null };
    },
  };
  return sb;
}
const held = (a) => a.exit === 2 && a.row && a.row.decision === 'held';
const through = (a, reason) => a.exit === 0 && a.row && a.row.decision === 'through' && a.row.reason === reason;
const show = (a) => ({ exit: a.exit, row: a.row });

// ---- the rule ---------------------------------------------------------------------------------------

test('293: a due compression is held while a stage is running', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a), show(a));
  must(a.stdout === '', 'the attempt printed: ' + a.stdout);
});

test('293: let through after the stage\'s closing call', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  must(held(sb.pre()), 'not held before the closing call');
  sb.add(...closed(bash(CHAIN_REVIEW), 520000));
  const a = sb.pre();
  must(through(a, 'no-stage'), show(a));
});

test('293: let through at the worked-out limit', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute'), assistant([bash('ls')], 500000));
  must(held(sb.pre()), 'first attempt not held');
  sb.add(assistant([bash('ls')], 899999));
  const below = sb.pre();
  must(held(below) && below.row.limit === 900000, show(below));
  sb.add(assistant([bash('ls')], 900000));
  const at = sb.pre();
  must(through(at, 'limit') && at.row.limit === 900000, show(at));
});

test('293: the limit follows the first attempt and the percentage, and never passes 90% of 1,000,000', () => {
  must(hc.limitFor(500000, 50) === 900000, hc.limitFor(500000, 50));
  must(hc.limitFor(400000, 50) === 720000, hc.limitFor(400000, 50));
  must(hc.limitFor(70000, 35) === 180000, hc.limitFor(70000, 35));
  must(hc.limitFor(600000, 50) === 900000, 'capped: ' + hc.limitFor(600000, 50));
  must(hc.limitFor(990000, 30) === 900000, 'capped: ' + hc.limitFor(990000, 30));
  // The first attempt fixes the window for the whole stretch: a later, larger attempt does not move it.
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 400000));
  const first = sb.pre();
  must(held(first) && first.row.limit === 720000, show(first));
  sb.add(assistant([bash('ls')], 650000));
  const later = sb.pre();
  must(held(later) && later.row.limit === 720000, show(later));
  sb.add(assistant([bash('ls')], 720000));
  must(through(sb.pre(), 'limit'), 'not let through at 720000');
});

test('293: never held with no lowered percentage', () => {
  for (const env of [{}, { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '90' }, { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '95' }, { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: 'abc' }, { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '0' }]) {
    const sb = sandbox(env);
    sb.start('startup');
    sb.add(typed('review'), assistant([bash('ls')], 500000));
    const a = sb.pre();
    must(through(a, 'no-lowered-pct'), { env, got: show(a) });
  }
  // With nothing in the environment, the project's settings file is read.
  const sb = sandbox({});
  fs.writeFileSync(path.join(sb.project, '.claude', 'settings.json'), JSON.stringify({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' } }));
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.pct === 50, { from: 'settings', got: show(a) });
  // A value in the environment wins over the settings file, even when it is 90 or more.
  const sb2 = sandbox({ CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '92' });
  fs.writeFileSync(path.join(sb2.project, '.claude', 'settings.json'), JSON.stringify({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' } }));
  sb2.start('startup');
  sb2.add(typed('review'), assistant([bash('ls')], 500000));
  must(through(sb2.pre(), 'no-lowered-pct'), 'the settings file overrode the environment');
});

// Until R9 (the owner's choice A, 2026-12-20) a resumed session and a session with no saved note
// were never held. Now the hold rebuilds its view from the session's record and holds, and its log
// row says why it rebuilt; the limit's cap (R10) keeps a rebuilt view inside the real window.
test('293: a resumed session is held, its view read from its record', () => {
  const sb = sandbox();
  sb.start('resume');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
});

test('293: a session with no saved note is held, its view rebuilt from its record', () => {
  const sb = sandbox();
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.rebuilt === 'no-state', show(a));
});

test('293: held again after the next compression', () => {
  const sb = sandbox();
  sb.start('resume');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  must(held(sb.pre()), 'not held in a resumed stretch');
  sb.add(boundary(500000, 40000));
  sb.start('compact');
  sb.add(assistant([bash('ls')], 45000), assistant([bash('ls')], 480000));
  const a = sb.pre();
  must(held(a) && a.row.limit === 864000, show(a));
  // A missing note works the same way: the restart after a compression starts a seen stretch.
  const sb2 = sandbox();
  sb2.add(typed('review'), assistant([bash('ls')], 500000));
  must(held(sb2.pre()), 'not held with no note');
  sb2.add(boundary(500000, 40000));
  sb2.start('compact');
  sb2.add(assistant([bash('ls')], 500000));
  must(held(sb2.pre()), 'not held after the next compression');
});

test('293: never held for a helper', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const a = sb.pre({ agent_id: 'a1b2c3', agent_type: 'review-code-finder' });
  must(through(a, 'helper'), show(a));
  const sub = path.join(path.dirname(sb.record), sb.session, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const helperRecord = path.join(sub, 'agent-a1.jsonl');
  fs.writeFileSync(helperRecord, JSON.stringify(typed('review')) + '\n' + JSON.stringify(assistant([bash('ls')], 500000)) + '\n');
  const b = sb.pre({ transcript_path: helperRecord });
  must(through(b, 'helper'), show(b));
});

test('293: never held when the trigger is not auto', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  for (const trigger of ['manual', undefined, '']) {
    const a = sb.pre({ trigger });
    must(through(a, 'not-auto'), { trigger, got: show(a) });
  }
});

test('293: let through on unreadable input', () => {
  const sb = sandbox();
  sb.start('startup');
  for (const text of ['not json', '', '[]', JSON.stringify({ trigger: 'auto', transcript_path: sb.record }), JSON.stringify({ session_id: '../../etc', trigger: 'auto', transcript_path: sb.record })]) {
    const r = hc.run('pre', text, sb.opts);
    const rows = sb.rows();
    const row = rows[rows.length - 1];
    must(r.exit === 0 && row && row.decision === 'through' && row.reason === 'unreadable-input', { text, exit: r.exit, row });
  }
});

test('293: let through on an unreadable record', () => {
  const sb = sandbox();
  sb.start('startup');
  const a = sb.pre({ transcript_path: path.join(sb.root, 'no-such-record.jsonl') });
  must(through(a, 'unreadable-record'), show(a));
});

test('293: let through on an unreadable size', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), result('no call has run yet'));
  const a = sb.pre();
  must(through(a, 'unreadable-size'), show(a));
});

test('293: let through when anything throws', () => {
  const sb = sandbox();
  const blocker = path.join(sb.root, 'a-file');
  fs.writeFileSync(blocker, 'x');
  const opts = Object.assign({}, sb.opts, { dataDir: path.join(blocker, 'hold') });
  const r = hc.run('pre', sb.input(), opts);
  must(r.exit === 0, 'exit ' + r.exit);
  const s = hc.run('start', JSON.stringify({ session_id: sb.session, transcript_path: sb.record, source: 'startup' }), opts);
  must(s.exit === 0 && s.stdout === '', { exit: s.exit, stdout: s.stdout });
});

// ---- how a stage starts ------------------------------------------------------------------------------

test('293: a stage started by a typed command is held', () => {
  for (const stage of ['explore', 'create-plan', 'execute', 'review', 'document']) {
    const sb = sandbox();
    sb.start('startup');
    sb.add(typed(stage), assistant([bash('ls')], 500000));
    const a = sb.pre();
    must(held(a) && a.row.stage === stage, { stage, got: show(a) });
  }
});

test('293: a stage loaded by name is held', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(assistant([skill('create-plan', 'issue 293')], 300000), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'create-plan', show(a));
});

test('293: a stage with tk: in front is held, typed or by name', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('tk:execute'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'execute', show(a));
  const sb2 = sandbox();
  sb2.start('startup');
  sb2.add(assistant([skill('tk:review')], 300000), assistant([bash('ls')], 500000));
  const b = sb2.pre();
  must(held(b) && b.row.stage === 'review', show(b));
});

// ---- how a stage ends --------------------------------------------------------------------------------

test('293: each stage\'s own closing call lets the next attempt through', () => {
  const cases = [
    ['explore', bash('node .claude/scripts/session-init.js --chain explore --summary reports/explore/2026-11-15-000000-x.md')],
    ['execute', bash('node .claude/scripts/session-init.js --chain execute | head -c 1500')],
    ['review', bash('node /home/u/Projects/p/.claude/scripts/session-init.js --chain review --report reports/review-orchestrator-2026-11-15-000000.md --ledger l.json | node -e \'let s=""\'')],
    ['create-plan', bash('node .claude/scripts/render-html.js --shell plan --name PLAN-x --out-dir plans --stable --no-abs --data /tmp/plan-render.Ab12/data.json')],
    ['create-plan', bash('S=/tmp/x cp a b && node .claude/scripts/render-html.js --shell plan --name PLAN-x --out-dir plans --stable --data /tmp/x/data.json')],
    ['document', write('/home/u/Projects/p/artifacts/html/.last-cycle')],
    ['document', bash('git status --short && git rev-parse HEAD > artifacts/html/.last-cycle && cat artifacts/html/.last-cycle')],
  ];
  for (const [stage, call] of cases) {
    const sb = sandbox();
    sb.start('startup');
    sb.add(typed(stage), assistant([bash('ls')], 500000));
    must(held(sb.pre()), { stage, why: 'not held before its closing call' });
    sb.add(assistant([call], 510000), checkResult(call, true));
    const a = sb.pre();
    must(through(a, 'no-stage'), { stage, call: call.input, got: show(a) });
  }
});

test('293: the quoted spelling of the hand-off check ends the stage', () => {
  for (const command of [
    'node "/home/u/.claude/plugins/cache/llm-peer-review/tk/8.0.22/scripts/session-init.js" --chain review --report reports/review-orchestrator-2026-11-15-000000.md',
    "node '/home/u/my projects/p/.claude/scripts/session-init.js' --chain review --report reports/review-orchestrator-2026-11-15-000000.md",
  ]) {
    const sb = sandbox();
    sb.start('startup');
    sb.add(typed('review'), assistant([bash('ls')], 500000));
    must(held(sb.pre()), 'not held before');
    const call = bash(command);
    sb.add(assistant([call], 510000), checkResult(call, true));
    const a = sb.pre();
    must(through(a, 'no-stage'), { command, got: show(a) });
  }
});

test('293: the plan page render does not close a running build', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute', 'PLAN-x.md'), assistant([bash('node .claude/scripts/render-html.js --shell plan --name PLAN-x --out-dir plans --stable --data /tmp/p/data.json')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'execute', show(a));
});

test('293: merge, review-full and the other unheld commands are never held', () => {
  for (const start of [typed('merge'), typed('tk:merge'), typed('review-full'), typed('review-code'), typed('pair-debug'), assistant([skill('review-full')], 300000), assistant([skill('tk:review-security')], 300000)]) {
    const sb = sandbox();
    sb.start('startup');
    // A review left running with no closing call, then the unheld command starts.
    sb.add(typed('review'), start, assistant([bash('ls')], 500000));
    const a = sb.pre();
    must(through(a, 'no-stage'), { start: start.message.content, got: show(a) });
  }
});

// ---- issue 341: a stage ends on its own closing check that passed, for this stage ----------------------
// The replay of 2026-12-18 (reports/issues-338-339-341/replay-341.js) is the real case: a review
// ended on a check that named the review report of 15 December, and a compression went through
// 19 seconds later.

test('341: a closing check for another report keeps the hold', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const old = bash('node .claude/scripts/session-init.js --chain review --report reports/review-orchestrator-2026-11-13-125424.md');
  sb.add(...closed(old, 510000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
});

test('341: a closing check that fails keeps the hold', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const first = bash(CHAIN_REVIEW);
  sb.add(assistant([first], 510000), checkResult(first, false));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
  // The stage goes on, and its next check that passes ends it.
  sb.add(...closed(bash(CHAIN_REVIEW), 520000));
  const b = sb.pre();
  must(through(b, 'no-stage'), show(b));
});

test('341: a closing check that passes on a report of this stage ends it', () => {
  for (const [stage, command] of [
    ['review', CHAIN_REVIEW],
    ['explore', 'node .claude/scripts/session-init.js --chain explore --summary reports/explore/2026-11-15-000000-a-topic.md'],
  ]) {
    const sb = sandbox();
    sb.start('startup');
    sb.add(typed(stage), assistant([bash('ls')], 500000));
    const call = bash(command);
    // The call alone, before its result is in the record, ends nothing.
    sb.add(assistant([call], 510000));
    must(held(sb.pre()), { stage, why: 'the call ended the stage before its result' });
    sb.add(checkResult(call, true));
    const a = sb.pre();
    must(through(a, 'no-stage'), { stage, got: show(a) });
  }
});

test("341: a build's closing check ends the stage on a pass", () => {
  const CHAIN_EXECUTE = 'node .claude/scripts/session-init.js --chain execute';
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute'), assistant([bash('ls')], 500000));
  sb.add(...closed(bash(CHAIN_EXECUTE), 510000));
  must(through(sb.pre(), 'no-stage'), 'a passing build check did not end the build');
  const sb2 = sandbox();
  sb2.start('startup');
  sb2.add(typed('execute'), assistant([bash('ls')], 500000));
  const failing = bash(CHAIN_EXECUTE);
  sb2.add(assistant([failing], 510000), checkResult(failing, false));
  const a = sb2.pre();
  must(held(a) && a.row.stage === 'execute', show(a));
});

// Found by the replay at Step 10 of the plan for issues 338 to 341: sessions pipe the check through
// a formatter more often than not (11 review checks and 5 build checks since 2026-10-25), so its
// result reads "recorded pass=true" or "pass true failed [] notes []" rather than "pass": true.
test('341: a passing check read through a formatter still ends the stage', () => {
  const shapes = ['recorded pass=true [] []', 'pass true failed [] notes []', '{"pass":true,"failed":[]}', 'pass: true'];
  for (const shape of shapes) {
    const sb = sandbox();
    sb.start('startup');
    sb.add(typed('review'), assistant([bash('ls')], 500000));
    const call = bash(CHAIN_REVIEW + ' | node -e "fmt"');
    sb.add(assistant([call], 510000), userRow([{ tool_use_id: call.id, type: 'tool_result', content: shape }]));
    const a = sb.pre();
    must(through(a, 'no-stage'), { shape, got: show(a) });
  }
  // And a failing one, in the same shapes, keeps it.
  for (const shape of ['recorded pass=false [{"condition":"digest"}]', 'pass false failed [x]']) {
    const sb = sandbox();
    sb.start('startup');
    sb.add(typed('review'), assistant([bash('ls')], 500000));
    const call = bash(CHAIN_REVIEW + ' | node -e "fmt"');
    sb.add(assistant([call], 510000), userRow([{ tool_use_id: call.id, type: 'tool_result', content: shape }]));
    must(held(sb.pre()), { shape, why: 'a failing check ended the stage' });
  }
});

test('341: a result with no call before it changes nothing', () => {
  const sb = sandbox();
  sb.start('startup');
  // A result whose call is not in the record, and a passing result of a call that is no closing check.
  const other = bash('cat reports/review-orchestrator-2026-11-15-000000.md');
  sb.add(typed('review'), result('{\n  "pass": true\n}'), assistant([other], 500000), checkResult(other, true));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
});

test('341: a report that is missing or carries no time keeps the hold', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  sb.add(...closed(bash('node .claude/scripts/session-init.js --chain review --report reports/review-no-time.md'), 510000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
  // A report with no time in its name, written after the stage began, is judged by its file.
  const sb2 = sandbox();
  sb2.start('startup');
  fs.mkdirSync(path.join(sb2.project, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(sb2.project, 'reports', 'review-latest.md'), '# report\n');
  sb2.add(typed('review'), assistant([bash('ls')], 500000));
  sb2.add(...closed(bash('node .claude/scripts/session-init.js --chain review --report reports/review-latest.md'), 510000));
  const b = sb2.pre();
  must(through(b, 'no-stage'), show(b));
});

// Found by the review of 2026-12-20: sessions stamp review report names in local time on some runs
// and in world time (UTC) on others (reports/issues-338-339-341/proofs.md). On a machine behind world
// time, a world-time name read as local time lands hours late, so a report from earlier that day
// passed for this stage's. A name whose local reading is later than the closing call itself cannot be
// local time, so it is read as world time.
test('341: a report named in world time is read as world time', () => {
  const two = (n) => String(n).padStart(2, '0');
  const stamp = (ms, utc) => {
    const d = new Date(ms);
    const [y, mo, da, h, mi, s] = utc
      ? [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]
      : [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
    return y + '-' + two(mo + 1) + '-' + two(da) + '-' + two(h) + two(mi) + two(s);
  };
  const was = process.env.TZ;
  process.env.TZ = 'America/New_York'; // five hours behind world time in November
  try {
    for (const [label, offset, utc, ends] of [
      ['world time, two hours before the stage', -2 * 3600 * 1000, true, false],
      ['world time, this stage', 2000, true, true],
      ['local time, this stage', 2000, false, true],
    ]) {
      const sb = sandbox();
      sb.start('startup');
      const began = clock + 1000; // the typed row's time
      sb.add(typed('review'), assistant([bash('ls')], 500000));
      const report = 'reports/review-orchestrator-' + stamp(began + offset, utc) + '.md';
      sb.add(...closed(bash('node .claude/scripts/session-init.js --chain review --report ' + report), 510000));
      const a = sb.pre();
      must(ends ? through(a, 'no-stage') : held(a) && a.row.stage === 'review', { label, report, got: show(a) });
    }
  } finally { process.env.TZ = was; }
});

// ---- the review of 2026-11-13: a late first reading and a model switch (R10, R13) ------------------

test('R9: a session picked up on its own record is held again', () => {
  // 2026-11-30 (reports/issues-338-339-341/pause-1130.md): after a six-hour pause the hold let a
  // compression through as "not-seen" mid-review. Each way the hold can lose track of a stretch now
  // rebuilds from the record and holds, and the log row names which one it was.
  const stage = (sb) => { sb.start('startup'); sb.add(typed('review'), assistant([bash('ls')], 500000)); must(held(sb.pre()), 'not held before'); };
  // Its saved note is gone.
  const lost = sandbox();
  stage(lost);
  fs.rmSync(path.join(lost.opts.dataDir, 'sessions', lost.session + '.json'));
  lost.add(assistant([bash('ls')], 510000));
  const a = lost.pre();
  must(held(a) && a.row.rebuilt === 'no-state', { case: 'no saved note', got: show(a) });
  // The same record reached by another path.
  const moved = sandbox();
  stage(moved);
  const link = path.join(path.dirname(moved.record), 'link-' + moved.session + '.jsonl');
  fs.symlinkSync(moved.record, link);
  moved.add(assistant([bash('ls')], 510000));
  const b = moved.pre({ transcript_path: link });
  must(held(b) && b.row.rebuilt === 'path-changed', { case: 'path changed', got: show(b) });
  // A record shorter than the place the hold had reached.
  const short = sandbox();
  stage(short);
  short.add(assistant([bash('cat ' + 'x'.repeat(4000))], 505000));
  short.pre();
  fs.writeFileSync(short.record, JSON.stringify(typed('review')) + '\n' + JSON.stringify(assistant([bash('ls')], 510000)) + '\n');
  const c = short.pre();
  must(held(c) && c.row.rebuilt === 'record-shorter', { case: 'record shorter', got: show(c) });
  // A resumed session keeps what its saved note knew.
  const resumed = sandbox();
  stage(resumed);
  resumed.start('resume');
  resumed.add(assistant([bash('ls')], 510000));
  const d = resumed.pre();
  must(held(d) && d.row.first === 500000, { case: 'resumed', got: show(d) });
});

test('R10: a late first reading keeps the limit inside the window', () => {
  // The practice record of 2026-11-13 (reports/checks/PLAN-issue-293/step-7/practice/): the second
  // compression's first attempt read 166,113 on a 200,000 window at 50 percent, and the limit came
  // out at 299,003, past the window.
  must(hc.limitFor(166113, 50) <= 180000, 'limit ' + hc.limitFor(166113, 50));
  // The windows that held before still give what they gave.
  must(hc.limitFor(70000, 35) === 180000 && hc.limitFor(500000, 50) === 900000 && hc.limitFor(400000, 50) === 720000, 'an older limit moved');
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute'), assistant([bash('ls')], 166113));
  must(held(sb.pre()), 'not held at the first attempt');
  sb.add(assistant([bash('ls')], 185000));
  const a = sb.pre();
  must(through(a, 'limit') && a.row.limit <= 180000, show(a));
});

test('R13: a model switch forgets the old window', () => {
  // A call made by another model, as Claude Code records it after /model.
  const onModel = (model, size) => { const row = assistant([bash('ls')], size); row.message.model = model; return row; };
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute'), onModel('claude-opus-5-5', 500000));
  const first = sb.pre();
  must(held(first) && first.row.limit === 900000, show(first));
  // After a switch to a model with a smaller window, the next attempt sets the window again.
  sb.add(onModel('claude-haiku-5-5', 160000));
  const again = sb.pre();
  must(held(again) && again.row.first === 160000 && again.row.limit === 180000, show(again));
  sb.add(onModel('claude-haiku-5-5', 185000));
  must(through(sb.pre(), 'limit'), 'held past the smaller window');
});

// Found by the review of 2026-12-20: on a million-token window the first reading is already past
// 200,000, and a switch to a model with a smaller window brings the compression due before any call
// on the new model is in the record, so the old reading stayed and the limit stayed at 900,000. A
// typed /model, or a call made by another model, now marks a switch: until the next compression the
// window is taken as the smaller one.
test('R13: a switch after a large first reading lets the compression through', () => {
  const onModel = (model, size) => { const row = assistant([bash('ls')], size); row.message.model = model; return row; };
  // The owner types /model: the command and its reply, with no call on the new model yet.
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute'), onModel('claude-opus-5-5', 500000));
  const first = sb.pre();
  must(held(first) && first.row.limit === 900000, show(first));
  sb.add(typed('model', 'haiku'), userRow('<local-command-stdout>Set model to claude-haiku-5-5</local-command-stdout>'));
  const a = sb.pre();
  must(through(a, 'limit') && a.row.limit <= 180000, { case: 'typed /model', got: show(a) });
  // A call made by another model marks the switch the same way.
  const sb2 = sandbox();
  sb2.start('startup');
  sb2.add(typed('execute'), onModel('claude-opus-5-5', 500000));
  must(held(sb2.pre()), 'not held at the first attempt');
  sb2.add(onModel('claude-sonnet-5-5', 505000));
  const b = sb2.pre();
  must(through(b, 'limit') && b.row.limit <= 180000, { case: 'call on another model', got: show(b) });
  // After the compression the next stretch is measured on its own again.
  sb2.add(boundary(505000, 40000));
  sb2.start('compact');
  sb2.add(onModel('claude-sonnet-5-5', 500000));
  const c = sb2.pre();
  must(held(c) && c.row.limit === 900000, { case: 'after the compression', got: show(c) });
});

// ---- the reader ---------------------------------------------------------------------------------------

test('293: a second run reads only what is new', () => {
  const sb = sandbox();
  sb.add(typed('review'), assistant([bash('ls')], 300000));
  const state = hc.newState();
  const first = hc.readRecord(sb.record, state);
  const size1 = fs.statSync(sb.record).size;
  must(first.bytesRead === size1 && state.offset === size1 && state.stage && state.stage.name === 'review', { first, offset: state.offset, size1 });
  sb.add(...closed(bash(CHAIN_REVIEW), 310000));
  const size2 = fs.statSync(sb.record).size;
  const second = hc.readRecord(sb.record, state);
  must(second.bytesRead === size2 - size1 && state.stage === null, { second, added: size2 - size1, stage: state.stage });
  const third = hc.readRecord(sb.record, state);
  must(third.bytesRead === 0, third);
  // A line still being written (no newline yet) is left for the next run.
  const line = JSON.stringify(typed('document'));
  fs.appendFileSync(sb.record, line.slice(0, 40));
  const partial = hc.readRecord(sb.record, state);
  must(partial.bytesRead === 0 && state.stage === null, { partial, stage: state.stage });
  fs.appendFileSync(sb.record, line.slice(40) + '\n');
  hc.readRecord(sb.record, state);
  must(state.stage && state.stage.name === 'document', state.stage);
});

// Claude Code runs the hook before it writes the latest call and tool result to the record, and
// writes them while the hook runs, 41 to 82 ms in (the live fix round's measurement,
// reports/checks/PLAN-issue-293/live/flush-probe-result.jsonl). The script waits for that write.
test('293: a closing call the record gains just after the attempt starts is seen', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  must(held(sb.pre()), 'not held before the closing call');
  const lateCall = bash(CHAIN_REVIEW);
  const late = JSON.stringify(assistant([lateCall], 510000)) + '\n' + JSON.stringify(checkResult(lateCall, true)) + '\n';
  const writer = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => require("fs").appendFileSync(process.argv[1], process.argv[2]), 100)', sb.record, late], { stdio: 'ignore' });
  const opts = Object.assign({}, sb.opts);
  delete opts.settle; // the script's own wait, as Claude Code runs it
  const before = sb.rows().length;
  const started = Date.now();
  const r = hc.run('pre', sb.input(), opts);
  const took = Date.now() - started;
  const row = sb.rows()[before];
  writer.kill();
  must(r.exit === 0 && row && row.reason === 'no-stage', { exit: r.exit, row, took });
  must(took < 1500, 'the wait took ' + took + ' ms');
});

test('293: the size is read from the record\'s last main-session call', () => {
  const sb = sandbox();
  sb.add(assistant([bash('ls')], 410000), assistant([bash('ls')], 999999, { isSidechain: true }), result('x'.repeat(5000)), blob('y'.repeat(5000)));
  must(hc.readSize(sb.record) === 410000, hc.readSize(sb.record));
});

test('293: each log row names the line that decided', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  sb.pre();
  sb.pre({ trigger: 'manual' });
  sb.pre({ agent_id: 'x1' });
  hc.run('pre', 'not json', sb.opts);
  sb.add(assistant([bash('ls')], 900000));
  sb.pre();
  const want = { held: null, 'not-auto': 2, helper: 2, 'unreadable-input': 1, limit: 5 };
  const rows = sb.rows().filter((r) => r.event === 'pre');
  must(rows.length === 5, rows);
  for (const r of rows) {
    must(Object.prototype.hasOwnProperty.call(want, r.reason) && r.line === want[r.reason], r);
    must(typeof r.t === 'string' && (r.decision === 'held') === (r.reason === 'held'), r);
  }
  // The lines left: no lowered percentage (3), not seen from its beginning (4), no stage (6).
  const sb2 = sandbox({});
  sb2.start('startup');
  sb2.add(assistant([bash('ls')], 500000));
  must(sb2.pre().row.line === 3, 'line 3');
  // Since R9 only a start of a source the script does not know leaves a stretch unseen.
  const sb3 = sandbox();
  sb3.start('a-source-not-known');
  sb3.add(assistant([bash('ls')], 500000));
  must(sb3.pre().row.line === 4, 'line 4');
  const sb4 = sandbox();
  sb4.start('startup');
  sb4.add(assistant([bash('ls')], 500000));
  must(sb4.pre().row.line === 6, 'line 6');
});

// ---- a stage with no closing call --------------------------------------------------------------------

test('293: an abandoned stage is held to the limit and then let through', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('explore'), assistant([bash('ls')], 500000));
  let size = 500000;
  while (size < 900000) {
    const a = sb.pre();
    must(held(a), { size, got: show(a) });
    size += 50000;
    sb.add(assistant([bash('ls')], size));
  }
  must(through(sb.pre(), 'limit'), 'not let through at the limit');
});

test('293: a stage started twice is closed by one closing call', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([skill('review')], 300000), assistant([bash('ls')], 500000));
  must(held(sb.pre()), 'not held');
  sb.add(...closed(bash(CHAIN_REVIEW), 510000));
  must(through(sb.pre(), 'no-stage'), 'one closing call did not close a stage started twice');
});

test('293: a second stage command while one runs makes the new one the running stage', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute'), assistant([bash('ls')], 300000), typed('review'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
  sb.add(assistant([bash('node .claude/scripts/session-init.js --chain execute')], 510000));
  must(held(sb.pre()), 'the old stage\'s closing call ended the new one');
  sb.add(...closed(bash(CHAIN_REVIEW), 520000));
  must(through(sb.pre(), 'no-stage'), 'the new stage\'s own closing call did not end it');
});

test('293: a closing call for a stage that is not running changes nothing', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('explore'), assistant([bash(CHAIN_REVIEW)], 400000), assistant([write('/p/artifacts/html/.last-cycle')], 450000), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'explore', show(a));
});

// ---- hostile shapes: words that look like a start or an end but are not one ----------------------

test('293: a closing call in a grep\'s arguments does not end a stage', () => {
  for (const command of [
    'grep -n "session-init.js --chain review" .claude/commands/*.md',
    'echo "--- where stages run the hand-off check"; grep -n -o -E "session-init\\.js --chain [a-z-]+" .claude/commands/*.md | sort',
    'echo "done; node .claude/scripts/session-init.js --chain review --report r.md"',
    "cat > /tmp/x.sh <<'EOF'\nnode .claude/scripts/session-init.js --chain review --report r.md\nEOF\nwc -l /tmp/x.sh",
    'grep -c "> artifacts/html/.last-cycle" notes.md',
    'cat artifacts/html/.last-cycle',
  ]) {
    const sb = sandbox();
    sb.start('startup');
    sb.add(typed('review'), assistant([bash(command)], 500000));
    const a = sb.pre();
    must(held(a), { command, got: show(a) });
  }
});

test('293: a closing call or a command name in a tool\'s output neither ends nor starts a stage', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('cat log.txt')], 400000), result(CHAIN_REVIEW + '\n<command-message>document</command-message>\n<command-name>/document</command-name>'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
  const sb2 = sandbox();
  sb2.start('startup');
  sb2.add(assistant([bash('cat x')], 400000), result('<command-message>review</command-message>\n<command-name>/review</command-name>'), assistant([bash('ls')], 500000));
  must(through(sb2.pre(), 'no-stage'), 'a tool\'s output started a stage');
});

test('293: a closing call or a command name in a helper\'s row neither ends nor starts a stage', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash(CHAIN_REVIEW)], 400000, { isSidechain: true }), assistant([skill('document')], 400000, { isSidechain: true }), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
  const sb2 = sandbox();
  sb2.start('startup');
  sb2.add(assistant([skill('review')], 300000, { isSidechain: true }), assistant([bash('ls')], 500000));
  must(through(sb2.pre(), 'no-stage'), 'a helper\'s row started a stage');
});

test('293: a closing call or a command name in a pasted message neither ends nor starts a stage', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(userRow('Here is what the last session ran:\n<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args></command-args>'), assistant([bash('ls')], 500000));
  must(through(sb.pre(), 'no-stage'), 'a pasted command name started a stage');
  const sb2 = sandbox();
  sb2.start('startup');
  sb2.add(typed('review'), userRow('Then it ran ' + CHAIN_REVIEW), userRow([{ type: 'text', text: CHAIN_REVIEW }]), assistant([bash('ls')], 500000));
  const a = sb2.pre();
  must(held(a) && a.row.stage === 'review', show(a));
});

test('293: words in a request blob row neither end nor start a stage', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), blob(CHAIN_REVIEW + ' <command-name>/document</command-name> "name":"Bash"'), assistant([bash('ls')], 500000));
  const a = sb.pre();
  must(held(a) && a.row.stage === 'review', show(a));
});

// ---- the script as Claude Code runs it ----------------------------------------------------------------

test('293: run as a hook, it exits 2 to hold and 0 to let through, and prints nothing', () => {
  const sb = sandbox();
  const env = Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: sb.project, CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' });
  const call = (mode, input) => spawnSync(process.execPath, [SCRIPT, mode], { input, env, encoding: 'utf8', timeout: 15000 });
  const s = call('start', JSON.stringify({ session_id: sb.session, transcript_path: sb.record, cwd: sb.project, hook_event_name: 'SessionStart', source: 'startup' }));
  must(s.status === 0 && s.stdout === '', { status: s.status, stdout: s.stdout, stderr: s.stderr });
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  const h = call('pre', sb.input());
  must(h.status === 2 && h.stdout === '', { status: h.status, stdout: h.stdout, stderr: h.stderr });
  sb.add(...closed(bash(CHAIN_REVIEW), 510000));
  const t = call('pre', sb.input());
  must(t.status === 0 && t.stdout === '', { status: t.status, stdout: t.stdout, stderr: t.stderr });
  const log = path.join(sb.project, 'reports', 'hold-compression', 'log.jsonl');
  must(fs.existsSync(log) && fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length === 3, 'the log does not hold three rows');
  const bad = call('pre', 'not json');
  must(bad.status === 0, 'unreadable input did not let through: ' + bad.status);
});

// ---- the handoff note and the printed line (step 2) --------------------------------------------------

// A finished review, then the compression that comes due before the next stage starts.
function finishedReview(sb) {
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  must(held(sb.pre()), 'not held while the review ran');
  sb.add(...closed(bash(CHAIN_REVIEW), 520000));
  const a = sb.pre();
  must(through(a, 'no-stage'), show(a));
  return a;
}
const notesIn = (sb) => { try { return fs.readdirSync(path.join(sb.opts.dataDir, 'notes')); } catch (e) { return []; } };

test('293: one line is printed after a between-stage compression', () => {
  const sb = sandbox();
  finishedReview(sb);
  sb.add(boundary(520000, 40000));
  const s = sb.start('compact');
  const lines = s.stdout.split('\n').filter(Boolean);
  must(s.exit === 0 && lines.length === 1, s.stdout);
  const note = notesIn(sb)[0];
  must(note && lines[0].includes('reports/hold-compression/notes/' + note), { line: lines[0], note });
  must(lines[0].includes('/document') && /closing call/.test(lines[0]), lines[0]);
});

test('293: the note is written when a compression is let through after a closing call', () => {
  const sb = sandbox();
  const a = finishedReview(sb);
  const notes = notesIn(sb);
  must(notes.length === 1 && a.row.note === 'reports/hold-compression/notes/' + notes[0], { notes, row: a.row });
});

function gitIn(dir, args, date) {
  const env = Object.assign({}, process.env, date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {});
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'].concat(args), { cwd: dir, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout;
}

test('293: the note names the stage, its closing call, the next stage, the newest files, the branch and the checkpoints', () => {
  const sb = sandbox();
  const p = sb.project;
  gitIn(p, ['init', '-q', '-b', 'issue-293-branch']);
  fs.mkdirSync(path.join(p, 'plans'));
  fs.mkdirSync(path.join(p, 'reports', 'explore'), { recursive: true });
  fs.writeFileSync(path.join(p, 'plans', 'PLAN-old.md'), '# old\n\n**Overall Progress:** `100%`\n');
  fs.writeFileSync(path.join(p, 'plans', 'PLAN-new.md'), '# new\n\n**Overall Progress:** `85%`\n**Models:** fit\n');
  fs.utimesSync(path.join(p, 'plans', 'PLAN-old.md'), new Date('2026-11-01'), new Date('2026-11-01'));
  fs.writeFileSync(path.join(p, 'reports', 'explore', '2026-11-13-a.md'), 'x');
  fs.writeFileSync(path.join(p, 'reports', 'review-orchestrator-2026-11-14-010101.md'), 'x');
  fs.writeFileSync(path.join(p, 'a.txt'), '1');
  gitIn(p, ['add', 'a.txt']);
  gitIn(p, ['commit', '-q', '-m', 'Before the stage began'], '2026-11-01T00:00:00Z');
  fs.writeFileSync(path.join(p, 'a.txt'), '2');
  gitIn(p, ['commit', '-q', '-am', 'Fix the review finding'], '2026-11-20T00:00:00Z');
  finishedReview(sb);
  const text = fs.readFileSync(path.join(sb.opts.dataDir, 'notes', notesIn(sb)[0]), 'utf8');
  for (const want of ['review', CHAIN_REVIEW, '/document', 'plans/PLAN-new.md', '**Overall Progress:** `85%`',
    'reports/explore/2026-11-13-a.md', 'reports/review-orchestrator-2026-11-14-010101.md', 'issue-293-branch', 'Fix the review finding']) {
    must(text.includes(want), 'the note lacks: ' + want + '\n' + text);
  }
  must(!text.includes('Before the stage began') && !text.includes('PLAN-old.md'), text);
});

test('293: a part the note cannot read is left out and the note is still written', () => {
  const sb = sandbox();
  finishedReview(sb);
  const notes = notesIn(sb);
  must(notes.length === 1, notes);
  const text = fs.readFileSync(path.join(sb.opts.dataDir, 'notes', notes[0]), 'utf8');
  must(text.includes(CHAIN_REVIEW) && !/Newest plan|Branch|checkpoints since/i.test(text), text);
});

test('293: no note with no finished stage behind it', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(assistant([bash('ls')], 500000));
  must(through(sb.pre(), 'no-stage'), 'not let through');
  sb.add(typed('execute'), assistant([bash('ls')], 600000), typed('merge'), assistant([bash('ls')], 610000));
  must(through(sb.pre(), 'no-stage'), 'not let through after merge');
  must(notesIn(sb).length === 0, notesIn(sb));
  // Control: the same session does write one once a stage finishes.
  sb.add(typed('review'), ...closed(bash(CHAIN_REVIEW), 620000));
  must(through(sb.pre(), 'no-stage') && notesIn(sb).length === 1, 'no note after a finished stage');
});

test('293: nothing is printed after a compression at the limit', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('execute'), assistant([bash('ls')], 500000));
  must(held(sb.pre()), 'not held');
  sb.add(assistant([bash('ls')], 905000));
  must(through(sb.pre(), 'limit'), 'not let through at the limit');
  sb.add(boundary(905000, 40000));
  const s = sb.start('compact');
  must(s.stdout === '' && notesIn(sb).length === 0, { stdout: s.stdout, notes: notesIn(sb) });
  // Control: the same session prints once a stage finishes before a compression.
  sb.add(...closed(bash('node .claude/scripts/session-init.js --chain execute'), 60000), assistant([bash('ls')], 500000));
  must(through(sb.pre(), 'no-stage'), 'not let through after the closing call');
  must(sb.start('compact').stdout !== '', 'nothing printed after a between-stage compression');
});

test('293: nothing is printed after a typed compression', () => {
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), ...closed(bash(CHAIN_REVIEW), 300000));
  const a = sb.pre({ trigger: 'manual' });
  must(through(a, 'not-auto'), show(a));
  sb.add(boundary(300000, 40000));
  const s = sb.start('compact');
  must(s.stdout === '' && notesIn(sb).length === 0, { stdout: s.stdout, notes: notesIn(sb) });
  // Control: an automatic one in the same place does print.
  sb.add(assistant([bash('ls')], 500000));
  must(through(sb.pre(), 'no-stage'), 'not let through');
  must(sb.start('compact').stdout !== '', 'nothing printed after an automatic between-stage compression');
});

test('293: nothing is printed a second time for the same compression, or for a stale note', () => {
  const sb = sandbox();
  finishedReview(sb);
  must(sb.start('compact').stdout !== '', 'nothing printed the first time');
  must(sb.start('compact').stdout === '', 'printed a second time');
  // A note whose compression never followed within 15 minutes is not printed later.
  const sb2 = sandbox();
  let now = Date.parse('2026-11-14T10:00:00Z');
  sb2.opts.now = () => new Date(now);
  finishedReview(sb2);
  now += 16 * 60 * 1000;
  must(sb2.start('compact').stdout === '', 'a stale note was printed');
});

// ---- the warning ------------------------------------------------------------------------------------

// Writes log rows straight into a sandbox's log: [days ago, row fields] pairs.
function plantLog(sb, nowMs, rows) {
  fs.mkdirSync(sb.opts.dataDir, { recursive: true });
  fs.appendFileSync(path.join(sb.opts.dataDir, 'log.jsonl'), rows.map(([days, r]) => JSON.stringify(Object.assign({ t: new Date(nowMs - days * 86400000).toISOString() }, r)) + '\n').join(''));
}
const THROUGH = { event: 'pre', decision: 'through', reason: 'no-stage', line: 6 };
const HELD_ROW = { event: 'pre', decision: 'held', reason: 'held', line: null };

test('293: at a fresh start one line warns of an unreported row that could not be read', () => {
  const now = Date.parse('2026-11-20T09:00:00Z');
  for (const reason of ['unreadable-input', 'unreadable-record', 'unreadable-size', 'error']) {
    const sb = sandbox();
    sb.opts.now = () => new Date(now);
    plantLog(sb, now, [[2, HELD_ROW], [1, { event: 'pre', decision: 'through', reason, line: 1 }]]);
    const lines = sb.start('startup').stdout.split('\n').filter(Boolean);
    must(lines.length === 1 && /\b1\b/.test(lines[0]) && lines[0].includes('could not'), { reason, lines });
  }
});

test('293: at a fresh start one line warns when 14 days hold 5 let through and none held', () => {
  const now = Date.parse('2026-11-20T09:00:00Z');
  const sb = sandbox();
  sb.opts.now = () => new Date(now);
  plantLog(sb, now, [[20, HELD_ROW], [13, THROUGH], [10, THROUGH], [6, THROUGH], [3, THROUGH], [1, THROUGH]]);
  const lines = sb.start('startup').stdout.split('\n').filter(Boolean);
  must(lines.length === 1 && /\b5\b/.test(lines[0]) && /14 days/.test(lines[0]), lines);
  // Four is not enough, and one held call in the window is enough to stay quiet.
  const sb2 = sandbox();
  sb2.opts.now = () => new Date(now);
  plantLog(sb2, now, [[13, THROUGH], [10, THROUGH], [6, THROUGH], [3, THROUGH]]);
  must(sb2.start('startup').stdout === '', 'warned at four');
  const sb3 = sandbox();
  sb3.opts.now = () => new Date(now);
  plantLog(sb3, now, [[13, THROUGH], [10, THROUGH], [6, HELD_ROW], [3, THROUGH], [2, THROUGH], [1, THROUGH]]);
  must(sb3.start('startup').stdout === '', 'warned with a held call in the window');
});

test('293: no warning in the normal case, at a resume, after a compression, or twice in a day', () => {
  const now = Date.parse('2026-11-20T09:00:00Z');
  const sb = sandbox();
  sb.opts.now = () => new Date(now);
  plantLog(sb, now, [[3, HELD_ROW], [2, THROUGH], [1, THROUGH]]);
  must(sb.start('startup').stdout === '', 'warned in the normal case');
  const bad = [[1, { event: 'start', reason: 'unreadable-input', line: 1 }]];
  const sb2 = sandbox();
  sb2.opts.now = () => new Date(now);
  plantLog(sb2, now, bad);
  must(sb2.start('resume').stdout === '', 'warned at a resume');
  must(sb2.start('compact').stdout === '', 'warned after a compression');
  must(sb2.start('startup').stdout !== '', 'did not warn at a fresh start');
  plantLog(sb2, now, bad);
  must(sb2.start('startup').stdout === '', 'warned a second time on the same day');
  // The next day only rows not yet reported count: the second planted row is new, the first is not.
  sb2.opts.now = () => new Date(now + 86400000);
  const next = sb2.start('startup').stdout;
  must(/\b1\b/.test(next), next);
  must(sb2.start('startup').stdout === '', 'warned again with nothing new');
});

test('293: the warning names the count and the off switch', () => {
  const now = Date.parse('2026-11-20T09:00:00Z');
  const sb = sandbox();
  sb.opts.now = () => new Date(now);
  const row = { event: 'pre', decision: 'through', reason: 'unreadable-record', line: 1 };
  plantLog(sb, now, [[3, row], [2, row], [1, row]]);
  const line = sb.start('startup').stdout.trim();
  must(/\b3\b/.test(line) && line.includes('.claude/settings.json'), line);
});

// ---- the review of 2026-11-13: the note, the off switch and the warning (R1, R3, R11) --------------

// A warning line from a planted log of rows the script could not read.
function warningLine() {
  const now = Date.parse('2026-11-20T09:00:00Z');
  const sb = sandbox();
  sb.opts.now = () => new Date(now);
  const row = { event: 'pre', decision: 'through', reason: 'unreadable-record', line: 1 };
  plantLog(sb, now, [[3, row], [2, row], [1, row]]);
  return sb.start('startup').stdout.trim();
}

test('R1: the note keeps only the closing check of a joined command', () => {
  // The shape of the closing call of 2026-12-18 (replay-341.txt): suites, an echo, a grep, then the check.
  const part = 'node .claude/scripts/session-init.js --chain review --report reports/review-orchestrator-2026-11-15-000000.md --ledger "reports/receipts/x y/ledger.json"';
  const joined = 'npm test -- --suites scripts/test-a.js > reports/receipts/x/after.txt 2>&1; echo "exit $?"; grep -E \'exit [0-9]|FAIL\' reports/receipts/x/after.txt | head; ' + part + " | grep -E '\"pass\"' | cut -c1-120";
  must(hc.closingOf(bash(joined)).call === part, hc.closingOf(bash(joined)));
  const sb = sandbox();
  sb.start('startup');
  sb.add(typed('review'), assistant([bash('ls')], 500000));
  sb.add(...closed(bash(joined), 520000));
  must(through(sb.pre(), 'no-stage'), 'not let through after the joined closing call');
  const text = fs.readFileSync(path.join(sb.opts.dataDir, 'notes', notesIn(sb)[0]), 'utf8');
  must(text.includes(part) && !text.includes('npm test') && !text.includes('cut -c1-120') && !text.includes('echo "exit'), text);
});

test('R3: the off switch restores the default and names the settings test', () => {
  const line = warningLine();
  must(line.includes('293: the settings file switches the script on at 50 percent') && /Claude Code.s default/.test(line) && !/\b65\b/.test(line), line);
});

test('R11: the warning says the hold has probably stopped working', () => {
  const line = warningLine();
  const said = line.indexOf('has probably stopped working');
  must(said > 0 && said < line.indexOf('3 calls'), line);
});

// ---- the switch-on (step 5) ----------------------------------------------------------------------

// This repo's own settings file runs the script before an automatic compression and at every
// session start, at 50 percent. The off switch (remove the hooks block and the percentage line,
// which brings back Claude Code's default) turns this case red on purpose: switching off is a change to make in a checkpoint, with this
// case removed or changed in the same one.
test('293: the settings file switches the script on at 50 percent', () => {
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.claude', 'settings.json'), 'utf8'));
  const command = (entry) => entry && Array.isArray(entry.hooks) && entry.hooks[0] && entry.hooks[0].command;
  const pre = ((settings.hooks || {}).PreCompact || []).find((e) => /hold-compression\.js/.test(command(e) || ''));
  const start = ((settings.hooks || {}).SessionStart || []).find((e) => /hold-compression\.js/.test(command(e) || ''));
  must(pre && pre.matcher === 'auto' && command(pre) === 'node "$CLAUDE_PROJECT_DIR/scripts/hold-compression.js" pre', { pre });
  must(start && start.matcher === undefined && command(start) === 'node "$CLAUDE_PROJECT_DIR/scripts/hold-compression.js" start', { start });
  must(String((settings.env || {}).CLAUDE_AUTOCOMPACT_PCT_OVERRIDE) === '50', { env: settings.env });
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
