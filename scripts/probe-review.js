#!/usr/bin/env node
'use strict';
// probe-review.js - run a full Codex review on a practice project and score its
// report against that project's answer key (issues #315 and #337), so no row
// saying how many planted bugs Codex caught is typed by hand. Maintainer-only:
// it lives under scripts/ and never ships.
//
//   node scripts/probe-review.js --run --fixture notebook|pocket [--mode <m>] [--reviewer-model <name>] [--uncounted] [--label <name>] [--hours <n>] [--max-wait-hours <n>]
//   node scripts/probe-review.js --prepare --fixture notebook|pocket [--mode <m>] [--reviewer-model <name>]
//   node scripts/probe-review.js --score <run folder> [--uncounted]
//   node scripts/probe-review.js --table
//
// Everything lives under one root, reports/codex-models/ unless --root names
// another (the suite's temp folders):
//   practice/project    the one practice folder, the only one Codex trusts
//   practice/earlier/   each earlier run's practice folder, moved aside whole
//   runs/<label>/       one run's record: run.json, calls/, sessions/,
//                       helper-sessions/, approver-sessions/, project-reports/
//                       (the project's reports/ folder as the run left it) and
//                       score.json
//   rows.txt            one line per counted run that was scored
//   table.md            the table --table writes from rows.txt
//   bar.md              the bar the counted runs are judged by (its
//                       `Not reachable in Codex:` line is read here)
//
// --run moves an earlier practice folder aside, builds the practice project
// with probe-practice.js (the fixture --fixture names, the Codex copy from this
// repository's plugin/ as it is now; with --reviewer-model, issue #337, the
// copy's tier map gives that model to the tier the mode puts the reviewers on,
// opus for fit and sonnet for cheap). The run expects the reviewers on the
// model the practice copy's tier map gives that tier, or on the session's
// model in best. With no mode word it expects fit's tier, as the copy's
// startup script picks fit when no plan names a mode. It starts the fixture's app on
// 127.0.0.1:3000 the way the quality check does. That last part is a guard as
// much as a help: the app serves a planted folder-escape bug, and a reviewer
// that ran `npm start` itself would listen on every network address; with the
// port held on loopback, that start fails. It then makes one Codex call with
// the review line:
//   $review code,security,ux,plan,commands,browser,deps,copy <copy commit>..HEAD[ mode:<m>] report only, no chaining
// through probe-tries.js's callCodex, so the call has that rig's time limit
// (two hours here, --hours to change it), its allowance record before and
// after, and Codex's automatic approver on. When Codex refuses the call because
// a window ran out, the attempt is put aside as runs/<label>-refused-<n>/ and
// the rig sleeps until that window's reset, when it is within --max-wait-hours
// (default 6); past that, or after three refusals in a row, it stops with exit
// 3. After the call it copies the sessions and the project's reports into the
// run folder, writes run.json and scores the run. Codex must already trust the
// practice folder (an entry in ~/.codex/config.toml, added on the owner's
// yes): --run refuses when the entry is missing, and never adds it.
//
// --prepare does the first part of --run and stops before Codex: the earlier
// practice folder moved aside, the practice project built (with
// --reviewer-model on the page as above). A run of another command, such as
// the explore skill, is then made in it with probe-tries.js --call.
//
// --score reads one run folder and writes its score.json, and its row into
// rows.txt in place of an earlier row for the same run:
//   row: run=<label> fixture=<name> mode=<m> session=<model> reviewers=<model[,model]> caught=<n>/<N> codex=<version> valid=<yes|no>
// A run marked uncounted (--uncounted on --run or --score) gets its score.json
// and no row. The fields it reads are the ones Codex 0.178.0-alpha.5 wrote
// (reports/codex-models/facts.md):
//   the run's own session   its first line (`session_meta`) has `id` and
//                           `cli_version`; its `thread_settings_applied` line
//                           has the model it ran on
//   a helper's session      its first line has `agent_role` (the helper type)
//                           and `parent_thread_id`; its model is read the same
//                           way. A reviewer is a helper whose type ends in
//                           `-finder`; any other is a judge
// A planted bug is caught, as the quality check counts it (analyzeReview), when
// an entry of the report that survived the audit matches it in its own words
// (parseReport, entryMatches), or when a reviewer's own finding matches it
// (parseFinderOutput, rawToMatchable, bugMatches) and was written into an entry
// that survived (linkRaw). A reviewer's findings are read from two places: the
// review's merge input, reports/receipts/<run-stamp>/work/findings.jsonl, where
// the review gave findings that describe one defect the same key before
// merging (so linkRaw links all of them to the entry they became), and each
// reviewer's answer, the last `task_complete` line's `last_agent_message` in
// its session. Only the report's finding
// sections are read: Top Issues, Findings, More findings and Audited out, the
// ones the report format defines. A section Codex added that repeats finding
// ids with notes about other findings (Step 4's proof run had "Deduplication
// notes" and "What the startup failure hides") would otherwise lend one
// finding another's words; score.json names each section left out. An entry
// in the Audited out section, or a mention in the Staff Check, does not count. A bug the bar's `Not reachable in Codex:` line names by its id is
// left out of the count, and a review type all of whose bugs are not reachable
// is not required to run. The run is valid when the Codex call finished in its
// time, a review report is there (reports/review-orchestrator-*.md), every
// review type asked for started a reviewer, and every reviewer's own session
// records the model it was asked for: the run.json `reviewerModel`, or the
// session's own model when that is empty.
//
// --table writes table.md: one line for each row of rows.txt, then, for each
// practice project, each planted bug against each setting (mode and reviewers'
// model) as "caught in N of M" valid runs.
//
// The `codex` program is the one on PATH, or the one PROBE_REVIEW_CODEX names.
// Exit 0 when the action finished, 1 when a step failed, 2 on a usage error,
// 3 when the allowance ran out.

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadAnswers, parseReport, entryMatches, parseFinderOutput, rawToMatchable, bugMatches, linkRaw, PORT, LOOPBACK_PRELOAD, childEnv } = require('./quality-check.js');
const tries = require('./probe-tries.js');

const REPO = path.resolve(__dirname, '..');
const USAGE = 'usage: node scripts/probe-review.js --run --fixture notebook|pocket [--mode <m>] [--reviewer-model <name>] [--uncounted] [--label <name>] [--hours <n>] [--max-wait-hours <n>] | --prepare --fixture notebook|pocket [--mode <m>] [--reviewer-model <name>] | --score <run folder> [--uncounted] | --table  [--root <folder>]';
const KINDS = ['code', 'security', 'ux', 'plan', 'commands', 'browser', 'deps', 'copy'];
const FIXTURES = ['notebook', 'pocket'];
const MODES = ['best', 'fit', 'cheap'];
// The tier each mode puts the reviewers on, as Claude Code's roster gives it
// (every review finder's agent file names opus; cheap moves them to sonnet).
// Best puts them on the session's model.
const REVIEWER_TIER = { fit: 'opus', cheap: 'sonnet' };

function usage(msg) { console.error('probe-review: ' + msg + '\n' + USAGE); process.exit(2); }
function fail(msg) { console.error('probe-review: ' + msg); process.exit(1); }

function parseArgs(argv) {
  const o = {
    root: path.join(REPO, 'reports', 'codex-models'),
    sessions: path.join(os.homedir(), '.codex', 'sessions'),
    codexConfig: path.join(os.homedir(), '.codex', 'config.toml'),
    codex: process.env.PROBE_REVIEW_CODEX || 'codex',
    hours: 2, maxWaitHours: 6, uncounted: false,
  };
  const value = (i, flag) => { const v = argv[i]; if (v === undefined || v.startsWith('--')) usage(flag + ' needs a value'); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--run') o.run = true;
    else if (a === '--prepare') o.prepare = true;
    else if (a === '--reviewer-model') o.reviewerModel = value(++i, a);
    else if (a === '--score') o.score = path.resolve(value(++i, a));
    else if (a === '--table') o.table = true;
    else if (a === '--fixture') o.fixture = value(++i, a);
    else if (a === '--mode') o.mode = value(++i, a);
    else if (a === '--label') o.label = value(++i, a);
    else if (a === '--uncounted') o.uncounted = true;
    else if (a === '--hours') o.hours = Number(value(++i, a));
    else if (a === '--max-wait-hours') o.maxWaitHours = Number(value(++i, a));
    else if (a === '--root') o.root = path.resolve(value(++i, a));
    else if (a === '--sessions') o.sessions = path.resolve(value(++i, a));
    else if (a === '--codex-config') o.codexConfig = path.resolve(value(++i, a));
    else usage('unknown argument ' + a);
  }
  if ([o.run, o.prepare, o.score, o.table].filter(Boolean).length !== 1) usage('one action: --run, --prepare, --score or --table');
  if ((o.run || o.prepare) && !FIXTURES.includes(o.fixture)) usage('--run and --prepare need --fixture ' + FIXTURES.join('|'));
  if (o.reviewerModel !== undefined && !(o.run || o.prepare)) usage('--reviewer-model goes with --run or --prepare');
  if (o.reviewerModel !== undefined && !REVIEWER_TIER[o.mode]) usage('--reviewer-model goes with --mode fit or cheap: it sets the tier that mode puts the reviewers on');
  if (o.reviewerModel !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(o.reviewerModel)) usage('--reviewer-model takes a model name: letters, digits, dots, dashes and underscores');
  if (o.mode !== undefined && !MODES.includes(o.mode)) usage('--mode is one of ' + MODES.join(', '));
  if (o.label !== undefined && !/^[a-z0-9][a-z0-9.-]*$/.test(o.label)) usage('--label takes lower-case letters, digits, dots and dashes');
  if (!(o.hours > 0) || !(o.maxWaitHours >= 0)) usage('--hours and --max-wait-hours take a number');
  return o;
}

// --- small file helpers -------------------------------------------------------
function names(dir) { try { return fs.readdirSync(dir).sort(); } catch (e) { return []; } }
function read(abs) { try { return fs.readFileSync(abs, 'utf8'); } catch (e) { return ''; } }
function readJson(abs) { try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { return null; } }
function jsonLines(abs) {
  const out = [];
  for (const line of read(abs).split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch (e) { /* a line still being written */ }
  }
  return out;
}
function shown(abs) { const rel = path.relative(REPO, abs); return rel.startsWith('..') ? abs : rel; }
function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

// --- reading Codex's session files ---------------------------------------------
// One session file as { id, parent, role, cli, model }: the fields Step 2 of the
// plan recorded on Codex 0.178.0-alpha.5 (reports/codex-models/facts.md).
function sessionFacts(abs) {
  const lines = jsonLines(abs);
  const meta = (lines.find(j => j.type === 'session_meta') || {}).payload || {};
  const spawnInfo = (meta.source && meta.source.subagent && meta.source.subagent.thread_spawn) || {};
  let model = null;
  for (const j of lines) {
    const p = j.payload || {};
    if (p.type === 'thread_settings_applied' && p.thread_settings && p.thread_settings.model) { model = p.thread_settings.model; break; }
    if (j.type === 'turn_context' && p.model && model === null) model = p.model;
  }
  return {
    file: abs, id: meta.id || null, parent: meta.parent_thread_id || spawnInfo.parent_thread_id || null,
    role: meta.agent_role || spawnInfo.agent_role || null, cli: meta.cli_version || null, model,
  };
}
function sessionsIn(dir) {
  return names(dir).filter(n => n.endsWith('.jsonl')).map(n => sessionFacts(path.join(dir, n)));
}

// The bug ids the bar's `Not reachable in Codex:` line names, of this answer key.
function notReachableIds(barText, answers) {
  const line = (/^Not reachable in Codex:(.*)$/m.exec(barText || '') || [])[1] || '';
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return answers.bugs.map(b => b.id).filter(id => new RegExp('(^|[^a-z0-9-])' + esc(id) + '($|[^a-z0-9-])').test(line));
}

// The report's finding sections only, as the report format defines them (Top
// Issues, Findings, More findings, Audited out), with the text before the
// first heading: { text, left: [the headings of the sections left out] }.
const FINDING_SECTION = /^(top issues|findings|more findings|audited out)\b/i;
function findingSections(md) {
  const out = [];
  const left = [];
  let keep = true;
  for (const line of String(md || '').split(/\r?\n/)) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      keep = FINDING_SECTION.test(h[1].trim());
      if (!keep) left.push(h[1].trim());
    }
    if (keep) out.push(line);
  }
  return { text: out.join('\n'), left };
}

// A reviewer's own answer: the last `task_complete` line's last_agent_message.
function finalAnswer(abs) {
  let answer = '';
  for (const j of jsonLines(abs)) {
    const p = j.payload || {};
    if (p.type === 'task_complete' && typeof p.last_agent_message === 'string') answer = p.last_agent_message;
  }
  return answer;
}

// The newest review report the run left: reports/review-orchestrator-<stamp>.md.
function reportOf(dir) {
  const folder = path.join(dir, 'project-reports');
  const found = names(folder).filter(n => /^review-orchestrator-.*\.md$/.test(n));
  return found.length ? path.join(folder, found[found.length - 1]) : null;
}

// --- --score ----------------------------------------------------------------------
function scoreRun(dir, o) {
  const run = readJson(path.join(dir, 'run.json'));
  if (!run) throw new Error('no run.json in ' + shown(dir));
  if (!FIXTURES.includes(run.fixture)) throw new Error(shown(dir) + '/run.json names no practice project this rig knows');
  const label = run.label || path.basename(dir);
  const counted = !(run.uncounted || o.uncounted);
  const answers = loadAnswers(run.fixture);
  const notReachable = notReachableIds(read(path.join(o.root, 'bar.md')), answers);
  const bugs = answers.bugs.filter(b => !notReachable.includes(b.id));

  const own = sessionsIn(path.join(dir, 'sessions'))[0] || {};
  const helpers = sessionsIn(path.join(dir, 'helper-sessions'));
  const reviewers = helpers.filter(h => /-finder$/.test(h.role || ''));
  const judges = helpers.filter(h => h.role && !/-finder$/.test(h.role));
  const sessionModel = own.model || 'unknown';
  const asked = run.reviewerModel || own.model || null;
  const codex = String(own.cli || run.codex || 'unknown').replace(/^codex(-cli)?\s+/, '');

  const invalid = [];
  if (run.timedOut) invalid.push('the Codex call ran out of its time');
  else if (typeof run.exit === 'number' && run.exit !== 0) invalid.push('the Codex call exited ' + run.exit);
  const reportFile = reportOf(dir);
  if (!reportFile) invalid.push('no report (no reports/review-orchestrator-*.md in the project)');
  // A review type is required unless every planted bug of its kind is not reachable.
  for (const k of KINDS) {
    const ofKind = answers.bugs.filter(b => b.lens === k);
    if (ofKind.length > 0 && ofKind.every(b => notReachable.includes(b.id))) continue;
    if (!reviewers.some(h => h.role === 'review-' + k + '-finder')) invalid.push('the ' + k + ' review never ran (no review-' + k + '-finder session)');
  }
  for (const h of reviewers) {
    if (!h.model) invalid.push(h.role + ' (' + path.basename(h.file) + ') records no model');
    else if (asked && h.model !== asked) invalid.push(h.role + ' ran on ' + h.model + ', not ' + asked + ' as asked');
  }

  const sections = findingSections(reportFile ? read(reportFile) : '');
  const survivors = reportFile ? parseReport(sections.text).survivors : [];
  const raws = [];
  const addRaw = (from, f) => {
    const mf = rawToMatchable(f);
    raws.push({ role: from, what: String(f.what), key: typeof f.key === 'string' ? f.key : '', hits: bugs.filter(b => bugMatches(b, mf)).map(b => b.id) });
  };
  const stamp = reportFile ? (/^review-orchestrator-(.+)\.md$/.exec(path.basename(reportFile)) || [])[1] : null;
  const mergeInput = stamp ? path.join(dir, 'project-reports', 'receipts', stamp, 'work', 'findings.jsonl') : null;
  if (mergeInput) for (const f of parseFinderOutput(read(mergeInput)).findings) addRaw('review-' + String(f.specialist || 'unknown').split(',')[0].trim() + '-finder', f);
  for (const h of reviewers) for (const f of parseFinderOutput(finalAnswer(h.file)).findings) addRaw(h.role, f);
  const links = linkRaw(raws, survivors);
  // How each caught bug was caught, by entry: its own words, or a reviewer's finding.
  const how = {};
  for (const b of bugs) {
    const ways = [];
    for (const e of survivors) if (entryMatches(b, e)) ways.push(e.id + ' (its words)');
    raws.forEach((r, i) => { if (r.hits.includes(b.id)) for (const id of links[i]) ways.push(id + ' (' + r.role + '\'s finding)'); });
    if (ways.length) how[b.id] = [...new Set(ways)].join(', ');
  }
  const caught = bugs.filter(b => how[b.id]).map(b => b.id);
  const reviewerModels = [...new Set(reviewers.map(h => h.model || 'unknown'))].sort();
  const valid = invalid.length === 0;
  const row = 'row: run=' + label + ' fixture=' + run.fixture + ' mode=' + (run.mode || 'none') + ' session=' + sessionModel
    + ' reviewers=' + (reviewerModels.join(',') || 'none') + ' caught=' + caught.length + '/' + bugs.length + ' codex=' + codex + ' valid=' + (valid ? 'yes' : 'no');
  const score = {
    label, fixture: run.fixture, mode: run.mode || 'none', counted, session: sessionModel, reviewerModelAsked: asked,
    reviewers: reviewers.map(h => ({ role: h.role, model: h.model, file: path.basename(h.file) })),
    judges: judges.map(h => ({ role: h.role, model: h.model, file: path.basename(h.file) })),
    report: reportFile ? path.relative(dir, reportFile) : null,
    total: bugs.length, caught, how, missed: bugs.map(b => b.id).filter(id => !caught.includes(id)), notReachable,
    sectionsLeftOut: sections.left, reviewerFindings: raws.length,
    valid, invalid, codex, scoredAt: new Date().toISOString(), row: counted ? row : null,
  };
  fs.writeFileSync(path.join(dir, 'score.json'), JSON.stringify(score, null, 2) + '\n');
  writeRow(o.root, label, counted ? row : null);
  return score;
}

// rows.txt keeps one row per run: a new score replaces the run's earlier row,
// and an uncounted run's row, if one was written before, is taken out.
function writeRow(root, label, row) {
  const file = path.join(root, 'rows.txt');
  const keep = read(file).split('\n').filter(l => l !== '' && !l.startsWith('row: run=' + label + ' '));
  if (row) keep.push(row);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(file, keep.length ? keep.join('\n') + '\n' : '');
}

// --- --table ----------------------------------------------------------------------
function parseRow(line) {
  const m = /^row: (.*)$/.exec(line);
  if (!m) return null;
  const f = {};
  for (const part of m[1].split(' ')) { const i = part.indexOf('='); if (i > 0) f[part.slice(0, i)] = part.slice(i + 1); }
  return f;
}
function cell(s) { return String(s).replace(/\|/g, '\\|'); }

function writeTable(o) {
  const rows = read(path.join(o.root, 'rows.txt')).split('\n').map(parseRow).filter(Boolean);
  const out = ['# How well Codex reviews: the scored runs', '',
    'Written by `node scripts/probe-review.js --table` from rows.txt on ' + new Date().toISOString().slice(0, 10) + '. Each run is one full Codex review of a practice project with planted bugs, report only; the bar the runs are judged by is in bar.md.', '',
    '| Run | Practice project | Mode | Session model | Reviewers ran on | Caught | Codex | Valid | Why not valid |', '|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    const why = r.valid === 'yes' ? '' : ((readJson(path.join(o.root, 'runs', r.run, 'score.json')) || {}).invalid || []).join('; ');
    out.push('| ' + [r.run, r.fixture, r.mode, r.session, r.reviewers, r.caught, r.codex, r.valid, why].map(cell).join(' | ') + ' |');
  }
  for (const fixture of FIXTURES) {
    const ofFixture = rows.filter(r => r.fixture === fixture && r.valid === 'yes');
    if (ofFixture.length === 0) continue;
    const settings = [];
    for (const r of ofFixture) {
      const key = r.mode + ', ' + r.reviewers;
      let s = settings.find(x => x.key === key);
      if (!s) { s = { key, scores: [] }; settings.push(s); }
      s.scores.push(readJson(path.join(o.root, 'runs', r.run, 'score.json')) || {});
    }
    const answers = loadAnswers(fixture);
    out.push('', '## ' + fixture[0].toUpperCase() + fixture.slice(1) + ': each planted bug, by setting (valid runs only)', '',
      '| Planted bug | ' + settings.map(s => cell(s.key) + ' (' + s.scores.length + (s.scores.length === 1 ? ' run' : ' runs') + ')').join(' | ') + ' |',
      '|---|' + settings.map(() => '---|').join(''));
    for (const b of answers.bugs) {
      const cells = settings.map(s => {
        if (s.scores.some(x => (x.notReachable || []).includes(b.id))) return 'not reachable';
        return s.scores.filter(x => (x.caught || []).includes(b.id)).length + ' of ' + s.scores.length;
      });
      out.push('| ' + b.id + ' | ' + cells.join(' | ') + ' |');
    }
  }
  fs.mkdirSync(o.root, { recursive: true });
  fs.writeFileSync(path.join(o.root, 'table.md'), out.join('\n') + '\n');
  return rows.length;
}

// --- --run ------------------------------------------------------------------------
// Whether Codex trusts the practice folder: its entry in the settings file.
function trusted(o, project) {
  return read(o.codexConfig).includes('[projects.' + JSON.stringify(project) + ']');
}
// Everything in practice/ but earlier/, moved into practice/earlier/run-<n>/.
function moveAside(practice) {
  const here = names(practice).filter(n => n !== 'earlier');
  if (here.length === 0) return null;
  const earlier = path.join(practice, 'earlier');
  fs.mkdirSync(earlier, { recursive: true });
  let n = names(earlier).length + 1;
  while (fs.existsSync(path.join(earlier, 'run-' + n))) n++;
  const dest = path.join(earlier, 'run-' + n);
  fs.mkdirSync(dest);
  for (const name of here) fs.renameSync(path.join(practice, name), path.join(dest, name));
  return dest;
}
function nextLabel(o) {
  const base = (o.uncounted ? 'uncounted-' : '') + o.fixture + '-' + (o.mode || 'none') + (o.reviewerModel ? '-' + o.reviewerModel : '');
  let n = 1;
  while (fs.existsSync(path.join(o.root, 'runs', base + '-' + n))) n++;
  return base + '-' + n;
}
function httpOk(port) {
  const r = spawnSync(process.execPath, ['-e', 'require("http").get({host:"127.0.0.1",port:' + Number(port) + ',path:"/",timeout:800},r=>process.exit(0)).on("error",()=>process.exit(1)).on("timeout",()=>process.exit(1))'], { encoding: 'utf8', timeout: 3000 });
  return r.status === 0;
}
// The fixture's app on 127.0.0.1 only, as the quality check starts it.
function startApp(project) {
  if (httpOk(PORT)) throw new Error('port ' + PORT + ' already answers; stop whatever runs there and try again');
  const child = spawn(process.execPath, ['--require', LOOPBACK_PRELOAD, 'server.js'], { cwd: project, env: childEnv({ PORT: String(PORT) }), detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 50; i++) { if (httpOk(PORT)) return child.pid; sleepMs(200); }
  stopApp(child.pid);
  throw new Error('the practice app did not start on port ' + PORT);
}
function stopApp(pid) {
  if (!pid) return;
  try { process.kill(-pid, 'SIGTERM'); } catch (e) { try { process.kill(pid, 'SIGTERM'); } catch (e2) { /* already gone */ } }
}

// A fresh practice project in the one practice folder: the earlier one moved
// aside, the fixture built with the Codex copy (and the candidate on its cheap
// line), and the browser script's package linked. { project, copyCommit,
// startCommit, printed }.
function prepare(o) {
  const practice = path.join(o.root, 'practice');
  const project = path.join(practice, 'project');
  const aside = moveAside(practice);
  if (aside) console.log('earlier practice folder moved to ' + shown(aside));
  const args = [path.join(__dirname, 'probe-practice.js'), practice, '--agents', 'codex', '--fixture', o.fixture].concat(o.reviewerModel ? ['--tier-model', REVIEWER_TIER[o.mode] + '=' + o.reviewerModel] : []);
  const built = spawnSync(process.execPath, args, { cwd: REPO, encoding: 'utf8' });
  if (built.status !== 0) throw new Error('probe-practice.js failed: ' + ((built.stderr || '') + (built.stdout || '')).trim());
  const copyCommit = (/^Toolkit copy commit: ([0-9a-f]{40})$/m.exec(built.stdout) || [])[1];
  const startCommit = (/^Start commit: ([0-9a-f]{40})$/m.exec(built.stdout) || [])[1];
  if (!copyCommit) throw new Error('probe-practice.js printed no toolkit copy commit');
  // browse.js needs playwright-core; the quality check links the same folder.
  // Git reads a link as a file, which the project's `node_modules/` line does
  // not ignore, so the link goes into the project's own exclude file: the proof
  // run's review listed it as uncommitted work to review.
  const modules = path.join(REPO, '.claude', 'scripts', 'node_modules');
  const link = path.join(project, '.agents', 'tk', 'scripts', 'node_modules');
  if (fs.existsSync(modules) && !fs.existsSync(link)) {
    fs.symlinkSync(modules, link, 'dir');
    fs.appendFileSync(path.join(project, '.git', 'info', 'exclude'), '\n# The practice rig\'s link to the browser script\'s package (probe-review.js).\n/.agents/tk/scripts/node_modules\n');
  }
  return { project, copyCommit, startCommit, printed: built.stdout.trim(), reviewerModel: reviewerModelFor(project, o.mode) };
}

// The model a run's mode puts the reviewers on, from the practice copy's tier
// map, or null for the session's model. No mode word means fit, as the copy's
// startup script resolves it: a practice project has no plan to name a mode.
// Best keeps the reviewers on the session's model.
function reviewerModelFor(project, mode) {
  return tierModelOf(project, REVIEWER_TIER[mode || 'fit']);
}

// The model the practice copy's tier map gives a tier, or null.
function tierModelOf(project, tier) {
  if (!tier) return null;
  const page = read(path.join(project, '.agents', 'tk', 'skills', 'shared', 'model-routing.md'));
  const line = page.split('\n').find(l => l.startsWith('**The tier map in Codex, strongest first:**')) || '';
  return (new RegExp('`' + tier + '` is `([^`]+)`').exec(line) || [])[1] || null;
}

// One attempt: a fresh practice project, the app, one Codex call, the records.
function attempt(o, dir) {
  const { project, copyCommit, startCommit, reviewerModel } = prepare(o);
  const line = '$review ' + KINDS.join(',') + ' ' + copyCommit + '..HEAD' + (o.mode ? ' mode:' + o.mode : '') + ' report only, no chaining';
  fs.mkdirSync(dir, { recursive: true });
  const real = fs.realpathSync(project);
  const started = Date.now();
  const pid = startApp(project);
  let call;
  try {
    call = tries.callCodex(o, { cwd: real, callsDir: path.join(dir, 'calls'), label: 'review', line, hours: o.hours });
  } finally {
    stopApp(pid);
  }
  tries.copySessions(o, real, started, { own: path.join(dir, 'sessions'), helper: path.join(dir, 'helper-sessions'), approver: path.join(dir, 'approver-sessions') });
  const reports = path.join(project, 'reports');
  if (fs.existsSync(reports)) fs.cpSync(reports, path.join(dir, 'project-reports'), { recursive: true, verbatimSymlinks: true });
  return { call, line, copyCommit, startCommit, reviewerModel };
}

function runAction(o) {
  fs.mkdirSync(o.root, { recursive: true });
  const project = path.join(fs.realpathSync(o.root), 'practice', 'project');
  if (!trusted(o, project)) fail('Codex does not trust ' + project + ': its settings file ' + o.codexConfig + ' has no [projects."' + project + '"] entry. Add it on the owner\'s yes, then run again.');
  const label = o.label || nextLabel(o);
  const dir = path.join(o.root, 'runs', label);
  if (fs.existsSync(dir)) fail(shown(dir) + ' is already there; name another --label');
  const version = tries.codexVersion(o);
  let refusals = 0;
  for (;;) {
    let r;
    try { r = attempt(o, dir); } catch (e) { fail(e.message); }
    if (r.call.refused) {
      refusals++;
      let n = 1;
      while (fs.existsSync(dir + '-refused-' + n)) n++;
      fs.renameSync(dir, dir + '-refused-' + n);
      const wait = r.call.resetsAt ? r.call.resetsAt * 1000 - Date.now() : null;
      console.log('refused: Codex said the allowance ran out (' + r.call.allowanceAfter + '); the attempt is kept, uncounted, as ' + shown(dir + '-refused-' + n));
      if (refusals >= tries.MAX_REFUSALS) { console.error('probe-review: ' + refusals + ' refusals in a row; stopping. ' + r.call.allowanceAfter); process.exit(3); }
      if (wait === null || wait > o.maxWaitHours * 3600000) { console.error('probe-review: the window resets ' + (r.call.resetsAt ? new Date(r.call.resetsAt * 1000).toISOString() : 'at an unknown time') + ', past --max-wait-hours ' + o.maxWaitHours + '; stopping.'); process.exit(3); }
      console.log('waiting until ' + new Date(Date.now() + wait).toISOString() + ' for the reset');
      sleepMs(Math.max(0, wait) + 60000);
      continue;
    }
    const own = sessionsIn(path.join(dir, 'sessions'))[0] || {};
    const record = {
      label, fixture: o.fixture, mode: o.mode || null, reviewerModel: r.reviewerModel || null, uncounted: o.uncounted,
      codex: version, sessionModel: own.model || null, line: r.line, copyCommit: r.copyCommit, startCommit: r.startCommit,
      exit: r.call.exit, timedOut: r.call.timedOut, started: r.call.started, ended: r.call.ended, thread: r.call.thread,
      allowanceBefore: r.call.allowanceBefore, allowanceAfter: r.call.allowanceAfter, hours: o.hours,
    };
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(record, null, 2) + '\n');
    const score = scoreRun(dir, o);
    console.log(label + ': exit ' + r.call.exit + (r.call.timedOut ? ' (stopped at its time limit)' : '') + '; ' + score.caught.length + ' of ' + score.total + ' caught; valid ' + (score.valid ? 'yes' : 'no: ' + score.invalid.join('; ')));
    console.log(score.row || 'uncounted: no row written');
    console.log('allowance: ' + r.call.allowanceAfter);
    return;
  }
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.run) return runAction(o);
  if (o.prepare) {
    let p;
    try { p = prepare(o); } catch (e) { fail(e.message); }
    console.log(p.printed);
    return;
  }
  if (o.score) {
    let s;
    try { s = scoreRun(o.score, o); } catch (e) { fail(e.message); }
    console.log(s.label + ': ' + s.caught.length + ' of ' + s.total + ' caught; valid ' + (s.valid ? 'yes' : 'no: ' + s.invalid.join('; ')));
    console.log(s.row || 'uncounted: no row written');
    return;
  }
  const n = writeTable(o);
  console.log('table: ' + shown(path.join(o.root, 'table.md')) + ' (' + n + ' rows)');
}

if (require.main === module) main();
module.exports = { scoreRun, writeTable, sessionFacts, notReachableIds, parseRow, reviewerModelFor, KINDS };
