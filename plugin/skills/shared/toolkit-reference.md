# Toolkit Reference

<!-- Toolkit version: 8.2.0 | Managed by LLM Peer Review. Do not edit - changes will be overwritten on update. -->

The long manual: workflow, command table, plans, map, lessons, ledger, design, HTML outputs, command-specific rules, subagent strategy, git and worktree conventions, self-service, versions and updates, permissions. It ships inside the plugin, at the stable path `~/.claude/plugins/data/tk-llm-peer-review/current/skills/shared/toolkit-reference.md`, and is read on demand; the short always-on rules are the seeded `.claude/rules/toolkit.md`, which points here. The copy the plugin ships writes every toolkit path as `${CLAUDE_PLUGIN_ROOT}/...`: that variable is the plugin's own folder, the one the stable path above links to, so a plugin command resolves it and a reader replaces it with that path; a copy-install's manual names the project's own files instead.

## How We Work Together

### Rules

<rules>

1. **Auto by default** - The loop runs automatically per the toolkit's `hitl-loop` and `hitl-stages` fragments (rules M1 to M17), which each loop stage either inlines or cites by path; a human is paged only per M1, stages hand off to each other automatically (M14) except that `/tk:explore` always stops at its exits (stop, issue, build or plan) and waits for my word, and two per-run opt-outs restore manual behavior: "report only" for auto-fixing (M10), "no chaining" for the stage handoff (M14)
2. **Ask questions** - Before the first question or action on a request, in a command or typed outside one, read it back in one line: what will be done, what is in and out, where you will look, and where you will stop, counting back a list or several sources I gave. Ask only when two readings would lead to different work; otherwise state your reading and go on. If something else is unclear, ask before assuming
3. **Explain simply** - Use plain English, avoid jargon. A rule or finding code (M3, C-21, R5) in anything written for me says in plain words what it is and what it means for me on its first mention, looked up in its own file rather than recalled; that sentence carries no file name, hash or code term, which belong in the receipt row or the step's file list
4. **Show your work** - Tell me what you're doing and why. Before anything expected to take over a minute, say in one line what is coming, and answer every question I ask before moving on
5. **Use the Skill tool for /tk:create-plan, /tk:review, and /tk:review-*** - Never manually replicate these commands or skills. If the user says "create plan" or "review", invoke the appropriate command or skill via the Skill tool so the template is followed.
6. **No em dashes or en dashes** - Never use em dashes or en dashes in any output (conversation, file writes, file edits), and use no spaced hyphen standing in for one: rewrite the sentence instead. Hyphens stay inside words and in fixed line formats that ask for them (the review summary line, `none - <reason>`, a bold label's list item like these rules). Quoted, dictated or locked text is never changed, even for a dash.
7. **Teach the why** - When explaining, focus on *why* things work so the user can solve similar problems independently next time.
8. **Everyday words** - In a sentence written for me, call the toolkit's own parts by everyday names and keep the toolkit's term for the proof at the end, the receipt row or the step's file list, where file names and commands belong too: a reviewer (finder); a double-check (skeptic, audit); a separate check of the fix (fix-verifier, re-verify); a question for you (page, when the loop stops to ask); the review summary (digest); the proof (receipt); the log (ledger); the check before the release or the plan (gate); moving on by itself (chain, hand-off); the starter copy (seed); the practice project (fixture); the test rig (harness); review type (lens, kind); a side copy of the project (worktree); a saved checkpoint (commit or hash, and the hash goes in the proof); undo (revert). These names cover the toolkit's own parts only, never a project's own thing that shares the word. Before drafting a plan or summary for me, a PRD or spec, a README or docs, an issue, pull request or release note, an email or message, or web copy or a social post, load the writing guide (`Skill(tk:writing)`) when it is available, and follow its section for that kind.

</rules>

The full loop mechanics live in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-loop.md` and `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-stages.md` (rules M1 to M17); the rationale and per-stage verdicts live in [HITL-MAP.md](https://github.com/mayankmankhand/llm-peer-review/blob/main/docs/HITL-MAP.md) in the toolkit repo.

### Our Workflow

<procedure>

We follow this flow for features. You type the steps marked **(you)**; the rest chain automatically per M14, and "no chaining" on any run stops after that stage:
0. `/tk:worktree` - **(you, optional)** Create an isolated worktree for parallel work
1. `/tk:explore` - **(you)** Read the request back, agree the goal and its check, ask clarifying questions, then stop at the exits for your word: stop, issue, build or plan (M14). Build makes the change in that session, runs the goal check and saves a checkpoint, with no plan, review or write-up
2. `/tk:create-plan` - *starts on your word "plan" at the exits* - Create a step-by-step plan with status tracking, then stop for approval
3. `/tk:execute` - **(you: approve the plan)** Build it, updating the plan as we go, and end on the goal check from the exploration's summary
4. `/tk:review` - *chains from `/tk:execute` on a clean finish* - it finds issues, dedups them, audits them (M2), auto-fixes the survivors, re-verifies, and exits each finding as page, digest, or log - see command table below. Use a specific `/tk:review-*` command instead when you know which lens you need
5. `/tk:document` - *chains from `/tk:review` once the loop settles* - Update documentation; from a worktree it opens the PR, or, where the repo lands locally, saves the PR text for `/tk:merge`
6. `/tk:merge` - **(you, for worktree PRs)** Land finished PRs on main in the order you name, each checked for lost work and contradicting decisions before it lands

**Not steps in the chain.** `/tk:ask-gpt`, `/tk:ask-gemini`, `/tk:peer-review`, and `/tk:merge` are human-triggered and never chained into (M14): which PR lands first is your call. Because `/tk:review` hands off to `/tk:document` directly, there is no pause between them in which to type one. To get that window, drive the two stages yourself: say "no chaining" when you approve the plan (`/tk:execute` then runs and stops), type `/tk:review no chaining` (the review runs and stops), run the debate, then type `/tk:document`. Their Recommended Actions are auto-processed through the same loop once you do.

The lessons captured at `/tk:document` are read back at the start of the next `/tk:explore`, `/tk:create-plan`, `/tk:execute`, and `/tk:pair-debug` - that feedback loop is what keeps the toolkit from repeating mistakes.

</procedure>

---

## Slash Commands

<reference>

| Command | Purpose |
|---------|---------|
| `/tk:explore` | Understand the problem, ask clarifying questions before implementation |
| `/tk:create-plan` | Create a step-by-step implementation plan with status tracking |
| `/tk:execute` | Build the feature, updating the plan as you go |
| `/tk:review` | Run the right reviews automatically, combine findings into one report. Typed with no range, it starts from the newest plan's start commit while any commit after it is unpushed, else from your newest unpushed commits, and its first line says which and why |
| `/tk:review-code` | Review code - the specialist reports findings into the auto loop (skill - also invoked by /tk:review) |
| `/tk:review-security` | Application security review of a code change - injection, secrets, XSS, path traversal, SSRF, weak crypto (skill - also invoked by /tk:review on every code change) |
| `/tk:review-commands` | Review slash command prompts for quality and consistency (skill - also invoked by /tk:review) |
| `/tk:review-plan` | Check if implementation matches the plan (skill - also invoked by /tk:review) |
| `/tk:review-ux` | Evaluate UX quality from code and markup (skill - also invoked by /tk:review) |
| `/tk:review-browser` | QA a running web app via headless browser - screenshots, interactions, diagnostics (skill - also invoked by /tk:review) |
| `/tk:review-full` | Pre-release cross-domain check with go/no-go recommendation (skill - also invoked by /tk:review) |
| `/tk:review-deps` | Dependency and supply chain security review (skill - also invoked by /tk:review) |
| `/tk:review-copy` | Review copy clarity and reader orientation (skill - also invoked by /tk:review) |
| `/tk:security-audit` | Deep on-demand whole-repo security audit - entry points, authorization, crypto inventory, secret-history scan (skill - run deliberately, not part of /tk:review) |
| `/tk:peer-review` | Evaluate feedback from other AI models |
| `/tk:document` | Update documentation after changes |
| `/tk:error-analysis` | Group the correction ledger's open codes into categories, count them, and rank what you keep correcting (skill - user-triggered, never chained into) |
| `/tk:create-issue` | Create issues on GitHub or GitLab (ask questions first, keep short) |
| `/tk:ask-gpt` | AI peer review with ChatGPT debate (up to 3 rounds) |
| `/tk:ask-gemini` | AI peer review with Gemini debate (up to 3 rounds) |
| `/tk:pair-debug` | Focused debugging partner - investigate before fixing |
| `/tk:learning-opportunity` | Pause to learn a concept at 3 levels of depth (skill - runs when you ask) |
| `/tk:codebase-to-course` | Turn any codebase into a visual learning guide |
| `/tk:playground` | Generate throwaway interactive HTML for in-the-loop decisions: compare options, drag-to-reorder, toggle variants, tune sliders (skill - Claude can dispatch proactively, e.g. from /tk:explore vision mode) |
| `/tk:writing` | The clear-writing guide for anything a person will read (a skill: Claude opens it before drafting, and your project's own writing rules win) |
| `/tk:audit-html` | Scan your project's own markdown for files that would benefit from an HTML view. Report-only by default; opt-in static view generation (skill). |
| `/tk:cloud` | Run research, or a report-only review (in a repository that carries the toolkit's own files), on cloud in a Claude Code cloud session. You start it by pasting one line into a terminal; on "done" the report and every file the run produced come back, and only the summary is shown (skill - runs only when typed) |
| `/tk:worktree` | Create an isolated parallel session in a new worktree |
| `/tk:merge` | Land finished worktree PRs on main, one at a time, in the order you give: update each branch from main, fix the conflicts, then land only when the tests pass, no line of other work or of the PR itself is lost, and no decision contradicts one that landed after its cut (human-triggered, never chained into) |
| `/tk:index` | (Re)generate `CODEBASE_MAP.md` - a semantic map of module purposes, conventions, and gotchas. Read by `/tk:explore`, `/tk:create-plan`, `/tk:pair-debug`. |
| `/tk:setup` | Seed a project for the plugin: the short rules file, gitignore lines, folders, `LESSONS.md`, `DESIGN-PROFILE.md`, the marketplace pointer and permissions; on a copy-install it migrates (managed files removed after backup, custom files kept) |
| `/tk:upgrade` | After `/plugin update`: audit the project's own commands, skills, agents, rules, `CLAUDE.md` and the other files its sessions read against the conventions that changed since the last audit, plus the checks that run on every upgrade (rules text, permission rows, seeded lines, `tk:` names, the project's review kinds, the models its own agents and helper calls run on, the blocks of the seeded files, and the shape of the lessons index), and once per project, Claude Code's prompt audit of those files (C-13), all through the normal M2 audit and auto-fix loop. A row written `Bash(x:*)` counts as the same row as `Bash(x *)`, a row this working copy was offered before is never offered again, and a finding the audit refuted stays out on later upgrades while its line is unchanged (the stamp records the killed keys in the git directory) |

### Plans

Plans are saved in `plans/` at the project root as `PLAN-*.md` files. They are gitignored (local working docs). `/tk:create-plan` creates them, `/tk:execute` updates them, and `/tk:review-plan` reviews against them.

### Codebase Map

`CODEBASE_MAP.md` is an auto-generated semantic map (module purposes, entry points, conventions, gotchas, navigation guide). It is produced by `/tk:index`, which orchestrates parallel Claude subagents over the codebase. `/tk:explore`, `/tk:create-plan`, and `/tk:pair-debug` read it at session start to save tokens. They generate it on their own when it is missing. When it is 10 or more commits behind, `/tk:explore` and `/tk:create-plan` offer a refresh and wait for your word, and `/tk:pair-debug` refreshes it on its own. `/tk:merge` offers a refresh after a landing, and `/tk:document` never touches it (M12). The file is gitignored (per-user, per-machine) and should not be edited manually - always use `/tk:index`.

### Lessons

`LESSONS.md` is the user-owned learning log, split in two: `LESSONS.md` is a short index (one line per lesson) and `LESSONS-detail.md` holds the full write-ups. `/tk:explore`, `/tk:create-plan`, `/tk:execute`, and `/tk:pair-debug` read the index at session start (`/tk:explore`, `/tk:create-plan`, and `/tk:pair-debug` read it at the same point they read `CODEBASE_MAP.md`; `/tk:execute` reads it too, though it does not read the map); when a one-line lesson is relevant, they open the matching entry in `LESSONS-detail.md` on demand. Over the index's 44,000-byte cap, the startup read covers only the last 44,000 bytes of the file and names the lines it skipped; a stage skips the read when the text is still visible earlier in its conversation, and reads again after the conversation is compacted. This closes the loop: lessons captured at `/tk:document` time are read back into future work instead of sitting unused. Backward compatible: if `LESSONS-detail.md` is absent, `LESSONS.md` is the older flat format and is read whole up to the same cap (over it, only its last 44,000 bytes, like any index); `/tk:document` creates the detail file from the seed before it writes the next lesson. `/tk:upgrade` reports an index bullet that runs beyond one sentence while the detail file is absent, a lesson the copy-install's installer inherited from the toolkit's own log, and an index over the cap (C-16); both files are the project's, so each fix waits for approval. Lessons guide Claude; they are context, not enforced rules.

#### Trimming the index

The cap is set by what a read costs: one full read of 44,000 bytes is about 2% of a session, and every stage that reads the index pays it again. When the index is over the cap, `/tk:document` lists candidate cuts and the owner picks which lessons to retire. Nothing is cut without the owner's word, and a retired lesson keeps its write-up in `LESSONS-detail.md`; a copied toolkit lesson is the one exception (step 1). Trim by rule, never by position: projects add new lessons at the bottom, at the end of each section, or at both ends. Work through the order below. The early steps lose no lesson, and `node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js --lessons` lists, in its `candidates` field, the line numbers a script can find for the steps that name a field.

0. **Strip what holds no lesson.** Text after a bold lead leaves the index and moves to that lesson's write-up when the write-up lacks it (`afterLead`). A heading over a single lesson is removed, and its lesson joins the section above (`loneHeadings`).
1. **Not this project's lesson.** A lesson copied from the toolkit's own log is removed, with its write-up in `LESSONS-detail.md`, as C-16's fix does, since neither is this project's (`toolkitLeads`; the list ships with the plugin, so a copy-install has none). A lesson about the toolkit itself, learned in this project, is offered as an issue to the toolkit (filing one always asks first) and leaves the index; its write-up stays. This step does not apply in the toolkit's own repository.
2. **Write-ups in the index.** A bullet that holds its whole story keeps one bold line, and the story moves to `LESSONS-detail.md` under the same bold lead.
3. **Already said in an always-read file.** A lesson whose rule the project's committed `CLAUDE.md` or a file under `.claude/rules/` already states is read twice every session; retire the index copy. A file only one machine has, such as `~/.claude/CLAUDE.md`, does not count: a lesson retired for it is lost on every other machine and for everyone else working on the project.
4. **Superseded or contradicted.** A lesson a later lesson replaced, including one whose write-up alone says "Superseded" (`superseded`). Two lessons that contradict each other are listed for the owner and never trimmed on their own.
5. **Enforced by a check.** A lesson whose rule a script, test or hook now enforces. Confirm the check fires in every case the lesson covers before retiring it.
6. **Repeats and families.** Lessons that state one rule, in the same words or different ones, fold into the clearest-worded line, not the oldest, and each repeat is recorded as a dated incident line in that lesson's write-up, so the count survives. Retiring an original takes its repeats with it. When a rule's write-up records its third incident, offer the owner a check for it (an issue or a test), since reading it every session did not stop it.
7. **Long leads.** A lead over about 120 bytes keeps its rule and moves the story (the incident, the numbers, the issue) to the write-up (`longLeads`). Rename the lead in both files, so the two stay linked.
8. **One-offs.** A lesson that names a version, a flag, a single run or a file from finished work, or whose subject is gone, is a one-off. A quirk of a tool still in use stays: it is reference, not a one-off.

### Correction Ledger

Every time you step in during a cycle - correcting Claude, or asking for something
different from what it produced - `/tk:document` records that as one row in a ledger. The
point is to stop fixing at the first sighting and start seeing which problems are
actually frequent. The lesson rule in this file already assumes counting ("the user
typed the same correction twice") while having no counter; this is the counter.

**Two-stage coding.** At capture time you write an **open code**: free text, your own
words, describing what went wrong. Later, `/tk:error-analysis` does the **axial coding**:
grouping those open codes into categories and ranking them by count. The split exists
because a category invented from one instance is a guess.

**What is recorded.** Only your own interventions. Review findings are deliberately not
logged: they already reach `LESSONS.md`, and a review writes a durable report every run,
so "have I seen this before?" is already answerable for findings and unanswerable for
corrections. This ledger instruments the half that has no instrument.

**Where the data lives.** `~/.claude/correction-ledger.jsonl`, per machine, outside every
repo, append-only. Each row carries the repo it came from, so repo-specific and
cross-repo questions are both a filter rather than a decision made at write time. The
mechanism ships to every install; the data never leaves the machine that wrote it.
Fix records and the filled-in fields of older rows sit beside it, in
`correction-fixes.jsonl` and `correction-backfill.jsonl`.

**Privacy.** Four fields hold near-verbatim fragments and are a private layer:
`produced`, `correction` and `trigger` (what was produced, what was wrong, and what had
been asked, each capped at 300 characters) and `rewrite` (your own wording of what you
wanted, when you wrote one, capped at 1,200). The rollup is built from an explicit
whitelist projection that cannot read them. The one read path back to them is
`/tk:error-analysis`'s evidence step, which shows a repo's rows only from inside that repo.
`/tk:error-analysis` never publishes and never sends anything to an external model. That is
a flat rule with no consent path.

**From a pattern to a fix.** `/tk:error-analysis` gives each category a home from how widely
it spreads: one repo means that project's own files; several repos mean your global
instructions file (`~/.claude/CLAUDE.md`), or the toolkit itself when most of its rows came
during a toolkit stage. You approve each fix, record it, and later rankings show the
category's rate per `/tk:document` cycle before and after it. Examples stay in the project
they came from: a global or toolkit fix is written in generic words, and a toolkit fix
leaves its repo only as a generic note you approve.

**Turning it off for a repo:** `touch .claude/.no-correction-log`. Nothing is captured at
all for that repo, rather than captured and redacted.

**If the ledger is empty**, `/tk:error-analysis` distinguishes "capture has never run here"
from "capture ran and found nothing". Capture fires at `/tk:document`, so nothing is
recorded where that stage has never run, or where cycles were closed through an older
document command that has no capture stage: a customized `document.md` kept from a
copy-install, or a global `~/.claude/commands/document.md` run by its bare name instead
of the toolkit's command.

### Design Rules and Profile

Design work follows `${CLAUDE_PLUGIN_ROOT}/skills/shared/design-rules.md`: a three-state rule (a repo that already has a design system keeps it; exploration inside one varies only layout, composition, motion, and copy; going further pages you), a load dial (none, improve, new), and six techniques adapted from Anshu Chimala's "How to turn your AI into a world-class designer": seed strings, ambitious briefs, a fresh-context design critic under the M15 bound, image and video generation behind your own keys, and a cut-and-polish pass. The toolkit adds a blind side-by-side judge that decides whether each round is kept, and an interaction pass for the behaviour a screenshot cannot show. `/tk:explore` runs the step when a feature has a look, `/tk:create-plan` records the direction, `/tk:execute` runs the design loop and hands the gaps it leaves open to `/tk:review` as must-check items, `/tk:document` records what was tried. Each repo's answers live in `DESIGN-PROFILE.md`, user-owned and seeded once by setup (the plugin copies `seed/DESIGN-PROFILE.md`; a copy-install copies the template in `${CLAUDE_PLUGIN_ROOT}/skills/shared/design-profile-template.md`). The toolkit's own artifact look is a design system in state exists: design work may vary its layout, composition, motion and copy, and a change to its colors, type, spacing or components goes through the divergence page.

### Skills

Skills live in `${CLAUDE_PLUGIN_ROOT}/skills/<name>/SKILL.md`. They auto-create slash commands (so users can type `/tk:review-code`, `/tk:learning-opportunity`, etc.) and are also agent-discoverable, meaning Claude can find and invoke them without the user typing a slash command. Shared reference files used by multiple skills live in `${CLAUDE_PLUGIN_ROOT}/skills/shared/`. The `project-context` skill is agent-only (`user-invocable: false`) - it provides project context to subagents and is not meant to be called directly by users.

**How shared content works:** Skill files use `` !`cat "${CLAUDE_PLUGIN_ROOT}/skills/shared/<file>"` `` to inline shared content at skill-load time. This is Claude Code's dynamic context injection syntax - the runtime executes the shell command and replaces it with the output before the skill content reaches the model. It does not require Bash in the skill's `allowed-tools`. Note: subagents do not auto-discover skills. Each `review-<kind>-finder` agent preloads its `review-<kind>-criteria` skill and the `dispatch-contract` skill through its `skills:` frontmatter, so `/tk:review` pastes nothing from a skill file into a dispatch.

### HTML Outputs

`${CLAUDE_PLUGIN_ROOT}/skills/shared/html-outputs.md` (a shared fragment inlined by every command that renders HTML) documents when and how toolkit commands produce HTML (Reader/Claude principle, default-on commands, Claude's judgement triggers, artifact locations, temporary folders), and `${CLAUDE_PLUGIN_ROOT}/skills/shared/html-viewing.md` how the page reaches the user. The seven helper-rendered types (review, document, explore, debate, audit report, plan view, audit static view) are rendered by `${CLAUDE_PLUGIN_ROOT}/scripts/render-html.js`, which injects a compact JSON payload plus the shared `${CLAUDE_PLUGIN_ROOT}/skills/shared/shells/tokens.css` into a prebuilt shell under `${CLAUDE_PLUGIN_ROOT}/skills/shared/shells/` and writes the file - timestamped for cycle-bound artifacts, or stable-named and overwritten (`--stable`, plus `--out-dir plans` for plan views) for identity-keyed views, whose identity outlives any one run. Some of those pair with a markdown twin and some do not: plan views do, while the standing review page and the standing cycle summary `artifacts/html/cycle.html` (rendered as `--shell document --name cycle`) have none. Two pages are written by hand rather than rendered through the helper: `/tk:playground` throwaways (`/tmp/`, interactive) and the `/tk:codebase-to-course` course, which opens locally and is not published. The playground reads the visual reference `${CLAUDE_PLUGIN_ROOT}/skills/shared/html-look.md` (typography, colors, severity badge hex values, copy-button pattern), which `tokens.css` mirrors; no rendered command inlines it. Cycle-bound HTML artifacts land in `artifacts/html/` (gitignored); plan views land in `plans/` (also gitignored). The private Claude-hosted page is the **primary** viewport and the local browser open is its fallback, used when the session cannot publish - exactly one viewport opens either way, and neither asks the user first: a private claude.ai page under the user's own account is not an outward send under M9. A publish-capable session renders with `--no-abs`, which strips this machine's absolute paths out of the page. Every publish is recorded in `artifacts/html/index.jsonl`, keyed to the repository rather than the working directory, and the record's URL is stamped onto line 1 of the local file (`--index-sync` regenerates every stamp from the index), so a past artifact can be reopened, an identity-keyed one updates its existing page instead of piling up duplicates, and a worktree shares the main copy's index. See the "Viewing the Artifact" section in `html-viewing.md`, which holds the whole decision.

The `/tk:audit-html` skill applies the same principle to the project's own markdown (see `html-own-files.md`). Report-only by default; opt-in static view generation.

### Command-Specific Rules

**When Running any /tk:review-* command or skill:**
- Output a written report using the format in the report rules (`${CLAUDE_PLUGIN_ROOT}/skills/shared/report-format.md`, which each review skill loads through the `report-rules` skill)
- Specialist reviewers never modify files themselves - their job is to report findings into the loop
- Nothing waits for human approval: after the M2 audit (preceded by dedup on an orchestrated `/tk:review`; a direct `/tk:review-*` run that fanned out sub-agents dedups their combined findings first, and a single-pass run has nothing to dedup), surviving findings flow into the auto-fix loop below, unless this run was started with "report only" (M10)
- Use the "Use this when / Don't use this when" guidance at the top of each command to pick the right one

**Auto-fix loop for review findings and debate Recommended Actions (mechanics in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-loop.md`):**
- After the M2 audit (receipts, skeptical pass, three-vote for Blocks - kills go to the log), survivors are auto-fixed, subject to the intent-reversal guard (M7) and the always-ask actions (M9). Every runner audits - M2's who-runs-it list covers the orchestrator, direct `/tk:review-*` runs, and the session processing debate Recommended Actions, with `/tk:peer-review`'s code-verifying evaluation as the stated exception
- Every fix is re-verified per M3 (which defines the mechanical-vs-judgment split and the countable "R3: FIXED" / "R3: NOT FIXED" verdict format) and M6 (sweep for other instances of the same claim) - a fix is not done until its check passes
- Failure handling follows M5: max 2 fix rounds, then revert to the last green checkpoint and page
- Anything new discovered while re-verifying follows M5's one-generation rule: fixed and re-verified once, then further discoveries land in the digest as open items

**When Running /tk:create-issue:**
- Ask the clarifying questions first, the project's own when `.claude/toolkit/issue-labels.md` sets them, and apply only the project's labels when it lists any
- Keep issues short, about 10-15 lines, so `/tk:explore` starts from the problem rather than a solution
- No implementation details - that's for /tk:explore and /tk:create-plan

</reference>

### Project Extensions

A project adds its own rules to the toolkit through nine files in `.claude/toolkit/`, a folder the project owns. Each is read when present and changes nothing when absent; setup seeds a README there and never touches the folder again (`/tk:upgrade` may offer the current seed's text for a README paragraph that is still an older seed's, C-15, and applies nothing without approval). On the plugin this is the only way to extend a stage, because the plugin's own files are read-only in a project.

| File | Read by | Carries |
|---|---|---|
| `review-kinds.md` | `/tk:review`, at detection | The project's own review kinds: rows in the detection table's three columns, the third naming an agent under `${CLAUDE_PLUGIN_ROOT}/agents/` |
| `plan-gate.md` | `/tk:create-plan`, before its requirements | A gate every plan must pass. Additive only: a line that loosens M1 to M17 or waives a toolkit requirement is void |
| `execute-gate.md` | `/tk:execute`, before its requirements | A gate every implementation step must pass. Additive only, the same way |
| `fix-rules.md` | every command and skill that runs the loop | Extra preconditions and always-ask actions. Additive only: a line that loosens M1 to M17 is void |
| `severity-anchors.md` | every reviewer | Severity weighting for the project's own kinds; the Universal Anchors still win |
| `do-not-report.md` | the security reviewers, right after the toolkit's own list | Finding categories that are noise in this project; an entry suppresses a category and never lowers a severity, and the Universal Anchors still win |
| `checks.json` | `/tk:execute`, at its full test step (a parallel checkpoint, the plan's Verify step, and every step of a plan with no check lines), through the checks runner | The project's checks as a JSON array of `{id, check, expect}`: `check` a read-only command the runner allows, `expect` one of `exit`, `match`, `noMatch`, `lines`; when the file exists it replaces the default test run, so it must name the project's test command, and a failed or refused check fails that run, apart from a `flaky` older check, which M17 carries as a `[check]` line, as it does a passing `slow` row |
| `generated.json` | `/tk:merge`, when it checks and lands a PR | The files the project rebuilds rather than merges, as a JSON array of `{paths, rebuild}`: the lost-work checks skip those paths, and a landing rebuilds them with `rebuild`, run as an ordinary command under the project's permission rules (`${CLAUDE_PLUGIN_ROOT}/skills/shared/merge-rules.md`) |
| `issue-labels.md` | `/tk:create-issue`, before it asks its questions | The project's questions and labels. The one prose file that replaces rather than adds, each list only when it has entries: its questions replace the command's list, its labels replace the toolkit's set, and then only labels it names are applied |

- A project kind is dispatched by the name in its row, with the same per-run prompt and through the same M2 audit as a toolkit kind. It runs on the auto-detect path only, always through its agent (never the under-50-lines inline path), and a row whose agent is not found is skipped with a digest line. A focused run that names a project kind says so in one line instead of reporting clean, and `/tk:review-full` says in its charter that project kinds are not in its fan-out. `/tk:upgrade` checks every row (C-12): three cells, an agent of the project's own, present, and without edit tools.
- A project agent can preload the plugin's skills by their scoped names in its `skills:` frontmatter (`tk:dispatch-contract`, `tk:review-code-criteria`, and so on; verified on Claude Code 2.1.278), so its body carries only what is specific to the project.
- When a file is absent, Claude Code shows the read as a note that the command printed nothing. Each read is labeled so that note reads as "this project adds none" (for `issue-labels.md`, "the toolkit's own questions and labels apply").
- The seeded rules file ends with a marker line that starts `<!-- Project section:`. Everything under it is the project's: C-7 stops comparing there and nothing rewrites it. A rules file seeded before this feature has no marker and nothing adds one, because a file that still matches the seed is current: the owner copies the seed's marker line to the end of the file.

### Subagent Strategy

<guidelines>

- **Parallelize independent plan steps** - announce what each parallel task will do, then proceed without waiting (matches the auto verdict for /tk:execute)

</guidelines>

### Model Modes

Each cycle picks how its helpers run. `/tk:explore` asks "Models: best, fit or cheap? [fit]", and `/tk:create-plan` writes the answer into the plan as its `**Models:**` line:

- **best** - the review helpers run on your session model; the map helper stays on Sonnet, the model it was tested on.
- **fit** (the default) - the review and map helpers run on the measured settings (review helpers on Opus, the map helper on Sonnet), never above your session model.
- **cheap** - the review and map helpers run on Sonnet: cheaper, but in the toolkit's planted-bug test the Sonnet review helpers missed a bug the Opus ones caught.

The judges (the audit, the fix check, the plan and design critics) and code-writing run on your session model in every mode. A `mode:best`, `mode:fit` or `mode:cheap` word on `/tk:review`, `/tk:review-full`, `/tk:index`, or a `/review-<kind>` skill that fans out (code, ux, copy, plan, commands) sets the mode for that one run; the single-pass kinds (security, deps, browser) dispatch no finder, so the word changes nothing there. A plan's mode lapses once its commits are pushed. Nothing runs above the model your session started on: a fit or cheap plan moves to a fresh Opus session only when yours runs above Opus, and on Opus or below "go" builds in the same session in every mode, unless the session already holds 200,000 tokens or more, when the build starts in a fresh session (`/clear`, then `/tk:execute` with the plan's file); `/tk:create-plan` gives the lines to type. When two or three modes come to the same thing for your session's model, `/tk:explore` says so or does not ask. The details are in `${CLAUDE_PLUGIN_ROOT}/skills/shared/model-routing.md`.

---

## Git Workflow

<guidelines>

### When to Branch
- New features that might break things
- Experimental changes you're not sure about
- When collaborating with others

### When to Work on Main
- Documentation updates
- Small fixes
- Cleanup work

### When to Commit
- After completing a logical unit of work
- After each green logical unit in the auto loop (M4) - these checkpoints are what make an auto-fix safe to undo one at a time
- Before switching to a different task
- When you want a checkpoint you can return to

### When to Push
- After commits you want to keep (backup)
- When you're done for the day
- Before asking for feedback
- In the auto loop, pushes happen automatically after the pre-push tripwire (M11): `node ${CLAUDE_PLUGIN_ROOT}/scripts/pre-push-check.js <remote> <branch-or-tag>` scans every commit that destination does not have yet for secrets, never-push files, and settings changes, and the push then goes to exactly that destination. A hit blocks the push and pages you; if the script is absent, M11's prose fallback runs instead. A push you type yourself in a terminal is not checked. One pattern has a known limit: the netrc-record check skips markdown files, where sign-in documentation lives, so a real record pasted into a `.md` file is not caught (a file named `.netrc` or `_netrc` still is).

### Commit Messages
- Start with a verb: "Add", "Fix", "Update", "Remove", "Refactor"
- Keep the first line under 50 characters
- Describe what changed, not how

**Examples:**
- `Add git workflow guidance to CLAUDE.md`
- `Remove Next.js web app (out of scope for v1)`
- `Fix broken reference in ask-gpt command`

**Simple rule:** For solo learning projects, working on main is fine. Branch when you want to experiment safely.

### Worktree Workflow

When running multiple Claude Code sessions in parallel (via Cursor windows or Remote Control spawn mode), each session should use its own Git worktree. This prevents branch conflicts between sessions.

- **Setup:** Use `--spawn=worktree` when starting Claude Code, or set it in `/config`
- **Branch naming:** When an issue is identified, rename the worktree branch to `worktree-<issue-number>-<short-label>` (e.g., `worktree-58-branch-conflicts`)
- **How it works:** `/tk:explore` auto-renames the branch when an issue comes up. `/tk:create-plan` does the same as a fallback if `/tk:explore` was skipped.
- **Cleanup:** `/tk:document` handles end-of-session cleanup - creates a PR, then offers to delete the worktree folder. The branch stays alive until the PR is merged.
- **Landing:** `/tk:merge <PR numbers>` lands finished PRs in the order you give. `/tk:worktree` and the rename steps record each branch's cut point, the commit it was cut from, and every check keys on it. The PR body carries the cycle's decisions, its changelog block and the cut, and the landing commit repeats them, so they outlive the branch, the worktree and a squash. A landing made another way is checked the next time `/tk:merge` runs, within the limits the merge rules name: a squash needs its PR's `Cut from:` line, and a button rebase or a GitLab button squash is not checked.
- **Key concept:** A worktree is just a folder on disk. Deleting it does not delete the branch or PR. You can always re-create a worktree from the same branch if you need to make fixes.

</guidelines>

---

## Self-Service

<guidelines>

If Claude can do it, Claude should do it. Do not ask the user to run commands that you are capable of running yourself. Act first, report what you did. (This covers running commands and checks; file edits follow the auto loop in rule 1 above (Auto by default), with the always-ask actions per M9 as the exception.)

### Do it yourself
- **Dev servers** - start the server in the background and report the localhost URL. The user should never have to start a server.
- **Tests and builds** - run `npm test` through the checks script (`node ${CLAUDE_PLUGIN_ROOT}/scripts/run-checks.js`, which saves the log without a redirect; a failure is read with `grep -nE 'FAIL|not ok'` over that file, never whole), and `npm run build` or the project's equivalent directly, its exit code the verdict (M16). Report pass/fail.
- **Installing dependencies** - if a package is missing, run `npm install <package>` rather than telling the user to do it. It asks for approval once: the baseline allows only a plain `npm install`, because installing a new package can run that package's own install scripts.
- **Service status** - before asking "is the server running?", run `curl -s -o /dev/null -w '%{http_code}' http://localhost:<port>/` yourself: any three-digit code but `000` means the server answered (M16).
- **Linting and formatting** - run the linter after changes. Fix what you can, report what you can't.

### Leave to the user
- **Screenshots Claude cannot take itself** - Browser QA and the design loop take their own through `browse.js`; anything else on screen is the user's to capture and judge.
- **Judgment calls** - anything that requires the user's opinion, approval, or decision.
- **Destructive actions** - deleting data, force-pushing, or anything hard to reverse still needs confirmation.

### Check at the source
A claim with a checkable source (a link, a file, a command, a version, earlier work) is checked there before it is stated; one that cannot be checked says it comes from memory. It takes six shapes:
- **Steps for the user's own setup** - a menu path, a command, a shortcut or an update step is confirmed to exist in the tool and version the user runs before it is given.
- **The user's own state** - what is installed, what was sent, whether a connector is live, what an earlier issue or plan settled: look it up rather than assume it, and never ask the user what the repo already answers.
- **A source the work names** - a link in the message, the code a change touches, the fixes a past release made: open it before building on a description of it.
- **What a rule covers** - read the rule's file before saying what it enforces.
- **An outcome** - when a command can show it, run it (M16).
- **A recommendation's premise** - before proposing a fix, a follow-up issue, a new test or a setting, check that the problem is real and does harm, that it is still open and earlier work has not already fixed it, that nothing already on hand answers it, and that the proposal would change the result. Say what was checked, or that it could not be.

### The rule of thumb
Ask yourself: "Can I run this command and interpret the result?" If yes, just do it. If you need the user's eyes or opinion, then ask.

</guidelines>

---

## Versions and Updates

<reference>

**Where the plugin comes from.** Users receive the plugin from a release tag, not from main: the marketplace pins `tk` to the tag `v<version>`, so a change merged to main reaches no one until it is released.

**The version guard.** Setup and `/tk:upgrade` record in `.claude/.toolkit-state.json` the toolkit version the project was last set up or audited at. At the start of every session the plugin compares that version with its own, and when they differ Claude relays a notice in plain words:

- **The plugin is newer than the project.** Run `/tk:upgrade`, so the project's own files are checked against the newer conventions. Nothing is blocked in the meantime.
- **The plugin is older than the project** (for example, a collaborator already upgraded it). Every push from this project is blocked by the pre-push check until the plugin is updated with the steps under "Updating the plugin" below. The block exists because an older plugin scans outgoing commits with older checks than the project was set up or audited with.

A separate notice says when the old copy-install still sits beside the plugin: every command then exists twice, with and without the `tk:` prefix, and it is easy to run the stale copy. `/tk:setup` migrates it.

### Updating the plugin

From a terminal:

```bash
claude plugin marketplace update llm-peer-review
claude plugin update tk@llm-peer-review
```

Then restart Claude Code and run `/tk:upgrade` in each project. The first line fetches the marketplace's catalog, which names the newest release: `claude plugin update` on its own does not fetch a GitHub marketplace, so it would not see a new release. For a plugin installed for one project only, run the second line as `claude plugin update tk@llm-peer-review --scope project` from that project. Inside a session, `/plugin marketplace update llm-peer-review` and then `/plugin update tk@llm-peer-review` do the same.

### Automatic updates

Off unless you turn them on: Claude Code leaves automatic updates off for third-party marketplaces such as this one, and setup never changes that. To turn them on, run `/plugin`, open **Marketplaces**, choose `llm-peer-review`, and select **Enable auto-update**. Claude Code then checks for a new release in the background after a session starts, and the new version loads after `/reload-plugins` or at the next launch; run `/tk:upgrade` in each project once it has. Setting the `DISABLE_AUTOUPDATER` environment variable turns every automatic update off. Turn automatic updates off before going back to an earlier release, so nothing moves you forward again unasked.

### Going back to an earlier release

1. In each project that uses the toolkit, while the newer release is still installed, lower the version the project records to the release you are going back to (here 7.1.0), then commit `.claude/.toolkit-state.json`:

   ```bash
   node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/upgrade-audit.js --rollback-to 7.1.0
   ```

   An older release's pre-push check blocks every push from a project that records a newer version, and this command is the one way to lower the record. It prints each value it changed.
2. Replace the plugin with the older release, with the marketplace pinned to that release's tag. Run these lines from a folder that is not a project, such as your home folder: run inside a project, the uninstall and the marketplace removal also delete the toolkit's marketplace and plugin entries from that project's `.claude/settings.json`.

   ```bash
   claude plugin uninstall tk@llm-peer-review --keep-data
   claude plugin marketplace remove llm-peer-review
   claude plugin marketplace add mayankmankhand/llm-peer-review@v7.1.0
   claude plugin install tk@llm-peer-review
   ```

   Then restart Claude Code. Uninstall with `--keep-data` first: removing the marketplace while the plugin is still installed also deletes the plugin's data folder. For a plugin installed for one project only, add `--scope project` to the uninstall and install lines and run them from that project, then put its settings back with `git checkout -- .claude/settings.json`.
3. If you reinstalled before step 1, the older release's push check blocks and names both versions. In each project, open `.claude/.toolkit-state.json`, set each of `version`, `previousVersion` and `auditedVersion` that is above the older release to that release (`7.1.0`), and commit the file.

To return to the newest release, run step 2 with `claude plugin marketplace add mayankmankhand/llm-peer-review` (no tag) in its third line, restart Claude Code, and run `/tk:upgrade` in each project.

### Cloning a project that uses the toolkit

A clone carries the project's `.claude/settings.json`, which names the toolkit's marketplace and switches the plugin on, but not the plugin itself and not your local permissions. On a machine that has not installed the toolkit:

```bash
claude plugin marketplace add mayankmankhand/llm-peer-review
claude plugin install tk@llm-peer-review
```

Then restart Claude Code, open the project, and run `/tk:setup`: it writes the permission rows, which live in `.claude/settings.local.json` and are never committed. Opening the project in Claude Code and trusting the folder adds the marketplace from the project's settings too, and Claude Code then shows the same install command.

</reference>

---

## Permissions

<reference>

`/tk:setup` merges a fixed baseline into the project's `.claude/settings.local.json`: every allow row in the table below, exactly as written there, plus `additionalDirectories: ["/tmp"]`. It adds a row only when no permissions list in the file holds it (allow, ask or deny, with `Bash(x:*)` and `Bash(x *)` counting as one row) and it has not offered that row in this working copy before, sets no `defaultMode`, and writes no row for a script in the project's own `${CLAUDE_PLUGIN_ROOT}/scripts/`: the `node .claude/scripts/...` rows a copy-install needed are dead under the plugin, and setup removes the ones whose script the project no longer has, plus a few old toolkit rows. It does write rows for the plugin's own scripts (in the table below), because a command's `allowed-tools` grant ends when you send your next message and a stage the loop starts for you gets none. It also merges the baseline's ask rows into the file's ask list the same way.

**What setup and `/tk:upgrade` change.** Setup backs up `settings.local.json` and `settings.json` before it changes either (its report names the backup folder and the command that undoes the run), names every row it adds and removes, and stops without writing anything when a settings file does not parse. The rows it has offered are listed in the working copy's git directory (`git rev-parse --git-path tk-offered-rows.json`), where git never commits them: a row you delete is not added back in this working copy, and a fresh clone is offered every row again, as is a project whose `settings.local.json` is missing. `/tk:upgrade` removes, through its audit, the retired toolkit rows the plugin lists, among them the broad `git config` row the toolkit narrowed (the broad `npm install *` row is never retired, because a project may add packages with it, and since it is a seed ask row a project that lost it is offered it back), and reports baseline rows the file lacks unless the offered-rows list names them.

A project has two settings files. `.claude/settings.json` is committed and shared: setup merges in only the marketplace pointer and the enabled plugin, which is what makes a collaborator's Claude Code offer the install. `.claude/settings.local.json` is yours and never pushed: your real permissions live there, and setup only adds the missing baseline rows.

The baseline carries the five `glab` rows the toolkit's own host commands run, the GitLab twins of its `gh issue create`, `gh issue view`, `gh pr create`, `gh pr list` and `gh pr view` rows, so a GitLab repo needs no extra row for them and a GitHub-hosted project simply never runs them. For other GitLab work, add the ones you use to your own `settings.local.json`, for example `Bash(glab auth status *)`, `Bash(glab issue close *)`, `Bash(glab issue list *)`, and `Bash(glab issue reopen *)`. Which CLI a command reaches for is decided at runtime from the git remote - see `${CLAUDE_PLUGIN_ROOT}/skills/shared/host-cli.md`.

Host detection runs on three exact rows and nothing broader: it reads `git config --get remote.origin.url`, and when the remote names neither github.com nor gitlab.com it falls back to `command -v gh` and `command -v glab`, each a call of its own. `git remote get-url origin` returns the same string but would need a new entry, and reading `.git/config` as a file breaks inside a worktree, where `.git` is a file rather than a directory.

| Permission | Why it's here |
|---|---|
| `Bash(git init *)`, `Bash(git add *)`, `Bash(git rm *)`, `Bash(git commit *)` | Initializing repos, staging files, committing work |
| `Bash(git push *)`, `Bash(git pull *)`, `Bash(git fetch *)` | Syncing with remote repositories. A force push, a mirror push, and a delete push still ask: see the ask rows below the table |
| `Bash(git branch *)`, `Bash(git checkout *)`, `Bash(git merge *)`, `Bash(git revert *)`, `Bash(git stash *)` | Branch management, merging (`/tk:merge` brings a branch up to date with main and lands it on this machine), undoing a design round that lost its comparison (M15), and stashing work in progress |
| `Bash(git status *)`, `Bash(git log *)`, `Bash(git diff *)`, `Bash(git show *)` | Inspecting repo state and history |
| `Bash(command -v gh)`, `Bash(command -v glab)` | Host detection's fallback when the remote names neither github.com nor gitlab.com: which of the two CLIs is installed. Exact rows, so nothing else that starts with `command` is allowed |
| `Bash(git config --get remote.origin.url)`, `Bash(git remote add *)`, `Bash(git remote set-url *)` | Host detection and remote URLs. `git config --get remote.origin.url` is how commands detect whether this repo is on GitHub or GitLab, and it is the only `git config` call the toolkit makes, so the row allows exactly that read: any other `git config` command, one that changes a setting included, asks first |
| `Bash(git check-ignore *)` | Verifying .gitignore rules before committing |
| `Bash(git worktree *)` | Creating, listing, and removing worktrees for parallel sessions |
| `Bash(git rev-parse *)`, `Bash(git rev-list *)` | Worktree detection, repo path queries, commit-range checks |
| `Bash(gh repo create *)`, `Bash(gh repo view *)`, `Bash(gh repo edit *)`, `Bash(gh repo clone *)` | Repository scaffolding, viewing, cloning, and settings |
| `Bash(gh auth status *)` | GitHub authentication status check |
| `Bash(gh issue create *)`, `Bash(gh issue view *)`, `Bash(gh issue close *)`, `Bash(gh issue list *)`, `Bash(gh issue reopen *)` | `/tk:create-issue`, the cycle issue `/tk:upgrade` opens, and issue management (GitHub) |
| `Bash(gh label list *)`, `Bash(gh label create *)` | Managing GitHub labels |
| `Bash(gh pr create *)`, `Bash(gh pr view *)`, `Bash(gh pr diff *)`, `Bash(gh pr list *)` | Pull request workflows (GitHub). `/tk:document` calls `gh pr list` for the cycle window and the PR link, so it needs its own entry, and `/tk:merge` reads each PR it lands with `gh pr view` |
| `Bash(gh api *)`, `Bash(gh release list *)` | GitHub API calls and release checks. `/tk:review-deps` uses `gh api` on every host by design: it queries the GitHub repos of npm dependencies, not this project's host |
| `Bash(glab issue create *)`, `Bash(glab issue view *)`, `Bash(glab mr create *)`, `Bash(glab mr list *)`, `Bash(glab mr view *)` | The same host commands on a GitLab repo: `/tk:create-issue` and the cycle issue `/tk:upgrade` opens, reading an issue, `/tk:document`'s merge request and its link, and `/tk:merge` reading each merge request it lands |
| `Bash(npm install)`, `Bash(npm uninstall *)` | A plain `npm install` of the project's own dependencies, and removing a package. Any other install, the one `/tk:worktree` runs inside a new worktree included, asks once, because an install can run a package's own install scripts and a wildcard row would also allow added package names |
| `Bash(npm audit *)`, `Bash(npm outdated *)` | Dependency security and freshness checks (used by `/tk:review-deps`) |
| `Read`, `Edit`, `Write`, `Glob`, `Grep` | The built-in file tools setup allows. These are real allow rows: `Edit` and `Write` approve file edits inside the project without a prompt |
| `WebFetch(domain:github.com)`, `WebFetch(domain:raw.githubusercontent.com)`, `WebSearch` | Fetching GitHub content and web search |
| `Bash(cp *)` | Copying files (e.g. `.env.local` and `CODEBASE_MAP.md` into worktrees) |
| `Bash(ls *)`, `Bash(diff *)`, `Bash(echo *)`, `Bash(mkdir *)`, `Bash(cat *)` | Reading directories, comparing files, writing output, creating folders |
| `Bash(mktemp -d /tmp/*)` | Per-run temp folders under `/tmp` (render payloads, browser actions, media prompts, playground pages, and the issue and PR body file on both hosts), so two sessions never share a file. Each plugin command or skill that calls it also carries this rule in its own `allowed-tools`, so it works before `/tk:setup` has run |
| `Bash(bash <tk-plugin-cache>/*/scripts/open-artifact.sh *)`, `Bash(bash <tk-plugin-cache>/*/scripts/open-artifact.sh)`, `Bash(cat * \| node <tk-plugin-cache>/*/scripts/browse.js *)`, `Bash(echo * \| node <tk-plugin-cache>/*/scripts/browse.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/ask-gemini.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/ask-gemini.js)`, `Bash(node <tk-plugin-cache>/*/scripts/ask-gpt.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/ask-gpt.js)`, `Bash(node <tk-plugin-cache>/*/scripts/browse.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/browse.js)`, `Bash(node <tk-plugin-cache>/*/scripts/correction-ledger.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/correction-ledger.js)`, `Bash(node <tk-plugin-cache>/*/scripts/doc-check.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/doc-check.js)`, `Bash(node <tk-plugin-cache>/*/scripts/gen-media.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/gen-media.js)`, `Bash(node <tk-plugin-cache>/*/scripts/generate-index.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/generate-index.js)`, `Bash(node <tk-plugin-cache>/*/scripts/merge-check.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/merge-check.js)`, `Bash(node <tk-plugin-cache>/*/scripts/merge-findings.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/merge-findings.js)`, `Bash(node <tk-plugin-cache>/*/scripts/pre-push-check.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/pre-push-check.js)`, `Bash(node <tk-plugin-cache>/*/scripts/render-html.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/render-html.js)`, `Bash(node <tk-plugin-cache>/*/scripts/run-checks.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/run-checks.js)`, `Bash(node <tk-plugin-cache>/*/scripts/session-init.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/session-init.js)`, `Bash(node <tk-plugin-cache>/*/scripts/setup-project.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/setup-project.js)`, `Bash(node <tk-plugin-cache>/*/scripts/upgrade-audit.js *)`, `Bash(node <tk-plugin-cache>/*/scripts/upgrade-audit.js)` | The toolkit's own scripts at the path a plugin command types: the plugin's versioned cache folder. Setup writes `<tk-plugin-cache>` as this machine's own folder (for example `/home/you/.claude/plugins/cache/llm-peer-review/tk`), and the `*` after it stands for any version, so an update needs no new row. The full folder in front keeps a row from matching a command that only ends in that path, such as inline code placed before it. Setup leaves these rows out when the plugin does not run from the cache (a `--plugin-dir` build). Without them a script run after you answer one of a command's questions, or in a stage the loop starts for you, stops for approval. Each script has a row with and without arguments; the two `browse.js` pipe rows feed it a JSON action list |
| `Bash(bash ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/open-artifact.sh *)`, `Bash(bash ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/open-artifact.sh)`, `Bash(cat * \| node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/browse.js *)`, `Bash(echo * \| node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/browse.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/ask-gemini.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/ask-gemini.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/ask-gpt.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/ask-gpt.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/browse.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/browse.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/correction-ledger.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/correction-ledger.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/doc-check.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/doc-check.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/gen-media.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/gen-media.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/generate-index.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/generate-index.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/merge-check.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/merge-check.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/merge-findings.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/merge-findings.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/render-html.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/render-html.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/run-checks.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/run-checks.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/session-init.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/session-init.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/setup-project.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/setup-project.js)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/upgrade-audit.js *)`, `Bash(node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/upgrade-audit.js)` | The same scripts at the stable path `~/.claude/plugins/data/tk-llm-peer-review/current/`, which a request made outside a command types, for example the push check that runs before "push this" (M11) |
| `Skill(tk:explore)`, `Skill(tk:explore:*)`, `Skill(tk:create-plan)`, `Skill(tk:create-plan:*)`, `Skill(tk:execute)`, `Skill(tk:execute:*)`, `Skill(tk:review)`, `Skill(tk:review:*)`, `Skill(tk:document)`, `Skill(tk:document:*)` | The workflow stages, which hand off to each other through the Skill tool (M14) without a prompt |
| `Skill(tk:index)`, `Skill(tk:index:*)`, `Skill(tk:upgrade)`, `Skill(tk:upgrade:*)` | Stages invoked by another stage: `/tk:explore` generates a missing map with `/tk:index`, `/tk:merge` runs `/tk:index` on your yes after a landing, and `/tk:setup` chains into `/tk:upgrade` after a migration |
| `Skill(tk:project-context)`, `Skill(tk:project-context:*)`, `Skill(tk:design-rules)`, `Skill(tk:design-rules:*)`, `Skill(tk:html-viewing)`, `Skill(tk:html-viewing:*)`, `Skill(tk:loop-rules)`, `Skill(tk:loop-rules:*)`, `Skill(tk:report-rules)`, `Skill(tk:report-rules:*)`, `Skill(tk:review-page)`, `Skill(tk:review-page:*)`, `Skill(tk:writing)`, `Skill(tk:writing:*)`, `Skill(claude-api)`, `Skill(claude-api:*)` | Skills loaded by name mid-run: project context for review dispatches, the design rules when `/tk:explore` or `/tk:execute` runs its design step, the viewing rules when `/tk:explore` or `/tk:audit-html` renders a page, the loop rules and the report rules when a review reaches its dispatch phase (a direct-run skill its audit, `/tk:upgrade` its procedure), the review page rules when a review's HTML gate fires, the writing guide before Claude drafts something a person will read, and Claude Code's own `claude-api` skill, which `/tk:upgrade` runs for its prompt audit |
| `Skill(tk:review-commands)`, `Skill(tk:review-commands:*)`, `Skill(tk:review-copy)`, `Skill(tk:review-copy:*)`, `Skill(tk:playground)`, `Skill(tk:playground:*)`, `Skill(tk:audit-html)`, `Skill(tk:audit-html:*)` | Skills Claude may invoke on its own judgment: two review lenses, the playground (`/tk:explore` dispatches it for prototypes and option comparisons), and the HTML audit |

**Ask rows: `Bash(git push *--force*)`, `Bash(git push -f*)`, `Bash(git push * -f*)`, `Bash(git push -uf*)`, `Bash(git push * -uf*)`, `Bash(git push * +*)`.** They sit under `permissions.ask`, beside the allow list, and Claude Code asks before a matching command even though `Bash(git push *)` allows it, so every force push asks: `--force`, `-f`, `--force-with-lease`, `--force-if-includes`, `-uf`, and a `+` refspec such as `origin +main`, before or after the other arguments. A normal push, `-u`, `--follow-tags`, a tag, or a branch whose name holds `-f` or `+` does not ask. A `-f` inside another short-flag cluster (`-vf`, `-qf`) is not matched; M9 still asks before any force push.

**Seven more ask rows cover pushes that delete: `Bash(git push *--mirror*)`, `Bash(git push *--delete*)`, `Bash(git push -d*)`, `Bash(git push * -d*)`, `Bash(git push *--m*)`, `Bash(git push *--de*)`, `Bash(git push *--pru*)`**. A mirror push force-updates every remote ref and deletes the remote branches this clone lacks; `--delete` and `-d` remove a remote branch, in either argument position; `--prune` removes every remote branch this clone lacks. Git accepts any unambiguous prefix of a long option, so the last three rows cover each spelling git 2.43 accepts (`--m` to `--mirror`, `--de` to `--delete`, `--pru` to `--prune`; `--d`, `--p` and `--pr` are rejected as ambiguous), and the two full-word rows stay because setup never removes a seeded row. Each row was measured in a default-mode session: those forms ask, while a normal push, `-u`, `--dry-run`, `--progress`, `--porcelain`, a tag, a path or URL remote, and a branch whose name holds `-d` (`fix-d-flag`) do not. A ref name holding `--m`, `--de` or `--pru` asks needlessly, and a later git option starting that way would ask too, which is the safe side. Two known limits, both still covered by M9 (whose force-push clause names mirror pushes and remote branch deletes) and by nothing at the harness level: a deletion refspec (`git push origin :branch`) has no row, because a rule ending in `:*` is read as the older prefix spelling and never matches; and `git -C <dir> push ...` is not seen by any `git push` row, so it asks only while no allow row covers `git -C`. One more row closes the way round these: `Bash(git remote add *--mi*)`. `git remote add --mirror=push` (allowed by `git remote add *`) sets `remote.<name>.mirror`, after which a plain `git push <name>` is a mirror push with no `--mirror` token for the rows above to see. `--mi` is the shortest prefix git accepts (`--m` is ambiguous with `--master`), and `git remote set-url` cannot set the flag. Measured the same way: `--mirror=push` and `--mi` ask; an ordinary remote add, `-f`, and a URL holding the word mirror do not.

**One more ask row: `Bash(npm install *)`.** Installing a named package asks; the bare `npm install` that reads the lockfile stays allowed. The seed narrowed the broad row in 7.1.0, and a 7.3.0 upgrade removed it from projects that still had it before 7.3.1 took it off the retired list. As an ask row it comes back to a project that lost it (C-9 reports it as a missing ask row and re-running `/tk:setup` merges it) without widening what runs unasked, and a project that holds it in allow is left alone.

**Two ask rows for merges on the host: `Bash(gh pr merge *)` and `Bash(glab mr merge *)`.** A merge on the host leaves your machine, so `/tk:merge` asks you before it runs one (M9), and these rows make Claude Code ask as well, even when a broader row of yours, such as `Bash(gh pr *)`, would allow it. A landing on this machine (`git merge`) leaves nothing and does not ask.

**Not in the baseline: `cd`.** If your workflow needs it, add `"Bash(cd *)"` to your project's `.claude/settings.local.json`. Be aware: this allows directory changes anywhere on your machine, which broadens what subsequent commands can access.

**`additionalDirectories: ["/tmp"]`** sits under `permissions` beside the `allow` list, not as an allow row: it lets Claude read and write `/tmp`, where the debate transcripts and the per-run temp folders live.

**Default permission mode has limits.** A plugin command's `allowed-tools` grant lasts only until you send your next message, and a stage the loop starts for you ("go" into `/tk:execute`, then `/tk:review` and `/tk:document`, or `/tk:setup` into `/tk:upgrade`) gets no grant of its own. The plugin script rows in the table above cover both, so a project whose `settings.local.json` lacks them (set up before 7.3.1, or a row you deleted) still stops for approval there: re-run `/tk:setup`, or let `/tk:upgrade` report the missing rows. Saving a review receipt's output to a file uses a redirect, which default mode always asks about, and so do a few of the checks `/tk:upgrade`'s receipts run (`node -e`, `awk`, `find`). Approve those prompts when they come.

**API keys are never a permission row.** `/tk:ask-gpt`, `/tk:ask-gemini`, and `gen-media.js` look up each key in this order, first value wins: a real environment variable, then the project's own `.env.local` (searched from the working folder up to the git root), then `~/.claude/plugins/.env.local`, one file for every project on the machine. Only the toolkit's own key and model variables are read from those files, and Claude never reads them; `API-KEYS.md` in the toolkit repository has the details.

</reference>

---

## Remember

<rules>

- I'm learning - explain what you do
- The loop runs auto by default; say "report only" on any run you start to get report-first behavior for that run (M10); for the review that chains from `/tk:execute`, say "no chaining" at plan approval and type `/tk:review <start>..HEAD report only` yourself, with the plan's `Start commit`
- Stages chain automatically (M14); say "no chaining" on any run to stop after that stage. Different knob from "report only": one governs whether the next stage fires, the other whether findings are auto-fixed
- Ask if unsure
- After non-trivial corrections, update the learning log: a one-liner in `LESSONS.md` plus the full write-up in `LESSONS-detail.md`. Capture a lesson when Claude makes the same mistake a second time, when a review catches something Claude should have known, or when you type the same correction you typed before.

</rules>
