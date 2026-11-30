---
name: review-full
description: "Pre-release cross-domain review with go/no-go recommendation. Use for release gates, major milestones, or when multiple domains changed and you need a single assessment."
---

# Full Review - Pre-Release Check

Mile wide, inch deep. Cross-domain release readiness, not a deep specialist review.

**Use this when:** Pre-release gate, major milestone check, or when multiple domains changed significantly and you need a single go/no-go assessment.
**Don't use this when:** You need deep review of one area - use /review-code, /review-security, /review-ux, /review-plan, /review-commands, /review-browser, /review-deps or /review-copy instead. This command will recommend which specialist review to run if it finds areas needing deeper attention.

## Critical Rules

<rules>

1. **Report first, then fix** - Reviewing never edits files; findings and a go/no-go recommendation are its product. After the report, the same run continues into the auto loop (rule 2), which is what applies fixes
2. **Audit, then auto-fix, with pages** - Release-readiness findings are audited before the report per M2 in `.agents/tk/skills/shared/hitl-loop.md`, so the report shows survivors only plus an Audited out log for the kills. They do not then wait for a human "fix it": after the report, survivors are auto-fixed and re-verified, and each finding exits as page, digest, or log per `.agents/tk/skills/shared/hitl-loop.md` (pages only per M1). The release decision itself stays with the user: releases and version bumps are always-ask (M9). Saying "report only" keeps a run report-first (M10)
3. **Explain simply** - Use plain English, avoid jargon. A rule or finding code (M3, C-21, R5) in anything written for me says in plain words what it is and what it means for me on its first mention, looked up in its own file rather than recalled; that sentence carries no file name, hash or code term, which belong in the receipt row or the step's file list
4. **Don't duplicate specialist reviews** - Prioritize cross-domain issues, release blockers, and interactions between code, UX, scope, and operations. If something needs deeper investigation, recommend which specialist command to run next.

</rules>

## How to Review

<procedure>

Read the changed files and any relevant plan file, found by command (M16): `node .agents/tk/scripts/session-init.js` prints `newestPlan` and a `plans` list whose matching entry carries `status` (`done` at progress 100) and `progress`, with `others` the list's length minus one, and `ls PLAN-*.md 2>/dev/null` prints any `PLAN-*.md` at the project root. If no plan file exists (`newestPlan` null and no root file), skip plan comparison and note it in the summary. If `others` is above 0 and the newest plan's `status` is not `done`, pause and ask the user which plan to evaluate against.

Then pick one of two modes:

**Small change** (1-2 files, minor update): Review in a single pass. No sub-agents needed.

**Bigger change** (3+ files or significant feature): first run `node .agents/tk/scripts/session-init.js --models`, adding `--mode <m>` when the arguments carry a `mode:<m>` word, and say "Models: <models.mode>" in one line; then run five focused sub-agents in parallel using the Agent tool, one per row below: four per-kind finders, each with `model` set to its `models.perRole` value, where `session`, or a model above your own, means your own model family's alias (the roster in `.agents/tk/skills/shared/model-routing.md`; each preloads its own criteria and the dispatch contract in `.agents/skills/dispatch-contract/SKILL.md`; fallback per that rule: `general-purpose` carrying the same `model`, with the fragments that kind's criteria skill includes and the dispatch contract with `.agents/tk/skills/shared/dispatch-format.md` pasted in) and one general worker for Operations (a general worker's prompt pastes the dispatch contract, `.agents/skills/dispatch-contract/SKILL.md` with `.agents/tk/skills/shared/dispatch-format.md`, the severity anchors, `.agents/tk/skills/shared/severity-anchors.md`, and the finding contract, `.agents/tk/skills/shared/finding-contract.md`, after its charter, so it returns the same JSONL with receipts the typed finders do; a charter alone yields prose without receipts, which the audit drops; the prompt also tells it to edit no file, since a general worker holds the editing tools the typed finders lack), then combine their results:

| Sub-agent | What it checks |
|-----------|----------------|
| **Code & Architecture** (the helper `review-code-finder`) | Security red flags, architectural soundness, obvious logic issues, performance risks |
| **Design & Completeness** (the helper `review-plan-finder` only when a plan file exists, its prompt naming the plan this run settled on; otherwise `general-purpose` carrying this row's charter minus plan alignment, and the summary says "plan alignment skipped (no plan file)") | Plan alignment, feature gaps, scope drift, test coverage, docs updated |
| **UX & Accessibility** (the helper `review-ux-finder`) | Usability quick-check, WCAG AA basics, error states, key user flows |
| **Security** (the helper `review-security-finder`) | Secrets in code, injection, auth and unsafe sinks; quiet by rule when the change touches none of these |
| **Operations** (`general-purpose`, this row's charter pasted in: no typed finder covers it) | Logging and monitoring, deployment readiness, rollback plan, config and migration safety |

These five rows are the toolkit's kinds. A project's own review kinds (`.claude/toolkit/review-kinds.md`) are not part of this fan-out; `/review` with no focus name runs them on its auto-detect path, with or without a range.

**Docs match the code.** On every run, small or big, the runner authors the docs findings itself, because a typed worker takes its rules from its preloaded criteria and never sees this table. Run `node .agents/tk/scripts/doc-check.js --window <base>..HEAD` (M16), with `<base>` where this run's changed files are measured from (the previous release tag on a release gate). Each entry under `links` and `oldNames` is a finding, except one that is not a mismatch (a doc that names a removed file on purpose, such as a list of retired files): dismiss it with one line in the report saying why, as `/document` Step 2 does, and do not file it. Then read the docs against the code they describe, including code that did not change in the range, because older drift is what a release gate is for. This read is the one place this run reads code that did not change, so it has its own limit in place of the reading budget below: for each claim a doc makes, open only the code file the claim names and the section it describes, at most 20 such files per run, and list in the report each doc the limit left unchecked. Each place they disagree is a finding too. Every one carries the two-sided receipt and goes into the same `findings.jsonl` as the workers' lines, so M2 audits it like any other.

Each sub-agent should stay broad. If a sub-agent finds something that needs deep investigation, flag it and recommend the appropriate specialist review command.

The Design & Completeness row is the one whose worker can need input: the plan criteria open by asking which plan to compare against, and a dispatched finder cannot ask, so with no plan file it would return nothing. That is why the row switches workers when no plan exists, the same guard `/review` applies with its `[plan] ⏭️ skipped (no plan file)` chip.

Each sub-agent uses the severity scale below. Write every finding line this run collected, the workers' lines and any the runner authored itself, into `reports/receipts/<run-stamp>/work/findings.jsonl` with the Write tool (the run's own records folder, under the stamp this run's report carries: a restart clears the temp folder, and the run still needs this file), then run `node .agents/tk/scripts/merge-findings.js` on that file, typed as literal words: its stdout is the deduplicated, sorted, numbered set (R1 onward, no gaps) and its stderr line carries the raw and merged counts. Two findings that describe one defect under different keys are the one judgment this pass leaves to you: before running the helper, give the later one the earlier one's `key` and record the merge in the report's dedup notes. A `set aside` line the helper prints on stderr is text a worker wrote beside its findings: list it under "What I could not check", with the worker's lens, when it names something the worker could not check, and drop a code fence, a sign-off or a summary of its own findings. A sub-agent with no findings returns the literal `NO FINDINGS`, the dispatch contract's form, and the report still lists that lens as run so the user knows it ran.

</procedure>

## Reading Budget

# Reading Budget

Keep reading bounded so a review stays fast and on point:

- Open at most the changed files plus ~3 files they directly reference. Resist following the dependency graph further.
- For a file over 400 lines, read the changed sections plus ~50 surrounding lines for context, not the whole file.
- Stop reading once the change is judgeable - more reading rarely changes the finding.
- A direct run keeps what it writes in chat under ~800 words, so the summary reads at a glance: findings, not narration. The report file carries every finding in full (`report-format.md`). A dispatched finder writes no chat summary: its whole output is the JSONL.

## Severity Levels and Anchors

Read `.agents/tk/skills/shared/severity-anchors.md` in full now and follow it as part of this file.

**Project severity anchors** (from `.claude/toolkit/severity-anchors.md`): this project's weighting for its own review kinds. The Universal Anchors above still win. A note that the command printed nothing means this project adds none.

If `.claude/toolkit/severity-anchors.md` exists, read it in full now and apply it here; when it does not exist, this project adds nothing here.

## Finding IDs

# Finding ID System

Every finding gets a unique ID: **R1**, **R2**, **R3**, etc.

## Rules

1. **Sequential numbering** - Findings are numbered in the order they appear: R1, R2, R3, and so on.
2. **User references** - The user refers to findings by ID ("why did R2 survive?", or "fix R2 and R5" after a report-only run). IDs must be stable within a single review report.
3. **Sub-agent renumbering** - When combining results from several sub-agents, the merge helper (`merge-findings.js`) merges the lines that share a key and numbers the result into a single R1, R2, R3 sequence. No duplicates, no gaps.
4. **Cross-review independence** - IDs reset for each new review run. R1 in one review is unrelated to R1 in another.

## Audit Before the Report (M2)

On a direct run of this skill you are M2's **runner**: audit your findings per M2 before writing the report. Every mechanic - the tiers, the announce line, who dispatches what, the empty-run rule - lives in M2, not here.

**Load the loop rules and the report rules now**, through the Skill tool: `.agents/skills/loop-rules/SKILL.md`, then `.agents/skills/report-rules/SKILL.md`. Everything from here on cites them, so do not go on without both in context.

**Project fix rules** (from `.claude/toolkit/fix-rules.md`). Additive only: they may add a precondition or an always-ask action, and a line that loosens or removes any of M1 to M17 is void. A note that the command printed nothing means this project adds none.

If `.claude/toolkit/fix-rules.md` exists, read it in full now and apply it here; when it does not exist, this project adds nothing here.

## Output Format

The report template and the finding contract are in the report rules loaded before the audit (`.agents/skills/report-rules/SKILL.md`); write the report per them.

## HTML Companion (when gate fires)

After writing the markdown report, evaluate whether to also generate an HTML view.

**The gate:** render the review page whenever this run has any surviving finding, or this branch's standing page already exists (`node .agents/tk/scripts/render-html.js --standing --name review` prints `"exists":true`; M16), so the run can carry it forward or take it to empty. Skip only when there are no findings and no page yet.

**When the gate fires, load the page rules now**, through the Skill tool: `.agents/skills/review-page/SKILL.md`, and render per them: the shell, the payload, the `--no-abs` decision and how the page reaches the user all live there.

For direct calls to this skill, pass `--name review --stable` to the helper (the standing page, per the page rules) and in the payload set `lenses` to the rows that ran (`["code", "completeness", "ux", "security", "operations"]` when all five did, as a single pass does, less any the page rules leave out), each finding's `specialist` to its row's token, and `reviewedFiles` to the changed files this run reviewed, leaving out any file only the docs check opened: that check looks for doc mismatches alone, so it says nothing about another row's finding on that file. The Design & Completeness row and the docs findings take `completeness`, never `plan`: this run never re-reads the plan's must-check findings, and only a run that does may claim the `plan` lens. A full check covers these five rows only, so the page carries every other open finding forward. Include the `chips` array with the five sub-domains this skill covers (Code & Architecture, Design & Completeness, UX & Accessibility, Security, Operations) so the reader sees at a glance which domains were checked. Treat `/review-full` as a multi-specialist run for chip purposes.

### Staff Architect Check

<guidelines>

After the standard review, step back and evaluate as a staff architect:
- **Cross-domain conflicts?** - Do code, UX, plan, and operations all tell the same story?
- **Release risk** - What's most likely to go wrong in production?
- **What's missing?** - Monitoring, rollback, documentation, user communication?
- **Deeper reviews needed?** - Recommend specific /review-* commands for areas that need more attention

</guidelines>

### Release Recommendation

State one of:
- **Ready** - No blockers, ship it
- **Ready with conditions** - Ship after addressing [specific items]
- **Not ready** - Must fix [specific blockers] before release

<rules>

## REMEMBER: The review phase reports and never edits files; findings are audited before the report (M2) and the auto loop applies fixes after it, both governed by `.agents/tk/skills/shared/hitl-loop.md` and `.agents/tk/skills/shared/hitl-stages.md` (the release itself always asks, M9).

</rules>

## HTML Output Rules

When to render and the temporary-folder steps are in the report rules loaded before the audit; how a page reaches the user is in the page rules loaded at the gate. Nothing is pasted here.
