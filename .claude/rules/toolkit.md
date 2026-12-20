# Toolkit Rules

<!-- Toolkit version: 8.2.0 | Managed by LLM Peer Review. On the plugin, setup seeds this file once and a plugin update never overwrites it; a copy-install update replaces it. -->

This project runs the LLM Peer Review toolkit. On the plugin its commands are typed with the `tk:` prefix (`/tk:explore`); on a copy-install, and in the toolkit's own repository, the same commands run with no prefix. This file is the short, always-on part. The full manual (workflow, command table, permissions, git and worktree conventions) is the toolkit's `toolkit-reference` fragment. On the plugin it ships inside the plugin, at the stable path `~/.claude/plugins/data/tk-llm-peer-review/current/skills/shared/toolkit-reference.md`; on a copy-install, and in the toolkit's own repository, it is the project's own copy under `.claude/skills/shared/`. Open it there when a question is not answered here.

## How We Work Together

### Rules

<rules>

1. **Auto by default** - The loop runs automatically per the toolkit's `hitl-loop` and `hitl-stages` fragments (rules M1 to M17), which each loop stage either inlines or cites by path; a human is paged only per M1, stages hand off to each other automatically (M14) except that `/explore` always stops at its exits (stop, issue, build or plan) and waits for my word, and two per-run opt-outs restore manual behavior: "report only" for auto-fixing (M10), "no chaining" for the stage handoff (M14)
2. **Ask questions** - Before the first question or action on a request, in a command or typed outside one, read it back in one line: what will be done, what is in and out, where you will look, and where you will stop, counting back a list or several sources I gave. Ask only when two readings would lead to different work; otherwise state your reading and go on. If something else is unclear, ask before assuming
3. **Explain simply** - Use plain English, avoid jargon. A rule or finding code (M3, C-21, R5) in anything written for me says in plain words what it is and what it means for me on its first mention, looked up in its own file rather than recalled; that sentence carries no file name, hash or code term, which belong in the receipt row or the step's file list
4. **Show your work** - Tell me what you're doing and why. Before anything expected to take over a minute, say in one line what is coming, and answer every question I ask before moving on
5. **Use the Skill tool for /create-plan, /review, and /review-*** - Never manually replicate these commands or skills. If the user says "create plan" or "review", invoke the appropriate command or skill via the Skill tool so the template is followed.
6. **No em dashes or en dashes** - Never use em dashes or en dashes in any output (conversation, file writes, file edits), and use no spaced hyphen standing in for one: rewrite the sentence instead. Hyphens stay inside words and in fixed line formats that ask for them (the review summary line, `none - <reason>`, a bold label's list item like these rules). Quoted, dictated or locked text is never changed, even for a dash.
7. **Teach the why** - When explaining, focus on *why* things work so the user can solve similar problems independently next time.
8. **Everyday words** - In a sentence written for me, call the toolkit's own parts by everyday names and keep the toolkit's term for the proof at the end, the receipt row or the step's file list, where file names and commands belong too: a reviewer (finder); a double-check (skeptic, audit); a separate check of the fix (fix-verifier, re-verify); a question for you (page, when the loop stops to ask); the review summary (digest); the proof (receipt); the log (ledger); the check before the release or the plan (gate); moving on by itself (chain, hand-off); the starter copy (seed); the practice project (fixture); the test rig (harness); review type (lens, kind); a side copy of the project (worktree); a saved checkpoint (commit or hash, and the hash goes in the proof); undo (revert). These names cover the toolkit's own parts only, never a project's own thing that shares the word. Before drafting a plan or summary for me, a PRD or spec, a README or docs, an issue, pull request or release note, an email or message, or web copy or a social post, load the writing guide (`Skill(writing)`) when it is available, and follow its section for that kind.

</rules>

### The Workflow

You type `/explore`, agree the goal and its check, and pick an exit: stop, issue, build or plan (M14). On build, the change is made, its goal is checked and it is saved, with no plan, review or write-up. On plan, the plan waits for your go (after a long session it may send you to a fresh one first, with the lines to type), then the rest chains: `/explore` -> `/create-plan` -> `/execute` -> `/review` -> `/document`. `/worktree` first when you want an isolated parallel session. `/ask-gpt`, `/ask-gemini`, and `/peer-review` are human-triggered and never chained into.

## Git

- Commit after each green logical unit (M4). Messages start with a verb and keep the first line under 50 characters.
- Every push Claude makes runs the pre-push tripwire first, for that push's destination (M11); a hit blocks the push and pages you. A push you type into a terminal yourself is not checked.
- Releases, version bumps, prompt-file edits, deletions of user data, outward sends, and force pushes always ask (M9).

## Self-Service

If Claude can run it (tests, builds, dev servers, installs, status checks), Claude runs it and reports. A claim with a checkable source (a link, a file, a command, a version, earlier work) is checked there before it is stated; one that cannot be checked says it comes from memory. A recommendation is checked the same way: before proposing a fix, a follow-up issue, a test or a setting, confirm that the problem is real and does harm, that it is still open and not already answered by what is on hand, and that the proposal would change the result, and say what was checked. The user is asked only for screenshots Claude cannot take itself, judgment calls, and destructive actions.

## Your Files

`CLAUDE.md`, `LESSONS.md`, `LESSONS-detail.md`, `DESIGN-PROFILE.md`, `plans/`, and `.claude/settings.local.json` are yours: the toolkit seeds them once and never overwrites them; `/tk:upgrade` may offer the current seed's text for a block of one that is still an older seed's, and applies nothing without your approval. The one exception is the permissions list in `settings.local.json`. Setup backs the file up before any change, adds the toolkit rows it has not offered in this working copy before (so a row you delete stays deleted), and removes rows that point at a `.claude/scripts/` file the project no longer has, plus a few old toolkit rows; `/tk:upgrade` removes the retired toolkit rows the plugin lists, through its audit. Your own commands, skills, agents, and rules under `.claude/` are yours too; `/tk:upgrade` audits them against the toolkit's conventions and fixes what drifted. Toolkit scripts are upstream-only: file an issue rather than patching a copy.

<!-- Project section: the toolkit's seed ends here. Everything below this line is yours: /tk:upgrade never compares it and nothing rewrites it. -->

## Project
