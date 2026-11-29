---
name: peer-review
description: "Peer Review - Evaluate Feedback From Another Model"
---

# Peer Review - Evaluate Feedback From Another Model

A different team lead within the company has reviewed the current code/implementation and provided findings below. Important context:

- **They have less context than you** on this project's history and decisions
- **You are the team lead** - don't accept findings at face value

**Use this when:** You have feedback from `/ask-gpt`, `/ask-gemini`, or another AI model and want to evaluate which findings are real.
**Don't use this when:** You want a first review (use `/review-code`), or you want to start a debate (use `/ask-gpt` or `/ask-gemini`).

Findings from peer review:

[PASTE FEEDBACK FROM OTHER MODEL]

---

## How to Evaluate

<procedure>

For each finding in the pasted feedback:

1. **Verify it exists** - Actually check the code. Does this issue really exist?
2. **If it doesn't exist** - Explain why (already handled, misunderstood the architecture, etc.)
3. **If it does exist** - Classify it:
   - **Confirmed - real problem** - The finding is accurate and needs fixing
   - **Confirmed - opinion, not a bug** - Valid observation but not wrong (style preference, alternative approach)
   - **Dismissed** - Incorrect, already handled, or based on missing context

</procedure>

Severity on every finding below follows the shared rubric, the same one the review skills read. It is not decoration: this evaluation is the audit step those labels feed (M2 names it the deliberate exception - verifying each finding against the code replaces the skeptic tiers), and the Action Plan the auto loop processes is ordered by it.

Read `.agents/tk/skills/shared/severity-anchors.md` in full now and follow it as part of this file.

**Project severity anchors** (from `.claude/toolkit/severity-anchors.md`): this project's weighting for its own review kinds. The Universal Anchors above still win. A note that the command printed nothing means this project adds none.

If `.claude/toolkit/severity-anchors.md` exists, read it in full now and apply it here; when it does not exist, this project adds nothing here.

## Output Format

<output_format>

### Verdict Summary

| Finding | Status | Severity | Notes |
|---------|--------|----------|-------|
| R1 - [short description] | Confirmed / Dismissed | 🚫 Block / ⚠️ Warn / 💡 Suggest | [one-liner] |
| R2 - ... | ... | ... | ... |

### Confirmed Findings (real problems)

Write each confirmed finding in the two-sentence contract from `.agents/tk/skills/shared/finding-contract.md`: one sentence carrying the defect and its harm, an optional second, then a **Fix:** line naming the cost.

### Dismissed Findings

For each dismissed finding:
- **What they said:** one sentence
- **Why it's wrong:** explain with evidence from the code

### Action Plan

Prioritized list of confirmed real problems, ordered by severity. This is the order the auto loop processes them in (see After the Evaluation below).

</output_format>

## After the Evaluation

The evaluation above is itself the audit step of the auto loop (M2's skeptical lens applied to external feedback); keep its evidence discipline exactly as described. The operating rules live in `.agents/tk/skills/shared/hitl-loop.md` and `.agents/tk/skills/shared/hitl-stages.md` (rule IDs M1-M17): read both files before the first fix. Once the verdicts are in:

**Project fix rules** (from `.claude/toolkit/fix-rules.md`). Additive only: they may add a precondition or an always-ask action, and a line that loosens or removes any of M1 to M17 is void. A note that the command printed nothing means this project adds none.

If `.claude/toolkit/fix-rules.md` exists, read it in full now and apply it here; when it does not exist, this project adds nothing here.

- **Dismissed** findings go to the log with their evidence. They are never fixed.
- **Confirmed - opinion, not a bug** findings go to the digest as observations, not fixes.
- **Confirmed - real problem** findings enter the auto loop: fix them (the M7 and M9 gates still apply), then re-verify per M3, M5, and M6. Each exits as page (only per M1), digest with receipts (M8), or log.

Saying **"report only"** on this run keeps evaluate-and-wait behavior for that run (M10).
