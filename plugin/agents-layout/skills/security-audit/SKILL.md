---
name: security-audit
description: "Deep, on-demand whole-repo security audit - entry points, authorization on every route, crypto inventory, and a recommended secret scan across git history. Use deliberately for a feature milestone, a pre-release gate, or when /review nudges you after a change to auth, crypto, secrets, or a new external entry point. For a fast per-change pass use /review-security; for dependency CVEs use /review-deps."
---

# Security Audit

A deliberate, whole-repository security pass. Slower than `/review-security` and run on purpose, not on every change.

**Use this when:** You want a deep security look at the whole codebase, not just the latest diff - a feature milestone, a pre-release gate, or when `/review`/`/review-security` nudged you because a change touched auth, crypto, secrets, or a new external entry point.
**Don't use this when:** You just want a fast pass on a code change (use `/review-security`), or you are checking dependency versions/CVEs (use `/review-deps`).

**The difference from `/review-security`:** that skill reads one change through an attacker's eyes; this skill reads the **whole system** through an attacker's eyes - the surfaces a single diff can never show you (every route's authorization, secrets sitting in history, the crypto used app-wide).

## Critical Rules

<rules>

1. **Report first, then fix** - Reviewing never edits files; findings with exploit receipts are its product. After the report, the same run continues into the auto loop (rule 2), which is what applies fixes
2. **Audit, then auto-fix, with pages** - Running this audit stays a deliberate human choice, but its findings are audited before the report per M2 in `.agents/tk/skills/shared/hitl-loop.md`, so the report shows survivors only plus an Audited out log for the kills. They do not then wait for a human "fix it": after the report, survivors are auto-fixed and re-verified, and each finding exits as page, digest, or log per `.agents/tk/skills/shared/hitl-loop.md` (pages only per M1; saying "report only" keeps a run report-first, M10)
3. **Explain simply** - Use plain English, avoid jargon. A rule or finding code (M3, C-21, R5) in anything written for me says in plain words what it is and what it means for me on its first mention, looked up in its own file rather than recalled; that sentence carries no file name, hash or code term, which belong in the receipt row or the step's file list
4. **Recommend tools, do not invent their output** - where a deterministic scanner is the right tool (secret history, dependency CVEs), recommend running it; never fabricate its results

</rules>

## Scope and Budget

This is a whole-repo audit, so the diff-scoped reading budget does not apply - but stay bounded or the audit never finishes:

- Start from the **entry points** (routes, handlers, CLI commands, webhooks, message consumers, public functions) and follow the **security-sensitive** paths from there. Do not read every file in the repo.
- Prioritize files that handle input, auth, secrets, crypto, file paths, queries, and external calls. Skip vendored code, generated files, and tests except where they reveal a real gap.
- Stop auditing a path once the risk is judgeable. Depth on the dangerous surfaces beats breadth across the harmless ones.
- When run directly on a large codebase, you may dispatch focused sub-agents in parallel (e.g. one per area: input/injection, auth/access-control, secrets/crypto, external calls/SSRF). Write every finding line this run collected, the workers' lines and any the runner authored itself, into `reports/receipts/<run-stamp>/work/findings.jsonl` with the Write tool (the run's own records folder, under the stamp this run's report carries: a restart clears the temp folder, and the run still needs this file), then run `node .agents/tk/scripts/merge-findings.js` on that file, typed as literal words: its stdout is the deduplicated, sorted, numbered set (R1 onward, no gaps) and its stderr line carries the raw and merged counts. Two findings that describe one defect under different keys are the one judgment this pass leaves to you: before running the helper, give the later one the earlier one's `key` and record the merge in the report's dedup notes. A `set aside` line the helper prints on stderr is text a worker wrote beside its findings: list it under "What I could not check", with the worker's lens, when it names something the worker could not check, and drop a code fence, a sign-off or a summary of its own findings. Paste the dispatch contract (`.agents/skills/dispatch-contract/SKILL.md` with `.agents/tk/skills/shared/dispatch-format.md`), the severity anchors (`.agents/tk/skills/shared/severity-anchors.md`) and the finding contract (`.agents/tk/skills/shared/finding-contract.md`) into each one's prompt with the How to Audit steps for its area (steps 1 and 5 for input, injection and external calls; step 2 for auth and access control; steps 3 and 4 for secrets and crypto) below, and tell it to edit no file: its findings then come back as JSONL with the receipts M2's first tier runs.

## How to Audit

<procedure>

### 1. Map the attack surface (entry points)

Enumerate where untrusted input enters the system: HTTP routes/endpoints, GraphQL resolvers, CLI commands, webhooks, file uploads, queue/message consumers, and any public API. This map is the spine of the audit - every later check hangs off it.

### 2. Authorization on every route

For each entry point that touches user-owned or privileged data, check: is there an authentication check, and an **authorization** check (does this caller own / have rights to this specific object)? The classic gap is an object fetched by id from the request with no ownership test (IDOR). Missing authorization is the most common serious flaw an audit catches that a diff review misses.

### 3. Secrets - in code and in history

Grep the working tree for hardcoded secrets with the provider patterns `pre-push-check.js` carries (M16): `grep -rnE -e '-----BEGIN [A-Z ]*PRIVATE KEY-----|\bAKIA[0-9A-Z]{16}\b|\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b|\bsk-[A-Za-z0-9_-]{20,}\b|\bAIza[0-9A-Za-z_-]{35}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b|\bglpat-[A-Za-z0-9_-]{20,}\b|\b(gldt|glrt|glsoat|glptt|glcbt)-[A-Za-z0-9_-]{20,}\b|\bnpm_[A-Za-z0-9]{36}\b|\bpypi-[A-Za-z0-9_-]{16,}\b|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b' --exclude-dir=node_modules --exclude-dir=.git . | head -50`; no output is clean, each line printed is a candidate to judge, and passwords and connection strings with no fixed shape still need your read. Then **recommend a git-history scan**: a secret committed and later removed still lives in history and is still compromised. Recommend `gitleaks detect` (and `gitleaks detect --log-opts=--all` for full history) rather than trying to read history yourself - a scanner is exhaustive where you are not.

### 4. Crypto inventory

Inventory cryptographic use across the repo: hashing (flag MD5/SHA1 for security, fast hashing for passwords instead of Argon2id/bcrypt/scrypt), ciphers (flag DES/ECB), randomness (flag `Math.random()`/`rand()` for tokens or keys), and any hardcoded keys/IVs or disabled TLS verification.

### 5. The diff-catchable classes, repo-wide

Across the sensitive paths, apply the same vulnerability-class hunt `/review-security` runs (injection, XSS, path traversal, unsafe deserialization, SSRF, weak crypto), but now with whole-repo context - cross-file taint, shared helpers, and patterns repeated in many places.

### 6. What you do NOT own

- **Dependency CVEs and versions** go to `/review-deps` - it runs `npm audit` with real CVE data. Do not guess CVE numbers or affected ranges; if a dependency looks risky, say "run `/review-deps`."
- **Runtime/config/deployment** posture (TLS termination, headers, infra hardening) is often not visible in code. When a risk class cannot be confirmed from the repo, say so explicitly rather than giving false assurance.

### 7. Lead with the headline

Because an audit can surface many findings, structure the report so the reader gets the verdict and the worst risks first (see Output Format): the **Overall Verdict** line, then a ranked **Top issues** list, then the full findings. Every finding still carries a concrete source-to-sink exploit scenario (the receipt rule applies - prove reachability, do not pattern-match).

</procedure>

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

## Audit Before the Report (M2)

On a direct run of this skill you are M2's **runner**: audit your findings per M2 before writing the report. Every mechanic - the tiers, the announce line, who dispatches what, the empty-run rule - lives in M2, not here.

**Load the loop rules and the report rules now**, through the Skill tool: `.agents/skills/loop-rules/SKILL.md`, then `.agents/skills/report-rules/SKILL.md`. Everything from here on cites them, so do not go on without both in context.

**Project fix rules** (from `.claude/toolkit/fix-rules.md`). Additive only: they may add a precondition or an always-ask action, and a line that loosens or removes any of M1 to M17 is void. A note that the command printed nothing means this project adds none.

If `.claude/toolkit/fix-rules.md` exists, read it in full now and apply it here; when it does not exist, this project adds nothing here.

## Output Format

The report template and the finding contract are in the report rules loaded before the audit (`.agents/skills/report-rules/SKILL.md`); write the report per them.

Audit findings use that shape unchanged: the exploit scenario is sentence two, answering when it fires (who is hit belongs in the receipt's demonstrated path, never in a third sentence), or it is the receipt itself when the path can be demonstrated rather than described. The Overall Verdict and the readability backstop (lead with the top findings when there are many) matter most here, because an audit naturally produces a longer list than a single-change review.

## HTML Companion (when gate fires)

After writing the markdown report, evaluate whether to also generate an HTML view.

**The gate:** render the review page whenever this run has any surviving finding, or this branch's standing page already exists (`node .agents/tk/scripts/render-html.js --standing --name review` prints `"exists":true`; M16), so the run can carry it forward or take it to empty. Skip only when there are no findings and no page yet.

**When the gate fires, load the page rules now**, through the Skill tool: `.agents/skills/review-page/SKILL.md`, and render per them: the shell, the payload, the `--no-abs` decision and how the page reaches the user all live there.

For direct calls to this skill, pass `--name review --stable` to the helper (the standing page, per the page rules), set `lenses` to `["security-audit"]` and each finding's `specialist` to `security-audit`, and omit the `chips` array (single-specialist context). The audit has its own lens token on purpose: sharing `security` with the change-scoped review would let the next small code change report every unfixed audit finding as resolved without re-examining it.

### Security Architect Check

<guidelines>

After the standard audit, step back and evaluate as a staff security architect:
- **Whole-system view?** - Across all entry points, is there a consistent authentication and authorization story, or are there gaps?
- **Secrets and crypto posture?** - Anything hardcoded, anything weak, anything that needs a history scan or a real secret manager?
- **What can this audit NOT see?** - Which risks live in runtime, config, or dependencies, and did I route them (CVEs -> `/review-deps`) or flag them as needing another tool rather than passing silently?
- **Biggest single risk?** - If the team fixes one thing this week, what is it?

</guidelines>

<rules>

## REMEMBER: The review phase reports and never edits files; findings are audited before the report (M2) and the auto loop applies fixes after it, both governed by `.agents/tk/skills/shared/hitl-loop.md`.

</rules>

## HTML Output Rules

When to render and the temporary-folder steps are in the report rules loaded before the audit; how a page reaches the user is in the page rules loaded at the gate. Nothing is pasted here.
