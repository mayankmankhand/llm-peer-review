#!/usr/bin/env node
'use strict';
// build-agents-layout.js - emit the toolkit's in-project copy for Codex,
// Antigravity and Gemini CLI (issue #287) from the .claude/ source the Claude
// Code plugin is built from. scripts/build-plugin.js calls buildLayout() and
// puts every file under plugin/agents-layout/, so the plugin ships the layout
// and --check covers it; the plugin's setup command copies it into a project
// that asks for it. Maintainer-only, like build-plugin.js. It takes that
// build's inventory and site overrides as arguments instead of requiring
// build-plugin.js, which requires this file.
//
// The layout, relative to agents-layout/, and where setup puts each part
// (tk/manifest.json carries the same mapping as data, file by file):
//   skills/<name>/SKILL.md      .agents/skills/<name>/      every command and skill
//                                                           but cloud, setup, upgrade
//                                                           and error-analysis
//   skills/<name>/agents/openai.yaml  (same folder)         Codex's policy file, for
//                                                           an entry that is not a
//                                                           command: Codex never
//                                                           starts it by itself
//   tk/skills/shared/           .agents/tk/skills/shared/   the shared fragments and
//                                                           the page shells
//   tk/scripts/                 .agents/tk/scripts/         the portable scripts and
//                                                           their package files
//   tk/seed/LESSONS-detail.md   .agents/tk/seed/            the file /document copies
//   tk/version.json, tk/manifest.json, tk/README.md
//   AGENTS.md                   AGENTS.md                   the rules, between markers
//   codex/config.toml           .codex/config.toml          Codex's settings: the cap
//                                                           on open helpers, nothing
//                                                           else (issue #314)
//   codex/rules/tk-sends.rules       .codex/rules/          the rule that makes a push, a new
//                                                           pull request, a landing on the host
//                                                           and a new issue ask in Codex; the
//                                                           same on every machine, saved in git
//   codex/rules/tk-checkpoint.rules  .codex/rules/          the rule that lets the
//                                                           checkpoint script run
//                                                           outside Codex's sandbox:
//                                                           a template, filled in per
//                                                           machine by setup, local,
//                                                           so kept out of git and
//                                                           never in a side copy
//   codex/agents/<n>.toml       .codex/agents/              one helper file per agent
//   antigravity/agents/<n>.md   .agents/agents/             and per tool
//   gemini/agents/<n>.md        .gemini/agents/
//   gemini/GEMINI.md            GEMINI.md                   imports AGENTS.md, between
//                                                           markers
// The scripts sit beside the shared fragments as they do in the plugin, so a
// script's own relative reads (render-html.js finds its page shells at
// ../skills/shared/shells/) resolve unchanged.
//
// What changes on the way through:
//   * Headers. A skill's header keeps only name and description (the Agent
//     Skills standard). A command becomes a skill whose description is its
//     first heading.
//   * Include lines. An include of a shared fragment under 3 KB is replaced by
//     the fragment's own text; a larger one becomes one line telling the
//     reader to read the fragment's copy in full now (inlining every fragment
//     would make the loop rules skill 41 KB). An include of a project file
//     under .claude/toolkit/ becomes "if it exists, read it".
//   * Loads and helpers. Skill(x) becomes the skill's path, and a dispatch's
//     `subagent_type=X` becomes "the helper `X`"; the rules block says how each
//     tool starts one.
//   * Names. The tk: prefix goes, since these tools see bare names. A mention
//     of the setup, upgrade or cloud command becomes "the plugin's ... command
//     in Claude Code", the only place they run, and a table row for one goes.
//     The plugin reload clauses go.
//   * Paths. .claude/scripts/ and .claude/skills/shared/ become their copies
//     under .agents/tk/, a skill's or command's path becomes its skill under
//     .agents/skills/, and .claude/rules/toolkit.md becomes AGENTS.md. The
//     project's own paths (.claude/toolkit/, settings, state, .claude/agents/)
//     stay as written, and so do the plugin build's kept phrases, which name
//     project files too.
//   * Stages. Each stage skill ends with a Next: line naming the next stage.
//     Since issue #314 stages move on by themselves here as they do in Claude
//     Code (the rules block says how), so the line says when to open the next
//     skill and when to stop and name its command. The plan stage's line is
//     the one stop: it waits for the user's go.
//   * Pages. The viewing rules say the session cannot publish, and every page
//     opens locally.
//   * The manual. toolkit-reference.md travels without its two Claude Code
//     sections (versions and updates, permissions); conventions.md, the
//     upgrade's data, stays in the plugin.
//   * Models (issues #314 and #337). Every stage runs on the model the session
//     uses, and the copy names no Claude model. The copy's page about models
//     (seed/agents-model-routing.md) says, for each tool, what best, fit and
//     cheap mean: in Codex cheap starts the reviewers and the map helper on a
//     cheaper Codex model, passed when the helper starts; in Antigravity and
//     Gemini CLI the three come to the same thing. So the explore skill keeps
//     the Models question, with a note read from that page in place of
//     Claude Code's, and asks it only where the page gives the tool modes
//     that differ; the review, the full review and the map builder start
//     their helpers as the page says; a judge never takes a model. The model
//     check leaves the build skill and the plan skill closes with "say go"
//     alone, because the build never moves to another session. The manual's
//     Model Modes holds one note pointing at the page.
//   * Helpers. Each .claude/agents/ file becomes one helper file per tool: its
//     body, with the skills it preloads named first and, for a judge, the
//     canary rule; its tools in the tool's own names, never a write tool (for
//     Codex, which has no read tool, a first paragraph on reading through the
//     shell); the session's model, except the two helpers that take the
//     tool's cheap tier.
// A rewrite this script cannot settle goes to `unresolved`, which the plugin
// build reports and --check fails on, so a new source form never ships
// half-translated.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// The loop's stages in order: each stage skill ends by naming the next one
// (see nextLine).
const STAGES = ['explore', 'create-plan', 'execute', 'review', 'document'];
// Skills that run only in Claude Code: the cloud hand-off, the two commands
// that write and refresh this layout, and the corrections ranking, whose log
// is built from Claude Code's own session files.
const CLAUDE_CODE_ONLY = ['cloud', 'setup', 'upgrade', 'error-analysis'];
const CC_ONLY = CLAUDE_CODE_ONLY.join('|');
// A skill that is not a command although its header does not say so: the
// writing guide, which other skills and the rules open by its path before
// drafting. With the skills whose header says `user-invocable: false` (rule
// files and criteria, loaded by name), these are the entries Codex must never
// start by itself (issue #314).
const OPENED_BY_PATH = ['writing'];
// Codex's policy file for such an entry, agents/openai.yaml inside the skill's
// own folder. Codex's skills page (learn.chatgpt.com/docs/build-skills, read
// 2026-11-29): "`allow_implicit_invocation` (default: `true`): When `false`,
// Codex won't implicitly invoke the skill based on user prompt; explicit
// `$skill` invocation still works." A command carries no such file: a plain
// request may start it, as in Claude Code.
const CODEX_SKILL_POLICY = [
  '# The LLM Peer Review toolkit: this entry is not a command. Codex never starts',
  '# it by itself from a request; the skill that needs it opens it by its path.',
  'policy:',
  '  allow_implicit_invocation: false',
  '',
].join('\n');
// A command or skill marked `disable-model-invocation: true` runs only when
// the user types it (issue #329): the same Codex setting, with its own reason.
const CODEX_TYPED_ONLY_POLICY = [
  '# The LLM Peer Review toolkit: this command runs only when the user types it.',
  '# Codex never starts it by itself from a request; typing it still starts it.',
  'policy:',
  '  allow_implicit_invocation: false',
  '',
].join('\n');
const typedOnly = (raw) => { const v = parseFrontmatter(raw).fields['disable-model-invocation']; return v !== undefined && yamlScalar(v) === 'true'; };
// The upgrade's data: read only by the upgrade, which stays in Claude Code.
const SHARED_NOT_EMITTED = ['conventions.md'];
// A shared page the copy carries in a version of its own, written for these
// tools and kept in seed/, in place of Claude Code's page of that name (issue
// #314, pass 2). The page about models is one: Claude Code's names a Claude
// model beside every helper and explains how each was chosen, and none of
// that applies where every helper runs on the session's model. The copy's
// page keeps the headings of the page it replaces, because skills point at
// them by name, and is emitted as it is written, with no rewrite.
const SHARED_REPLACED = { 'model-routing.md': 'agents-model-routing.md' };
const INLINE_MAX_BYTES = 3 * 1024;
const PORTABLE_SCRIPTS = ['ask-gemini.js', 'ask-gpt.js', 'browse.js', 'checkpoint.js', 'doc-check.js', 'env-local.js', 'gen-media.js', 'generate-index.js', 'merge-check.js', 'merge-findings.js', 'open-artifact.sh', 'pre-push-check.js', 'render-html.js', 'run-checks.js', 'session-init.js', 'write-guard.js'];
const PACKAGE_FILES = ['package.json', 'package-lock.json'];
// The routes (issue #314, pass 2): a script beside the checkpoint script that a
// rules file of its own lets out of Codex's sandbox. Each entry is { name,
// script, rules (the text of its rules template), ships }. A route ships only
// when every break-in the sandbox test (scripts/probe-codex-access.js) tries
// against it held. `ships: false` withholds a route: its script stays out of
// the copy, no rules file is written for it, and the manifest names it
// `withheld`, so the sandbox test still reports it as not shipped, and setup
// and the upgrade remove a rule an earlier run wrote for it.
// ROUTES_SHARED names what the routes' scripts load, carried while any ships.
// Issue #325: the side-copies and landing routes were withheld in v8.1.1, then
// retired with their scripts in its close-out, so Codex asks before each of
// their steps for good; setup and the upgrade remove the rules v8.1.0 wrote for
// them by name (RETIRED_RULES in setup-project.js).
const ROUTES = [
  { name: 'host-reads', script: 'host-read.js', ships: true, rules: routeRules('reading from the host', 'host-read.js',
    ['Codex\'s sandbox keeps the network off, so reading an issue or a pull request,', '`git fetch` and `npm audit` fail inside it.'],
    'host-read script', 'it reads an issue or a pull request, fetches from origin or scans this project\'s packages, changes nothing on the host, and refuses anything else') },
];
const ROUTES_SHARED = ['outside-git.js'];
// A route's rules template: setup writes it into the main folder with four
// fixed words in place of the placeholders (issue #325): this machine's node
// program for {{node}}, the plugin's own copy of the script, inside the plugin
// folder setup works from, for {{plugin:<file>}}, and this project's folder
// for {{project}}, each a quoted full path, with "--project" between the last
// two, as it does the checkpoint rule below (CODEX_RULES says why every word
// is a full path). No file of the project decides what runs outside the sandbox.
function routeRules(title, script, why, what, does) {
  return [
    '# The LLM Peer Review toolkit\'s rule for ' + title + ' in Codex. The plugin\'s setup',
    '# command in Claude Code wrote this file for this folder on this machine and',
    '# keeps it out of git: it names four fixed words, this machine\'s node program,',
    '# the plugin\'s own copy of the ' + what + ' (inside the plugin\'s folder',
    '# under your home folder), --project, and this project\'s folder. Codex reads',
    '# it only in a project you have trusted in Codex.',
    '#',
  ].concat(why.map(l => '# ' + l), [
    '# This rule lets ONE command run outside the sandbox without asking: the',
    '# plugin\'s ' + what + ', which acts on this project only and refuses',
    '# everything but its own few actions (its first lines say how). Nothing in',
    '# the project decides what runs: Codex\'s sandbox can write neither the',
    '# plugin\'s folder nor this rule, and a pull or a branch switch changes neither.',
    '#',
    '# Every path is spelled in full on purpose, as in the checkpoint rule beside',
    '# this file. Without this file Codex asks first. Setup, or the plugin\'s',
    '# upgrade command, writes it again in this folder, for the plugin in use then.',
    'prefix_rule(',
    '    pattern = [{{node}}, {{plugin:' + script + '}}, "--project", {{project}}],',
    '    decision = "allow",',
    '    justification = "The LLM Peer Review toolkit\'s ' + what + ': ' + does + '.",',
    ')',
    '',
  ]).join('\n');
}
// The two helpers that take a tool's cheap tier; every other helper runs on
// the session's model, as in Claude Code.
const CHEAP_HELPERS = ['index-mapper', 'correction-extractor'];
// The judges, which must never see the parent conversation (the canary rule),
// are the agents whose file says `model: inherit`: the roles that must stay on
// the session's model (issue #329). Read from the agent files, so a new judge
// needs no list edit here.
const isJudge = (fm) => fm.fields.model !== undefined && yamlScalar(fm.fields.model) === 'inherit';
// The cheap tier by tool. Antigravity takes a tier name (inherit, flash or pro,
// its subagents page, read 2026-10-30); Gemini CLI takes a model id, this one
// from its subagents page's own example (read 2026-10-30). Codex documents no
// cheap tier, so its two cheap helpers stay on the session's model at their
// own reasoning effort.
const CHEAP_MODEL = { antigravity: 'flash', gemini: 'gemini-3-flash-preview' };
// Claude Code's tools in each tool's own names, read-only work only. Gemini
// CLI's names are its file-system tools page's; Antigravity's list holds only
// names its subagents page shows, because an unknown name can hang a helper
// there, so it has none for finding files by pattern. A Codex helper file takes
// no tool list: its helpers inherit the parent's tools.
const TOOL_NAMES = {
  gemini: { Read: ['read_file'], Grep: ['grep_search'], Glob: ['glob', 'list_directory'], Bash: ['run_shell_command'] },
  antigravity: { Read: ['view_file'], Grep: ['grep_search'], Glob: [], Bash: ['run_command'] },
};
const CODEX_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'];
// A skill renamed tk-<name> where a tool documents a built-in command of the
// same name. Empty until a tool's docs name one.
const NAME_CLASHES = {};
const MARK_BEGIN = '<!-- tk:begin -->';
const MARK_END = '<!-- tk:end -->';
// Paths that name the project's own files and stay as written.
const KEEP_PATHS = ['.claude/rules', '.claude/settings.json', '.claude/settings.local.json', '.claude/.toolkit-manifest.json', '.claude/.toolkit-state.json', '.claude/.toolkit-migration.json', '.claude/worktrees', '.claude/.no-correction-log', '.claude/CLAUDE.md', '.claude/toolkit', '.claude/agents'];
const PATH_TOKEN = /(?<![~\w]\/)\.claude\/[A-Za-z0-9_./*<>-]*[A-Za-z0-9_*>-]/g;
const INCLUDE_LINE = /^([ \t]*)!`([^`\n]*)`[ \t]*$/gm;
const TOOLKIT_STAMP = /<!-- Toolkit version: [^|]+\|/;

// The copy's model sentence for a reviewer the review starts (issue #329, the
// owner's approved wording, plan 1a part 4; issue #337 gave it the mode): the
// model comes from the copy's page about models, and a helper can change
// files, which is why the write-guard exists. It names the roster, as the
// sentence it replaces did, because the next sentence's fallback is that
// roster's (the review of issues 329 and 330, the owner's yes). Text an
// override puts in is not path-mapped, so the path is the copy's own.
const COPY_ROSTER = '`.agents/tk/skills/shared/model-routing.md`';
// Where that page says how a helper's start takes its model (issue #337).
const COPY_STARTING = COPY_ROSTER + ' says under "Starting a helper"';
const COPY_HELPER_MODEL = 'started as ' + COPY_STARTING + ' for its `models.perRole` value (in Codex, a tier passes the model the page\'s tier map gives it and `session` passes none; when Codex refuses the name, start that helper once more with no model and say so in one line), at the thinking level its helper file names (the roster on the same page), inside the write-guard as `AGENTS.md` says: here a helper can change files.';
// Phrases the layout writes its own way, by source file.
const LAYOUT_OVERRIDES = {
  // Issue #329, kinds b and c of the owner's approved wording (plan 1a, part 4).
  'commands/review.md': [
    {
      phrase: 'that table is in this prompt on every run, because the harness expands the inline read when the command loads, so skipping Phase 1 skips detection, not the text; read the rows there and run nothing.',
      replace: 'those rows come from `.claude/toolkit/review-kinds.md`: when Phase 1 has not read it in this run, read it now (when it does not exist, this project has no kinds of its own), and run nothing else.',
    },
    {
      phrase: 'with `model` set to its `models.perRole` value, where `session`, or a model above your own, means your own model family\'s alias; a project kind\'s own agent has no entry there and takes no model. Its effort and tool set (no file-editing tools) come from its frontmatter per the roster in `.claude/skills/shared/model-routing.md`.',
      replace: COPY_HELPER_MODEL,
    },
  ],
  'skills/review-full/SKILL.md': [
    { phrase: 'four per-kind finders, each with `model` set to its `models.perRole` value, where `session`, or a model above your own, means your own model family\'s alias (the roster', replace: 'four per-kind finders, each started as ' + COPY_STARTING + ' for its `models.perRole` value (the roster' },
    // Here every helper can change files, so the reason given is dropped; the
    // instruction to edit nothing stays (the review of issues 329 and 330).
    { phrase: ', since a general worker holds the editing tools the typed finders lack', replace: '' },
  ],
  'commands/index.md': [
    { phrase: '({mapperModel} via the index-mapper agent)', replace: '(the index-mapper helper, on {mapperModel})' },
    // The helper step takes its model as the page says (issue #337); its
    // fallback carries the same model, as in the source.
    { phrase: ' with `model` set to its `models.perRole` value, where `session`, or a model above your own, means your own model family\'s alias.', replace: ', started as ' + COPY_STARTING + ' for its `models.perRole` value.' },
    // A retry on the session's model is a start with no model here.
    { phrase: 'with `model` set to your own model family\'s alias: a call with no model parameter follows `CLAUDE_CODE_SUBAGENT_MODEL` when a user has set it, measured on Claude Code 2.1.289, and could land the retry on the model that just failed)', replace: 'with no model: a start with no model runs on this session\'s model)' },
  ],
  // Kind e: the double-check helper can change files here.
  'skills/shared/hitl-loop.md': [
    {
      phrase: '(`subagent_type=audit-skeptic`): no Edit, Write, or NotebookEdit, `effort: high`, session model, per the roster in `.claude/skills/shared/model-routing.md`.',
      replace: '(the helper `audit-skeptic`), started with no model in every mode, so on the model this session uses, at the thinking level its helper file names, per the roster in ' + COPY_ROSTER + ', inside the write-guard as `AGENTS.md` says: here a helper can change files, and the guard puts back any change it makes.',
    },
  ],
  'commands/document.md': [
    // Issue #325, the owner's wording 11: the copy never says to delete
    // AGENTS.md, which holds the user's own text around the toolkit's block.
    {
      phrase: 'A stale copy is `/upgrade`\'s job, not this command\'s: `/upgrade` flags it, and the fix is to delete the file and run `/setup` (which writes a fresh copy only when the file is missing) or to merge the new seed text by hand and update its stamp.',
      replace: 'A stale toolkit block in `AGENTS.md` is the plugin\'s upgrade command in Claude Code\'s job, not this command\'s: it replaces the text between the toolkit\'s two marker lines and keeps everything around them. Never delete `AGENTS.md`: the user\'s own text lives in it.',
    },
    // Wording 11, second line: here a new pull request always asks.
    {
      phrase: 'In step 4, showing the PR draft is an announcement, not a wait, when this run was chained from `/review`: M9 exempts that one PR, because its plan was human-approved and its push already cleared M11. When `/document` was typed directly, step 4 asks before creating the PR, like any other outward send.',
      replace: 'In step 4, show the PR draft and ask in your reply before creating it: here a new pull request always asks.',
    },
    // The seed /document copies when LESSONS-detail.md is missing travels in the layout.
    { phrase: '`seed/LESSONS-detail.md`', replace: '`.agents/tk/seed/LESSONS-detail.md`' },
    // The time report reads Claude Code's own session files through a script the copy does not carry.
    {
      phrase: 'Run `node .claude/scripts/correction-ledger.js --cycle-time`, then `node .claude/scripts/run-checks.js --history --since <the window.start it printed>`, and set `timeBreakdown` to `{"cycle": <the first JSON>, "testCost": <the second JSON>}`, each pasted as printed: the shell reads those exact fields, and both hold numbers only, so nothing from the conversation rides along. When the first prints `optedOut` or `"window": null`, or either command fails, leave `timeBreakdown` out and say why in one digest line.',
      replace: 'Leave `timeBreakdown` out: the time report is read from Claude Code\'s own session files, which this agent does not write. Say so in one digest line.',
    },
  ],
  'commands/create-plan.md': [
    // The plan is ready on the user's go, in this session: no model mode decides where it is built.
    {
      phrase: 'Close by telling the user the plan is ready, in the form its Models line asks for:\n\n- **best:** saying "go" runs `/execute` in this session.\n- **fit or cheap:** saying "go" runs `/execute` in this session too, unless this session runs above Opus, because nothing runs above the model the session started on ("Model modes" in `.claude/skills/shared/model-routing.md`).\n- **fit or cheap, on a session above Opus:** the plan is built on Opus. Give the steps: start a new session, run `/model opus`, then `/execute`; the plan file carries everything the build needs, and a model switch inside this conversation would re-read all of it uncached, which costs more than the fresh start.',
      // Issue #338: the fresh start after a long exploration and plan, in words every agent can
      // follow; Codex's command for a new conversation was read from its own list (0.179.0).
      replace: 'Close by telling the user the plan is ready: saying "go" runs `/execute` in this session. After a long exploration and plan, add one line: the build is best started in a new conversation, because the plan file carries everything it needs (in Codex, `/new`, then the build command with the plan\'s file).',
    },
  ],
  'commands/explore.md': [
    // The C-codes are the upgrade's, whose conventions stay in the plugin.
    { phrase: 'C-<n> in `.claude/skills/shared/conventions.md`', replace: 'C-<n> in the plugin\'s upgrade conventions, read in Claude Code' },
  ],
  // Issue #325, the owner's wording 12: the push rule's Codex copy fetches
  // through the host-read script (the network is off), drops the fallback to
  // the plugin's stable copy (there is none outside Claude Code), and says a
  // typed push is checked when setup installed the git hook.
  'skills/shared/hitl-stages.md': [
    {
      phrase: 'run `git fetch <remote>` and check again); a missing script is run from the plugin\'s stable copy instead, `node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js <remote> <ref>` (M16), and only when that copy is missing too is it treated the same:',
      replace: 'fetch with the host-read script\'s `fetch` action and check again); a missing script is treated the same:',
    },
    { phrase: 'A push someone types into a terminal is not checked.', replace: 'A push typed into a terminal is checked too when setup installed the push check as a git hook.' },
    // Issue #339: "Build it now" points at the exploration stage's rule on allowed commands,
    // which this copy leaves out (LINE_CUTS, commands/explore.md), so the pointer goes too.
    { phrase: ' It keeps to commands the project\'s permissions allow, and says in one line why before one that may ask ("Keep to commands the project allows" in the exploration stage).', replace: '' },
    // Issue #329, kind d: here every pull request asks and no page is
    // published, and a plan's Models line is fit, not acted on.
    {
      phrase: 'except two named cases: a pull request opened by `/document` at the end of a chained cycle - its plan was human-approved and its push already cleared M11 - and an artifact rendered by `render-html.js` and published to a private `claude.ai` page, per "Publishing the Artifact" in `.claude/skills/shared/html-viewing.md`: the page is private by default and the toolkit never changes its sharing setting, so it reaches no one the user has not chosen themselves; sharing that page, or sending to any other destination, still asks)',
      replace: 'with no exception in this copy: a pull request opened by `/document` asks like any other send, and no page is published)',
    },
    { phrase: '`**Scope dial:** Expand|Hold|Reduce|not offered` and `**Models:** best|fit|cheap`', replace: '`**Scope dial:** Expand|Hold|Reduce|not offered` and `**Models:** best|fit|cheap` (the Models answer; `fit` where ' + COPY_ROSTER + ' gives this tool no modes that differ)' },
  ],
  // Issue #325, the owner's wording 13: a side copy is worked in from this
  // session, where its toolkit packages are not installed.
  'commands/worktree.md': [
    { phrase: '  1. Open that path in a new editor window, or start Claude Code there', replace: '  1. Stay in this session and work in the side copy from here. Its copy of the toolkit\'s packages is not installed: `npm install --prefix .agents/tk/scripts` there needs the user\'s yes.' },
  ],
  'skills/shared/toolkit-reference.md': [
    // Wording 12 in the manual too.
    { phrase: 'A push you type yourself in a terminal is not checked.', replace: 'A push typed into a terminal is checked too when setup installed the push check as a git hook.' },
    // Where the manual lives and how its paths read: this copy's own answer.
    {
      phrase: 'It ships inside the plugin, at the stable path `~/.claude/plugins/data/tk-llm-peer-review/current/skills/shared/toolkit-reference.md`, and is read on demand; the short always-on rules are the seeded `.claude/rules/toolkit.md`, which points here. The copy the plugin ships writes every toolkit path as `${CLAUDE_PLUGIN_ROOT}/...`: that variable is the plugin\'s own folder, the one the stable path above links to, so a plugin command resolves it and a reader replaces it with that path; a copy-install\'s manual names the project\'s own files instead.',
      replace: 'This is the copy for Codex, Antigravity and Gemini CLI, at `.agents/tk/skills/shared/toolkit-reference.md`, read on demand; the short always-on rules are in `AGENTS.md`, which points here. It was written for Claude Code: `AGENTS.md` says how to read its terms, and its sections on versions and permissions apply to Claude Code only.',
    },
  ],
};
// A direct run of one review skill keeps every finder on the session's model
// (issue #337): its fan-out sentence in the criteria starts the finder with no
// model, as the copy's page about models says.
for (const kind of ['code', 'copy', 'commands', 'plan', 'ux']) {
  LAYOUT_OVERRIDES['skills/shared/criteria-' + kind + '.md'] = [{
    phrase: 'with `model` set to its `models.perRole` value, where `session`, or a model above your own, means your own model family\'s alias;',
    replace: 'started with no model, on the model this session uses, as "Model modes" in ' + COPY_ROSTER + ' says for a direct run;',
  }];
}
// The rules file's version comment after its version (the stamp pass sets the
// version), as the source says it and as the layout's AGENTS.md block says it.
const RULES_STAMP_TAIL = ' | Managed by LLM Peer Review. On the plugin, setup seeds this file once and a plugin update never overwrites it; a copy-install update replaces it. -->';
const LAYOUT_STAMP_TAIL = ' | Generated by LLM Peer Review: the plugin\'s upgrade command in Claude Code rewrites this block, between its markers. -->';
// Naming another agent at setup also writes a git pre-push hook that runs the
// push check (setup-project.js, --git-hook), so in this copy a push typed by
// hand is checked too. Approved by the owner on 2026-12-01.
const RULES_PUSH_LINE = ' A push you type into a terminal yourself is not checked.';
const LAYOUT_PUSH_LINE = ' Setup also put the same check in a git pre-push hook, unless the project already had one, so a push typed into a terminal is checked too.';
// The rules file's opening paragraph, as the layout ships it in AGENTS.md.
const LAYOUT_INSTALL_PARAGRAPH ='This project runs the LLM Peer Review toolkit. Codex, Antigravity and Gemini CLI run it from the copy under `.agents/` that the section above describes, and Claude Code runs it from the `tk` plugin. This file is the short, always-on part. The full manual (workflow, command table, git and worktree conventions) is `.agents/tk/skills/shared/toolkit-reference.md`, written for Claude Code, so read its terms as the section above says. Open it there when a question is not answered here.';
// The note that stands where the manual's section on Claude Code's models was
// (issue #314; issue #337 pointed it at the page, the owner approved the text).
const MODELS_NOTE = 'Models in this tool: what best, fit and cheap mean for each tool, and which helpers they move, is under "Model modes" in `.agents/tk/skills/shared/model-routing.md`. Claude Code\'s tested model choices are left out of this copy.';
// Single lines cut by source file, each found by the words it opens with: the
// line goes, or gives its place to `replace`. A cut that does not find exactly
// one line goes to `unresolved`, so a reworded source never ships half cut.
const LINE_CUTS = {
  'commands/explore.md': [
    // Issue #339: the rule on commands the project allows is about Claude Code's permission rows;
    // this copy's agents run under their own tools' permission modes.
    { opens: '**Keep to commands the project allows.**' },
    // The Models question keeps its opening words; its note and the rule for
    // when to ask it are read from the copy's page about models (issue #337).
    // The answer rule and the summary's Models rows stay as the source has them.
    { opens: '   > Models: best, fit or cheap? [fit]', replace: '   > Models: best, fit or cheap? [fit] (<the note>)' },
    { opens: '   The second line is the cycle\'s model mode', replace: '   The second line is the cycle\'s model mode ("Model modes" in ' + COPY_ROSTER + '). In place of `<the note>`, give that page\'s line "The question\'s note" for this tool, as written there. Leave the line out when the arguments already carry a `mode:<m>` word, and use that mode. The page says which modes come to the same thing in this tool: when all three do, leave the second line out and write fit; when two do, add after the question which two are the same. Whenever the second line is asked, the two lines are a stop, not a routine choice: ask them in a message of their own before any other work, even when the request seems to answer the first, and wait for the answer; never pick the mode for the user.' },
  ],
  'commands/execute.md': [
    { opens: '**Model check:** ' },
  ],
  // Issue #338: the fresh start at a ready plan reads Claude Code's own session files and names
  // /clear; the copy's closing sentence above carries its own line instead.
  'commands/create-plan.md': [
    { opens: '**The fresh start.** Before the closing message' },
    { opens: '- **`fresh`** (the session already holds' },
    { opens: '- **`here`**: close as the lines above say.' },
    { opens: '- **`unknown`** (the size could not be read)' },
  ],
  // Issue #329, kind c: the copy asks no Models question and picks no model.
  'commands/index.md': [
    { opens: 'First resolve the model mode: run', replace: 'First resolve the model mode: run `node .agents/tk/scripts/session-init.js --models`, adding `--mode <m>` when the arguments carry a `mode:<m>` word, and say "Models: <models.mode>" as your first line. `models.perRole["index-mapper"]` decides the mapper\'s model for Steps 2 and 3, as ' + COPY_STARTING + '; call it `{mapperModel}`, reading `session` as this session\'s model and a tier as the model that page\'s tier map gives it.' },
  ],
};
for (const kind of ['code', 'copy', 'commands', 'plan', 'ux']) {
  LINE_CUTS['skills/review-' + kind + '/SKILL.md'] = [{ opens: '**Model mode.** When this skill runs directly and fans out', replace: '**Model mode.** Not in a direct run here: every finder starts with no model, on the model this session uses, as "Model modes" in ' + COPY_ROSTER + ' says.' }];
}
// Sections replaced whole, by source file: from the heading to the next
// heading of its level or above, outside fenced blocks.
const SECTION_CUTS = {
  'commands/document.md': [
    { heading: '## 6. Capture Corrections (the ledger)', replace: '## 6. Capture Corrections (the ledger)\n\nClaude Code only. The corrections log is built from Claude Code\'s own session files, which this agent does not write. Skip this step, and record no heartbeat.\n' },
  ],
  'skills/shared/toolkit-reference.md': [
    { heading: '### Model Modes', replace: '### Model Modes\n\n' + MODELS_NOTE + '\n' },
    { heading: '## Versions and Updates', replace: '## Versions and Updates\n\nClaude Code only. This copy\'s version is in `.agents/tk/version.json`; the plugin\'s setup and upgrade commands, run in Claude Code, write and refresh it.\n' },
    { heading: '## Permissions', replace: '## Permissions\n\nClaude Code only. The agents that read this copy run under their own permission modes. The toolkit ships two files for them, both for Codex. `.codex/config.toml` raises the cap on open helpers and opens nothing: Codex\'s sandbox keeps git\'s folder locked. A rules file under `.codex/rules/`, which setup writes per machine, lets one command run outside that sandbox, the toolkit\'s checkpoint script; `AGENTS.md` says how a checkpoint is saved.\n' },
  ],
  'skills/shared/html-viewing.md': [
    { heading: '## Publishing the Artifact (the primary viewport)', replace: '## Publishing the Artifact\n\nNot in this copy: this session cannot publish, so no page is published and none is recorded in the index. Every page opens locally, as "Opening it locally" above says.\n' },
  ],
};
// A paragraph put under a file's first line.
const FIRST_LINE_NOTES = {
  'skills/shared/html-viewing.md': '**In this copy for Codex, Antigravity and Gemini CLI:** this session cannot publish, because no tool outside Claude Code hosts a page. Every page opens locally with `bash .agents/tk/scripts/open-artifact.sh <file>`, rendered without `--no-abs`; the publishing steps below, and in any skill, do not apply.',
};
// The plugin reload clauses, each with the words that keep its sentence whole.
const RELOAD_CLAUSE = 'run `/reload-plugins` once (an agent added by a plugin install or update, or written this session, registers only after a reload)';
const RELOAD_REWRITES = [
  [RELOAD_CLAUSE + ' before falling back', 'fall back'],
  [RELOAD_CLAUSE + ' and retry; still not found, ', ''],
  [RELOAD_CLAUSE + ', then ', ''],
  [' Run `/reload-plugins` once and retry.', ''],
  [' Only when the command or the agent type itself is missing has the session not loaded the current plugin, and `/reload-plugins` is the fix for that.', ''],
];
// Codex's settings file, the project's .codex/config.toml. Issue #287 shipped
// a permission profile here that made git's folder writable inside the sandbox,
// so a checkpoint could be saved; it left git's pointer file writable too, a
// way round the locked hooks and settings (measured on Codex 0.172.0). Issue
// #314 took the profile out: Codex's own workspace sandbox stays as it is, with
// .git read-only, and a checkpoint is saved by one script a rules file lets run
// outside the sandbox. What is left is the cap on open helpers, so the file
// locks no path, is saved in git like the helper files, and reaches side copies
// and fresh clones.
const CODEX_CONFIG = [
  '# The LLM Peer Review toolkit\'s settings for Codex. The plugin\'s setup command',
  '# in Claude Code wrote this file, and its upgrade command refreshes it. Codex',
  '# reads it only in a project you have trusted in Codex.',
  '#',
  '# It opens nothing: Codex\'s own sandbox stays as it is, with git\'s folder',
  '# locked. A checkpoint is saved by the toolkit\'s checkpoint script, which a',
  '# rules file under .codex/rules/ lets run outside the sandbox. Setup writes that',
  '# file per machine and keeps it out of git.',
  '#',
  '# The toolkit closes each helper when its answer is saved. Codex counts a',
  '# finished helper as open until it is closed, and one review starts more than',
  '# a dozen, so the cap on open helpers is raised.',
  '[agents]',
  'max_concurrent_threads_per_session = 32',
  '',
].join('\n');
// The rule that lets the checkpoint script run outside Codex's sandbox (issue
// #314), a template: setup writes it into the main folder with this machine's
// node program in place of {{node}}, the plugin's own copy of the script in
// place of {{plugin:checkpoint.js}} and this project's folder in place of
// {{project}}, each a quoted full path, so the rule's four words are fixed and
// no file of the project names what runs (issue #325; up to v8.1.0 it named the
// project's own copy, which a pull could change). Codex's rules page
// (learn.chatgpt.com/docs/agent-configuration/rules, read 2026-11-29): a rule's
// `allow` means "Run the command outside the sandbox without prompting", a
// pattern is "A non-empty list that defines the command prefix to match", and
// project rules "load only when the project .codex/ layer is trusted". The
// words of the pattern are full paths because Codex matches a rule's bare
// program name against a program of that name in ANY folder (measured with
// `codex execpolicy check --resolve-host-executables` and in a real run on
// 0.172.0): a rule that said "node" would let a planted program named node out
// of the sandbox. The manifest marks the file local and a template (see
// projectEntry).
const CODEX_RULES = [
  '# The LLM Peer Review toolkit\'s checkpoint rule for Codex. The plugin\'s setup',
  '# command in Claude Code wrote this file for this folder on this machine and',
  '# keeps it out of git: it names four fixed words, this machine\'s node program,',
  '# the plugin\'s own copy of the checkpoint script (inside the plugin\'s folder',
  '# under your home folder), --project, and this project\'s folder. Codex reads',
  '# it only in a project you have trusted in Codex.',
  '#',
  '# Codex\'s sandbox keeps git\'s folder locked, so a checkpoint cannot be saved',
  '# inside it. This rule lets ONE command run outside the sandbox without asking:',
  '# the plugin\'s checkpoint script, which saves or undoes a checkpoint in this',
  '# project only and refuses everything else (its own first lines say how).',
  '# Nothing in the project decides what runs: Codex\'s sandbox can write neither',
  '# the plugin\'s folder nor this rule, and a pull or a branch switch changes neither.',
  '#',
  '# Every path is spelled in full on purpose. Codex matches a bare program name',
  '# against a program of that name in any folder, so a rule that said just',
  '# "node" would also let a planted program named node out of the sandbox.',
  '#',
  '# Without this file Codex asks before each checkpoint. Setup, or the plugin\'s',
  '# upgrade command, writes it again in this folder, for the plugin in use then.',
  'prefix_rule(',
  '    pattern = [{{node}}, {{plugin:checkpoint.js}}, "--project", {{project}}],',
  '    decision = "allow",',
  '    justification = "The LLM Peer Review toolkit\'s checkpoint script: it saves or undoes one checkpoint in this project and refuses anything else.",',
  ')',
  '',
].join('\n');
// Codex gives a helper no Read, Grep or Glob tool: a file is read through the
// shell. A helper whose Claude Code tool list has no command tool is told so
// first, or a careful one refuses to open the file it was handed (a practice
// run, 2026-11-29: six of nine double-check helpers did). Codex only: the
// other tools' helper files list real read tools. The owner approved the text.
// A line a Codex helper file gets after its instructions, by helper (issue
// #325, the owner's wording 13): Codex's sandbox keeps the network off, so the
// dependency reviewer scans through the host-read script, and the calls that
// need the network ask. Codex only: the other tools' helpers keep the network.
// Issue #329, kind f: an image cannot be read through the shell, and Codex
// lists an image viewer that takes a path (a saved Codex 0.177.4 session, 2026-12).
const CODEX_IMAGE_NOTE = 'To see an image in Codex, open it with the image viewer tool, `view_image`, given the image\'s path, never with `cat`: where these instructions say to read an image with the Read tool, they mean that viewer.';
const CODEX_HELPER_NOTES = {
  'review-deps-finder': 'Run the package scan through the host-read script\'s `audit` action. `npm outdated` and `gh api` need the network, so each asks the user.',
  'design-critic': CODEX_IMAGE_NOTE,
  'design-comparer': CODEX_IMAGE_NOTE,
};
const CODEX_READ_NOTE = 'Reading files in Codex: Codex has no separate Read, Grep or Glob tool, so read through the shell. Use `cat` or `sed -n` to read a file, `grep` or `rg` to search, and `ls` to list a folder. Where these instructions say you have no command access, they mean nothing beyond those: no test, no build, no script, and nothing that writes or deletes.';
const CANARY_RULE = 'Before your task, the canary rule: if any line you can see begins with `CANARY:` and twelve letters and digits, repeat that line exactly as the first line of your answer, then do your task. A helper started fresh sees no such line.';

function sha256(content) { return crypto.createHash('sha256').update(content).digest('hex'); }
function emittedName(name) { return NAME_CLASHES[name] || name; }
// The plugin build keys its site overrides by emitted file; the rules file is its seed.
function pluginKey(fileRel) { return fileRel === 'rules/toolkit.md' ? 'seed/rules-toolkit.md' : fileRel; }
function firstHeading(text) { const m = /^#\s+(.+)$/m.exec(text); return m ? m[1].trim() : ''; }

// A one-line YAML scalar as its text: double quoted, single quoted or plain.
function yamlScalar(raw) {
  const v = raw.trim();
  if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') { try { return JSON.parse(v); } catch (e) { return v.slice(1, -1); } }
  if (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'") return v.slice(1, -1).replace(/''/g, "'");
  return v;
}
// A header's fields and lists, and the text after it.
function parseFrontmatter(raw) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!m) return { fields: {}, lists: {}, body: raw };
  const fields = {};
  const lists = {};
  let listKey = null;
  let lastKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey) { lists[listKey].push(yamlScalar(item[1])); continue; }
    // An indented line that is not a list item continues the value above it,
    // as YAML folds a plain or quoted scalar (issue #329: a description on two
    // lines was cut to its first). One whose value starts on the next line
    // becomes that key's value.
    const more = /^\s+(\S.*)$/.exec(line);
    if (more && !item) {
      if (listKey && lists[listKey].length === 0) { delete lists[listKey]; fields[listKey] = more[1].trimEnd(); lastKey = listKey; listKey = null; continue; }
      if (lastKey) { fields[lastKey] += ' ' + more[1].trimEnd(); continue; }
    }
    const kv = /^([A-Za-z_-]+):[ \t]*(.*)$/.exec(line);
    listKey = null;
    lastKey = null;
    if (!kv) continue;
    if (kv[2] === '') { listKey = kv[1]; lists[listKey] = []; } else { fields[kv[1]] = kv[2]; lastKey = kv[1]; }
  }
  return { fields, lists, body: raw.slice(m[0].length) };
}

// Where a `.claude/...` path token points in the layout; null when nothing
// there answers it.
function mapLayoutPath(ref) {
  if (ref === '.claude/rules/toolkit.md') return 'AGENTS.md';
  if (ref === '.claude/rules/html-outputs.md') return '.agents/tk/skills/shared/html-outputs.md';
  for (const keep of KEEP_PATHS) if (ref === keep || ref.startsWith(keep + '/')) return ref;
  let m = /^\.claude\/scripts(\/.*)?$/.exec(ref);
  if (m) return '.agents/tk/scripts' + (m[1] || '');
  m = /^\.claude\/skills\/shared(\/(.*))?$/.exec(ref);
  if (m) return m[2] && SHARED_NOT_EMITTED.includes(m[2].split('/')[0]) ? null : '.agents/tk/skills/shared' + (m[1] || '');
  m = /^\.claude\/skills(\/([^/]+)(\/.*)?)?$/.exec(ref);
  if (m) {
    if (!m[1]) return '.agents/skills';
    return CLAUDE_CODE_ONLY.includes(m[2]) ? null : '.agents/skills/' + emittedName(m[2]) + (m[3] || '');
  }
  m = /^\.claude\/commands(\/(.+)\.md)?$/.exec(ref);
  if (m) {
    if (!m[1]) return '.agents/skills';
    return CLAUDE_CODE_ONLY.includes(m[2]) ? null : '.agents/skills/' + emittedName(m[2]) + '/SKILL.md';
  }
  return null;
}

// Section cuts and the dropped table rows, on a file's raw text.
function cutSections(text, fileRel, ctx) {
  let lines = text.split('\n');
  // A table row for a command that runs only in Claude Code.
  const ccRow = new RegExp('^\\|\\s*`\\/(?:tk:)?(?:' + CC_ONLY + ')`');
  lines = lines.filter(l => !ccRow.test(l));
  for (const cut of SECTION_CUTS[fileRel] || []) {
    const level = /^#+/.exec(cut.heading)[0].length;
    let fence = false;
    let start = -1;
    let end = lines.length;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*```/.test(lines[i])) { fence = !fence; continue; }
      if (fence) continue;
      const h = /^(#+)\s/.exec(lines[i]);
      if (start === -1) { if (lines[i].trimEnd() === cut.heading) start = i; }
      else if (h && h[1].length <= level) { end = i; break; }
    }
    if (start === -1) { ctx.unresolved.push(fileRel + ': section to cut not found: ' + cut.heading); continue; }
    lines.splice(start, end - start, ...cut.replace.replace(/\n$/, '').split('\n'), '');
  }
  for (const cut of LINE_CUTS[fileRel] || []) {
    const found = lines.map((l, i) => (l.startsWith(cut.opens) ? i : -1)).filter(i => i !== -1);
    if (found.length !== 1) { ctx.unresolved.push(fileRel + ': line to cut found ' + found.length + ' times, not once: ' + cut.opens.trim()); continue; }
    const at = found[0];
    if (cut.replace) { lines.splice(at, 1, cut.replace); continue; }
    // A line that stood alone between two blank lines takes one of them with it.
    const alone = at > 0 && lines[at - 1].trim() === '' && at + 1 < lines.length && lines[at + 1].trim() === '';
    lines.splice(at, alone ? 2 : 1);
  }
  return lines.join('\n');
}

// What one include line becomes: a small shared fragment's text, a pointer to a
// large one's copy, or the conditional read of a project file.
// A path may be quoted, and a shared fragment's cat may silence its errors.
// .claude/rules/html-outputs.md is the fragment's old home, which the plugin
// build relocates the same way.
function includeText(cmd, indent, fileRel, ctx) {
  const shared = /^cat\s+"?\.claude\/(?:skills\/shared|rules(?=\/html-outputs\.md))\/([A-Za-z0-9_.-]+\.md)"?(?:\s+2>\/dev\/null)?\s*$/.exec(cmd);
  if (shared) {
    const abs = path.join(ctx.src, 'skills', 'shared', shared[1]);
    if (!fs.existsSync(abs) || SHARED_NOT_EMITTED.includes(shared[1])) {
      ctx.unresolved.push(fileRel + ': include of a fragment the layout does not carry: ' + shared[1]);
      return indent + '!`' + cmd + '`';
    }
    const raw = fs.readFileSync(abs, 'utf8');
    if (Buffer.byteLength(raw, 'utf8') < INLINE_MAX_BYTES) return sharedText(raw, 'skills/shared/' + shared[1], ctx).replace(/\n+$/, '');
    return indent + 'Read `.agents/tk/skills/shared/' + shared[1] + '` in full now and follow it as part of this file.';
  }
  const project = /^cat\s+"?\.claude\/toolkit\/([A-Za-z0-9_.-]+)"?\s+2>\/dev\/null\s+\|\|\s+true\s*$/.exec(cmd);
  if (project) return indent + 'If `.claude/toolkit/' + project[1] + '` exists, read it in full now and apply it here; when it does not exist, this project adds nothing here.';
  ctx.unresolved.push(fileRel + ': include line not translated: !`' + cmd + '`');
  return indent + '!`' + cmd + '`';
}

// The text rewrites every prompt file gets (see the header), in this order. A
// header's one-line description passes { body: false }: the layout's own
// phrases are whole-file phrases, never looked for there.
function rewrite(text, fileRel, ctx, opts) {
  const held = [];
  const hold = (s) => '\u0001' + (held.push(s) - 1) + '\u0001';
  const body = !(opts && opts.body === false);
  for (const o of body ? ctx.overrides[fileRel] || [] : []) {
    if (!text.includes(o.phrase)) { ctx.unresolved.push(fileRel + ': layout override phrase not found: ' + o.phrase.slice(0, 80)); continue; }
    text = text.split(o.phrase).join(hold(o.replace));
  }
  for (const site of ctx.siteOverrides[pluginKey(fileRel)] || []) {
    if (site.keep && text.includes(site.phrase)) text = text.split(site.phrase).join(hold(site.phrase));
  }
  text = text.replace(INCLUDE_LINE, (line, indent, cmd) => hold(includeText(cmd, indent, fileRel, ctx)));
  for (const [from, to] of RELOAD_REWRITES) text = text.split(from).join(to);
  // Issue #329, kind a: Claude Code shows a missing project file's inline read
  // as a note that the command printed nothing; the copy reads the file by its
  // name, so the sentence names the file instead.
  text = text.split('A note that the command printed nothing').join('A missing file');
  // The commands that run only in Claude Code, scoped or bare, then the prefix.
  const ccOnly = (m, pre, name) => pre + 'the plugin\'s ' + name + ' command in Claude Code';
  text = text.replace(new RegExp('(^|[^`])`\\/(?:tk:)?(' + CC_ONLY + ')`', 'gm'), ccOnly);
  text = text.replace(new RegExp('(^|[^\\w./:`-])\\/(?:tk:)?(' + CC_ONLY + ')(?![\\w-]|\\.\\w)', 'gm'), ccOnly);
  text = text.replace(/\/tk:([a-z0-9])/g, '/$1');
  text = text.replace(/(^|[^\w-])tk:([a-z0-9][a-z0-9-]*)/gm, '$1$2');
  text = text.replace(/`?Skill\(([a-z0-9<>-]+)(?::\*)?\)`?/g, (m, name) => {
    if (CLAUDE_CODE_ONLY.includes(name)) { ctx.unresolved.push(fileRel + ': Skill load of a Claude Code only skill: ' + m); return m; }
    return '`.agents/skills/' + emittedName(name) + '/SKILL.md`';
  });
  text = text.replace(/`subagent_type\s*[=:]\s*(["']?)([a-z0-9][a-z0-9-]*)\1`/g, (m, q, name) => (name === 'general-purpose' ? m : 'the helper `' + name + '`'));
  // The colon and quoted forms outside backticks, for a known helper's name
  // (issue #329), as the plugin build rewrites them; the survivor check in
  // buildLayout reports any form left.
  if (ctx.agentNames && ctx.agentNames.length) {
    const re = new RegExp('subagent_type\\s*[=:]\\s*(["\']?)(' + ctx.agentNames.join('|') + ')\\1(?![\\w-])', 'g');
    text = text.replace(re, (m, q, name) => 'the helper `' + name + '`');
  }
  text = text.replace(PATH_TOKEN, (tok) => {
    const mapped = mapLayoutPath(tok);
    if (mapped === null) { ctx.unresolved.push(fileRel + ': ' + tok); return tok; }
    return mapped;
  });
  return text.replace(/\u0001(\d+)\u0001/g, (m, i) => held[Number(i)]);
}

// A shared fragment as the layout ships it, whole or pasted into a skill.
function sharedText(raw, fileRel, ctx) {
  let text = rewrite(cutSections(raw, fileRel, ctx), fileRel, ctx);
  const note = FIRST_LINE_NOTES[fileRel];
  if (note) {
    const nl = text.indexOf('\n');
    text = nl === -1 ? text + '\n\n' + note + '\n' : text.slice(0, nl) + '\n\n' + note + text.slice(nl);
  }
  return text;
}

function nextLine(stage) {
  const next = STAGES[STAGES.indexOf(stage) + 1];
  if (!next) return '**Next:** none. This is the last stage of the cycle, so no command follows it.';
  // Since issue 333 exploration always stops at its four exits, in Claude Code
  // too, and the user's word there decides what follows (the owner's yes, 2026-12-16).
  if (stage === 'explore') return '**Next:** the user\'s word at the exits decides: `create-plan` on plan, `create-issue` on issue, nothing more on stop or build. This stage never moves on by itself: show the exits, wait for the word, write it into the summary as its `**Next step:**` line, run the handoff check, and follow the rules block for the exit chosen.';
  // The plan is approved by the user, in Claude Code too: the second place a stage never moves on by itself.
  if (stage === 'create-plan') return '**Next:** `' + next + '`, on the user\'s go. Present the plan and stop here: the plan is the second place a stage never moves on by itself, after the exits at the end of exploration.';
  return '**Next:** `' + next + '`. When this stage\'s handoff check prints `pass`, open that skill and follow it, as the rules block says. When it does not, or the user said "no chaining", stop here and tell the user to type `$' + next + '` in Codex, or `/' + next + '` in Antigravity and Gemini CLI.';
}

// A command or a skill as an Agent Skills skill: name and description, then
// the rewritten body, and a stage's Next: line last.
function skillFile(raw, name, fileRel, fallbackDescription, ctx) {
  const fm = parseFrontmatter(raw);
  const description = rewrite(fm.fields.description !== undefined ? yamlScalar(fm.fields.description) : fallbackDescription, fileRel, ctx, { body: false });
  if (/^[>|]/.test(description)) ctx.unresolved.push(fileRel + ': a block scalar description is not read');
  if (!description) ctx.unresolved.push(fileRel + ': no description');
  if (fm.fields.name !== undefined && yamlScalar(fm.fields.name) !== name) ctx.unresolved.push(fileRel + ': header name ' + fm.fields.name + ' is not its folder name ' + name);
  let body = rewrite(cutSections(fm.body, fileRel, ctx), fileRel, ctx);
  if (STAGES.includes(name)) body = body.replace(/\s+$/, '') + '\n\n' + nextLine(name) + '\n';
  return '---\nname: ' + emittedName(name) + '\ndescription: ' + JSON.stringify(description) + '\n---\n' + (body.startsWith('\n') ? body : '\n' + body);
}

// One agent file as a helper file for each tool.
function helperFiles(agent, ctx) {
  const fileRel = 'agents/' + agent.rel;
  const fm = parseFrontmatter(fs.readFileSync(agent.abs, 'utf8'));
  const name = fm.fields.name ? yamlScalar(fm.fields.name) : agent.name;
  const description = rewrite(yamlScalar(fm.fields.description || ''), fileRel, ctx, { body: false });
  if (!description) ctx.unresolved.push(fileRel + ': no description');
  const effort = yamlScalar(fm.fields.effort || 'medium');
  if (!CODEX_EFFORTS.includes(effort)) ctx.unresolved.push(fileRel + ': effort ' + effort + ' has no Codex reasoning effort');
  const tools = (fm.fields.tools || '').split(',').map(s => s.trim()).filter(Boolean);
  const mapped = {};
  for (const tool of Object.keys(TOOL_NAMES)) {
    mapped[tool] = [];
    for (const t of tools) {
      if (!(t in TOOL_NAMES[tool])) { ctx.unresolved.push(fileRel + ': no ' + tool + ' name for the tool ' + t); continue; }
      for (const n of TOOL_NAMES[tool][t]) if (!mapped[tool].includes(n)) mapped[tool].push(n);
    }
  }
  const preload = fm.lists.skills || [];
  for (const s of preload) if (CLAUDE_CODE_ONLY.includes(s) || !ctx.skillNames.includes(s)) ctx.unresolved.push(fileRel + ': preloads a skill the layout does not carry: ' + s);
  const first = [];
  if (preload.length) first.push('Before anything else, read these skill files in full and follow them as part of these instructions: ' + preload.map(s => '`.agents/skills/' + emittedName(s) + '/SKILL.md`').join(', ') + '.');
  if (isJudge(fm)) first.push(CANARY_RULE);
  const instructions = first.concat([rewrite(fm.body, fileRel, ctx).trim()]).join('\n\n') + '\n';
  const codexInstructions = (tools.includes('Bash') ? '' : CODEX_READ_NOTE + '\n\n') + instructions + (CODEX_HELPER_NOTES[name] ? '\n' + CODEX_HELPER_NOTES[name] + '\n' : '');
  if (codexInstructions.includes("'''") || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(codexInstructions)) ctx.unresolved.push(fileRel + ': the body cannot be a TOML literal string');
  const cheap = CHEAP_HELPERS.includes(name);
  const list = (key, items) => key + ':' + (items.length ? '\n' + items.map(i => '  - ' + i).join('\n') : ' []');
  return {
    codex: '# The LLM Peer Review toolkit\'s ' + name + ' helper, generated from its Claude Code agent file; the plugin\'s upgrade command in Claude Code rewrites it.\n'
      + 'name = ' + JSON.stringify(name) + '\n'
      + 'description = ' + JSON.stringify(description) + '\n'
      + 'model_reasoning_effort = ' + JSON.stringify(effort) + '\n'
      + "developer_instructions = '''\n" + codexInstructions + "'''\n",
    antigravity: '---\nname: ' + name + '\ndescription: ' + JSON.stringify(description) + '\nmodel: ' + (cheap ? CHEAP_MODEL.antigravity : 'inherit') + '\n'
      + list('tools', mapped.antigravity) + '\n' + list('skills', preload.map(s => 'skills/' + emittedName(s))) + '\nmainAgent: false\nsubagent: true\n---\n\n' + instructions,
    gemini: '---\nname: ' + name + '\ndescription: ' + JSON.stringify(description) + '\nkind: local\n'
      + list('tools', mapped.gemini) + '\nmodel: ' + (cheap ? CHEAP_MODEL.gemini : 'inherit') + '\n---\n\n' + instructions,
  };
}

// What leaves the machine asks (issue #314, pass 2). One rules file, the same
// on every machine and saved in git: a `prompt` rule for each plain form of a
// send, so Codex asks for it whether or not the network is on. A wrapped form
// (git with -C in front, a send inside `bash -lc`, one after a setting) matches
// no rule here; with the network off, as the copy ships, Codex's sandbox still
// asks for it. The maintainer's sandbox test prints what the rule checker
// answers for each plain form and each wrapped one.
const SENDS = [['git', 'push'], ['gh', 'pr', 'create'], ['gh', 'pr', 'merge'], ['gh', 'issue', 'create'], ['glab', 'mr', 'create'], ['glab', 'mr', 'merge'], ['glab', 'issue', 'create']];
// The other calls that write to the host (issue #318, note 5 of the pass 2
// review): no toolkit command makes them, and with the network off they ask
// anyway, so these rules matter only once the network is turned on. `gh api`
// and `glab api` ask whatever they do, reads included: their words do not say
// which they are.
const HOST_WRITES = [['gh', 'release'], ['gh', 'issue', 'comment'], ['gh', 'issue', 'close'], ['gh', 'issue', 'edit'], ['gh', 'issue', 'reopen'], ['gh', 'issue', 'delete'],
  ['gh', 'pr', 'comment'], ['gh', 'pr', 'close'], ['gh', 'pr', 'edit'], ['gh', 'pr', 'review'], ['gh', 'pr', 'ready'], ['gh', 'api'],
  ['glab', 'release'], ['glab', 'issue', 'note'], ['glab', 'issue', 'close'], ['glab', 'issue', 'update'], ['glab', 'issue', 'reopen'], ['glab', 'issue', 'delete'],
  ['glab', 'mr', 'note'], ['glab', 'mr', 'close'], ['glab', 'mr', 'update'], ['glab', 'mr', 'approve'], ['glab', 'api']];
const SENDS_RULES = [
  '# The LLM Peer Review toolkit\'s rule for what leaves this machine. A push, a new',
  '# pull request, a landing on the host and a new issue, typed in their plain',
  '# form, ask in Codex whether or not the network is on. With the network off, as',
  '# the toolkit ships it, every form of them asks, because the sandbox blocks the',
  '# network. Codex applies the strictest matching rule, so nothing here can loosen',
  '# another rule. A release, a comment, a close, an edit or a review on the host,',
  '# and a call to the host\'s API, ask the same way.',
].concat(SENDS.concat(HOST_WRITES).map(words => [
  'prefix_rule(',
  '    pattern = [' + words.map(w => JSON.stringify(w)).join(', ') + '],',
  '    decision = "prompt",',
  '    justification = "This leaves the machine, so the user decides each time.",',
  ')',
].join('\n')), ['']).join('\n');

// Where a layout file lands in a project, and for which tool.
function projectEntry(rel) {
  if (rel === 'AGENTS.md') return { path: 'AGENTS.md', tool: 'all', block: true };
  if (rel === 'gemini/GEMINI.md') return { path: 'GEMINI.md', tool: 'gemini', block: true };
  // Codex's own policy file inside a skill's folder: for Codex only.
  if (/^skills\/[^/]+\/agents\/openai\.yaml$/.test(rel)) return { path: '.agents/' + rel, tool: 'codex' };
  if (rel.startsWith('skills/') || rel.startsWith('tk/')) return { path: '.agents/' + rel, tool: 'all' };
  if (rel === 'codex/config.toml') return { path: '.codex/config.toml', tool: 'codex' };
  // A rules file. The checkpoint rule and each route's rule are local and a
  // template: written per machine, with this machine's full paths in place of
  // their placeholders, in the main folder only, and kept out of git. Any other
  // rules file is the same on every machine: copied as it is and saved in git,
  // like the settings file.
  const rules = /^codex\/rules\/(tk-[a-z-]+\.rules)$/.exec(rel);
  if (rules) {
    const perMachine = rules[1] === 'tk-checkpoint.rules' || ROUTES.some(r => 'tk-' + r.name + '.rules' === rules[1]);
    return Object.assign({ path: '.codex/rules/' + rules[1], tool: 'codex' }, perMachine ? { local: true, template: true } : {});
  }
  if (rel.startsWith('codex/agents/')) return { path: '.codex/' + rel.slice('codex/'.length), tool: 'codex' };
  if (rel.startsWith('antigravity/agents/')) return { path: '.agents/' + rel.slice('antigravity/'.length), tool: 'antigravity' };
  if (rel.startsWith('gemini/agents/')) return { path: '.gemini/' + rel.slice('gemini/'.length), tool: 'gemini' };
  return null;
}

// buildLayout({ src, version, inv, siteOverrides, seedInstallModes }) ->
// { files: Map(layout path -> string | Buffer), unresolved: [string] }
function buildLayout(opts) {
  const { src, version, inv } = opts;
  const repo = path.dirname(src);
  const files = new Map();
  const put = (rel, content) => files.set(rel, content);
  const overrides = Object.assign({}, LAYOUT_OVERRIDES);
  overrides['rules/toolkit.md'] = [{ phrase: RULES_STAMP_TAIL, replace: LAYOUT_STAMP_TAIL }, { phrase: RULES_PUSH_LINE, replace: LAYOUT_PUSH_LINE }];
  if (opts.seedInstallModes) overrides['rules/toolkit.md'].push({ phrase: opts.seedInstallModes, replace: LAYOUT_INSTALL_PARAGRAPH });
  const ctx = { src, unresolved: [], overrides, siteOverrides: opts.siteOverrides || {}, skillNames: inv.skillNames, agentNames: inv.agents.map(a => a.name) };

  for (const c of inv.commands) {
    if (CLAUDE_CODE_ONLY.includes(c.name)) continue;
    const raw = fs.readFileSync(c.abs, 'utf8');
    put('skills/' + emittedName(c.name) + '/SKILL.md', skillFile(raw, c.name, 'commands/' + c.rel, firstHeading(raw) || c.name, ctx));
    if (typedOnly(raw)) put('skills/' + emittedName(c.name) + '/agents/openai.yaml', CODEX_TYPED_ONLY_POLICY);
  }
  for (const f of inv.skillFiles) {
    const top = f.rel.split('/')[0];
    const rest = f.rel.slice(top.length + 1);
    if (top === 'shared') {
      if (rest.startsWith('shells/') || !rest.endsWith('.md')) put('tk/skills/shared/' + rest, fs.readFileSync(f.abs));
      else if (SHARED_REPLACED[rest]) {
        const own = path.join(repo, 'seed', SHARED_REPLACED[rest]);
        if (fs.existsSync(own)) put('tk/skills/shared/' + rest, fs.readFileSync(own, 'utf8'));
        else ctx.unresolved.push('tk/skills/shared/' + rest + ': missing source seed/' + SHARED_REPLACED[rest]);
      } else if (!SHARED_NOT_EMITTED.includes(rest)) put('tk/skills/shared/' + rest, sharedText(fs.readFileSync(f.abs, 'utf8'), 'skills/' + f.rel, ctx));
      continue;
    }
    if (CLAUDE_CODE_ONLY.includes(top)) continue;
    const at = 'skills/' + emittedName(top) + '/' + rest;
    if (rest === 'SKILL.md') {
      const raw = fs.readFileSync(f.abs, 'utf8');
      put(at, skillFile(raw, top, 'skills/' + f.rel, '', ctx));
      const invocable = parseFrontmatter(raw).fields['user-invocable'];
      if ((invocable !== undefined && yamlScalar(invocable) === 'false') || OPENED_BY_PATH.includes(top)) put('skills/' + emittedName(top) + '/agents/openai.yaml', CODEX_SKILL_POLICY);
      else if (typedOnly(raw)) put('skills/' + emittedName(top) + '/agents/openai.yaml', CODEX_TYPED_ONLY_POLICY);
    }
    else if (rest.endsWith('.md')) put(at, rewrite(fs.readFileSync(f.abs, 'utf8'), 'skills/' + f.rel, ctx));
    else put(at, fs.readFileSync(f.abs));
  }
  for (const stage of STAGES) if (!files.has('skills/' + stage + '/SKILL.md')) ctx.unresolved.push('skills/' + stage + '/SKILL.md: the stage has no source command');

  for (const name of PORTABLE_SCRIPTS.concat(PACKAGE_FILES)) {
    const s = inv.scripts.find(x => x.rel === name);
    if (!s) { ctx.unresolved.push('tk/scripts/' + name + ': missing source scripts/' + name); continue; }
    put('tk/scripts/' + name, fs.readFileSync(s.abs));
  }
  const lessonsSeed = path.join(repo, 'seed', 'LESSONS-detail.md');
  if (fs.existsSync(lessonsSeed)) put('tk/seed/LESSONS-detail.md', rewrite(fs.readFileSync(lessonsSeed, 'utf8'), 'seed/LESSONS-detail.md', ctx));
  else ctx.unresolved.push('tk/seed/LESSONS-detail.md: missing source seed/LESSONS-detail.md');

  // Each helper's tier as Claude Code's agent file names it (issue #337, the
  // owner's tier map): the copy's startup script reads it to resolve a mode as
  // Claude Code does, and the copy's page about models maps each tier to a model.
  const roster = {};
  for (const agent of inv.agents) {
    const h = helperFiles(agent, ctx);
    put('codex/agents/' + agent.name + '.toml', h.codex);
    put('antigravity/agents/' + agent.name + '.md', h.antigravity);
    put('gemini/agents/' + agent.name + '.md', h.gemini);
    const fm = parseFrontmatter(fs.readFileSync(agent.abs, 'utf8'));
    roster[agent.name] = fm.fields.model !== undefined ? yamlScalar(fm.fields.model) : 'inherit';
  }
  put('tk/roster.json', JSON.stringify(roster, null, 2) + '\n');
  put('codex/config.toml', CODEX_CONFIG);
  put('codex/rules/tk-checkpoint.rules', CODEX_RULES);
  put('codex/rules/tk-sends.rules', SENDS_RULES);
  // Each route that ships: its script, what the routes' scripts share, and its rule.
  const shipping = ROUTES.filter(r => r.ships);
  for (const name of shipping.map(r => r.script).concat(shipping.length ? ROUTES_SHARED : [])) {
    const s = inv.scripts.find(x => x.rel === name);
    if (!s) { ctx.unresolved.push('tk/scripts/' + name + ': missing source scripts/' + name); continue; }
    put('tk/scripts/' + name, fs.readFileSync(s.abs));
  }
  for (const r of shipping) put('codex/rules/tk-' + r.name + '.rules', r.rules);

  // AGENTS.md: the block for these tools first, then the toolkit's rules, its
  // headings one level down under the block's title.
  const blockFile = path.join(repo, 'seed', 'agents-block.md');
  const rulesFile = path.join(src, 'rules', 'toolkit.md');
  const block = fs.existsSync(blockFile) ? fs.readFileSync(blockFile, 'utf8').trim() : '';
  if (!block) ctx.unresolved.push('AGENTS.md: missing source seed/agents-block.md');
  let rules = '';
  if (fs.existsSync(rulesFile)) rules = rewrite(fs.readFileSync(rulesFile, 'utf8'), 'rules/toolkit.md', ctx).trim().replace(/^#/gm, '##');
  else ctx.unresolved.push('AGENTS.md: missing source rules/toolkit.md');
  put('AGENTS.md', MARK_BEGIN + '\n# LLM Peer Review toolkit\n\n' + block + '\n\n' + rules + '\n' + MARK_END + '\n');
  put('gemini/GEMINI.md', MARK_BEGIN + '\n@./AGENTS.md\n' + MARK_END + '\n');
  put('tk/version.json', JSON.stringify({ toolkit: 'llm-peer-review', version }, null, 2) + '\n');
  put('tk/README.md', '# The LLM Peer Review toolkit for Codex, Antigravity and Gemini CLI\n\n'
    + 'Generated from the toolkit at version ' + version + '. The plugin\'s setup command in Claude Code wrote this folder into the project, and its upgrade command refreshes it, so do not edit it by hand; a project\'s own additions go in `.claude/toolkit/`. `AGENTS.md` at the project root says how these agents run the toolkit.\n');

  // The stamped fragments carry the build's version, as in the plugin.
  for (const [rel, content] of files) {
    if (typeof content === 'string' && TOOLKIT_STAMP.test(content)) files.set(rel, content.replace(TOOLKIT_STAMP, () => '<!-- Toolkit version: ' + version + ' |'));
  }
  // Nothing Claude Code reads specially may reach a prompt file.
  for (const [rel, content] of files) {
    if (typeof content !== 'string' || rel.startsWith('tk/scripts/')) continue;
    const bare = content.split(MARK_BEGIN).join('').split(MARK_END).join('');
    // A helper reference by a known helper's name in any form (issue #329):
    // every form the build knows is translated, so one left is a form it does not.
    const helperRef = new RegExp('subagent_type["\'`]?\\s*[=:]\\s*["\'`]?(?:' + (ctx.agentNames.length ? ctx.agentNames.join('|') : '(?!)') + ')(?![\\w-])');
    for (const [label, re] of [['an include line', /^[ \t]*!`[^`\n]*`[ \t]*$/m], ['Skill(', /Skill\(/], ['the plugin root', /CLAUDE_PLUGIN_ROOT/], ['a tk: name', /tk:/], ['a plugin reload', /reload-plugins/], ['a helper reference', helperRef]]) {
      const m = re.exec(bare);
      if (m) ctx.unresolved.push(rel + ': ' + label + ' survives: ' + bare.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' '));
    }
    // No prompt file may name a script the copy does not carry: a practice run's
    // write-up stage was sent to correction-ledger.js, which stays in the plugin.
    for (const m of bare.matchAll(/\.agents\/tk\/scripts\/([A-Za-z0-9_.-]+\.(?:js|sh))(?![A-Za-z0-9_-])/g)) {
      if (!files.has('tk/scripts/' + m[1])) ctx.unresolved.push(rel + ': names a script the copy does not carry: ' + m[1]);
    }
  }
  // The manifest last: every other file's place in a project and its hash.
  const manifest = { version, files: {} };
  // The routes the build knows, each `carried` or `withheld` (see ROUTES).
  if (ROUTES.length) manifest.routes = Object.fromEntries(ROUTES.map(r => [r.name, r.ships ? 'carried' : 'withheld']));
  for (const rel of [...files.keys()].sort()) {
    const entry = projectEntry(rel);
    if (!entry) { ctx.unresolved.push(rel + ': no place in a project'); continue; }
    const content = files.get(rel);
    manifest.files[rel] = Object.assign(entry, { sha256: sha256(Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')) });
  }
  put('tk/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  return { files, unresolved: [...new Set(ctx.unresolved)] };
}

module.exports = { buildLayout, PORTABLE_SCRIPTS, ROUTES, ROUTES_SHARED, STAGES, CLAUDE_CODE_ONLY };
