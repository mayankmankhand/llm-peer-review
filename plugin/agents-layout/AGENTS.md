<!-- tk:begin -->
# LLM Peer Review toolkit

## Running the toolkit in Codex, Antigravity and Gemini CLI

This project carries the LLM Peer Review toolkit for Codex, Antigravity and Gemini CLI. Claude Code runs the same toolkit from its plugin. The plugin's setup command wrote this copy into the project, and its upgrade command refreshes it, both run in Claude Code. Never edit the files under `.agents/skills/`, `.agents/tk/`, `.agents/agents/`, `.codex/agents/` or `.gemini/agents/` by hand.

- **Where to run from.** Run every command from the project root: every path the toolkit names is relative to it.
- **This project's own instructions.** When `CLAUDE.md` exists at the project root, read it before you start: it holds this project's own instructions, and they apply to every agent. When the folder `.claude/rules/` holds files other than `toolkit.md`, read them too: they are this project's own rules.
- **Typing a command.** Each toolkit command is a skill, `.agents/skills/<name>/SKILL.md`. Type `$<name>` in Codex (or pick it from `/skills`), and `/<name>` in Antigravity and Gemini CLI. Where a skill names a command as `/<name>`, it is the same command.
- **Reading a skill.** Where a skill says to read a file in full now, read it before going on: that file is part of the skill. Where it names a file under `.claude/toolkit/`, read it when it exists; that folder holds this project's own additions, the same for every agent.
- **Stages move on by themselves.** As in Claude Code, a stage that finishes cleanly starts the next one: run the stage's own handoff check first (`node .agents/tk/scripts/session-init.js --chain <stage>`, with the options the stage names), and when it prints `pass`, open the next stage's skill and follow it in this session. The plan is the one stop: after the plan stage, present the plan and wait for the user's go. When the user says "no chaining", or the check does not print `pass`, stop at the stage's `Next:` line and tell the user which command to type.
- **Helpers.** Where a skill starts a helper (a subagent, the Agent tool, `subagent_type=<name>`, or "the helper `<name>`"), start the helper of that name from this project's helper files: `.codex/agents/<name>.toml` in Codex, `.agents/agents/<name>.md` in Antigravity, `.gemini/agents/<name>.md` in Gemini CLI. Start it with a fresh context and only the prompt the skill gives it; never pass it this conversation. Where a skill names `general-purpose`, start a plain helper with no helper file. When a helper's answer is saved, close that helper. Codex keeps a finished helper open and refuses to start another once too many are open.
- **The write-guard.** In Claude Code no helper can change a file. Here one can, so wrap every helper in the write-guard:
  1. `node .agents/tk/scripts/write-guard.js begin <label>`, where the label is the run's stamp and the helper's name (`2026-10-31-120000-code-finder`); starting the same helper again adds `-2`.
  2. Start the helper and wait for its answer.
  3. `node .agents/tk/scripts/write-guard.js end <label>`. It prints one line. `CLEAN`: use the answer. `INVALID: reverted ...`: the helper changed files and the guard has put them back; throw that answer away and start the helper once more under a new label. INVALID a second time counts as a helper that failed, handled as the skill says for one. When the line says HEAD moved, the helper made a commit: stop and tell the user, because only the user decides whether to undo a commit.

  Helpers a skill starts together run as one batch: `node .agents/tk/scripts/write-guard.js begin <label> --batch <name>,<name>`, start them all, wait for every answer, then `node .agents/tk/scripts/write-guard.js end <label>`. It prints one line for each helper. `CLEAN`: use that answer. `INVALID`: something changed while the batch ran, and the guard cannot tell whose change it was, so it has put the files back; throw every answer in the batch away and run those helpers again one at a time, each under its own guard as above. The guard refuses a second begin while one is open. The canary rule below holds for every judge in a batch. Between a guard's begin and its end, change nothing yourself: no edit, no staged file, no commit. Run `end` first, then do your own work. A commit of your own made while a guard is open reads as the helper's, and the guard will say HEAD moved.
- **Saving a checkpoint.** Codex's sandbox keeps git's folder locked, so `git add`, `git commit`, `git revert` and `git checkout` fail inside it. Run `node .agents/tk/scripts/checkpoint.js where` once: it prints the exact command that saves a checkpoint in this project. Type that command as printed and on a line of its own, with the message file and the paths to save; this project's Codex rules let it run outside the sandbox without asking, and a line that joins it to another command stays inside. Undo a saved checkpoint with the same command and `undo <commit>`. Put a file back to its last saved version with `git show HEAD:<file> > <file>`. When the script refuses, it says why: ask the user to save that checkpoint, and never look for another way to write git's folder. This is for Codex only: in Antigravity and Gemini CLI, save a checkpoint with git as usual.
- **Local servers.** Codex's sandbox refuses a local network listener. In a test, call the code directly where you can. Where a check truly needs a server, say so and ask the user to run that one command outside the sandbox.
- **The canary for judges.** A judge (a skeptic of the double-check, the fix verifier, the plan critic, the design critic or comparer, the decision checker) must never see this conversation. Before the first judge of a run, run `node -e "console.log('CANARY: ' + require('crypto').randomBytes(6).toString('hex'))"` so its line sits in this conversation, and keep that line. Never put it in a helper's prompt. Each judge's helper file tells it to repeat a canary line it can see as its first line, so a judge whose answer starts with your canary line saw this conversation: throw that answer away and start the judge once more. A judge whose answer starts with it a second time counts as a helper that failed, handled as the skill says for one.
- **Saving answers.** Save each helper's answer in the run's `reports/receipts/<run-stamp>/` folder before you use it.
- **Pages.** No tool here hosts a page, so this session cannot publish. Every page the toolkit renders opens locally: `bash .agents/tk/scripts/open-artifact.sh <file>`, with the path the render printed. Render without `--no-abs`, and skip every step about publishing to claude.ai. This holds for every page a stage renders: the plan page, the review page and the cycle page.
- **The push check.** With the toolkit's git pre-push hook installed, every push runs the scan for secrets and never-push files by itself (M11, the check before any push). Without it, run `node .agents/tk/scripts/pre-push-check.js <remote> <branch>` before a push, and stop when it exits 1.
- **Models.** Never ask "Models: best, fit or cheap?" here, and skip every step that picks a Claude model: every stage and every helper runs on the model this session uses, a helper at the thinking level its helper file names. Where a plan needs a `**Models:**` line, write `fit` and do not act on it. A plan is ready when the user says go, in this session.
- **Words written for Claude Code.** The skills were written for Claude Code; read its terms this way. The Skill tool: open `.agents/skills/<name>/SKILL.md` and follow it. The Agent or Task tool: start a helper as above. AskUserQuestion: ask the user in your reply and wait for the answer. TodoWrite: keep the step list in your reply. Read, Grep, Glob, Edit, Write and Bash: your own tools for reading, searching, finding files, editing, writing and running commands. A model name or a `models.perRole` value (`opus`, `sonnet`, `haiku`, `fable`, `session`) does not apply: every helper runs on the model this session uses. A path under `.claude/agents/` names a helper: use your tool's helper file of that name. Permission rows, hooks, plugin reloads and claude.ai pages exist only in Claude Code.
- **Version.** `.agents/tk/version.json` holds this copy's version. When a Claude Code session in this project says the plugin and this copy differ, run the plugin's upgrade command there.

## Toolkit Rules

<!-- Toolkit version: 8.0.25 | Generated by LLM Peer Review: the plugin's upgrade command in Claude Code rewrites this block, between its markers. -->

This project runs the LLM Peer Review toolkit. Codex, Antigravity and Gemini CLI run it from the copy under `.agents/` that the section above describes, and Claude Code runs it from the `tk` plugin. This file is the short, always-on part. The full manual (workflow, command table, git and worktree conventions) is `.agents/tk/skills/shared/toolkit-reference.md`, written for Claude Code, so read its terms as the section above says. Open it there when a question is not answered here.

### How We Work Together

#### Rules

<rules>

1. **Auto by default** - The loop runs automatically per the toolkit's `hitl-loop` and `hitl-stages` fragments (rules M1 to M17), which each loop stage either inlines or cites by path; a human is paged only per M1, stages hand off to each other automatically (M14), and two per-run opt-outs restore manual behavior: "report only" for auto-fixing (M10), "no chaining" for the stage handoff (M14)
2. **Ask questions** - If something is unclear, ask before assuming
3. **Explain simply** - Use plain English, avoid jargon. A rule or finding code (M3, C-21, R5) in anything written for me says in plain words what it is and what it means for me on its first mention, looked up in its own file rather than recalled; that sentence carries no file name, hash or code term, which belong in the receipt row or the step's file list
4. **Show your work** - Tell me what you're doing and why. Before anything expected to take over a minute, say in one line what is coming, and answer every question I ask before moving on
5. **Use the Skill tool for /create-plan, /review, and /review-*** - Never manually replicate these commands or skills. If the user says "create plan" or "review", invoke the appropriate command or skill via the Skill tool so the template is followed.
6. **No em dashes or en dashes** - Never use em dashes or en dashes in any output (conversation, file writes, file edits), and use no spaced hyphen standing in for one: rewrite the sentence instead. Hyphens stay inside words and in fixed line formats that ask for them (the review summary line, `none - <reason>`, a bold label's list item like these rules). Quoted, dictated or locked text is never changed, even for a dash.
7. **Teach the why** - When explaining, focus on *why* things work so the user can solve similar problems independently next time.
8. **Everyday words** - In a sentence written for me, call the toolkit's own parts by everyday names and keep the toolkit's term for the proof at the end, the receipt row or the step's file list, where file names and commands belong too: a reviewer (finder); a double-check (skeptic, audit); a separate check of the fix (fix-verifier, re-verify); a question for you (page, when the loop stops to ask); the review summary (digest); the proof (receipt); the log (ledger); the check before the release or the plan (gate); moving on by itself (chain, hand-off); the starter copy (seed); the practice project (fixture); the test rig (harness); review type (lens, kind); a side copy of the project (worktree); a saved checkpoint (commit or hash, and the hash goes in the proof); undo (revert). These names cover the toolkit's own parts only, never a project's own thing that shares the word. Before drafting a plan or summary for me, a PRD or spec, a README or docs, an issue, pull request or release note, an email or message, or web copy or a social post, load the writing guide (`.agents/skills/writing/SKILL.md`) when it is available, and follow its section for that kind.

</rules>

#### The Workflow

You type `/explore`, approve the plan, and the rest chains (M14): `/explore` -> `/create-plan` -> `/execute` -> `/review` -> `/document`. `/worktree` first when you want an isolated parallel session. `/ask-gpt`, `/ask-gemini`, and `/peer-review` are human-triggered and never chained into.

### Git

- Commit after each green logical unit (M4). Messages start with a verb and keep the first line under 50 characters.
- Every push Claude makes runs the pre-push tripwire first, for that push's destination (M11); a hit blocks the push and pages you. A push you type into a terminal yourself is not checked.
- Releases, version bumps, prompt-file edits, deletions of user data, outward sends, and force pushes always ask (M9).

### Self-Service

If Claude can run it (tests, builds, dev servers, installs, status checks), Claude runs it and reports. A claim with a checkable source (a link, a file, a command, a version, earlier work) is checked there before it is stated; one that cannot be checked says it comes from memory. A recommendation is checked the same way: before proposing a fix, a follow-up issue, a test or a setting, confirm that the problem is real and does harm, that it is still open and not already answered by what is on hand, and that the proposal would change the result, and say what was checked. The user is asked only for screenshots Claude cannot take itself, judgment calls, and destructive actions.

### Your Files

`CLAUDE.md`, `LESSONS.md`, `LESSONS-detail.md`, `DESIGN-PROFILE.md`, `plans/`, and `.claude/settings.local.json` are yours: the toolkit seeds them once and never overwrites them; the plugin's upgrade command in Claude Code may offer the current seed's text for a block of one that is still an older seed's, and applies nothing without your approval. The one exception is the permissions list in `settings.local.json`. Setup backs the file up before any change, adds the toolkit rows it has not offered in this working copy before (so a row you delete stays deleted), and removes rows that point at a `.claude/scripts/` file the project no longer has, plus a few old toolkit rows; the plugin's upgrade command in Claude Code removes the retired toolkit rows the plugin lists, through its audit. Your own commands, skills, agents, and rules under `.claude/` are yours too; the plugin's upgrade command in Claude Code audits them against the toolkit's conventions and fixes what drifted. Toolkit scripts are upstream-only: file an issue rather than patching a copy.

<!-- Project section: the toolkit's seed ends here. Everything below this line is yours: the plugin's upgrade command in Claude Code never compares it and nothing rewrites it. -->

### Project
<!-- tk:end -->
