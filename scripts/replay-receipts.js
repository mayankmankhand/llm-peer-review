#!/usr/bin/env node
'use strict';
// replay-receipts.js - maintainer only. Replays real inputs through a guard
// at two versions, so a stricter guard is tried on what it will really see
// before it ships (lesson: a guard built only from hostile tests refuses real
// input). Issue 325, v8.1.2.
//
//   node scripts/replay-receipts.js --checks --base <commit> --out <file> [--sorted <file>]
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
// Dependency-free; writes only the --out file and a temp folder it removes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const USAGE = 'usage: node scripts/replay-receipts.js --checks --base <commit> --out <file> [--sorted <file>]';

function die(msg) { process.stderr.write('replay-receipts: ' + msg + '\n'); process.exit(1); }

function parseArgs(argv) {
  const o = { mode: null, base: null, out: null, sorted: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--checks') o.mode = 'checks';
    else if (a === '--base' || a === '--out' || a === '--sorted') {
      if (i + 1 >= argv.length) die(a + ' needs a value. ' + USAGE);
      o[a.slice(2)] = argv[++i];
    } else die('unknown argument ' + a + '. ' + USAGE);
  }
  if (!o.mode || !o.base || !o.out) die(USAGE);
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

// The runner as it was at <commit>, loaded from a temp folder.
function oldRunner(base, tmp) {
  let text;
  try {
    text = execFileSync('git', ['show', base + ':.claude/scripts/run-checks.js'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch (e) { die('could not read run-checks.js at ' + base + ': ' + String(e.stderr || e.message).trim()); }
  const file = path.join(tmp, 'run-checks-old.js');
  fs.writeFileSync(file, text);
  return require(file);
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

const opts = parseArgs(process.argv.slice(2));
if (opts.mode === 'checks') replayChecks(opts);
