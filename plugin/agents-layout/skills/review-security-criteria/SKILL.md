---
name: review-security-criteria
description: "The security review criteria, reading budget, severity anchors, finding ids, and finding contract, preloaded into the review-security-finder agent. Not a command; the direct-run skill is /review-security."
---

# Security Review Criteria (preloaded)

This is the expertise of `/review-security`, loaded into the finder that reviews through the Staff Security Engineer lens. The direct-run skill inlines the same criteria file, so there is one source.

Read `.agents/tk/skills/shared/criteria-security.md` in full now and follow it as part of this file.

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

## Noise Control

# Do-Not-Report List

A living list of finding categories that are **not worth flagging** in this project. It is the noise-control companion to the receipt rule in `finding-contract.md`: the receipt rule keeps unprovable findings out, this list keeps known-noisy *classes* out.

**This list ships nearly empty on purpose.** It is grown from real false alarms, never pre-filled with guesses. When a review surfaces a finding you decide was noise, add its category to your project's own list so future reviews skip it. Think of it as a `LESSONS.md` scoped to review noise.

**Your project's entries live in `.claude/toolkit/do-not-report.md`**, a file your project owns, in the entry format below. Every reviewer that reads this list reads that file right after it, and a project with no such file adds nothing. This file is the toolkit's, read-only in a project on the plugin, so the project file is the only place an entry can go; the Active entries below stay empty unless the same false alarm recurs across projects.

## How to use it

- Before reporting a finding, check it against this list. If it matches an active entry, drop it silently (do not report it, do not mention that you skipped it). The project file's size is a command, not a read (M16): `test -s .claude/toolkit/do-not-report.md && grep -cE '^- ' .claude/toolkit/do-not-report.md || echo 0` prints its entry count, and `0` means skip the matching step for it entirely (a finder without Bash reads the same count off the copy inlined below it).
- This list only *suppresses* noise. It never *lowers* a real severity. The Universal Anchors in `severity-anchors.md` always win: an exposed secret, injection, insecure auth, data-loss, or accessibility-blocking issue is reported even if a category here might otherwise match.
- Keep entries specific. A vague entry ("style stuff") suppresses real findings; a specific one ("trailing-whitespace-only changes in generated files") does not.

## Entry format

Each entry is one bullet: the category, then a short reason it is noise *in this project*.

```
- <category> - <why it is noise here>
```

## Active entries

<!--
  None yet. Add entries here as real false alarms appear, e.g.:
  - Denial-of-service / resource-exhaustion concerns in CLI scripts - this toolkit's scripts run locally on trusted input, not as a network service
  Leave this list empty until a real false alarm justifies an entry. Do not pre-populate.
-->

(none yet)

The project's own entries, from `.claude/toolkit/do-not-report.md`, in the same format and under the same rules (an entry suppresses a category and never lowers a real severity). A note that the command printed nothing means this project adds none.

If `.claude/toolkit/do-not-report.md` exists, read it in full now and apply it here; when it does not exist, this project adds nothing here.

## What a Finding Contains

Read `.agents/tk/skills/shared/finding-contract.md` in full now and follow it as part of this file.
