# Model Routing (subagent pins)

Shared reference for every command that spawns a subagent. Decided from a toolkit audit ("pin down, inherit up") and live run transcripts. Call sites quote this rule or point here; they never restate it.

## The rule

**Pin down, inherit up, never pin the judges or the code-writers.**

- **Finders may pin one tier down, once a receipt says they can.** A finder reads material and reports findings that a stronger judge audits afterward, which is what makes a cheaper finder thinkable at all. It is a candidate, not an entitlement: guardrail 3 decides, and "Tested and revoked" below lists each pin it has taken back. The review specialists and the index chunk mappers are the finders; the roster below records where each one actually landed.
- **Judges and synthesis inherit.** The M2 skeptics and voters, the M3 verifier, and all main-loop orchestration run on the session model. A judge never runs below the tier of the work it judges: a weaker judge cannot reliably recognize quality above its own ceiling. The strong audit is exactly what makes cheap finders safe - a weak finding from a pinned finder dies in the session-model audit before the user sees it.
- **Code-writers never pin.** `/execute` implementation agents edit real files; they stay on the session model.
- **The main loop never pins.** Every model keeps its own prompt cache, so a main-loop model switch forces an uncached re-read of the whole conversation, twice (switch and revert). Subagents build their context from scratch, so pinning them costs nothing.

## The roster

The pin lives in agent frontmatter under `.claude/agents/`, never in prose. A prompt's user-facing message is not enforcement; frontmatter is applied by the harness on every dispatch. Call sites dispatch by the literal `subagent_type=` value written in the command; under the plugin those values carry the plugin prefix, which the generator writes, so the names in this table are the unprefixed source names.

| Agent | Model | Effort | Tools | Used by |
|---|---|---|---|---|
| `review-code-finder`, `review-ux-finder`, `review-copy-finder`, `review-security-finder`, `review-plan-finder`, `review-commands-finder` | opus | medium | Read, Grep, Glob | `/review` Phase 2 dispatch; the direct-run fan-out of the matching `/review-<kind>` skill, except security, whose direct run is single-pass; `/review-full` fans out to the code, plan, ux, and security finders |
| `review-browser-finder`, `review-deps-finder` | opus | medium | Read, Grep, Glob, Bash | `/review` Phase 2 dispatch only: the direct `/review-browser` and `/review-deps` runs are single-pass. Bash because Browser QA drives `browse.js` and Dependency Security runs `npm audit`, `npm outdated`, `gh api` |
| `audit-skeptic` | inherit | high | Read, Grep, Glob | M2 tier 2 shards and tier 3 voters, every runner |
| `fix-verifier` | inherit | high | Read, Grep, Glob | M3 judgment re-verification, every runner |
| `plan-critic` | inherit | high | Read | `/create-plan` critic loop before the approval stop |
| `design-critic` | inherit | high | Read | `/execute` design steps (M15) |
| `design-comparer` | inherit | high | Read | `/execute` design steps: the side-by-side judge whose verdict keeps or reverts each round (M15) |
| `decision-checker` | inherit | high | Read | `/merge` at every landing: the fresh reviewer whose verdict on contradicting decisions stops the landing or lets it through |
| `index-mapper` | sonnet | medium | Read, Grep, Glob | `/index` Step 3 chunk analysis |
| `correction-extractor` | haiku | low | Read | `/document` capture stage |

Models in this tool: every stage and every helper runs on the model this session uses. Claude Code's model modes (best, fit, cheap) and its tested model choices are left out of this copy.

Every agent in the roster declares a `tools` list granting no Edit, Write, or NotebookEdit: a finder that could edit would apply changes before the M2 audit judged them, bypassing the loop, and a judge that could edit would be a fixer. Bash appears only where the job runs tooling (the browser and dependency finders). The skeptic and the verifier have none, on purpose: every check is run by the runner, never by a judge. `index-mapper`, which only reads its chunk, has none; neither does `correction-extractor`, which reads only the pre-filtered candidate list handed to it, nor `design-critic`, `design-comparer`, `plan-critic`, and `decision-checker`, which read only the artifacts they are handed (no Bash, so they cannot go looking for the code they are judging).

Everything else inherits: `/execute` implementers, `/security-audit` area agents, ad hoc research subagents, and every main-loop stage. When dispatching an inherit role, omit the model parameter entirely rather than pinning a top-tier ID - a hardcoded top-tier pin goes stale across model generations and can be blocked by an org policy.

Models are named by alias (`sonnet`, `haiku`), never by dated model IDs, so the roster tracks each current generation without edits.

## Model modes

Models in this tool: every stage and every helper runs on the model this session uses. Claude Code's model modes (best, fit, cheap) and its tested model choices are left out of this copy.

## Guardrails

1. **Structured output contracts.** Every worker in the roster returns a checkable format (JSONL findings, fixed module blocks), so weak or malformed output is visible rather than silent. This holds whether or not the worker is pinned: a malformed return is the cheapest signal either way, and the A/B that revoked the review pin caught one.
2. **Bounded re-dispatch.** When a roster worker's output is weak or malformed, re-dispatch that one worker once - on the session model when it ran on a cheaper one (a pin, or its mode's `sonnet`), on the same model when it already ran on the session model (there is nothing above it to escalate to). Bounded worst case: one extra spawn.
3. **A/B receipt before a new pin ships.** Any new pin is validated once: the same diff reviewed twice in report-only mode (pinned and inherited, same session model, same build and same Claude Code version in both runs), post-audit survivors compared. The pin ships only when the pinned run misses nothing real.
4. **Rollback is one line.** Change the agent file's `model:` or `effort:` line, and its roster row with it; `model: inherit` puts a helper back on the session model. `scripts/test-model-roster.js` fails when the two disagree or the `model:` line is missing.

## Fallback

If a named agent type from the roster is unavailable, first check registration: an agent added by a plugin install or update, or a file written to `.claude/agents/` mid-session, is not dispatchable until the session reloads it (verified 2026-09-12: two probes ninety seconds apart could not find a freshly written agent file; a fresh process saw it at once). Still unavailable (an older copy-install that predates `.claude/agents/`, or a downstream project running the toolkit from before the agent existed): dispatch `subagent_type=general-purpose` carrying exactly the model a dispatch of that agent would carry - for a finder, `index-mapper` or `correction-extractor` its `models.perRole` value, for a judge no model parameter at all (a call with no model follows `CLAUDE_CODE_SUBAGENT_MODEL` when a user has set it, the same way an agent file with no model line does: measured on Claude Code 2.1.289) - plus whatever the agent would have preloaded, pasted into the prompt: a finder's `review-<kind>-criteria` and `dispatch-contract` skills (paste the fragments each one includes, listed in the orchestrator's Phase 2, never the SKILL.md file itself: an include line does not expand when pasted), a skeptic's or verifier's M2 or M3 instruction, a critic's or the comparer's fixed prompt. Mirroring the roster is what keeps behavior identical on old and new installs. A tier invented at the call site drifts from the roster the way prose pins did: the roster, not the call site, decides.

## Tested and revoked

Models in this tool: every stage and every helper runs on the model this session uses. Claude Code's model modes (best, fit, cheap) and its tested model choices are left out of this copy.

## Decision models, tested

Models in this tool: every stage and every helper runs on the model this session uses. Claude Code's model modes (best, fit, cheap) and its tested model choices are left out of this copy.
