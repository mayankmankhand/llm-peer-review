# Models and helpers in this tool

Shared reference for every skill that starts a helper. Skills point here; they never restate it.

## The rule

Every stage runs on the model this session uses. In Codex the cycle's model mode starts the reviewers and the map helper on the model Claude Code's mode would give them, read through the tier map ("Model modes" below); every other helper, each judge among them, runs on the model this session uses. In Antigravity and Gemini CLI no mode moves a helper.

- **A judge never sees this conversation.** The skeptics of the double-check, the fix verifier, the plan critic, the design critic and comparer and the decision checker each start fresh, with only the prompt the skill gives them. The canary rule in `AGENTS.md` checks it.
- **The session never switches model in the middle of a run.**

## The roster

Each helper has a file: `.codex/agents/<name>.toml` in Codex, `.agents/agents/<name>.md` in Antigravity, `.gemini/agents/<name>.md` in Gemini CLI. The file sets how hard the helper thinks. A Codex helper file names no model: the helper runs on the session's model unless its start passes one ("Starting a helper" below).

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

Each cycle runs in one of three modes, best, fit or cheap. A mode moves only the reviewers (the eight `review-<kind>-finder` helpers) and `index-mapper`, and only in the review, the full review and the map builder; the direct run of one review skill keeps its reviewers on the model this session uses.

**Codex.** The modes are Claude Code's, read through the tier map below. Best starts the reviewers on the model this session uses, fit on the Opus tier, cheap on the Sonnet tier, and `index-mapper` runs on the Sonnet tier in every mode, as in Claude Code. Every judge runs on the model this session uses in every mode.

**Antigravity and Gemini CLI.** All three modes come to the same thing: every helper runs as its helper file says, and no start passes a model. The explore skill does not ask the Models question in these tools, and a plan's `**Models:**` line reads `fit`.

**The tier map in Codex, strongest first:** `fable` is `gpt-6.3-astra`, `opus` is `gpt-6.2-sol`, `sonnet` is `gpt-6.1-terra`, `haiku` is `gpt-6-luna`. The owner set it on 2026-12-17, on Codex 0.178.0-alpha.5.

**The question's note in Codex:** best: the reviewers on this session's model. fit: the reviewers on gpt-6.2-sol. cheap: the reviewers on gpt-6.1-terra. The map helper runs on gpt-6.1-terra and the judges on this session's model in every mode.

**Which modes are the same in Codex.** No helper starts above this session's model (rule 1 under "Starting a helper"), so which modes match depends on this session's model: on `gpt-6.3-astra` all three differ; on `gpt-6.2-sol` best and fit are the same; on `gpt-6.1-terra`, `gpt-6-luna` or a model not in the map, all three are the same.

**Starting a helper.** `node .agents/tk/scripts/session-init.js` resolves the mode as the skills say (a `mode:<m>` word, else the newest unfinished plan's `**Models:**` line, else fit) and prints, for each helper, `models.perRole` as the tier Claude Code's mode gives it (`opus`, `sonnet` or `haiku`) or `session`. In Codex:

1. A reviewer or `index-mapper` whose value is a tier starts with the helper start's `model` set to that tier's model in the map above, exactly as written there. Pass it only when that model sits below this session's model in the map. When this session's model is that model, sits below it, or is not in the map, start the helper with no model: it then runs on this session's model.
2. A helper whose value is `session` starts with no model.
3. A judge never takes a model, in any mode. The skeptics of the double-check, the fix verifier, the plan critic, the design critic and comparer and the decision checker always start with no model.
4. When Codex refuses the model name (it checks a name against the models this account has), start that helper once more with no model, and say so in one line: "`<helper>` ran on this session's model: Codex refused `<name>`."

In Antigravity and Gemini CLI, start every helper with no model.

**The scored runs.** Full Codex reviews of one practice project with planted bugs measured this session's model and two cheaper ones; the second practice project was not run. The table is in the toolkit's install guide, "How well Codex reviews". No cheaper model met the bar: their reviewers' answers were often unreadable and were redone on this session's model. The tier map was set by the owner, not by the runs.

## Guardrails

1. **Answers in a fixed form.** Every helper returns a form that can be checked (finding lines, fixed blocks), so a weak or broken answer is seen, never silent.
2. **One more start, at most.** When a helper's answer is weak or broken, start that one helper once more with the same prompt.

## Fallback

When a named helper has no file, start a plain helper with no helper file, with the model the named helper would take ("Starting a helper" above), and give it, in the prompt, what the skill says that helper loads first.

## Tested and revoked

Claude Code's tested model choices are left out of this copy. What Codex's scored runs measured is under "Model modes" above.

## Decision models, tested

Claude Code's tested model choices are left out of this copy. What Codex's scored runs measured is under "Model modes" above.
