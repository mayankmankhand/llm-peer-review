# Toolkit Reference

<!-- Toolkit version: 8.0.25 | Managed by LLM Peer Review. Do not edit - changes will be overwritten on update. -->

The long manual: workflow, command table, plans, map, lessons, ledger, design, HTML outputs, command-specific rules, subagent strategy, git and worktree conventions, self-service, versions and updates, permissions. This is the copy for Codex, Antigravity and Gemini CLI, at `.agents/tk/skills/shared/toolkit-reference.md`, read on demand; the short always-on rules are in `AGENTS.md`, which points here. It was written for Claude Code: `AGENTS.md` says how to read its terms, and its sections on versions and permissions apply to Claude Code only.

## How We Work Together

### Rules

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

The full loop mechanics live in `.agents/tk/skills/shared/hitl-loop.md` and `.agents/tk/skills/shared/hitl-stages.md` (rules M1 to M17); the rationale and per-stage verdicts live in [HITL-MAP.md](https://github.com/mayankmankhand/llm-peer-review/blob/main/docs/HITL-MAP.md) in the toolkit repo.

### Our Workflow

<procedure>

We follow this flow for features. You type the steps marked **(you)**; the rest chain automatically per M14, and "no chaining" on any run stops after that stage:
0. `/worktree` - **(you, optional)** Create an isolated worktree for parallel work
1. `/explore` - **(you)** Understand the problem, ask clarifying questions
2. `/create-plan` - *chains from `/explore` once the conversation converges* - Create a step-by-step plan with status tracking, then stop for approval
3. `/execute` - **(you: approve the plan)** Build it, updating the plan as we go
4. `/review` - *chains from `/execute` on a clean finish* - it finds issues, dedups them, audits them (M2), auto-fixes the survivors, re-verifies, and exits each finding as page, digest, or log - see command table below. Use a specific `/review-*` command instead when you know which lens you need
5. `/document` - *chains from `/review` once the loop settles* - Update documentation; from a worktree it opens the PR, or, where the repo lands locally, saves the PR text for `/merge`
6. `/merge` - **(you, for worktree PRs)** Land finished PRs on main in the order you name, each checked for lost work and contradicting decisions before it lands

**Not steps in the chain.** `/ask-gpt`, `/ask-gemini`, `/peer-review`, and `/merge` are human-triggered and never chained into (M14): which PR lands first is your call. Because `/review` hands off to `/document` directly, there is no pause between them in which to type one. To get that window, drive the two stages yourself: say "no chaining" when you approve the plan (`/execute` then runs and stops), type `/review no chaining` (the review runs and stops), run the debate, then type `/document`. Their Recommended Actions are auto-processed through the same loop once you do.

The lessons captured at `/document` are read back at the start of the next `/explore`, `/create-plan`, `/execute`, and `/pair-debug` - that feedback loop is what keeps the toolkit from repeating mistakes.

</procedure>

---

## Slash Commands

<reference>

| Command | Purpose |
|---------|---------|
| `/explore` | Understand the problem, ask clarifying questions before implementation |
| `/create-plan` | Create a step-by-step implementation plan with status tracking |
| `/execute` | Build the feature, updating the plan as you go |
| `/review` | Run the right reviews automatically, combine findings into one report. Typed with no range, it starts from the newest plan's start commit while any commit after it is unpushed, else from your newest unpushed commits, and its first line says which and why |
| `/review-code` | Review code - the specialist reports findings into the auto loop (skill - also invoked by /review) |
| `/review-security` | Application security review of a code change - injection, secrets, XSS, path traversal, SSRF, weak crypto (skill - also invoked by /review on every code change) |
| `/review-commands` | Review slash command prompts for quality and consistency (skill - also invoked by /review) |
| `/review-plan` | Check if implementation matches the plan (skill - also invoked by /review) |
| `/review-ux` | Evaluate UX quality from code and markup (skill - also invoked by /review) |
| `/review-browser` | QA a running web app via headless browser - screenshots, interactions, diagnostics (skill - also invoked by /review) |
| `/review-full` | Pre-release cross-domain check with go/no-go recommendation (skill - also invoked by /review) |
| `/review-deps` | Dependency and supply chain security review (skill - also invoked by /review) |
| `/review-copy` | Review copy clarity and reader orientation (skill - also invoked by /review) |
| `/security-audit` | Deep on-demand whole-repo security audit - entry points, authorization, crypto inventory, secret-history scan (skill - run deliberately, not part of /review) |
| `/peer-review` | Evaluate feedback from other AI models |
| `/document` | Update documentation after changes |
| `/create-issue` | Create issues on GitHub or GitLab (ask questions first, keep short) |
| `/ask-gpt` | AI peer review with ChatGPT debate (up to 3 rounds) |
| `/ask-gemini` | AI peer review with Gemini debate (up to 3 rounds) |
| `/pair-debug` | Focused debugging partner - investigate before fixing |
| `/learning-opportunity` | Pause to learn a concept at 3 levels of depth (skill - runs when you ask) |
| `/codebase-to-course` | Turn any codebase into a visual learning guide |
| `/playground` | Generate throwaway interactive HTML for in-the-loop decisions: compare options, drag-to-reorder, toggle variants, tune sliders (skill - Claude can dispatch proactively, e.g. from /explore vision mode) |
| `/writing` | The clear-writing guide for anything a person will read (a skill: Claude opens it before drafting, and your project's own writing rules win) |
| `/audit-html` | Scan your project's own markdown for files that would benefit from an HTML view. Report-only by default; opt-in static view generation (skill). |
| `/worktree` | Create an isolated parallel session in a new worktree |
| `/merge` | Land finished worktree PRs on main, one at a time, in the order you give: update each branch from main, fix the conflicts, then land only when the tests pass, no line of other work or of the PR itself is lost, and no decision contradicts one that landed after its cut (human-triggered, never chained into) |
| `/index` | (Re)generate `CODEBASE_MAP.md` - a semantic map of module purposes, conventions, and gotchas. Read by `/explore`, `/create-plan`, `/pair-debug`. |

### Plans

Plans are saved in `plans/` at the project root as `PLAN-*.md` files. They are gitignored (local working docs). `/create-plan` creates them, `/execute` updates them, and `/review-plan` reviews against them.

### Codebase Map

`CODEBASE_MAP.md` is an auto-generated semantic map (module purposes, entry points, conventions, gotchas, navigation guide). It is produced by `/index`, which orchestrates parallel Claude subagents over the codebase. `/explore`, `/create-plan`, and `/pair-debug` read it at session start to save tokens. They regenerate it on their own when it is missing or 10 or more commits behind, `/merge` offers a refresh after a landing, and `/document` never touches it (M12). The file is gitignored (per-user, per-machine) and should not be edited manually - always use `/index`.

### Lessons

`LESSONS.md` is the user-owned learning log, split in two: `LESSONS.md` is a short index (one line per lesson) and `LESSONS-detail.md` holds the full write-ups. `/explore`, `/create-plan`, `/execute`, and `/pair-debug` read the index at session start (`/explore`, `/create-plan`, and `/pair-debug` read it at the same point they read `CODEBASE_MAP.md`; `/execute` reads it too, though it does not read the map); when a one-line lesson is relevant, they open the matching entry in `LESSONS-detail.md` on demand. Over the index's 44,000-byte cap, the startup read covers only the last 44,000 bytes of the file and names the lines it skipped; a stage skips the read when the text is still visible earlier in its conversation, and reads again after the conversation is compacted. This closes the loop: lessons captured at `/document` time are read back into future work instead of sitting unused. Backward compatible: if `LESSONS-detail.md` is absent, `LESSONS.md` is the older flat format and is read whole up to the same cap (over it, only its last 44,000 bytes, like any index); `/document` creates the detail file from the seed before it writes the next lesson. the plugin's upgrade command in Claude Code reports an index bullet that runs beyond one sentence while the detail file is absent, a lesson the copy-install's installer inherited from the toolkit's own log, and an index over the cap (C-16); both files are the project's, so each fix waits for approval. Lessons guide Claude; they are context, not enforced rules.

#### Trimming the index

The cap is set by what a read costs: one full read of 44,000 bytes is about 2% of a session, and every stage that reads the index pays it again. When the index is over the cap, `/document` lists candidate cuts and the owner picks which lessons to retire. Nothing is cut without the owner's word, and a retired lesson keeps its write-up in `LESSONS-detail.md`; a copied toolkit lesson is the one exception (step 1). Trim by rule, never by position: projects add new lessons at the bottom, at the end of each section, or at both ends. Work through the order below. The early steps lose no lesson, and `node .agents/tk/scripts/session-init.js --lessons` lists, in its `candidates` field, the line numbers a script can find for the steps that name a field.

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
different from what it produced - `/document` records that as one row in a ledger. The
point is to stop fixing at the first sighting and start seeing which problems are
actually frequent. The lesson rule in this file already assumes counting ("the user
typed the same correction twice") while having no counter; this is the counter.

**Two-stage coding.** At capture time you write an **open code**: free text, your own
words, describing what went wrong. Later, the plugin's error-analysis command in Claude Code does the **axial coding**:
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
the plugin's error-analysis command in Claude Code's evidence step, which shows a repo's rows only from inside that repo.
the plugin's error-analysis command in Claude Code never publishes and never sends anything to an external model. That is
a flat rule with no consent path.

**From a pattern to a fix.** the plugin's error-analysis command in Claude Code gives each category a home from how widely
it spreads: one repo means that project's own files; several repos mean your global
instructions file (`~/.claude/CLAUDE.md`), or the toolkit itself when most of its rows came
during a toolkit stage. You approve each fix, record it, and later rankings show the
category's rate per `/document` cycle before and after it. Examples stay in the project
they came from: a global or toolkit fix is written in generic words, and a toolkit fix
leaves its repo only as a generic note you approve.

**Turning it off for a repo:** `touch .claude/.no-correction-log`. Nothing is captured at
all for that repo, rather than captured and redacted.

**If the ledger is empty**, the plugin's error-analysis command in Claude Code distinguishes "capture has never run here"
from "capture ran and found nothing". Capture fires at `/document`, so nothing is
recorded where that stage has never run, or where cycles were closed through an older
document command that has no capture stage: a customized `document.md` kept from a
copy-install, or a global `~/.claude/commands/document.md` run by its bare name instead
of the toolkit's command.

### Design Rules and Profile

Design work follows `.agents/tk/skills/shared/design-rules.md`: a three-state rule (a repo that already has a design system keeps it; exploration inside one varies only layout, composition, motion, and copy; going further pages you), a load dial (none, improve, new), and six techniques adapted from Anshu Chimala's "How to turn your AI into a world-class designer": seed strings, ambitious briefs, a fresh-context design critic under the M15 bound, image and video generation behind your own keys, and a cut-and-polish pass. The toolkit adds a blind side-by-side judge that decides whether each round is kept, and an interaction pass for the behaviour a screenshot cannot show. `/explore` runs the step when a feature has a look, `/create-plan` records the direction, `/execute` runs the design loop and hands the gaps it leaves open to `/review` as must-check items, `/document` records what was tried. Each repo's answers live in `DESIGN-PROFILE.md`, user-owned and seeded once by setup (the plugin copies `seed/DESIGN-PROFILE.md`; a copy-install copies the template in `.agents/tk/skills/shared/design-profile-template.md`). The toolkit's own artifact look is a design system in state exists: design work may vary its layout, composition, motion and copy, and a change to its colors, type, spacing or components goes through the divergence page.

### Skills

Skills live in `.agents/skills/<name>/SKILL.md`. They auto-create slash commands (so users can type `/review-code`, `/learning-opportunity`, etc.) and are also agent-discoverable, meaning Claude can find and invoke them without the user typing a slash command. Shared reference files used by multiple skills live in `.agents/tk/skills/shared/`. The `project-context` skill is agent-only (`user-invocable: false`) - it provides project context to subagents and is not meant to be called directly by users.

**How shared content works:** Skill files use `` !`cat .agents/tk/skills/shared/<file>` `` to inline shared content at skill-load time. This is Claude Code's dynamic context injection syntax - the runtime executes the shell command and replaces it with the output before the skill content reaches the model. It does not require Bash in the skill's `allowed-tools`. Note: subagents do not auto-discover skills. Each `review-<kind>-finder` agent preloads its `review-<kind>-criteria` skill and the `dispatch-contract` skill through its `skills:` frontmatter, so `/review` pastes nothing from a skill file into a dispatch.

### HTML Outputs

`.agents/tk/skills/shared/html-outputs.md` (a shared fragment inlined by every command that renders HTML) documents when and how toolkit commands produce HTML (Reader/Claude principle, default-on commands, Claude's judgement triggers, artifact locations, temporary folders), and `.agents/tk/skills/shared/html-viewing.md` how the page reaches the user. The seven helper-rendered types (review, document, explore, debate, audit report, plan view, audit static view) are rendered by `.agents/tk/scripts/render-html.js`, which injects a compact JSON payload plus the shared `.agents/tk/skills/shared/shells/tokens.css` into a prebuilt shell under `.agents/tk/skills/shared/shells/` and writes the file - timestamped for cycle-bound artifacts, or stable-named and overwritten (`--stable`, plus `--out-dir plans` for plan views) for identity-keyed views, whose identity outlives any one run. Some of those pair with a markdown twin and some do not: plan views do, while the standing review page and the standing cycle summary `artifacts/html/cycle.html` (rendered as `--shell document --name cycle`) have none. Two pages are written by hand rather than rendered through the helper: `/playground` throwaways (`/tmp/`, interactive) and the `/codebase-to-course` course, which opens locally and is not published. The playground reads the visual reference `.agents/tk/skills/shared/html-look.md` (typography, colors, severity badge hex values, copy-button pattern), which `tokens.css` mirrors; no rendered command inlines it. Cycle-bound HTML artifacts land in `artifacts/html/` (gitignored); plan views land in `plans/` (also gitignored). The private Claude-hosted page is the **primary** viewport and the local browser open is its fallback, used when the session cannot publish - exactly one viewport opens either way, and neither asks the user first: a private claude.ai page under the user's own account is not an outward send under M9. A publish-capable session renders with `--no-abs`, which strips this machine's absolute paths out of the page. Every publish is recorded in `artifacts/html/index.jsonl`, keyed to the repository rather than the working directory, and the record's URL is stamped onto line 1 of the local file (`--index-sync` regenerates every stamp from the index), so a past artifact can be reopened, an identity-keyed one updates its existing page instead of piling up duplicates, and a worktree shares the main copy's index. See the "Viewing the Artifact" section in `html-viewing.md`, which holds the whole decision.

The `/audit-html` skill applies the same principle to the project's own markdown (see `html-own-files.md`). Report-only by default; opt-in static view generation.

### Command-Specific Rules

**When Running any /review-* command or skill:**
- Output a written report using the format in the report rules (`.agents/tk/skills/shared/report-format.md`, which each review skill loads through the `report-rules` skill)
- Specialist reviewers never modify files themselves - their job is to report findings into the loop
- Nothing waits for human approval: after the M2 audit (preceded by dedup on an orchestrated `/review`; a direct `/review-*` run that fanned out sub-agents dedups their combined findings first, and a single-pass run has nothing to dedup), surviving findings flow into the auto-fix loop below, unless this run was started with "report only" (M10)
- Use the "Use this when / Don't use this when" guidance at the top of each command to pick the right one

**Auto-fix loop for review findings and debate Recommended Actions (mechanics in `.agents/tk/skills/shared/hitl-loop.md`):**
- After the M2 audit (receipts, skeptical pass, three-vote for Blocks - kills go to the log), survivors are auto-fixed, subject to the intent-reversal guard (M7) and the always-ask actions (M9). Every runner audits - M2's who-runs-it list covers the orchestrator, direct `/review-*` runs, and the session processing debate Recommended Actions, with `/peer-review`'s code-verifying evaluation as the stated exception
- Every fix is re-verified per M3 (which defines the mechanical-vs-judgment split and the countable "R3: FIXED" / "R3: NOT FIXED" verdict format) and M6 (sweep for other instances of the same claim) - a fix is not done until its check passes
- Failure handling follows M5: max 2 fix rounds, then revert to the last green checkpoint and page
- Anything new discovered while re-verifying follows M5's one-generation rule: fixed and re-verified once, then further discoveries land in the digest as open items

**When Running /create-issue:**
- Ask the clarifying questions first, the project's own when `.claude/toolkit/issue-labels.md` sets them, and apply only the project's labels when it lists any
- Keep issues short, about 10-15 lines, so `/explore` starts from the problem rather than a solution
- No implementation details - that's for /explore and /create-plan

</reference>

### Project Extensions

A project adds its own rules to the toolkit through nine files in `.claude/toolkit/`, a folder the project owns. Each is read when present and changes nothing when absent; setup seeds a README there and never touches the folder again (the plugin's upgrade command in Claude Code may offer the current seed's text for a README paragraph that is still an older seed's, C-15, and applies nothing without approval). On the plugin this is the only way to extend a stage, because the plugin's own files are read-only in a project.

| File | Read by | Carries |
|---|---|---|
| `review-kinds.md` | `/review`, at detection | The project's own review kinds: rows in the detection table's three columns, the third naming an agent under `.claude/agents/` |
| `plan-gate.md` | `/create-plan`, before its requirements | A gate every plan must pass. Additive only: a line that loosens M1 to M17 or waives a toolkit requirement is void |
| `execute-gate.md` | `/execute`, before its requirements | A gate every implementation step must pass. Additive only, the same way |
| `fix-rules.md` | every command and skill that runs the loop | Extra preconditions and always-ask actions. Additive only: a line that loosens M1 to M17 is void |
| `severity-anchors.md` | every reviewer | Severity weighting for the project's own kinds; the Universal Anchors still win |
| `do-not-report.md` | the security reviewers, right after the toolkit's own list | Finding categories that are noise in this project; an entry suppresses a category and never lowers a severity, and the Universal Anchors still win |
| `checks.json` | `/execute`, at its full test step (a parallel checkpoint, the plan's Verify step, and every step of a plan with no check lines), through the checks runner | The project's checks as a JSON array of `{id, check, expect}`: `check` a read-only command the runner allows, `expect` one of `exit`, `match`, `noMatch`, `lines`; when the file exists it replaces the default test run, so it must name the project's test command, and a failed or refused check fails that run, apart from a `flaky` older check, which M17 carries as a `[check]` line, as it does a passing `slow` row |
| `generated.json` | `/merge`, when it checks and lands a PR | The files the project rebuilds rather than merges, as a JSON array of `{paths, rebuild}`: the lost-work checks skip those paths, and a landing rebuilds them with `rebuild`, run as an ordinary command under the project's permission rules (`.agents/tk/skills/shared/merge-rules.md`) |
| `issue-labels.md` | `/create-issue`, before it asks its questions | The project's questions and labels. The one prose file that replaces rather than adds, each list only when it has entries: its questions replace the command's list, its labels replace the toolkit's set, and then only labels it names are applied |

- A project kind is dispatched by the name in its row, with the same per-run prompt and through the same M2 audit as a toolkit kind. It runs on the auto-detect path only, always through its agent (never the under-50-lines inline path), and a row whose agent is not found is skipped with a digest line. A focused run that names a project kind says so in one line instead of reporting clean, and `/review-full` says in its charter that project kinds are not in its fan-out. the plugin's upgrade command in Claude Code checks every row (C-12): three cells, an agent of the project's own, present, and without edit tools.
- A project agent can preload the plugin's skills by their scoped names in its `skills:` frontmatter (`dispatch-contract`, `review-code-criteria`, and so on; verified on Claude Code 2.1.278), so its body carries only what is specific to the project.
- When a file is absent, Claude Code shows the read as a note that the command printed nothing. Each read is labeled so that note reads as "this project adds none" (for `issue-labels.md`, "the toolkit's own questions and labels apply").
- The seeded rules file ends with a marker line that starts `<!-- Project section:`. Everything under it is the project's: C-7 stops comparing there and nothing rewrites it. A rules file seeded before this feature has no marker and nothing adds one, because a file that still matches the seed is current: the owner copies the seed's marker line to the end of the file.

### Subagent Strategy

<guidelines>

- **Parallelize independent plan steps** - announce what each parallel task will do, then proceed without waiting (matches the auto verdict for /execute)

</guidelines>

### Model Modes

Each cycle picks how its helpers run. `/explore` asks "Models: best, fit or cheap? [fit]", and `/create-plan` writes the answer into the plan as its `**Models:**` line:

- **best** - the review helpers run on your session model; the map helper stays on Sonnet, the model it was tested on.
- **fit** (the default) - the review and map helpers run on the measured settings (review helpers on Opus, the map helper on Sonnet), never above your session model.
- **cheap** - the review and map helpers run on Sonnet: cheaper, but in the toolkit's planted-bug test the Sonnet review helpers missed a bug the Opus ones caught.

The judges (the audit, the fix check, the plan and design critics) and code-writing run on your session model in every mode. A `mode:best`, `mode:fit` or `mode:cheap` word on `/review`, `/review-full`, `/index`, or a `/review-<kind>` skill that fans out (code, ux, copy, plan, commands) sets the mode for that one run; the single-pass kinds (security, deps, browser) dispatch no finder, so the word changes nothing there. A plan's mode lapses once its commits are pushed. Fit and cheap plans are built on Opus, in a fresh session unless yours already runs on Opus; `/create-plan` gives the steps. The details are in `.agents/tk/skills/shared/model-routing.md`.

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
- In the auto loop, pushes happen automatically after the pre-push tripwire (M11): `node .agents/tk/scripts/pre-push-check.js <remote> <branch-or-tag>` scans every commit that destination does not have yet for secrets, never-push files, and settings changes, and the push then goes to exactly that destination. A hit blocks the push and pages you; if the script is absent, M11's prose fallback runs instead. A push you type yourself in a terminal is not checked. One pattern has a known limit: the netrc-record check skips markdown files, where sign-in documentation lives, so a real record pasted into a `.md` file is not caught (a file named `.netrc` or `_netrc` still is).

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
- **How it works:** `/explore` auto-renames the branch when an issue comes up. `/create-plan` does the same as a fallback if `/explore` was skipped.
- **Cleanup:** `/document` handles end-of-session cleanup - creates a PR, then offers to delete the worktree folder. The branch stays alive until the PR is merged.
- **Landing:** `/merge <PR numbers>` lands finished PRs in the order you give. `/worktree` and the rename steps record each branch's cut point, the commit it was cut from, and every check keys on it. The PR body carries the cycle's decisions, its changelog block and the cut, and the landing commit repeats them, so they outlive the branch, the worktree and a squash. A landing made another way is checked the next time `/merge` runs, within the limits the merge rules name: a squash needs its PR's `Cut from:` line, and a button rebase or a GitLab button squash is not checked.
- **Key concept:** A worktree is just a folder on disk. Deleting it does not delete the branch or PR. You can always re-create a worktree from the same branch if you need to make fixes.

</guidelines>

---

## Self-Service

<guidelines>

If Claude can do it, Claude should do it. Do not ask the user to run commands that you are capable of running yourself. Act first, report what you did. (This covers running commands and checks; file edits follow the auto loop in rule 1 above (Auto by default), with the always-ask actions per M9 as the exception.)

### Do it yourself
- **Dev servers** - start the server in the background and report the localhost URL. The user should never have to start a server.
- **Tests and builds** - run `npm test` through the checks script (`node .agents/tk/scripts/run-checks.js`, which saves the log without a redirect; a failure is read with `grep -nE 'FAIL|not ok'` over that file, never whole), and `npm run build` or the project's equivalent directly, its exit code the verdict (M16). Report pass/fail.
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

Claude Code only. This copy's version is in `.agents/tk/version.json`; the plugin's setup and upgrade commands, run in Claude Code, write and refresh it.

## Permissions

Claude Code only. The agents that read this copy run under their own permission modes. The toolkit ships two files for them, both for Codex. `.codex/config.toml` raises the cap on open helpers and opens nothing: Codex's sandbox keeps git's folder locked. A rules file under `.codex/rules/`, which setup writes per machine, lets one command run outside that sandbox, the toolkit's checkpoint script; `AGENTS.md` says how a checkpoint is saved.

## Remember

<rules>

- I'm learning - explain what you do
- The loop runs auto by default; say "report only" on any run you start to get report-first behavior for that run (M10); for the review that chains from `/execute`, say "no chaining" at plan approval and type `/review <start>..HEAD report only` yourself, with the plan's `Start commit`
- Stages chain automatically (M14); say "no chaining" on any run to stop after that stage. Different knob from "report only": one governs whether the next stage fires, the other whether findings are auto-fixed
- Ask if unsure
- After non-trivial corrections, update the learning log: a one-liner in `LESSONS.md` plus the full write-up in `LESSONS-detail.md`. Capture a lesson when Claude makes the same mistake a second time, when a review catches something Claude should have known, or when you type the same correction you typed before.

</rules>
