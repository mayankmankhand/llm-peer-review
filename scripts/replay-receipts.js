#!/usr/bin/env node
'use strict';
// replay-receipts.js - maintainer only. Replays real inputs through a guard
// at two versions, so a stricter guard is tried on what it will really see
// before it ships (lesson: a guard built only from hostile tests refuses real
// input). Issue 325, v8.1.2.
//
//   node scripts/replay-receipts.js --checks --base <commit> --out <file> [--sorted <file>]
//   node scripts/replay-receipts.js --push-guard --base <commit> --out <file> [--sorted <file>] [--sessions <dir>]
//   node scripts/replay-receipts.js --run-nothing-found --out <file>
//
// --checks reads every receipt check (`receipt.check`) in every
// findings.jsonl under reports/, judges each with the checks runner as it was
// at <commit> (`git show <commit>:.claude/scripts/run-checks.js`, loaded from a
// temp folder) and as it is now, both through the exported guardCheck, which
// judges a command without running it. The result file lists the counts and
// then one line per distinct check the new runner refuses and the old one
// allowed, with the new refusal.
//
// --sorted names a hand-written list beside the result, one line per check:
//   <pile> | <reason> | <the check, exactly>
// where <pile> is `audit hole` (a hole the audit named; it stays refused) or
// `new hole` (a dangerous use the audit did not name; it stays refused and is
// reported). A safe use has no pile: the rule is widened instead, so it leaves
// the newly refused list. Each newly refused line carries its pile, or
// UNSORTED, and the file ends with `unsorted: N`; the step that changed the
// guard ends only at 0.
//
// --push-guard reads every shell command (a Bash or Monitor tool call) in this
// project's saved Claude Code sessions (~/.claude/projects/<the project's
// folder, its slashes as dashes>/*.jsonl, or --sessions), and judges each with
// the push guard at <commit> and now, through its exported classify. A line
// is one the new guard refuses (deny) and the old one did not.
//
// --run-nothing-found (review of issue 325) RUNS, through the checks runner
// as it is now, each distinct past receipt that expects to find nothing (a
// noMatch, or a line count of at most 0) and each that names a git grep or
// git log path after --. The judge-only modes above cannot see the two errors
// a check gets only when it runs: a "nothing found" whose output passed the
// 60,000-byte cap, and a git grep or git log path that matches nothing. The
// result file lists the counts and one line per check that now ends in either
// error. The runner's own output for each check is kept in a folder beside
// the result file (<out>.d/), as the evidence for the counts.
//
// Dependency-free; writes only the --out file, its <out>.d/ folder for
// --run-nothing-found, and a temp folder it removes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const USAGE = 'usage: node scripts/replay-receipts.js --checks|--push-guard --base <commit> --out <file> [--sorted <file>] [--sessions <dir>] | --run-nothing-found --out <file>';

function die(msg) { process.stderr.write('replay-receipts: ' + msg + '\n'); process.exit(1); }

function parseArgs(argv) {
  const o = { mode: null, base: null, out: null, sorted: null, sessions: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--checks') o.mode = 'checks';
    else if (a === '--push-guard') o.mode = 'push-guard';
    else if (a === '--run-nothing-found') o.mode = 'run-nothing-found';
    else if (a === '--base' || a === '--out' || a === '--sorted' || a === '--sessions') {
      if (i + 1 >= argv.length) die(a + ' needs a value. ' + USAGE);
      o[a.slice(2)] = argv[++i];
    } else die('unknown argument ' + a + '. ' + USAGE);
  }
  if (!o.mode || !o.out || (!o.base && o.mode !== 'run-nothing-found')) die(USAGE);
  return o;
}

// Every findings.jsonl under reports/, in a stable order.
function findingFiles(dir) {
  const out = [];
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name === 'findings.jsonl') out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

// The receipt checks of one file: one per finding line that carries one.
function receiptChecks(file) {
  const checks = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    let o;
    try { o = JSON.parse(line); } catch (e) { continue; }
    if (o && o.receipt && typeof o.receipt.check === 'string') checks.push(o.receipt.check);
  }
  return checks;
}

// The hand-written sort: check text -> { pile, reason }.
function readSorted(file) {
  const map = new Map();
  if (!file || !fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^(audit hole|new hole) \| ([^|]*) \| (.*)$/);
    if (m) map.set(m[3], { pile: m[1], reason: m[2].trim() });
  }
  return map;
}

// A toolkit script as it was at <commit>, written into a temp folder under its
// own name (the push guard loads run-checks.js from its own folder).
function oldScript(base, tmp, name) {
  let text;
  try {
    text = execFileSync('git', ['show', base + ':.claude/scripts/' + name], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch (e) { die('could not read ' + name + ' at ' + base + ': ' + String(e.stderr || e.message).trim()); }
  const file = path.join(tmp, name);
  fs.writeFileSync(file, text);
  return file;
}
// The runner as it was at <commit>.
function oldRunner(base, tmp) {
  return require(oldScript(base, tmp, 'run-checks.js'));
}

// The result file: a head, the counts, one line per newly refused item with
// its pile, and the unsorted count. Returns the unsorted count.
function writeResult(o, head, counts, newly, key) {
  const sorted = readSorted(o.sorted);
  const lines = [head].concat(counts, ['newly refused: ' + newly.length, '']);
  let unsorted = 0;
  for (const n of newly) {
    const s = sorted.get(key(n));
    if (!s) unsorted++;
    lines.push('- ' + (s ? s.pile + ' (' + s.reason + ')' : 'UNSORTED') + ' | ' + key(n) + ' | ' + n.why);
  }
  if (newly.length) lines.push('');
  lines.push('unsorted: ' + unsorted);
  fs.mkdirSync(path.dirname(path.resolve(ROOT, o.out)), { recursive: true });
  fs.writeFileSync(path.resolve(ROOT, o.out), lines.join('\n') + '\n');
  process.stdout.write(counts.join('\n') + '\nnewly refused: ' + newly.length + '\nunsorted: ' + unsorted + '\nwrote ' + o.out + '\n');
  return unsorted;
}

// Every shell command in the saved sessions, distinct, in first-seen order.
function sessionCommands(dir) {
  let files;
  try { files = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')).sort(); } catch (e) { die('could not read the sessions folder ' + dir + ': ' + e.message); }
  const seen = new Set();
  let total = 0;
  for (const name of files) {
    for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) {
      if (line.indexOf('"tool_use"') === -1) continue;
      let rec;
      try { rec = JSON.parse(line); } catch (e) { continue; }
      const content = rec && rec.message && Array.isArray(rec.message.content) ? rec.message.content : [];
      for (const c of content) {
        if (c && c.type === 'tool_use' && (c.name === 'Bash' || c.name === 'Monitor') && c.input && typeof c.input.command === 'string') {
          total++;
          seen.add(c.input.command);
        }
      }
    }
  }
  return { files: files.length, total, commands: [...seen] };
}

function replayPushGuard(o) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-push-guard-'));
  try {
    oldScript(o.base, tmp, 'run-checks.js');
    const before = require(oldScript(o.base, tmp, 'push-guard.js'));
    const after = require(path.join(ROOT, '.claude', 'scripts', 'push-guard.js'));
    const dir = o.sessions || path.join(os.homedir(), '.claude', 'projects', ROOT.replace(/[\\/]/g, '-'));
    const s = sessionCommands(dir);
    const judge = (g, c) => { try { return g.classify(c); } catch (e) { return { decision: 'error', reason: e.message }; } };
    const newly = [];
    for (const c of s.commands) {
      const was = judge(before, c);
      const now = judge(after, c);
      if (now.decision === 'deny' && was.decision !== 'deny') newly.push({ c, why: (now.code || '') + ': ' + String(now.reason || '').split('\n')[0].slice(0, 200) });
    }
    writeResult(o, 'replay of shell commands: the push guard at ' + o.base + ' against the push guard now',
      ['sessions read: ' + s.files, 'commands read: ' + s.total, 'distinct commands: ' + s.commands.length], newly, (n) => JSON.stringify(n.c));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function replayChecks(o) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-receipts-'));
  try {
    const before = oldRunner(o.base, tmp);
    const after = require(path.join(ROOT, '.claude', 'scripts', 'run-checks.js'));
    const files = findingFiles(path.join(ROOT, 'reports'));
    let total = 0;
    const distinct = new Map();
    for (const f of files) {
      for (const c of receiptChecks(f)) {
        total++;
        if (!distinct.has(c)) distinct.set(c, path.relative(ROOT, f));
      }
    }
    const sorted = readSorted(o.sorted);
    let both = 0;
    let oldOnly = 0;
    const newly = [];
    for (const [c, from] of distinct) {
      const was = before.guardCheck(c, ROOT);
      const now = after.guardCheck(c, ROOT);
      if (was !== null && now !== null) both++;
      else if (was !== null) oldOnly++;
      else if (now !== null) newly.push({ c, from, now });
    }
    const lines = [
      'replay of receipt checks: the runner at ' + o.base + ' against the runner now',
      'files read: ' + files.length,
      'checks read: ' + total,
      'distinct checks: ' + distinct.size,
      'refused by both: ' + both,
      'refused only by the old runner: ' + oldOnly,
      'newly refused: ' + newly.length,
      '',
    ];
    let unsorted = 0;
    for (const n of newly) {
      const s = sorted.get(n.c);
      if (!s) unsorted++;
      lines.push('- ' + (s ? s.pile + ' (' + s.reason + ')' : 'UNSORTED') + ' | ' + n.c + ' | from ' + n.from + ' | ' + n.now);
    }
    if (newly.length) lines.push('');
    lines.push('unsorted: ' + unsorted);
    fs.mkdirSync(path.dirname(path.resolve(ROOT, o.out)), { recursive: true });
    fs.writeFileSync(path.resolve(ROOT, o.out), lines.join('\n') + '\n');
    process.stdout.write(lines.slice(1, 7).join('\n') + '\nunsorted: ' + unsorted + '\nwrote ' + o.out + '\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// The receipts the run-time errors can reach: a "nothing found" expect, or a
// git grep or git log check with a path after --. Keyed by check and expect.
function nothingFoundReceipts(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    let o;
    try { o = JSON.parse(line); } catch (e) { continue; }
    if (!o || !o.receipt || typeof o.receipt.check !== 'string' || !o.receipt.expect || typeof o.receipt.expect !== 'object') continue;
    const e = o.receipt.expect;
    const kind = Object.keys(e)[0];
    const nothing = kind === 'noMatch' || (kind === 'lines' && e.lines && e.lines.max === 0);
    const names = /^git (?:--no-pager )?(?:grep|log)\b.* -- /.test(o.receipt.check);
    if (nothing || names) out.push({ check: o.receipt.check, expect: e });
  }
  return out;
}

function runNothingFound(o) {
  const files = findingFiles(path.join(ROOT, 'reports'));
  let total = 0;
  const distinct = new Map();
  for (const f of files) {
    for (const r of nothingFoundReceipts(f)) {
      total++;
      const key = r.check + '\u0000' + JSON.stringify(r.expect);
      if (!distinct.has(key)) distinct.set(key, Object.assign({ from: path.relative(ROOT, f) }, r));
    }
  }
  const list = [...distinct.values()].map((r, i) => ({ id: 'past-' + (i + 1), check: r.check, expect: r.expect, from: r.from }));
  const outFile = path.resolve(ROOT, o.out);
  const runDir = outFile + '.d';
  fs.rmSync(runDir, { recursive: true, force: true });
  fs.mkdirSync(runDir, { recursive: true });
  const checksFile = path.join(runDir, 'checks.json');
  fs.writeFileSync(checksFile, JSON.stringify(list.map((r) => ({ id: r.id, check: r.check, expect: r.expect })), null, 2) + '\n');
  // The runner exits 1 when a check fails; its JSON is the answer either way.
  let raw;
  try {
    raw = execFileSync(process.execPath, [path.join(ROOT, '.claude', 'scripts', 'run-checks.js'), '--checks', checksFile, '--out', runDir, '--timeout', '120000'],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    raw = e.stdout || '';
  }
  let rows;
  try { rows = JSON.parse(raw).checks; } catch (e) { die('the checks runner did not answer with its JSON: ' + String(raw).slice(0, 200)); }
  const byId = new Map(list.map((r) => [r.id, r]));
  const count = { pass: 0, fail: 0, error: 0 };
  const capped = [];
  const missing = [];
  for (const row of rows) {
    count[row.verdict] = (count[row.verdict] || 0) + 1;
    const r = byId.get(row.id);
    if (/passed the [0-9]+-byte cap/.test(row.detail || '')) capped.push(r);
    else if (/matches nothing in the project or its history/.test(row.detail || '')) missing.push(r);
  }
  const lines = [
    'run of past "nothing found" checks through the checks runner now',
    'files read: ' + files.length,
    'checks read: ' + total,
    'distinct checks run: ' + list.length,
    'pass: ' + count.pass + ', fail: ' + count.fail + ', error: ' + count.error,
    'error, output past the cap: ' + capped.length,
    'error, a path that matches nothing: ' + missing.length,
    '',
  ];
  for (const r of capped) lines.push('- cap | ' + r.check + ' | from ' + r.from);
  for (const r of missing) lines.push('- path | ' + r.check + ' | from ' + r.from);
  fs.writeFileSync(outFile, lines.join('\n') + '\n');
  process.stdout.write(lines.slice(1, 7).join('\n') + '\nwrote ' + o.out + '\n');
}

const opts = parseArgs(process.argv.slice(2));
if (opts.mode === 'checks') replayChecks(opts);
else if (opts.mode === 'push-guard') replayPushGuard(opts);
else if (opts.mode === 'run-nothing-found') runNothingFound(opts);
