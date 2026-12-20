#!/usr/bin/env node
'use strict';
// Tests that the sentences several prompt files must carry word for word still
// agree (review fix R5, 2026-10-05): the disclosure line a dispatched finder may
// return (`NOT CHECKED: <one sentence>`), the nine project seam files under
// `.claude/toolkit/`, the reload-then-fallback sentence the commands share, and
// the PR parts, the kept-on-purpose key and the decisions file /merge relies on,
// and the check-at-source sentence the rules seed and the manual share (#241).
// Each of these lives in more than one file on purpose (an inlined fragment, a
// seed, a command that parses what another file tells a finder to emit), so an
// edit to one copy and not the others is exactly the drift this suite catches.
// The 312 cases also watch every paragraph that names the merge helper in its
// nine files: a sentence not in the record of today's sentences fails, naming
// the files without it, until it is pinned word for word at all nine (BESIDE)
// or listed as one file's own with a reason (BESIDE_OWN).
// Reads the source tree only. Run: node scripts/test-prompt-parity.js

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failures.push(name); console.log('  FAIL ' + name + (detail ? ' - ' + String(detail).slice(0, 400) : '')); }
}
// Every markdown file under the prompt folders, as [relative path, text].
function promptFiles() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.md')) out.push([rel, read(rel)]);
    }
  };
  for (const d of ['.claude/commands', '.claude/skills', '.claude/agents', '.claude/rules']) walk(d);
  return out;
}
const count = (text, needle) => text.split(needle).length - 1;

console.log('\n1. the NOT CHECKED line');
const format = read('.claude/skills/shared/dispatch-format.md');
const review = read('.claude/commands/review.md');
const disclosure = format.split(/\r?\n/).find(l => l.startsWith('**One optional line beside them: `NOT CHECKED: <one sentence>`.**'));
check('dispatch-format.md defines the line in one paragraph, as a disclosure with no ID, receipt or audit', !!disclosure && /it gets no ID, no receipt and no audit/.test(disclosure) && /never a `NOT CHECKED:` line; it is a finding/.test(disclosure));
check('review.md inlines dispatch-format.md whole, so the orchestrator parses the format the finder was given', /cat \.claude\/skills\/shared\/dispatch-format\.md/.test(review) && !review.includes(disclosure));
check('review.md keeps the line out of its parse-failure rule', /a `NOT CHECKED:` line beside the JSONL or `NO FINDINGS` is part of the format, not a parse failure/.test(review));
check('review.md sets each line aside for What I could not check, never as a finding', /Set each `NOT CHECKED:` line aside with its specialist's name for "What I could not check"/.test(review) && /each `NOT CHECKED:` line a specialist returned, and each `set aside` line Phase 3 kept, goes under the latter/.test(review));
check('report-format.md names the line among the could-not-check rows', /a `NOT CHECKED:` line a dispatched specialist returned/.test(read('.claude/skills/shared/report-format.md')));
check('the dispatch contract a finder preloads names the line as a disclosure, never a finding', /`NOT CHECKED:` lines beside them, as that format defines: a disclosure, never a finding/.test(read('.claude/skills/dispatch-contract/SKILL.md')));
const prompts = promptFiles();
const bareDisclosures = prompts.filter(([, t]) => /NOT CHECKED[^:]/.test(t.replace(/NOT CHECKED:/g, ''))).map(([f]) => f);
check('every prompt file that names the line spells it with its colon', bareDisclosures.length === 0, bareDisclosures.join(', '));

console.log('\n2. the project seam files');
const SEAMS = ['review-kinds.md', 'plan-gate.md', 'execute-gate.md', 'fix-rules.md', 'severity-anchors.md', 'do-not-report.md', 'checks.json', 'generated.json', 'issue-labels.md'];
const seamReadme = read('seed/toolkit-README.md');
check('the seed README lists the nine files under a heading that counts them', /## The nine files/.test(seamReadme) && SEAMS.every(s => seamReadme.includes('| `' + s + '` |')), SEAMS.filter(s => !seamReadme.includes('| `' + s + '` |')).join(', '));
const named = new Map();
for (const [file, text] of prompts) {
  for (const m of text.matchAll(/\.claude\/toolkit\/([A-Za-z-]+\.(?:md|json))/g)) {
    if (!named.has(m[1])) named.set(m[1], new Set());
    named.get(m[1]).add(file);
  }
}
// Two files in the folder are no seam: the README setup seeds, and the adoption
// record /tk:upgrade's stamp writes (issue #257).
const NOT_SEAMS = ['README.md', 'adoption.md'];
const unknown = [...named.keys()].filter(n => !NOT_SEAMS.includes(n) && !SEAMS.includes(n));
check('every seam a prompt file names is one of the nine, the README setup seeds, or the adoption record the stamp writes', unknown.length === 0, unknown.join(', '));
const unread = SEAMS.filter(s => !named.has(s));
check('each of the nine is read by at least one prompt file', unread.length === 0, unread.join(', '));
// Issue #221: the seventh seam is JSON, not prose, and its reader is the checks runner, called from the execute stage's test step.
check('checks.json is read by the runner call in execute.md, at the test step', /node \.claude\/scripts\/run-checks\.js --checks \.claude\/toolkit\/checks\.json --out/.test(read('.claude/commands/execute.md')));
const securityReaders = ['.claude/skills/review-security/SKILL.md', '.claude/skills/security-audit/SKILL.md', '.claude/skills/review-security-criteria/SKILL.md'];
check('the three security reviewers read do-not-report.md, right after the toolkit\'s own list', securityReaders.every(f => read(f).includes('.claude/toolkit/do-not-report.md')), securityReaders.filter(f => !read(f).includes('.claude/toolkit/do-not-report.md')).join(', '));
// The sentence moved from README.md to docs/EXTENDING.md on 2026-10-09, when the README became a front door and the manual moved into docs/.
check('the toolkit reference and the extending guide count the same nine files', /nine files in `\.claude\/toolkit\/`/.test(read('.claude/skills/shared/toolkit-reference.md')) && /Nine files in `\.claude\/toolkit\/`/.test(read('docs/EXTENDING.md')));
check('the extending guide lists checks.json', /^\| `checks\.json` \|/m.test(read('docs/EXTENDING.md')));
// Issue #232: the eighth seam is JSON too, read by the merge-check script through the merge rules.
check('the extending guide lists generated.json, and merge-rules.md defines it', /^\| `generated\.json` \|/m.test(read('docs/EXTENDING.md')) && read('.claude/skills/shared/merge-rules.md').includes('.claude/toolkit/generated.json'));
// Issue #268: the ninth seam replaces /create-issue's questions and labels instead of adding to them.
// Its read carries a label, because an absent file pastes Claude Code's "no output" note, and the
// command says what each host does with a label the repository lacks (GitLab creates it silently).
const createIssue = read('.claude/commands/create-issue.md');
check('create-issue reads the issue-labels seam under its label and states each host on a missing label', createIssue.includes('!`cat .claude/toolkit/issue-labels.md 2>/dev/null || true`') && createIssue.includes('(from `.claude/toolkit/issue-labels.md`)') && createIssue.includes('GitLab creates') && !createIssue.includes('makes the create command fail') && /^\| `issue-labels\.md` \|/m.test(read('docs/EXTENDING.md')));
// Issue #231 added rule M17, so the fix-rules sentence every loop stage carries counts to M17. It is
// pinned word for word so the next rule's sweep is one grep and a drift in one file is caught here.
const FIX_RULES = 'Additive only: they may add a precondition or an always-ask action, and a line that loosens or removes any of M1 to M17 is void.';
const FIX_RULES_SITES = prompts.filter(([, text]) => /\*\*Project fix rules\*\* \(from/.test(text)).map(([file]) => file);
check('nineteen prompt files carry the project fix rules paragraph', FIX_RULES_SITES.length === 19, FIX_RULES_SITES.length + ' found');
for (const file of FIX_RULES_SITES) check(file + ' carries the fix-rules sentence word for word, once', count(read(file), FIX_RULES) === 1, count(read(file), FIX_RULES) + ' found');
// Issue #285: /merge reads the project's fix rules like every other loop stage, so a
// project can add a yes before a landing (one that deletes files, say) in the supported
// seam, and a conflict it combined in an instruction file every session reads waits too.
const mergeCmd = read('.claude/commands/merge.md');
check('285: merge reads the project fix rules under its label', mergeCmd.includes('**Project fix rules** (from `.claude/toolkit/fix-rules.md`).')
  && count(mergeCmd, FIX_RULES) === 1 && mergeCmd.includes('!`cat .claude/toolkit/fix-rules.md 2>/dev/null || true`'));
const mergePromptBullet = (mergeCmd.split('\n').find((l) => l.includes('- **A prompt file** (a command, skill, agent or rules file; M9)')) || '');
check("285: merge's combined-file list names CLAUDE.md, CLAUDE.local.md and the add-on instruction files",
  mergePromptBullet.includes('`CLAUDE.md` at the root or in `.claude/`') && mergePromptBullet.includes('`CLAUDE.local.md`') && mergePromptBullet.includes('`.claude/toolkit/*.md` other than `README.md` and `adoption.md`'), mergePromptBullet.slice(0, 200));
// Review of #285 and #286: the verdict that lets a project fix rule stop a landing, and the
// overview that says so, are pinned, and every flag and output field the upgrade skill's
// earlier read names is one upgrade-audit.js has, so the wording cannot drift from the code.
const mergeVerdict = mergeCmd.split('\n').find((l) => l.includes('**The verdict.**')) || '';
check("285: merge's verdict pages on a project fix rule for a landing, and the overview says so",
  mergeVerdict.includes('project fix rule') && mergeVerdict.includes('for a landing') && mergeVerdict.includes('land on a yes')
    && mergeCmd.includes("meets one of the project's own fix rules"), mergeVerdict.slice(0, 200));
const upgradeSkill = read('.claude/skills/upgrade/SKILL.md');
const upgradeAudit = read('.claude/scripts/upgrade-audit.js');
const EARLIER_FLAGS = ['--earlier', '--out', '--earlier-adoption', '--earlier-declined'];
const EARLIER_FIELDS = ['offer', 'note', 'ranges', 'count'];
// A flag counts as named only whole: `--earlier` inside `--earlier-adoption` does not count.
const namesFlag = (text, f) => new RegExp(f.replace(/-/g, '\\-') + '(?![a-z-])').test(text);
const missingFlags = EARLIER_FLAGS.filter((f) => !namesFlag(upgradeSkill, f) || !upgradeAudit.includes("a === '" + f + "'"));
const missingFields = EARLIER_FIELDS.filter((k) => !upgradeSkill.includes('`' + k + '`') && !upgradeSkill.includes('<' + k + '>') || !new RegExp('\\b' + k + '[:,]').test(upgradeAudit.slice(upgradeAudit.indexOf('function printEarlier'))));
check('286: every earlier-read flag and field the upgrade skill names is one the script has',
  missingFlags.length === 0 && missingFields.length === 0, 'flags ' + JSON.stringify(missingFlags) + ', fields ' + JSON.stringify(missingFields));
// Written as a class, so this file never holds the old range as a literal a sweep would find.
const staleRule = prompts.filter(([, text]) => /M1 to M1[56]|M1-M1[56]/.test(text)).map(([file]) => file);
check('no prompt file still counts the loop rules to M15 or M16', staleRule.length === 0, staleRule.join(', '));

console.log('\n3. the reload-then-fallback sentence');
const SENTENCE = 'run `/reload-plugins` once (an agent added by a plugin install or update, or written this session, registers only after a reload)';
const SITES = [['.claude/commands/review.md', 2], ['.claude/commands/create-plan.md', 1], ['.claude/commands/index.md', 1], ['.claude/commands/execute.md', 1], ['.claude/commands/document.md', 1], ['.claude/commands/merge.md', 1], ['.claude/skills/shared/design-rules.md', 2]];
for (const [file, n] of SITES) check(file + ' carries the sentence word for word, ' + n + ' time' + (n === 1 ? '' : 's'), count(read(file), SENTENCE) === n, count(read(file), SENTENCE) + ' found');
check('model-routing.md, which every site points at, states the registration rule the sentence summarizes', /`\/reload-plugins`/.test(read('.claude/skills/shared/model-routing.md')) && /added by a plugin install or update/.test(read('.claude/skills/shared/model-routing.md')));

console.log('\n4. the merge helper sentence');
// Issue #211: every runner that combines JSONL from several workers hands the
// lines to merge-findings.js through one sentence, word for word, so the nine
// call sites cannot drift back into nine hand-written versions of the pass.
const MERGE = 'Write every finding line this run collected, the workers\' lines and any the runner authored itself, into `reports/receipts/<run-stamp>/work/findings.jsonl` with the Write tool (the run\'s own records folder, under the stamp this run\'s report carries: a restart clears the temp folder, and the run still needs this file), then run `node .claude/scripts/merge-findings.js` on that file, typed as literal words: its stdout is the deduplicated, sorted, numbered set (R1 onward, no gaps) and its stderr line carries the raw and merged counts.';
const MERGE_SITES = ['.claude/commands/review.md', '.claude/skills/upgrade/SKILL.md', '.claude/skills/shared/criteria-code.md', '.claude/skills/shared/criteria-commands.md', '.claude/skills/shared/criteria-copy.md', '.claude/skills/shared/criteria-plan.md', '.claude/skills/shared/criteria-ux.md', '.claude/skills/review-full/SKILL.md', '.claude/skills/security-audit/SKILL.md'];
for (const file of MERGE_SITES) check(file + ' carries the merge sentence word for word, once', count(read(file), MERGE) === 1, count(read(file), MERGE) + ' found');
// Review 2026-10-05, R2: the one judgment the helper leaves to the runner, a
// defect reported under two keys, is stated beside the merge sentence at every
// site in the review command's words, so a direct run re-keys the same way.
const REKEY = 'Two findings that describe one defect under different keys are the one judgment this pass leaves to you: before running the helper, give the later one the earlier one\'s `key` and record the merge in the report\'s dedup notes.';
for (const file of MERGE_SITES) check(file + ' carries the re-key sentence word for word, once', count(read(file), REKEY) === 1, count(read(file), REKEY) + ' found');
// Review of #310, R16 and R17: the merge helper sets aside a worker's text
// beside its findings, and every direct runner that hands lines to it (the
// review command says the same in its own words) says how to list that text,
// in one sentence kept word for word at every site.
const SET_ASIDE = 'A `set aside` line the helper prints on stderr is text a worker wrote beside its findings: list it under "What I could not check", with the worker\'s lens, when it names something the worker could not check, and drop a code fence, a sign-off or a summary of its own findings.';
const SET_ASIDE_SITES = ['.claude/skills/shared/criteria-code.md', '.claude/skills/shared/criteria-commands.md', '.claude/skills/shared/criteria-copy.md',
  '.claude/skills/shared/criteria-plan.md', '.claude/skills/shared/criteria-ux.md', '.claude/skills/review-full/SKILL.md', '.claude/skills/upgrade/SKILL.md',
  '.claude/skills/security-audit/SKILL.md'];
for (const file of SET_ASIDE_SITES) check(file + ' carries the set-aside sentence word for word, once', count(read(file), SET_ASIDE) === 1, count(read(file), SET_ASIDE) + ' found');
// Issue #316: the review's working files (the merged findings, one reviewer's
// own findings on a retry, each worker's checks file) live in the run's records
// folder, which a restart does not clear. Eleven places used to name a temp
// folder for them: the merge sentence at its nine sites, the retry sentence in
// the review command, and the checks file in the report rules. No prompt file
// may name either temp folder again.
{
  const WORK = 'reports/receipts/<run-stamp>/work/';
  const WORK_SITES = [...MERGE_SITES.map((f) => [f, f === '.claude/commands/review.md' ? 2 : 1]), ['.claude/skills/shared/report-format.md', 1]];
  const off = [];
  for (const [file, want] of WORK_SITES) {
    const n = count(read(file), WORK);
    if (n < want) off.push(siteShort(file) + ' names the records folder ' + n + ' time(s), not ' + want);
  }
  const temp = prompts.filter(([, text]) => /\/tmp\/review-(?:merge|checks)/.test(text)).map(([file]) => file);
  if (temp.length) off.push('still names a temp folder: ' + temp.join(', '));
  check('316: the review keeps its working files in the project', off.length === 0, off.join(' | '));
}

// Issue #312: the families whose paragraphs are watched for a sentence written
// at one site only. A family is the text its paragraphs name (`key`), its
// sites, and its pinned sentences, each held word for word once at its own
// sites (the family's when it names none). Pin a new sentence here and the case
// below holds it at every site; another family is one more entry.
const BESIDE = [{
  key: 'merge-findings.js',
  sites: MERGE_SITES,
  pinned: [{ text: MERGE }, { text: REKEY }, { text: SET_ASIDE, sites: SET_ASIDE_SITES }],
}];
// The sentences beside the merge helper on 2026-11-15, as besideRecord printed
// them: the starting record, written here by hand and never rewritten by a
// flag. A new sentence gets through only by being pinned in BESIDE above or by
// an entry in BESIDE_OWN, which takes a written reason.
// 2026-11-30, issue #316: the review command's retry sentence ("Whether a
// return parses is the merge helper's call") now writes into the run's records
// folder, so its fingerprint 7c691023e320 gave way to 3e38ec6e6a3d, by hand.
const BESIDE_RECORD = {
  'review': [
    '0a8ab2cc1b8c', '20f1e9419118', '3e38ec6e6a3d', '43a6a112a8cd', '50d3a6461095', '6a411b70b512',
    '87c1e7bf079f', 'a1457a1ed52e', 'b176ff66bb76', 'b8091983461f', 'bc288eea0c71', 'c5387b8e2347',
    'c9cf16eb0c6f', 'd0bfab10715c', 'de40b42eaaf0',
  ],
  'upgrade': [
    '0e2193630957', '0fa730002003', '1832c3df3549', '1b966b127526', '23f125922c3d', '296bc2afc474',
    '45abfb947d10', '4a7c32f651ad', '4ef631d0726a', '715dc6a503c4', '77fcdda6b055', '8badd6dea64f',
    'a10f378c443e', 'a6951961eb16', 'a7b09ebc9b06', 'ad8844dcf355', 'aeee5415c4c4', 'dce56c89d204',
  ],
  'criteria-code': ['a69aa4d4cf59'],
  'criteria-commands': ['a69aa4d4cf59'],
  'criteria-copy': ['a69aa4d4cf59'],
  'criteria-plan': ['a69aa4d4cf59'],
  'criteria-ux': ['a69aa4d4cf59'],
  'review-full': ['14ab16b60b49', '3a51d981d230'],
  'security-audit': ['7c8bb8e1e69d', 'b0c9e7f6edc9'],
};
// A sentence that belongs to one file only: { file: <short name>, fingerprint,
// text, why }, where why says why the other sites must not carry it.
const BESIDE_OWN = [
  { file: 'security-audit', fingerprint: '644e30117431', text: "Paste the dispatch contract (`.claude/skills/dispatch-contract/SKILL.md` with `.claude/skills/shared/dispatch-format.md`), the severity anchors (`.claude/skills/shared/severity-anchors.md`) and the finding contract (`.claude/skills/shared/finding-contract.md`) into each one's prompt with the How to Audit steps for its area (steps 1 and 5 for input, injection and external calls; step 2 for auth and access control; steps 3 and 4 for secrets and crypto) below, and tell it to edit no file: its findings then come back as JSONL with the receipts M2's first tier runs.", why: 'only the deep security audit pastes these files into general helpers of its own from this paragraph' },
  // Issue 334: the review command's paragraph on a finding the owner settled.
  { file: 'review', fingerprint: '674beffa4850', text: "When the owner settles a finding (M5: they chose a smaller fix than it asked for, or answered \"leave it as it is\" after two failed rounds), its latest result in its round must already read NOT FIXED.", why: 'only the review command writes a Digest and hands off through the check this paragraph names; the settle rule itself is M5, which every fix loop reads' },
  { file: 'review', fingerprint: '8ba6c25d67b5', text: "Write what stays open, in plain words, and their answer in quotes into `reports/receipts/<run-stamp>/settled-<ID>.txt` with the Write tool, then run `node .claude/scripts/merge-findings.js --settle --ledger reports/receipts/<run-stamp>/ledger.json --id <ID> --left-open-file reports/receipts/<run-stamp>/settled-<ID>.txt`, typed as literal words (M16), and record the checkpoint after it (M4); a smaller fix the owner chose stays in that checkpoint.", why: 'only the review command writes a Digest and hands off through the check this paragraph names; the settle rule itself is M5, which every fix loop reads' },
  { file: 'review', fingerprint: '66f69ae1d747', text: "A later `--verify` call that names a settled finding, with `--owner-try` or without, is refused (`settled`) and writes nothing, so no further round opens for it.", why: 'only the review command writes a Digest and hands off through the check this paragraph names; the settle rule itself is M5, which every fix loop reads' },
  { file: 'review', fingerprint: '561b8537a4ec', text: "Its Digest line takes DECIDED, never FIXED: `- R<n>: DECIDED - <what the owner chose, and what stays open> - <the owner's answer>`.", why: 'only the review command writes a Digest and hands off through the check this paragraph names; the settle rule itself is M5, which every fix loop reads' },
  { file: 'review', fingerprint: 'bfa3539653d0', text: "Item 7's check passes a settled finding with a note that names it and what stays open, and the line that announces the hand-off to `/document` names each settled finding and what stays open.", why: 'only the review command writes a Digest and hands off through the check this paragraph names; the settle rule itself is M5, which every fix loop reads' },
];
for (const fam of BESIDE) {
  const off = [];
  for (const p of fam.pinned) for (const file of p.sites || fam.sites) if (count(read(file), p.text) !== 1) off.push(siteShort(file) + ' (' + count(read(file), p.text) + '): ' + p.text.slice(0, 60));
  check('312: every sentence pinned beside ' + fam.key + ' is held word for word once at each of its sites', off.length === 0, off.join(' | '));
}

// The short name a site goes by in the record, the own list and a failure
// message: the file name without .md, or its folder's name for a SKILL.md.
function siteShort(rel) {
  const parts = rel.split('/');
  const base = parts[parts.length - 1];
  return base === 'SKILL.md' ? parts[parts.length - 2] : base.replace(/\.md$/, '');
}

// The sentences beside a family's key in one file's text, each { fp, text }:
// a paragraph is one line, and a line that names the key loses its list marker
// and the family's pinned sentences, then is cut into sentences. A sentence
// ends at . ! or ? (closing marks may follow) before a blank, except after
// e.g., i.e., etc., vs. or a single letter. Its fingerprint is the first 12
// hex characters of the SHA-256 of its text with runs of blank space made one.
// A replay loads this function, besideRecord, besideMisses and BESIDE by
// compiling this file at its own path with one export line appended and
// process.exit stubbed, so the line is reached (the #300 lesson).
function besideSentences(text, family) {
  const crypto = require('crypto');
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.includes(family.key)) continue;
    let rest = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
    for (const p of family.pinned) rest = rest.split(p.text).join('\n');
    for (const piece of rest.split('\n')) {
      const end = /[.!?][)\]*"'`]*(?=\s+\S)/g;
      let from = 0;
      let m;
      const cuts = [];
      while ((m = end.exec(piece))) {
        const word = (/\S+$/.exec(piece.slice(from, m.index + 1)) || [''])[0].replace(/^[(*_`"']+/, '');
        if (/^(?:e\.g|i\.e|etc|vs)\.$/i.test(word) || /^[A-Za-z]\.$/.test(word)) continue;
        cuts.push(piece.slice(from, m.index + m[0].length));
        from = m.index + m[0].length;
      }
      cuts.push(piece.slice(from));
      for (const c of cuts) {
        const norm = c.replace(/\s+/g, ' ').trim();
        if (norm) out.push({ fp: crypto.createHash('sha256').update(norm).digest('hex').slice(0, 12), text: norm });
      }
    }
  }
  return out;
}

// A record of every sentence beside the family's key, from file texts
// ({ path: text }): { <short name>: [fingerprint, ...] }, sorted.
function besideRecord(files, family) {
  const rec = {};
  for (const site of family.sites) rec[siteShort(site)] = [...new Set(besideSentences(files[site] || '', family).map((s) => s.fp))].sort();
  return rec;
}

// The misses in file texts against a record and an own list, in site order:
// { kind: 'new', file, fp, text, without } for a sentence in neither (`without`
// names the sites that lack it); { kind: 'no-reason' } for an own entry with no
// reason; { kind: 'stale' } for an own entry whose sentence is not in its file.
// A record fingerprint whose sentence is gone is ignored: the record only lets
// sentences through. That is safe: the record is kept per file, so such a
// sentence can pass again only in the file where it was already accepted, while
// a new sentence, or a recorded one put into another file, still fails. Failing
// on a gone sentence instead would break this test on every rewording in the
// nine files (kept on the owner's word, review of #312, 2026-11-15).
function besideMisses(files, family, record, own) {
  const at = {};
  for (const site of family.sites) at[siteShort(site)] = besideSentences(files[site] || '', family);
  const has = (short, fp) => (at[short] || []).some((s) => s.fp === fp);
  const misses = [];
  const allowed = new Set();
  for (const o of own) {
    const entry = { file: o && o.file, fp: o && o.fingerprint, text: o && o.text };
    if (!o || typeof o.why !== 'string' || !o.why.trim()) misses.push(Object.assign({ kind: 'no-reason' }, entry));
    else if (!has(o.file, o.fingerprint)) misses.push(Object.assign({ kind: 'stale' }, entry));
    else allowed.add(o.file + ' ' + o.fingerprint);
  }
  for (const short of Object.keys(at)) {
    const known = new Set(record[short] || []);
    const seen = new Set();
    for (const s of at[short]) {
      if (seen.has(s.fp) || known.has(s.fp) || allowed.has(short + ' ' + s.fp)) continue;
      seen.add(s.fp);
      misses.push({ kind: 'new', file: short, fp: s.fp, text: s.text, without: Object.keys(at).filter((o) => o !== short && !has(o, s.fp)) });
    }
  }
  return misses;
}

// One miss, in one line under the suite's 400-character detail limit.
function besideDetail(m) {
  const said = '"' + String(m.text || '').slice(0, 100) + '"';
  if (m.kind === 'no-reason') return 'own entry ' + m.file + ' ' + m.fp + ' has no reason: ' + said;
  if (m.kind === 'stale') return 'own entry ' + m.file + ' ' + m.fp + ' names a sentence no longer in its file: ' + said;
  if (!m.without.length) return said + ' is new in every file but not pinned: pin it in BESIDE';
  return said + ' is new in ' + m.file + ', not in ' + m.without.join(', ')
    + '; write it in all and pin it, or add to BESIDE_OWN {file: \'' + m.file + '\', fingerprint: \'' + m.fp + '\', text, why}';
}
const byHand = prompts.filter(([, t]) => /Assign R-IDs yourself|assigns Finding IDs after dedup|combine and renumber their findings/.test(t)).map(([f]) => f);
check('no prompt file keeps the old by-hand wording of the pass', byHand.length === 0, byHand.join(', '));
const describers = ['.claude/skills/shared/finding-id-system.md', '.claude/skills/shared/dispatch-format.md', '.claude/skills/shared/hitl-loop.md'];
check('the three fragments that describe the pass name the helper', describers.every(f => read(f).includes('merge-findings.js')), describers.filter(f => !read(f).includes('merge-findings.js')).join(', '));
check('the helper exists where the sentence points', fs.existsSync(path.join(REPO, '.claude/scripts/merge-findings.js')));
// Issue #312: a sentence written beside the merge helper at one of the nine
// files, when the other eight needed it too (#211, and #310's set-aside
// sentence in review.md, 20 lines above the pinned one). Every sentence in a
// paragraph that names the helper must be in the record of today's sentences,
// pinned word for word at every site, or listed as one file's own with a
// reason. Each case runs in its own try, so a case that throws fails by name.
{
  const siteText = () => Object.fromEntries(MERGE_SITES.map((f) => [f, read(f)]));
  const family = () => BESIDE[0];
  const MADE_UP = 'A made-up sentence about the helper lands at one file only.';
  // A copy of the files with `extra` appended to the first paragraph naming the
  // helper in each file `onlyIn` lists (every site when it is omitted).
  const withSentence = (extra, onlyIn) => {
    const files = siteText();
    for (const f of onlyIn || MERGE_SITES) {
      const lines = files[f].split('\n');
      const at = lines.findIndex((l) => l.includes('merge-findings.js'));
      lines[at] = lines[at].replace(/\s*$/, ' ' + extra);
      files[f] = lines.join('\n');
    }
    return files;
  };
  const shown = (misses) => misses.length + ' miss(es): ' + misses.slice(0, 2).map(besideDetail).join(' || ');
  const attempt = (name, fn) => {
    try { const [cond, detail] = fn(); check(name, cond, detail); }
    catch (e) { check(name, false, 'threw: ' + (e && e.message)); }
  };

  attempt('312: every sentence beside the merge helper is accepted, pinned or listed as one file\'s own', () => {
    const misses = besideMisses(siteText(), family(), BESIDE_RECORD, BESIDE_OWN);
    return [misses.length === 0, shown(misses)];
  });
  attempt('312: mutation: a new sentence at one file is named with the files without it', () => {
    const misses = besideMisses(withSentence(MADE_UP, ['.claude/skills/shared/criteria-ux.md']), family(), BESIDE_RECORD, BESIDE_OWN);
    const m = misses[0] || {};
    return [misses.length === 1 && m.kind === 'new' && m.file === 'criteria-ux' && m.text === MADE_UP
      && JSON.stringify(m.without) === JSON.stringify(MERGE_SITES.map(siteShort).filter((s) => s !== 'criteria-ux')) && besideDetail(m).includes('criteria-ux'), shown(misses)];
  });
  attempt('312: the 310 slip is caught when its sentence is not in the record', () => {
    const slip = besideSentences(read('.claude/commands/review.md'), family()).find((s) => s.text.startsWith('Text a specialist wrote beside its findings is not a parse failure either'));
    if (!slip) return [false, 'the sentence is not beside the helper in review.md'];
    const record = Object.assign({}, BESIDE_RECORD, { review: (BESIDE_RECORD.review || []).filter((fp) => fp !== slip.fp) });
    const misses = besideMisses(siteText(), family(), record, BESIDE_OWN);
    return [misses.length === 1 && misses[0].file === 'review' && misses[0].text === slip.text && misses[0].without.length === 8, shown(misses)];
  });
  attempt('312: a reworded sentence counts as new', () => {
    const files = siteText();
    files['.claude/commands/review.md'] = files['.claude/commands/review.md'].replace('Text a specialist wrote beside its findings', 'Text a worker wrote beside its findings');
    const misses = besideMisses(files, family(), BESIDE_RECORD, BESIDE_OWN);
    return [misses.length === 1 && misses[0].file === 'review' && misses[0].text.startsWith('Text a worker wrote beside its findings'), shown(misses)];
  });
  attempt('312: an own entry with no reason is refused', () => {
    const files = withSentence(MADE_UP, ['.claude/commands/review.md']);
    const fp = (besideSentences(files['.claude/commands/review.md'], family()).find((s) => s.text === MADE_UP) || {}).fp;
    const refused = besideMisses(files, family(), BESIDE_RECORD, BESIDE_OWN.concat([{ file: 'review', fingerprint: fp, text: MADE_UP, why: ' ' }]));
    const let_through = besideMisses(files, family(), BESIDE_RECORD, BESIDE_OWN.concat([{ file: 'review', fingerprint: fp, text: MADE_UP, why: 'only the review command runs this pass' }]));
    return [!!fp && refused.some((m) => m.kind === 'no-reason') && refused.some((m) => m.kind === 'new' && m.text === MADE_UP) && let_through.length === 0,
      'refused: ' + shown(refused) + ' | with a reason: ' + shown(let_through)];
  });
  attempt('312: an own entry whose sentence is gone is refused as stale', () => {
    const misses = besideMisses(siteText(), family(), BESIDE_RECORD, BESIDE_OWN.concat([{ file: 'review', fingerprint: '000000000000', text: 'a sentence since removed', why: 'was the review command\'s own' }]));
    return [misses.length === 1 && misses[0].kind === 'stale' && misses[0].file === 'review', shown(misses)];
  });
  attempt('312: a sentence at all nine files that is not pinned still fails', () => {
    const files = withSentence(MADE_UP);
    const misses = besideMisses(files, family(), BESIDE_RECORD, BESIDE_OWN);
    const pinned = Object.assign({}, family(), { pinned: family().pinned.concat([{ text: MADE_UP }]) });
    const afterPin = besideMisses(files, pinned, BESIDE_RECORD, BESIDE_OWN);
    return [misses.length === 9 && misses.every((m) => m.kind === 'new' && m.without.length === 0 && /pin/.test(besideDetail(m))) && afterPin.length === 0,
      shown(misses) + ' | pinned: ' + shown(afterPin)];
  });
}
// Issues #267 and #272: the re-verify round runs through merge-findings.js
// --verify, and the fix-verifier agent quotes the two sentences of M3 it
// applies, the trust order and the verifier instruction, word for word and once
// each, with none of the runner's steps (no `--mechanical` in the file), so the
// rule and the agent cannot drift apart and the agent never reads the runner's
// procedure as its own. The bullet must name the mode, so this case fails on
// the pair that predates it rather than passing on any two matching copies.
{
  const m3 = (read('.claude/skills/shared/hitl-loop.md').split('\n').find((l) => l.startsWith('- **M3.')) || '').replace(/^- /, '');
  const agent = read('.claude/agents/fix-verifier.md');
  const TRUST = 'Trust order for verification signals: a runnable check first, a different model second, a fresh same-model context last.';
  const { M3_INSTRUCTION } = require(path.join(REPO, '.claude', 'scripts', 'merge-findings.js'));
  check('the fix-verifier agent quotes the M3 trust order and the verifier instruction once each, and none of the runner steps',
    m3.length > 0 && m3.includes('merge-findings.js --verify') && m3.includes(TRUST) && m3.includes(M3_INSTRUCTION)
      && count(agent, TRUST) === 1 && count(agent, M3_INSTRUCTION) === 1 && !agent.includes('--mechanical'),
    m3.length ? 'trust order in the agent: ' + count(agent, TRUST) + ', instruction: ' + count(agent, M3_INSTRUCTION) + ', --mechanical in the agent: ' + agent.includes('--mechanical') + '; the bullet names the mode: ' + m3.includes('merge-findings.js --verify') : 'no M3 bullet found');
  // R3 of the #272 review: the 450-word bar on M3 was measured by hand when the
  // rule was trimmed (814 -> 432); this case holds it, so a rule that grows back
  // past the bar fails here instead of passing every check.
  const m3Words = m3.split(/\s+/).filter(Boolean).length;
  check('the M3 bullet stays at or under 450 words (#272)', m3Words > 0 && m3Words <= 450, m3Words + ' words');
}
// R7 of the #288 review: the owner's one extra try (#294) is three things that
// must stay in step. M5 tells the runner which answer the page offers and which
// flag a yes adds, the script takes that flag, and the digest line carries the
// mark. A rule edit that drops one of the three phrases fails here.
{
  const m5 = read('.claude/skills/shared/hitl-loop.md').split('\n').find((l) => l.startsWith('- **M5.')) || '';
  const phrases = ['"try once more"', '`--owner-try <ID>`', "`(round 3, the owner's choice)`"];
  const missing = phrases.filter((p) => !m5.includes(p));
  const flagTaken = read('.claude/scripts/merge-findings.js').includes("'--owner-try'");
  check('M5 names the owner\'s one extra try: the answer "try once more", the --owner-try flag the script takes, and the round 3 mark on the digest line (#294)',
    m5.length > 0 && missing.length === 0 && flagTaken,
    m5.length ? 'missing from M5: ' + (missing.join(', ') || 'nothing') + '; the script takes --owner-try: ' + flagTaken : 'no M5 paragraph found');
}
// Issue 334, the twin of the case above: the page's other answer, "leave it as
// it is", settles the finding, M5 names the call that records it, and the
// script takes that flag. A rule edit that drops either phrase, or a script
// that loses the flag, fails here. The expected words are literals.
{
  const m5 = read('.claude/skills/shared/hitl-loop.md').split('\n').find((l) => l.startsWith('- **M5.')) || '';
  const phrases = ['"leave it as it is"', 'merge-findings.js --settle --ledger reports/receipts/<run-stamp>/ledger.json --id <ID> --left-open-file <file>'];
  const missing = phrases.filter((p) => !m5.includes(p));
  const flagTaken = read('.claude/scripts/merge-findings.js').includes("'--settle'");
  check('334: the two-rounds rule names the settled answer and the script takes it',
    m5.length > 0 && missing.length === 0 && flagTaken,
    m5.length ? 'missing from M5: ' + (missing.join(', ') || 'nothing') + '; the script takes --settle: ' + flagTaken : 'no M5 paragraph found');
}

console.log('\n5. the merge parts (#232)');
// /document writes the PR body parts, merge-rules.md defines them, and /merge
// reads them back through merge-check.js; /merge writes the kept-on-purpose key
// merge-rules.md defines and merge-check.js reads; and the decisions file the
// script writes has the two headings the decision-checker agent is told to read.
const RULES = read('.claude/skills/shared/merge-rules.md');
const DOC = read('.claude/commands/document.md');
const MERGE_CMD = read('.claude/commands/merge.md');
const CHECKER = read('.claude/agents/decision-checker.md');
const MC_SRC = read('.claude/scripts/merge-check.js');
const mc = require(path.join(REPO, '.claude', 'scripts', 'merge-check.js'));
const PARTS = ['## Decisions', '## Changelog', 'Cut from:'];
for (const [file, text] of [['merge-rules.md', RULES], ['document.md', DOC]]) check(file + ' names the three PR parts', PARTS.every(p => text.includes(p)), PARTS.filter(p => !text.includes(p)).join(', '));
check('merge.md inlines merge-rules.md and host-cli.md, so it reads the parts and the host rows from their one home', MERGE_CMD.includes('!`cat .claude/skills/shared/merge-rules.md`') && MERGE_CMD.includes('!`cat .claude/skills/shared/host-cli.md`'));
const SHA = 'a'.repeat(40);
const body = 'Summary.\n\n## Decisions\n- Go right - the map says so\n\n## Changelog\n````markdown\n- Right turns.\n````\n\nCut from: ' + SHA + '\n';
const got = mc.parseBody(body);
check('merge-check.js reads back the three parts written the way merge-rules.md lays them out', got.decisions === '- Go right - the map says so' && got.changelog === '- Right turns.' && got.cutFrom === SHA, JSON.stringify(got));
const KEY = 'Kept on purpose: <short sha of the commit that added the line> <file>: <line text>';
check('merge-rules.md defines the kept-on-purpose key, and merge.md writes it into the landing message', RULES.includes(KEY) && MERGE_CMD.includes('`Kept on purpose:` line'));
const kept = mc.parseKept('Kept on purpose: abc1234 src/app.js: return \'alpha v2 (A: faster)\';');
check('merge-check.js reads a kept line in that key, file and text apart', kept.length === 1 && kept[0].sha === 'abc1234' && kept[0].file === 'src/app.js' && kept[0].text === 'return \'alpha v2 (A: faster)\';', JSON.stringify(kept));
for (const [file, text] of [['decision-checker.md', CHECKER], ['merge-rules.md', RULES], ['merge-check.js', MC_SRC]]) check(file + ' names the decisions file\'s two headings', text.includes('## This PR') && text.includes('## Landing '), file);
check('merge.md dispatches the decision-checker by name with no model, and document.md names /merge', /subagent_type=decision-checker/.test(MERGE_CMD) && /no model parameter/.test(MERGE_CMD) && DOC.includes('`/merge <N>`'));

// The review command copies the browser helper's port list; hold the two equal.
{
  const inReview = ((/for p in ((?:\d+ ?)+); do/.exec(read('.claude/commands/review.md')) || [])[1] || '').trim().split(/\s+/).filter(Boolean);
  const inHelper = ((/defaultPorts:\s*\[([^\]]+)\]/.exec(read('.claude/scripts/browse.js')) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
  check('the review command probes the same ports as the browser helper', inReview.length > 0 && inReview.join(' ') === inHelper.join(' '), inReview.join(' ') + ' against ' + inHelper.join(' '));
}

console.log('\n6. the check-at-source sentence (#241)');
// Issue #241: one sentence in the seeded rules file's Self-Service paragraph
// says a claim with a checkable source is checked there before it is stated.
// The manual's "Check at the source" part carries it word for word, and so
// must the plugin's emitted seed, which is what a downstream project receives;
// the two stages that point to the part name it. The sentence is read from the
// rules seed rather than written here, so this suite pins its two anchor
// phrases and its agreement across files, not its exact wording.
{
  const rulesText = read('.claude/rules/toolkit.md');
  const selfService = (/^## Self-Service\r?\n\r?\n([^\r\n]+)/m.exec(rulesText) || [])[1] || '';
  const anchored = selfService.split(/(?<=\.)\s+(?=[A-Z])/).filter(s => s.includes('checkable source') && s.includes('from memory'));
  const sentence = anchored.length === 1 ? anchored[0] : '';
  check('241: the rules seed\'s Self-Service paragraph holds one sentence with "checkable source" and "from memory"', sentence !== '', anchored.length + ' found');
  const manual = read('.claude/skills/shared/toolkit-reference.md');
  const part = (/^### Check at the source\r?\n([\s\S]*?)(?=^###? |^<\/guidelines>)/m.exec(manual) || [])[1] || '';
  check('241: the manual\'s Check at the source part carries that sentence word for word, once', sentence !== '' && count(part, sentence) === 1, part ? count(part, sentence) + ' found' : 'no "### Check at the source" part');
  check('241: the manual\'s Check at the source part points the run-it shape to M16', /\bM16\b/.test(part));
  for (const file of ['.claude/commands/explore.md', '.claude/commands/execute.md']) check('241: ' + file + ' names "Check at the source"', read(file).includes('"Check at the source"'));
  const emitted = read('plugin/seed/rules-toolkit.md');
  check('241: the emitted plugin seed carries that sentence word for word, once', sentence !== '' && count(emitted, sentence) === 1, sentence ? count(emitted, sentence) + ' found' : 'no sentence in the rules seed');
  const mutatedPart = part.replace(sentence, sentence.replace(/\bchecked\b/, 'verified'));
  check('241: mutation: one changed word in the manual\'s copy trips the word-for-word check', sentence !== '' && mutatedPart !== part && count(mutatedPart, sentence) === 0);
}

// 275: the explore gate matches the three reach labels literally (REACH_LABELS
// in session-init.js), and three prompt files spell them out for the model that
// writes the summary, so a label that drifts in one place fails the chain in
// every project. Read the code's list and hold each prompt copy to it.
{
  const gate = read('.claude/scripts/session-init.js');
  const m = /const REACH_LABELS = \[([^\]]+)\];/.exec(gate);
  const labels = m ? m[1].split(',').map(s => s.trim().replace(/^"|"$/g, '')) : [];
  const EXPECTED = ['Other installs', 'Other sessions and unreleased work', 'What the user gets back'];
  check('275: session-init.js names the three reach labels M14 fixes', labels.join('|') === EXPECTED.join('|'), labels.join(' | '));
  for (const file of ['.claude/skills/shared/hitl-stages.md', '.claude/commands/explore.md', '.claude/commands/create-plan.md']) {
    const text = read(file).toLowerCase();
    const missing = labels.filter(l => !text.includes(l.toLowerCase()));
    check('275: ' + file + ' spells every reach label the gate matches', labels.length === 3 && missing.length === 0, missing.length ? 'missing: ' + missing.join(' | ') : '');
  }
}

// 8.0.0: Claude Code swaps any single pasted command output over about 30,000
// bytes for a 2 KB preview (measured 2026-10-13: 30,000 arrived whole, 30,500
// did not), so a file a command or skill pastes whole with an inline cat must
// stay under that, with margin. hitl-loop.md crossed it at 7.6.3 and the
// review commands saw only its first 2 KB until the 8.0.0 split.
const PASTE_LIMIT = 28500;
{
  const walk = (dir) => fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(dir + '/' + e.name) : e.name.endsWith('.md') ? [dir + '/' + e.name] : []);
  const pasted = new Set();
  for (const f of [...walk('.claude/commands'), ...walk('.claude/skills')]) {
    for (const m of read(f).matchAll(/!`cat ([^ `]+)[^`]*`/g)) pasted.add(m[1]);
  }
  const over = [...pasted].filter(rel => fs.existsSync(path.join(REPO, rel))).map(rel => [rel, fs.statSync(path.join(REPO, rel)).size]).filter(([, size]) => size > PASTE_LIMIT);
  check('every file a command or skill pastes whole is at most ' + PASTE_LIMIT + ' bytes (' + pasted.size + ' pasted files)', pasted.size > 10 && over.length === 0, over.map(([rel, size]) => rel + ' ' + size).join(', '));
}
// The upgrade audit's C-19 (issue #244) holds a project's own pasted files in
// .claude/toolkit/ to the same limit, so the two numbers must never drift.
{
  const limitDrift = (text) => {
    const m = /^const PASTE_LIMIT = (\d+);/m.exec(text);
    return !m ? 'no PASTE_LIMIT line in upgrade-audit.js' : Number(m[1]) !== PASTE_LIMIT ? 'upgrade-audit.js has ' + m[1] + ', this guard ' + PASTE_LIMIT : '';
  };
  const auditText = read('.claude/scripts/upgrade-audit.js');
  check('paste limit: upgrade-audit.js uses the same limit as this guard', limitDrift(auditText) === '', limitDrift(auditText));
  const mutated = auditText.replace(/^const PASTE_LIMIT = \d+;/m, 'const PASTE_LIMIT = ' + (PASTE_LIMIT + 1) + ';');
  check('paste limit: mutation: a different number in upgrade-audit.js trips the check', mutated !== auditText && limitDrift(mutated) !== '', limitDrift(mutated));
}

// --- the cycle page's time section (issue #248, review R6) ----------------------
// /document pastes two scripts' outputs into timeBreakdown under two keys it
// names in prose, and the shell reads them by name. Nothing else ties the two,
// so a rename on either side would leave the section silently empty. The keys
// are read from document.md's own sentence and looked up in the shell.
{
  const SHELL = read('.claude/skills/shared/shells/document-shell.html');
  const keysDrift = (doc, shell) => {
    const m = /set `timeBreakdown` to `\{"(\w+)": <the first JSON>, "(\w+)": <the second JSON>\}`/.exec(doc);
    if (!m) return 'document.md no longer names the two timeBreakdown keys in its usual sentence';
    const missing = [m[1], m[2]].filter((k) => !new RegExp('\\btb\\.' + k + '\\b').test(shell));
    return missing.length ? 'document-shell.html does not read ' + missing.map((k) => 'tb.' + k).join(' or ') : '';
  };
  check('time section: the two keys document.md writes are the keys document-shell.html reads', keysDrift(DOC, SHELL) === '', keysDrift(DOC, SHELL));
  const renamedShell = SHELL.replace(/tb\.testCost/g, 'tb.testRuns');
  const renamedDoc = DOC.replace('"testCost": <the second JSON>', '"cost": <the second JSON>');
  check('time section: mutation: a key renamed on either side trips the check',
    keysDrift(DOC, renamedShell) !== '' && keysDrift(renamedDoc, SHELL) !== '', keysDrift(DOC, renamedShell) + ' | ' + keysDrift(renamedDoc, SHELL));
}

// --- /cloud: typed only, never a launch Claude can start (issue #263) ----------
// The skill hands a self-contained brief to a Claude Code cloud session. Claude
// Code refuses to start one from Claude's own shell ("interactive only"), so the
// skill writes a start.sh beside the brief and the user runs it from a terminal.
// These cases pin what keeps that safe: the skill never loads on its own, no
// copy of it pre-approves a command that could start a session (the plugin build
// adds a grant for every toolkit script a skill runs, and allowed-tools grants
// whatever it lists), the start line puts the task text right after --cloud
// (which takes it as its own value), both briefs carry the rules that keep a
// cloud copy from pushing anything, and the plugin carries the briefs where its
// skill reads them. Missing files read as empty, so they fail here, not crash.
{
  const optional = (rel) => (fs.existsSync(path.join(REPO, rel)) ? read(rel) : '');
  const SRC = optional('.claude/skills/cloud/SKILL.md');
  const PLUG = optional('plugin/skills/cloud/SKILL.md');
  const BRIEFS = ['research-brief.md', 'review-brief.md'];
  const frontmatter = (text) => (/^---\r?\n([\s\S]*?)\r?\n---/.exec(text) || [])[1] || '';
  const typedOnly = (text) => /^disable-model-invocation:\s*true\s*$/m.test(frontmatter(text));
  // allowed-tools entries, in the inline form and the YAML list form.
  const grants = (text) => {
    const lines = frontmatter(text).split(/\r?\n/);
    const at = lines.findIndex((l) => /^allowed-tools:/.test(l));
    if (at < 0) return [];
    const out = lines[at].replace(/^allowed-tools:\s*/, '').split(/,\s*/).filter(Boolean);
    for (let i = at + 1; i < lines.length && /^\s+- /.test(lines[i]); i++) out.push(lines[i].replace(/^\s+- /, '').trim());
    return out;
  };
  // The one node grant allowed is the skill's own unpack script, which only
  // reads a saved page and writes files; it cannot start a session.
  const unpackGrant = /^"?Bash\(node \S*skills\/cloud\/unpack\.js \*\)"?$/;
  // A known-safe set, not a ban list, so a new grant (`Bash(env *)`, `Bash(npx *)`)
  // fails here until someone checks it cannot start a session: the file tools,
  // six read-only git commands, the unpack script, and the plugin's mktemp row.
  const SAFE = [/^Read$/, /^Write$/, /^Bash\(git (ls-files|rev-parse|merge-base|check-ignore|rev-list|status) \*\)$/, unpackGrant, /^"?Bash\(mktemp -d \/tmp\/\*\)"?$/];
  const launchers = (text) => grants(text).filter((g) => !SAFE.some((re) => re.test(g)));

  check('263: the cloud skill never fires on its own (disable-model-invocation: true), in the source and the plugin', typedOnly(SRC) && typedOnly(PLUG),
    (SRC ? '' : 'no .claude/skills/cloud/SKILL.md; ') + (PLUG ? '' : 'no plugin/skills/cloud/SKILL.md'));
  check('263: no copy of the cloud skill pre-approves a command that could start a cloud session', SRC !== '' && PLUG !== '' && launchers(SRC).length === 0 && launchers(PLUG).length === 0,
    [...launchers(SRC), ...launchers(PLUG)].join(', '));
  const startLine = /CCR_FORCE_BUNDLE=1 exec claude [^\n]*--cloud "\$\(cat [^)\n]*brief\.md\)"/.exec(SRC);
  check('263: the start script the skill writes puts the task text right after --cloud', !!startLine && !/--cloud\s+-/.test(startLine[0]), startLine ? startLine[0] : 'no CCR_FORCE_BUNDLE=1 exec claude ... --cloud "$(cat ...brief.md)" line');
  check('263: the skill tells the user to run its one start line and never runs it itself', /`bash [^`\s]*start\.sh`/.test(SRC) && SRC.includes('Never run `start.sh` or `claude --cloud` yourself'));
  // The plugin copy must still ask git about the project's own file: the build
  // keeps that phrase (a SITE_OVERRIDES entry) instead of rewriting it to the
  // plugin's folder, where git ls-files would never find it.
  const repoCheck = '`git ls-files .claude/commands/review.md`';
  check('263: review mode runs only where the toolkit lives in the repo, and names why elsewhere, in the source and the plugin',
    [SRC, PLUG].every((t) => t.includes(repoCheck) && t.includes('cloud sessions never load plugins')));
  for (const brief of BRIEFS) {
    const text = optional('.claude/skills/cloud/' + brief);
    const rules = ['Never commit, push, create a branch or open a pull request.', 'Never call `add_repo`', 'Make no change git would commit', '/tmp', '`git status --porcelain`', 'The summary comes first', '<script type="text/markdown" id="report-markdown">', '<script type="text/plain" class="run-file" data-name="'];
    const missing = rules.filter((r) => !text.includes(r));
    check('263: ' + brief + ' carries the no-push rules, the summary-first shape, the report block and the run-file blocks', text !== '' && missing.length === 0, text ? 'missing: ' + missing.join(' | ') : 'no .claude/skills/cloud/' + brief);
  }
  // Everything a run produced comes back (owner, 2026-10-18), and a file name
  // read off the page is another session's data, so it must not leave files/.
  // A review range need not be on the branch the cloud session starts on, so
  // the review must read the files the range ends at (found in the Verify step).
  check('263: review-brief.md checks out the range\'s last commit before the review reads any file',
    optional('.claude/skills/cloud/review-brief.md').includes('git checkout --detach <the commit id after the two dots in {{RANGE}}>'));
  // Found in the Verify step: the cloud session stops at a prompt before it
  // publishes, and a page with every run file is too big to pass through the
  // chat, so the skill warns about the prompt and unpacks the page on disk.
  check('263: the walk-through warns that the session asks once to publish its page',
    SRC.includes('the session asks once for permission to publish its page to claude.ai'));
  check('263: the plugin carries unpack.js and its skill runs and grants it from the plugin',
    fs.existsSync(path.join(REPO, 'plugin/skills/cloud/unpack.js')) && PLUG.includes('node ${CLAUDE_PLUGIN_ROOT}/skills/cloud/unpack.js --page')
      && grants(PLUG).some((g) => unpackGrant.test(g) && g.includes('${CLAUDE_PLUGIN_ROOT}')));
  check('263: the skill saves every run file under files/ and keeps each name inside it',
    SRC.includes('class="run-file"') && SRC.includes('so no name can reach outside `files/`'));
  const plugBriefs = BRIEFS.filter((b) => fs.existsSync(path.join(REPO, 'plugin/skills/cloud', b)) && PLUG.includes('${CLAUDE_PLUGIN_ROOT}/skills/cloud/' + b));
  check('263: the plugin carries both briefs and its skill reads them from the plugin', plugBriefs.length === BRIEFS.length, 'found ' + plugBriefs.join(', '));
  const untyped = SRC.replace(/^disable-model-invocation:.*\r?\n/m, '');
  check('263: mutation: the skill without disable-model-invocation trips the first case', SRC !== '' && untyped !== SRC && !typedOnly(untyped));
  // The upload carries unpushed work on purpose, so before the start line the
  // walk-through says how much of it GitHub does not have, and what a session
  // that broke the no-push rule would expose (review of 46bf362..2d1061a, R2).
  check('263: the walk-through counts the commits and edits GitHub does not have and warns before the start line',
    SRC.includes('`git rev-list --count HEAD --not --remotes`') && SRC.includes('`git status --porcelain --untracked-files=no`')
      && SRC.includes('GitHub does not have yet') && SRC.indexOf('GitHub does not have yet') < SRC.indexOf('Paste this one line'));
  const widened = SRC.replace(/^allowed-tools:\r?\n/m, (m) => m + '  - Bash(env *)\n');
  check('263: mutation: a new grant outside the known-safe set trips the no-launch case', widened !== SRC && launchers(widened).join() === 'Bash(env *)', launchers(widened).join(', '));
}

console.log('\n7. the rules a review loads by name (#261)');
// Twelve files run the loop and used to paste its rules at the top of every
// run. They now load them through three skills at the point the rules are
// first needed, and all twelve say so in one sentence, so a skipped load is
// the one failure this change adds and a drifted sentence is what this
// section catches. The page rules load only when the gate fires, and the gate
// itself stays inline so the decision never waits on a fragment loaded after it.
const LOOP_FILES = [
  '.claude/commands/review.md',
  '.claude/skills/review-browser/SKILL.md', '.claude/skills/review-code/SKILL.md',
  '.claude/skills/review-commands/SKILL.md', '.claude/skills/review-copy/SKILL.md',
  '.claude/skills/review-deps/SKILL.md', '.claude/skills/review-plan/SKILL.md',
  '.claude/skills/review-security/SKILL.md', '.claude/skills/review-ux/SKILL.md',
  '.claude/skills/review-full/SKILL.md', '.claude/skills/security-audit/SKILL.md',
  '.claude/skills/upgrade/SKILL.md',
];
const PAGE_FILES = LOOP_FILES.filter(f => !f.includes('/upgrade/'));
const LOAD_LINE = '**Load the loop rules and the report rules now**, through the Skill tool: `Skill(loop-rules)`, then `Skill(report-rules)`. Everything from here on cites them, so do not go on without both in context.';
const GATE_LINE = '**The gate:** render the review page whenever this run has any surviving finding, or this branch\'s standing page already exists (`node .claude/scripts/render-html.js --standing --name review` prints `"exists":true`; M16), so the run can carry it forward or take it to empty. Skip only when there are no findings and no page yet.';
const PAGE_LINE = '**When the gate fires, load the page rules now**, through the Skill tool: `Skill(review-page)`, and render per them: the shell, the payload, the `--no-abs` decision and how the page reaches the user all live there.';
const LOOP_FRAGMENTS = ['hitl-loop.md', 'hitl-stages.md', 'report-format.md', 'finding-contract.md', 'html-outputs.md'];
const PAGE_FRAGMENTS = ['html-render-review.md', 'html-viewing.md'];
const pasteOf = (name) => '!`cat .claude/skills/shared/' + name + '`';
// Where the load sentence must sit: after the heading that opens the phase
// that first needs the rules, before the next heading. A sentence that counts
// once but drifted below its phase would load the rules too late (review #261).
const loadSpan = (rel) => rel.endsWith('/review.md') ? ['### Phase 2: Dispatch', '### Phase 3']
  : rel.includes('/upgrade/') ? ['## Procedure', '<procedure>'] : ['## Audit Before the Report', '## Output Format'];
// The paste-era wordings the twelve files used for a fragment they no longer
// hold: a position ("inlined under", "inlined below", "inlined at the end",
// "inlined in Phase 2"), "the inlined template" or "are inlined for". Pastes that remain (the
// criteria, the dispatch format) may still be described as inlined.
const STALE_PASTE = /\binlined (below|under|here|at the end|in Phase \d)\b|\bthe inlined\b|\b(is|are) inlined (for|below|under|at the end)\b/i;
{
  const misses = [];
  for (const rel of LOOP_FILES) {
    const text = read(rel);
    if (count(text, LOAD_LINE) !== 1) misses.push(rel + ': load sentence x' + count(text, LOAD_LINE));
    const [opens, closes] = loadSpan(rel);
    const at = text.indexOf(LOAD_LINE), from = text.indexOf(opens), to = text.indexOf(closes, from + 1);
    if (at >= 0 && !(from >= 0 && to > from && at > from && at < to)) misses.push(rel + ': load sentence outside ' + opens + ' .. ' + closes);
    for (const n of LOOP_FRAGMENTS) if (text.includes(pasteOf(n))) misses.push(rel + ' still pastes ' + n);
    const stale = text.split(/\r?\n/).filter(l => STALE_PASTE.test(l)).length;
    if (stale) misses.push(rel + ': ' + stale + ' line(s) still say a fragment is inlined');
  }
  check('the 12 loop files load loop-rules and report-rules before Phase 3 with one wording and paste none of their five fragments', misses.length === 0, misses.join('; '));
}
{
  const misses = [];
  for (const rel of PAGE_FILES) {
    const text = read(rel);
    if (count(text, GATE_LINE) !== 1) misses.push(rel + ': gate sentence x' + count(text, GATE_LINE));
    if (count(text, PAGE_LINE) !== 1) misses.push(rel + ': page load sentence x' + count(text, PAGE_LINE));
    for (const n of PAGE_FRAGMENTS) if (text.includes(pasteOf(n))) misses.push(rel + ' still pastes ' + n);
  }
  const upgrade = read('.claude/skills/upgrade/SKILL.md');
  if (upgrade.includes('Skill(review-page)')) misses.push('upgrade loads review-page, which renders no review page');
  for (const n of PAGE_FRAGMENTS) if (upgrade.includes(pasteOf(n))) misses.push('upgrade pastes ' + n);
  check('the 11 page files load review-page at the gate with one wording and paste neither of its fragments', misses.length === 0, misses.join('; '));
}

console.log('\n8. the writing rules (#276, #280)');
// The dash rule (Rule 6) lives in six files, each in its own form, and Rule 8
// ("Everyday words") in the rules seed and the manual. Nothing pinned either
// before, so one reworded copy could drift from the rest unseen. The dash
// anchors and Rule 8's sixteen everyday names are literals here, never read
// from the files under test, so a rule that loses a name fails this case.
{
  const DASH_FILES = ['.claude/rules/toolkit.md', '.claude/skills/shared/toolkit-reference.md', '.claude/skills/setup/SKILL.md',
    '.claude/skills/upgrade/SKILL.md', '.claude/skills/cloud/review-brief.md', '.claude/skills/cloud/research-brief.md'];
  const DASH_KEEP = ['no spaced hyphen standing in for one', 'Quoted, dictated or locked text is never changed, even for a dash'];
  const DASH_GONE = ['Use regular hyphens', 'use a hyphen or rewrite'];
  const dashMisses = [];
  for (const rel of DASH_FILES) {
    const text = read(rel);
    for (const s of DASH_KEEP) if (!text.includes(s)) dashMisses.push(rel + ' lacks "' + s + '"');
    for (const s of DASH_GONE) if (text.includes(s)) dashMisses.push(rel + ' still says "' + s + '"');
  }
  check('276: the dash rule\'s six copies forbid a spaced hyphen as a dash and keep quoted text', dashMisses.length === 0, dashMisses.join('; '));

  // A numbered rule's whole line in a rules block, found by its number and bold label.
  const ruleLine = (text, n, label) => text.split(/\r?\n/).find(l => l.startsWith(n + '. **' + label + '**')) || '';
  const EVERYDAY = ['a reviewer', 'a double-check', 'a separate check of the fix', 'a question for you', 'the review summary', 'the proof',
    'the log', 'the check before', 'moving on by itself', 'the starter copy', 'the practice project', 'the test rig', 'review type',
    'a side copy of the project', 'a saved checkpoint', 'undo'];
  const rulesText = read('.claude/rules/toolkit.md');
  const rule8 = ruleLine(rulesText, 8, 'Everyday words');
  const rule8Missing = [...EVERYDAY, 'the receipt row or the step\'s file list', 'Skill(writing)'].filter(s => !rule8.includes(s));
  check('276: Rule 8 in the rules seed names the sixteen everyday words', rule8 !== '' && rule8Missing.length === 0,
    rule8 ? 'missing: ' + rule8Missing.join(' | ') : 'no "8. **Everyday words**" line in .claude/rules/toolkit.md');
  const rule8Words = rule8.split(/\s+/).filter(Boolean).length;
  check('276: Rule 8 stays at or under 220 words', rule8Words > 0 && rule8Words <= 220, rule8Words + ' words');

  // Every long-form copy of the eight always-on rules must match the rules seed
  // word for word (harness report check, 2026-11-05). This case covered only the
  // manual's Rules 6 and 8, and the manual's Rules 1 and 4 drifted unseen.
  //   A long-form copy is a numbered line whose bold label is one of the eight,
  //   in any .md file under the prompt folders of .claude/ (commands, skills,
  //   agents, rules, toolkit), seed/ or docs/. It is compared from the label on,
  //   because pair-debug numbers Rule 3 as "2.". Other parts of .claude/ are
  //   never walked: the main copy keeps its side copies under .claude/worktrees/,
  //   which would count every rule twice.
  //   Left out on purpose: the seed itself, the short Rule 6 that the setup and
  //   upgrade skills carry, and the generated plugin/ copies, where the build
  //   scopes Rule 8's Skill(writing) to the plugin.
  // The labels and each label's copy count are literals, never read from the
  // files under test, so a new, lost or reworded copy fails this case.
  const RULE_LABELS = ['Auto by default', 'Ask questions', 'Explain simply', 'Show your work',
    'Use the Skill tool for /create-plan, /review, and /review-*', 'No em dashes or en dashes', 'Teach the why', 'Everyday words'];
  const RULE_COPIES = { 'Auto by default': 1, 'Ask questions': 1, 'Explain simply': 13, 'Show your work': 1,
    'Use the Skill tool for /create-plan, /review, and /review-*': 1, 'No em dashes or en dashes': 1, 'Teach the why': 1, 'Everyday words': 1 };
  const SHORT_FORM = { 'No em dashes or en dashes': ['.claude/skills/setup/SKILL.md', '.claude/skills/upgrade/SKILL.md'] };
  const RULES_SEED = '.claude/rules/toolkit.md';
  const MANUAL = '.claude/skills/shared/toolkit-reference.md';
  // The label a numbered line opens with, or undefined.
  const labelOf = (line) => {
    const num = /^\d+\. /.exec(line);
    return num ? RULE_LABELS.find(label => line.startsWith('**' + label + '**', num[0].length)) : undefined;
  };
  const fromLabel = (line) => line.slice(line.indexOf('**'));
  const seedRule = {};
  for (const line of rulesText.split(/\r?\n/)) { const label = labelOf(line); if (label && !(label in seedRule)) seedRule[label] = fromLabel(line); }
  const ruleFiles = [];
  const walkRules = (dir) => {
    if (!fs.existsSync(path.join(REPO, dir))) return;
    for (const e of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) walkRules(rel);
      else if (e.name.endsWith('.md') && rel !== RULES_SEED) ruleFiles.push([rel, read(rel)]);
    }
  };
  for (const d of ['.claude/commands', '.claude/skills', '.claude/agents', '.claude/rules', '.claude/toolkit', 'seed', 'docs']) walkRules(d);
  // Copies that differ from the seed, and labels whose copy count moved.
  const ruleCopies = (files) => {
    const copies = Object.fromEntries(RULE_LABELS.map(label => [label, 0]));
    const differs = [];
    for (const [rel, text] of files) {
      for (const line of text.split(/\r?\n/)) {
        const label = labelOf(line);
        if (!label || (SHORT_FORM[label] || []).includes(rel)) continue;
        copies[label] += 1;
        if (fromLabel(line) !== seedRule[label]) differs.push(rel + ' (' + label + ')');
      }
    }
    const moved = RULE_LABELS.filter(label => copies[label] !== RULE_COPIES[label])
      .map(label => label + ': ' + copies[label] + ' copies, expected ' + RULE_COPIES[label]);
    return { differs, moved };
  };
  const notInSeed = RULE_LABELS.filter(label => !(label in seedRule));
  const ruleNow = ruleCopies(ruleFiles);
  check('276: every long-form copy of the eight rules matches the rules seed word for word',
    notInSeed.length === 0 && ruleNow.differs.length === 0 && ruleNow.moved.length === 0,
    [notInSeed.length ? 'not in the seed: ' + notInSeed.join(', ') : '', ruleNow.differs.length ? 'differs: ' + ruleNow.differs.join(', ') : '',
      ruleNow.moved.join('; ')].filter(Boolean).join(' | '));
  // A project receives the plugin's emitted seed, where the build scopes the load to the plugin.
  const emitted8 = ruleLine(read('plugin/seed/rules-toolkit.md'), 8, 'Everyday words');
  check('276: the emitted plugin seed carries Rule 8 with Skill(tk:writing)',
    rule8 !== '' && emitted8 === rule8.replace('Skill(writing)', 'Skill(tk:writing)') && !emitted8.includes('Skill(writing)'),
    emitted8 ? emitted8.slice(0, 160) : 'no Rule 8 line in plugin/seed/rules-toolkit.md');
  // The mutation: one changed word in one copy must trip the check, in the
  // manual (Rule 8) and in a copy outside it (review.md's Rule 3).
  const mutateCopy = (rel, label) => ruleFiles.map(([r, text]) => [r, r !== rel ? text
    : text.split(/\r?\n/).map(l => labelOf(l) === label ? l.replace(/\.$/, '') + ' changed.' : l).join('\n')]);
  const trips = (rel, label) => ruleCopies(mutateCopy(rel, label)).differs.length > ruleNow.differs.length;
  check('276: mutation: one changed word in any long-form rule copy trips the word-for-word check',
    trips(MANUAL, 'Everyday words') && trips('.claude/commands/review.md', 'Explain simply'));

  // The plain block opens the exploration summary and the plan. The M14 shape
  // and the two stages that write it spell out its heading and five labels, so
  // a label renamed in one of the three places fails here.
  const PLAIN = ['## In plain words', '**The problem:**', '**The goal and how we will know:**', '**The cost:**', '**What is left out:**', '**What changes for you:**'];
  const plainMisses = [];
  for (const rel of ['.claude/skills/shared/hitl-stages.md', '.claude/commands/explore.md', '.claude/commands/create-plan.md']) {
    const text = read(rel);
    for (const s of PLAIN) if (!text.includes(s)) plainMisses.push(rel + ' lacks ' + s);
  }
  check('276: the In plain words heading and its five labels sit in hitl-stages.md, explore.md and create-plan.md', plainMisses.length === 0, plainMisses.join('; '));
}

// The plain-speech cycle (2026-11): the line a project copies to ask for a formal
// voice names the guide's section by its heading, so the two cannot drift apart.
{
  const named = /\*\*Ask for a formal voice:\*\* `[^`\n]*"([^"\n]+)" section does not apply here\.`/.exec(read('docs/EXTENDING.md'));
  const headings = read('.claude/skills/writing/SKILL.md').split(/\r?\n/);
  check('the formal-voice line in the extending guide names a section the writing guide has', !!named && headings.includes('## ' + named[1]),
    named ? 'SKILL.md has no "## ' + named[1] + '" heading' : 'docs/EXTENDING.md has no formal-voice line');
}

// #281: the lessons rules the owner approved stay in /document, and the trim
// guide keeps its nine steps in order under its heading, so a rewrite that drops
// one fails here (review of #281, R6).
{
  const LESSONS_RULES = [
    'skip the read when its full text is still visible earlier in this conversation',
    'as the rule only, a bold lead of about 120 bytes with nothing after it',
    'add a dated incident line to that lesson\'s write-up instead of a new index line',
    'when a write-up records its third incident, offer the owner to turn the rule into a check',
    'A lead you shorten is renamed in both files',
    'in the order under "Trimming the index"',
    'after the edits, run `--lessons` again',
  ];
  check('281: document.md keeps the lessons rules the owner approved', LESSONS_RULES.every(s => DOC.includes(s)), LESSONS_RULES.filter(s => !DOC.includes(s)).join(' | '));
  const REF = read('.claude/skills/shared/toolkit-reference.md');
  const STEPS = ['0. **Strip what holds no lesson.**', '1. **Not this project\'s lesson.**', '2. **Write-ups in the index.**', '3. **Already said in an always-read file.**',
    '4. **Superseded or contradicted.**', '5. **Enforced by a check.**', '6. **Repeats and families.**', '7. **Long leads.**', '8. **One-offs.**'];
  const head = REF.indexOf('#### Trimming the index');
  const at = STEPS.map(s => REF.indexOf(s));
  check('281: the trim guide holds its nine steps, 0 to 8, in order under its heading', head > -1 && at.every((p, i) => p > head && (i === 0 || p > at[i - 1])), JSON.stringify({ head, at }));
}

// Issue 333: the four exits at the end of exploration and the four kinds of goal
// check are one set in the rule (M14 in hitl-stages.md), in the explore stage
// that shows them, and in the hand-off script that reads them back from the
// summary. The expected words are literals here, never read from the code.
{
  const EXITS = ['stop', 'issue', 'build', 'plan'];
  const KINDS = ['command', 'reader', 'owner', 'none'];
  const EXIT_PHRASE = 'stop, issue, build or plan';
  const KIND_PHRASE = '`command`, `reader`, `owner` or `none`';
  const script = read('.claude/scripts/session-init.js');
  const list = (name) => {
    const m = new RegExp('^const ' + name + ' = \\[([^\\]]*)\\];', 'm').exec(script);
    return m ? m[1].split(',').map(s => s.trim().replace(/^"|"$/g, '')) : null;
  };
  const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
  const stages = read('.claude/skills/shared/hitl-stages.md');
  const explore = read('.claude/commands/explore.md');
  const parts = {
    scriptExits: same(list('EXITS'), EXITS),
    scriptKinds: same(list('CHECK_KINDS'), KINDS),
    ruleExits: stages.includes(EXIT_PHRASE) && stages.includes('`**Next step:** ' + EXITS.join('|') + '`'),
    ruleKinds: stages.includes(KIND_PHRASE),
    exploreExits: explore.includes('Next step: ' + EXIT_PHRASE + '?'),
    exploreKinds: explore.includes(KIND_PHRASE),
  };
  check('333: the four exits and the four kinds of check read the same in the rule, the explore stage and the script', Object.values(parts).every(Boolean), JSON.stringify(parts));
}

// Issue 338: when a plan is ready in a session of 200,000 tokens or more, the plan
// stage reads the session's size and gives the lines to type for a fresh start, the
// last one naming the plan's file; "go" gives them again and "build here" builds. The
// owner refused the build stage's own stop (part 2, at the wording page of
// 2026-12-20), so the build command's file carries none of it. The expected words
// are pinned here as literals, never read from the files under test.
{
  const plan = read('.claude/commands/create-plan.md');
  const build = read('.claude/commands/execute.md');
  const PLAN_WORDS = ['**The fresh start.**', 'node .claude/scripts/session-init.js --session', '`session.verdict`', '`/clear`', '`/execute plans/PLAN-<basename>.md`', '"build here"'];
  const BUILD_ABSENT = ['session.verdict', '**Session size:**', 'build here'];
  const planLacks = PLAN_WORDS.filter(w => !plan.includes(w));
  const buildHolds = BUILD_ABSENT.filter(w => build.includes(w));
  check('338: the plan stage names the fresh start and the plan file', planLacks.length === 0 && buildHolds.length === 0,
    'the plan stage lacks: ' + planLacks.join(', ') + '; the build stage holds: ' + buildHolds.join(', '));
}

// Issue 339: exploring and "Build it now" keep to commands the project's permissions
// allow, and say in one line why before one that may ask. The full rule sits in the
// exploration stage, and the "Build it now" rule in the shared stage rules points at
// it by its opening words. The words are pinned here as literals (approved at the
// wording page of 2026-12-20).
{
  const explore = read('.claude/commands/explore.md');
  const stages = read('.claude/skills/shared/hitl-stages.md');
  const RULE = '**Keep to commands the project allows.**';
  const SAY = 'When the work needs a command that may ask, say in one line what it is and why before running it.';
  const POINTER = '("Keep to commands the project allows" in the exploration stage)';
  const buildItNow = (stages.split('\n').find(l => l.startsWith('**Build it now.**')) || '');
  const parts = { rule: explore.includes(RULE), say: explore.includes(SAY), pointer: buildItNow.includes(POINTER) };
  check('339: exploring and build it now keep to allowed commands', Object.values(parts).every(Boolean), JSON.stringify(parts));
}

console.log('\n' + passed + ' passed, ' + failures.length + ' failed');

if (failures.length) { console.log('Failed: ' + failures.join(' | ')); process.exit(1); }
