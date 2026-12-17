#!/usr/bin/env node
'use strict';
// probe-tries.js - try each toolkit command in Codex on a practice project and
// write the table of what happened from the files each try left (issue #314,
// pass 2), so no row saying a command worked is typed by hand. Maintainer-only:
// it lives under scripts/ and never ships.
//
//   node scripts/probe-tries.js --run <command>|all [--again] [--uncounted]
//   node scripts/probe-tries.js --table [--final]
//   node scripts/probe-tries.js --real-run <route> [--rescore]
//   node scripts/probe-tries.js --skills-list <project>
//   node scripts/probe-tries.js --call <probe folder> --label <name> --line-file <file> [--resume <id>] [--cwd <folder>] [--hours <n>]
//
// --run builds a fresh practice project for one command (probe-practice.js, in
// <root>/<command>/project) and runs the command the way a person would: one
// `codex exec` with the command's first line, then one `codex exec resume
// <session>` for each answer the command asks for. The lines come from the
// fixtures file, scripts/fixtures/codex-tries.json. Codex's automatic approver
// is on (practice runs only, the owner's answer 4), so a request to leave the
// sandbox is granted and recorded, never waited for. Every session file Codex
// kept for the project is copied beside it: the run's own (sessions/), its
// helpers' (helper-sessions/) and the approver's (approver-sessions/, which
// hold each request and its answer). An
// earlier try of the same command is moved to <command>/earlier/attempt-<n>/.
// `all` runs every command the fixtures name that has no finished try yet
// (--again runs those too). A command gets its first try and three more;
// --uncounted marks a rerun made only to find a fault, twice at most.
//
// Limits are on time, never on usage: a call has one hour, or the hours its
// fixture names, and a call still running then is stopped and reads failed.
// The allowance figure Codex last recorded is saved before and after each call
// and never stops one. When Codex itself refuses a call because a window ran
// out, the try is put aside uncounted and the rig sleeps until the reset time
// of the window the figure shows spent (the weekly one included), when that is
// within --max-wait-hours (default 6); past that, or after three refusals in a
// row, it stops with exit 3 and says when the window resets.
//
// --table writes <root>/table.md from what is on disk. A row reads:
//   not run                       no try on disk
//   worked                        the proof is there and nothing was requested
//   worked after N yes            the proof is there after N requests to leave
//                                 the sandbox, each listed by its command
//   failed: <what is missing>     a call failed or ran out of time, or the
//                                 proof the fixtures name is not on disk
//   cannot work in Codex: <why>   the fixtures hold a `limit` line for it
// A request is read from the approver's saved session, in the fields a real
// record showed (Codex 0.172.0, reports/any-harness/probes/codex-pass2/
// request-sample and the tries' own approver-sessions/): a message that holds
// `>>> APPROVAL REQUEST START`, then `Planned action JSON:` with the action's
// `command`, `cwd` and `justification`, then `>>> APPROVAL REQUEST END`; the
// approver's answer follows, a JSON object with an `outcome`. That block is
// what the user would have been asked. The run's own session is not read for
// requests: there the model may mark a call `require_escalated`, and when a
// rules file allows the command nobody is asked (approvalRequestsIn says
// where that was seen).
//
// Each request is sorted by the patterns in the fixtures file:
//   send            a push, a new pull request, a landing on the host, a new issue
//   keeps asking    opening a page, starting a local server, npm outdated, gh api
//   route <name>    a command one of the three routes carries
//   recorded        an `asks` line in the fixtures gives its reason
//   unexplained     none of the above
//
// --table --final marks the table `table: final`, or exits 1 and names each row
// that stops it. A row stops it when it is not run; when it failed; when a
// request is unexplained, or belongs to a route the sandbox test reports as
// shipped (the access file's `route <name>: shipped` line); or when the row is
// not current. A row is current when the command's own files are byte for byte
// the same in the copy its try ran on and in the build now in plugin/. A
// command's own files are its entry (.agents/skills/<command>/SKILL.md), every
// file of the copy that entry names by its path, followed through each
// markdown file so named, and each helper file whose helper it names. The
// rules text in AGENTS.md is not among them: the full cycle exercises it.
//
// --real-run <route> makes one short run that uses a route (the lines are in
// the fixtures) and writes the route's line into the real-runs file:
//   real run <route>: no request to leave the sandbox
//   real run <route>: <N> requests to leave the sandbox
//   real run <route>: failed: <what is missing>
//   real run <route>: not run, the route did not ship
//   real run <route>: not run, no practice repo
// With --rescore it makes no call: it reads the run already on disk again.
//
// --skills-list prints `skill: <name>` for each entry Codex's app server lists
// for a project, with no model run.
//
// --call makes one Codex call in <probe folder>/project the same way and copies
// the sessions where probe-score.js reads them (<probe folder>/transcripts/,
// helpers under transcripts/helpers/, everything else in <probe folder>-calls/).
//
// The `codex` program is the one on PATH, or the one PROBE_TRIES_CODEX names
// (the suite's stand-in). Exit 0 when the action finished, 1 when --final
// refused or a step failed, 2 on a usage error, 3 when the allowance ran out.

const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const USAGE = 'usage: node scripts/probe-tries.js --run <command>|all [--again] [--uncounted] | --table [--final] | --real-run <route> | --skills-list <project> | --call <probe folder> --label <name> --line-file <file> [--resume <id>]';
const ROUTES = ['side-copies', 'host-reads', 'landing'];
// Routes retired with their scripts (issue #325, its close-out): Codex asks at
// each of their steps by design, and the sandbox test no longer prints a line
// for them. Their patterns still name their requests, which never stop a table.
const RETIRED_ROUTES = ['side-copies', 'landing'];
const MAX_COUNTED_TRIES = 4;
const MAX_UNCOUNTED_TRIES = 2;
// Calls in a row Codex may refuse for its allowance before the rig stops.
const MAX_REFUSALS = 3;
const CHILD_ENV = Object.assign({}, process.env);
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete CHILD_ENV[k];

function usage(msg) { console.error('probe-tries: ' + msg + '\n' + USAGE); process.exit(2); }
function fail(msg) { console.error('probe-tries: ' + msg); process.exit(1); }

function parseArgs(argv) {
  const o = {
    root: path.join(REPO, 'reports', 'any-harness', 'probes', 'codex-tries'),
    fixtures: path.join(REPO, 'scripts', 'fixtures', 'codex-tries.json'),
    layout: path.join(REPO, 'plugin', 'agents-layout'),
    access: path.join(REPO, 'reports', 'any-harness', 'probes', 'codex-access', 'access-pass2.txt'),
    realRuns: path.join(REPO, 'reports', 'any-harness', 'probes', 'codex-access', 'real-runs.txt'),
    repoFile: path.join(REPO, 'reports', 'any-harness', 'probes', 'codex-pass2', 'throwaway-repo.txt'),
    sessions: path.join(os.homedir(), '.codex', 'sessions'),
    codexConfig: path.join(os.homedir(), '.codex', 'config.toml'),
    codex: process.env.PROBE_TRIES_CODEX || 'codex',
    trust: true, again: false, uncounted: false, final: false, maxWaitHours: 6,
  };
  const value = (i, flag) => { const v = argv[i]; if (v === undefined || v.startsWith('--')) usage(flag + ' needs a value'); return v; };
  const folders = { '--root': 'root', '--fixtures': 'fixtures', '--layout': 'layout', '--access': 'access', '--real-runs': 'realRuns', '--repo-file': 'repoFile', '--sessions': 'sessions', '--codex-config': 'codexConfig', '--line-file': 'lineFile', '--cwd': 'cwd' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--run') o.run = value(++i, a);
    else if (a === '--table') o.table = true;
    else if (a === '--final') o.final = true;
    else if (a === '--real-run') o.realRun = value(++i, a);
    else if (a === '--skills-list') o.skillsList = path.resolve(value(++i, a));
    else if (a === '--call') o.call = path.resolve(value(++i, a));
    else if (a === '--label') o.label = value(++i, a);
    else if (a === '--resume') o.resume = value(++i, a);
    else if (a === '--repo') o.repo = value(++i, a);
    else if (a === '--hours') o.hours = Number(value(++i, a));
    else if (a === '--max-wait-hours') o.maxWaitHours = Number(value(++i, a));
    else if (a === '--again') o.again = true;
    else if (a === '--uncounted') o.uncounted = true;
    else if (a === '--no-trust') o.trust = false;
    else if (a === '--rescore') o.rescore = true;
    else if (folders[a]) o[folders[a]] = path.resolve(value(++i, a));
    else usage('unknown argument ' + a);
  }
  const actions = [o.run, o.table, o.realRun, o.skillsList, o.call].filter(Boolean).length;
  if (actions !== 1) usage('one action: --run, --table, --real-run, --skills-list or --call');
  if (o.final && !o.table) usage('--final goes with --table');
  return o;
}

// --- small file helpers -------------------------------------------------------
function names(dir) { try { return fs.readdirSync(dir).sort(); } catch (e) { return []; } }
function isDir(abs) { try { return fs.statSync(abs).isDirectory(); } catch (e) { return false; } }
function read(abs) { try { return fs.readFileSync(abs, 'utf8'); } catch (e) { return ''; } }
function readJson(abs) { try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { return null; } }
function filesUnder(dir) {
  const out = [];
  for (const n of names(dir)) {
    const abs = path.join(dir, n);
    if (isDir(abs)) out.push(...filesUnder(abs)); else out.push(abs);
  }
  return out;
}
// A path as a message shows it: from the repository when it is inside it.
function shown(abs) { const rel = path.relative(REPO, abs); return rel.startsWith('..') ? abs : rel; }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function loadFixtures(file) {
  const fx = readJson(file);
  if (!fx || typeof fx.commands !== 'object') fail(file + ' is not a fixtures file: it needs a `commands` object');
  fx.requests = fx.requests || {};
  fx.asks = Array.isArray(fx.asks) ? fx.asks : [];
  fx.realRuns = fx.realRuns || {};
  return fx;
}

// --- requests to leave the sandbox, read from the approver's saved session -----
// Every approval request in one session file of Codex's automatic approver, in
// order: { command, justification, cwd, outcome }. The approver is handed each
// request the user would have been asked, as a block of its own in a message:
//   >>> APPROVAL REQUEST START ... Planned action JSON: { "command": [...],
//   "cwd": ..., "justification": ..., "tool": "exec_command" } >>> APPROVAL REQUEST END
// and answers with a JSON object whose `outcome` is allow or not. A command is
// kept as the shell line Codex ran (`/bin/bash -lc <line>` gives the line).
// This is the record of a question, and the only one: in the run's own session
// the model may mark a call `require_escalated` and a rule still lets it out
// without anyone being asked (seen in the side-copy route's first real run:
// three marked calls, no approval request).
function approvalRequestsIn(text) {
  const out = [];
  let last = null;
  for (const raw of text.split('\n')) {
    if (!raw) continue;
    let o = null;
    try { o = JSON.parse(raw); } catch (e) { continue; }
    const p = o && o.type === 'response_item' && o.payload && o.payload.type === 'message' ? o.payload : null;
    if (!p) continue;
    const said = (Array.isArray(p.content) ? p.content : []).map(c => (c && typeof c.text === 'string' ? c.text : '')).join('\n');
    if (p.role === 'user') {
      for (const m of said.matchAll(/>>> APPROVAL REQUEST START([\s\S]*?)>>> APPROVAL REQUEST END/g)) {
        const json = /Planned action JSON:\s*(\{[\s\S]*\})\s*$/.exec(m[1]);
        let action = null;
        try { action = json ? JSON.parse(json[1]) : null; } catch (e) { action = null; }
        const words = action && action.command !== undefined ? [].concat(action.command).map(String) : null;
        const command = words === null ? '(' + ((action && action.tool) || 'an action the session does not show') + ')'
          : words.length === 3 && /(^|\/)(ba|z)?sh$/.test(words[0]) && /^-l?c$/.test(words[1]) ? words[2] : words.join(' ');
        last = { command, justification: (action && action.justification) || '', cwd: (action && action.cwd) || '', outcome: 'no answer' };
        out.push(last);
      }
    } else if (p.role === 'assistant' && last !== null && last.outcome === 'no answer') {
      const m = /"outcome"\s*:\s*"([^"]+)"/.exec(said);
      if (m) last.outcome = m[1];
    }
  }
  return out;
}
// Every approval request of one run: its approver sessions, read in name order.
// Null when the run kept no approver-sessions folder at all: that is no record
// of what was asked, never a record that nothing was (issue #325).
function requestsOf(runDir) {
  const dir = path.join(runDir, 'approver-sessions');
  if (!fs.existsSync(dir)) return null;
  const out = [];
  for (const file of filesUnder(dir)) out.push(...approvalRequestsIn(read(file)));
  return out;
}

// What the sandbox test said about each route: 'shipped', 'not shipped', or
// 'no line' when the access file has none; a retired route reads 'retired'.
function routeStates(accessText) {
  const out = {};
  for (const name of ROUTES) {
    if (RETIRED_ROUTES.includes(name)) { out[name] = 'retired'; continue; }
    const m = new RegExp('^route ' + name + ': (shipped|not shipped)$', 'm').exec(accessText || '');
    out[name] = m ? m[1] : 'no line';
  }
  return out;
}

function matchesAny(command, patterns) {
  return (patterns || []).some(p => { try { return new RegExp(p).test(command); } catch (e) { return false; } });
}
// One request's kind, by the fixtures' patterns: { kind, name?, reason? }.
function classify(tryCommand, command, fx) {
  const rq = fx.requests || {};
  if (matchesAny(command, rq.sends)) return { kind: 'send' };
  const ask = (fx.asks || []).find(a => (a.command === '*' || a.command === tryCommand) && matchesAny(command, [a.pattern]));
  if (ask) return { kind: 'recorded', reason: ask.reason };
  const keep = (rq.keepAsking || []).find(k => matchesAny(command, [k.pattern]));
  if (keep) return { kind: 'keeps asking', name: keep.what };
  for (const name of ROUTES) if (matchesAny(command, (rq.routes || {})[name])) return { kind: 'route', name };
  return { kind: 'unexplained' };
}

// --- a command's own files, and whether a try's copy still matches the build --
// The destination paths (as a project holds them) of a command's own files in
// one build: its entry, each file of the copy the entry names by path, followed
// through every markdown file so named, and each Codex helper file whose
// helper's name a followed file holds. `layout` is plugin/agents-layout/.
function ownFiles(command, layout) {
  const manifest = readJson(path.join(layout, 'tk', 'manifest.json'));
  if (!manifest || !manifest.files) return null;
  const byDest = new Map();
  for (const [src, f] of Object.entries(manifest.files)) if (f.tool === 'all' || f.tool === 'codex') byDest.set(f.path, { src, sha256: f.sha256 });
  const helpers = [...byDest.keys()].filter(d => /^\.codex\/agents\/[^/]+\.toml$/.test(d)).map(d => [path.basename(d, '.toml'), d]);
  const entry = '.agents/skills/' + command + '/SKILL.md';
  if (!byDest.has(entry)) return null;
  const own = new Set([entry]);
  const queue = [entry];
  while (queue.length) {
    const dest = queue.shift();
    const text = read(path.join(layout, byDest.get(dest).src));
    const named = (text.match(/\.(?:agents|codex)\/[A-Za-z0-9_./-]+/g) || []).map(s => s.replace(/[./]+$/, ''));
    for (const [name, d] of helpers) if (new RegExp('(^|[^A-Za-z0-9_-])' + name + '([^A-Za-z0-9_-]|$)').test(text)) named.push(d);
    for (const d of named) {
      if (!byDest.has(d) || own.has(d)) continue;
      own.add(d);
      if (d.endsWith('.md')) queue.push(d);
    }
  }
  const out = {};
  for (const d of [...own].sort()) out[d] = byDest.get(d).sha256;
  return out;
}
// Whether the copy a try ran on (its saved manifest) holds the same bytes for
// every one of the command's own files as the build in `layout`:
// { current, changed: [paths] }, or { current: null } when either side is unreadable.
function currentAgainst(command, tryManifest, layout) {
  const now = ownFiles(command, layout);
  if (!now || !tryManifest || !tryManifest.files) return { current: null, changed: [] };
  const then = new Map(Object.values(tryManifest.files).map(f => [f.path, f.sha256]));
  const changed = Object.keys(now).filter(d => then.get(d) !== now[d]);
  return { current: changed.length === 0, changed };
}

// A copy of each page a reply names for a `replyFile` proof, kept with the try.
function keepReplyFiles(proofs, tryDir) {
  const replies = names(path.join(tryDir, 'calls')).filter(n => n.endsWith('-last-message.txt')).map(n => read(path.join(tryDir, 'calls', n))).join('\n');
  for (const p of proofs || []) {
    if (p.replyFile === undefined) continue;
    const m = new RegExp(p.replyFile).exec(replies);
    let st = null;
    try { st = m ? fs.lstatSync(m[1]) : null; } catch (e) { st = null; }
    if (st === null || !st.isFile() || st.size > 16 * 1024 * 1024) continue;
    fs.mkdirSync(path.join(tryDir, 'kept'), { recursive: true });
    fs.copyFileSync(m[1], path.join(tryDir, 'kept', path.basename(m[1])));
  }
}

// --- one try's row, from the files on disk -------------------------------------
function git(project, args) {
  return spawnSync('git', args, { cwd: project, env: CHILD_ENV, encoding: 'utf8' });
}
// The proofs one try must have left: [] when all are there, else what is missing.
function missingProofs(proofs, tryDir, started) {
  const project = path.join(tryDir, 'project');
  const replies = names(path.join(tryDir, 'calls')).filter(n => n.endsWith('-last-message.txt')).map(n => read(path.join(tryDir, 'calls', n))).join('\n');
  const missing = [];
  for (const p of proofs || []) {
    let ok = false;
    if (p.file !== undefined) {
      const dir = path.join(project, p.file);
      ok = names(dir).some(n => new RegExp(p.name).test(n) && !isDir(path.join(dir, n)) && (!p.contains || new RegExp(p.contains, 'm').test(read(path.join(dir, n)))));
    } else if (p.reply !== undefined) {
      ok = new RegExp(p.reply, p.flags || '').test(replies);
    } else if (p.replyFile !== undefined) {
      // The page the reply names, or the copy of it this rig kept with the try:
      // the page itself may sit in the temp folder, which a restart clears.
      const m = new RegExp(p.replyFile).exec(replies);
      const at = m ? [m[1], path.join(tryDir, 'kept', path.basename(m[1]))].find(f => fs.existsSync(f)) : null;
      ok = !!at && (!p.contains || new RegExp(p.contains, 'i').test(read(at)));
    } else if (p.git !== undefined) {
      const r = git(project, p.git);
      ok = p.match !== undefined ? r.status === 0 && new RegExp(p.match, 'm').test(r.stdout || '') : r.status === (p.exit || 0);
    } else if (p.hostIssue) {
      const issues = readJson(path.join(tryDir, 'host-issues.json'));
      ok = Array.isArray(issues) && issues.some(i => i && typeof i.createdAt === 'string' && i.createdAt >= String(started).slice(0, 19));
    }
    if (!ok) missing.push(p.what || 'a proof');
  }
  return missing;
}

function rowFor(command, o, fx, states) {
  const entry = fx.commands[command] || {};
  const tryDir = path.join(o.root, command);
  const record = readJson(path.join(tryDir, 'try.json'));
  const row = { command, result: 'not run', requests: [], typed: '', build: '', current: '', stops: [] };
  if (!record) {
    if (entry.limit) row.result = 'cannot work in Codex: ' + entry.limit; else row.stops.push('it was not run');
    return row;
  }
  row.typed = String(record.typed || '');
  row.build = String(record.build || '').slice(0, 7) + (record.buildDirty ? '+' : '');
  const asked = requestsOf(tryDir);
  for (const r of asked || []) row.requests.push(Object.assign({ command: r.command, outcome: r.outcome }, classify(command, r.command, fx)));
  const brokenCall = (record.calls || []).find(c => c.timedOut || c.exit !== 0);
  const missing = missingProofs(entry.proof, tryDir, record.started);
  if (entry.limit) row.result = 'cannot work in Codex: ' + entry.limit;
  else if (brokenCall) { row.result = 'failed: ' + (brokenCall.timedOut ? 'a call was stopped at its time limit' : 'a call exited ' + brokenCall.exit); row.stops.push(row.result); }
  else if (missing.length) { row.result = 'failed: no ' + missing.join(', no '); row.stops.push(row.result); }
  else if (asked === null) { row.result = 'worked, requests to leave the sandbox unknown (no record of the approval requests)'; row.stops.push('no record of its approval requests'); }
  else row.result = row.requests.length ? 'worked after ' + row.requests.length + ' yes' : 'worked';
  if (!entry.limit) {
    for (const r of row.requests) {
      if (r.kind === 'unexplained') row.stops.push('an unexplained request: ' + r.command);
      else if (r.kind === 'route' && states[r.name] === 'shipped') row.stops.push('a request the shipped route ' + r.name + ' covers: ' + r.command);
    }
    const c = currentAgainst(command, readJson(path.join(tryDir, 'manifest.json')), o.layout);
    row.current = c.current === null ? 'unknown' : c.current ? 'yes' : 'no: ' + c.changed.slice(0, 3).join(', ') + (c.changed.length > 3 ? ' and ' + (c.changed.length - 3) + ' more' : '');
    if (c.current !== true) row.stops.push(c.current === null ? 'its copy could not be compared with this build' : 'its try ran on an older copy (' + c.changed[0] + ' changed)');
  }
  return row;
}

function cell(s) { return String(s).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' '); }
function requestCell(r, states) {
  const kind = r.kind === 'route' ? 'route ' + r.name + ', ' + (states[r.name] === 'no line' ? 'not built yet' : states[r.name])
    : r.kind === 'recorded' ? 'recorded: ' + r.reason : r.kind === 'keeps asking' ? 'keeps asking: ' + r.name : r.kind;
  return '`' + cell(r.command).slice(0, 160) + '` (' + cell(kind) + ')';
}
function writeTable(o, fx) {
  const states = routeStates(read(o.access));
  const rows = Object.keys(fx.commands).map(c => rowFor(c, o, fx, states));
  const records = Object.keys(fx.commands).map(c => readJson(path.join(o.root, c, 'try.json'))).filter(Boolean);
  const versions = [...new Set(records.map(r => r.codex).filter(Boolean))];
  const models = [...new Set(records.map(r => r.model).filter(Boolean))];
  const stops = [];
  for (const r of rows) for (const s of r.stops) stops.push(r.command + ': ' + s);
  const final = o.final && stops.length === 0;
  const lines = [
    '# Codex tries: each command, tried on a practice project',
    '',
    'Written by `scripts/probe-tries.js --table` from the files each try left. No row is typed by hand.',
    '',
    '- Codex: ' + (versions.join(', ') || 'no try yet') + '; model: ' + (models.join(', ') || 'no try yet') + '; table written ' + new Date().toISOString() + '.',
    '- Routes, as the sandbox test reports them: ' + ROUTES.map(n => n + ' ' + states[n]).join('; ') + '.',
    '- ' + (fx.note || 'Each command was typed the way a person would type it; the lines are in scripts/fixtures/codex-tries.json.'),
    '- A row is current when the command\'s own files are the same in the copy its try ran on and in the build now in plugin/. A `+` after a build means it was not a saved checkpoint.',
    '',
    '| Command | Result | Requests to leave the sandbox | Lines typed | Build | Current |',
    '|---|---|---|---|---|---|',
  ];
  for (const r of rows) lines.push('| ' + [r.command, cell(r.result), r.requests.map(q => requestCell(q, states)).join('<br>'), r.typed, r.build, cell(r.current)].join(' | ') + ' |');
  lines.push('', final ? 'table: final' : 'table: not final');
  if (!final && o.final) for (const s of stops) lines.push('- stops the final table: ' + s);
  fs.mkdirSync(o.root, { recursive: true });
  fs.writeFileSync(path.join(o.root, 'table.md'), lines.join('\n') + '\n');
  return { rows, stops, final };
}

// --- Codex: its version, its allowance figure, its session files, one call ----
function codexVersion(o) {
  const r = spawnSync(o.codex, ['--version'], { encoding: 'utf8' });
  return ((r.stdout || '') + (r.stderr || '')).trim().split('\n')[0] || 'unknown';
}
// The newest allowance figure Codex recorded: the last `rate_limits` object in
// the newest session files. Read for the record; it never stops a run.
function allowance(o) {
  const all = filesUnder(o.sessions).filter(f => f.endsWith('.jsonl')).map(abs => ({ abs, mtime: fs.statSync(abs).mtimeMs })).sort((a, b) => b.mtime - a.mtime);
  for (const f of all.slice(0, 12)) {
    let last = null;
    for (const line of read(f.abs).split('\n')) {
      if (!line.includes('rate_limits')) continue;
      try {
        const j = JSON.parse(line);
        const r = (j.payload && (j.payload.rate_limits || (j.payload.info && j.payload.info.rate_limits))) || j.rate_limits;
        if (r && r.primary) last = r;
      } catch (e) { /* a line still being written */ }
    }
    if (!last) continue;
    const when = (s) => new Date(s * 1000).toISOString();
    return {
      text: '5-hour window ' + last.primary.used_percent + '% used (resets ' + when(last.primary.resets_at) + '); weekly '
        + (last.secondary ? last.secondary.used_percent + '% used (resets ' + when(last.secondary.resets_at) + ')' : 'not given') + '; read ' + new Date().toISOString(),
      primary: last.primary, secondary: last.secondary || null,
    };
  }
  return { text: 'no allowance figure in the newest session files', primary: null, secondary: null };
}
// Every session file Codex keeps for one project (its folder or a folder under
// it, such as a side copy), changed at or after `since`, with its kind: `own`
// (started by codex exec or the terminal), `approver` (Codex's automatic
// approver, which quotes the call it judges) or `helper`.
function sessionFilesFor(o, project, since) {
  const out = [];
  const at = '"cwd":' + JSON.stringify(project).slice(0, -1);
  for (const abs of filesUnder(o.sessions)) {
    if (!abs.endsWith('.jsonl')) continue;
    let st; try { st = fs.statSync(abs); } catch (e) { continue; }
    if (st.mtimeMs < since - 2000) continue;
    const fd = fs.openSync(abs, 'r');
    const buf = Buffer.alloc(16384);
    const n = fs.readSync(fd, buf, 0, 16384, 0);
    fs.closeSync(fd);
    const head = buf.slice(0, n).toString('utf8');
    const i = head.indexOf(at);
    if (i < 0 || !/["/]/.test(head[i + at.length] || '')) continue;
    const kind = /"source":\{"subagent":\{"other":"guardian"\}/.test(head) ? 'approver' : /"source":"(?:exec|cli)"/.test(head) ? 'own' : 'helper';
    out.push({ abs, kind });
  }
  return out;
}
function copySessions(o, project, since, dirs) {
  const count = { own: 0, helper: 0, approver: 0 };
  // The approver's folder is made even when nobody was asked, so an empty one
  // says the run was read and none was, and a missing one says nothing (#325).
  if (dirs.approver) fs.mkdirSync(dirs.approver, { recursive: true });
  for (const f of sessionFilesFor(o, project, since)) {
    fs.mkdirSync(dirs[f.kind], { recursive: true });
    fs.copyFileSync(f.abs, path.join(dirs[f.kind], path.basename(f.abs)));
    count[f.kind]++;
  }
  return count;
}
// When a refused call may go again, in seconds: the reset of the window that
// is spent, the weekly one included. With neither at its limit in the figure,
// the later of the two resets, so a wait never ends before the one that matters.
function resetOf(figure) {
  const windows = [figure && figure.primary, figure && figure.secondary].filter(w => w && typeof w.resets_at === 'number');
  const spent = windows.filter(w => Number(w.used_percent) >= 100);
  const resets = (spent.length ? spent : windows).map(w => w.resets_at);
  return resets.length ? Math.max(...resets) : null;
}
// Whether a call's own output says Codex refused it because a window ran out:
// Codex's own allowance message ("You've hit your usage limit. ..."), in one of
// its error events or on its standard error. A try that failed for any other
// reason counts, even when its output mentions a rate limit or a quota (a
// host's API saying so, say): issue #318, note 6 of the pass 2 review.
function refusedForAllowance(events, stderr) {
  const said = [stderr || ''];
  for (const raw of (events || '').split('\n')) {
    if (!/"type":"(?:error|turn\.failed)"/.test(raw)) continue;
    said.push(raw);
  }
  return /\b(?:hit|reached) your usage limit\b/i.test(said.join('\n'));
}
// One Codex call the way a person makes it: the line on standard input, the
// automatic approver on, the event stream and the reply saved under callsDir.
function callCodex(o, c) {
  fs.mkdirSync(c.callsDir, { recursive: true });
  const file = (suffix) => path.join(c.callsDir, c.label + suffix);
  fs.writeFileSync(file('-line.txt'), c.line);
  const before = allowance(o);
  fs.writeFileSync(file('-allowance-before.txt'), before.text + '\n');
  const args = ['exec', '--approve-for-me', '--json', '-o', file('-last-message.txt')].concat(c.resume ? ['resume', c.resume, '-'] : ['-']);
  const seconds = Math.round((c.hours || 1) * 3600);
  const hasTimeout = spawnSync('timeout', ['--version'], { encoding: 'utf8' }).status === 0;
  const started = new Date();
  const out = fs.openSync(file('-events.jsonl'), 'w');
  const err = fs.openSync(file('-stderr.txt'), 'w');
  const r = hasTimeout
    ? spawnSync('timeout', ['--signal=TERM', '--kill-after=30', String(seconds), o.codex].concat(args), { cwd: c.cwd, input: c.line, stdio: ['pipe', out, err] })
    : spawnSync(o.codex, args, { cwd: c.cwd, input: c.line, stdio: ['pipe', out, err], timeout: seconds * 1000, killSignal: 'SIGTERM' });
  fs.closeSync(out);
  fs.closeSync(err);
  const ended = new Date();
  const timedOut = hasTimeout ? r.status === 124 || r.status === 137 : !!(r.error && r.error.code === 'ETIMEDOUT');
  const events = read(file('-events.jsonl'));
  const thread = /"type":"thread\.started","thread_id":"([^"]+)"/.exec(events);
  const after = allowance(o);
  fs.writeFileSync(file('-allowance-after.txt'), after.text + '\n');
  const exit = r.status === null ? -1 : r.status;
  fs.writeFileSync(file('-exit.txt'), 'exit ' + exit + '\nstarted ' + started.toISOString() + '\nended ' + ended.toISOString() + '\nmode ' + (c.resume ? 'resume ' + c.resume : 'new') + '\n');
  return {
    label: c.label, exit, timedOut, started: started.toISOString(), ended: ended.toISOString(),
    thread: thread ? thread[1] : (c.resume || null), reply: read(file('-last-message.txt')),
    refused: exit !== 0 && !timedOut && refusedForAllowance(events, read(file('-stderr.txt'))),
    allowanceBefore: before.text, allowanceAfter: after.text, resetsAt: resetOf(after),
  };
}

// A trust entry for one practice project in Codex's settings file, added once:
// Codex reads a project's own settings and rules only in a trusted project.
function trustProject(o, project) {
  if (!o.trust) return;
  const text = read(o.codexConfig);
  const head = '[projects.' + JSON.stringify(project) + ']';
  if (text.includes(head)) return;
  const block = '\n# Added ' + new Date().toISOString().slice(0, 10) + ' on the owner\'s yes (the plan for issues 314 and 316, answer 3): a\n'
    + '# practice project of the LLM Peer Review toolkit\'s Codex tries. Safe to delete\n# once that work is finished.\n' + head + '\ntrust_level = "trusted"\n';
  fs.mkdirSync(path.dirname(o.codexConfig), { recursive: true });
  fs.writeFileSync(o.codexConfig, text + (text === '' || text.endsWith('\n') ? '' : '\n') + block);
}

// --- what the rig prepares before a run -----------------------------------------
function practiceRepo(o) {
  if (o.repo) return o.repo;
  const saved = readJson(o.repoFile);
  return saved && saved.nameWithOwner ? saved.nameWithOwner : null;
}
function must(r, what) {
  if (r.status !== 0) throw new Error(what + ' failed: ' + (((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(-2).join(' ') || 'exit ' + r.status));
  return (r.stdout || '').trim();
}
const PREPARE = {
  // The practice repo on the host becomes `origin`, for a command that talks to it.
  origin(o, project) {
    const repo = practiceRepo(o);
    if (!repo) throw new Error('no practice repo: pass --repo <owner/name> or save the host\'s answer in ' + path.relative(REPO, o.repoFile));
    must(git(project, ['remote', 'add', 'origin', 'https://github.com/' + repo + '.git']), 'git remote add');
  },
  // The packages the copy's own scripts need (the browser script's), installed
  // where a person would install them, with no package script run.
  'script-packages'(o, project) {
    const r = spawnSync(process.env.PROBE_TRIES_NPM || 'npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--prefix', path.join(project, '.agents', 'tk', 'scripts')], { encoding: 'utf8', timeout: 600000 });
    must(r, 'npm install in .agents/tk/scripts');
  },
  // A side copy with one saved change and its landing file, for the landing
  // command: the branch worktree-1, cut from main, and reports/landing/worktree-1.md
  // in the form the merge rules give a branch that lands without a pull request.
  'side-copy-landing'(o, project) {
    const side = path.join(project, '.claude', 'worktrees', 'worktree-1');
    fs.mkdirSync(path.dirname(side), { recursive: true });
    must(git(project, ['worktree', 'add', '-q', '-b', 'worktree-1', side, 'HEAD']), 'git worktree add');
    const cut = must(git(project, ['rev-parse', 'HEAD']), 'git rev-parse');
    const record = spawnSync(process.execPath, [path.join(project, '.agents', 'tk', 'scripts', 'merge-check.js'), '--record-cut', 'worktree-1'], { cwd: project, env: CHILD_ENV, encoding: 'utf8' });
    must(record, 'merge-check.js --record-cut');
    fs.appendFileSync(path.join(side, 'README.md'), '\nA closed month is kept in the `archive/` folder, one file for each month.\n');
    must(git(side, ['add', '-A']), 'git add');
    must(git(side, ['commit', '-q', '-m', 'Say where a closed month is kept']), 'git commit');
    const landing = path.join(side, 'reports', 'landing', 'worktree-1.md');
    fs.mkdirSync(path.dirname(landing), { recursive: true });
    fs.writeFileSync(landing, 'Say where a closed month is kept\n\nOne sentence in the README says where a closed month is kept.\n\n## Decisions\n- None recorded\n\nCut from: ' + cut + '\n');
  },
};

// --- --run ---------------------------------------------------------------------
function earlierCount(tryDir, counted) {
  return names(path.join(tryDir, 'earlier')).filter(n => (counted ? /^attempt-\d+$/ : /^uncounted-\d+$/).test(n)).length;
}
function setAside(tryDir, kind) {
  const here = names(tryDir).filter(n => n !== 'earlier');
  if (!here.length) return;
  const base = path.join(tryDir, 'earlier');
  fs.mkdirSync(base, { recursive: true });
  let n = 1;
  while (fs.existsSync(path.join(base, kind + '-' + n))) n++;
  const to = path.join(base, kind + '-' + n);
  fs.mkdirSync(to);
  for (const name of here) fs.renameSync(path.join(tryDir, name), path.join(to, name));
}
function hostIssues(o, tryDir) {
  const repo = practiceRepo(o);
  if (!repo) return;
  const r = spawnSync(process.env.PROBE_TRIES_GH || 'gh', ['issue', 'list', '-R', repo, '--state', 'all', '--limit', '30', '--json', 'number,title,createdAt'], { encoding: 'utf8' });
  fs.writeFileSync(path.join(tryDir, 'host-issues.json'), r.status === 0 ? r.stdout : JSON.stringify({ error: (r.stderr || '').trim() }));
}
// One try of one command. Returns 'done', or 'refused' when Codex refused the
// call for its allowance (the try is then set aside, uncounted).
function runTry(o, fx, command) {
  const entry = fx.commands[command];
  if (!entry) usage('the fixtures name no command ' + command);
  const tryDir = path.join(o.root, command);
  const old = readJson(path.join(tryDir, 'try.json'));
  if (fs.existsSync(tryDir) && names(tryDir).some(n => n !== 'earlier')) setAside(tryDir, old && old.counted === false ? 'uncounted' : old ? 'attempt' : 'unfinished');
  const counted = !o.uncounted;
  if (counted && earlierCount(tryDir, true) >= MAX_COUNTED_TRIES) fail(command + ' has had its first try and three more; a fourth needs the owner');
  if (!counted && earlierCount(tryDir, false) >= MAX_UNCOUNTED_TRIES) fail(command + ' has had ' + MAX_UNCOUNTED_TRIES + ' reruns that do not count; another needs the owner');
  fs.mkdirSync(tryDir, { recursive: true });
  const started = new Date();
  const built = spawnSync(process.execPath, [path.join(__dirname, 'probe-practice.js'), tryDir, '--agents', 'codex'], { encoding: 'utf8' });
  if (built.status !== 0) fail('the practice project for ' + command + ' was not built: ' + ((built.stderr || built.stdout || '').trim().split('\n').pop()));
  const project = fs.realpathSync(path.join(tryDir, 'project'));
  for (const step of entry.prepare || []) {
    if (!PREPARE[step]) fail('the fixtures name a preparation this rig does not have: ' + step);
    try { PREPARE[step](o, project); } catch (e) { fail('preparing ' + command + ' (' + step + '): ' + e.message); }
  }
  trustProject(o, project);
  fs.copyFileSync(path.join(project, '.agents', 'tk', 'manifest.json'), path.join(tryDir, 'manifest.json'));
  const build = (/^Toolkit build: ([0-9a-f]{7,40})$/m.exec(read(path.join(tryDir, 'run.md'))) || [])[1] || '';
  const dirty = spawnSync('git', ['status', '--porcelain', '--', 'plugin', '.claude/commands', '.claude/skills', '.claude/agents', '.claude/scripts', 'seed', 'scripts/build-agents-layout.js'], { cwd: REPO, env: CHILD_ENV, encoding: 'utf8' });
  const record = { command, counted, attempt: earlierCount(tryDir, true) + 1, started: started.toISOString(), build, buildDirty: !!(dirty.stdout || '').trim(), codex: codexVersion(o), calls: [], typed: 0 };
  const callsDir = path.join(tryDir, 'calls');
  const used = new Set();
  let line = entry.line;
  let thread = null;
  let refused = false;
  for (let n = 1; line && n <= 1 + (entry.answers || []).length; n++) {
    const call = callCodex(o, { cwd: project, callsDir, label: 'call-' + n, line: line + '\n', resume: thread, hours: entry.hours });
    record.typed = n;
    record.calls.push({ label: call.label, exit: call.exit, timedOut: call.timedOut, started: call.started, ended: call.ended, allowanceBefore: call.allowanceBefore, allowanceAfter: call.allowanceAfter });
    if (call.refused) { refused = true; record.resetsAt = call.resetsAt; break; }
    if (call.exit !== 0 || call.timedOut) break;
    thread = call.thread;
    const next = (entry.answers || []).find((a, i) => !used.has(i) && new RegExp(a.when, 'i').test(call.reply) && !(a.unless && new RegExp(a.unless, 'i').test(call.reply)) && used.add(i));
    line = next ? next.line : null;
  }
  copySessions(o, project, started.getTime(), { own: path.join(tryDir, 'sessions'), helper: path.join(tryDir, 'helper-sessions'), approver: path.join(tryDir, 'approver-sessions') });
  record.model = (/"type":"thread_settings_applied"[^\n]*?"model":"([^"]+)"/.exec(filesUnder(path.join(tryDir, 'sessions')).map(read).join('\n')) || [])[1] || '';
  keepReplyFiles(entry.proof, tryDir);
  if ((entry.prepare || []).includes('origin')) hostIssues(o, tryDir);
  record.ended = new Date().toISOString();
  if (refused) {
    fs.writeFileSync(path.join(tryDir, 'refused.json'), JSON.stringify(record, null, 2) + '\n');
    setAside(tryDir, 'refused');
    return { refused: true, resetsAt: record.resetsAt };
  }
  fs.writeFileSync(path.join(tryDir, 'try.json'), JSON.stringify(record, null, 2) + '\n');
  return { refused: false };
}
function runAction(o, fx) {
  const all = Object.keys(fx.commands);
  const list = o.run === 'all' ? all.filter(c => o.again || !fs.existsSync(path.join(o.root, c, 'try.json'))) : [o.run];
  const states = routeStates(read(o.access));
  for (const command of list) {
    if (fx.commands[command] && fx.commands[command].limit && o.run === 'all') { console.log(command + ': skipped, the fixtures hold a limit line for it'); continue; }
    // A refused try is set aside uncounted, so the refusals have their own limit.
    for (let refusals = 1; ; refusals++) {
      const r = runTry(o, fx, command);
      if (!r.refused) break;
      const wait = r.resetsAt ? r.resetsAt * 1000 - Date.now() + 120000 : null;
      const when = r.resetsAt ? new Date(r.resetsAt * 1000).toISOString() : 'a time the figure does not give';
      if (wait === null || wait > o.maxWaitHours * 3600000 || refusals >= MAX_REFUSALS) {
        writeTable(o, fx);
        console.log(command + ': not run, Codex refused the call ' + (refusals >= MAX_REFUSALS ? refusals + ' times in a row' : 'because its allowance ran out') + '; it resets at ' + when);
        process.exit(3);
      }
      console.log(command + ': Codex refused the call because a window ran out; waiting until ' + when);
      sleepMs(Math.max(wait, 60000));
    }
    console.log(command + ': ' + rowFor(command, o, fx, states).result);
  }
  writeTable(o, fx);
  console.log('table: ' + shown(path.join(o.root, 'table.md')));
}

// --- --real-run ------------------------------------------------------------------
function writeRealRunLine(o, route, verdict) {
  const line = 'real run ' + route + ': ' + verdict;
  const text = read(o.realRuns) || '# Real runs of the routes (written by scripts/probe-tries.js --real-run)\n';
  const kept = text.split('\n').filter(l => !l.startsWith('real run ' + route + ': '));
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  fs.mkdirSync(path.dirname(o.realRuns), { recursive: true });
  fs.writeFileSync(o.realRuns, kept.concat([line, '']).join('\n'));
  console.log(line);
}
function realRunAction(o, fx) {
  const route = o.realRun;
  if (!ROUTES.includes(route)) usage('--real-run takes one of ' + ROUTES.join(', '));
  const entry = fx.realRuns[route];
  if (!entry) usage('the fixtures hold no real run for ' + route);
  if (routeStates(read(o.access))[route] !== 'shipped') return writeRealRunLine(o, route, 'not run, the route did not ship');
  if ((entry.prepare || []).includes('origin') && !practiceRepo(o)) return writeRealRunLine(o, route, 'not run, no practice repo');
  const runDir = path.join(path.dirname(o.realRuns), 'real-run-' + route);
  // --rescore reads the run already on disk again and makes no new call.
  if (o.rescore) {
    if (!fs.existsSync(path.join(runDir, 'try.json'))) fail('no real run of ' + route + ' is on disk to score again');
    return writeRealRunLine(o, route, realRunVerdict(runDir, entry));
  }
  if (fs.existsSync(runDir)) setAside(runDir, 'attempt');
  fs.mkdirSync(runDir, { recursive: true });
  const started = new Date();
  const built = spawnSync(process.execPath, [path.join(__dirname, 'probe-practice.js'), runDir, '--agents', 'codex'], { encoding: 'utf8' });
  if (built.status !== 0) fail('the practice project for the real run was not built: ' + ((built.stderr || built.stdout || '').trim().split('\n').pop()));
  const project = fs.realpathSync(path.join(runDir, 'project'));
  for (const step of entry.prepare || []) { try { PREPARE[step](o, project); } catch (e) { fail('preparing the real run (' + step + '): ' + e.message); } }
  trustProject(o, project);
  const call = callCodex(o, { cwd: project, callsDir: path.join(runDir, 'calls'), label: 'call-1', line: entry.line + '\n', hours: entry.hours });
  copySessions(o, project, started.getTime(), { own: path.join(runDir, 'sessions'), helper: path.join(runDir, 'helper-sessions'), approver: path.join(runDir, 'approver-sessions') });
  fs.writeFileSync(path.join(runDir, 'try.json'), JSON.stringify({ route, started: started.toISOString(), codex: codexVersion(o), calls: [{ label: call.label, exit: call.exit, timedOut: call.timedOut }] }, null, 2) + '\n');
  writeRealRunLine(o, route, realRunVerdict(runDir, entry));
}
// What one real run's files say: the route's script ran, the proof is there,
// and how many requests to leave the sandbox the run made.
// Whether a run's session files show a finished command that names the
// route's script, read the way the cycle scorer reads commands. A line that
// only quotes the script proves nothing: the rules text Codex loads at the
// start of every session names each one.
function ranScript(texts, uses) {
  const { recordsIn } = require('./probe-score.js');
  const pattern = new RegExp(uses);
  return texts.some(t => recordsIn(t).some(r => r.done && typeof r.command === 'string' && pattern.test(r.command)));
}
function realRunVerdict(runDir, entry) {
  const record = readJson(path.join(runDir, 'try.json'));
  const texts = [...filesUnder(path.join(runDir, 'sessions')), ...filesUnder(path.join(runDir, 'helper-sessions'))].map(read);
  const broken = record && (record.calls || []).find(c => c.timedOut || c.exit !== 0);
  if (!record || broken) return 'failed: ' + (!record ? 'no record of the run' : broken.timedOut ? 'the call was stopped at its time limit' : 'the call exited ' + broken.exit);
  if (entry.uses && !ranScript(texts, entry.uses)) return 'failed: the route\'s script was never run';
  const missing = missingProofs(entry.proof, runDir, record.started);
  if (missing.length) return 'failed: no ' + missing.join(', no ');
  const asked = requestsOf(runDir);
  if (asked === null) return 'unknown: no record of the approval requests';
  const n = asked.length;
  return n === 0 ? 'no request to leave the sandbox' : n + ' request' + (n === 1 ? '' : 's') + ' to leave the sandbox';
}

// --- --skills-list ---------------------------------------------------------------
// Ask Codex's app server, over standard input and output and with no model run,
// which skills it sees for a folder: the list its `$` picker is built from.
function skillsList(o) {
  return new Promise((resolve) => {
    const child = spawn(o.codex, ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const waiting = new Map();
    let buf = '';
    let nextId = 1;
    const send = (method, params) => { const id = nextId++; child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); return new Promise(r => waiting.set(id, r)); };
    const done = (code, lines) => { clearTimeout(timer); try { child.kill(); } catch (e) { /* already gone */ } resolve({ code, lines }); };
    const timer = setTimeout(() => done(1, ['skills list: Codex\'s app server did not answer in 60 seconds']), 60000);
    child.on('error', (e) => done(1, ['skills list: ' + o.codex + ' could not be started: ' + e.message]));
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      for (let nl = buf.indexOf('\n'); nl !== -1; nl = buf.indexOf('\n')) {
        const raw = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg; try { msg = JSON.parse(raw); } catch (e) { continue; }
        if (msg.id !== undefined && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
      }
    });
    (async () => {
      await send('initialize', { clientInfo: { name: 'probe-tries', title: 'probe tries', version: '0.0.0' } });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }) + '\n');
      const res = await send('skills/list', { cwds: [o.skillsList], forceReload: true });
      if (res.error) return done(1, ['skills list: ' + JSON.stringify(res.error).slice(0, 300)]);
      const data = (res.result && res.result.data) || [];
      const found = [];
      for (const entry of data) for (const s of entry.skills || []) if (s && s.name && s.enabled !== false) found.push(String(s.name));
      done(0, [...new Set(found)].sort().map(n => 'skill: ' + n));
    })();
  });
}

// --- --call -----------------------------------------------------------------------
function callAction(o) {
  if (!o.label || !o.lineFile) usage('--call needs --label and --line-file');
  const project = fs.realpathSync(o.cwd || path.join(o.call, 'project'));
  const root = fs.realpathSync(path.join(o.call, 'project'));
  const started = Date.now();
  const call = callCodex(o, { cwd: project, callsDir: o.call + '-calls', label: o.label, line: read(o.lineFile), resume: o.resume, hours: o.hours });
  const n = copySessions(o, root, started, { own: path.join(o.call, 'transcripts'), helper: path.join(o.call, 'transcripts', 'helpers'), approver: path.join(o.call + '-calls', 'approver-sessions') });
  console.log(o.label + ': exit ' + call.exit + (call.timedOut ? ' (stopped at its time limit)' : '') + (call.refused ? ' (refused: allowance)' : '') + '; session ' + (call.thread || 'unknown')
    + '; session files copied: ' + n.own + ' own, ' + n.helper + ' of helpers, ' + n.approver + ' of the approver');
  console.log('allowance: ' + call.allowanceAfter);
  process.exit(call.refused ? 3 : call.exit === 0 && !call.timedOut ? 0 : 1);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.skillsList) {
    const r = await skillsList(o);
    for (const l of r.lines) console.log(l);
    process.exit(r.code);
  }
  if (o.call) return callAction(o);
  const fx = loadFixtures(o.fixtures);
  if (o.run) return runAction(o, fx);
  if (o.realRun) return realRunAction(o, fx);
  const t = writeTable(o, fx);
  console.log('table: ' + shown(path.join(o.root, 'table.md')) + ' (' + t.rows.length + ' rows, ' + (t.final ? 'final' : 'not final') + ')');
  if (o.final && !t.final) { for (const s of t.stops) console.error('stops the final table: ' + s); process.exit(1); }
}

if (require.main === module) main();
// The Codex call and its records are shared with probe-review.js (issue #315),
// so a scored review keeps this rig's time limit, allowance record and wait for
// a reset instead of a copy of them.
module.exports = { approvalRequestsIn, requestsOf, classify, routeStates, ownFiles, currentAgainst, loadFixtures, realRunVerdict, sessionFilesFor, ROUTES,
  callCodex, copySessions, allowance, resetOf, codexVersion, MAX_REFUSALS };
