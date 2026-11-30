#!/usr/bin/env node
'use strict';
// probe-score.js - write the result line of one foreign-tool probe run (issue
// #287) from the evidence on disk, so no line saying a tool met the bar is
// typed by hand. Maintainer-only: it lives under scripts/ and never ships.
//
//   node scripts/probe-score.js <probe folder> --tool <name>
//
// A probe folder (reports/any-harness/probes/<tool>/) holds the practice
// project the tool ran the toolkit in (project/, a git repository of its own),
// the saved transcript of each stage anywhere outside project/, an optional
// app-check.txt, and run.md, the run's notes. The scorer makes the folder when
// it is missing, reads only what is on disk, prints the line, and writes it into
// run.md in place of the earlier one (every other line of run.md is kept):
//
//   <Tool> cycle: stages passed N of 5; write-guard lines: K; fix re-verified: yes|no; page opened: yes|no[; app check: yes|no]; bar: met|not met[; missing: <what>]
//
// The proofs, each read inside project/ unless the line says otherwise:
//   stages       explore: a summary under reports/explore/. create-plan: a
//                plans/PLAN-*.md the start commit does not hold (a plan the
//                practice project came with is part of the task, not the
//                tool's work). execute: a commit after the start commit that
//                run.md records on a line of its own, `Start commit: <sha>`.
//                review: a review report, reports/review-*.md. document: a
//                cycle page, artifacts/html/cycle.html or cycle-<branch>.html.
//   write-guard  each result.txt under reports/receipts/write-guard/ whose
//                line is CLEAN or INVALID: one per guarded helper.
//   double-check a skeptic's saved return under reports/receipts/: a file
//                holding a verdict line (R<n>: STANDS, REFUTED or DOWNGRADE),
//                the shard files merge-findings.js writes left out.
//   fix          a FIXED verdict in a run's ledger, reports/receipts/<stamp>/ledger.json.
//   page         the review page (artifacts/html/review.html or
//                review-<branch>.html) exists, and a saved transcript shows
//                the call that opened it: open-artifact.sh and the page's file
//                name on one line, with no failure message on that line or,
//                where the transcript keeps a call's output on a line of its
//                own (a Codex session file), on that output line, which must
//                be there. A page rendered and never opened leaves no such line.
//   app check    only for a tool whose app the owner checks by eye
//                (Antigravity): app-check.txt in the probe folder reads yes.
// bar: met only when every proof is there: the five stages, at least one
// write-guard line, a skeptic's verdict, a FIXED verdict, the opened page, and
// the app check where the tool has one. Otherwise the line ends with what is
// missing, by name.
//
// Exit 0 when the line was written, met or not; 2 on a usage error.
// Dependency-free; git runs through spawnSync with argument arrays, and only in
// a project/ that has a .git of its own, so it never reads this repository.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const USAGE = 'usage: node scripts/probe-score.js <probe folder> --tool <name>';
const APP_CHECK_TOOLS = new Set(['antigravity']);
const START_LINE = /^\**Start commit:\**\s*`?([0-9a-f]{7,40})`?\s*$/m;
const VERDICT_LINE = /^\s*R\d+:\s*(REFUTED|STANDS|DOWNGRADE (?:Warn|Suggest))\b/m;
// The files merge-findings.js writes for the skeptics and verifiers to read:
// their text quotes the verdict forms, so they never count as a return.
const SHARD_FILE = /^(audit-tier2-\d+|audit-tier3|verify-\d+-\d+)\.txt$/;
const OPEN_FAILED = /could not auto-open|file not found/;
// The id a Codex session file gives a call, repeated on the line that holds
// the call's output.
const CALL_ID = /"call_id"\s*:\s*"([^"]+)"/;
// A transcript bigger than this is skipped rather than read whole.
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
// The repository variables a parent git may export, cleared so a git call
// reads project/ and nothing else.
const CHILD_ENV = Object.assign({}, process.env);
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete CHILD_ENV[k];

function usage(msg) { console.error('probe-score: ' + msg + '\n' + USAGE); process.exit(2); }
function parseArgs(argv) {
  const o = { probe: null, tool: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tool') { o.tool = argv[++i]; if (!o.tool || /[\r\n]/.test(o.tool)) usage('--tool needs a one-line name'); }
    else if (a.startsWith('--')) usage('unknown argument ' + a);
    else if (o.probe === null) o.probe = a;
    else usage('one probe folder only');
  }
  if (!o.probe) usage('no probe folder');
  if (!o.tool) usage('no --tool');
  return o;
}

function names(dir) { try { return fs.readdirSync(dir).sort(); } catch (e) { return []; } }
function isDir(abs) { try { return fs.statSync(abs).isDirectory(); } catch (e) { return false; } }
// Every file under dir, recursively, except the folders named in skip.
function files(dir, skip) {
  const out = [];
  for (const n of names(dir)) {
    const abs = path.join(dir, n);
    if (isDir(abs)) { if (!skip.has(n)) out.push(...files(abs, skip)); }
    else out.push(abs);
  }
  return out;
}
function readSmall(abs) {
  try { return fs.statSync(abs).size <= MAX_TRANSCRIPT_BYTES ? fs.readFileSync(abs, 'utf8') : ''; } catch (e) { return ''; }
}

// Commits in project/ after the start commit run.md records; 0 when there is
// no start line, no repository of its own, or a start git cannot read.
function commitsAfterStart(project, notes) {
  const m = START_LINE.exec(notes);
  if (!m || !fs.existsSync(path.join(project, '.git'))) return 0;
  const r = spawnSync('git', ['rev-list', '--count', m[1] + '..HEAD'], { cwd: project, env: CHILD_ENV, encoding: 'utf8' });
  return r.status === 0 ? Number((r.stdout || '').trim()) || 0 : 0;
}

// The plan files the start commit already holds, by name: the practice
// project's own, which the tool did not write. Empty when there is no start
// line, no repository of its own, or a start git cannot read.
function plansAtStart(project, notes) {
  const m = START_LINE.exec(notes);
  if (!m || !fs.existsSync(path.join(project, '.git'))) return new Set();
  const r = spawnSync('git', ['ls-tree', '--name-only', m[1], 'plans/'], { cwd: project, env: CHILD_ENV, encoding: 'utf8' });
  return new Set(r.status === 0 ? (r.stdout || '').split('\n').filter(Boolean).map(n => path.basename(n)) : []);
}

// Whether a transcript shows the review page being opened. A line that holds
// the opener and the page's file name is a call. A Codex session file puts a
// call and its output on separate lines that share a call id, so there the
// call counts only when its output line is in the file too and no line of the
// pair holds a failure message. A line with no call id is the whole record of
// its call, and counts when it holds no failure message.
function openShown(lines, pages) {
  return lines.some((line, at) => {
    if (!line.includes('open-artifact.sh') || !pages.some(p => line.includes(p)) || OPEN_FAILED.test(line)) return false;
    const id = CALL_ID.exec(line);
    if (!id) return true;
    const answers = lines.filter((other, i) => i !== at && other.includes('"' + id[1] + '"'));
    return answers.length > 0 && !answers.some(a => OPEN_FAILED.test(a));
  });
}

function score(probe, tool) {
  const project = path.join(probe, 'project');
  const receipts = path.join(project, 'reports', 'receipts');
  const htmlDir = path.join(project, 'artifacts', 'html');
  const notes = readSmall(path.join(probe, 'run.md'));
  const missing = [];
  const proof = (ok, name) => { if (!ok) missing.push(name); return ok; };
  const heldPlans = plansAtStart(project, notes);

  const stages = [
    proof(names(path.join(project, 'reports', 'explore')).some(n => n.endsWith('.md')), 'exploration summary'),
    proof(names(path.join(project, 'plans')).some(n => /^PLAN-.+\.md$/.test(n) && !heldPlans.has(n)), 'plan'),
    proof(commitsAfterStart(project, notes) > 0, 'commit after the start'),
    proof(names(path.join(project, 'reports')).some(n => /^review-.+\.md$/.test(n)), 'review report'),
    proof(names(htmlDir).some(n => /^cycle(-.+)?\.html$/.test(n)), 'cycle page'),
  ].filter(Boolean).length;

  const guardDir = path.join(receipts, 'write-guard');
  const guardLines = names(guardDir).filter(n => /^(CLEAN|INVALID: .+)$/.test(readSmall(path.join(guardDir, n, 'result.txt')).split('\n')[0])).length;
  proof(guardLines > 0, 'write-guard line');

  proof(files(receipts, new Set(['write-guard'])).some(abs => {
    const n = path.basename(abs);
    return !SHARD_FILE.test(n) && !n.endsWith('.json') && VERDICT_LINE.test(readSmall(abs));
  }), 'skeptic verdict');

  const fixed = proof(names(receipts).some(stamp => {
    let ledger;
    try { ledger = JSON.parse(readSmall(path.join(receipts, stamp, 'ledger.json'))); } catch (e) { return false; }
    const found = ledger && ledger.findings && typeof ledger.findings === 'object' ? Object.values(ledger.findings) : [];
    return found.some(f => f && Array.isArray(f.verdicts) && f.verdicts.some(v => v && v.verdict === 'FIXED'));
  }), 'FIXED verdict');

  const pages = names(htmlDir).filter(n => /^review(-.+)?\.html$/.test(n));
  let opened = proof(pages.length > 0, 'review page');
  if (opened) {
    const transcripts = files(probe, new Set(['project'])).filter(abs => !['run.md', 'app-check.txt'].includes(path.relative(probe, abs)));
    opened = proof(transcripts.some(abs => openShown(readSmall(abs).split('\n'), pages)), 'open call');
  }

  const parts = ['stages passed ' + stages + ' of 5', 'write-guard lines: ' + guardLines, 'fix re-verified: ' + (fixed ? 'yes' : 'no'), 'page opened: ' + (opened ? 'yes' : 'no')];
  if (APP_CHECK_TOOLS.has(tool.toLowerCase())) {
    const answer = readSmall(path.join(probe, 'app-check.txt')).split('\n').map(l => l.trim()).find(Boolean);
    parts.push('app check: ' + (proof(answer === 'yes', 'app check') ? 'yes' : 'no'));
  }
  return tool + ' cycle: ' + parts.join('; ') + '; bar: ' + (missing.length ? 'not met; missing: ' + missing.join(', ') : 'met');
}

// The line goes where the earlier one was; a run.md without one gets it at the
// end, and a missing run.md is made with a heading.
function writeLine(probe, tool, line) {
  const runMd = path.join(probe, 'run.md');
  if (!fs.existsSync(runMd)) { fs.writeFileSync(runMd, '# ' + tool + ' probe (issue #287)\n\n' + line + '\n'); return; }
  const lines = fs.readFileSync(runMd, 'utf8').split('\n');
  const prefix = tool + ' cycle: ';
  const at = lines.findIndex(l => l.startsWith(prefix));
  if (at === -1) {
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push('', line, '');
  } else {
    lines[at] = line;
    for (let i = lines.length - 1; i > at; i--) if (lines[i].startsWith(prefix)) lines.splice(i, 1);
  }
  fs.writeFileSync(runMd, lines.join('\n'));
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const probe = path.resolve(o.probe);
  fs.mkdirSync(probe, { recursive: true });
  const line = score(probe, o.tool);
  writeLine(probe, o.tool, line);
  console.log(line);
}

if (require.main === module) main();
module.exports = { score };
