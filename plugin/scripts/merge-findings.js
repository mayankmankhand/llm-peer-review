#!/usr/bin/env node
'use strict';
// merge-findings.js - the merge, sort and number pass over review findings
// (issue #211). Every runner that collects JSONL findings from several
// workers (the review orchestrator, the upgrade audit's runner, a direct
// fan-out, the full review, the security audit) used to merge the lines that
// share a dedup key, sort them by severity and number them by hand, each in
// its own words. This script does that pass once, the same way every time.
//
//   node merge-findings.js <file>
//   node merge-findings.js <folder>   the same, reading the findings.jsonl
//                                     inside that folder (issue #217)
//   ... [--root <dir>] [--rev <commit>] [--base <commit>]
//                                     where the citation check looks; see below
//   node merge-findings.js --shards <file or folder> --receipts <dir> --out <dir> [--drop R3,R7]
//                                     writes the skeptics' shards (below)
//   node merge-findings.js --verdicts <shard file> <return file>...
//   node merge-findings.js --verdicts --tier <2|3|verify> --ids R1,R2 <return file>...
//                                     checks what the judges sent back (below)
//   node merge-findings.js --verify <file or folder> --receipts <dir> --scope <scope.json> --out <dir>
//                          [--mechanical R1,R5] [--judgment R2,R3] [--browser R7] [--owner-try R6] [--end <sha>] [--root <dir>]
//                                     writes the fix loop's recheck rows, verifier
//                                     shards and ledger (issue #267; below); at
//                                     least one ID flag, and `next` in its output
//                                     says what consumes each file (issue #272);
//                                     --owner-try opens the one extra round the
//                                     owner approved after two failed (issue #294)
//   node merge-findings.js --verdicts <verify shard> <return file> --ledger <ledger.json>
//   node merge-findings.js --verdicts --ledger <ledger.json> --recheck <results.json>
//                                     records a verifier's return, or the checks
//                                     runner's recheck results, in the ledger
//   node merge-findings.js --checkpoint --ledger <ledger.json> [--root <dir>]
//                                     records HEAD as the last green checkpoint (M4)
//   node merge-findings.js --settle --ledger <ledger.json> --id <R-id> --left-open-file <file>
//                                     records that the owner settled a finding whose
//                                     latest result is NOT FIXED, with what stays
//                                     open (issue 334; M5; below)
//
// <file> holds one JSON object per line in the dispatch format (severity,
// specialist, file, what, context, fix, fields, key, receipt). The runner
// writes it with the file-writing tool into a fresh temporary folder: a file
// argument rather than stdin, because a pipe into a script needs permission
// rows of its own while a file argument runs under the script's own row. A
// `NO FINDINGS` line and a `NOT CHECKED: ...` disclosure line are skipped and
// counted; blank lines are ignored; a leading byte order mark is dropped.
// In this merge mode only (issue 310), a line that cannot be a finding is set
// aside rather than refused: one that does not start with { (after trimming)
// and holds no "severity", in a text that also holds a finding or a
// NO FINDINGS line. A reviewer's closing sentence or a code fence is such a
// line. Each is printed on stderr as `set aside (line N): <text>` and counted
// in the summary line. --shards and --verify read a file the runner wrote, so
// they stay strict.
//
// Output, on stdout: one JSON object per line, the merged findings sorted
// block, warn, suggest (stable within one severity, so input order holds) and
// numbered `id` R1 onward with no gaps. Findings sharing a `key` become one:
//   - the primary is the highest-severity source, the earliest on a tie;
//   - `severity` is the highest of the sources;
//   - `specialist` is the unique names joined with ", " in first-seen order,
//     one string, which the review shell renders as it is;
//   - `what`, `context`, `fix`, `file`, `locus` and every other property come
//     from the primary; an `id` the primary carried (the upgrade audit's
//     convention id) is kept as `sourceId`, because `id` is the number;
//   - `fields` are the primary's rows followed by the rows of the other
//     sources whose label the primary lacks, so browser evidence rows survive
//     a merge with a code finding;
//   - `receipt` is the primary's, and `receipts` carries every source receipt
//     in input order, because tier 1 runs each of them and a merged finding
//     stands when any one check passes;
//   - `sources` carries the original lines, so nothing a worker wrote is lost.
// An unmerged finding has the same shape, with one-element `receipts` and
// `sources`.
//
// Two findings that describe one defect under different keys are not this
// script's call: the runner gives them one key before running it and records
// the merge in its report.
//
// A finding with no `key` gets one from stableFindingKey below. That is the
// rule render-html.js requires from this file to recognise a finding across
// runs, so the identity a page uses and the identity this pass merges on are
// one rule in one place.
//
// stderr: one summary line,
//   merge-findings: N raw, M merged (K merges), B block / W warn / S suggest, D non-finding line(s) skipped
// which ends `, A line(s) set aside` when any line was set aside (above).
// Before it come one `set aside` line per such line and one warning line per
// finding that breaks a countable rule of the finding contract
// (.claude/skills/shared/finding-contract.md; issue #221):
//   merge-findings: line N (<key>): what 24/18 words; hedge "it appears"
// The rules checked are the word caps (what 18, context 22, fix 20, and 40 of
// open prose before the fix line), the eleven banned hedges, and a `what` that
// does not open with Blocks. / Should fix. / Optional. Warnings only: stdout
// and the exit code are what they would be without them, because the
// contract's judgment rules are not this script's call, and a merge that
// dropped a finding over its prose would hide a defect to tidy a sentence.
//
// The citation check (harness research, P5-C3): after the merge, each merged
// finding's `file.relPath` is resolved and its `file.line` compared with the
// file's line count, and a citation that cannot be right gets one more stderr
// line, keyed by the merged id so the runner can carry it to the skeptics:
//   merge-findings: citation R3 (<key>): line 18 is past the end of x.md (14 lines)
// The statuses are missing-file (no such path, and git never had it),
// deleted-file (not in the copy checked, but git history has it),
// deleted-in-range (absent now, present at --base), line-out-of-range, and
// outside-project (the path climbs out of the root). Where it looks: the
// working copy under --root, default the current folder, which is what a live
// review read; --rev <commit> checks that commit instead (git cat-file and git
// show), which is how a saved report is replayed against the end of the range
// it reviewed. Like the contract warnings it never changes stdout or the exit
// code: a citation the checker cannot place is a question for the skeptic, not
// a reason to drop a finding, and a wrong line in an otherwise sound finding
// is still a sound finding.
// --shards (harness research, P5-C1) merges the same input the same way and
// writes the M2 audit's inputs into --out, a fresh folder (the run's receipts
// folder is the natural place): audit-tier2-<k>.txt, one per 7 surviving Warns
// and Suggests in R order, and audit-tier3.txt, the one ballot all three voters
// read, over the surviving Blocks. --drop names the IDs tier 1 killed (RECEIPT
// FAILED), which go in no shard. Each file opens with a header line,
//   M2 audit shard: tier 2, shard 1 of 2, ids R2 R3 R4
// then M2's instruction for that tier word for word, then one section per
// finding: each source line exactly as its finder wrote it, and the output tier 1
// saved for it, read from <receipts>/<lens>-<n>.txt (<lens> the line's
// specialist, `inline` when it has none; <n> its count within that lens), plus
// one Citation check line when the citation check above fails, worded so the
// skeptic judges the claim against the file rather than refuting it over a line
// number. Nothing is retyped, so a runner has nothing to paraphrase. A receipt
// file that is missing stops the run before anything is written (exit 1,
// "missing_receipt"), and a shard file that already exists is never replaced
// ("exists"). stdout is one JSON object: {shards: [{tier, file, ids}], tier3:
// {tier, file, ids, voters: 3} | null, dropped}.
//
// --verdicts reads one judge's return (tier 2, or the verifier) or up to three
// (tier 3's voters), each saved to a file, against the IDs it was sent: from the
// shard file's header line, or from --tier and --ids. A verdict line is an R-ID
// and a colon at the start of a line (markdown marks and indentation aside),
// followed by one word of that tier's closed set: REFUTED or STANDS; tier 3 adds
// DOWNGRADE Warn and DOWNGRADE Suggest; the verifier says FIXED or NOT FIXED. A
// split: line belongs to the verdict above it, and so does a masked: line, the
// note M2 asks a skeptic for when another defect hides a true finding (issue
// #295); neither decides anything. A line of prose after an ID and
// a colon (an evidence list, say) is not a verdict and decides nothing; an
// all-capitals word there (KEEP, KILL) is a verdict outside the set. stdout is one JSON object,
// {tier, ids, ok, returns: [{file, problems}]}; a problem is a missing ID, an
// extra ID, an unknown word (KEEP, KILL) or two lines that disagree for one ID,
// and any problem makes ok false and the exit code 1, with nothing decided,
// because M2 redispatches a malformed return rather than reading around it. When
// ok, it adds verdicts (one per ID, in M2's words), splits and masked (each the
// notes per ID, in the order the returns were given), and for tier 3 the
// ballots per ID, the tally (two or more REFUTED kill as "REFUTED 2/3" or "3/3",
// else two or more STANDS, else the higher DOWNGRADE; with two ballots, kill or
// downgrade only when both agree; with one, the ID is listed as unaudited) and
// notes, one per DOWNGRADE ballot that named none of M2's three Block conditions
// and so counted as STANDS. The severity floor in severity-anchors.md is the
// runner's to apply.
//
// A line that is not a JSON object, or carries an unknown severity, stops the
// run: exit 1, nothing on stdout, and on stderr one JSON object
// {"error":"bad_line","line":<n>,"reason":"..."}. In the merge mode that holds
// for every line the rule above does not set aside: one that starts with {,
// one that holds "severity" after other text, and any non-finding text in a
// reply with no finding and no NO FINDINGS line, since each could be a finding
// that was lost. A missing argument, an extra
// one, or a file that cannot be read exits 1 the same way with "usage" or
// "not_found". Dependency-free, like every script here, and it names no
// command: the plugin build rewrites command names in prompts, never in
// scripts.

const fs = require('fs');
const path = require('path');

const SEVERITY_RANK = { block: 0, warn: 1, suggest: 2 };

// The dedup key: the file's relative path, a colon, and the first eight
// normalized words of `what` after its severity lead. The lead goes because
// every sentence one opens with one, so leaving it in would start every key
// with the same words (v6.3.0 review, R12); HTML tags go because the shell
// renders `what` as markup; the line number stays out because a line moves
// whenever the file above it changes, and a moved line read as one finding
// resolved and a new one opened (R10). Path plus claim is the identity, and a
// key the finding already carries wins.
const SEVERITY_LEAD = /^\s*(?:blocks?|should fix|optional)\b[.:]?\s*/i;
function stableFindingKey(f) {
  if (f.key) return String(f.key);
  const loc = f.file ? (f.file.relPath || '') : '';
  const claim = String(f.what || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(SEVERITY_LEAD, '')
    .toLowerCase().replace(/[^a-z0-9 ]+/g, '')
    .split(/\s+/).filter(Boolean).slice(0, 8).join('-');
  return loc + ':' + claim;
}

// An error the command-line body reports as its JSON line; thrown rather than
// exited so the functions stay usable from another script.
function badInput(error, line, reason) {
  const e = new Error(reason);
  e.error = error;
  e.line = line;
  return e;
}

// The findings in a JSONL text, with `lines[i]` the line number of
// `findings[i]` (kept beside the finding, never on it: `sources` carries each
// line as written), `texts[i]` its line as written (trimmed; what --shards
// copies), plus the count of non-finding lines (NO FINDINGS, NOT CHECKED)
// skipped on the way. With `options.setAside` (the merge mode only, issue
// 310), a line that cannot be a finding is collected in `setAside` as
// { line, text } instead of refused, under the rule in the header; without it
// `setAside` is always empty and every such line is a bad_line, as before.
function parseLines(text, options) {
  const lenient = !!(options && options.setAside);
  const findings = [];
  const lineNumbers = [];
  const texts = [];
  const setAside = [];
  let skipped = 0;
  let noFindingsLine = false;
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const n = i + 1;
    if (line === '') continue;
    if (line === 'NO FINDINGS' || line.startsWith('NOT CHECKED:')) { skipped++; noFindingsLine = noFindingsLine || line === 'NO FINDINGS'; continue; }
    // Neither the start of a finding nor one carried later in the line.
    if (lenient && !line.startsWith('{') && line.indexOf('"severity"') === -1) { setAside.push({ line: n, text: line }); continue; }
    let obj;
    try { obj = JSON.parse(line); } catch (e) { throw badInput('bad_line', n, 'line ' + n + ' is not JSON: ' + e.message); }
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) throw badInput('bad_line', n, 'line ' + n + ' is not a JSON object');
    const sev = String(obj.severity === undefined ? '' : obj.severity).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(SEVERITY_RANK, sev)) {
      throw badInput('bad_line', n, 'line ' + n + ' has severity ' + JSON.stringify(obj.severity) + '; expected block, warn or suggest');
    }
    findings.push(obj);
    lineNumbers.push(n);
    texts.push(line);
  }
  // Text alone, with no finding and no NO FINDINGS line, may be a reply that
  // lost its findings: refused at its first line, as the strict modes do.
  if (setAside.length && findings.length === 0 && !noFindingsLine) {
    const first = setAside[0].line;
    throw badInput('bad_line', first, 'line ' + first + ' is not JSON, and the text holds no finding and no NO FINDINGS line, so it may be a reply whose findings were lost');
  }
  return { findings, skipped, lines: lineNumbers, texts, setAside };
}

const rankOf = (f) => SEVERITY_RANK[String(f.severity).toLowerCase()];

// The rows of the primary, then each other source's rows whose label the
// primary lacks. A row without a string label is kept only from the primary.
function unionFields(primary, members) {
  const out = [];
  const seen = new Set();
  for (const row of primary.fields || []) {
    if (row && typeof row.label === 'string') seen.add(row.label);
    out.push(row);
  }
  for (const m of members) {
    if (m === primary) continue;
    for (const row of m.fields || []) {
      if (!row || typeof row.label !== 'string' || seen.has(row.label)) continue;
      seen.add(row.label);
      out.push(row);
    }
  }
  return out;
}

// The span of lines a finding cites, [first, last], or null when it cites none
// (a claim about the whole file, or a reviewer that gave no line).
function lineSpan(f) {
  const line = f && f.file && typeof f.file === 'object' ? f.file.line : undefined;
  if (typeof line === 'number' && Number.isFinite(line)) return [line, line];
  const m = typeof line === 'string' ? line.trim().match(/^(\d+)(?:\s*[-\u2013]\s*(\d+))?$/) : null;
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2] || m[1]);
  return [Math.min(a, b), Math.max(a, b)];
}
// Two reviewers often cite one problem a few lines apart (a function's first
// line and the line in its body), so spans within this many lines of each
// other count as the same lines.
const SAME_PROBLEM_LINES = 10;
const sameLines = (s, t) => s === null || t === null || (s[0] - SAME_PROBLEM_LINES <= t[1] && t[0] - SAME_PROBLEM_LINES <= s[1]);

// Merge the findings that are one finding, sort by severity (stable), and
// number the result R1 onward. Returns the output objects in order.
// One finding means one key and the same lines (issue #325, its close-out;
// ledger D14): the key is the file and the first eight words of the claim, so
// two different claims on one file that open alike used to merge, and one was
// lost. Findings that share a key made from their claims merge when their
// cited lines overlap or lie within SAME_PROBLEM_LINES of each other, and a
// finding that lies near two entries joins them into one; otherwise each keeps
// its own entry. A key a reviewer wrote merges as before: replayed on the 132
// saved reviews of 2026-12-05, the line rule on those keys split one problem
// cited in two places far more often than it kept two problems apart. A
// finding that cites no line, with no key a reviewer wrote, could belong with
// any entry of its key, so it joins the one whose lines come first once the
// others are formed (the close-out's review: taken in answer order, one that
// came first drew in every later one). Of the entries that share a key, the one
// whose lines come first keeps it (an entry with no line first of all), and the
// others take it with #2, #3 appended, so the review page holds them apart too.
// Neither the entries nor their numbering depends on the order the reviewers
// answered in.
function mergeFindings(findings) {
  const bases = findings.map(stableFindingKey);
  const spans = findings.map(lineSpan);
  const loose = (i) => !findings[i].key && spans[i] === null;
  // Every pair that shares a key is joined when either carries a key a
  // reviewer wrote (that reviewer's word that this is one finding, wherever the
  // lines are) or their lines are near. A joined set is named by its earliest
  // finding, so the root of each set is its first finding in answer order.
  const parent = findings.map((_, i) => i);
  const root = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
  for (let i = 0; i < findings.length; i++) {
    if (loose(i)) continue;
    for (let j = 0; j < i; j++) {
      if (loose(j) || bases[j] !== bases[i]) continue;
      if (!findings[i].key && !findings[j].key && !sameLines(spans[i], spans[j])) continue;
      const a = root(i);
      const b = root(j);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  }
  const byKey = new Map();
  const groupAt = new Map();
  const all = [];
  findings.forEach((f, i) => {
    if (loose(i)) return;
    const r = root(i);
    if (!groupAt.has(r)) {
      const g = { key: bases[i], order: r, members: [], at: [] };
      groupAt.set(r, g);
      if (!byKey.has(bases[i])) byKey.set(bases[i], []);
      byKey.get(bases[i]).push(g);
      all.push(g);
    }
    groupAt.get(r).members.push(f);
    groupAt.get(r).at.push(i);
  });
  const firstLine = (g) => { const s = g.members.map(lineSpan).filter(Boolean); return s.length < g.members.length ? -1 : Math.min(...s.map((x) => x[0])); };
  const byLines = (x, y) => firstLine(x) - firstLine(y) || x.order - y.order;
  findings.forEach((f, i) => {
    if (!loose(i)) return;
    let g = (byKey.get(bases[i]) || []).slice().sort(byLines)[0];
    if (!g) {
      g = { key: bases[i], order: i, members: [], at: [] };
      byKey.set(bases[i], [g]);
      all.push(g);
    }
    g.members.push(f);
    g.at.push(i);
  });
  // Each entry's findings in answer order, and the entries in the order their
  // first finding came, as before.
  for (const g of all) {
    const pairs = g.members.map((m, k) => [g.at[k], m]).sort((x, y) => x[0] - y[0]);
    g.members = pairs.map((p) => p[1]);
    g.order = pairs[0][0];
  }
  all.sort((x, y) => x.order - y.order);
  for (const [base, list] of byKey) {
    if (list.length < 2) continue;
    list.slice().sort(byLines).forEach((g, i) => { g.key = i === 0 ? base : base + '#' + (i + 1); });
  }
  const merged = [];
  for (const g of all) {
    let primary = g.members[0];
    for (const m of g.members) if (rankOf(m) < rankOf(primary)) primary = m;
    const out = {};
    for (const prop of Object.keys(primary)) {
      if (prop === 'id') out.sourceId = primary.id;
      else out[prop] = primary[prop];
    }
    out.severity = String(primary.severity).toLowerCase();
    const names = [];
    for (const m of g.members) {
      const name = m.specialist === undefined ? '' : String(m.specialist);
      if (name !== '' && !names.includes(name)) names.push(name);
    }
    if (names.length) out.specialist = names.join(', ');
    const fields = unionFields(primary, g.members);
    if (fields.length) out.fields = fields; else delete out.fields;
    out.key = g.key;
    out.receipts = g.members.filter((m) => m.receipt !== undefined).map((m) => m.receipt);
    out.sources = g.members.slice();
    merged.push({ out, rank: rankOf(primary), order: g.order, late: g.members.every((m) => m.followup === true) });
  }
  // A line marked `followup` came after the run's verdicts (M5's one generation, or
  // a split note): it takes the next free number in file order, so nothing already
  // keyed to an older ID moves.
  merged.sort((a, b) => (a.late - b.late) || (a.late ? 0 : a.rank - b.rank) || a.order - b.order);
  return merged.map((m, i) => Object.assign({ id: 'R' + (i + 1) }, m.out));
}

// The finding contract's countable rules (issue #221, D10): the word caps, the
// eleven banned hedges and the severity phrase. Words are counted the way
// render-html.js counts them (tags stripped, whitespace-separated), so the two
// scripts never disagree about one finding. The judgment rules (an honest harm
// verb, a cost in the fix line) stay with the audit.
const CONTRACT_CAPS = { what: 18, context: 22, fix: 20, prose: 40 };
const SEVERITY_PHRASE = /^\s*(?:Blocks|Should fix|Optional)\./;
const BANNED_HEDGES = [
  'it appears', 'it is possible that', 'could potentially', 'consider whether',
  'it may be worth', 'you might want to', 'arguably', 'in a sense',
  'it is worth noting', 'somewhat', 'in certain scenarios',
];
const HEDGE_RE = new RegExp('\\b(?:' + BANNED_HEDGES.join('|') + ')\\b', 'gi');
const untagged = (s) => (typeof s === 'string' ? s.replace(/<[^>]*>/g, ' ') : '');
const proseWords = (s) => untagged(s).split(/\s+/).filter(Boolean).length;

// One stderr line for a finding that breaks a countable rule, or null.
function contractWarning(f, lineNo) {
  const broken = [];
  const w = { what: proseWords(f.what), context: proseWords(f.context), fix: proseWords(f.fix) };
  for (const k of ['what', 'context', 'fix']) {
    if (w[k] > CONTRACT_CAPS[k]) broken.push(k + ' ' + w[k] + '/' + CONTRACT_CAPS[k] + ' words');
  }
  if (w.what + w.context > CONTRACT_CAPS.prose) broken.push('open prose ' + (w.what + w.context) + '/' + CONTRACT_CAPS.prose + ' words');
  if (!SEVERITY_PHRASE.test(untagged(f.what))) broken.push('what opens without Blocks. / Should fix. / Optional.');
  const hedges = untagged([f.what, f.context, f.fix].filter((s) => typeof s === 'string').join(' ')).match(HEDGE_RE) || [];
  const seen = [];
  for (const h of hedges) { const key = h.toLowerCase(); if (!seen.includes(key)) seen.push(key); }
  if (seen.length) broken.push('hedge ' + seen.map((h) => JSON.stringify(h)).join(', '));
  if (!broken.length) return null;
  return 'merge-findings: line ' + lineNo + ' (' + stableFindingKey(f) + '): ' + broken.join('; ');
}

// The citation check. Line numbers come as a number or a "12" / "12-18"
// string; a range is checked by its last line. Returns null when the citation
// can be placed, or { status, detail }.
// >>> program lookup (issue #329) >>>
// Byte-identical in 16 scripts, from this marker to the closing one. Each
// script runs on its own (there is no shared module), so the block is copied;
// scripts/test-git-path.js fails when the copies drift, and when a script here
// starts a program by a bare name.
//
// Windows looks for a bare program name in the folder a program is started in
// before it looks along PATH, so a project could ship its own git.exe and a
// script started there would run it (tested 2026-12-14). macOS and Linux do the
// same through a PATH entry that is empty, relative or inside the project. So
// git, gh, glab and bash are started only by the full path programPath finds,
// never by name, and a program it cannot find fails the way a missing program
// does (ENOENT), with nothing started.
//
// Function declarations only, with every require inside a body: some scripts
// start git while they load, before the lines of this block have run.

// The full path of program `name` on the search path of `env`, or null.
// Skipped: empty and relative entries, and a folder that is the project of
// `cwd` or lies inside it (the project is the nearest folder at or above `cwd`
// holding a .git entry, else `cwd` itself, but never the home folder or a
// file-system root), each compared by its written and its real path, without
// letter case on Windows. On Windows an entry may carry one pair of quotes, and
// name.com is tried before name.exe, as Node does. The answer is kept for the
// rest of the process, per name, `cwd` and search path.
function programPath(name, cwd, env) {
  const fs = require('fs');
  const win = process.platform === 'win32';
  const p = win ? require('path').win32 : require('path').posix;
  const vars = env || process.env;
  const key = Object.keys(vars).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const search = String(vars[key] || '');
  const from = p.resolve(cwd || process.cwd());
  const kept = programPath.kept || (programPath.kept = new Map());
  const id = name + '\0' + from + '\0' + search;
  if (kept.has(id)) return kept.get(id);
  const real = (f) => { try { return fs.realpathSync(f); } catch (e) { return null; } };
  const fold = (f) => (win ? f.toLowerCase() : f);
  // The home folder and a file-system root are never the project: a cloned
  // project always sits below them, and counting either would skip every
  // program installed under it (issue #329's review).
  const homes = [require('os').homedir()];
  homes.push(real(homes[0]));
  const never = (d) => p.dirname(d) === d || homes.some((h) => h !== null && fold(p.resolve(h)) === fold(d));
  let top = never(from) ? null : from;
  for (let d = from; !never(d); d = p.dirname(d)) {
    if (fs.existsSync(p.join(d, '.git'))) { top = d; break; }
  }
  const tops = top === null ? [] : [top, real(top)].filter(Boolean).map((t) => fold(p.resolve(t)));
  const inside = (f) => f !== null && tops.some((t) => {
    const x = fold(p.resolve(f));
    return x === t || x.startsWith(t.endsWith(p.sep) ? t : t + p.sep);
  });
  let found = null;
  for (let dir of search.split(p.delimiter)) {
    if (win && dir.length > 1 && dir[0] === '"' && dir[dir.length - 1] === '"') dir = dir.slice(1, -1);
    if (dir === '' || !p.isAbsolute(dir) || inside(dir) || inside(real(dir))) continue;
    for (const n of win ? [name + '.com', name + '.exe'] : [name]) {
      const file = p.join(dir, n);
      try {
        if (fs.statSync(file).isFile()) { fs.accessSync(file, fs.constants.X_OK); found = file; }
      } catch (e) { /* not here, or not a program this process may run */ }
      if (found !== null) break;
    }
    if (found !== null) break;
  }
  kept.set(id, found);
  return found;
}
// spawnSync and execFileSync for a program programPath finds from the call's
// own folder and environment. When it finds none they answer exactly as Node
// does for a program that is not there: spawnProgram returns the ENOENT
// result, execProgram throws it.
function spawnProgram(name, args, opts) {
  const o = opts || {};
  const file = programPath(name, o.cwd, o.env);
  return file === null ? missingProgram(name, args) : require('child_process').spawnSync(file, args, o);
}
function execProgram(name, args, opts) {
  const o = opts || {};
  const file = programPath(name, o.cwd, o.env);
  if (file !== null) return require('child_process').execFileSync(file, args, o);
  const r = missingProgram(name, args);
  throw Object.assign(r.error, r);
}
function missingProgram(name, args) {
  const error = Object.assign(new Error('spawnSync ' + name + ' ENOENT'), {
    errno: process.platform === 'win32' ? -4058 : -require('os').constants.errno.ENOENT,
    code: 'ENOENT', syscall: 'spawnSync ' + name, path: name, spawnargs: args,
  });
  return { error, status: null, signal: null, output: null, pid: 0, stdout: undefined, stderr: undefined };
}
// <<< program lookup <<<
function citedLine(line) {
  if (typeof line === 'number' && Number.isFinite(line)) return line;
  const m = typeof line === 'string' ? line.trim().match(/^(\d+)(?:\s*[-\u2013]\s*(\d+))?$/) : null;
  return m ? Number(m[2] || m[1]) : null;
}
const lineCount = (text) => (text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0));
// git inside the root, never through a shell: the path and the commit are
// arguments, so nothing a finding carries can reach a shell.
function git(root, args) {
  // stdin is named, never left a pipe: a sandbox that blocks socket pairs
  // (Codex's, measured 2026-11-29) refuses such a start, and every check
  // below would read the refusal as a file that is not there.
  const r = spawnProgram('git', ['-C', root].concat(args), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return r.error ? { status: -1, stdout: '' } : { status: r.status, stdout: r.stdout || '' };
}
function citationCheck(file, opts) {
  if (!file || typeof file.relPath !== 'string' || file.relPath.trim() === '') return null;
  const o = opts || {};
  const root = path.resolve(o.root || process.cwd());
  const rel = path.posix.normalize(file.relPath.trim().replace(/\\/g, '/')).replace(/^\.\//, '');
  if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('../')) {
    return { status: 'outside-project', detail: file.relPath + ' leaves the project' };
  }
  let text = null;
  if (o.rev) {
    const shown = git(root, ['show', o.rev + ':' + rel]);
    if (shown.status === 0) text = shown.stdout;
  } else {
    try { const abs = path.join(root, rel); if (fs.statSync(abs).isFile()) text = fs.readFileSync(abs, 'utf8'); } catch (e) { text = null; }
  }
  if (text === null) {
    if (o.base && git(root, ['cat-file', '-e', o.base + ':' + rel]).status === 0) {
      return { status: 'deleted-in-range', detail: rel + ' existed at ' + o.base + ' and is gone' };
    }
    const history = git(root, ['log', '-1', '--format=%h'].concat(o.rev ? [o.rev] : []).concat(['--', rel]));
    if (history.status === 0 && history.stdout.trim() !== '') {
      return { status: 'deleted-file', detail: rel + ' is not in ' + (o.rev ? o.rev : 'the working copy') + ', though git history has it' };
    }
    return { status: 'missing-file', detail: rel + ' does not exist' + (o.rev ? ' at ' + o.rev : '') };
  }
  const line = citedLine(file.line);
  const total = lineCount(text);
  if (line !== null && (line < 1 || line > total)) {
    return { status: 'line-out-of-range', detail: 'line ' + line + ' is past the end of ' + rel + ' (' + total + ' lines)' };
  }
  return null;
}
// One stderr line per merged finding whose citation cannot be right.
function citationWarnings(merged, opts) {
  const out = [];
  for (const m of merged) {
    const c = citationCheck(m.file, opts);
    if (c) out.push('merge-findings: citation ' + m.id + ' (' + m.key + '): ' + c.status + ': ' + c.detail);
  }
  return out;
}

// ==========================================================================
// locusLabel: what the fixes did to the lines a finding cites (issue #252)
// ==========================================================================
//
// The fix verifier once called a fix FIXED that deleted the cited sentences
// and put nothing in their place (#242 B1, bad-R3), and a FIXED was once
// closed by a plan note while the cited script never changed. Neither is
// visible from the verdict alone, so this labels the cited lines against the
// diff of the fixes, from the reviewed tree (`base`) to now:
//   file  unchanged | changed | deleted | absent (not in the reviewed tree)
//         | new (created after the review began) | untracked (untracked when
//         the review began: no starting copy to compare) | ignored (git
//         ignores it, so no git diff can show a fix to it)
//   line  untouched | rewritten | removed | unknown (no starting copy)
//   near  how many changed blocks lie within 3 lines of the cited range
//         (git's default context: the cited hunk), a pure insertion counted
//         at its place
// A changed block (a run of - and + lines between context lines) is
// `removed` when its new words are a subsequence of its old words and fewer
// (text cut, nothing put in its place; a cut inside one line is the bad-R3
// shape a line diff calls rewritten), `untouched` when the words are the same
// (whitespace only), else `rewritten`. A cited range takes rewritten when any
// of its lines is, else removed when any is, else untouched; with no line
// cited the whole file is the range. git joins adjacent changed lines into one
// block, and a block is labeled whole.
//
// The diff is `git diff <base>` in `root` (the working tree against the
// reviewed tree, as M3 defines the diff of the fixes), or a saved unified diff
// passed as `patch` (any context size), for a review whose tree has moved on.

// A token is a run of letters, digits and underscores, or one punctuation
// mark: code keeps punctuation on the word ("notes;", "1,"), so splitting on
// whitespace alone would read `return notes;` as new text beside
// `return notes.filter(keep);` rather than as what was left after a cut.
const wordsOf = (lines) => lines.join(' ').match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];
// True when every word of `b` appears in `a` in order.
function isSubsequence(b, a) {
  let i = 0;
  for (const w of a) if (i < b.length && w === b[i]) i++;
  return i === b.length;
}
function blockLabel(block) {
  const was = wordsOf(block.old.map((o) => o.text));
  const now = wordsOf(block.added);
  if (was.length === now.length && was.every((w, i) => w === now[i])) return 'untouched';
  return now.length < was.length && isSubsequence(now, was) ? 'removed' : 'rewritten';
}
// git's C-style quoting of an unusual path in a diff header.
function unquotePath(p) {
  if (!p.startsWith('"')) return p;
  const map = { n: '\n', t: '\t', '"': '"', '\\': '\\' };
  const bytes = [];
  const s = p.slice(1, p.lastIndexOf('"'));
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') { bytes.push(...Buffer.from(s[i], 'utf8')); continue; }
    const n = s[i + 1];
    if (/[0-7]/.test(n)) { bytes.push(parseInt(s.substr(i + 1, 3), 8)); i += 3; } else { bytes.push(...Buffer.from(map[n] !== undefined ? map[n] : n, 'utf8')); i += 1; }
  }
  return Buffer.from(bytes).toString('utf8');
}
// A unified diff as Map path -> { status: changed | deleted | added, binary, blocks }.
// Each block holds the old lines it took out ({ n, text }, n the reviewed tree's
// line number) and the lines it put in.
function parsePatch(text) {
  const files = new Map();
  let cur = null;
  let oldNo = 0;
  let block = null;
  // The --- and +++ lines are headers only before a file's first @@: inside a
  // hunk, "--- x" is a removed line whose own text starts with "-- ".
  let inHeader = false;
  const flush = () => { if (cur && block && (block.old.length || block.added.length)) cur.blocks.push(block); block = null; };
  for (const line of String(text || '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) { flush(); cur = { status: 'changed', binary: false, blocks: [], from: null, to: null }; inHeader = true; continue; }
    if (!cur) continue;
    if (inHeader && line.startsWith('--- ')) { cur.from = line.slice(4) === '/dev/null' ? null : unquotePath(line.slice(4)).replace(/^a\//, ''); continue; }
    if (inHeader && line.startsWith('+++ ')) {
      cur.to = line.slice(4) === '/dev/null' ? null : unquotePath(line.slice(4)).replace(/^b\//, '');
      if (cur.from === null) cur.status = 'added';
      if (cur.to === null) cur.status = 'deleted';
      files.set(cur.from || cur.to, cur);
      continue;
    }
    if (line.startsWith('Binary files ')) { cur.binary = true; const m = / and b\/(.*) differ$/.exec(line); if (m) files.set(m[1], cur); continue; }
    const h = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line);
    // A hunk that takes out no lines names the line it inserts after, so the
    // next old line is one further on.
    if (h) { flush(); inHeader = false; oldNo = Number(h[1]) + (h[2] === '0' ? 1 : 0); continue; }
    if (inHeader) continue;
    // `at` is the old line a block starts at; a pure insertion sits just before it.
    if (line.startsWith('-')) { block = block || { at: oldNo, old: [], added: [] }; block.old.push({ n: oldNo++, text: line.slice(1) }); continue; }
    if (line.startsWith('+')) { block = block || { at: oldNo, old: [], added: [] }; block.added.push(line.slice(1)); continue; }
    if (line.startsWith(' ')) { flush(); oldNo++; continue; }
  }
  flush();
  return files;
}
// The cited lines as [first, last], or null for the whole file.
function citedRange(line) {
  if (line === null || line === undefined || line === '') return null;
  const m = String(line).trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
  return m ? [Number(m[1]), Number(m[2] || m[1])] : null;
}
function locusLabel(relPath, line, opts) {
  const o = opts || {};
  const root = path.resolve(o.root || process.cwd());
  const rel = path.posix.normalize(String(relPath || '').trim().replace(/\\/g, '/')).replace(/^\.\//, '');
  if (rel === '' || rel === '.' || path.isAbsolute(rel) || rel === '..' || rel.startsWith('../')) return { file: 'absent', line: 'unknown', hunks: 0, near: 0 };
  // A file git ignores (a plan, a report) never shows in a git diff, so a fix to
  // it cannot be seen here at all. Asked only when `root` is the repository the
  // review ran in: by default when a base is given, or when `checkIgnore` says so.
  const askIgnore = o.checkIgnore !== undefined ? !!o.checkIgnore : !!o.base;
  if (askIgnore && git(root, ['check-ignore', '-q', '--', rel]).status === 0) return { file: 'ignored', line: 'unknown', hunks: 0, near: 0 };
  const inBase = o.base ? git(root, ['cat-file', '-e', o.base + ':' + rel]).status === 0 : true;
  const onDisk = (() => { try { return fs.statSync(path.join(root, rel)).isFile(); } catch (e) { return false; } })();
  const untrackedAtStart = Array.isArray(o.untrackedAtStart) && o.untrackedAtStart.includes(rel);
  const patchText = typeof o.patch === 'string' ? o.patch
    : git(root, ['diff', '-U0', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', o.base || 'HEAD', '--', ':(literal)' + rel]).stdout;
  const entry = parsePatch(patchText).get(rel) || null;
  if (!inBase) {
    if (untrackedAtStart) return { file: 'untracked', line: 'unknown', hunks: 0, near: 0 };
    const created = typeof o.patch === 'string' ? !!entry && entry.status === 'added' : onDisk;
    return { file: created ? 'new' : 'absent', line: 'unknown', hunks: 0, near: 0 };
  }
  if (entry && entry.status === 'deleted') return { file: 'deleted', line: 'removed', hunks: entry.blocks.length, near: entry.blocks.length };
  if (!entry) return { file: 'unchanged', line: 'untouched', hunks: 0, near: 0 };
  if (entry.binary) return { file: 'changed', line: 'unknown', hunks: 0, near: 0 };
  const range = citedRange(line);
  const hit = entry.blocks.filter((b) => !range || b.old.some((x) => x.n >= range[0] && x.n <= range[1]));
  const labels = hit.map(blockLabel);
  const lineLabel = labels.includes('rewritten') ? 'rewritten' : labels.includes('removed') ? 'removed' : 'untouched';
  // `near`: the blocks within NEAR_LINES of the cited range, a pure insertion
  // counted at its place, so a fix a line or two beside an imprecise citation
  // still reads as touching that hunk.
  const near = entry.blocks.filter((b) => {
    if (!range) return true;
    const lo = b.old.length ? b.at : b.at - 1;
    const hi = b.old.length ? b.at + b.old.length - 1 : b.at;
    return Math.max(0, lo - range[1], range[0] - hi) <= NEAR_LINES;
  }).length;
  return { file: entry.blocks.length ? 'changed' : 'unchanged', line: lineLabel, hunks: hit.length, near };
}
// git's default diff context: a change within this many lines of the cited
// range is in the cited hunk.
const NEAR_LINES = 3;

// ==========================================================================
// --shards and --verdicts: the audit's bytes and its answers, by script
// (harness research, P5-C1)
// ==========================================================================
//
// A runner once wrote its own skeptic shards: every finding paraphrased, no
// receipt output at all, and a prompt asking for KEEP or KILL in place of M2's
// words, so the run's verdicts were read off a vocabulary M2 never defined.
// --shards writes the shards from the bytes on disk instead, and --verdicts
// checks what comes back against the IDs it was sent and M2's closed set.

// M2's two skeptic instructions, word for word as `.claude/skills/shared/hitl-loop.md`
// and the audit-skeptic agent quote them. A test compares all three, so a change
// to M2 that is not carried here fails the suite rather than drifting.
const TIER2_INSTRUCTION = 'Try to refute each finding using its receipt output. The default prior is rejection: when in doubt, refute. Return exactly one line per ID - `RN: REFUTED` or `RN: STANDS` - plus one line of reasoning each. If you refute a finding that contains a true sub-claim, add one more line, `split: <the sub-claim in one line>`, so the true part is not lost with the false one. Do not refute a true claim only because another defect stops its code from running today: it stands, with one more line, `masked: <the defect that stops it, by its R-ID when it is a finding you were given>`.';
const TIER3_INSTRUCTION = 'Try to refute each finding using its receipt output. The default prior is rejection: when in doubt, refute. Return exactly one line per ID - `RN: REFUTED`, `RN: STANDS`, `RN: DOWNGRADE Warn`, or `RN: DOWNGRADE Suggest` - plus one line of reasoning each. `DOWNGRADE` means the claim is real but not a Block, and its reasoning line must name which Block condition fails: not reachable through a normal user action, harms only the user who triggers it, or a workaround exists. If you refute a finding that contains a true sub-claim, add one more line, `split: <the sub-claim in one line>`.';
// One skeptic per 7 findings, ceiling (M2 tier 2).
const SHARD_SIZE = 7;
const SHARD_HEADER = /^M2 audit shard: tier (2|3), [^\n]*?, ids ((?:R\d+)(?: R\d+)*)[ \t]*\r?$/;
// M3's verifier instruction, word for word as `.claude/skills/shared/hitl-loop.md`
// and the fix-verifier agent carry it (issue #267). The same three-way test
// holds it as it holds M2's two instructions above.
const M3_INSTRUCTION = 'Read the diff of the fixes against each finding\'s own words. "FIXED" means the defect the finding named is gone in the code as it now stands, not that a change was made near it. Return exactly one line per ID - "RN: FIXED" or "RN: NOT FIXED" - plus a one-line receipt each. Anything new you notice goes in your reasoning line as a note for the runner, never as a verdict.';
// A verify shard's header, written by --verify and read back by --verdicts. The
// call number names the files, so a second round never replaces the first.
const VERIFY_HEADER = /^M3 verify shard: call (\d+), shard \d+ of \d+, ids ((?:R\d+)(?: R\d+)*)[ \t]*\r?$/;

const byNumber = (a, b) => Number(a.slice(1)) - Number(b.slice(1));

// The receipt file stem of each finding line, in input order: `<lens>-<n>`, where
// <lens> is the line's `specialist` (`inline` for a line with none) and <n> counts
// that lens's lines from
// 1. That is the id the runner gave each check when tier 1 ran it
// (`.claude/skills/shared/report-format.md`, "Where the report is written").
function receiptStems(findings) {
  const seen = {};
  return findings.map((f) => {
    const named = f.specialist === undefined ? '' : String(f.specialist).trim();
    const lens = named === '' ? 'inline' : named;
    seen[lens] = (seen[lens] || 0) + 1;
    return lens + '-' + seen[lens];
  });
}

// Build every shard's text from the parsed input and the receipts folder. Throws
// a badInput error (missing_receipt, usage) before anything is written.
function buildShards(parsed, opts) {
  const merged = mergeFindings(parsed.findings);
  const indexOf = new Map(parsed.findings.map((f, i) => [f, i]));
  const stems = receiptStems(parsed.findings);
  const ids = merged.map((m) => m.id);
  const drop = (opts.drop || []).slice().sort(byNumber);
  for (const id of drop) if (!ids.includes(id)) throw badInput('usage', null, '--drop names ' + id + ', which the merge did not produce (R1 to R' + ids.length + ')');

  // Each source's saved receipt output, or null when tier 1 saved none. The checks
  // runner writes no file for a check it refused, and a merged finding stands if
  // any one of its checks passed, so a missing output stops the run only when no
  // source of the finding has one.
  const saved = (src, i, stem) => {
    if (/[\\/]|^\.\.?$/.test(stem)) throw badInput('missing_receipt', parsed.lines[i], 'line ' + parsed.lines[i] + ': specialist ' + JSON.stringify(src.specialist) + ' cannot name a receipt file');
    try { return fs.readFileSync(path.join(opts.receipts, stem + '.txt'), 'utf8'); } catch (e) { return null; }
  };
  // The runner's rows, by check id, the latest run's row last (issue #319). A
  // check that passes only when its search finds nothing, and found something,
  // carries `absence` and `found`: its finding was not dropped at tier 1, and
  // goes on here labelled, with the lines it found, so the skeptic first judges
  // whether that text is about the claim. No rows file: no label.
  const rowsById = new Map();
  try {
    const record = JSON.parse(fs.readFileSync(path.join(opts.receipts, 'results.json'), 'utf8'));
    for (const row of (record && Array.isArray(record.checks) ? record.checks : [])) if (row && typeof row.id === 'string') rowsById.set(row.id, row);
  } catch (e) { /* no rows file */ }
  const section = (m) => {
    const parts = ['===== ' + m.id + ' ====='];
    const outputs = m.sources.map((src) => {
      const i = indexOf.get(src);
      return src.receipt === undefined ? undefined : saved(src, i, stems[i]);
    });
    const anySaved = outputs.some((b) => typeof b === 'string');
    m.sources.forEach((src, k) => {
      const i = indexOf.get(src);
      const stem = stems[i];
      parts.push('Finding (' + stem + ', as its finder wrote it):', parsed.texts[i]);
      const bytes = outputs[k];
      if (bytes === undefined) {
        parts.push('Receipt output: none; this line carries no receipt.');
      } else if (bytes === null) {
        const file = path.join(opts.receipts, stem + '.txt');
        if (!anySaved) throw badInput('missing_receipt', parsed.lines[i], 'no saved receipt output for ' + m.id + ' at ' + file + ' (line ' + parsed.lines[i] + ', id ' + stem + ')');
        parts.push('Receipt output (' + stem + '.txt): none saved; tier 1 refused or did not run this check, so this source is untested.');
      } else {
        parts.push('Receipt output (' + stem + '.txt, as tier 1 saved it):', bytes.endsWith('\n') ? bytes.slice(0, -1) : bytes);
      }
      const row = rowsById.get(stem);
      if (bytes !== undefined && row && row.absence === true && row.verdict === 'fail') {
        parts.push('Label: found by a check that looks for nothing. This check passes only when its search finds nothing, and its search found something: judge first whether what it found is the thing the claim says is missing.');
        const found = Array.isArray(row.found) ? row.found.map(String) : [];
        parts.push(found.length ? found.map((l) => 'Found: ' + l).join('\n') : 'Found: only a count or nothing; run the same search with Grep on the cited file.');
      }
    });
    const c = citationCheck(m.file, opts);
    if (c) {
      parts.push('Citation check: ' + c.detail + '. This says the citation is wrong, not that the claim is wrong: judge the claim against the file itself.');
    }
    parts.push('===== end ' + m.id + ' =====');
    return parts.join('\n');
  };

  const kept = merged.filter((m) => !drop.includes(m.id));
  // Every section in R order first, so a missing receipt names the lowest ID.
  const sections = new Map(kept.map((m) => [m.id, section(m)]));
  const blocks = kept.filter((m) => m.severity === 'block');
  const rest = kept.filter((m) => m.severity !== 'block');
  const preface = (tierLine, instruction) => [
    tierLine + ' The instruction, quoted from M2:',
    '"' + instruction + '"',
    '',
    'Each finding below is the line its finder wrote, and each receipt output is the file tier 1 saved in ' + opts.receipts + ', both copied byte for byte by merge-findings.js --shards. A finding that two finders raised carries both lines and both outputs.',
  ].join('\n');

  const files = [];
  const count = Math.ceil(rest.length / SHARD_SIZE);
  for (let k = 0; k < count; k++) {
    const group = rest.slice(k * SHARD_SIZE, (k + 1) * SHARD_SIZE);
    const header = 'M2 audit shard: tier 2, shard ' + (k + 1) + ' of ' + count + ', ids ' + group.map((m) => m.id).join(' ');
    files.push({ tier: 2, name: 'audit-tier2-' + (k + 1) + '.txt', ids: group.map((m) => m.id),
      text: [header, '', preface('You are running tier 2: one skeptical pass over Warns and Suggests.', TIER2_INSTRUCTION), ''].concat(group.map((m) => sections.get(m.id))).join('\n') + '\n' });
  }
  if (blocks.length) {
    const header = 'M2 audit shard: tier 3, the ballot for all three voters, ids ' + blocks.map((m) => m.id).join(' ');
    files.push({ tier: 3, name: 'audit-tier3.txt', ids: blocks.map((m) => m.id),
      text: [header, '', preface('You are running tier 3: one of three independent voters over Blocks.', TIER3_INSTRUCTION), ''].concat(blocks.map((m) => sections.get(m.id))).join('\n') + '\n' });
  }
  return { files, dropped: drop };
}

// The verdict words each judge may use (M2 tiers 2 and 3, M3's verifier), longest
// first so NOT FIXED is tried before FIXED.
const VERDICT_SETS = {
  2: ['REFUTED', 'STANDS'],
  3: ['DOWNGRADE Suggest', 'DOWNGRADE Warn', 'REFUTED', 'STANDS'],
  verify: ['NOT FIXED', 'FIXED'],
};
// M2's three Block conditions, in its own words. A DOWNGRADE ballot whose
// reasoning names none of them counts as STANDS.
const BLOCK_CONDITIONS = [/reachab|normal user action/i, /user who triggers|harms only/i, /workaround/i];

// Strip what markdown and the hand-back frame put around a line: indentation, a
// list or quote marker, and a leading bold, italic or code mark.
function bare(line) {
  return line.replace(/^\s+/, '').replace(/^(?:>\s*)+/, '').replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/^(?:\*\*|__|`|\*|_)+/, '');
}
const VERDICT_LINE = /^(R\d+)(?:\*\*|__|`|\*|_)*\s*:\s*(?:\*\*|__|`|\*|_)*\s*(.*)$/;

// One return read against the IDs it was sent. A verdict line is an R-ID followed
// by a colon at the start of a line; a mention of an ID anywhere else (a summary,
// a file list) is not one, so a prose report reads as every ID missing.
function readReturn(text, ids, tier) {
  const words = VERDICT_SETS[tier];
  const problems = [];
  const decided = {};
  const splits = {};
  const masked = {};
  const unknownIds = new Set();
  const proseIds = new Set();
  let last = null;
  let waiting = null; // the verdict whose reasoning is still on the next line
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const s = bare(lines[i]);
    const split = s.match(/^split:\s*(.*)$/i);
    if (split) {
      if (last) (splits[last] = splits[last] || []).push(split[1].trim());
      waiting = null;
      continue;
    }
    // A masked: line names the defect that hides the finding above it (M2). It
    // is kept with that finding and decides nothing; one before any verdict has
    // no finding to belong to. A label written in bold leaves its closing marks
    // in front of the note, so those go.
    const mask = s.match(/^masked:\s*(.*)$/i);
    if (mask) {
      if (last) (masked[last] = masked[last] || []).push(mask[1].replace(/^(?:\*\*|__|`|\*|_)+\s*/, '').trim());
      waiting = null;
      continue;
    }
    const m = s.match(VERDICT_LINE);
    if (!m) {
      if (waiting && s.trim() !== '') { waiting.reason = s.trim(); waiting = null; }
      continue;
    }
    waiting = null;
    const id = m[1];
    const rest = m[2].replace(/^(?:\*\*|__|`|\*|_)+/, '');
    // A verdict is the word as M2 and M3 write it, in capitals (issue 325,
    // ledger D13): matched in any case, a reasoning line that starts "fixed the
    // import" read as FIXED. Any other case is prose about the ID.
    // The level after DOWNGRADE is not the verdict word, so DOWNGRADE WARN is
    // DOWNGRADE Warn (review of issue 325); DOWNGRADE itself stays capitals.
    const word = words.find((w) => rest.startsWith(w) && !/[A-Za-z0-9]/.test(rest.charAt(w.length)))
      || words.find((w) => w.startsWith('DOWNGRADE ') && rest.startsWith('DOWNGRADE ') && rest.slice(0, w.length).toLowerCase() === w.toLowerCase() && !/[A-Za-z0-9]/.test(rest.charAt(w.length)));
    if (!word) {
      const token = (rest.match(/^[^\s.,;:*`_-]*/) || [''])[0];
      // An all-capitals word where a verdict goes (KEEP, KILL, DOWNGRADE in tier
      // 2) is a verdict outside the closed set. Anything else is prose about the
      // ID, such as an evidence list under the verdicts: it decides nothing, and
      // the ID is missing only if no verdict line names it.
      if (/^[A-Z]{2,}$/.test(token)) {
        problems.push({ kind: 'unknown', id, line: i + 1, word: token, text: lines[i].trim().slice(0, 120) });
        unknownIds.add(id);
      } else {
        proseIds.add(id);
      }
      continue;
    }
    if (!ids.includes(id)) { problems.push({ kind: 'extra', id, line: i + 1 }); continue; }
    if (decided[id]) {
      if (decided[id].verdict !== word) problems.push({ kind: 'conflict', id, line: i + 1, first: decided[id].verdict, second: word });
      continue;
    }
    const reason = rest.slice(word.length).replace(/^[\s*_`.,:;\u2013\u2014-]+/, '').trim();
    decided[id] = { verdict: word, reason };
    last = id;
    if (reason === '') waiting = decided[id];
  }
  for (const id of ids) {
    if (decided[id] || unknownIds.has(id)) continue;
    problems.push(proseIds.has(id) ? { kind: 'missing', id, note: 'named only in prose lines, never with a verdict word' } : { kind: 'missing', id });
  }
  problems.sort((a, b) => (a.line || Infinity) - (b.line || Infinity));
  return { problems, decided, splits, masked };
}

// M2 tier 3's tally over the valid ballots, in M2's order. Three ballots: two or
// more REFUTED kill, else two or more STANDS keep, else the higher DOWNGRADE. Two
// (a voter that failed its redispatch): kill only when both refute, downgrade
// only when both downgrade, otherwise it stays a Block. Fewer: unaudited.
function tallyBlock(ballots) {
  const refuted = ballots.filter((b) => b === 'REFUTED').length;
  const stands = ballots.filter((b) => b === 'STANDS').length;
  const downs = ballots.filter((b) => b.startsWith('DOWNGRADE'));
  const higher = downs.includes('DOWNGRADE Warn') ? 'DOWNGRADE Warn' : 'DOWNGRADE Suggest';
  if (ballots.length >= 3) {
    if (refuted >= 2) return 'REFUTED ' + refuted + '/3';
    if (stands >= 2) return 'STANDS';
    return higher;
  }
  if (ballots.length === 2) {
    if (refuted === 2) return 'REFUTED 2/3';
    if (downs.length === 2) return higher;
    return 'STANDS';
  }
  return null;
}

// The advisory floor (issue 325, ledger P1): a dependency finding whose
// receipt is an `npm audit` check, and whose receipt output (as tier 1 saved
// it, which the shard carries) names the same GHSA or CVE id the finding
// names, is never dropped by a refute; M2 lowers it to Suggest, so the fix
// loop raises the package or the user sees it. An id the finding only cites,
// with no audit output naming it, gets no floor. Reads the shard text --shards
// wrote: per ID, a `Finding (` header line, the finding's JSON on the next
// line, then a `Receipt output (` header and the saved bytes. Returns
// { <id>: <advisory id> } for each floored finding.
const ADVISORY_RE = /\b(GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,})\b/gi;
function advisoryFloor(shardText) {
  const floored = {};
  if (typeof shardText !== 'string') return floored;
  const sectionRe = /^===== (R\d+) =====\r?\n([\s\S]*?)^===== end \1 =====/gm;
  let s;
  while ((s = sectionRe.exec(shardText))) {
    const lines = s[2].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!/^Finding \(/.test(lines[i])) continue;
      let finding;
      try { finding = JSON.parse(lines[i + 1] || ''); } catch (e) { continue; }
      if (!finding || finding.specialist !== 'deps' || !finding.receipt || !/^npm audit\b/.test(String(finding.receipt.check || ''))) continue;
      // This source's saved output: from its Receipt output header to the next
      // header of the shard's layout.
      let j = i + 2;
      while (j < lines.length && !/^Receipt output \(/.test(lines[j]) && !/^Finding \(/.test(lines[j])) j++;
      if (j >= lines.length || !/as tier 1 saved it\):$/.test(lines[j])) continue;
      const out = [];
      for (let k = j + 1; k < lines.length && !/^(Finding \(|Label: |Found: |Citation check: )/.test(lines[k]); k++) out.push(lines[k]);
      // Ids compare without case; the floor reports the id as the audit wrote it.
      const said = new Map((out.join('\n').match(ADVISORY_RE) || []).map((x) => [x.toUpperCase(), x]));
      const named = (JSON.stringify(finding).match(ADVISORY_RE) || []).map((x) => x.toUpperCase());
      const hit = named.find((x) => said.has(x));
      if (hit) { floored[s[1]] = said.get(hit); break; }
    }
  }
  return floored;
}

// Check every return, and decide only when all of them are clean: a malformed
// return is redispatched (M2), never read around. `shardText`, when given, is
// the shard the returns answer, read for the advisory floor above.
function checkVerdicts(tier, ids, returns, shardText) {
  const read = returns.map((r) => Object.assign({ file: r.file }, readReturn(r.text, ids, tier)));
  // One judge, one vote (issue 325, ledger D11): tier 3's three ballots must be
  // three replies. The same file named twice, or two files with the same bytes,
  // is one reply counted twice, which let one judge decide a Block alone.
  if (String(tier) === '3') {
    for (let k = 1; k < returns.length; k++) {
      for (let j = 0; j < k; j++) {
        const sameFile = returns[k].file && returns[j].file && path.resolve(returns[k].file) === path.resolve(returns[j].file);
        if (sameFile || returns[k].text === returns[j].text) {
          read[k].problems.push({ kind: 'duplicate', of: j + 1, note: 'ballot ' + (k + 1) + ' is ballot ' + (j + 1) + (sameFile ? ' named again' : ' with the same bytes') + ': each voter returns its own reply' });
          break;
        }
      }
    }
  }
  const out = { tier: String(tier), ids, ok: read.every((r) => r.problems.length === 0), returns: read.map((r) => ({ file: r.file, problems: r.problems })) };
  if (!out.ok) return out;
  const splits = {};
  for (const r of read) for (const [id, list] of Object.entries(r.splits)) splits[id] = (splits[id] || []).concat(list);
  // The hidden-defect notes, per finding like the split notes: M2 has the runner
  // copy each into the digest, and this is where it reads them (issue #295).
  const masked = {};
  for (const r of read) for (const [id, list] of Object.entries(r.masked)) masked[id] = (masked[id] || []).concat(list);
  out.verdicts = {};
  out.splits = splits;
  out.masked = masked;
  // A refute of a floored finding becomes M2's DOWNGRADE Suggest, in tier 2 as
  // in tier 3; the verify tier has no refute to lower.
  const floor = String(tier) === 'verify' ? {} : advisoryFloor(shardText);
  const lower = (id) => {
    if (floor[id] && /^REFUTED\b/.test(out.verdicts[id] || '')) {
      out.verdicts[id] = 'DOWNGRADE Suggest';
      (out.floored = out.floored || {})[id] = floor[id];
    }
  };
  if (String(tier) !== '3') {
    for (const id of ids) { out.verdicts[id] = read[0].decided[id].verdict; lower(id); }
    return out;
  }
  out.ballots = {};
  out.unaudited = [];
  out.notes = [];
  for (const id of ids) {
    out.ballots[id] = read.map((r, k) => {
      const d = r.decided[id];
      if (d.verdict.startsWith('DOWNGRADE') && !BLOCK_CONDITIONS.some((c) => c.test(d.reason))) {
        out.notes.push(id + ': ballot ' + (k + 1) + ' said ' + d.verdict + ' without naming a Block condition, so it counts as STANDS');
        return 'STANDS';
      }
      return d.verdict;
    });
    const v = tallyBlock(out.ballots[id]);
    if (v === null) out.unaudited.push(id); else { out.verdicts[id] = v; lower(id); }
  }
  return out;
}

// The set-aside count is added only when a line was set aside, so the line an
// ordinary run prints is unchanged.
function summaryLine(raw, merged, skipped, asideCount) {
  const count = (sev) => merged.filter((m) => m.severity === sev).length;
  const merges = raw - merged.length;
  return 'merge-findings: ' + raw + ' raw, ' + merged.length + ' merged (' + merges + ' merge' + (merges === 1 ? '' : 's') + '), '
    + count('block') + ' block / ' + count('warn') + ' warn / ' + count('suggest') + ' suggest, '
    + skipped + ' non-finding line(s) skipped'
    + (asideCount ? ', ' + asideCount + ' line(s) set aside' : '');
}

function main(argv) {
  const fail = (error, line, reason) => {
    const out = { error };
    if (line !== null && line !== undefined) out.line = line;
    out.reason = reason;
    process.stderr.write(JSON.stringify(out) + '\n');
    process.exit(1);
  };
  const usage = 'usage: node merge-findings.js <findings.jsonl, or the folder that holds it> [--root <dir>] [--rev <commit>] [--base <commit>]';
  if (argv[0] === '--shards') return shardsMain(argv.slice(1), fail);
  if (argv[0] === '--verdicts') return verdictsMain(argv.slice(1), fail);
  if (argv[0] === '--verify') return verifyMain(argv.slice(1), fail);
  if (argv[0] === '--checkpoint') return checkpointMain(argv.slice(1), fail);
  if (argv[0] === '--settle') return settleMain(argv.slice(1), fail);
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root' || a === '--rev' || a === '--base') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) fail('usage', null, usage);
      opts[a.slice(2)] = v;
      i++;
    } else if (a.startsWith('--')) fail('usage', null, usage);
    else positional.push(a);
  }
  if (positional.length !== 1) fail('usage', null, usage);
  argv = positional;
  // Issue #217: the merge sentence names the folder right before this call, so
  // a runner may hand over the folder; the findings.jsonl inside it is then the
  // file. The check must not throw on a path that does not exist: that case is
  // left to the read below, which reports it as not_found.
  let file = argv[0];
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'findings.jsonl'); } catch (e) { /* absent: the read below reports it */ }
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { fail('not_found', null, file + ' could not be read: ' + e.message); }
  let parsed;
  try { parsed = parseLines(text, { setAside: true }); } catch (e) { fail(e.error || 'bad_line', e.line, e.message); }
  for (const a of parsed.setAside) process.stderr.write('set aside (line ' + a.line + '): ' + a.text + '\n');
  parsed.findings.forEach((f, i) => {
    const warning = contractWarning(f, parsed.lines[i]);
    if (warning) process.stderr.write(warning + '\n');
  });
  const merged = mergeFindings(parsed.findings);
  for (const w of citationWarnings(merged, opts)) process.stderr.write(w + '\n');
  if (merged.length) process.stdout.write(merged.map((m) => JSON.stringify(m)).join('\n') + '\n');
  process.stderr.write(summaryLine(parsed.findings.length, merged, parsed.skipped, parsed.setAside.length) + '\n');
}

// --shards <findings.jsonl or folder> --receipts <dir> --out <dir> [--drop R3,R7] [--root/--rev/--base]
function shardsMain(argv, fail) {
  const usage = 'usage: node merge-findings.js --shards <findings.jsonl, or its folder> --receipts <receipts folder> --out <folder> [--drop <R-ids killed at tier 1>] [--root <dir>] [--rev <commit>] [--base <commit>]';
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--receipts', '--out', '--drop', '--root', '--rev', '--base'].includes(a)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) fail('usage', null, usage);
      opts[a.slice(2)] = v;
      i++;
    } else if (a.startsWith('--')) fail('usage', null, usage);
    else positional.push(a);
  }
  if (positional.length !== 1 || !opts.receipts || !opts.out) fail('usage', null, usage);
  if (opts.drop !== undefined) {
    opts.drop = opts.drop.split(',').map((s) => s.trim()).filter(Boolean);
    if (!opts.drop.every((id) => /^R\d+$/.test(id))) fail('usage', null, usage);
  }
  let file = positional[0];
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'findings.jsonl'); } catch (e) { /* the read below reports it */ }
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { fail('not_found', null, file + ' could not be read: ' + e.message); }
  let built;
  try { built = buildShards(parseLines(text), opts); } catch (e) { fail(e.error || 'bad_line', e.line, e.error === 'usage' ? e.message + '. ' + usage : e.message); }
  // Every shard is checked before any is written: one that exists already is
  // evidence of an earlier run and is never replaced.
  for (const f of built.files) {
    if (fs.existsSync(path.join(opts.out, f.name))) fail('exists', null, path.join(opts.out, f.name) + ' already exists; give --out a fresh folder');
  }
  try { fs.mkdirSync(opts.out, { recursive: true }); } catch (e) { fail('not_found', null, opts.out + ' could not be made: ' + e.message); }
  for (const f of built.files) fs.writeFileSync(path.join(opts.out, f.name), f.text, { flag: 'wx' });
  const t3 = built.files.find((f) => f.tier === 3);
  process.stdout.write(JSON.stringify({
    shards: built.files.filter((f) => f.tier === 2).map((f) => ({ tier: 2, file: path.join(opts.out, f.name), ids: f.ids })),
    tier3: t3 ? { tier: 3, file: path.join(opts.out, t3.name), ids: t3.ids, voters: 3 } : null,
    dropped: built.dropped,
  }) + '\n');
}

// ==========================================================================
// --verify, --checkpoint and the ledger: the fix loop's bookkeeping (issue #267)
// ==========================================================================
//
// M3's re-verify round used to be rebuilt by hand on every run: the recheck
// rows with their expects inverted, the verifier shards with the diff of the
// fixes, the untracked files M3's rule puts beside that diff, and the count of
// rounds per finding that M5 bounds. --verify writes all of it from the bytes
// on disk, the same way every run, and keeps <out>/ledger.json: the call count,
// each finding's key, path, round and verdicts, and the checkpoints M4 records
// and M5's revert reads. Which path a finding takes stays the runner's judgment:
// it names the mechanical, judgment and browser IDs, and the mode refuses an
// ID named twice or one the merge did not produce, so nothing is skipped in
// silence.

const PLACEHOLDER_EXPECT = 'write the expect the fix must now satisfy';
// Max 2 fix rounds per finding (M5). A third call for an ID is refused before
// anything is written, naming the last green checkpoint to revert to. The one
// way past it is the owner's: --owner-try opens a single round 3 for a finding
// whose two rounds read NOT FIXED, and marks it in the ledger (issue #294).
const MAX_ROUNDS = 2;

// The recheck expect, by M3's own inversion: a match becomes noMatch, a noMatch
// a match, a failing exit becomes exit 0. An exit 0 or a lines expect has no
// inverse the mode can know, so the row carries a prose placeholder: the checks
// runner refuses a prose expect on its own row and runs the others (measured
// 2026-10-23), so the row cannot pass until the runner writes the expect.
//
// A match that holds the line number a search, cat or git blame printed
// inverts without the number (issue #283): NUMBER_SHAPES says where each puts
// it, and the line the finding cites goes wherever else the match holds it. A
// noMatch on line 1668 passes as soon as an edit above pushes the text to line
// 1669, so a problem that only moved read as FIXED; with the number dropped,
// the recheck fails while the text sits on any line.
function invertExpect(expect, check, line) {
  if (expect && typeof expect === 'object') {
    if (typeof expect.match === 'string') return { noMatch: withoutLineNumber(expect.match, check, citedNumbers(line)) };
    if (typeof expect.noMatch === 'string') return { match: expect.noMatch };
    if (Number.isInteger(expect.exit) && expect.exit !== 0) return { exit: 0 };
  }
  return PLACEHOLDER_EXPECT;
}

// A check's commands as the checks runner reads them, through its own reader
// of shell words, loaded on first use: each command's words with the quotes
// gone, and the command piped into it, or -1. null when the reader is missing
// or refuses the check, which the runner would then refuse to run as well.
let tokenizeFn = null;
function commandsOf(check) {
  try {
    if (tokenizeFn === null) tokenizeFn = require(path.join(__dirname, 'run-checks.js')).tokenize;
    const t = tokenizeFn(String(check || ''));
    if (!t || t.error || !Array.isArray(t.segments) || t.segments.length === 0) return null;
    return t.segments.map((words, i) => ({ words, from: i > 0 && t.operators[i - 1] === '|' ? i - 1 : -1 }));
  } catch (e) {
    return null;
  }
}
// git's subcommand and the words after it, past a leading --no-pager.
function gitSubcommand(words) {
  if (words[0] !== 'git') return null;
  const at = words[1] === '--no-pager' ? 2 : 1;
  return { sub: words[at], args: words.slice(at + 1) };
}

// A command's tool, "git <subcommand>" for git, and the words after it.
function toolOf(words) {
  const git = gitSubcommand(words);
  return git ? { tool: 'git ' + git.sub, args: git.args } : { tool: words[0], args: words.slice(1) };
}
const SEARCHES = ['grep', 'egrep', 'fgrep', 'rg', 'git grep'];
// Whether everything a check prints starts as file text a search found: each
// command fed by no pipe (the first of a pipe, and each one after &&, ; or ||)
// is a search, so what follows it in its pipe (wc, head, cut) only reshapes
// that text. A search fed by another command reads that command's output, not
// a file of its own, and a check the runner's reader refuses is no search
// (issue #288).
function searchesFiles(check) {
  const cmds = commandsOf(check);
  if (!cmds) return false;
  return cmds.filter((c) => c.from < 0).every((c) => SEARCHES.includes(toolOf(c.words).tool));
}
// A search's options, read the way the tool reads them: a long option by its
// name, and a word with one dash as a run of letters, where a letter that
// takes a value (-e, -f, -m, -A, -B, -C, and rg's -t, -g, -r) ends the run,
// its value being the rest of the word (-thtml, -elogger, -C2) or, when the
// run ends there, the next word.
const TAKES_VALUE = { rg: 'efgtTmABCjMrEd', 'git grep': 'efmABC' };
function searchFlags(tool, args) {
  const takes = TAKES_VALUE[tool] || 'efmABCdD';
  const flags = new Set();
  for (let i = 0; i < args.length && args[i] !== '--'; i++) {
    const a = args[i];
    if (a.startsWith('--')) flags.add(a.split('=')[0]);
    else if (a.length > 1 && a[0] === '-') {
      for (let j = 1; j < a.length; j++) {
        if (takes.includes(a[j])) { if (j === a.length - 1) i++; break; }
        flags.add(a[j]);
      }
    }
  }
  return flags;
}
// A search that counts, lists files or stays quiet prints no line of the file.
const NO_LINES = ['c', 'l', 'q', '--count', '--count-matches', '--files-with-matches', '--files-without-match', '--files', '--name-only', '--quiet', '--silent'];
const printsNoLines = (flags) => NO_LINES.some((f) => flags.has(f));
// How a command prints line numbers, or null. A search (grep, egrep, fgrep, rg
// or git grep) prints them with a short-option cluster holding n (-n, -rn, -nE,
// -nC2), --line-number or rg's -p, and the column after them with --column (rg
// and git grep) or rg's --vimgrep; under the checks runner rg prints none
// unless asked, since its output is no terminal, and its -N turns them off. A
// byte offset (-b) moves with the line the same way, and rg's --json writes
// "line_number". A search with -c, -l or -q prints none. cat prints them with
// -n, -b (blank lines skipped) or --number, alone or in a cluster (-bA); git
// blame always does.
function numberShape(words) {
  const { tool, args } = toolOf(words);
  if (tool === 'git blame') return 'blame';
  if (tool === 'cat') return args.some((a) => /^-[A-Za-z]*[nb][A-Za-z]*$/.test(a) || /^--number(?:-[a-z]*)?$/.test(a)) ? 'cat' : null;
  if (!SEARCHES.includes(tool)) return null;
  const flags = searchFlags(tool, args);
  if (printsNoLines(flags)) return null;
  if (tool === 'rg' && flags.has('--json')) return 'json';
  const lineNo = flags.has('n') || flags.has('--line-number') || (tool === 'rg' && (flags.has('p') || flags.has('--pretty')));
  const offset = flags.has('b') || flags.has('--byte-offset');
  if (flags.has('--column') || (tool === 'rg' && flags.has('--vimgrep')) || (lineNo && offset)) return 'column';
  return lineNo || offset ? 'search' : null;
}
// Where each shape puts the number, and the match with it replaced by any
// number. A search leads the line with it ("1668:", "1668-", or
// "src/a.js:1668:" from a search over several files, the file name being the
// optional group, with or without the ^), with the column or byte offset after
// it when asked; cat right-aligns it before a tab, so the spaces in front
// change with its width and become \s*, and after a ^ it is the number whatever
// follows; git blame ends each line's note with it ("1668)"); rg
// --json writes "line_number":1668; cut -f1 after any of them leaves the
// number alone on its line. blame's --porcelain and diff's hunk headers put
// their numbers on a line of their own, not the flagged text's. The match is
// left as it is when it holds no number where the check puts one.
const NUMBER_SHAPES = {
  bare: { at: /^(\^?(?:\\s[*+?]?| )*)\d+((?:\\s[*+?]?| )*\$?)$/, as: (m, before, after) => before + '[0-9]+' + after },
  column: { at: /^(\^?)((?:[^:\\]|\\.)+:)?\d+:\d+:/, as: (m, caret, prefix) => caret + (prefix || '') + '[0-9]+:[0-9]+:' },
  search: { at: /^(\^?)((?:[^:\\]|\\.)+:)?\d+([:-])/, as: (m, caret, prefix, sep) => caret + (prefix || '') + '[0-9]+' + sep },
  cat: { at: /^(?:(\^)|(?=(?:(?: |\\s|\[ \])(?:[*+?]|\{\d+(?:,\d*)?\})?)*\d+(?:\\t|\t|\\s)))((?:(?: |\\s|\[ \])(?:[*+?]|\{\d+(?:,\d*)?\})?)*)\d+/,
    as: (m, caret, spaces) => (caret || '') + (caret || spaces ? '\\s*' : '') + '[0-9]+' },
  blame: { at: /(^|[ \t]|\\[st](?:[*+?]|\{\d+(?:,\d*)?\})?)\d+(?=\\\))/, as: (m, before) => before + '[0-9]+' },
  json: { at: /("line_number":)\d+/, as: (m, key) => key + '[0-9]+' },
};
// A command's numbers count only when they reach the check's output, with no
// wc and no counting search after it in its pipe. The shapes go first, then
// the lines the finding cites wherever else the match holds them.
function withoutLineNumber(pattern, check, cited) {
  const cmds = commandsOf(check);
  if (!cmds) return pattern;
  const counts = (words) => { const t = toolOf(words); return t.tool === 'wc' || (SEARCHES.includes(t.tool) && printsNoLines(searchFlags(t.tool, t.args))); };
  const reaches = (i) => { for (let k = i + 1; k < cmds.length && cmds[k].from === k - 1; k++) if (counts(cmds[k].words)) return false; return true; };
  const shapes = cmds.map((c, i) => (reaches(i) ? numberShape(c.words) : null));
  const last = cmds[cmds.length - 1];
  const cut = last.words[0] === 'cut' && last.from >= 0 && shapes[last.from] !== null
    && last.words.some((a, j) => a === '-f1' || a === '--fields=1' || ((a === '-f' || a === '--fields') && last.words[j + 1] === '1'));
  const shape = (cut ? ['bare'] : []).concat(['column', 'search', 'cat', 'blame', 'json'].filter((s) => shapes.includes(s)))
    .map((s) => NUMBER_SHAPES[s]).find((s) => s.at.test(pattern));
  const shaped = shape ? pattern.replace(shape.at, shape.as) : pattern;
  return cited.length && shapes.some((s) => s !== null) ? withoutCitedLine(shaped, cited) : shaped;
}
// The lines a finding cites: its line, or each line of a range (12-15) up to
// 50 lines long, else the range's two ends.
function citedNumbers(line) {
  const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(typeof line === 'number' || typeof line === 'string' ? String(line).trim() : '');
  if (!m || Number(m[1]) < 1) return [];
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  if (to < from || to - from > 50) return [String(from), String(to)];
  return Array.from({ length: to - from + 1 }, (_, k) => String(from + k));
}
// A match with each cited line, where it stands as a number of its own, turned
// into any number: not inside a longer number or a word (v12, 12px), a
// character class, a {12} count or an escape (\x12). Run only when the check
// prints line numbers, where a number equal to the cited line is that line's
// in whatever layout the receipt wrote it (git grep's HEAD:src/a.js:12:, a
// number cut out alone); one in the text by coincidence only widens the
// noMatch, which can make a fix read NOT FIXED, never FIXED.
const REGEX_PARTS = /\\(?:x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|c[A-Za-z]|\d+|[\s\S])|\[\^?(?:\\[\s\S]|[^\]\\])*\]|\{\d+(?:,\d*)?\}|\d+|[\s\S]/g;
function withoutCitedLine(pattern, cited) {
  const parts = pattern.match(REGEX_PARTS) || [];
  const word = (p) => p !== undefined && /^[A-Za-z_]$/.test(p);
  return parts.map((p, i) => (cited.includes(p) && !word(parts[i - 1]) && !word(parts[i + 1]) ? '[0-9]+' : p)).join('');
}

// sed's words as sedRule in run-checks.js reads them: -e or --expression
// scripts and the -n, -E and -r flags, alone or clustered, anywhere; the other
// words, and every word after --, are the script when no -e gave one, then the
// files.
function sedWords(args) {
  const scripts = [];
  const rest = [];
  let quiet = false;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { i++; break; }
    if (a === '-e' || a === '--expression') scripts.push(String(args[++i] || ''));
    else if (a.startsWith('--expression=')) scripts.push(a.slice('--expression='.length));
    else if (a === '--quiet' || a === '--silent') quiet = true;
    else if (/^-[A-Za-z]+$/.test(a)) quiet = quiet || a.includes('n');
    else rest.push(a);
  }
  rest.push(...args.slice(i));
  if (scripts.length === 0 && rest.length > 0) scripts.push(rest.shift());
  return { quiet, scripts, files: rest };
}
// head's or tail's files: the words that are no option, no count and no
// option's value (-n 12, -qn 12, -c 100, --lines 12, -12, -n12, --lines=12).
function headTailFiles(args) {
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { files.push(...args.slice(i + 1)); break; }
    if (a === '--lines' || a === '--bytes' || /^-[A-Za-z]*[nc]$/.test(a)) i++;
    else if (!a.startsWith('-')) files.push(a);
  }
  return files;
}
// Whether a command picks lines by their number, and if so whether it names a
// file of its own; null when it does not pick. Quiet sed (-n anywhere, --quiet
// or --silent) picks when a print's address, on either side of the comma, is a
// number or $ ('226p', '1778,1782p', '/re/,12p', '$p'), in any script of a ;
// list or any -e; without -n it prints every line. head and tail pick by
// position even with no count. awk testing NR or FNR against a number picks
// too, whatever it reads (the checks runner refuses awk itself).
function picksByNumber(words) {
  const [cmd, ...args] = words;
  if (cmd === 'head' || cmd === 'tail') return { ownFile: headTailFiles(args).length > 0 };
  if (cmd === 'awk') return /\bF?NR\s*(?:==|<=|>=|<|>|!=)\s*\d/.test(args.join(' ')) ? { ownFile: true } : null;
  if (cmd !== 'sed') return null;
  const sed = sedWords(args);
  const numbered = sed.scripts.some((s) => !/^s[\/|#,]/.test(s)
    && s.split(';').some((p) => /^(?:\d+|\$)(?:,|p$)|,(?:\d+|\$)p$/.test(p.trim())));
  return sed.quiet && numbered ? { ownFile: sed.files.length > 0 } : null;
}
// git blame or git log with an -L range that starts at a line number (-L 12,15
// or -L12,+4, quoted or not), as against one that starts at a pattern or a
// function name (-L '/login/,+3', -L :login:src/a.js).
function rangeByNumber(words) {
  const git = gitSubcommand(words);
  if (!git || (git.sub !== 'blame' && git.sub !== 'log')) return false;
  return git.args.some((a, j) => /^,?\d/.test(a === '-L' ? String(git.args[j + 1] || '') : a.startsWith('-L') ? a.slice(2) : ''));
}
// A check that reads a file by line number: any of its commands, after |, &&,
// ; or ||, picks lines by number from a file of its own or from a whole file
// piped into it (cat -n src/a.js | sed -n '40,45p'), or reads a numbered -L
// range. A whole file comes from cat with a file of its own or fed one whole,
// git show or cat-file of one revision's file (HEAD:src/a.js), or git blame
// with no -L. No recheck built from such a check can follow the text when an
// edit moves it (issue #283), so the mechanical path refuses it, as it does a
// check the runner's reader refuses.
function readsLinesByNumber(check) {
  if (!String(check || '').trim()) return false;
  const cmds = commandsOf(check);
  if (!cmds) return true;
  const wholeFile = (i) => {
    const w = cmds[i].words;
    if (w[0] === 'cat') return w.slice(1).some((a) => !a.startsWith('-')) || (cmds[i].from >= 0 && wholeFile(cmds[i].from));
    const git = gitSubcommand(w);
    if (!git) return false;
    if (git.sub === 'show' || git.sub === 'cat-file') return git.args.some((a) => !a.startsWith('-') && a.includes(':'));
    return git.sub === 'blame' && !git.args.some((a) => a.startsWith('-L'));
  };
  return cmds.some((c) => {
    if (rangeByNumber(c.words)) return true;
    const pick = picksByNumber(c.words);
    return pick !== null && (pick.ownFile || (c.from >= 0 && wholeFile(c.from)));
  });
}

// How many lines of a saved output a pattern finds, one line at a time.
function linesFound(text, pattern) {
  let re;
  try { re = new RegExp(pattern); } catch (e) { return 0; }
  return String(text).split(/\r?\n/).filter((l) => re.test(l)).length;
}

function emptyLedger() { return { calls: 0, findings: {}, checkpoints: [], lastGreen: null }; }
// Outside --verify the ledger must already exist (mustExist): a mistyped path
// would otherwise start a second ledger with no green checkpoint in it.
function readLedger(file, mustExist) {
  if (!fs.existsSync(file)) {
    if (mustExist) throw badInput('not_found', null, file + ' does not exist; --verify writes the ledger, so run the mode first or check the path');
    return emptyLedger();
  }
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw badInput('bad_ledger', null, file + ' is not JSON: ' + e.message); }
  if (!parsed || typeof parsed !== 'object' || !parsed.findings || typeof parsed.findings !== 'object') throw badInput('bad_ledger', null, file + ' does not hold a ledger');
  return Object.assign(emptyLedger(), parsed);
}
function writeLedger(file, ledger) { fs.writeFileSync(file, JSON.stringify(ledger, null, 2) + '\n'); }
// The latest verdict a finding got in its current round, or null.
function latestVerdict(f) {
  const inRound = (f.verdicts || []).filter((v) => v.round === f.round);
  return inRound.length ? inRound[inRound.length - 1].verdict : null;
}

// Whether the record step left this finding's fix to one fresh verifier and that
// call has not run yet: the round's latest verdict says so, and the call that runs
// sets `judged` to the round, so each round has at most one.
function judgeOpen(f) {
  const inRound = (f.verdicts || []).filter((v) => v.round === f.round);
  const latest = inRound[inRound.length - 1];
  return Boolean(latest && latest.judge) && f.judged !== f.round;
}

// The scope session-init.js --scope saved: the starting snapshot, the pinned
// end, and the untracked files as they stood, with their line counts.
function readScope(file) {
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw badInput('not_found', null, file + ' could not be read as JSON: ' + e.message); }
  const u = parsed && parsed.uncommitted && typeof parsed.uncommitted === 'object' ? parsed.uncommitted : {};
  const untracked = u.untracked && Array.isArray(u.untracked.files) ? u.untracked.files.filter((f) => f && typeof f.path === 'string') : [];
  const baseline = typeof u.baseline === 'string' && /^[0-9a-f]{7,40}$/.test(u.baseline) ? u.baseline : null;
  const end = parsed && parsed.range && typeof parsed.range.end === 'string' && parsed.range.end !== '' ? parsed.range.end : null;
  // When the review started (#302 item 2): session-init stamps every scope it
  // writes with generatedAt, and a file git ignores counts as part of the fixes
  // only when it changed after that. No stamp, no start time: none counts.
  const started = parsed && typeof parsed.generatedAt === 'string' ? Date.parse(parsed.generatedAt) : NaN;
  return { baseline, end, untracked, startedAt: Number.isFinite(started) ? started : null };
}

// An untracked file now, counted the way session-init counts one for the
// scope's starting list (one line per newline, plus an unterminated last line;
// a NUL in the first 8000 bytes means binary), so the two counts compare.
function countedFile(root, rel) {
  const abs = path.join(root, rel);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { return { path: rel, added: null, binary: false, content: null }; }
  if (st.isSymbolicLink()) return { path: rel, added: 1, binary: false, content: null };
  if (!st.isFile()) return { path: rel, added: null, binary: false, content: null };
  const buf = fs.readFileSync(abs);
  if (buf.subarray(0, 8000).includes(0)) return { path: rel, added: null, binary: true, content: null };
  const text = buf.toString('utf8');
  return { path: rel, added: lineCount(text), binary: false, content: text };
}
// What git lists as untracked now: ignored files never appear, and the mode's
// own output folder is left out, because its shards and records are never
// evidence of a fix.
function untrackedNow(root, outDir) {
  const r = git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (r.status !== 0) throw badInput('git', null, 'git ls-files failed in ' + root + '; is it a git repository?');
  const outRel = path.relative(root, path.resolve(outDir)).split(path.sep).join('/');
  const inside = outRel !== '' && !outRel.startsWith('..') && !path.isAbsolute(outRel);
  const files = [];
  for (const rel of r.stdout.split('\0')) {
    if (rel === '') continue;
    if (inside && (rel === outRel || rel.startsWith(outRel + '/'))) continue;
    files.push(countedFile(root, rel));
  }
  return files;
}
// The tripwire's never-push names (.claude/scripts/pre-push-check.js), copied
// because that script runs when it is required; scripts/test-merge-findings.js
// holds this copy to the tripwire's source text. A file under one of these
// names may hold secrets, so the verify mode never copies it into a shard.
const NEVER_PUSH_PATHS = ['.claude/settings.local.json'];
const NEVER_PUSH_BASENAMES = [
  '.env', '.env.local',
  'correction-ledger.jsonl', 'correction-heartbeat.jsonl',
  'correction-rollup.json', 'correction-axial-map.json',
  'correction-fixes.jsonl', 'correction-backfill.jsonl',
  'correction-rows.json', 'correction-backfill-rows.json',
  '.netrc', '_netrc',
];
// The files git ignores that the judgment findings cite (#302 item 2). git diff
// and the untracked list never show such a file, so a fix to one (the plan
// file, in the v8.0.19 practice run) reached no verifier and the mode refused
// it with empty_diff. Each cited path is judged in this order:
//   - a path whose text leaves the project is never read, and is listed;
//   - a missing file, and one git does not ignore, adds no entry: the diff or
//     the untracked list already shows a tracked or untracked file;
//   - a link is never followed; a file whose real location leaves the project,
//     a file in the mode's own output folder, a never-push name and a binary
//     are never read into a shard; each is listed with its reason;
//   - a file not changed since the review started (the scope's generatedAt),
//     or with no start time to compare, is listed too, and never counts as a fix.
// What is left is shown whole, since its starting content was never captured.
// Returns null when no cited path is ignored or outside the project, so a call
// that cites none writes exactly what it wrote before.
function ignoredCited(root, outDir, ids, byId, startedAt) {
  const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);
  const rootAbs = path.resolve(root);
  const rootReal = fs.realpathSync(rootAbs);
  let outReal = path.resolve(outDir);
  try { outReal = fs.realpathSync(outReal); } catch (e) { /* not made yet: its own path */ }
  const citedBy = new Map();
  for (const id of ids) {
    const m = byId.get(id);
    const rel = m && m.file && typeof m.file.relPath === 'string' ? m.file.relPath.trim() : '';
    if (!rel) continue;
    if (!citedBy.has(rel)) citedBy.set(rel, []);
    citedBy.get(rel).push(id);
  }
  const shown = [];
  const notShown = [];
  for (const [rel, citing] of citedBy) {
    const abs = path.resolve(rootAbs, rel);
    if (!inside(abs, rootAbs)) { notShown.push({ path: rel, why: 'outside the project, never read' }); continue; }
    let st;
    try { st = fs.lstatSync(abs); } catch (e) { continue; }
    if (git(rootAbs, ['check-ignore', '-q', '--', path.relative(rootAbs, abs)]).status !== 0) continue;
    if (st.isSymbolicLink()) { notShown.push({ path: rel, why: 'a link, never followed' }); continue; }
    if (!st.isFile()) continue;
    let real;
    try { real = fs.realpathSync(abs); } catch (e) { continue; }
    if (!inside(real, rootReal)) { notShown.push({ path: rel, why: 'outside the project, never read' }); continue; }
    if (inside(real, outReal)) { notShown.push({ path: rel, why: "in the verify mode's own output folder" }); continue; }
    const relReal = path.relative(rootReal, real).split(path.sep).join('/');
    if (NEVER_PUSH_PATHS.includes(relReal) || NEVER_PUSH_BASENAMES.includes(path.basename(real))) { notShown.push({ path: rel, why: 'a never-push file, which may hold secrets' }); continue; }
    const buf = fs.readFileSync(real);
    if (buf.subarray(0, 8000).includes(0)) { notShown.push({ path: rel, why: 'binary' }); continue; }
    if (startedAt === null) { notShown.push({ path: rel, why: 'the scope has no review start time to compare with' }); continue; }
    if (st.mtimeMs <= startedAt) { notShown.push({ path: rel, why: 'not changed since the review started' }); continue; }
    shown.push({ path: rel, ids: citing, content: buf.toString('utf8') });
  }
  return shown.length || notShown.length ? { shown, notShown } : null;
}
function fixesDiff(root, sha) {
  const r = git(root, ['diff', '--no-color', '--no-ext-diff', sha]);
  if (r.status !== 0) throw badInput('git', null, 'git diff ' + sha + ' failed in ' + root + '; is it a commit this repository has?');
  return r.stdout;
}

// Everything --verify writes, built before anything is written: a bad input
// stops the run with nothing on disk and the ledger untouched.
function buildVerify(parsed, scope, opts) {
  const merged = mergeFindings(parsed.findings);
  const indexOf = new Map(parsed.findings.map((f, i) => [f, i]));
  const stems = receiptStems(parsed.findings);
  const ids = merged.map((m) => m.id);
  const byId = new Map(merged.map((m) => [m.id, m]));
  const lists = { mechanical: opts.mechanical || [], judgment: opts.judgment || [], browser: opts.browser || [] };
  const pathOf = {};
  for (const kind of ['mechanical', 'judgment', 'browser']) {
    for (const id of lists[kind]) {
      if (!ids.includes(id)) throw badInput('usage', null, '--' + kind + ' names ' + id + ', which the merge did not produce (R1 to R' + ids.length + ')');
      if (pathOf[id]) throw badInput('usage', null, id + ' is named under both --' + pathOf[id] + ' and --' + kind + '; a finding takes one path');
      pathOf[id] = kind;
    }
  }
  const named = Object.keys(pathOf).sort(byNumber);
  if (!named.length) throw badInput('usage', null, 'name at least one ID under --mechanical, --judgment or --browser');
  // The owner's extra try (issue #294) says how many rounds a finding may have,
  // never how its fix is verified, so each ID it names takes a path flag too.
  const ownerTry = Array.from(new Set(opts.ownerTry || [])).sort(byNumber);
  const pathless = ownerTry.filter((id) => !pathOf[id]);
  if (pathless.length) throw badInput('usage', null, '--owner-try names ' + pathless.join(', ') + ', which no path flag names in this call: name ' + (pathless.length === 1 ? 'it' : 'them') + ' under --mechanical, --judgment or --browser too');
  // A receipt that reads lines by number gives no recheck that follows its
  // text (issue #283): the mechanical path refuses the finding before anything
  // is written, and the error carries its IDs, which verifyMain turns into the
  // same call with them under --judgment, where a verifier reads the diff.
  const addressedBy = (id) => byId.get(id).sources.find((src) => src.receipt && readsLinesByNumber(src.receipt.check));
  const addressed = lists.mechanical.filter((id) => addressedBy(id)).sort(byNumber);
  if (addressed.length) {
    const one = addressed.length === 1;
    const e = badInput('line_addressed', null, addressed.join(', ') + (one ? ' has a receipt that reads' : ' have receipts that read') + ' lines by their number (' + addressedBy(addressed[0]).receipt.check + '), so a recheck built from ' + (one ? 'it' : 'them') + ' cannot follow the text when an edit above moves it: name ' + (one ? 'it' : 'them') + ' under --judgment instead, as retry does; nothing was written');
    e.ids = addressed;
    throw e;
  }

  const ledgerFile = path.join(opts.out, 'ledger.json');
  const ledger = readLedger(ledgerFile);
  // A ledger entry follows its finding's key, not its position: a line appended
  // without the `followup` mark sorts into the merge and shifts every ID after it,
  // so each entry moves to the ID its key holds now.
  // An entry whose key the merge no longer has is kept under `retired`, so no
  // record is lost; an entry from before keys were recorded stays where it is.
  const keyOf = new Map(merged.map((m) => [m.id, m.key]));
  const idOf = new Map(merged.map((m) => [m.key, m.id]));
  const renumbered = {};
  const kept = {};
  const retired = ledger.retired || {};
  for (const id of Object.keys(ledger.findings)) {
    const f = ledger.findings[id];
    let to = id;
    if (f.key) {
      if (idOf.has(f.key)) to = idOf.get(f.key);
      else { retired[f.key] = f; continue; }
    } else if (keyOf.has(id)) f.key = keyOf.get(id);
    if (kept[to]) throw badInput('bad_ledger', null, 'two ledger entries map to ' + to + '; the ledger at ' + ledgerFile + ' does not fit this findings file');
    kept[to] = f;
    if (to !== id) renumbered[id] = to;
  }
  ledger.findings = kept;
  if (Object.keys(retired).length) ledger.retired = retired;
  // Issue 334: a finding the owner settled opens no further round (M5), with
  // --owner-try or without, and no fresh verifier judges it again. The entry
  // moved with its finding above, so the IDs checked are this call's.
  const settledNamed = named.filter((id) => ledger.findings[id] && ledger.findings[id].settled);
  if (settledNamed.length) {
    const said = settledNamed.map((id) => id + ' was settled by the owner at round ' + ledger.findings[id].settled.round).join('; ');
    const e = badInput('settled', null, said + ', so no further round opens for ' + (settledNamed.length === 1 ? 'it' : 'them') + ' (M5): leave ' + settledNamed.join(', ') + ' out of this call; nothing was written');
    e.ids = settledNamed;
    throw e;
  }
  // The call the record step prints when a recheck could not settle a fix: a fresh
  // verifier on that same fix. It spends no fix round, so M5's two stand in either
  // round, and it runs once (judgeOpen).
  const judgingAgain = new Set(lists.judgment.filter((id) => ledger.findings[id] && judgeOpen(ledger.findings[id])));
  // M5's bound, and the one way past it (issue #294): a finding at the bound whose
  // latest verdict is NOT FIXED gets one more round when the owner says so, named
  // under --owner-try. The try is marked on the finding, so it opens once: a marked
  // finding is refused whenever a call would open a round for it, with the flag or
  // without. A call that opens no round (the fresh verifier call above) is no try:
  // there the flag changes nothing on a marked finding, and is refused on an
  // unmarked one, whose round is not decided yet.
  const markedTry = (id) => Boolean(ledger.findings[id] && ledger.findings[id].ownerTry);
  const failedAtBound = (id) => { const f = ledger.findings[id]; return Boolean(f) && f.round === MAX_ROUNDS && !judgingAgain.has(id) && latestVerdict(f) === 'NOT FIXED'; };
  const early = ownerTry.filter((id) => !markedTry(id) && !failedAtBound(id));
  if (early.length) {
    const where = (id) => { const f = ledger.findings[id]; return id + ' is at round ' + (f ? f.round : 0) + ' of ' + MAX_ROUNDS + (f && latestVerdict(f) ? ', ' + latestVerdict(f) : ''); };
    const e = badInput('owner_try_early', null, early.map(where).join('; ') + ': the owner\'s extra try opens only for a finding whose ' + MAX_ROUNDS + ' rounds both read NOT FIXED, so leave --owner-try out of this call; nothing was written');
    e.ids = early;
    throw e;
  }
  const opening = new Set(ownerTry.filter((id) => !markedTry(id)));
  const exhausted = named.filter((id) => ledger.findings[id] && ledger.findings[id].round >= MAX_ROUNDS && !judgingAgain.has(id) && !opening.has(id));
  if (exhausted.length) {
    const said = [];
    const plain = exhausted.filter((id) => !markedTry(id));
    const used = exhausted.filter(markedTry);
    if (plain.length) said.push(plain.join(', ') + ' already had ' + MAX_ROUNDS + ' rounds (M5)');
    if (used.length) said.push(used.join(', ') + ' already had the owner\'s one extra try after ' + MAX_ROUNDS + ' rounds (M5)');
    const e = badInput('rounds_exhausted', null, said.join('; ') + ': revert to the last green checkpoint' + (ledger.lastGreen ? ', ' + ledger.lastGreen + ',' : ' (none recorded)') + ' and page; nothing was written');
    e.ids = exhausted;
    e.lastGreen = ledger.lastGreen;
    throw e;
  }
  const call = ledger.calls + 1;
  const roundOf = (id) => (ledger.findings[id] ? ledger.findings[id].round : 0) + (judgingAgain.has(id) ? 0 : 1);

  // Recheck rows: one per source receipt, the id the page's receipt slot reads.
  const rechecks = [];
  const needsExpect = [];
  const recheckRows = {};
  const keptRows = {};
  for (const id of lists.mechanical.slice().sort(byNumber)) {
    const m = byId.get(id);
    const rows = [];
    const kept = [];
    let anySaved = false;
    let firstFile = null;
    for (const src of m.sources) {
      const i = indexOf.get(src);
      const stem = stems[i];
      if (/[\\/]|^\.\.?$/.test(stem)) throw badInput('missing_receipt', parsed.lines[i], 'line ' + parsed.lines[i] + ': specialist ' + JSON.stringify(src.specialist) + ' cannot name a receipt file');
      if (!src.receipt || typeof src.receipt.check !== 'string' || src.receipt.check.trim() === '') continue;
      const saved = path.join(opts.receipts, stem + '.txt');
      if (firstFile === null) firstFile = saved;
      if (fs.existsSync(saved)) anySaved = true;
      let expect = invertExpect(src.receipt.expect, src.receipt.check, src.file && typeof src.file === 'object' ? src.file.line : undefined);
      // A line number dropped from a pattern the first run printed on more than
      // one line: the noMatch passes only once every one of those lines is gone,
      // so a fix of the flagged one would still read NOT FIXED, and the runner
      // writes this row's expect instead (issue #283).
      if (expect !== PLACEHOLDER_EXPECT && typeof expect.noMatch === 'string' && expect.noMatch !== src.receipt.expect.match
        && fs.existsSync(saved) && linesFound(fs.readFileSync(saved, 'utf8'), expect.noMatch) > 1) expect = PLACEHOLDER_EXPECT;
      const row = { id: stem + '-recheck-r' + roundOf(id), check: src.receipt.check, expect };
      rows.push(row);
      kept.push(Object.assign({ saved }, row));
    }
    if (!rows.length) throw badInput('usage', null, id + ' is named under --mechanical but carries no receipt check to run again');
    if (!anySaved) throw badInput('missing_receipt', null, 'no saved tier 1 output for ' + id + ' at ' + firstFile + '; a finding whose check never ran cannot be rechecked');
    if (rows.some((r) => r.expect === PLACEHOLDER_EXPECT)) needsExpect.push(id);
    for (const r of rows) rechecks.push(r);
    recheckRows[id] = rows.map((r) => r.id);
    keptRows[id] = kept;
  }

  // Verifier shards: the finding bytes, then the diff of the fixes and the
  // untracked files, once per shard.
  const files = [];
  let diffFrom = null;
  let untracked = null;
  let ignored = null;
  const judgment = lists.judgment.slice().sort(byNumber);
  if (judgment.length) {
    if (scope.baseline) diffFrom = { kind: 'baseline', sha: scope.baseline };
    else if (scope.end) diffFrom = { kind: 'end', sha: scope.end };
    else if (opts.end) diffFrom = { kind: 'end', sha: opts.end };
    else throw badInput('usage', null, 'the scope has neither uncommitted.baseline nor range.end, so pass --end <sha>: the HEAD you noted before the first fix');
    const diff = fixesDiff(opts.root, diffFrom.sha);
    const now = untrackedNow(opts.root, opts.out);
    const startList = new Map(scope.untracked.map((f) => [f.path, f]));
    const fresh = now.filter((f) => !startList.has(f.path));
    const known = now.filter((f) => startList.has(f.path));
    const changed = known.filter((f) => !f.binary && f.content !== null && startList.get(f.path).added !== f.added);
    const unchanged = known.filter((f) => !changed.includes(f));
    const binaries = now.filter((f) => f.binary);
    untracked = { new: fresh.map((f) => f.path), changed: changed.map((f) => f.path), unchanged: unchanged.map((f) => f.path), binary: binaries.map((f) => f.path) };
    const cited = ignoredCited(opts.root, opts.out, judgment, byId, scope.startedAt);
    const ignoredShown = cited ? cited.shown : [];
    if (cited) ignored = { shown: ignoredShown.map((f) => f.path), notShown: cited.notShown };
    if (diff.trim() === '' && fresh.length === 0 && changed.length === 0 && ignoredShown.length === 0) {
      const e = badInput('empty_diff', null, 'nothing after the starting point (' + diffFrom.kind + ' ' + diffFrom.sha + ') changed in the tree, so there is no fix to verify; check that the fix landed in this repository, and that the snapshot was not taken after it');
      e.from = diffFrom;
      throw e;
    }
    const trailer = [];
    trailer.push('===== diff of the fixes (git diff ' + diffFrom.sha + ', ' + (diffFrom.kind === 'baseline' ? 'the review\'s starting snapshot of the tree, uncommitted work included' : 'the pinned end of the reviewed range') + ') =====');
    trailer.push(diff.endsWith('\n') ? diff.slice(0, -1) : diff);
    trailer.push('===== end diff of the fixes =====');
    for (const f of fresh) {
      if (f.binary || f.content === null) continue;
      trailer.push('===== new untracked file: ' + f.path + ' (not in the scope\'s starting list, so it came with the fixes) =====');
      trailer.push(f.content.endsWith('\n') ? f.content.slice(0, -1) : f.content);
      trailer.push('===== end new untracked file: ' + f.path + ' =====');
    }
    for (const f of changed) {
      trailer.push('===== untracked file changed since the review started: ' + f.path + ' (line count ' + startList.get(f.path).added + ' -> ' + f.added + '; its starting content was not captured, so judge it whole) =====');
      trailer.push(f.content.endsWith('\n') ? f.content.slice(0, -1) : f.content);
      trailer.push('===== end untracked file: ' + f.path + ' =====');
    }
    for (const f of ignoredShown) {
      trailer.push('===== file git ignores, cited by ' + f.ids.join(', ') + ': ' + f.path + ' (changed since the review started; git does not track it, so its starting content was not captured: judge it whole) =====');
      trailer.push(f.content.endsWith('\n') ? f.content.slice(0, -1) : f.content);
      trailer.push('===== end ignored file: ' + f.path + ' =====');
    }
    trailer.push('Untracked when the review started, line count unchanged, not shown: ' + (unchanged.length ? unchanged.map((f) => f.path).join(', ') : 'none') + '.');
    trailer.push('Binary untracked files, not shown: ' + (binaries.length ? binaries.map((f) => f.path).join(', ') : 'none') + '.');
    if (cited && cited.notShown.length) trailer.push('Files git ignores that a finding cites, not shown: ' + cited.notShown.map((x) => x.path + ' (' + x.why + ')').join(', ') + '.');
    const section = (m) => {
      const parts = ['===== ' + m.id + ' (round ' + roundOf(m.id) + ') ====='];
      for (const src of m.sources) {
        const i = indexOf.get(src);
        parts.push('Finding (' + stems[i] + ', as its finder wrote it):', parsed.texts[i]);
      }
      const cited = m.file && typeof m.file.relPath === 'string' && m.file.relPath.trim() !== '' ? m.file.relPath + (m.file.line !== undefined && m.file.line !== null && m.file.line !== '' ? ':' + m.file.line : '') : 'no file cited';
      parts.push('File: ' + cited);
      parts.push('===== end ' + m.id + ' =====');
      return parts.join('\n');
    };
    const count = Math.ceil(judgment.length / SHARD_SIZE);
    for (let k = 0; k < count; k++) {
      const group = judgment.slice(k * SHARD_SIZE, (k + 1) * SHARD_SIZE);
      const header = 'M3 verify shard: call ' + call + ', shard ' + (k + 1) + ' of ' + count + ', ids ' + group.join(' ');
      const preface = [
        'You are an M3 fix verifier: a fresh context that did not write the fixes. The instruction, quoted from M3:',
        '"' + M3_INSTRUCTION + '"',
        '',
        'Each finding below is the line its finder wrote, copied byte for byte by merge-findings.js --verify, with its file:line and its round. The diff of the fixes follows the findings, then the untracked files M3\'s rule puts beside it.',
      ].join('\n');
      files.push({ kind: 'shard', name: 'verify-' + call + '-' + (k + 1) + '.txt', ids: group, text: [header, '', preface, ''].concat(group.map((id) => section(byId.get(id)))).concat(['', trailer.join('\n')]).join('\n') + '\n' });
    }
  }
  if (rechecks.length) files.unshift({ kind: 'recheck', name: 'recheck-' + call + '.json', ids: Object.keys(recheckRows).sort(byNumber), text: JSON.stringify(rechecks, null, 2) + '\n' });

  // The ledger after this call, written last.
  ledger.calls = call;
  const rounds = {};
  for (const id of named) {
    const f = ledger.findings[id] || (ledger.findings[id] = { key: keyOf.get(id), path: pathOf[id], round: 0, verdicts: [], rechecks: {} });
    f.key = keyOf.get(id);
    f.path = pathOf[id];
    if (judgingAgain.has(id)) f.judged = f.round; else f.round += 1;
    // The owner's try, marked where it opened: its round and this call's number.
    if (opening.has(id)) f.ownerTry = { round: f.round, call };
    if (!f.rechecks) f.rechecks = {};
    if (recheckRows[id]) {
      f.rechecks[String(f.round)] = recheckRows[id];
      // The row as written here. The recheck file is the runner's to run and can be
      // edited; this copy is what --verdicts --recheck holds the results to.
      if (!f.kept) f.kept = {};
      f.kept[String(f.round)] = keptRows[id];
    }
    rounds[id] = f.round;
  }
  return { call, files, ledger, ledgerFile, needsExpect, browser: lists.browser.slice().sort(byNumber), ownerTry: Array.from(opening).sort(byNumber), diffFrom, untracked, ignored, rounds, renumbered };
}

// The script's own path and its sibling the checks runner, as the printed `next`
// commands name them (issue #272): relative to the working directory when the
// script sits under it (this repository, a copy-install), absolute otherwise
// (the plugin, whose scripts live under the user's home). Node resolves
// process.argv[1] to an absolute path whatever the runner typed.
function selfPath() {
  const abs = path.resolve(process.argv[1]);
  const rel = path.relative(process.cwd(), abs);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs;
}
function besideSelf(name) { return path.join(path.dirname(selfPath()), name); }
// A path in a printed command is quoted when the shell would split or expand
// it (a space, a quote, a `$`), so the runner pastes the line as it is; a
// plain path stays bare, so the common case reads the way the rule shows it.
function shellWord(p) {
  const s = String(p);
  return /^[A-Za-z0-9_@%+=:,.\/-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'";
}

// What consumes each file --verify wrote, in the order the runner runs it (issue
// #272), so a rule can say "run what it prints" instead of restating the calls:
// a `write` entry names the rows whose expect the runner fills first (needsExpect);
// a `run` entry is one Bash call, with `record` the call that lands its result in
// the ledger; a `dispatch` entry is one Agent call, its return saved where `save`
// says before its `record`; the last `run` is the checkpoint record after the
// checkpoint commit (M4). --root is carried onto the checkpoint call when the
// runner gave one, since that call reads HEAD there.
function verifyNext(built, opts) {
  const self = shellWord(selfPath());
  const runner = shellWord(besideSelf('run-checks.js'));
  const ledgerWord = shellWord(built.ledgerFile);
  const next = [];
  const recheck = built.files.find((f) => f.kind === 'recheck');
  if (recheck) {
    const file = path.join(opts.out, recheck.name);
    if (built.needsExpect.length) next.push({ do: 'write', ids: built.needsExpect, file, what: 'the expect each listed row must now satisfy, in place of its placeholder' });
    next.push({ do: 'run', command: 'node ' + runner + ' --checks ' + shellWord(file) + ' --out ' + shellWord(opts.out), record: 'node ' + self + ' --verdicts --ledger ' + ledgerWord + ' --recheck ' + shellWord(path.join(opts.out, 'results.json')) });
  }
  for (const f of built.files.filter((x) => x.kind === 'shard')) {
    const file = path.join(opts.out, f.name);
    const save = path.join(opts.out, f.name.replace(/\.txt$/, '') + '-return.txt');
    next.push({ do: 'dispatch', agent: 'fix-verifier', file, ids: f.ids, prompt: 'Your findings, M3\'s instruction and the diff of the fixes are in ' + file + '; read it in full and follow it exactly.', save, record: 'node ' + self + ' --verdicts ' + shellWord(file) + ' ' + shellWord(save) + ' --ledger ' + ledgerWord });
  }
  // A browser finding's check was written by the runner before the fix (M3),
  // so the mode cannot run it; the entry names the re-run, where its output
  // goes, and the record that lands the verdict.
  for (const id of built.browser) {
    const save = path.join(opts.out, 'browser-' + built.call + '-' + id + '-return.txt');
    next.push({ do: 'browser', ids: [id], what: 'run the browse.js check written before the fix for ' + id + ' again and save its output, with "' + id + ': FIXED" or "' + id + ': NOT FIXED" as the first line, to ' + save, save, record: 'node ' + self + ' --verdicts --tier verify --ids ' + id + ' ' + shellWord(save) + ' --ledger ' + ledgerWord + ' --call ' + built.call });
  }
  next.push({ do: 'run', after: 'the checkpoint commit', command: 'node ' + self + ' --checkpoint --ledger ' + ledgerWord + (opts.rootGiven ? ' --root ' + shellWord(opts.root) : '') });
  return next;
}

// The same --verify call with the given IDs moved from --mechanical to
// --judgment, printed as `retry` with a line_addressed refusal so the runner
// runs it the way it runs the mode's next list (issue #283). That refusal wrote
// nothing, so an --owner-try the call carried is kept: its mark is not in the
// ledger yet. The record step's retry is built from the saved call, which keeps
// no --owner-try, because a fresh verifier call opens no round (issue #294).
function retryCommand(file, opts, ids) {
  const moved = new Set(ids);
  const mechanical = opts.mechanical.filter((id) => !moved.has(id));
  const words = ['node', shellWord(selfPath()), '--verify', shellWord(file), '--receipts', shellWord(opts.receipts), '--scope', shellWord(opts.scope), '--out', shellWord(opts.out)];
  if (mechanical.length) words.push('--mechanical', mechanical.join(','));
  words.push('--judgment', opts.judgment.concat(ids).sort(byNumber).join(','));
  if (opts.browser.length) words.push('--browser', opts.browser.join(','));
  if (opts.ownerTry && opts.ownerTry.length) words.push('--owner-try', opts.ownerTry.join(','));
  if (opts.end !== undefined) words.push('--end', opts.end);
  if (opts.rootGiven) words.push('--root', shellWord(opts.root));
  return words.join(' ');
}

// --verify <findings.jsonl or folder> --receipts <dir> --scope <scope.json> --out <dir> [--mechanical <ids>] [--judgment <ids>] [--browser <ids>] [--owner-try <ids>] [--end <sha>] [--root <dir>]
function verifyMain(argv, fail) {
  const usage = 'usage: node merge-findings.js --verify <findings.jsonl, or its folder> --receipts <receipts folder> --scope <scope.json> --out <folder> [--mechanical <R-ids>] [--judgment <R-ids>] [--browser <R-ids>] [--owner-try <R-ids>] [--end <sha>] [--root <dir>]; at least one of the three path flags, and --owner-try only for IDs one of them names';
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--receipts', '--scope', '--out', '--mechanical', '--judgment', '--browser', '--owner-try', '--end', '--root'].includes(a)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) fail('usage', null, usage);
      opts[a.slice(2)] = v;
      i++;
    } else if (a.startsWith('--')) fail('usage', null, usage);
    else positional.push(a);
  }
  if (positional.length !== 1 || !opts.receipts || !opts.scope || !opts.out) fail('usage', null, usage);
  for (const k of ['mechanical', 'judgment', 'browser']) {
    opts[k] = opts[k] === undefined ? [] : opts[k].split(',').map((s) => s.trim()).filter(Boolean);
    if (!opts[k].every((id) => /^R\d+$/.test(id))) fail('usage', null, '--' + k + ' takes R-ids, comma separated. ' + usage);
  }
  opts.ownerTry = opts['owner-try'] === undefined ? [] : opts['owner-try'].split(',').map((s) => s.trim()).filter(Boolean);
  if (!opts.ownerTry.every((id) => /^R\d+$/.test(id))) fail('usage', null, '--owner-try takes R-ids, comma separated. ' + usage);
  if (opts.end !== undefined && !/^[0-9a-f]{7,40}$/.test(opts.end)) fail('usage', null, '--end takes a commit id. ' + usage);
  opts.rootGiven = opts.root !== undefined;
  opts.root = opts.root || process.cwd();
  let file = positional[0];
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'findings.jsonl'); } catch (e) { /* the read below reports it */ }
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { fail('not_found', null, file + ' could not be read: ' + e.message); }
  let built;
  try {
    built = buildVerify(parseLines(text), readScope(opts.scope), opts);
  } catch (e) {
    const out = { error: e.error || 'bad_line' };
    if (e.line !== null && e.line !== undefined) out.line = e.line;
    if (e.ids) out.ids = e.ids;
    if (e.lastGreen !== undefined) out.lastGreen = e.lastGreen;
    if (e.from) out.from = e.from;
    out.reason = e.error === 'usage' ? e.message + '. ' + usage : e.message;
    if (e.error === 'line_addressed') out.retry = retryCommand(positional[0], opts, e.ids);
    process.stderr.write(JSON.stringify(out) + '\n');
    process.exit(1);
  }
  // Every file is checked before any is written: one that exists already is
  // evidence of an earlier run and is never replaced.
  for (const f of built.files) {
    if (fs.existsSync(path.join(opts.out, f.name))) fail('exists', null, path.join(opts.out, f.name) + ' already exists; it belongs to an earlier run, so give --out a fresh folder or keep this run\'s ledger beside it');
  }
  try { fs.mkdirSync(opts.out, { recursive: true }); } catch (e) { fail('not_found', null, opts.out + ' could not be made: ' + e.message); }
  for (const f of built.files) fs.writeFileSync(path.join(opts.out, f.name), f.text, { flag: 'wx' });
  // The call itself, so a recheck record can print the judgment retry.
  built.ledger.lastVerify = { file: positional[0], receipts: opts.receipts, scope: opts.scope, out: opts.out, end: opts.end, root: opts.root, rootGiven: opts.rootGiven };
  writeLedger(built.ledgerFile, built.ledger);
  const recheck = built.files.find((f) => f.kind === 'recheck');
  process.stdout.write(JSON.stringify({
    call: built.call,
    recheck: recheck ? { file: path.join(opts.out, recheck.name), ids: recheck.ids, rows: JSON.parse(recheck.text).length } : null,
    needsExpect: built.needsExpect,
    shards: built.files.filter((f) => f.kind === 'shard').map((f) => ({ file: path.join(opts.out, f.name), ids: f.ids })),
    browser: built.browser,
    ownerTry: built.ownerTry,
    diffFrom: built.diffFrom,
    untracked: built.untracked,
    // Only when a judgment finding cites a file git ignores (#302 item 2), so a
    // call that cites none prints exactly what it printed before.
    ...(built.ignored ? { ignored: built.ignored } : {}),
    ledger: { file: built.ledgerFile, rounds: built.rounds },
    renumbered: built.renumbered,
    next: verifyNext(built, opts),
  }) + '\n');
}

// The recheck file beside the ledger that holds a row of one of the given
// findings' current round: the newest call's file first, since a finding is
// listed as unverified by the record of the run that just read it (issue #272).
function recheckFileFor(ledgerFile, ledger, ids) {
  const dir = path.dirname(ledgerFile);
  const rowIds = new Set([].concat(...ids.map((id) => (ledger.findings[id].rechecks || {})[String(ledger.findings[id].round)] || [])));
  for (let c = ledger.calls; c >= 1; c--) {
    const file = path.join(dir, 'recheck-' + c + '.json');
    let rows;
    try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { continue; }
    if (Array.isArray(rows) && rows.some((r) => r && rowIds.has(r.id))) return file;
  }
  return null;
}

// A verifier's return, recorded under each finding's current round. --verify
// names every finding before a verifier runs, so an ID the ledger has not seen
// is a mistake to refuse, never an entry to create by position.
function recordVerdicts(file, verdicts, source, from, fail, call) {
  let ledger;
  try { ledger = readLedger(file, true); } catch (e) { fail(e.error || 'bad_ledger', null, e.message); }
  const unknown = Object.keys(verdicts).sort(byNumber).filter((id) => !ledger.findings[id]);
  if (unknown.length) fail('unknown_id', null, unknown.join(', ') + ' not in the ledger at ' + file + '; --verify names a finding before its verdict can be recorded, so check the IDs or run the mode first');
  // `call`, when given, is the verify call the shard was written for; only the
  // ledger's current call is recorded (issue 325, ledger D12).
  if (call !== undefined && call !== null && call !== ledger.calls) {
    fail('stale_call', null, 'the shard is from verify call ' + call + ' and the ledger is at call ' + ledger.calls + ', so its reply answers an earlier round; nothing was recorded. Run the verifier on call ' + ledger.calls + "'s shard");
  }
  const at = new Date().toISOString();
  for (const id of Object.keys(verdicts).sort(byNumber)) {
    const f = ledger.findings[id];
    f.verdicts.push({ round: f.round, verdict: verdicts[id], source, from, at });
  }
  writeLedger(file, ledger);
  return { file, recorded: Object.keys(verdicts).length };
}

// The checks runner's results over the recheck rows, recorded per finding: FIXED
// when every row passed, NOT FIXED when one failed, and NOT VERIFIED (no round
// consumed by the verdict, nothing decided) when a row is missing or the runner
// refused it, which is what a placeholder expect left unfilled looks like. A
// finding none of whose rows are in this results file was not rechecked by it
// (an earlier round's finding, when a later round's file is recorded): it keeps
// its verdicts and is listed under notInResults.
//
// The row that ran is held to the row --verify kept, because the runner that wrote
// the fix can reach the file that judges it (review 2026-10-26-183019 did: a recheck
// failed, its row was edited, and the edited row passed). A row that ran another
// command or expect records NOT VERIFIED with a check_changed reason naming both:
// the kept row goes back into the recheck file and is run again in the same round,
// so a pass there is FIXED, and only a fail prints the judgment retry. A placeholder
// row has no expect to hold it to, since writing one is the runner's job, so only
// its command is held until its first honest run, which pins the expect it ran; an
// expect that the proof's saved output from before the fix already meets proves
// nothing and records NOT VERIFIED with a vacuous_expect reason. A pass on a filled-in
// row records NOT VERIFIED with a filled_expect reason and prints the judgment retry,
// because the fixer wrote what judged the fix (review 2026-11-04-080648 passed one that
// really did fail before the fix, on a problem still there). Once that call has run,
// its verifier has the round and the rows are skipped.
//
// A fail on a row the mode itself flipped from a file search (a match that became
// a noMatch) settles nothing either: the searched text is still there, and a correct
// fix can leave it in place (issue #288: a button that keeps its label while its
// handler changes, a message that gained a sentence). When every failing row of a
// finding is such a row, it records NOT VERIFIED with a text_kept reason and prints
// the judgment retry, so a verifier reads the diff; a fix that truly failed reads NOT
// FIXED there and the round is spent as before. Any other failing row (an exit code,
// a row the runner filled in, text no search read from a file) keeps the finding NOT
// FIXED outright.
function recordRechecks(opts, read, fail) {
  let ledger;
  try { ledger = readLedger(opts.ledger, true); } catch (e) { fail(e.error || 'bad_ledger', null, e.message); }
  let results;
  try { results = JSON.parse(read(opts.recheck)); } catch (e) { fail('bad_results', null, opts.recheck + ' is not the checks runner\'s JSON: ' + e.message); }
  const rows = new Map((results && Array.isArray(results.checks) ? results.checks : []).map((c) => [c.id, c]));
  const recorded = {};
  const unverified = [];
  const notInResults = [];
  const rewritten = [];
  const changedIds = [];
  const hollowIds = [];
  const filledIds = [];
  const keptTextIds = [];
  const retryIds = [];
  const at = new Date().toISOString();
  for (const id of Object.keys(ledger.findings).sort(byNumber)) {
    const f = ledger.findings[id];
    const rowIds = f.rechecks && f.rechecks[String(f.round)];
    if (!rowIds || !rowIds.length || f.judged === f.round) continue;
    const found = rowIds.map((r) => rows.get(r) || null);
    if (found.every((c) => c === null)) { notInResults.push(id); continue; }
    const missing = rowIds.filter((r, k) => found[k] === null);
    const refused = found.filter((c) => c && c.verdict === 'error');
    const { changed, hollow } = missing.length || refused.length ? { changed: [], hollow: [] } : compareKept(f, rows);
    let verdict;
    let reason = null;
    if (missing.length) { verdict = 'NOT VERIFIED'; reason = 'no row for ' + missing.join(', ') + ' in ' + opts.recheck; }
    else if (refused.length) { verdict = 'NOT VERIFIED'; reason = 'the runner refused ' + refused.map((c) => c.id + ' (' + (c.detail || 'no detail') + ')').join('; '); }
    else if (changed.length) { verdict = 'NOT VERIFIED'; reason = 'check_changed: ' + changed.map((c) => c.kept.id + ' ran ' + rowText(c.ran) + ' where the verify step kept ' + rowText(c.kept)).join('; '); }
    else if (hollow.length) { verdict = 'NOT VERIFIED'; reason = 'vacuous_expect: ' + hollow.map((k) => k.id + ' passes on the saved output from before the fix (' + k.saved + ')').join('; '); }
    else {
      verdict = found.every((c) => c.verdict === 'pass') ? 'FIXED' : 'NOT FIXED';
      const filled = pinFilled(f, rows);
      if (verdict === 'FIXED' && filled.length) { verdict = 'NOT VERIFIED'; reason = 'filled_expect: ' + filled.join(', ') + ' passed an expect the fixer wrote, so a fresh verifier decides'; filledIds.push(id); }
      const textKept = verdict === 'NOT FIXED' ? keptText(f, rows) : [];
      if (textKept.length) { verdict = 'NOT VERIFIED'; reason = 'text_kept: ' + textKept.join(', ') + ' still find' + (textKept.length === 1 ? 's' : '') + ' the text the search matched before the fix, so a fresh verifier decides'; keptTextIds.push(id); }
    }
    if (changed.length) { rewritten.push(...changed); changedIds.push(id); }
    if (hollow.length) hollowIds.push(id);
    const judge = filledIds.includes(id) || keptTextIds.includes(id) || (verdict === 'NOT FIXED' && f.verdicts.some((v) => v.round === f.round && /^check_changed/.test(v.reason || '')));
    if (judge) retryIds.push(id);
    const entry = { round: f.round, verdict, source: 'recheck', from: opts.recheck, at };
    if (reason) entry.reason = reason;
    if (judge) entry.judge = true;
    f.verdicts.push(entry);
    if (verdict === 'NOT VERIFIED') unverified.push(id); else recorded[id] = verdict;
  }
  writeLedger(opts.ledger, ledger);
  // An unverified finding keeps its round, and what to do next is printed the
  // way --verify prints it (issue #272): fill the expect of each refused or
  // missing row, run the recheck file again, record again. A rewritten row needs
  // no write: its kept row goes back into the file here. A filled-in pass needs no
  // rerun either, and neither does a search row whose text is still there: the
  // next step for both is the verifier.
  const next = [];
  const stuck = unverified.filter((id) => !filledIds.includes(id) && !keptTextIds.includes(id));
  const again = stuck.length ? recheckFileFor(opts.ledger, ledger, stuck) : null;
  if (again) {
    if (rewritten.length) restoreKept(again, rewritten.map((c) => c.kept));
    const toFill = stuck.filter((id) => !changedIds.includes(id) && !hollowIds.includes(id));
    if (toFill.length) next.push({ do: 'write', ids: toFill, file: again, what: 'the expect each listed row must now satisfy, in place of its placeholder' });
    if (hollowIds.length) next.push({ do: 'write', ids: hollowIds, file: again, what: 'an expect the fix must satisfy and the saved output from before the fix does not already meet' });
    next.push({ do: 'run', command: 'node ' + shellWord(besideSelf('run-checks.js')) + ' --checks ' + shellWord(again) + ' --out ' + shellWord(path.dirname(opts.recheck)), record: 'node ' + shellWord(selfPath()) + ' --verdicts --ledger ' + shellWord(opts.ledger) + ' --recheck ' + shellWord(opts.recheck) });
  }
  if (retryIds.length && ledger.lastVerify) {
    const l = ledger.lastVerify;
    next.push({ do: 'run', ids: retryIds, what: 'the recheck could not settle this fix (the fixer rewrote or filled in its check, or a search still finds the text it matched before the fix), so a fresh verifier judges it', command: retryCommand(l.file, Object.assign({}, l, { mechanical: [], judgment: [], browser: [] }), retryIds) });
  }
  process.stdout.write(JSON.stringify({ recorded, unverified, notInResults, ledger: opts.ledger, next }) + '\n');
}

// A row as a reason quotes it: its command and its expect.
function rowText(r) { return JSON.stringify(r.check) + ' expecting ' + require(path.join(__dirname, 'run-checks.js')).canonical(r.expect); }

// Whether an expect passes on a saved receipt output (its body, then `exit N`).
function metBeforeFix(expect, savedFile) {
  let text;
  try { text = fs.readFileSync(savedFile, 'utf8'); } catch (e) { return false; }
  const tail = /(^|\n)exit (\d+)\n?$/.exec(text);
  if (!tail) return false;
  const body = text.slice(0, tail.index + tail[1].length);
  return require(path.join(__dirname, 'run-checks.js')).decide(expect, Number(tail[2]), body).verdict === 'pass';
}

// The results rows of one finding held to its kept rows: { changed, hollow }. A
// ledger written before rows were kept has none, so it is held to nothing.
function compareKept(f, rows) {
  const { drifted } = require(path.join(__dirname, 'run-checks.js'));
  const changed = [];
  const hollow = [];
  for (const kept of (f.kept && f.kept[String(f.round)]) || []) {
    const ran = rows.get(kept.id);
    if (!ran) continue;
    const filled = kept.expect === PLACEHOLDER_EXPECT;
    if (filled ? ran.check !== undefined && ran.check !== kept.check : drifted(ran, kept.check, kept.expect, ran.role)) changed.push({ kept, ran });
    else if (filled && ran.verdict === 'pass' && metBeforeFix(ran.expect, kept.saved)) hollow.push(kept);
  }
  return { changed, hollow };
}

// The failing rows of one finding, when every one of them is a row the mode flipped
// from a file search and the runner left as written: the text that search matched
// before the fix is still there, which a correct fix can leave (issue #288). Empty
// when any failing row is of another kind, or when the ledger kept no rows.
function keptText(f, rows) {
  const kept = new Map(((f.kept && f.kept[String(f.round)]) || []).map((k) => [k.id, k]));
  const failing = ((f.rechecks && f.rechecks[String(f.round)]) || []).filter((r) => rows.get(r) && rows.get(r).verdict !== 'pass');
  const flippedSearch = (r) => {
    const k = kept.get(r);
    return Boolean(k) && !k.filled && Boolean(k.expect) && typeof k.expect === 'object' && typeof k.expect.noMatch === 'string' && searchesFiles(k.check);
  };
  return failing.length && failing.every(flippedSearch) ? failing : [];
}

// A placeholder row's first honest run sets what the round holds it to, so a later
// rerun can only change it as a rewrite. Returns the ids of the finding's filled-in
// rows, pinned now or earlier.
function pinFilled(f, rows) {
  const filled = [];
  for (const kept of (f.kept && f.kept[String(f.round)]) || []) {
    const ran = rows.get(kept.id);
    if (kept.expect === PLACEHOLDER_EXPECT && ran && ran.expect !== undefined) { kept.expect = ran.expect; kept.filled = true; }
    if (kept.filled) filled.push(kept.id);
  }
  return filled;
}

// The kept rows back into the recheck file, so what runs next is what --verify
// wrote. A filled-in expect stays: the placeholder it replaced cannot be run.
function restoreKept(file, keptRows) {
  const byId = new Map(keptRows.map((k) => [k.id, k]));
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const r of rows) {
    const k = byId.get(r.id);
    if (!k) continue;
    r.check = k.check;
    if (k.expect !== PLACEHOLDER_EXPECT) r.expect = k.expect;
  }
  fs.writeFileSync(file, JSON.stringify(rows, null, 2) + '\n');
}

// --checkpoint --ledger <ledger.json> [--root <dir>]: HEAD as the last green (M4),
// with the IDs FIXED in their current round and a count of tracked changes still
// uncommitted. The runner commits first, so dirty is the exception, flagged
// and never refused.
function checkpointMain(argv, fail) {
  const usage = 'usage: node merge-findings.js --checkpoint --ledger <ledger.json> [--root <dir>]';
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ledger' || a === '--root') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) fail('usage', null, usage);
      opts[a.slice(2)] = v;
      i++;
    } else fail('usage', null, usage);
  }
  if (!opts.ledger) fail('usage', null, usage);
  const root = opts.root || process.cwd();
  let ledger;
  try { ledger = readLedger(opts.ledger, true); } catch (e) { fail(e.error || 'bad_ledger', null, e.message); }
  const head = git(root, ['rev-parse', 'HEAD']);
  if (head.status !== 0 || !/^[0-9a-f]{40}/.test(head.stdout)) fail('git', null, 'git rev-parse HEAD failed in ' + root + '; is it a git repository with a commit?');
  const status = git(root, ['status', '--porcelain', '--untracked-files=no']);
  if (status.status !== 0) fail('git', null, 'git status failed in ' + root);
  const dirty = status.stdout.split('\n').filter((l) => l.trim() !== '').length;
  const ids = Object.keys(ledger.findings).sort(byNumber);
  const fixed = ids.filter((id) => latestVerdict(ledger.findings[id]) === 'FIXED');
  // A finding the owner settled (issue 334) is listed under its own name, never
  // under not fixed; a ledger with none prints what it always printed.
  const settled = ids.filter((id) => ledger.findings[id].settled);
  const notFixed = ids.filter((id) => !ledger.findings[id].settled && latestVerdict(ledger.findings[id]) === 'NOT FIXED');
  const checkpoint = { sha: head.stdout.trim(), at: new Date().toISOString(), call: ledger.calls, fixed, notFixed, dirty };
  if (settled.length) checkpoint.settled = settled;
  ledger.checkpoints.push(checkpoint);
  ledger.lastGreen = checkpoint.sha;
  writeLedger(opts.ledger, ledger);
  process.stdout.write(JSON.stringify({ checkpoint, lastGreen: ledger.lastGreen, ledger: opts.ledger }) + '\n');
}

// --settle --ledger <ledger.json> --id <R-id> --left-open-file <file> (issue 334):
// records that the owner settled a finding (M5). They chose a smaller fix than
// it asked for, or said "leave it as it is" after two failed rounds, and in
// both cases the separate check has already said NOT FIXED. So the call is
// accepted only for a finding whose latest verdict in its current round is NOT
// FIXED and, when the record step left the fix to a fresh verifier, only once
// that verifier has answered. The words for what stays open, with the owner's
// answer in quotes, come from a file the runner wrote, at most 1,000
// characters: a long quoted text typed into the command could stop for
// approval, and the file keeps the answer on disk beside the ledger. The entry
// goes on the finding as `settled`: who settled it (the owner), the round, the
// words, the file and the time. The verdict list is left as it is, so the
// ledger still says what the check found. Afterwards no --verify call may name
// the finding (buildVerify), the checkpoint lists it under `settled`, and the
// review hand-off passes it with a note (session-init.js, chainReview), once
// a checkpoint is recorded after the entry. A script cannot tell who said yes:
// the rule text and the note in the hand-off line are what keep it honest.
// Every refusal writes nothing.
const MAX_LEFT_OPEN = 1000;
function settleMain(argv, fail) {
  const usage = 'usage: node merge-findings.js --settle --ledger <ledger.json> --id <R-id> --left-open-file <file>';
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ledger' || a === '--id' || a === '--left-open-file') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--') || opts[a.slice(2)] !== undefined) fail('usage', null, usage);
      opts[a.slice(2)] = v;
      i++;
    } else fail('usage', null, usage);
  }
  if (!opts.ledger || !opts.id || !opts['left-open-file']) fail('usage', null, usage);
  if (!/^R\d+$/.test(opts.id)) fail('usage', null, '--id takes one R-id. ' + usage);
  let ledger;
  try { ledger = readLedger(opts.ledger, true); } catch (e) { fail(e.error || 'bad_ledger', null, e.message); }
  const id = opts.id;
  const f = ledger.findings[id];
  if (!f) fail('unknown_id', null, id + ' is not in the ledger at ' + opts.ledger + '; only a finding the fix loop has verified can be settled, so check the ID; nothing was written');
  if (f.settled) fail('already_settled', null, id + ' was already settled by the owner at round ' + f.settled.round + ' (' + f.settled.at + '); nothing was written');
  const latest = latestVerdict(f);
  if (latest !== 'NOT FIXED') fail('not_open', null, id + '\'s latest result in round ' + f.round + ' is ' + (latest || 'not recorded yet') + '; only a finding whose latest result in its round reads NOT FIXED can be settled (M5); nothing was written');
  if (judgeOpen(f)) fail('judge_open', null, id + ' waits for the fresh verifier the record step printed for round ' + f.round + ': record that reply first, and settle only if it reads NOT FIXED; nothing was written');
  const file = opts['left-open-file'];
  let words;
  try { words = fs.readFileSync(file, 'utf8'); } catch (e) { fail('left_open', null, file + ' could not be read (' + (e.code || e.message) + '): write what stays open, in plain words, with the owner\'s answer in quotes, into that file first; nothing was written'); }
  words = words.replace(/^\uFEFF/, '').trim();
  if (!words) fail('left_open', null, file + ' is empty: write what stays open, in plain words, with the owner\'s answer in quotes; nothing was written');
  if (words.length > MAX_LEFT_OPEN) fail('left_open', null, file + ' holds ' + words.length + ' characters, over ' + MAX_LEFT_OPEN + ': say what stays open in fewer words; nothing was written');
  const entry = { by: 'owner', round: f.round, leftOpen: words, from: file, at: new Date().toISOString() };
  f.settled = entry;
  writeLedger(opts.ledger, ledger);
  process.stdout.write(JSON.stringify({
    settled: Object.assign({ id }, entry),
    ledger: opts.ledger,
    next: [{ do: 'run', what: 'record the checkpoint after the settled entry (M4), so the checkpoint lists ' + id + ' as settled', command: 'node ' + shellWord(selfPath()) + ' --checkpoint --ledger ' + shellWord(opts.ledger) }],
  }) + '\n');
}

// --verdicts <shard file> <return>...   or   --verdicts --tier <2|3|verify> --ids <R1,R2> <return>...
// Add --ledger <file> to record a verify return; --verdicts --ledger <file> --recheck <results.json>
// records the checks runner's recheck results instead. A browser re-run has
// no shard, so its record names the call with --call <n> (review of issue 325).
function verdictsMain(argv, fail) {
  const usage = 'usage: node merge-findings.js --verdicts <shard file> <return file>... [--ledger <ledger.json>] | --verdicts --tier <2|3|verify> --ids <R1,R2,...> <return file>... [--ledger <ledger.json> --call <n>, verify only] | --verdicts --ledger <ledger.json> --recheck <results.json> (tier 2 and verify take one return, tier 3 one to three)';
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tier' || a === '--ids' || a === '--ledger' || a === '--recheck' || a === '--call') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) fail('usage', null, usage);
      opts[a.slice(2)] = v;
      i++;
    } else if (a.startsWith('--')) fail('usage', null, usage);
    else positional.push(a);
  }
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { fail('not_found', null, f + ' could not be read: ' + e.message); } return ''; };
  if (opts.recheck !== undefined) {
    if (!opts.ledger || positional.length || opts.tier !== undefined || opts.ids !== undefined || opts.call !== undefined) fail('usage', null, '--recheck takes the checks runner\'s results.json with --ledger <file>, and nothing else. ' + usage);
    return recordRechecks(opts, read, fail);
  }
  let tier;
  let ids;
  let verifyCall = null;
  let shardText;
  if (opts.tier !== undefined || opts.ids !== undefined) {
    if (!opts.tier || !opts.ids || !Object.prototype.hasOwnProperty.call(VERDICT_SETS, opts.tier)) fail('usage', null, usage);
    tier = opts.tier;
    ids = opts.ids.split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length || !ids.every((id) => /^R\d+$/.test(id))) fail('usage', null, usage);
    // The call a browser re-run answers, which --verify printed in its record.
    // Its return file is named for that call and ID (browser-<call>-<id>-
    // return.txt), so an older return recorded with today's number is refused
    // as the shard header refuses an older shard's reply.
    if (opts.call !== undefined) {
      if (tier !== 'verify' || opts.ledger === undefined || !/^[1-9]\d*$/.test(opts.call)) fail('usage', null, '--call names the --verify call a browser re-run answers, with --tier verify and --ledger only. ' + usage);
      const named = positional.length === 1 ? path.basename(positional[0]).match(/^browser-([1-9]\d*)-(R\d+)-return\.txt$/) : null;
      if (!named) fail('usage', null, '--call takes the one browser return file --verify named, browser-<call>-<id>-return.txt. ' + usage);
      if (named[1] !== opts.call || ids.length !== 1 || ids[0] !== named[2]) fail('stale_call', null, 'the browser return file ' + path.basename(positional[0]) + ' answers verify call ' + named[1] + ' for ' + named[2] + ', not call ' + opts.call + ' for ' + ids.join(',') + '; nothing was recorded');
      verifyCall = Number(opts.call);
    }
  } else {
    if (opts.call !== undefined) fail('usage', null, '--call goes with --tier verify and --ids; a shard file names its call in its header. ' + usage);
    if (!positional.length) fail('usage', null, usage);
    shardText = read(positional.shift());
    const first = shardText.split('\n')[0].replace(/^\uFEFF/, '');
    const h = first.match(SHARD_HEADER);
    const v = h ? null : first.match(VERIFY_HEADER);
    if (!h && !v) fail('usage', null, 'the shard file does not open with an "M2 audit shard:" or "M3 verify shard:" line; pass --tier and --ids instead. ' + usage);
    tier = h ? h[1] : 'verify';
    ids = (h ? h[2] : v[2]).split(' ');
    if (v) verifyCall = Number(v[1]);
  }
  const max = tier === '3' ? 3 : 1;
  if (positional.length < 1 || positional.length > max) fail('usage', null, usage);
  if (opts.ledger !== undefined && tier !== 'verify') fail('usage', null, '--ledger records the verify tier only. ' + usage);
  // A verdict is recorded under the finding's current round, so it must answer
  // the current call (issue 325, ledger D12): a shard and reply from an earlier
  // call, recorded later, landed as if this round's verifier had said it. The
  // call is read from the shard's header, so --ledger needs the shard.
  if (opts.ledger !== undefined && verifyCall === null) fail('usage', null, '--ledger needs the verify shard file, whose header names the call the reply answers, or --call <n> for a browser re-run; --tier and --ids alone record nothing. ' + usage);
  const out = checkVerdicts(tier, ids, positional.map((f) => ({ file: f, text: read(f) })), shardText);
  if (out.ok && opts.ledger !== undefined) out.ledger = recordVerdicts(opts.ledger, out.verdicts, 'verifier', positional.join(','), fail, verifyCall);
  process.stdout.write(JSON.stringify(out) + '\n');
  if (!out.ok) process.exitCode = 1;
}

module.exports = { NEVER_PUSH_PATHS, NEVER_PUSH_BASENAMES, stableFindingKey, parseLines, mergeFindings, contractWarning, citationCheck, citationWarnings, locusLabel, parsePatch, receiptStems, buildShards, readReturn, tallyBlock, checkVerdicts, advisoryFloor, TIER2_INSTRUCTION, TIER3_INSTRUCTION, M3_INSTRUCTION, VERIFY_HEADER, invertExpect, readsLinesByNumber, readScope, readLedger, buildVerify, main };
if (require.main === module) main(process.argv.slice(2));
