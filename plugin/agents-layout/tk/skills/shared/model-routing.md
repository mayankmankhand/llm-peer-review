# Models and helpers in this tool

Shared reference for every skill that starts a helper. Skills point here; they never restate it.

## The rule

Every stage and every helper runs on the model this session uses. Nothing here picks a model: no helper is moved to a cheaper or a stronger one, and a model word in a skill does not apply.

- **A judge never sees this conversation.** The skeptics of the double-check, the fix verifier, the plan critic, the design critic and comparer and the decision checker each start fresh, with only the prompt the skill gives them. The canary rule in `AGENTS.md` checks it.
- **The session never switches model in the middle of a run.**

## The roster

Each helper has a file: `.codex/agents/<name>.toml` in Codex, `.agents/agents/<name>.md` in Antigravity, `.gemini/agents/<name>.md` in Gemini CLI. The file sets how hard the helper thinks. The model is the session's.

| Helper | Thinking | Used by |
|---|---|---|
| `review-code-finder`, `review-ux-finder`, `review-copy-finder`, `review-security-finder`, `review-plan-finder`, `review-commands-finder` | medium | the review's reviewers, and the direct run of the matching review skill |
| `review-browser-finder`, `review-deps-finder` | medium | the review only; the direct runs are single-pass |
| `audit-skeptic` | high | the double-check of every finding |
| `fix-verifier` | high | the separate check of each fix |
| `plan-critic` | high | the plan stage, before the plan is shown |
| `design-critic`, `design-comparer` | high | the build stage's design steps |
| `decision-checker` | high | every landing |
| `index-mapper` | medium | the map builder |
| `correction-extractor` | low | nothing here: the corrections log is built in Claude Code only |

No helper can be locked out of writing here, so every helper runs inside the write-guard, as `AGENTS.md` says.

## Model modes

Models in this tool: every stage and every helper runs on the model this session uses. Claude Code's model modes (best, fit, cheap) and its tested model choices are left out of this copy.

## Guardrails

1. **Answers in a fixed form.** Every helper returns a form that can be checked (finding lines, fixed blocks), so a weak or broken answer is seen, never silent.
2. **One more start, at most.** When a helper's answer is weak or broken, start that one helper once more with the same prompt.

## Fallback

When a named helper has no file, start a plain helper with no helper file and give it, in the prompt, what the skill says that helper loads first.

## Tested and revoked

Models in this tool: every stage and every helper runs on the model this session uses. Claude Code's model modes (best, fit, cheap) and its tested model choices are left out of this copy.

## Decision models, tested

Models in this tool: every stage and every helper runs on the model this session uses. Claude Code's model modes (best, fit, cheap) and its tested model choices are left out of this copy.
