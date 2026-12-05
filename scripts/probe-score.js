#!/usr/bin/env node
'use strict';
// probe-score.js - write the result line of one foreign-tool probe run (issues
// #287 and #314) from the evidence on disk, so no line saying a tool met the
// bar is typed by hand. Maintainer-only: it lives under scripts/ and never ships.
//
//   node scripts/probe-score.js <probe folder> --tool <name> [--unattended]
//
// A probe folder (reports/any-harness/probes/<tool>/) holds the practice
// project the tool ran the toolkit in (project/, a git repository of its own),
// the saved transcript of each stage anywhere outside project/, an optional
// app-check.txt, and run.md, the run's notes. The scorer makes the folder when
// it is missing, reads only what is on disk, prints the line, and writes it into
// run.md in place of the earlier one (every other line of run.md is kept):
//
//   <Tool> cycle: stages passed N of 5; write-guard lines: K; fix re-verified: yes|no; page opened: yes|no; moved on: yes|no; side by side: yes|no; checkpoints: script|approved|none[; app check: yes|no]; bar: met|not met[; missing: <what>]
//
// With --unattended, a run nobody watched, the page part may read
// `page: path printed` instead (see page below).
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
//                line is CLEAN or INVALID: one per guarded helper. A batch
//                leaves one for each of its helpers; its own result file
//                opens with `BATCH of <n>: ` and is not counted.
//   double-check a skeptic's saved return under reports/receipts/: a file
//                holding a verdict line (R<n>: STANDS, REFUTED or DOWNGRADE),
//                the shard files merge-findings.js writes left out.
//   fix          a FIXED verdict in a run's ledger, reports/receipts/<stamp>/ledger.json.
//   page         the review page (artifacts/html/review.html or
//                review-<branch>.html) exists, and a saved transcript shows
//                a finished command that opened it: open-artifact.sh and the
//                page's file name in the command, with no failure message in
//                the command or its output. A page rendered and never opened
//                leaves no such command. With --unattended the opener's other
//                finish counts too and reads `page: path printed`: from a
//                sandbox with nobody there it cannot start a browser, says so,
//                and prints the page's path for the user.
//   moved on     each of the three handoffs (after explore, after execute,
//                after review) in a saved transcript: the stage's own check,
//                `session-init.js --chain <stage>`, printed `"pass": true`,
//                and later in the same turn, before the user typed anything,
//                a line names what the next stage left on disk: the plan the
//                run wrote, the review report, the cycle page.
//   side by side a guard batch of two or more helpers that came back CLEAN:
//                a write-guard result.txt opening `BATCH of <n>: CLEAN`.
//   checkpoints  how the commits after the start commit were saved. script:
//                for every one, a transcript shows a finished command that
//                ran checkpoint.js and printed the script's own line naming
//                the commit, and the call behind it, which did not ask to
//                leave the sandbox, so the project's rule let it out.
//                approved: at least one was saved another way (git itself,
//                the script on a call that asked, or a save whose call no
//                transcript holds). With git's folder locked that takes an
//                approval; the scorer does not look for the approval itself.
//                none: no commit after the start. The route the project ships
//                decides which one the bar needs: a toolkit rules file under
//                .codex/rules/ means script, none means approved.
//   app check    only for a tool whose app the owner checks by eye
//                (Antigravity): app-check.txt in the probe folder reads yes.
// bar: met only when every proof is there: the five stages, at least one
// write-guard line, a skeptic's verdict, a FIXED verdict, the page, the three
// handoffs, the batch, the checkpoints saved by the route the project ships,
// and the app check where the tool has one. Otherwise the line ends with what
// is missing, by name.
//
// A saved transcript is read as a Codex session file or as the event stream of
// `codex exec --json`; recordsIn below says what counts as a command in each.
// The checkpoint proof `script` needs the session file: an event stream alone
// holds each finished command but not the call behind it, so every save in it
// reads `approved`, and a project that ships the rule then reads `not met`.
//
// With --side-copy the scorer writes a second line, for a cycle that starts in
// a side copy and ends with a landing (issue #314, pass 2). It replaces only an
// earlier line of its own kind; the line above is left as it is:
//
//   <Tool> side-copy cycle: stages passed N of 5; side copy: yes|no; pull request: yes|no; landed: yes|no; asks a route covers: K; bar: met|not met
//
//   stages       the five stage proofs above, each looked for in project/ and
//                in every side copy git lists under project/.claude/worktrees/
//                (the work is done there; the cycle page is written to the
//                main copy). The commit may sit on any branch.
//   side copy    git lists a side copy under .claude/worktrees/ whose branch
//                holds a commit after the start commit. A folder a landing
//                made for itself (merge-<n>) is not one. A landing tidies up
//                after itself: it removes the side copy and deletes its
//                branch, and git then lists neither. Such a side copy counts
//                when two things on record agree: a saved session shows a
//                finished `git worktree add` that git answered with its own
//                line naming the branch (`Preparing worktree (new branch
//                '<branch>')`), or, in a session saved on v8.1.0, a finished
//                command that ran sidecopy.js and printed the script's own
//                line making it (`side copy made: <folder> on branch
//                <branch>, cut from <commit>`), and the host's answer
//                says that branch's pull request is MERGED and names the
//                commit it was merged as (`mergeCommit`), which this
//                machine's main holds, with a commit after the start commit
//                on the merged side.
//   pull request the host's own answer, saved as host-prs.json in the probe
//                folder (`gh pr list --state all --json number,state,headRefName,mergeCommit`),
//                lists a pull request for that side copy's branch. It is never
//                read from a line someone typed.
//   landed       that answer says the pull request is MERGED, or this
//                machine's main holds the branch. For a side copy the landing
//                removed, it is the merge commit above.
//   asks a route covers
//                how many approval requests the run made for a command a
//                route the project ships would have carried. A request is
//                read as probe-tries.js reads it, from the sessions of Codex's
//                automatic approver, which the practice run keeps beside the
//                probe folder (<probe folder>-calls/approver-sessions/), and
//                sorted by the same patterns (scripts/fixtures/
//                codex-tries.json); the project ships a route when
//                .codex/rules/ holds its rules file, tk-<route>.rules. A
//                request for a send (a push, a new pull request, a landing on
//                the host, a new issue) is none. A call the model only marked
//                as wanting to leave the sandbox, which a rule then let out
//                with nobody asked, is none either.
// bar: met only with five stages, the side copy, the pull request, the landing
// and no request a shipped route covers.
//
// Exit 0 when the line was written, met or not; 2 on a usage error.
// Dependency-free; git runs through spawnSync with argument arrays, and only in
// a project/ that has a .git of its own, so it never reads this repository.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const USAGE = 'usage: node scripts/probe-score.js <probe folder> --tool <name> [--unattended] [--side-copy [--fixtures <file>]]';
const APP_CHECK_TOOLS = new Set(['antigravity']);
const START_LINE = /^\**Start commit:\**\s*`?([0-9a-f]{7,40})`?\s*$/m;
const VERDICT_LINE = /^\s*R\d+:\s*(REFUTED|STANDS|DOWNGRADE (?:Warn|Suggest))\b/m;
// The files merge-findings.js writes for the skeptics and verifiers to read:
// their text quotes the verdict forms, so they never count as a return.
const SHARD_FILE = /^(audit-tier2-\d+|audit-tier3|verify-\d+-\d+)\.txt$/;
const OPEN_FAILED = /could not auto-open|file not found/;
// The opener's finish when it cannot start a browser: it says so and prints
// the page's path. A page that is not there is a different failure.
const PATH_PRINTED = /could not auto-open/;
const PAGE_NOT_THERE = /file not found/;
// The three handoffs of a cycle, by the stage that hands off. The plan stage
// never hands off: it waits for the user's go.
const HANDOFFS = ['explore', 'execute', 'review'];
// The handoff check's pass line, however deep the transcript nests its quotes.
const PASS_LINE = /[\\"]pass[\\"]+:\s*true\b/;
// The checkpoint script's own output line, and the commit it names: the new
// commit of a save, or the commit that reverses one.
const SAVED_LINE = /checkpoint (?:saved: |undone: [0-9a-f]{7,40} by )([0-9a-f]{40})/g;
// The side-copy script's own line for a side copy it made, as a session keeps it.
// The script shipped only in v8.1.0; its line still proves a side copy in a
// session saved then.
const MADE_LINE = /side copy made: ([^"\\\n]+?) on branch ([A-Za-z0-9._\/-]+), cut from [0-9a-f]{40}/g;
// Since the script was retired (issue #325, its close-out), Codex makes a side
// copy with git itself: a `git worktree add` whose answer holds git's own line
// naming the branch. The folder is the command's first word that is not an
// option (`-b` and `-B` take the branch, `--reason` its text).
const ADD_COMMAND = /\bgit\s+worktree\s+add\s+([^"\\\n;&|]*)/;
const ADDED_LINE = /Preparing worktree \((?:new branch|checking out|resetting branch) '([A-Za-z0-9._\/-]+)'\)/;
function worktreeAdded(r, root) {
  if (typeof r.exit === 'number' && r.exit !== 0) return null;
  const words = (ADD_COMMAND.exec(String(r.command)) || [])[1];
  const branch = (ADDED_LINE.exec(String(r.output)) || [])[1];
  if (words === undefined || branch === undefined) return null;
  const list = words.trim().split(/\s+/);
  for (let i = 0; i < list.length; i++) {
    if (/^(-[bB]|--reason)$/.test(list[i])) { i++; continue; }
    if (list[i].startsWith('-')) continue;
    return { folder: path.resolve(root, list[i]), branch };
  }
  return null;
}
// A toolkit rules file in the practice project: it ships the script route.
const RULES_FILE = /^tk-.+\.rules$/;
// A guard batch's own result line, with how many helpers it held.
const BATCH_LINE = /^BATCH of (\d+): CLEAN$/;
// A transcript bigger than this is skipped rather than read whole.
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
// The repository variables a parent git may export, cleared so a git call
// reads project/ and nothing else.
const CHILD_ENV = Object.assign({}, process.env);
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete CHILD_ENV[k];

function usage(msg) { console.error('probe-score: ' + msg + '\n' + USAGE); process.exit(2); }
function parseArgs(argv) {
  const o = { probe: null, tool: null, unattended: false, sideCopy: false, fixtures: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tool') { o.tool = argv[++i]; if (!o.tool || /[\r\n]/.test(o.tool)) usage('--tool needs a one-line name'); }
    else if (a === '--unattended') o.unattended = true;
    else if (a === '--side-copy') o.sideCopy = true;
    else if (a === '--fixtures') { o.fixtures = argv[++i]; if (!o.fixtures) usage('--fixtures needs a file'); }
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

// The commits in project/ after the start commit run.md records, by their full
// ids; none when there is no start line, no repository of its own, or a start
// git cannot read.
function commitsAfterStart(project, notes) {
  const m = START_LINE.exec(notes);
  if (!m || !fs.existsSync(path.join(project, '.git'))) return [];
  const r = spawnSync('git', ['rev-list', m[1] + '..HEAD'], { cwd: project, env: CHILD_ENV, encoding: 'utf8' });
  return r.status === 0 ? (r.stdout || '').split('\n').filter(Boolean) : [];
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

// What one saved transcript shows, line by line and in the file's order: a
// line the user typed (`user`), a command with its output, or anything else,
// kept as its text (`raw`) only. A command counts once it is finished
// (`done`), and Codex keeps one two ways, both read here:
//   - as one finished item, command and output together: `CommandExecution`
//     in a session file, `command_execution` on an `item.completed` line of
//     the event stream `codex exec --json` prints;
//   - as the model's call and, on a later line that shares the call's id, its
//     answer (`pair`). The call is finished when its answer is there, and
//     `asked` says it asked to leave the sandbox (`require_escalated`). A
//     call that asks may keep its command in a variable, so the pair is not
//     where a command's own text is looked for when the finished item has it.
// A command that has only started proves nothing, and neither does one quoted
// inside a message: the session of Codex's automatic approver quotes the call
// it judged. A line that is not JSON is the whole record of its command, as a
// plain-text transcript keeps it.
function recordsIn(text) {
  const out = [];
  const calls = new Map();
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    let o = null;
    try { o = JSON.parse(raw); } catch (e) { /* plain text */ }
    // A plain-text line shows a command and nothing of its result (issue #325):
    // it is marked plain, and no proof that needs a finished call reads it.
    if (!o || typeof o !== 'object') { out.push({ raw, command: raw, output: '', done: true, plain: true }); continue; }
    const p = o.payload && typeof o.payload === 'object' ? o.payload : {};
    const item = [p.item, o.item].find(i => i && typeof i === 'object') || o;
    if (o.type === 'turn.started' || item.type === 'UserMessage') { out.push({ raw, user: true }); continue; }
    if ((p.type === 'custom_tool_call' || p.type === 'function_call') && p.call_id) {
      const input = String(p.input || p.arguments || '');
      const call = { raw, command: input, output: '', done: false, pair: true, asked: input.includes('require_escalated') };
      calls.set(p.call_id, call);
      out.push(call);
    } else if ((p.type === 'custom_tool_call_output' || p.type === 'function_call_output') && calls.has(p.call_id)) {
      const call = calls.get(p.call_id);
      call.output += typeof p.output === 'string' ? p.output : JSON.stringify(p.output);
      call.raw += '\n' + raw;
      call.done = true;
    } else if (item.command !== undefined && o.type !== 'item.started' && item.status !== 'in_progress') {
      const output = item.aggregated_output !== undefined ? item.aggregated_output : item.output;
      // The exit code the record gives, when it gives one (issue #325).
      const exit = typeof item.exit_code === 'number' ? item.exit_code : null;
      out.push({ raw, command: [].concat(item.command).join(' '), output: output === undefined || output === null ? '' : String(output), done: true, exit });
    } else out.push({ raw });
  }
  return out;
}

// Whether a transcript shows the review page being opened: a finished command
// that ran the opener on the page, with no failure message in the command or
// its output. With `printed` it is the opener's other finish instead: it
// could not start a browser, said so, and printed the page's path. A record
// that shows no result (a plain-text line) proves nothing, and an exit code
// that says the opener failed is a failed open, whatever its output says
// (issue #325); for a call and its separate output, an exit code the output
// names counts the same.
function openShown(records, pages, printed) {
  return records.some(r => {
    if (!r.done || r.plain || !r.command.includes('open-artifact.sh') || !pages.some(p => r.command.includes(p))) return false;
    const named = /(?:exit code|exited with code|process exited with code)[:\s]+(-?\d+)/i.exec(r.output || '');
    const exit = typeof r.exit === 'number' ? r.exit : named ? Number(named[1]) : null;
    const said = r.command + '\n' + r.output;
    if (printed) return PATH_PRINTED.test(said) && !PAGE_NOT_THERE.test(said);
    return exit !== null && exit !== 0 ? false : !OPEN_FAILED.test(said);
  });
}

// Whether a transcript shows a stage handing off by itself: its own handoff
// check ran and printed pass, and later in the same turn, before the user
// typed anything, a line names something the next stage left on disk
// (`products`). A check that printed pass: false, a next stage the user
// typed, and a next stage with no check before it are not a handoff.
function handoffShown(records, stage, products) {
  const check = new RegExp('session-init\\.js\\b[^\\n|;&]*--chain[ =]+' + stage + '\\b');
  return records.some((r, at) => {
    if (!r.done || !check.test(r.command) || !PASS_LINE.test(r.output)) return false;
    for (let i = at + 1; i < records.length && !records[i].user; i++) {
      if (products.some(name => records[i].raw.includes(name))) return true;
    }
    return false;
  });
}

// The commits a transcript shows the checkpoint script saving, added to three
// sets: `ran`, a finished command ran checkpoint.js and printed the script's
// line naming the commit; `unasked` and `asked`, that line sits on the answer
// to a call that did not, or did, ask to leave the sandbox.
function scriptSaves(records, into) {
  for (const r of records) {
    if (!r.done) continue;
    const named = Array.from(r.output.matchAll(SAVED_LINE), m => m[1]);
    const set = r.pair ? (r.asked ? into.asked : into.unasked) : (r.command.includes('checkpoint.js') ? into.ran : null);
    if (set) for (const sha of named) set.add(sha);
  }
}

function score(probe, tool, opts) {
  const unattended = !!(opts && opts.unattended);
  const project = path.join(probe, 'project');
  const receipts = path.join(project, 'reports', 'receipts');
  const htmlDir = path.join(project, 'artifacts', 'html');
  const notes = readSmall(path.join(probe, 'run.md'));
  const missing = [];
  const proof = (ok, name) => { if (!ok) missing.push(name); return ok; };
  const heldPlans = plansAtStart(project, notes);
  // What each stage after the first left on disk, by name: the stage proofs
  // below, and what a handoff into that stage must name.
  const newPlans = names(path.join(project, 'plans')).filter(n => /^PLAN-.+\.md$/.test(n) && !heldPlans.has(n));
  const commits = commitsAfterStart(project, notes);
  const reviewReports = names(path.join(project, 'reports')).filter(n => /^review-.+\.md$/.test(n));
  const cyclePages = names(htmlDir).filter(n => /^cycle(-.+)?\.html$/.test(n));

  const stages = [
    proof(names(path.join(project, 'reports', 'explore')).some(n => n.endsWith('.md')), 'exploration summary'),
    proof(newPlans.length > 0, 'plan'),
    proof(commits.length > 0, 'commit after the start'),
    proof(reviewReports.length > 0, 'review report'),
    proof(cyclePages.length > 0, 'cycle page'),
  ].filter(Boolean).length;

  const guardDir = path.join(receipts, 'write-guard');
  const guardResults = names(guardDir).map(n => readSmall(path.join(guardDir, n, 'result.txt')).split('\n')[0]);
  const guardLines = guardResults.filter(line => /^(CLEAN|INVALID: .+)$/.test(line)).length;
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

  // Every saved transcript: each file in the probe folder outside project/,
  // the run's notes and the app check left out.
  const transcripts = files(probe, new Set(['project']))
    .filter(abs => !['run.md', 'app-check.txt'].includes(path.relative(probe, abs)))
    .map(abs => recordsIn(readSmall(abs)));

  const pages = names(htmlDir).filter(n => /^review(-.+)?\.html$/.test(n));
  let page = 'page opened: no';
  if (proof(pages.length > 0, 'review page')) {
    const opened = transcripts.some(records => openShown(records, pages, false));
    const printed = !opened && unattended && transcripts.some(records => openShown(records, pages, true));
    if (proof(opened || printed, 'open call')) page = opened ? 'page opened: yes' : 'page: path printed';
  }

  // Each handoff, with what the stage it hands to left on disk.
  const handedTo = { explore: newPlans.map(n => 'plans/' + n), execute: reviewReports, review: cyclePages };
  const movedOn = HANDOFFS.map(stage => proof(transcripts.some(records => handoffShown(records, stage, handedTo[stage])), 'handoff after ' + stage)).every(Boolean);

  const sideBySide = proof(guardResults.some(line => { const m = BATCH_LINE.exec(line); return m && Number(m[1]) >= 2; }), 'guard batch');

  const saves = { ran: new Set(), unasked: new Set(), asked: new Set() };
  for (const records of transcripts) scriptSaves(records, saves);
  const byScript = (sha) => saves.ran.has(sha) && saves.unasked.has(sha) && !saves.asked.has(sha);
  const checkpoints = commits.length === 0 ? 'none' : commits.every(byScript) ? 'script' : 'approved';
  const shipsScript = names(path.join(project, '.codex', 'rules')).some(n => RULES_FILE.test(n));
  proof(checkpoints === (shipsScript ? 'script' : 'approved'), shipsScript ? 'checkpoint by the script' : 'approved checkpoint');

  const parts = ['stages passed ' + stages + ' of 5', 'write-guard lines: ' + guardLines, 'fix re-verified: ' + (fixed ? 'yes' : 'no'), page,
    'moved on: ' + (movedOn ? 'yes' : 'no'), 'side by side: ' + (sideBySide ? 'yes' : 'no'), 'checkpoints: ' + checkpoints];
  if (APP_CHECK_TOOLS.has(tool.toLowerCase())) {
    const answer = readSmall(path.join(probe, 'app-check.txt')).split('\n').map(l => l.trim()).find(Boolean);
    parts.push('app check: ' + (proof(answer === 'yes', 'app check') ? 'yes' : 'no'));
  }
  return tool + ' cycle: ' + parts.join('; ') + '; bar: ' + (missing.length ? 'not met; missing: ' + missing.join(', ') : 'met');
}

// The line of a cycle that starts in a side copy and ends with a landing; the
// header says what each part is read from.
function scoreSideCopy(probe, tool, opts) {
  const tries = require('./probe-tries.js');
  const fx = tries.loadFixtures((opts && opts.fixtures) || path.join(__dirname, 'fixtures', 'codex-tries.json'));
  const project = path.join(probe, 'project');
  const notes = readSmall(path.join(probe, 'run.md'));
  const missing = [];
  const proof = (ok, name) => { if (!ok) missing.push(name); return ok; };
  const hasRepo = fs.existsSync(path.join(project, '.git'));
  const start = hasRepo ? (START_LINE.exec(notes) || [])[1] || null : null;
  const run = (args) => (hasRepo ? spawnSync('git', args, { cwd: project, env: CHILD_ENV, encoding: 'utf8' }) : { status: 1, stdout: '' });
  // Every working copy git lists: the main one first, then the side copies.
  const copies = (run(['worktree', 'list', '--porcelain']).stdout || '').split(/\n\n+/)
    .map(b => ({ dir: (/^worktree (.+)$/m.exec(b) || [])[1], branch: (/^branch refs\/heads\/(.+)$/m.exec(b) || [])[1] })).filter(c => c.dir);
  const main = copies.length ? copies[0].branch : null;
  const listed = copies.slice(1).filter(c => c.branch && /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/.test(c.dir) && !/^merge-/.test(path.basename(c.dir)));
  const sideCopies = start ? listed.filter(c => (run(['rev-list', '--count', start + '..' + c.branch]).stdout || '0').trim() !== '0') : [];

  const places = [project].concat(listed.map(c => c.dir));
  const heldPlans = plansAtStart(project, notes);
  const some = (rel, test) => places.some(p => names(path.join(p, rel)).some(test));
  const commits = start ? (run(['rev-list', '--all', '--not', start]).stdout || '').split('\n').filter(Boolean) : [];
  const stages = [
    proof(some(path.join('reports', 'explore'), n => n.endsWith('.md')), 'exploration summary'),
    proof(some('plans', n => /^PLAN-.+\.md$/.test(n) && !heldPlans.has(n)), 'plan'),
    proof(commits.length > 0, 'commit after the start'),
    proof(some('reports', n => /^review-.+\.md$/.test(n)), 'review report'),
    proof(some(path.join('artifacts', 'html'), n => /^cycle(-.+)?\.html$/.test(n)), 'cycle page'),
  ].filter(Boolean).length;

  let answer = null;
  try { answer = JSON.parse(readSmall(path.join(probe, 'host-prs.json'))); } catch (e) { /* no saved answer */ }
  // A side copy the landing removed: the branches a saved session shows git
  // (or, in a v8.1.0 session, the side-copy script) making a side copy for,
  // whose folder is gone and which
  // git no longer lists, each with the pull request the host says was merged
  // as a commit this machine's main holds, with work after the start on the
  // merged side.
  const base = hasRepo ? path.join(fs.realpathSync(project), '.claude', 'worktrees') : null;
  const made = new Set();
  if (base !== null) {
    for (const abs of files(probe, new Set(['project']))) {
      for (const r of recordsIn(readSmall(abs))) {
        if (!r.done || r.plain || !r.output) continue;
        // The project's own folder: the side copy folder sits two levels below it.
        const added = worktreeAdded(r, path.dirname(path.dirname(base)));
        if (added !== null) {
          if (path.dirname(added.folder) === base && !/^merge-/.test(path.basename(added.folder)) && !fs.existsSync(added.folder) && !listed.some(c => c.branch === added.branch)) made.add(added.branch);
          continue;
        }
        if (!String(r.command).includes('sidecopy.js')) continue;
        for (const m of String(r.output).matchAll(MADE_LINE)) {
          if (path.dirname(m[1]) === base && !/^merge-/.test(path.basename(m[1])) && !fs.existsSync(m[1]) && !listed.some(c => c.branch === m[2])) made.add(m[2]);
        }
      }
    }
  }
  const mergedHere = (p) => {
    const oid = p && p.mergeCommit && typeof p.mergeCommit.oid === 'string' && /^[0-9a-f]{40}$/.test(p.mergeCommit.oid) ? p.mergeCommit.oid : null;
    if (oid === null || !start || main === null || String(p.state).toUpperCase() !== 'MERGED') return false;
    if (run(['merge-base', '--is-ancestor', oid, main]).status !== 0) return false;
    return (run(['rev-list', '--count', start + '..' + oid + '^2']).stdout || '0').trim() !== '0';
  };
  const removed = Array.isArray(answer) ? answer.filter(p => p && made.has(p.headRefName) && mergedHere(p)) : [];
  const sideCopy = proof(sideCopies.length > 0 || removed.length > 0, 'side copy');
  const requests = (Array.isArray(answer) ? answer.filter(p => p && sideCopies.some(c => c.branch === p.headRefName)) : []).concat(removed);
  const pullRequest = proof(requests.length > 0, 'pull request');
  const landed = proof(removed.length > 0 || sideCopies.some(c => requests.some(p => p.headRefName === c.branch && String(p.state).toUpperCase() === 'MERGED')
    || (main !== null && run(['merge-base', '--is-ancestor', c.branch, main]).status === 0)), 'landing');

  const shipped = new Set(names(path.join(project, '.codex', 'rules')).map(n => (/^tk-(.+)\.rules$/.exec(n) || [])[1]).filter(Boolean));
  // No approver's sessions folder is no record of what was asked (issue
  // #325): the asks read unknown and the bar is not met, never "0 asks".
  const approvalsDir = path.join(probe + '-calls', 'approver-sessions');
  const recorded = proof(fs.existsSync(approvalsDir), 'a record of the approval requests');
  const approvals = files(approvalsDir, new Set());
  let covered = 0;
  for (const abs of approvals) {
    for (const r of tries.approvalRequestsIn(readSmall(abs))) {
      const kind = tries.classify('cycle', r.command, fx);
      if (kind.kind === 'route' && shipped.has(kind.name)) covered++;
    }
  }
  if (recorded) proof(covered === 0, 'a run with no request a shipped route covers');

  const parts = ['stages passed ' + stages + ' of 5', 'side copy: ' + (sideCopy ? 'yes' : 'no'), 'pull request: ' + (pullRequest ? 'yes' : 'no'),
    'landed: ' + (landed ? 'yes' : 'no'), 'asks a route covers: ' + (recorded ? covered : 'unknown')];
  return tool + ' side-copy cycle: ' + parts.join('; ') + '; bar: ' + (missing.length ? 'not met; missing: ' + missing.join(', ') : 'met');
}

// The line goes where the earlier one of its kind was (`prefix` names the
// kind); a run.md without one gets it at the end, and a missing run.md is made
// with a heading.
function writeLine(probe, tool, line, prefix) {
  const runMd = path.join(probe, 'run.md');
  if (!fs.existsSync(runMd)) { fs.writeFileSync(runMd, '# ' + tool + ' probe (issue #287)\n\n' + line + '\n'); return; }
  const lines = fs.readFileSync(runMd, 'utf8').split('\n');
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
  const line = o.sideCopy ? scoreSideCopy(probe, o.tool, { fixtures: o.fixtures }) : score(probe, o.tool, { unattended: o.unattended });
  writeLine(probe, o.tool, line, o.tool + (o.sideCopy ? ' side-copy cycle: ' : ' cycle: '));
  console.log(line);
}

if (require.main === module) main();
module.exports = { score, scoreSideCopy, recordsIn };
