#!/usr/bin/env node
'use strict';
// test-build-agents-layout.js - assertions for scripts/build-agents-layout.js
// (issue #287): the toolkit's in-project copy for Codex, Antigravity and Gemini
// CLI, which scripts/build-plugin.js emits under plugin/agents-layout/.
//
// Same shape as test-build-plugin.js: dependency-free, one line per check, every
// failure detail kept to one line so the release gate's tail shows the case
// names. The live .claude/ source is built in memory (never into plugin/); a
// small FIXTURE source pins the include rule on both sides of its 3 KB line; and
// one case writes the layout into a scratch project and runs three of its
// scripts there. Every temp path is removed on exit, a crash included.
//
//   node scripts/test-build-agents-layout.js
//
// Exit codes: 0 every check passed, 1 at least one check failed.

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const SRC = path.join(REPO, '.claude');
const LAYOUT = 'agents-layout/';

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
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 300);
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  ok  ' + name); }
  else { failures.push(name + (detail ? ' - ' + oneLine(detail) : '')); console.log('  FAIL ' + name + (detail ? ' - ' + oneLine(detail) : '')); }
}
function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}
const text = (c) => (c === undefined ? '' : Buffer.isBuffer(c) ? c.toString('utf8') : String(c));
const sha = (c) => crypto.createHash('sha256').update(Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8')).digest('hex');

// Values pinned here as literals, never read from the script under test.
const STAGE_NEXT = { explore: 'create-plan', 'create-plan': 'execute', execute: 'review', review: 'document' };
const PORTABLE_SCRIPTS = ['ask-gemini.js', 'ask-gpt.js', 'browse.js', 'checkpoint.js', 'doc-check.js', 'env-local.js', 'gen-media.js', 'generate-index.js', 'merge-check.js', 'merge-findings.js', 'open-artifact.sh', 'pre-push-check.js', 'render-html.js', 'run-checks.js', 'session-init.js', 'write-guard.js'];
// The scripts that name a plugin path today, and why each still runs from the
// layout: run-checks.js allows the plugin's script paths in a node check beside
// .claude/scripts/ (a check naming .agents/tk/scripts/ is refused there, a known
// limit); env-local.js, ask-gpt.js, ask-gemini.js and gen-media.js look for the
// machine-wide key file ~/.claude/plugins/.env.local after the project's own;
// browse.js and pre-push-check.js name them in usage text and comments only.
const NAMES_PLUGIN_PATHS = ['ask-gemini.js', 'ask-gpt.js', 'browse.js', 'env-local.js', 'gen-media.js', 'pre-push-check.js', 'run-checks.js'];
const CHEAP = { 'index-mapper': true, 'correction-extractor': true };
// The judges are the agents whose file says `model: inherit` (issue #329): they
// must stay on the session's model and never see the parent conversation, so a
// new judge needs no list edit here or in the build. Read from the agent files.
const JUDGES = (() => {
  try {
    return fs.readdirSync(path.join(SRC, 'agents')).filter(n => n.endsWith('.md'))
      .filter(n => /^model:[ \t]*inherit[ \t]*$/m.test((/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(SRC, 'agents', n), 'utf8')) || [])[1] || ''))
      .map(n => n.slice(0, -3));
  } catch (e) { return []; }
})();

let plugin = null;
let layoutLib = null;
let loadError = '';
try { plugin = require(path.join(__dirname, 'build-plugin.js')); } catch (e) { loadError = 'build-plugin.js: ' + e.message; }
try { layoutLib = require(path.join(__dirname, 'build-agents-layout.js')); } catch (e) { loadError += (loadError ? '; ' : '') + 'build-agents-layout.js: ' + e.message; }

// The live build, in memory: the layout's files by their path under agents-layout/.
let live = { files: new Map(), unresolved: [] };
let liveAll = new Map();
let version = '0.0.0';
try {
  version = fs.readFileSync(path.join(REPO, 'VERSION'), 'utf8').trim();
  const built = plugin.build(SRC, version);
  liveAll = built.files;
  for (const [rel, content] of built.files) if (rel.startsWith(LAYOUT)) live.files.set(rel.slice(LAYOUT.length), content);
  live.unresolved = built.unresolved.filter(u => u.startsWith(LAYOUT));
} catch (e) { loadError += (loadError ? '; ' : '') + 'live build: ' + e.message; }
const why = (extra) => (loadError ? loadError + (extra ? '; ' : '') : '') + (extra || '');
const L = (rel) => text(live.files.get(rel));
const has = (rel) => live.files.has(rel);
const relsUnder = (prefix) => [...live.files.keys()].filter(r => r.startsWith(prefix)).sort();
// Every prompt-shaped file the layout carries: its skills, shared fragments,
// rules block and helper files (the scripts and the page shells are not prompts).
const promptRels = () => [...live.files.keys()].filter(r => /\.(md|toml)$/.test(r) && !r.startsWith('tk/scripts/') && !r.startsWith('tk/skills/shared/shells/')).sort();
const frontmatter = (t) => { const m = /^---\n([\s\S]*?)\n---\n/.exec(t); return m ? m[1] : null; };

console.log('\nthe layout for Codex, Antigravity and Gemini CLI (live source, version ' + version + ')');

// 1. Skills follow the Agent Skills standard: a header of name and description,
//    the name equal to its folder's.
{
  const bad = [];
  const skills = relsUnder('skills/').filter(r => /^skills\/[^/]+\/SKILL\.md$/.test(r));
  for (const rel of skills) {
    const fm = frontmatter(L(rel));
    const keys = fm ? fm.split('\n').map(l => (/^([A-Za-z_-]+):/.exec(l) || [])[1]).filter(Boolean) : [];
    const name = fm ? (/^name: (.+)$/m.exec(fm) || [])[1] : null;
    if (keys.join(',') !== 'name,description' || name !== rel.split('/')[1]) bad.push(rel + ' [' + keys.join(',') + '] name ' + name);
  }
  check('287: every emitted skill header carries only name and description', skills.length >= 40 && bad.length === 0, why(skills.length + ' skills; ' + bad.slice(0, 4).join(' | ')));
}

// 2. Nothing Claude Code reads specially survives into a prompt file: no
//    include line, no Skill( load, no plugin root, no tk: name (the rules
//    block's own markers aside), no plugin reload.
{
  const hits = [];
  for (const rel of promptRels()) {
    const t = L(rel);
    if (/^[ \t]*!`[^`\n]*`[ \t]*$/m.test(t)) hits.push(rel + ': include line');
    if (t.includes('Skill(')) hits.push(rel + ': Skill(');
    if (t.includes('CLAUDE_PLUGIN_ROOT')) hits.push(rel + ': plugin root');
    if (/tk:/.test(t.replace(/<!-- tk:(begin|end) -->/g, ''))) hits.push(rel + ': tk: ' + (/.{0,40}tk:.{0,40}/.exec(t.replace(/<!-- tk:(begin|end) -->/g, '')) || [''])[0]);
    if (t.includes('reload-plugins')) hits.push(rel + ': reload-plugins');
  }
  check('287: no include line, Skill( load, plugin root token, tk: name or /reload-plugins mention survives in the layout',
    promptRels().length > 0 && hits.length === 0, why(hits.length + ' hit(s): ' + hits.slice(0, 4).join(' | ')));
}

// 3 and 4. The include rule, pinned on a fixture: a fragment over 3 KB becomes
// a pointer to its copy, one under 3 KB is pasted where the include stood; and on
// the live build every pointer's target exists.
function makeFixture() {
  const root = tmpDir('agents-layout-fixture-');
  const src = path.join(root, '.claude');
  write(root, 'VERSION', '9.9.9\n');
  write(root, 'seed/agents-block.md', '## Outside Claude Code\n\nThe write-guard, the canary and the local page.\n');
  write(src, 'rules/toolkit.md', '# Toolkit Rules\n\nThe rules.\n');
  write(src, 'skills/shared/small.md', '# Small fragment\n\nSMALL-MARKER pasted in place.\n');
  write(src, 'skills/shared/big.md', '# Big fragment\n\nBIG-MARKER\n' + 'A line of padding text for the big fragment.\n'.repeat(80));
  write(src, 'skills/shared/html-viewing.md', '# HTML Viewing Rules\n\nIntro.\n\n## Viewing the Artifact\n\nThe gate.\n\n## Publishing the Artifact (the primary viewport)\n\nPublish it.\n');
  write(src, 'skills/demo/SKILL.md', '---\nname: demo\ndescription: A demo skill.\nallowed-tools: Bash(node *)\n---\n\nBEFORE-LINE\n!`cat .claude/skills/shared/small.md`\nMIDDLE-LINE\n!`cat .claude/skills/shared/big.md`\nAFTER-LINE\n'
    // #329: the other two forms of a helper reference, beside the backticked one.
    + 'REF-COLON subagent_type: plain-finder here.\nREF-QUOTED subagent_type="plain-finder" there.\nREF-TICKED `subagent_type=plain-finder` too.\n');
  for (const s of ['explore', 'create-plan', 'execute', 'review', 'document']) write(src, 'commands/' + s + '.md', '# The ' + s + ' stage\n\nWork.\n');
  // #329: a description written on two lines, in a skill and in a helper.
  write(src, 'skills/twoline/SKILL.md', '---\nname: twoline\ndescription: First half of the description\n  and its second half.\n---\n\nBody.\n');
  // #329: a command and a skill only the user starts.
  write(src, 'commands/typed.md', '---\ndescription: A command only the user types.\ndisable-model-invocation: true\n---\n\n# Typed\n\nWork.\n');
  write(src, 'skills/typedskill/SKILL.md', '---\nname: typedskill\ndescription: A skill only the user types.\ndisable-model-invocation: true\n---\n\nBody.\n');
  // #329: a form of a helper reference the build does not translate, which the
  // survivor check must report instead of shipping.
  write(src, 'skills/leftover/SKILL.md', '---\nname: leftover\ndescription: A leftover reference.\n---\n\nA JSON dispatch: {"subagent_type": "plain-finder"}.\n');
  // #329: a judge the build has never seen (its file says model: inherit) and
  // a plain helper on a named model.
  write(src, 'agents/trial-judge.md', '---\nname: trial-judge\ndescription: A judge the build has never seen,\n  written on two lines.\ntools: Read\nmodel: inherit\neffort: high\n---\n\nJudge it.\n');
  write(src, 'agents/plain-finder.md', '---\nname: plain-finder\ndescription: A plain finder.\ntools: Read\nmodel: sonnet\neffort: medium\n---\n\nFind it.\n');
  return src;
}
let fixture = null;
try {
  const src = makeFixture();
  const inv = plugin.inventory(src);
  fixture = layoutLib.buildLayout({ src, version: '9.9.9', inv, siteOverrides: plugin.SITE_OVERRIDES, seedInstallModes: plugin.SEED_INSTALL_MODES });
} catch (e) { loadError += (loadError ? '; ' : '') + 'fixture build: ' + e.message; }
const demo = fixture ? text(fixture.files.get('skills/demo/SKILL.md')) : '';
{
  const pointer = /^Read `\.agents\/tk\/skills\/shared\/big\.md` in full now/m.test(demo) && !demo.includes('BIG-MARKER');
  const targets = [];
  for (const rel of promptRels()) for (const m of L(rel).matchAll(/Read `\.agents\/tk\/(skills\/shared\/[^`]+)` in full now/g)) targets.push(m[1]);
  const missing = [...new Set(targets)].filter(t => !has('tk/' + t));
  check('287: a fragment over 3 KB becomes a read-first pointer whose target exists in tk/skills/shared',
    pointer && fixture && fixture.files.has('tk/skills/shared/big.md') && targets.length > 0 && missing.length === 0,
    why('fixture pointer ' + pointer + '; live pointers ' + targets.length + ', missing targets ' + missing.join(', ')));
}
{
  const inPlace = /BEFORE-LINE\n# Small fragment\n\nSMALL-MARKER pasted in place\.\n+MIDDLE-LINE/.test(demo) && !demo.includes('small.md');
  // On the live build: the finding-id fragment (under 3 KB) lands in a criteria skill.
  const idText = fs.existsSync(path.join(SRC, 'skills/shared/finding-id-system.md')) ? fs.readFileSync(path.join(SRC, 'skills/shared/finding-id-system.md'), 'utf8').split('\n')[0] : '\0';
  check('287: a fragment under 3 KB is inlined in place', inPlace && L('skills/review-code-criteria/SKILL.md').includes(idText),
    why('fixture in place ' + inPlace + '; ' + JSON.stringify(demo.slice(0, 160))));
}

// 4b. Four things the build lost (issue #329), on the fixture.
const F = (rel) => (fixture ? text(fixture.files.get(rel)) : '');
{
  const skill = frontmatter(F('skills/twoline/SKILL.md')) || '';
  const helper = F('codex/agents/trial-judge.toml');
  check('329: a description on two lines is joined in the copy',
    skill.includes('description: "First half of the description and its second half."')
      && helper.includes('description = "A judge the build has never seen, written on two lines."')
      && /description: "A judge the build has never seen, written on two lines\."/.test(F('gemini/agents/trial-judge.md')),
    why(JSON.stringify(skill) + ' | ' + JSON.stringify((/^description = .*$/m.exec(helper) || [''])[0])));
}
{
  const typed = F('skills/typed/agents/openai.yaml');
  const typedSkill = F('skills/typedskill/agents/openai.yaml');
  const off = (t) => /^policy:\n  allow_implicit_invocation: false$/m.test(t);
  check('329: a typed-only command and skill get the no-implicit-start file',
    off(typed) && off(typedSkill) && !(fixture && fixture.files.has('skills/demo/agents/openai.yaml')) && !(fixture && fixture.files.has('skills/twoline/agents/openai.yaml')),
    why(JSON.stringify(typed) + ' | ' + JSON.stringify(typedSkill)));
}
{
  const unresolved = fixture ? fixture.unresolved : [];
  check('329: the colon and quoted helper references are translated',
    demo.includes('REF-COLON the helper `plain-finder` here.') && demo.includes('REF-QUOTED the helper `plain-finder` there.')
      && demo.includes('REF-TICKED the helper `plain-finder` too.') && !/subagent_type/.test(demo)
      && unresolved.some(u => /^skills\/leftover\/SKILL\.md: a helper reference survives/.test(u))
      && !unresolved.some(u => /^skills\/demo\/SKILL\.md: a helper reference survives/.test(u)),
    why(JSON.stringify(demo.split('\n').filter(l => /^REF-/.test(l))) + ' | ' + JSON.stringify(unresolved.filter(u => /helper reference/.test(u)))));
}
{
  const judged = ['codex/agents/trial-judge.toml', 'antigravity/agents/trial-judge.md', 'gemini/agents/trial-judge.md'].map(F);
  const plain = ['codex/agents/plain-finder.toml', 'antigravity/agents/plain-finder.md', 'gemini/agents/plain-finder.md'].map(F);
  check('329: a new judge gets the canary line with no list edit',
    judged.every(t => /CANARY/.test(t)) && plain.every(t => t !== '' && !/CANARY/.test(t)) && JUDGES.length === 6 && JUDGES.includes('audit-skeptic'),
    why(judged.map(t => /CANARY/.test(t)).join(',') + ' / ' + plain.map(t => /CANARY/.test(t)).join(',') + ' / judges ' + JUDGES.join(',')));
}
{
  // Three hand-written entries no other case guards: the manual's two section
  // cuts and the write-up command's seed path. Each line below fails when its
  // entry is deleted from the build script (checked by deleting each once).
  const ref = L('tk/skills/shared/toolkit-reference.md');
  const doc = L('skills/document/SKILL.md');
  check('329: the two manual section cuts and the seed path override are pinned',
    ref.includes('## Versions and Updates\n\nClaude Code only. This copy\'s version is in `.agents/tk/version.json`')
      && ref.includes('## Permissions\n\nClaude Code only. The agents that read this copy run under their own permission modes.')
      && doc.includes('`.agents/tk/seed/LESSONS-detail.md`') && !/(^|[^/])`seed\/LESSONS-detail\.md`/m.test(doc),
    why('versions ' + ref.includes('## Versions and Updates\n\nClaude Code only.') + ', permissions ' + ref.includes('## Permissions\n\nClaude Code only.') + ', seed ' + doc.includes('`.agents/tk/seed/LESSONS-detail.md`')));
}

// 4c. Six kinds of wording written for Claude Code that the copy's own rules
// contradict (issue #329), rewritten in the build only, in the owner's
// approved words (plan 1a, part 4). Each old wording must be gone from the
// copy and each replacement present; the Claude Code plugin keeps its text.
const codexWording = {
  gone: [
    ['a', null, 'A note that the command printed nothing'],
    ['b1', 'skills/review/SKILL.md', 'because the harness expands the inline read when the command loads'],
    ['b2', 'skills/review/SKILL.md', 'a project kind\'s own agent has no entry there and takes no model'],
    ['c', 'skills/index/SKILL.md', '{mapperModel} via the index-mapper agent'],
    // Issue #337: no copy file tells a helper's start to pass a Claude model family.
    ['c', null, 'means your own model family\'s alias'],
    ['d1', 'tk/skills/shared/hitl-stages.md', 'a pull request opened by `/document` at the end of a chained cycle - its plan was human-approved'],
    ['d2', 'tk/skills/shared/hitl-stages.md', '`**Models:** fit` (written as is: this copy has no model modes)'],
    ['e', 'tk/skills/shared/hitl-loop.md', 'no Edit, Write, or NotebookEdit, `effort: high`, session model'],
    // The review of issues 329 and 330 (the owner's yes, 2026-12-15): the roster
    // the fallback names is kept, the map command keeps no model leftover, and
    // the bigger review gives no false reason for editing nothing.
    ['b2', 'skills/review/SKILL.md', 'at the thinking level its helper file names, inside the write-guard'],
    ['e', 'tk/skills/shared/hitl-loop.md', 'at the thinking level its helper file names, inside the write-guard'],
    ['c3', 'skills/index/SKILL.md', 'there is no model mode to resolve'],
    ['e2', 'skills/review-full/SKILL.md', 'editing tools the typed finders lack'],
  ],
  present: [
    ['a', null, 'A missing file means this project adds none.'],
    ['a', null, 'A missing file means this project has no gate.'],
    ['a', null, 'A missing file, or a file with no questions or labels in it, means the toolkit\'s lists apply.'],
    ['b1', 'skills/review/SKILL.md', 'those rows come from `.claude/toolkit/review-kinds.md`: when Phase 1 has not read it in this run, read it now (when it does not exist, this project has no kinds of its own), and run nothing else.'],
    ['b2', 'skills/review/SKILL.md', 'started as `.agents/tk/skills/shared/model-routing.md` says under "Starting a helper" for its `models.perRole` value (in Codex, a tier passes the model the page\'s tier map gives it and `session` passes none; when Codex refuses the name, start that helper once more with no model and say so in one line), at the thinking level its helper file names (the roster on the same page), inside the write-guard as `AGENTS.md` says: here a helper can change files.'],
    ['b2', 'skills/review/SKILL.md', 'dispatch `general-purpose` carrying the same `model` plus what'],
    ['c1', 'skills/review-code/SKILL.md', '**Model mode.** Not in a direct run here: every finder starts with no model, on the model this session uses, as "Model modes" in `.agents/tk/skills/shared/model-routing.md` says.'],
    ['c1', 'skills/review-copy/SKILL.md', '**Model mode.** Not in a direct run here: every finder starts with no model, on the model this session uses, as "Model modes" in `.agents/tk/skills/shared/model-routing.md` says.'],
    ['c1', 'skills/review-commands/SKILL.md', '**Model mode.** Not in a direct run here: every finder starts with no model, on the model this session uses, as "Model modes" in `.agents/tk/skills/shared/model-routing.md` says.'],
    ['c1', 'skills/review-plan/SKILL.md', '**Model mode.** Not in a direct run here: every finder starts with no model, on the model this session uses, as "Model modes" in `.agents/tk/skills/shared/model-routing.md` says.'],
    ['c1', 'skills/review-ux/SKILL.md', '**Model mode.** Not in a direct run here: every finder starts with no model, on the model this session uses, as "Model modes" in `.agents/tk/skills/shared/model-routing.md` says.'],
    ['c1', 'tk/skills/shared/criteria-code.md', 'started with no model, on the model this session uses, as "Model modes" in `.agents/tk/skills/shared/model-routing.md` says for a direct run;'],
    ['c1', 'tk/skills/shared/criteria-ux.md', 'started with no model, on the model this session uses, as "Model modes" in `.agents/tk/skills/shared/model-routing.md` says for a direct run;'],
    ['c2', 'skills/review-full/SKILL.md', 'first run `node .agents/tk/scripts/session-init.js --models`, adding `--mode <m>` when the arguments carry a `mode:<m>` word, and say "Models: <models.mode>" in one line; then run five'],
    ['c2', 'skills/review-full/SKILL.md', 'four per-kind finders, each started as `.agents/tk/skills/shared/model-routing.md` says under "Starting a helper" for its `models.perRole` value (the roster'],
    ['c2', 'skills/review-full/SKILL.md', '`general-purpose` carrying the same `model`, with the fragments'],
    ['c3', 'skills/index/SKILL.md', '`models.perRole["index-mapper"]` decides the mapper\'s model for Steps 2 and 3, as `.agents/tk/skills/shared/model-routing.md` says under "Starting a helper"; call it `{mapperModel}`, reading `session` as this session\'s model and a tier as the model that page\'s tier map gives it.'],
    ['c5', 'skills/index/SKILL.md', 'spawn an Agent with the helper `index-mapper`, started as `.agents/tk/skills/shared/model-routing.md` says under "Starting a helper" for its `models.perRole` value.'],
    ['c5', 'skills/index/SKILL.md', 'use `subagent_type=general-purpose` carrying the same `model`. Use this prompt template'],
    ['c5', 'skills/index/SKILL.md', '(`subagent_type=general-purpose` with no model: a start with no model runs on this session\'s model)'],
    ['e2', 'skills/review-full/SKILL.md', 'the prompt also tells it to edit no file), then combine their results:'],
    ['c4', 'skills/index/SKILL.md', '(the index-mapper helper, on {mapperModel})'],
    ['d1', 'tk/skills/shared/hitl-stages.md', 'with no exception in this copy: a pull request opened by `/document` asks like any other send, and no page is published)'],
    ['d2', 'tk/skills/shared/hitl-stages.md', '`**Models:** best|fit|cheap` (the Models answer; `fit` where `.agents/tk/skills/shared/model-routing.md` gives this tool no modes that differ)'],
    ['e', 'tk/skills/shared/hitl-loop.md', '(the helper `audit-skeptic`), started with no model in every mode, so on the model this session uses, at the thinking level its helper file names, per the roster in `.agents/tk/skills/shared/model-routing.md`, inside the write-guard as `AGENTS.md` says: here a helper can change files, and the guard puts back any change it makes.'],
    ['f', 'codex/agents/design-critic.toml', 'To see an image in Codex, open it with the image viewer tool, `view_image`, given the image\'s path, never with `cat`: where these instructions say to read an image with the Read tool, they mean that viewer.'],
    ['f', 'codex/agents/design-comparer.toml', 'To see an image in Codex, open it with the image viewer tool, `view_image`, given the image\'s path, never with `cat`: where these instructions say to read an image with the Read tool, they mean that viewer.'],
  ],
};
{
  const bad = [];
  for (const [kind, rel, phrase] of codexWording.gone) {
    const hits = (rel ? [rel] : promptRels()).filter(r => L(r).includes(phrase));
    if (hits.length) bad.push(kind + ' still in ' + hits.slice(0, 2).join(', ') + ': ' + phrase.slice(0, 50));
  }
  for (const [kind, rel, phrase] of codexWording.present) {
    if (!(rel ? [rel] : promptRels()).some(r => L(r).includes(phrase))) bad.push(kind + ' missing' + (rel ? ' from ' + rel : '') + ': ' + phrase.slice(0, 50));
  }
  for (const rel of ['antigravity/agents/design-critic.md', 'gemini/agents/design-critic.md']) if (L(rel).includes('view_image')) bad.push('f reaches ' + rel);
  check('329: the Codex copy holds none of the six leftover wordings', bad.length === 0, why(bad.length + ': ' + bad.slice(0, 4).join(' | ')));
}
{
  // The Claude Code plugin's own files (outside agents-layout/) keep the old
  // wording and gain none of the copy's.
  const P = (rel) => text(liveAll.get(rel));
  const pluginPrompts = [...liveAll.keys()].filter(r => !r.startsWith(LAYOUT) && /^(commands|skills|agents)\/.*\.md$/.test(r));
  const bad = [];
  if (!P('commands/review.md').includes('because the harness expands the inline read when the command loads')) bad.push('review lost b1');
  if (!P('skills/review-code/SKILL.md').includes('**Model mode.** When this skill runs directly and fans out')) bad.push('review-code lost c1');
  if (!P('skills/shared/hitl-stages.md').includes('`**Models:** best|fit|cheap`')) bad.push('hitl-stages lost d2');
  if (!P('skills/shared/hitl-loop.md').includes('no Edit, Write, or NotebookEdit, `effort: high`, session model')) bad.push('hitl-loop lost e');
  if (!pluginPrompts.some(r => P(r).includes('A note that the command printed nothing'))) bad.push('the empty-read note is gone from the plugin');
  for (const r of pluginPrompts) {
    for (const phrase of ['A missing file means this project', 'Not in a direct run here', 'with no exception in this copy', 'view_image', 'Starting a helper', 'tier map', '(<the note>)']) {
      if (P(r).includes(phrase)) bad.push(r + ' gained: ' + phrase);
    }
  }
  check('329: the Codex rewrites leave the Claude Code plugin text as it was', pluginPrompts.length > 40 && bad.length === 0, why(bad.slice(0, 4).join(' | ')));
}

// 5. Each stage ends by naming the next stage and its command, and the last
//    stage names none. The plan stage and exploration name the next stage only:
//    the plan waits for the user's go, and exploration for the user's word at
//    its exits (issues #314 and 333; case 22 pins the lines word for word).
{
  const bad = [];
  for (const stage of ['explore', 'create-plan', 'execute', 'review', 'document']) {
    const lines = L('skills/' + stage + '/SKILL.md').replace(/\s+$/, '').split('\n');
    const last = lines[lines.length - 1] || '';
    const next = STAGE_NEXT[stage];
    const ok = last.startsWith('**Next:**') && (!next ? /\bnone\b/.test(last) && !last.includes('`$')
      : stage === 'create-plan' || stage === 'explore' ? last.includes('`' + next + '`') && !last.includes('`$')
        : last.includes('`$' + next + '`') && last.includes('`/' + next + '`'));
    if (!ok) bad.push(stage + ': ' + last.slice(0, 120));
  }
  check("287: each stage skill ends with a Next line naming the following stage's skill, and document names none", bad.length === 0, why(bad.join(' | ')));
}

// 6. The viewing rules in the layout: no page is published, every page opens
//    locally, and the reader learns it above the first section, before the
//    decision the rules open with.
{
  const t = L('tk/skills/shared/html-viewing.md');
  const top = t.split(/^## /m)[0];
  check('287: the emitted viewing rules say the session cannot publish and the page opens locally',
    /cannot publish/.test(top) && top.includes('bash .agents/tk/scripts/open-artifact.sh') && !t.includes('## Publishing the Artifact (the primary viewport)'),
    why('top says cannot publish ' + /cannot publish/.test(top) + ', opener ' + top.includes('open-artifact.sh') + ', publishing section ' + t.includes('(the primary viewport)')));
}

// 7. A helper file per tool for every agent, on the session's model, except the
//    two cheap helpers where the tool names a cheap tier (Codex names none).
const agentNames = fs.readdirSync(path.join(SRC, 'agents')).filter(n => n.endsWith('.md')).map(n => n.slice(0, -3)).sort();
{
  const bad = [];
  for (const name of agentNames) {
    const codex = L('codex/agents/' + name + '.toml');
    const agy = L('antigravity/agents/' + name + '.md');
    const gem = L('gemini/agents/' + name + '.md');
    if (!codex || !agy || !gem) { bad.push(name + ': missing'); continue; }
    if (!new RegExp('^name = "' + name + '"$', 'm').test(codex) || /^model = /m.test(codex) || !/^developer_instructions = '''$/m.test(codex)) bad.push(name + ': codex');
    if (!new RegExp('^model: ' + (CHEAP[name] ? 'flash' : 'inherit') + '$', 'm').test(frontmatter(agy) || '')) bad.push(name + ': antigravity model');
    if (!new RegExp('^model: ' + (CHEAP[name] ? 'gemini-3-flash-preview' : 'inherit') + '$', 'm').test(frontmatter(gem) || '')) bad.push(name + ': gemini model');
  }
  check('287: every helper in .claude/agents has a file for codex, antigravity and gemini, with inherit models except index-mapper and correction-extractor',
    agentNames.length >= 16 && bad.length === 0, why(bad.slice(0, 5).join(' | ')));
}

// 7b. What a helper reads before its task: a finder its preloaded skills, a judge
//     the canary rule; and each tool's allowlist holds no write tool.
{
  const bad = [];
  for (const name of agentNames) {
    const srcText = fs.readFileSync(path.join(SRC, 'agents', name + '.md'), 'utf8');
    const preload = ((/^skills:\n((?:  - .+\n)+)/m.exec(srcText) || [])[1] || '').split('\n').map(l => l.replace(/^  - /, '').trim()).filter(Boolean);
    for (const file of ['codex/agents/' + name + '.toml', 'antigravity/agents/' + name + '.md', 'gemini/agents/' + name + '.md']) {
      const t = L(file);
      for (const s of preload) if (!t.includes('`.agents/skills/' + s + '/SKILL.md`')) bad.push(file + ': no preload of ' + s);
      if (JUDGES.includes(name) && !/CANARY/.test(t)) bad.push(file + ': no canary rule');
      if (/^\s+- (write_file|replace|replace_file_content|write_to_file)$/m.test(frontmatter(t) || '')) bad.push(file + ': write tool');
    }
  }
  check('287: each finder helper names the skills it preloads, each judge carries the canary rule, and no helper may write',
    bad.length === 0, why(bad.slice(0, 5).join(' | ')));
}

// 8. The portable scripts, copied byte for byte; the plugin paths some of them
//    name are pinned above, with the reason each still runs from the layout.
{
  // A route that ships (issue #314, pass 2) adds its own script, and the first
  // one the module the routes' scripts share; the manifest says which ship.
  const ROUTE_SCRIPTS = { 'host-reads': 'host-read.js' };
  let routes = {};
  try { routes = JSON.parse(L('tk/manifest.json')).routes || {}; } catch (e) { routes = {}; }
  const carried = Object.keys(ROUTE_SCRIPTS).filter(r => routes[r] === 'carried').map(r => ROUTE_SCRIPTS[r]);
  const want = PORTABLE_SCRIPTS.concat(carried, carried.length ? ['outside-git.js'] : [], ['package-lock.json', 'package.json']).sort();
  const got = relsUnder('tk/scripts/').map(r => r.slice('tk/scripts/'.length));
  const differ = got.filter(n => !fs.existsSync(path.join(SRC, 'scripts', n)) || !Buffer.from(live.files.get('tk/scripts/' + n)).equals(fs.readFileSync(path.join(SRC, 'scripts', n))));
  const naming = PORTABLE_SCRIPTS.filter(n => /CLAUDE_PLUGIN_ROOT|~\/\.claude/.test(L('tk/scripts/' + n))).sort();
  check('287: tk/scripts holds exactly the sixteen portable scripts, each shipped route\'s script and the package files, byte for byte, and only the named ones mention a plugin path',
    got.join(',') === want.join(',') && differ.length === 0 && naming.join(',') === NAMES_PLUGIN_PATHS.join(','),
    why('got ' + got.join(',') + '; differ ' + differ.join(',') + '; naming ' + naming.join(',')));
}

// 9. The scripts run from a project that holds only the layout: no plugin, no
//    .claude/scripts, a scratch home.
{
  const project = tmpDir('agents-layout-project-');
  const home = tmpDir('agents-layout-home-');
  let detail = '';
  let ok = false;
  try {
    const manifest = JSON.parse(L('tk/manifest.json'));
    for (const [rel, entry] of Object.entries(manifest.files)) {
      if (entry.tool === 'all' && !entry.block) write(project, entry.path, live.files.get(rel));
    }
    const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
    for (const k of ['CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_DATA', 'CLAUDE_PROJECT_DIR', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: project, env });
    write(project, 'plans/PLAN-demo.md', '# Demo\n\n**Overall Progress:** `0%`\n\n## Tasks\n\n- [ ] 🟥 **Step 1: Demo** `[sequential]`\n  - Check target `demo`: `grep -c -F "demo" README.md` - before `{"match": "^0$"}` - after `{"match": "^[1-9]"}`\n');
    write(project, 'data.json', JSON.stringify({ title: 'Demo plan', steps: [{ name: 'Demo', status: 'todo' }] }));
    const run = (args) => spawnSync(process.execPath, args, { cwd: project, env, encoding: 'utf8', timeout: 60000 });
    const render = run(['.agents/tk/scripts/render-html.js', '--shell', 'plan', '--name', 'PLAN-demo', '--out-dir', 'plans', '--stable', '--data', 'data.json']);
    const init = run(['.agents/tk/scripts/session-init.js']);
    const lint = run(['.agents/tk/scripts/run-checks.js', '--plan', 'plans/PLAN-demo.md', '--lint']);
    let initJson = null; let lintJson = null;
    try { initJson = JSON.parse(init.stdout); } catch (e) { /* reported below */ }
    try { lintJson = JSON.parse(lint.stdout); } catch (e) { /* reported below */ }
    ok = render.status === 0 && fs.existsSync(path.join(project, 'plans', 'PLAN-demo.html'))
      && init.status === 0 && initJson && initJson.newestPlan === 'PLAN-demo.md'
      && lint.status === 0 && lintJson && lintJson.summary && lintJson.summary.problems === 0;
    detail = 'render ' + render.status + ' ' + (render.stderr || '').slice(0, 120) + '; session-init ' + init.status + ' ' + (init.stderr || '').slice(0, 120) + '; lint ' + lint.status + ' ' + (lint.stdout || lint.stderr || '').slice(0, 160);
  } catch (e) { detail = e.message; }
  check('287: render-html.js, session-init.js and run-checks.js --lint run from a scratch project holding only the layout', ok, why(detail));
}

// 10. The rules block every tool reads: the write-guard, the canary, the local
//     page and the Next line, between the markers setup splices on.
{
  const t = L('AGENTS.md');
  const block = fs.existsSync(path.join(REPO, 'seed', 'agents-block.md')) ? fs.readFileSync(path.join(REPO, 'seed', 'agents-block.md'), 'utf8').trim() : '\0';
  const parts = {
    markers: t.startsWith('<!-- tk:begin -->\n') && t.trimEnd().endsWith('<!-- tk:end -->'),
    seedBlock: t.includes(block),
    writeGuard: t.includes('node .agents/tk/scripts/write-guard.js begin <label>') && t.includes('node .agents/tk/scripts/write-guard.js end <label>') && /INVALID/.test(t),
    canary: /CANARY/.test(t),
    localPage: t.includes('bash .agents/tk/scripts/open-artifact.sh') && /cannot publish/.test(t),
    next: t.includes('`Next:`'),
    rules: /^## Toolkit Rules$/m.test(t),
  };
  check('287: the AGENTS block carries the write-guard, canary, local-page and Next-line rules',
    Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// 11. The version stamp and the hash manifest setup reads on a rerun.
{
  let v = null; let m = null;
  try { v = JSON.parse(L('tk/version.json')); } catch (e) { /* reported below */ }
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const emitted = [...live.files.keys()].filter(r => r !== 'tk/manifest.json').sort();
  const listed = m && m.files ? Object.keys(m.files).sort() : [];
  const wrong = listed.filter(r => !live.files.has(r) || m.files[r].sha256 !== sha(live.files.get(r)) || !m.files[r].path || !['all', 'codex', 'antigravity', 'gemini'].includes(m.files[r].tool));
  check('287: version.json names the build version and manifest.json hashes every emitted file',
    v && v.version === version && m && m.version === version && listed.join('\n') === emitted.join('\n') && wrong.length === 0,
    why('version ' + (v && v.version) + '; listed ' + listed.length + ' of ' + emitted.length + '; wrong ' + wrong.slice(0, 3).join(', ')));
}

// 12. What stays Claude Code only.
{
  const present = ['cloud', 'setup', 'upgrade'].filter(n => relsUnder('skills/' + n + '/').length > 0);
  check('287: the cloud, setup and upgrade skills are not emitted', has('skills/explore/SKILL.md') && present.length === 0, why('present: ' + present.join(', ')));
}

// 13. The layout is an addition: the plugin's own files are the same with it or without it.
{
  let differ = ['(no build)'];
  try {
    const without = plugin.build(SRC, version, { layout: false }).files;
    const others = [...liveAll.keys()].filter(r => !r.startsWith(LAYOUT));
    differ = others.filter(r => !without.has(r) || !Buffer.from(liveAll.get(r)).equals(Buffer.from(without.get(r))));
    for (const r of without.keys()) if (r.startsWith(LAYOUT) || !liveAll.has(r)) differ.push(r);
    if (!others.length || live.files.size === 0) differ.push('(nothing emitted)');
  } catch (e) { differ = [e.message]; }
  check('287: building with and without the layout leaves every other plugin file byte-identical', differ.length === 0, why(differ.slice(0, 5).join(', ')));
}

// 14. Codex's sandbox. Issue #287 shipped a permission profile here and this
// case pinned it (git's folder writable, its hooks and settings locked, no
// rules file). Issue #314 took the profile out, so the case went with it:
// cases 20 and 21 below pin what ships now, a settings file that opens nothing
// and one rules file for the checkpoint script.

// 15. A project's own instructions reach the other agents, which read AGENTS.md
// and no other file name. (Issue #314 added a sentence after this one, on the
// project's own rules files; case 25 pins the whole bullet.)
check('287: the AGENTS block says to read the project\'s CLAUDE.md',
  /^- \*\*This project's own instructions\.\*\* When `CLAUDE\.md` exists at the project root, read it before you start: it holds this project's own instructions, and they apply to every agent\. /m.test(L('AGENTS.md')),
  why('the line is not in AGENTS.md'));

// 16. Child programs. Inside Codex's sandbox a synchronous start fails with
// EPERM whenever the child's stdin is a pipe, which is Node's default, and
// works with stdin ignored, inherited or read from a file (measured
// 2026-11-29; a practice run's build stage could not run its closing check, and
// the review's citation checks failed without a word). So every synchronous
// start in a portable script names its stdin, never as a pipe, and feeds no
// `input`. browse.js is left out: the browser check does not run in Codex,
// whose sandbox also blocks the local port the app would be served on.
{
  const offenders = [];
  const nodePipes = [];
  // spawnProgram and execProgram are the program lookup block's starts (issue
  // #329): each passes its caller's options to spawnSync or execFileSync
  // unchanged, so the caller's call is the one that must name stdin, and the
  // two pass-through calls inside the block are skipped.
  const CALL = /\b(spawnSync|execFileSync|execSync|spawnProgram|execProgram)\s*\(/g;
  for (const name of PORTABLE_SCRIPTS.filter(n => n.endsWith('.js') && n !== 'browse.js')) {
    const src = fs.readFileSync(path.join(SRC, 'scripts', name), 'utf8');
    const blockAt = src.indexOf('// >>> program lookup (issue #329) >>>');
    const blockEnd = blockAt === -1 ? -1 : src.indexOf('// <<< program lookup <<<', blockAt);
    let m;
    while ((m = CALL.exec(src))) {
      const line = src.slice(0, m.index).split('\n').length;
      if (/^\s*(\/\/|\*)/.test(src.split('\n')[line - 1])) continue;   // a mention in a comment
      if (m.index > blockAt && m.index < blockEnd) continue;           // the block's own pass-through
      // The call's own text, by matching its parentheses outside strings.
      let depth = 0; let i = m.index + m[0].length - 1; let quote = null;
      for (; i < src.length; i++) {
        const c = src[i];
        if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
        if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
        if (c === '(') depth++;
        else if (c === ')' && --depth === 0) break;
      }
      const call = src.slice(m.index, i + 1);
      const word = /stdio\s*:\s*['"](\w+)['"]/.exec(call);
      const slot = /stdio\s*:\s*\[\s*([^,\]]+)/.exec(call);            // the stdin slot of an array
      const stdinNamed = word ? word[1] !== 'pipe' : !!slot && !/pipe/.test(slot[1]);
      if (!stdinNamed || /\binput\b\s*[:,}]/.test(call)) offenders.push(name + ':' + line);
      // A Node child's output: in the same sandbox, what a Node child prints
      // to a pipe never arrives, though it exits 0 (git and bash children are
      // fine; measured the same day). Captured in files it arrives.
      // The one exception is the runner's own question, a Node child whose two
      // letters tell it whether this very thing works here.
      const probe = name === 'run-checks.js' && call.includes('process.stdout.write("ok")');
      if (!probe && /^\w+\s*\(\s*process\.execPath\b/.test(call) && /['"]pipe['"]/.test(call)) nodePipes.push(name + ':' + line);
    }
  }
  check('287: no portable script starts a child program with a piped stdin', offenders.length === 0, why(offenders.join(', ')));
  check('287: no portable script reads a Node child\'s output through a pipe', nodePipes.length === 0, why(nodePipes.join(', ')));
}

// 17. Helpers in Codex (a practice run, 2026-11-29). Codex keeps a finished
// helper open and refused the review's fourteenth; and the review stopped when
// the session saved a checkpoint of its own while a verifier's guard was open,
// which the guard reads as the helper's commit. The Codex settings raise the
// cap, and the rules block carries the two sentences the owner approved.
{
  const cfg = L('codex/config.toml');
  const block = L('AGENTS.md');
  const parts = {
    cap: /^\[agents\]\nmax_concurrent_threads_per_session = 32$/m.test(cfg),
    close: block.includes('When a helper\'s answer is saved, close that helper. Codex keeps a finished helper open and refuses to start another once too many are open.'),
    handsOff: block.includes('Between a guard\'s begin and its end, change nothing yourself: no edit, no staged file, no commit. Run `end` first, then do your own work. A commit of your own made while a guard is open reads as the helper\'s, and the guard will say HEAD moved.'),
    // A second practice run stopped at its last check: the test started a local
    // web server, which Codex's sandbox refuses (measured 2026-11-29).
    // Reworded in issue #318 (note 3): Codex runs the command itself and its own prompt asks.
    listener: block.includes('- **Local servers.** Codex\'s sandbox refuses a local network listener. In a test, call the code directly where you can. Where a check truly needs a server, say so, then run that one command yourself and let Codex\'s own prompt ask the user to approve it outside the sandbox.'),
  };
  check('287: the Codex settings raise the helper cap, and the rules say to close a helper and to keep hands off under a guard', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// 18. No dangling script. The write-up skill named correction-ledger.js, which
// the copy does not carry (it reads Claude Code's own session files), so the
// stage could not run its corrections step in a practice run. That step and the
// error-analysis skill are Claude Code only, and no emitted prompt file may
// name a script under .agents/tk/scripts/ that the copy lacks.
{
  const carried = new Set(relsUnder('tk/scripts/').map(r => r.slice('tk/scripts/'.length)));
  const dangling = [];
  for (const [rel, content] of live.files) {
    if (rel.startsWith('tk/scripts/') || Buffer.isBuffer(content)) continue;
    for (const m of String(content).matchAll(/\.agents\/tk\/scripts\/([A-Za-z0-9_.-]+\.(?:js|sh))(?![A-Za-z0-9_-])/g)) if (!carried.has(m[1])) dangling.push(rel + ' -> ' + m[1]);
  }
  const doc = L('skills/document/SKILL.md');
  const parts = {
    noDangling: carried.size > 0 && dangling.length === 0,
    noErrorAnalysis: relsUnder('skills/error-analysis/').length === 0,
    correctionsNote: /^## 6\. Capture Corrections \(the ledger\)\n\nClaude Code only\./m.test(doc),
    noTimeReport: !/correction-ledger/.test(doc) && doc.includes('Leave `timeBreakdown` out'),
  };
  check('287: the copy names no script it does not carry, and the corrections steps are marked Claude Code only', Object.values(parts).every(Boolean), why(JSON.stringify(parts) + ' ' + [...new Set(dangling)].slice(0, 4).join(', ')));
}

// 19. Reading in Codex (a practice run, 2026-11-29). Codex gives a helper no
// Read, Grep or Glob tool: a file is read through the shell. The two judges'
// files say those tools are granted and that the helper has no command access,
// so six of nine double-check helpers refused to open the file they were
// given. Every Codex helper file whose Claude Code tool list has no command
// tool opens with how to read; the two that have one, and the other tools'
// helper files (which have real read tools), do not carry it.
{
  const NOTE = 'Reading files in Codex: Codex has no separate Read, Grep or Glob tool, so read through the shell.';
  const wrong = [];
  let judged = 0;
  for (const rel of relsUnder('codex/agents/')) {
    const name = path.basename(rel, '.toml');
    const source = fs.readFileSync(path.join(SRC, 'agents', name + '.md'), 'utf8');
    const tools = ((/^tools:\s*(.*)$/m.exec(source) || [])[1] || '').split(',').map(s => s.trim());
    const opens = L(rel).includes("developer_instructions = '''\n" + NOTE);
    judged++;
    if (opens === tools.includes('Bash')) wrong.push(name + (opens ? ' carries it' : ' lacks it'));
  }
  const elsewhere = [...relsUnder('antigravity/agents/'), ...relsUnder('gemini/agents/')].filter(r => L(r).includes('Reading files in Codex'));
  check('287: a Codex helper with no command tool is told how to read a file', judged >= 16 && wrong.length === 0 && elsewhere.length === 0,
    why(wrong.concat(elsewhere).slice(0, 6).join(', ') + ' of ' + judged));
}

// 20. Codex's settings file after issue #314. The permission profile is gone:
// Codex's own workspace sandbox keeps git's folder locked, and the file holds
// only the cap on open helpers, so it has no locked path, can be saved in git,
// and is no longer marked local. Literals, never read from the script under test.
{
  const cfg = L('codex/config.toml');
  const code = cfg.replace(/^#.*$/gm, '');
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const entry = m && m.files ? m.files['codex/config.toml'] : null;
  const parts = {
    file: has('codex/config.toml'),
    noProfile: !/default_permissions|permissions|filesystem|\.git|network/.test(code),
    cap: /^\[agents\]\nmax_concurrent_threads_per_session = 32$/m.test(cfg),
    onlyTheCap: code.split('\n').map(l => l.trim()).filter(Boolean).join('|') === '[agents]|max_concurrent_threads_per_session = 32',
    savedInGit: !!entry && entry.path === '.codex/config.toml' && entry.tool === 'codex' && entry.local !== true,
  };
  check('314: the Codex settings file opens nothing in git\'s folder', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// 21. The checkpoint route (issue #314): the script travels in the copy byte
// for byte, and beside it one rules file, a template whose two placeholders
// setup fills with this machine's node program and the project's own script,
// each by its full path. It is the only file marked local (written per machine,
// kept out of git), it holds one rule, and that rule names nothing but the
// script. The rules block says how a checkpoint is saved.
{
  const rulesRel = 'codex/rules/tk-checkpoint.rules';
  const rules = L(rulesRel);
  const source = path.join(SRC, 'scripts', 'checkpoint.js');
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const entry = m && m.files ? m.files[rulesRel] : null;
  const parts = {
    script: has('tk/scripts/checkpoint.js') && fs.existsSync(source) && Buffer.from(live.files.get('tk/scripts/checkpoint.js')).equals(fs.readFileSync(source)),
    // Issue #325: four fixed words, node, the plugin's own script, --project and the project.
    rules: has(rulesRel) && rules.includes('\nprefix_rule(\n    pattern = [{{node}}, {{plugin:checkpoint.js}}, "--project", {{project}}],\n    decision = "allow",\n'),
    oneRule: (rules.replace(/^#.*$/gm, '').match(/prefix_rule\(/g) || []).length === 1 && (rules.match(/\{\{[a-z:.-]+\}\}/g) || []).join(',') === '{{node}},{{plugin:checkpoint.js}},{{project}}',
    place: !!entry && entry.path === '.codex/rules/tk-checkpoint.rules' && entry.tool === 'codex' && entry.local === true && entry.template === true,
    // The only files written per machine are rules files: this one, and one for each route that ships (issue #314, pass 2).
    onlyLocal: !!m && !!m.files && Object.keys(m.files).filter(r => m.files[r].local).every(r => /^codex\/rules\/tk-[a-z-]+\.rules$/.test(r) && m.files[r].template === true) && m.files[rulesRel].local === true,
    block: L('AGENTS.md').includes('- **Saving a checkpoint.** Codex\'s sandbox keeps git\'s folder locked, so `git add`, `git commit`, `git revert` and `git checkout` fail inside it. Run `node .agents/tk/scripts/checkpoint.js where` once: it prints the exact command that saves a checkpoint in this project.'),
    // The save is typed alone: a line that joins it to another command stays
    // inside the sandbox (the practice run joined it to the tests once). The
    // owner approved this clause on 2026-11-30.
    alone: L('AGENTS.md').includes(' Type that command as printed and on a line of its own, with the message file and the paths to save; this project\'s Codex rules let it run outside the sandbox without asking, and a line that joins it to another command stays inside. Undo a saved checkpoint'),
  };
  check('314: the copy carries the checkpoint script', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// 22. Stages move on by themselves outside Claude Code too (issue #314). The
// rules block carries the sentence the owner approved in place of "One stage at
// a time", each stage skill still ends on its Next: line, which now says when
// to move on and when to stop, the plan stage's line is the one stop, and the
// copy carries the script that decides a handoff. Literals, as approved.
{
  const block = L('AGENTS.md');
  const TEXT_1 = '- **Stages move on by themselves.** As in Claude Code, a stage that finishes cleanly starts the next one: run the stage\'s own handoff check first (`node .agents/tk/scripts/session-init.js --chain <stage>`, with the options the stage names), and when it prints `pass`, open the next stage\'s skill and follow it in this session. There are two stops. Exploration always stops at its exits: offer stop, issue, build or plan in one line, wait for the user\'s word, write it into the summary as its `**Next step:**` line, and only then run the handoff check; build makes the change in this session, runs the goal check and saves one checkpoint, and plan opens the plan stage. The plan is the second stop: after the plan stage, present the plan and wait for the user\'s go. When the user says "no chaining", or the check does not print `pass`, stop at the stage\'s `Next:` line and tell the user which command to type.';
  const moves = (next) => '**Next:** `' + next + '`. When this stage\'s handoff check prints `pass`, open that skill and follow it, as the rules block says. When it does not, or the user said "no chaining", stop here and tell the user to type `$' + next + '` in Codex, or `/' + next + '` in Antigravity and Gemini CLI.';
  // Issue 333: exploration always stops at its exits, so its line names what each
  // exit starts, and the plan's line is the second stop (the owner's yes, 2026-12-16).
  const LAST_LINE = {
    explore: '**Next:** the user\'s word at the exits decides: `create-plan` on plan, `create-issue` on issue, nothing more on stop or build. This stage never moves on by itself: show the exits, wait for the word, write it into the summary as its `**Next step:**` line, run the handoff check, and follow the rules block for the exit chosen.',
    'create-plan': '**Next:** `execute`, on the user\'s go. Present the plan and stop here: the plan is the second place a stage never moves on by itself, after the exits at the end of exploration.',
    execute: moves('review'),
    review: moves('document'),
    document: '**Next:** none. This is the last stage of the cycle, so no command follows it.',
  };
  const wrong = [];
  for (const [stage, want] of Object.entries(LAST_LINE)) {
    const lines = L('skills/' + stage + '/SKILL.md').replace(/\s+$/, '').split('\n');
    if (lines[lines.length - 1] !== want) wrong.push(stage + ': ' + String(lines[lines.length - 1]).slice(0, 90));
  }
  const stale = promptRels().filter(r => /Outside Claude Code no stage starts the next one by itself|Nothing starts the next stage by itself here/.test(L(r)));
  const parts = {
    text1: block.includes(TEXT_1),
    readBack: block.split('\n').some(l => l.startsWith('- **Read the request back.** Before the first question or the first action on a request,')),
    oldGone: !block.includes('One stage at a time') && stale.length === 0,
    nextLines: wrong.length === 0,
    handoffScript: has('tk/scripts/session-init.js'),
  };
  check('314: the rules block lets a stage hand off', Object.values(parts).every(Boolean), why(JSON.stringify(parts) + ' ' + wrong.concat(stale).slice(0, 4).join(' | ')));
}

// 23. Helpers a stage starts together run under one guard (issue #314). The
// rules block carries the two texts the owner approved: a helper is closed when
// its answer is saved (no longer "before you start the next one"), and the
// write-guard paragraph opens with the batch form in place of "Never run two
// guarded helpers at once", its other sentences word for word. The bullet on
// the canary for judges is byte for byte what it was at 99720fc: a judge in a
// batch is held to it like any other. Literals, as approved.
{
  const block = L('AGENTS.md');
  const lines = block.split('\n');
  const CLOSE = "When a helper's answer is saved, close that helper. Codex keeps a finished helper open and refuses to start another once too many are open.";
  // Issue #325, the owner's wording 4: only a helper that reads is wrapped.
  const GUARD_OPENS = "- **The write-guard.** In Claude Code no helper can change a file. Here one can, so wrap every helper that only reads (a reviewer, a judge, the map helper) in the write-guard. A helper the build stage starts to write files for a parallel step is not wrapped: its changes are the work.";
  // Pass 2 added one approved sentence after the batch command, on the label a batch takes.
  const BATCH = "  Helpers a skill starts together run as one batch: `node .agents/tk/scripts/write-guard.js begin <label> --batch <name>,<name>`, start them all, wait for every answer, then `node .agents/tk/scripts/write-guard.js end <label> <word>`. Label a batch with the run's stamp and `batch-<n>`, counting from 1 within the run (`2026-10-31-120000-batch-1`), never with the bare stamp: a helper that is run again one at a time takes the stamp and its own name, and the guard refuses a label an earlier batch already used. It prints one line for each helper. `CLEAN`: use that answer. `INVALID`: something changed while the batch ran, and the guard cannot tell whose change it was, so it has put the files back; throw every answer in the batch away and run those helpers again one at a time, each under its own guard as above. The guard refuses a second begin while one is open. The canary rule below holds for every judge in a batch. Between a guard's begin and its end, change nothing yourself: no edit, no staged file, no commit. Run `end` first, then do your own work. A commit of your own made while a guard is open reads as the helper's, and the guard will say HEAD moved.";
  const CANARY = "- **The canary for judges.** A judge (a skeptic of the double-check, the fix verifier, the plan critic, the design critic or comparer, the decision checker) must never see this conversation. Before the first judge of a run, run `node -e \"console.log('CANARY: ' + require('crypto').randomBytes(6).toString('hex'))\"` so its line sits in this conversation, and keep that line. Never put it in a helper's prompt. Each judge's helper file tells it to repeat a canary line it can see as its first line, so a judge whose answer starts with your canary line saw this conversation: throw that answer away and start the judge once more. A judge whose answer starts with it a second time counts as a helper that failed, handled as the skill says for one.";
  const parts = {
    close: block.includes(CLOSE) && !block.includes('close that helper before you start the next one'),
    guardOpens: lines.includes(GUARD_OPENS) && !block.includes('one helper at a time:'),
    batch: lines.includes(BATCH),
    oldGone: !block.includes('Never run two guarded helpers at once') && !block.includes('because it cannot tell two helpers\' changes apart'),
    canary: lines.filter(l => l === CANARY).length === 1,
  };
  check('314: the rules block describes a batch', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// 24. Models outside Claude Code (issues #314 and #337). The copy names no
// Claude model, and every stage runs on the model the session uses. Since #337
// the copy's page about models says, for each tool, what best, fit and cheap
// mean: Codex's cheap starts the reviewers and the map helper on a cheaper
// Codex model, passed when the helper starts; Antigravity and Gemini CLI get no
// modes. So the explore skill asks the Models question with its opening words
// and a note read from that page, asks it only where the page gives the tool
// modes that differ, and carries the answer into the summary and the map
// refresh. The model check stays out of the build skill and the plan skill
// still closes with "say go" alone: the build never moves to another session.
// The rules block says the same in the texts the owner approved. Literals.
{
  const TEXT_9 = 'Claude Code\'s tested model choices are left out of this copy. What Codex\'s scored runs measured is under "Model modes" above.';
  const MANUAL_NOTE = 'Models in this tool: what best, fit and cheap mean for each tool, and which helpers they move, is under "Model modes" in `.agents/tk/skills/shared/model-routing.md`. Claude Code\'s tested model choices are left out of this copy.';
  const TEXT_7 = '- **Models.** "Model modes" in `.agents/tk/skills/shared/model-routing.md` says, for each tool, what best, fit and cheap mean. Where it gives this tool modes that differ, the explore skill asks "Models: best, fit or cheap?", and the review, the full review and the map builder start the reviewers and the map helper as that page says under "Starting a helper"; every judge runs on the model this session uses. Where it gives none, never ask the question, write `fit` where a plan needs a `**Models:**` line, and start every helper with no model. Either way every stage runs on the model this session uses, a helper at the thinking level its helper file names, and a plan is ready when the user says go, in this session.';
  const TEXT_8_ENDS = 'A Claude model name (`opus`, `sonnet`, `haiku`, `fable`) names a tier here: where a `models.perRole` value gives one, the page about models maps it to this tool\'s model, as the Models bullet above says; anywhere else it does not apply.';
  const QUESTION = '   > Models: best, fit or cheap? [fit] (<the note>)';
  const RULE = '   The second line is the cycle\'s model mode ("Model modes" in `.agents/tk/skills/shared/model-routing.md`). In place of `<the note>`, give that page\'s line "The question\'s note" for this tool, as written there. Leave the line out when the arguments already carry a `mode:<m>` word, and use that mode. The page says which modes come to the same thing in this tool: when all three do, leave the second line out and write fit; when two do, add after the question which two are the same. Whenever the second line is asked, the two lines are a stop, not a routine choice: ask them in a message of their own before any other work, even when the request seems to answer the first, and wait for the answer; never pick the mode for the user.';
  const block = L('AGENTS.md');
  const explore = L('skills/explore/SKILL.md');
  const read = promptRels().filter(r => r === 'AGENTS.md' || r.startsWith('skills/') || r.startsWith('tk/skills/') || r.startsWith('codex/'));

  const asking = read.filter(r => r !== 'AGENTS.md' && /Models: best, fit or cheap\?/.test(L(r)));
  const question = {
    onlyExplore: asking.join(',') === 'skills/explore/SKILL.md',
    question: explore.split('\n').includes(QUESTION),
    rule: explore.split('\n').includes(RULE),
    stillAsksTheMode: /^ {3}> Scoping or vision\? \[scoping\]$/m.test(explore),
    // The rule for reading the answer and the summary's two Models rows, as the source has them.
    answerRule: explore.includes('   - **Models:** empty -> fit; `best`, `fit` or `cheap` (or `b`, `f`, `c`) -> that mode; anything else -> fit, said out loud.'),
    summaryRows: /^- \*\*Models\*\* - the Models answer \(best, fit or cheap\)/m.test(explore) && /^- Models: the Models answer \(best, fit or cheap\)$/m.test(explore),
    // The map is refreshed with the answer, as in Claude Code.
    mapGetsTheMode: explore.includes('On a yes, run `/index mode:<m>`, with `<m>` the Models answer, then read the fresh map') && explore.includes('Then invoke `/index mode:<m>`, with `<m>` the Models answer, to generate the map.'),
    noClaudeNote: !/Sonnet for the review|Fit and cheap build on Opus/.test(explore),
    rulesBlock: block.split('\n').includes(TEXT_7),
    before: block.indexOf(TEXT_7) !== -1 && block.indexOf(TEXT_7) < block.indexOf('- **Words written for Claude Code.**'),
  };
  check('337: the Codex copy asks the Models question', Object.values(question).every(Boolean), why(JSON.stringify(question) + ' ' + asking.join(', ')));

  // Since #337 a Claude name may appear as a tier of the owner's tier map, never
  // as a model to run: every line naming one also says "tier".
  const named = [];
  for (const r of read) L(r).split('\n').forEach((line, i) => { if (/\b(Opus|Sonnet|Haiku|Fable)\b/.test(line) && !/\btiers?\b/.test(line)) named.push(r + ':' + (i + 1)); });
  const names = {
    none: named.length === 0,
    modelCheckGone: !L('skills/execute/SKILL.md').includes('**Model check:**'),
    text8: block.includes(TEXT_8_ENDS) && !block.includes('does not apply: every helper runs on the model this session uses.'),
  };
  check('314: the copy names no Claude model', Object.values(names).every(Boolean), why(JSON.stringify(names) + ' ' + named.length + ' line(s): ' + named.slice(0, 6).join(', ')));

  const plan = L('skills/create-plan/SKILL.md');
  const closing = {
    sayGo: plan.includes('Close by telling the user the plan is ready: saying "go" runs `/execute` in this session.'),
    noModes: !/fit or cheap:\*\*|\*\*best:\*\*|in the form its Models line asks for/.test(plan),
    stillStops: plan.includes('Present the plan and stop.'),
  };
  check('314: the copy\'s plan stage closes with say go', Object.values(closing).every(Boolean), why(JSON.stringify(closing)));

  // The model table: every heading the source has is a heading here, the rules
  // other files point at are there in the page's words, and the two sections on
  // Claude Code's tested choices hold one note each.
  const table = L('tk/skills/shared/model-routing.md');
  const manual = L('tk/skills/shared/toolkit-reference.md');
  const HEADINGS = ['# Models and helpers in this tool', '## The rule', '## The roster', '## Model modes', '## Guardrails', '## Fallback', '## Tested and revoked', '## Decision models, tested'];
  const KEPT = ['Every stage runs on the model this session uses. In Codex the cycle\'s model mode starts the reviewers and the map helper on the model Claude Code\'s mode would give them, read through the tier map', '- **A judge never sees this conversation.**', '| Helper | Thinking | Used by |', '| `audit-skeptic` | high |',
    '1. **Answers in a fixed form.**', '2. **One more start, at most.**', 'When a named helper has no file, start a plain helper with no helper file'];
  const section = (t, heading) => { const lines = t.split('\n'); const at = lines.indexOf(heading); if (at === -1) return null; let end = at + 1; while (end < lines.length && !/^#{1,6} /.test(lines[end])) end++; return lines.slice(at + 1, end).join('\n').trim(); };
  const kept = {
    headings: table.split('\n').filter(l => /^#{1,2} /.test(l)).join('|') === HEADINGS.join('|'),
    rules: KEPT.every(k => table.includes(k)),
    cutHoldTheNote: ['## Tested and revoked', '## Decision models, tested'].every(h => section(table, h) === TEXT_9),
    tiersGone: !table.includes('Why these tiers') && table.split('\n').filter(l => l === TEXT_9).length === 2,
    manual: section(manual, '### Model Modes') === MANUAL_NOTE && manual.includes('### Subagent Strategy') && manual.includes('## Git Workflow'),
  };
  check('314: the copy\'s model table keeps the rules other files point at', Object.values(kept).every(Boolean), why(JSON.stringify(kept)));

  // Only Codex gets modes: the page gives Codex a cheap that differs once its
  // model line names one, and gives Antigravity and Gemini CLI none; the
  // explore rule leaves the question out where all three come to the same.
  const modes = section(table, '## Model modes') || '';
  const only = {
    codex: modes.includes('**Codex.** The modes are Claude Code\'s, read through the tier map below. Best starts the reviewers on the model this session uses, fit on the Opus tier, cheap on the Sonnet tier, and `index-mapper` runs on the Sonnet tier in every mode, as in Claude Code.'),
    others: modes.includes('**Antigravity and Gemini CLI.** All three modes come to the same thing: every helper runs as its helper file says, and no start passes a model.'),
    tierMap: modes.split('\n').filter(l => /^\*\*The tier map in Codex, strongest first:\*\* `fable` is `[^`]+`, `opus` is `[^`]+`, `sonnet` is `[^`]+`, `haiku` is `[^`]+`\./.test(l)).length === 1,
    theNote: modes.split('\n').filter(l => l.startsWith('**The question\'s note in Codex:**')).length === 1,
    // The roster the copy's startup script reads names each helper's tier as
    // Claude Code's agent file does.
    roster: (() => { try { const r = JSON.parse(L('tk/roster.json')); return agentNames.every(n => typeof r[n] === 'string') && r['index-mapper'] === 'sonnet'; } catch (e) { return false; } })(),
    noOtherToolNote: !/\*\*The question's note in (Antigravity|Gemini)/.test(modes),
    starting: modes.includes('**Starting a helper.**') && modes.includes('3. A judge never takes a model, in any mode.') && modes.includes('4. When Codex refuses the model name'),
    // No helper starts above the session's model: the tier's model is passed
    // only when it sits below this session's model in the map (review of
    // 4d001ea..e7d453d, R11).
    neverAbove: modes.includes('Pass it only when that model sits below this session\'s model in the map. When this session\'s model is that model, sits below it, or is not in the map, start the helper with no model'),
    ruleAsksOnlyWhereTheyDiffer: explore.includes('when all three do, leave the second line out and write fit'),
  };
  check('337: only Codex gets modes on the page', Object.values(only).every(Boolean), why(JSON.stringify(only)));

  // No line that starts a judge names a model or a way to pass one. Table rows
  // only name helpers. The scan is tried on two planted lines first.
  const JUDGE_NAMES = ['audit-skeptic', 'fix-verifier', 'plan-critic', 'design-critic', 'design-comparer', 'decision-checker'];
  const JUDGE_LINE = new RegExp('subagent_type=(?:' + JUDGE_NAMES.join('|') + ')\\b|the helper `(?:' + JUDGE_NAMES.join('|') + ')`|`(?:' + JUDGE_NAMES.join('|') + ')` (?:agent|helper)');
  const PASSES_A_MODEL = /\b(sonnet|opus|haiku|fable)\b|\bmodel\s*[=:]\s*["'`]?[a-z]|`model` set|model set to|cheap's model|`cheaper`|models\.perRole/i;
  const judgeStarts = (files) => {
    const out = { lines: 0, bad: [] };
    for (const [rel, t] of files) t.split('\n').forEach((line, i) => {
      if (/^\s*\|/.test(line) || !JUDGE_LINE.test(line)) return;
      out.lines++;
      if (PASSES_A_MODEL.test(line)) out.bad.push(rel + ':' + (i + 1));
    });
    return out;
  };
  const planted = judgeStarts([['a.md', 'Start the helper `fix-verifier` with `model` set to cheap\'s model.'], ['b.md', 'Send the shard to the helper `audit-skeptic` and wait.']]);
  const live24 = judgeStarts(promptRels().map(r => [r, L(r)]));
  check('337: no judge start in the copy names a model',
    planted.lines === 2 && planted.bad.join(',') === 'a.md:1' && live24.lines >= 8 && live24.bad.length === 0,
    why('planted ' + JSON.stringify(planted) + '; live ' + live24.lines + ' judge lines, naming a model: ' + live24.bad.slice(0, 5).join(', ')));
}

// 25. The small holes of issue #314.
// (a) Codex may start a skill by itself when a request matches its description.
// For a command that is what Claude Code does too. For an entry that is not a
// command (the rule files and criteria other skills open by their path, and the
// writing guide) it is not: each of those carries Codex's own policy file,
// agents/openai.yaml inside the skill's folder, with allow_implicit_invocation
// false (Codex's skills page, learn.chatgpt.com/docs/build-skills, read
// 2026-11-29: "When `false`, Codex won't implicitly invoke the skill based on
// user prompt; explicit `$skill` invocation still works."). Both lists are
// literals: 16 entries that are not commands, 27 that are.
{
  const NOT_COMMANDS = ['design-rules', 'dispatch-contract', 'html-viewing', 'loop-rules', 'project-context', 'report-rules', 'review-browser-criteria', 'review-code-criteria',
    'review-commands-criteria', 'review-copy-criteria', 'review-deps-criteria', 'review-page', 'review-plan-criteria', 'review-security-criteria', 'review-ux-criteria', 'writing'];
  const COMMANDS = ['ask-gemini', 'ask-gpt', 'audit-html', 'codebase-to-course', 'create-issue', 'create-plan', 'document', 'execute', 'explore', 'index', 'learning-opportunity', 'merge',
    'pair-debug', 'peer-review', 'playground', 'review', 'review-browser', 'review-code', 'review-commands', 'review-copy', 'review-deps', 'review-full', 'review-plan', 'review-security',
    'review-ux', 'security-audit', 'worktree'];
  const entries = [...new Set(relsUnder('skills/').map(r => r.split('/')[1]))].sort();
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const policy = (name) => 'skills/' + name + '/agents/openai.yaml';
  const wrong = [];
  for (const name of NOT_COMMANDS) {
    const code = L(policy(name)).replace(/^#.*$/gm, '').split('\n').filter(l => l.trim() !== '').join('\n');
    const entry = m && m.files ? m.files[policy(name)] : null;
    if (!has(policy(name)) || code !== 'policy:\n  allow_implicit_invocation: false') wrong.push(name + ' has no policy file that says so');
    else if (!entry || entry.path !== '.agents/' + policy(name) || entry.tool !== 'codex') wrong.push(name + ' policy file is placed wrong');
  }
  for (const name of COMMANDS) if (has(policy(name))) wrong.push(name + ' is a command and carries the policy file');
  check('314: an entry that is not a command is never started by Codex itself',
    NOT_COMMANDS.length === 16 && COMMANDS.length === 27 && entries.join(',') === NOT_COMMANDS.concat(COMMANDS).sort().join(',') && wrong.length === 0,
    why(entries.length + ' entries; ' + wrong.slice(0, 5).join(' | ')));
}
// (b) A project's own rules files reach the other agents, and (c) the rule for
// pages names every page a stage renders: two sentences the owner approved,
// each at the end of its bullet. Literals. (Pass 2 added one approved sentence
// after (b), on the project's own commands: the bullet is pinned whole, with it.)
{
  const lines = L('AGENTS.md').split('\n');
  const OWN_RULES = '- **This project\'s own instructions.** When `CLAUDE.md` exists at the project root, read it before you start: it holds this project\'s own instructions, and they apply to every agent. When the folder `.claude/rules/` holds files other than `toolkit.md`, read them too: they are this project\'s own rules.';
  const PAGES_ENDS = ' Render without `--no-abs`, and skip every step about publishing to claude.ai. This holds for every page a stage renders: the plan page, the review page and the cycle page.';
  const OWN_COMMANDS = ' This project\'s own commands, skills and helpers under `.claude/` are listed beside the toolkit\'s: each has a short entry that points at its file, and the bullet "Words written for Claude Code" applies to that file too.';
  check('314: the rules block names the project\'s own rules files', lines.includes(OWN_RULES + OWN_COMMANDS), why(String(lines.find(l => l.startsWith('- **This project\'s own instructions.**'))).slice(-160)));
  const pages = lines.find(l => l.startsWith('- **Pages.**')) || '';
  check('314: the rules block covers every page', pages.endsWith(PAGES_ENDS), why(pages.slice(-200)));
}

// Issue #314, pass 2, and #325: the route for side copies, withheld in v8.1.1
// and retired with its script in #325's close-out. The copy carries neither
// the script nor its rules template, the manifest names no such route, and
// the block, right after the checkpoint bullet, says Codex asks.
{
  const t = L('AGENTS.md');
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const rulesRel = 'codex/rules/tk-side-copies.rules';
  const after = t.indexOf('- **Saving a checkpoint.**') !== -1 && t.indexOf('- **Side copies.**') > t.indexOf('- **Saving a checkpoint.**') && t.indexOf('- **Side copies.**') < t.indexOf('- **Local servers.**');
  const parts = {
    noRoute: !!m && !(m.routes && 'side-copies' in m.routes),
    noScript: !has('tk/scripts/sidecopy.js') && !has(rulesRel),
    after,
    // Issue #325, the owner's wording 1.
    block: t.includes('- **Side copies.** Work in a side copy from a Codex session opened in the project\'s main folder. Git\'s folder is locked for side copies too, and in this release no script is let past that lock for them: where a skill says `git worktree add`, `git branch -m`, `git checkout -b` or `git worktree remove`, run that command and let the user approve it. Save a checkpoint inside a side copy with the checkpoint command and `--in <the side copy\'s folder>` before `save`. This is for Codex only.'),
  };
  check('314: the rules block says how to work in a side copy', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// Issue #314, pass 2: the route for reading from the host. When it ships, the
// copy carries its script and its rules template, and the rules block says how
// to use it, right after the side-copies bullet. When the sandbox test broke
// it, none of that is in the copy, the manifest names the route withheld, and
// the block says Codex asks.
{
  const t = L('AGENTS.md');
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const rulesRel = 'codex/rules/tk-host-reads.rules';
  const state = m && m.routes ? m.routes['host-reads'] : undefined;
  const entry = m && m.files ? m.files[rulesRel] : null;
  const after = t.indexOf('- **Reading from the host.**') > t.indexOf('- **Side copies.**') && t.indexOf('- **Side copies.**') !== -1 && t.indexOf('- **Reading from the host.**') < t.indexOf('- **Local servers.**');
  const parts = state === 'carried' ? {
    scripts: has('tk/scripts/host-read.js') && has('tk/scripts/outside-git.js'),
    rules: has(rulesRel) && L(rulesRel).includes('\nprefix_rule(\n    pattern = [{{node}}, {{plugin:host-read.js}}, "--project", {{project}}],\n    decision = "allow",\n'),
    place: !!entry && entry.path === '.codex/rules/tk-host-reads.rules' && entry.tool === 'codex' && entry.local === true && entry.template === true,
    after,
    block: t.includes('- **Reading from the host.** Codex\'s sandbox keeps the network off. To read an issue, a pull request, the list of pull requests, a pull request\'s changes or the newest landing, to fetch from `origin`, or to scan packages, run `node .agents/tk/scripts/host-read.js where` once and type the command it prints, on a line of its own, with `issue <n>`, `pr <n>`, `pr-list`, `pr-diff <n>`, `merged`, `fetch [<branch>]` or `audit`.')
      && t.includes('It prints what the matching `gh`, `glab`, `git fetch` or `npm audit --json` call prints. Where a skill names one of those calls, use this instead.')
      && t.includes('Every other call on the network still asks. This is for Codex only.'),
    // Measured in the sandbox: `merge-check.js --pr <n>` cannot reach the host there, and `--pr-body <file>` works.
    savedPr: t.includes('Where a skill runs `merge-check.js` with `--pr <n>`, run `pr <n>` first, save what it prints to a file, and pass `--pr-body <file>` in place of `--pr <n>`')
      && t.includes('In place of `merge-check.js --wait`, run `pr <n>` again, a few seconds apart for at most ninety seconds, until it shows the pull request can merge at the pushed head. Stop at once when it shows the pull request is no longer open, and when the ninety seconds pass, tell the user it is not ready.'),
  } : {
    withheld: state === 'withheld',
    noScript: !has('tk/scripts/host-read.js') && !has(rulesRel),
    after,
    block: t.includes('- **Reading from the host.** Codex\'s sandbox keeps the network off, so reading an issue or a pull request, fetching and scanning packages each need the user\'s yes through Codex\'s own prompt. Say in one line why the call is needed.'),
  };
  check('314: the rules block says how to read from the host', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// Issue #314, pass 2, and #325: the route for the local part of a landing,
// withheld in v8.1.1 and retired with its script in #325's close-out. The copy
// carries neither the script nor its rules template, the manifest names no
// such route, and the block, right after the host-reads bullet, says Codex
// asks at every step.
{
  const t = L('AGENTS.md');
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const rulesRel = 'codex/rules/tk-landing.rules';
  const at = t.indexOf('- **Landing.**');
  const after = at !== -1 && at > t.indexOf('- **Reading from the host.**') && t.indexOf('- **Reading from the host.**') !== -1 && at < t.indexOf('- **Local servers.**');
  const parts = {
    noRoute: !!m && !(m.routes && 'landing' in m.routes),
    noScript: !has('tk/scripts/land.js') && !has(rulesRel),
    after,
    // Issue #325, the owner's wording 2.
    block: t.includes('- **Landing.** Each local step of a landing (a merge, one side of a file, a finished merge, a temporary side copy, a removed branch, a pull, the cut point, the landing style, the landing mark) writes git\'s folder, and in this release no script is let past that lock for it: run the command the landing skill names and let the user approve it. The push and the merge on the host still ask. This is for Codex only.'),
  };
  check('314: the rules block says how to land', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// Issue #325: landing and side copies in Codex ask again. Their routes were
// withheld in v8.1.1 and retired with their scripts in the close-out, so the
// build knows only the host-reads route: the copy carries neither script nor
// rules template for the other two and the manifest names neither, while
// reading from the host still ships with the module the routes' scripts share,
// which the checkpoint script's side-copy form loads too.
{
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const routes = (m && m.routes) || {};
  const files = Object.keys((m && m.files) || {});
  const parts = {
    onlyHostReads: layoutLib.ROUTES.map(r => r.name).join(',') === 'host-reads',
    unnamed: !('side-copies' in routes) && !('landing' in routes),
    hostReadsKept: routes['host-reads'] === 'carried' && has('tk/scripts/host-read.js') && has('tk/scripts/outside-git.js') && has('codex/rules/tk-host-reads.rules'),
    noScripts: !has('tk/scripts/sidecopy.js') && !has('tk/scripts/land.js'),
    noRules: !has('codex/rules/tk-side-copies.rules') && !has('codex/rules/tk-landing.rules'),
    noEntries: files.length > 0 && !files.some(k => /^tk\/scripts\/(sidecopy|land)\.js$|^codex\/rules\/tk-(side-copies|landing)\.rules$/.test(k)),
  };
  check('325: the copy carries no rule and no script for landing or side copies', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// Issue #325, the owner's wording 11, 12 and 13, as the Codex copies carry
// them (rewrite rules in LAYOUT_OVERRIDES and CODEX_HELPER_NOTES). Literals,
// as approved; each old sentence is gone from the copy and kept in the source.
{
  const doc = L('skills/document/SKILL.md');
  const docSource = fs.readFileSync(path.join(SRC, 'commands', 'document.md'), 'utf8');
  const parts = {
    keepAgents: doc.includes('A stale toolkit block in `AGENTS.md` is the plugin\'s upgrade command in Claude Code\'s job, not this command\'s: it replaces the text between the toolkit\'s two marker lines and keeps everything around them. Never delete `AGENTS.md`: the user\'s own text lives in it.')
      && !doc.includes('the fix is to delete the file') && docSource.includes('the fix is to delete the file'),
    prAsks: doc.includes('In step 4, show the PR draft and ask in your reply before creating it: here a new pull request always asks.') && !doc.includes('M9 exempts that one PR') && docSource.includes('M9 exempts that one PR'),
  };
  check("325: the write-up command's Codex copy keeps AGENTS.md and asks before a new pull request", Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}
{
  const stages = L('tk/skills/shared/hitl-stages.md');
  const manual = L('tk/skills/shared/toolkit-reference.md');
  const TYPED = 'A push typed into a terminal is checked too when setup installed the push check as a git hook.';
  const parts = {
    fetch: stages.includes('fetch with the host-read script\'s `fetch` action and check again); a missing script is treated the same:') && !stages.includes('run `git fetch <remote>` and check again'),
    noStableCopy: !stages.includes('current/scripts/pre-push-check.js'),
    typed: stages.includes(TYPED) && !stages.includes('is not checked') && manual.includes(TYPED) && !manual.includes('in a terminal is not checked'),
  };
  check("325: the push rule's Codex copy fetches through the host-read script and checks a typed push through the hook", Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}
{
  const NOTE = 'Run the package scan through the host-read script\'s `audit` action. `npm outdated` and `gh api` need the network, so each asks the user.';
  const parts = {
    codexDeps: L('codex/agents/review-deps-finder.toml').includes(NOTE),
    otherToolsKeepNetwork: !L('antigravity/agents/review-deps-finder.md').includes(NOTE) && !L('gemini/agents/review-deps-finder.md').includes(NOTE),
    sideCopyAdvice: L('skills/worktree/SKILL.md').includes('Stay in this session and work in the side copy from here. Its copy of the toolkit\'s packages is not installed: `npm install --prefix .agents/tk/scripts` there needs the user\'s yes.')
      && !L('skills/worktree/SKILL.md').includes('Open that path in a new editor window'),
  };
  check('325: the dependency helper in Codex scans through the host-read script, and the side copy advice stays in the session', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// Issue #314, pass 2: what leaves the machine asks. The copy carries one more
// rules file, the same on every machine and saved in git, with a `prompt` rule
// for each plain form of a send and no other decision, and the rules block
// says to type a send in its plain form, right after the push check's bullet.
{
  const t = L('AGENTS.md');
  let m = null;
  try { m = JSON.parse(L('tk/manifest.json')); } catch (e) { /* reported below */ }
  const rel = 'codex/rules/tk-sends.rules';
  const text = has(rel) ? L(rel) : '';
  const entry = m && m.files ? m.files[rel] : null;
  const FORMS = [['git', 'push'], ['gh', 'pr', 'create'], ['gh', 'pr', 'merge'], ['gh', 'issue', 'create'], ['glab', 'mr', 'create'], ['glab', 'mr', 'merge'], ['glab', 'issue', 'create']];
  const rule = (words) => 'prefix_rule(\n    pattern = [' + words.map(w => JSON.stringify(w)).join(', ') + '],\n    decision = "prompt",\n    justification = "This leaves the machine, so the user decides each time.",\n)';
  const comment = text.split('\n').filter(l => l.startsWith('#')).map(l => l.replace(/^# ?/, '')).join(' ');
  const bullets = t.split('\n').filter(l => l.startsWith('- **'));
  const at = bullets.findIndex(l => l.startsWith('- **The push check.**'));
  const parts = {
    file: has(rel),
    // Every send's rule; the 318 case below counts the whole file, host writes included.
    rules: FORMS.every(f => text.includes(rule(f))),
    onlyPrompt: text !== '' && !/decision = "(?!prompt")/.test(text),
    comment: comment.includes('The LLM Peer Review toolkit\'s rule for what leaves this machine. A push, a new pull request, a landing on the host and a new issue, typed in their plain form, ask in Codex whether or not the network is on. With the network off, as the toolkit ships it, every form of them asks, because the sandbox blocks the network. Codex applies the strictest matching rule, so nothing here can loosen another rule.'),
    place: !!entry && entry.path === '.codex/rules/tk-sends.rules' && entry.tool === 'codex' && entry.local !== true && entry.template !== true,
    after: at !== -1 && String(bullets[at + 1] || '').startsWith('- **What leaves this machine.**'),
    block: t.includes('- **What leaves this machine.** A push, a new pull request, a landing on the host and a new issue ask twice here: once in your reply, as the loop rules say for anything that leaves the machine, and once in Codex\'s own prompt. Type each of them in its plain form, on a line of its own (`git push ...`, `gh pr create ...`), so this project\'s rule for them applies even when the network is on. Never look for a way around either question. Opening a page in the browser and starting a local server go through Codex\'s own prompt as well.'),
  };
  check('314: the copy carries the rule that makes a send ask', Object.values(parts).every(Boolean), why(JSON.stringify(parts)));
}

// Issue #318 (note 5 of the pass 2 review): the same rule asks before the
// other calls that write to the host: a release, a comment, a close, an edit
// or a review, and a call to the host's API, on GitHub and on GitLab. With the
// network off they ask anyway; this makes them ask with the network on too.
{
  const rel = 'codex/rules/tk-sends.rules';
  const text = has(rel) ? L(rel) : '';
  const HOST_WRITES = [['gh', 'release'], ['gh', 'issue', 'comment'], ['gh', 'issue', 'close'], ['gh', 'issue', 'edit'], ['gh', 'issue', 'reopen'], ['gh', 'issue', 'delete'],
    ['gh', 'pr', 'comment'], ['gh', 'pr', 'close'], ['gh', 'pr', 'edit'], ['gh', 'pr', 'review'], ['gh', 'pr', 'ready'], ['gh', 'api'],
    ['glab', 'release'], ['glab', 'issue', 'note'], ['glab', 'issue', 'close'], ['glab', 'issue', 'update'], ['glab', 'issue', 'reopen'], ['glab', 'issue', 'delete'],
    ['glab', 'mr', 'note'], ['glab', 'mr', 'close'], ['glab', 'mr', 'update'], ['glab', 'mr', 'approve'], ['glab', 'api']];
  const rule = (words) => 'prefix_rule(\n    pattern = [' + words.map(w => JSON.stringify(w)).join(', ') + '],\n    decision = "prompt",\n    justification = "This leaves the machine, so the user decides each time.",\n)';
  const missing = HOST_WRITES.filter(f => !text.includes(rule(f))).map(f => f.join(' '));
  const comment = text.split('\n').filter(l => l.startsWith('#')).map(l => l.replace(/^# ?/, '')).join(' ');
  const parts = {
    every: text !== '' && missing.length === 0,
    count: (text.match(/prefix_rule\(/g) || []).length === 7 + HOST_WRITES.length,
    onlyPrompt: text !== '' && !/decision = "(?!prompt")/.test(text),
    comment: comment.includes('A release, a comment, a close, an edit or a review on the host, and a call to the host\'s API, ask the same way.'),
  };
  check('318: the send rule asks before a release, a comment and an api call', Object.values(parts).every(Boolean), why(JSON.stringify(parts) + ' missing: ' + missing.join(', ')));
}

// Issue #314, pass 2: the rules block says a project's own commands, skills
// and helpers are listed beside the toolkit's, at the end of the bullet about
// the project's own instructions.
{
  const t = L('AGENTS.md');
  const bullet = t.split('\n').find(l => l.startsWith('- **This project\'s own instructions.**')) || '';
  const SENTENCE = 'This project\'s own commands, skills and helpers under `.claude/` are listed beside the toolkit\'s: each has a short entry that points at its file, and the bullet "Words written for Claude Code" applies to that file too.';
  check('314: the rules block names the project\'s own commands',
    bullet.endsWith(' ' + SENTENCE) && bullet.includes('When `CLAUDE.md` exists at the project root, read it before you start') && t.split(SENTENCE).length === 2,
    why(bullet.slice(-260)));
}

// Issue #314, pass 2: the copy's page about models is written for these tools.
// Pass 1 shipped Claude Code's page with three sections cut, and its roster
// still named a Claude model beside every helper. The copy now carries a page
// of its own, seed/agents-model-routing.md, as it is: no Claude model in any
// case, one table row for each helper file the copy holds with the thinking
// level that file sets, and every section heading of the page it replaces,
// because skills point at those by name. The rules block also says what label
// a batch of helpers takes.
{
  const REL = 'tk/skills/shared/model-routing.md';
  const page = has(REL) ? L(REL) : '';
  const seedFile = path.join(REPO, 'seed', 'agents-model-routing.md');
  const seed = fs.existsSync(seedFile) ? fs.readFileSync(seedFile, 'utf8') : null;
  const named = page.split('\n').filter(l => /\b(opus|sonnet|haiku)\b/i.test(l) && !/\btiers?\b/.test(l));
  check('314: the copy\'s model page is written for Codex',
    seed !== null && page === seed && page.startsWith('# Models and helpers in this tool\n') && named.length === 0,
    why('seed file ' + (seed === null ? 'missing' : 'there') + '; same text ' + (page === seed) + '; opens ' + JSON.stringify(page.slice(0, 40)) + '; model words ' + named.length));
  // The table: each helper named in a first cell, with the row's second cell.
  const table = new Map();
  for (const row of page.split('\n').filter(l => /^\| `/.test(l))) {
    const cells = row.split('|').map(c => c.trim());
    for (const m of cells[1].matchAll(/`([^`]+)`/g)) table.set(m[1], cells[2]);
  }
  const helpers = [...live.files.keys()].map(rel => /^codex\/agents\/([^/]+)\.toml$/.exec(rel)).filter(Boolean).map(m => m[1]).sort();
  const effortOf = (name) => (/^model_reasoning_effort = "([a-z]+)"$/m.exec(L('codex/agents/' + name + '.toml')) || [])[1];
  const off = helpers.filter(n => table.get(n) !== effortOf(n)).map(n => n + ' ' + table.get(n) + '/' + effortOf(n)).concat([...table.keys()].filter(n => !helpers.includes(n)).map(n => n + ' has no helper file'));
  check('314: the model page\'s table matches the helper files', helpers.length > 0 && table.size === helpers.length && off.length === 0, why(helpers.length + ' helper files, ' + table.size + ' in the table; ' + off.join(' | ')));
  const sourceHeadings = fs.readFileSync(path.join(SRC, 'skills', 'shared', 'model-routing.md'), 'utf8').split('\n').filter(l => /^## /.test(l));
  const lost = sourceHeadings.filter(h => !page.split('\n').includes(h));
  check('314: the model page keeps every heading another file points at', sourceHeadings.length > 0 && lost.length === 0, why(lost.join(' | ')));
  check('314: the rules block says what label a batch takes',
    L('AGENTS.md').includes('then `node .agents/tk/scripts/write-guard.js end <label> <word>`. Label a batch with the run\'s stamp and `batch-<n>`, counting from 1 within the run (`2026-10-31-120000-batch-1`), never with the bare stamp: a helper that is run again one at a time takes the stamp and its own name, and the guard refuses a label an earlier batch already used. It prints one line for each helper.'),
    why(String(L('AGENTS.md').split('\n').find(l => l.includes('--batch <name>,<name>'))).slice(0, 420)));
}

// The v8.1.0 release review: naming another agent at setup also writes a git
// pre-push hook that runs the push check, so the copy's rules say a push typed
// by hand is checked, where Claude Code's own rules say it is not. The owner
// approved this sentence on 2026-12-01.
check('release review: the copy\'s rules say the git hook checks a push typed by hand',
  L('AGENTS.md').includes(' Setup also put the same check in a git pre-push hook, unless the project already had one, so a push typed into a terminal is checked too.')
    && !L('AGENTS.md').includes('A push you type into a terminal yourself is not checked.'),
  why(String(L('AGENTS.md').split('\n').find(l => l.includes('pre-push tripwire'))).slice(0, 300)));

// Issue 338: the copy's plan stage closes with its own fresh-start line (part 5,
// approved 2026-12-20; Codex's /new was read from Codex's own command list), and
// none of the copy's instruction files carries the session-size reading: the copy
// cannot read a session's size and has no /clear. Its copy of the session-context
// script names --session in its header, which is expected, so scripts are left out.
{
  const PART_5 = 'Close by telling the user the plan is ready: saying "go" runs `/execute` in this session. After a long exploration and plan, add one line: the build is best started in a new conversation, because the plan file carries everything it needs (in Codex, `/new`, then the build command with the plan\'s file).';
  const leaks = promptRels().filter(r => L(r).includes('--session') || L(r).includes('**Session size:**') || L(r).includes('**The fresh start.**'));
  const closing = L('skills/create-plan/SKILL.md').includes(PART_5);
  check('338: the copy for other agents has its own fresh start line and no size check', closing && leaks.length === 0,
    why('closing line found: ' + closing + '; files carrying the size reading: ' + (leaks.join(', ') || 'none')));
}

// Issue 339: the rule on commands the project allows is about Claude Code's
// permission rows, so the copy leaves out both its paragraph in the exploration
// stage and the "Build it now" rule's pointer to it. The sources must carry both,
// so the check proves the copy cut them, not that they were never there.
{
  const RULE = 'Keep to commands the project allows';
  const inSource = fs.readFileSync(path.join(SRC, 'commands', 'explore.md'), 'utf8').includes('**' + RULE + '.**')
    && fs.readFileSync(path.join(SRC, 'skills', 'shared', 'hitl-stages.md'), 'utf8').includes('("' + RULE + '" in the exploration stage)');
  const carrying = promptRels().filter(r => L(r).includes(RULE));
  check('339: the copy for other agents leaves the permission rule out', !loadError && inSource && carrying.length === 0,
    why('the sources carry the rule and its pointer: ' + inSource + '; copy files carrying either: ' + (carrying.join(', ') || 'none')));
}

// Every rewrite the layout could not settle is listed by the build, never shipped silently.
check('287: the live layout builds with nothing unresolved', !loadError && live.unresolved.length === 0, why(live.unresolved.slice(0, 4).join(' | ')));

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
