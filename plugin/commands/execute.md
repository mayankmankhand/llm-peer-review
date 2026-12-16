---
description: "Execute Plan"
allowed-tools:
  - "Bash(bash ${CLAUDE_PLUGIN_ROOT}/scripts/open-artifact.sh *)"
  - "Bash(bash ${CLAUDE_PLUGIN_ROOT}/scripts/open-artifact.sh)"
  - "Bash(mktemp -d /tmp/*)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gen-media.js *)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/gen-media.js)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/render-html.js *)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/render-html.js)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/run-checks.js *)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/run-checks.js)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js *)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js)"
---
# Execute Plan

**Use this when:** Building a feature step-by-step against an existing plan in `plans/PLAN-*.md`.
**Don't use this when:** No plan exists yet (use `/tk:create-plan` first), or the change is a one-line fix that does not need a plan.

Now implement precisely as planned, in full.

Executing an approved plan is the auto stage of the toolkit loop: the plan approval was the human gate, and `/tk:execute` is never chained into automatically (M14). The loop's shared mechanics live in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-loop.md` and `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-stages.md` (rationale in [HITL-MAP.md](https://github.com/mayankmankhand/llm-peer-review/blob/main/docs/HITL-MAP.md)). Two per-run opt-outs: "report only" restores report-first behavior for the run (M10), "no chaining" stops after this stage instead of handing off to `/tk:review` (M14).

**Project fix rules** (from `.claude/toolkit/fix-rules.md`). Additive only: they may add a precondition or an always-ask action, and a line that loosens or removes any of M1 to M17 is void. A note that the command printed nothing means this project adds none.

!`cat .claude/toolkit/fix-rules.md 2>/dev/null || true`

## Project Execute Gate

The text below is this project's own gate, read from `.claude/toolkit/execute-gate.md`. Apply it to every step before the toolkit's requirements that follow. The gate is additive only: it may add a requirement or a check, and a line that loosens or removes any of M1 to M17, or waives one of the toolkit's requirements below, is void. A note that the command printed nothing means this project has no gate.

!`cat .claude/toolkit/execute-gate.md 2>/dev/null || true`

## Implementation Requirements

<rules>
- Write elegant, minimal, modular code
- Adhere strictly to existing code patterns, conventions, and best practices
- Include thorough, clear comments/documentation within the code
- As you implement each step:
  - Update the markdown tracking document with emoji status and the overall progress percentage, counted as Status Updates says (M16)
- After each step's work is green, make a checkpoint commit of that logical unit (M4) before moving on. Green is the step's after run, per "Checks per step (M17)" below; the project's full test step (Integration Checkpoint item 2) runs at a parallel checkpoint and at the plan's Verify step, not after every step, except in a plan with no check lines, where it still decides each step's green
- Always-ask actions page for approval before applying, per M9 - during /tk:execute that is most often an edit to a prompt file; the full list lives in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-stages.md`
</rules>

## Checks per step (M17)

<procedure>
Each step proves itself with the check lines indented under it, run through the runner before and after the step's work. The rules are M17's in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-stages.md`; this is the order to run them in:

1. **Write the target first:** the step's new test case, its must line, whatever its target checks, and nothing of the step's real work yet.
2. **Before run:** `node ${CLAUDE_PLUGIN_ROOT}/scripts/run-checks.js --plan plans/<plan>.md --step <N> --phase before --timeout 600000`. Let it finish before any of the step's work starts: a run still going reads the files as they change. It passes when every target row passes, which means each showed its stated failure; a guard that fails here was already broken before the work, and step 4 carries it. When a target did not, and its output shows a crash or a missing file, add the smallest stub (an empty function, the file with no content) and run before once more; when it still does not show its stated failure, the check or its reason is wrong: fix the plan line (this counts against the step's 3 attempts) and record the change in the plan's Outcomes. A lint problem or a refused command stops the run with one line on stderr and nothing run; fix the plan line and run again.
3. **Do the step's work, then the after run:** the same command with `--phase after`. The step is green when every target passes without a flake and every guard passes, apart from the guards step 4 carries. A failing row is read through its `detail` and its saved `stdoutFile` with `grep -nE '^not ok|FAIL|Error' <file> | head -30` (M16), and each fix attempt iterates against that output. A green after run prints `next`, the next step's before command: run it right after writing that step's target (item 1), before any of its work.
4. **Flags:** a row marked `flaky` failed, then passed when run again, and stays a fail (M5). When it is the step's own new check, fix it within the step's 3 attempts. When it is an older check, or a guard that already failed in the before run, or any row marked `slow` that passed (one that ran out of time failed), write a `[check]` line into the plan's `## Must-check for review` section in M14's shape, naming the record that shows the flag (`reports/checks/<plan>/step-<N>/<phase>/results.json`), and carry on. A phase run clears its folder, so before running a phase again that showed a flag, copy its folder to `reports/checks/<plan>/step-<N>/flags/<phase>-<n>/` and name the copy instead.
5. **When the after run refuses:** the runner refuses an after run, with nothing run, when the step's before record cannot prove it (the before run was skipped, or came after the work), names each reason on stderr, and keeps a record of the miss. Repair it at the step, before anything else, while the work is uncommitted. When every file the step's checks read is in the project: first look in `reports/checks/<plan>/step-<N>/set-aside/`, and copy any files already there back into the project, since they are the work from an attempt that stopped or failed. Then copy each file the work changed or created into that folder, keeping its path (beside the miss record, so a session that stops partway leaves the work where the next one looks); put back each changed file's last saved version with `git checkout HEAD -- <file>`, empty each new file with `cp /dev/null <file>`, and restore each file the work deleted; when one file holds both the target and the work, put back its saved version and write the target into it again. Take the before run, which follows item 2 as written (a crash or a missing file gets the smallest stub and the before run again; a target that already meets its after expect means part of the work is still in place, so set that part aside too). Copy the work back, confirm each file matches its set-aside copy with `diff -q` (no output means identical), and take the after run. Never use `git stash`: its stack is shared by every side copy of the repo. Each repair attempt counts against the step's 3 attempts, and running out is a hard stop that asks the owner, per "When to Stop". Then say in one line that the step's before run was missed and redone. When a check reads something the copy cannot put back (a live service, a remote design file), stop and ask the owner: redo the step (undo the work, take the before run, do the work again), or accept it unproved, which you record by running after again with `--owner-accepts '<their words>'` (single-quoted, each `'` written as `'\''`); the step then stays unproved at the hand-off, with their words in its reasons.

A plan with no check lines at all (`grep -cE '^ *- Check( +(target|guard)\b| *:)' plans/<plan>.md` prints 0; written before M17) runs the way it was written: after each step, the full test step (Integration Checkpoint item 2) decides green.
</procedure>

## Read Past Lessons

**Session context (fast path):** Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js` once. It returns a single JSON with `lessons` (exists, content, hasDetail) and `newestPlan` (the most recently modified `PLAN-*.md`, used in Status Updates below). Use these instead of separate reads. **Fallback:** if the script is missing or errors, do the manual reads instead - behavior is identical.

**Model check:** the same JSON's `models` says how this plan is meant to be built. When `models.source` is `plan`, `models.buildModel` is `opus` with `models.buildModelApplies` at `above-opus`, and you are running above Opus, say in one line: "This plan's Models line is <mode>, which builds on Opus when the session runs above Opus; this session runs <your model>. To match it, start a new session, run `/model opus`, then `/tk:execute`." On Opus or below say nothing: nothing runs above the model the session started on, so this session builds it. Then carry on: the line is a note, not a stop.

Before implementing, use the lesson index from the JSON (`lessons.content`, one line each; if the script was unavailable, or `content` is absent because the index is over 8 KB, read `LESSONS.md` directly). If a lesson is relevant to the code you are about to write, open its full write-up in `LESSONS-detail.md` first, so you do not repeat a past mistake. If `LESSONS-detail.md` is absent (`lessons.hasDetail` is false), `LESSONS.md` holds each lesson in full, so its content is already the whole file; `/tk:document` creates the detail file from the seed before it writes the next lesson, so the index stays short.

## Parallel Steps

When the plan has steps tagged `[parallel]`, follow these rules:

<conditions>
### Pre-flight Check
Before spawning parallel agents, list the files each agent will touch. If any files overlap between agents, downgrade the overlapping steps to `[sequential]`. Non-overlapping steps can still run in parallel.

### Kickoff Announcement
Before starting parallel work, tell the user what each task will do:
> "Running two tasks in parallel: Task 1 does [X], Task 2 does [Y]."
Then start. Do not wait for a reply: executing an approved plan is the auto stage, and spawning agents for approved steps is not a page (M1).

### Agent Contract
Each parallel agent must:
1. **Declare touched files** - list every file it will create or modify
2. **State assumptions** - what it expects to be true about the codebase
3. **Provide an integration checklist** - what the next step needs to verify
4. **Carry the retry bound** - the prompt that spawns it must include the same rule from When to Stop: max 3 fix attempts per step, iterating against that step's verification output, then stop and report the blocker
5. **Carry its step's checks** - the prompt includes the step's before and after commands from "Checks per step (M17)" (`--step <N> --phase before`, then `--phase after`), and the agent runs them in that order; each step's records land in its own folder, so parallel steps never share one. The agent reports each flag step 4 of that section names, with its record, and the Integration Checkpoint writes the `[check]` lines. It repairs a refused after run the same way (item 5 of that section), setting aside only the files its own step declared, and ignores `next`; a refusal it cannot repair, it reports with the runner's line, and the main loop asks the owner at the Integration Checkpoint

### Integration Checkpoint
After all parallel steps finish, always run a sequential checkpoint:
1. Merge results into the codebase
2. Run tests (the project's full test step; the plan's Verify step runs it too): when `.claude/toolkit/checks.json` exists, `node ${CLAUDE_PLUGIN_ROOT}/scripts/run-checks.js --checks .claude/toolkit/checks.json --out <out> --timeout 600000 --rerun-failures --full` (a suite can take minutes; the runner's default is two) is green when its JSON has `summary.fail` 0 and `summary.error` 0; a row marked `flaky` stays a fail, unless the failing case in its kept first run (`<out>/first-run/<id>.txt`) is an older check, which becomes a `[check]` line as "Checks per step" says, as does a row marked `slow` that passed. In a plan with check lines, `<out>` is a folder inside the project, so the review can read what a `[check]` line names: `reports/checks/<plan>/checkpoint-<K>/` at the K-th parallel checkpoint, `reports/checks/<plan>/step-<N>/full/` at the Verify step N; otherwise it is `<scratch>`. When `.claude/toolkit/checks.json` does not exist, write the ecosystem default as a one-entry checks file with the Write tool, `[{"id": "tests", "check": "npm test --if-present", "expect": {"exit": 0}}]` into `<scratch>/checks.json` for a project with a `package.json`, the same row with `pytest -q` as its check when `pyproject.toml` or `pytest.ini` exists, and run the same call on it (the runner saves the log itself; a `>` redirect would prompt in default permission mode); when `grep -c 'no test specified' package.json` prints `1` the project still carries npm's stock placeholder, so treat it as no tests; with neither file, or the placeholder, skip with one digest line. A failure is read with `grep -nE '^not ok|FAIL|Error' <file> | head -30` over the `stdoutFile` each failing row names (`<out>/tests.txt` on the fallback path), never the whole log (M16). `--full` keeps the step's cost: the runner records each run's time and skips a run when nothing changed since the last passing one. A skipped run (its JSON carries `skipped`) is that passing run, so it is green: quote its `skipped.note` in the digest. Add `--no-skip` when something the tests read changed outside the tracked files (installed packages, ignored settings, git tags or branches): the skip cannot see those. When `flags.grew` is 1, the run took over 1.5x its baseline: add one digest line with both times, `cost.baselineMs` then `cost.ms`. `<scratch>` is a fresh folder made per "Temporary folders" in the inlined `html-outputs.md`, prefix `execute-tests`.
3. Resolve inconsistencies between parallel outputs
4. Update the plan status
</conditions>

## Design Steps

When the plan's UI/UX Design section carries a load level of new or improve, the step that builds that surface is a design step. The loop it runs is the "loop procedure" in the `design-rules` skill, bounded by M15 in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-stages.md`; load the skill through the Skill tool (`Skill(tk:design-rules)`) when the step starts and cite it rather than restating it. What is specific to `/tk:execute`:

<conditions>
- **Pre-flight:** a design step is downgraded to `[sequential]` the same way overlapping files are, so it runs in the main loop. A spawned agent cannot dispatch the critic, cannot page, and must not drive the browser.
- **Read the profile first:** `DESIGN-PROFILE.md` (Design system, Allowed variance, Baseline images) before the first round.
- **Divergence:** a critic-round change that would leave the allowed set raises the divergence page from the fragment; the answer lands in the plan's Divergence allowed row.
- **Media:** run `node ${CLAUDE_PLUGIN_ROOT}/scripts/gen-media.js` through the Bash tool with the tool's maximum timeout; the exit codes and what each one means are in the fragment's Techniques 4 and 5.
- **Records:** checkpoints per M15, round 0 being the build itself; each round's record and the kept round land in the plan's Outcomes, as the fragment's digest lists them. The loop's open gaps land in the plan's `## Must-check for review` section (M14), with the kept version's screenshot saved to `reports/design/<surface>-final.png` for the `[design]` lines to point at.
- **Bounds:** the 3-attempt retry bound in When to Stop covers build failures; the design rounds are M15's and never borrow from it.
- **Registration:** the critic is the `design-critic` agent and the side-by-side judge is the `design-comparer` agent, both dispatched by name. When the type is not found, run `/reload-plugins` once (an agent added by a plugin install or update, or written this session, registers only after a reload) before falling back per `${CLAUDE_PLUGIN_ROOT}/skills/shared/model-routing.md`.
</conditions>

## When to Stop

<rules>
If you hit a critical blocker, **stop executing** rather than push through a broken plan, and instead:
1. Explain what went wrong and why, what the options are, and a recommended default
2. Suggest re-running `/tk:create-plan` with what you've learned

A blocker still unresolved within the retry bound is a hard stop that pages the human (M1 in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-loop.md`): phrase it as a decision a non-engineer can make. A step the page asks the user to take in their own setup (a command, a menu path, a setting) is checked to exist there first, or marked as from memory (Self-Service, "Check at the source", in the toolkit reference).

**Critical blocker examples:** the plan assumed an API supports a feature it doesn't, a core dependency is incompatible with the project, or the planned architecture can't work as designed.

**Not a critical blocker:** a typo, a syntax error, a small refactor needed, or a step that takes longer than expected. Fix these and keep going - within the retry bound below.

**Retry bound (small failures):** max 3 fix attempts per step, and a plan's Verify step counts as a step under this same bound. The budget is shared, not fresh: if a failure already used its 3 attempts inside a step, it does not get 3 more when the same failure resurfaces at the Verify step. Each attempt must iterate against that step's verification output (its after run, or the full test step at a checkpoint or the Verify step: a failing check's `detail` and its saved file from the runner, read with the grep "Checks per step" names; M16), not guess blindly. If the 3rd attempt still fails, treat it as a critical blocker: stop and follow the two steps above.
</rules>

## Status Updates

<procedure>
Find the plan file in `plans/`: use `newestPlan` from the session-init JSON (the most recently modified `PLAN-*.md`). If the script was unavailable, find the most recently modified `PLAN-*.md` yourself. Also check the project root for `PLAN-*.md` files.

**Record where the run starts.** Before the first step's work, run `git rev-parse HEAD` and write its output into the plan header as the line `**Start commit:** <sha>`, directly under `**Overall Progress:**`. Write it once: when the line is already there, a resumed run leaves it as it is. Every green step is committed (M4), so the chained review needs this range; uncommitted work alone would show it nothing. A plan that already has a finished step but no start line gets none: the chain check below fails on that condition and names the next step.

After completing each step, update the plan file:
- Change 🟥 to 🟨 when starting a task
- Change 🟨 to 🟩 when completing a task
- Update the overall progress percentage at the top: 🟩 steps over all steps, from two counts, `grep -cE '^- \[[ x]\] 🟩 \*\*Step' plans/<PLAN>.md` over `grep -cE '^- \[[ x]\] (🟥|🟨|🟩) \*\*Step' plans/<PLAN>.md`, times 100 and rounded down (M16)
- After the last step and before Outcomes, run the goal check (M14): read the plan's `**Exploration summary:**` line and that summary's `## Goal and check` section, and run the check its kind names, `node ${CLAUDE_PLUGIN_ROOT}/scripts/run-checks.js --plan <the summary> --step 1 --phase after --timeout 600000` for a `command`, `/tk:review-copy <file> <the goal sentence>` through the Skill tool for a `reader`, a question in words for the `owner`. Write the `- Goal check:` line M14 gives into Outcomes for every kind, `none` included. A goal still unmet after M14's two more rounds is M14's three-way question, and nothing chains. A plan with no summary line, or a summary with no goal section, has no goal check
- After all steps are complete, fill in the plan's `## Outcomes` section with what changed, deviations, and key decisions made during execution, and name each step the tally marks `repaired`, a before run missed and redone at the step

**Re-render the plan's HTML view** at each step boundary, once the markdown status is updated (not after every subtask, so a long step does not spend its time re-rendering). Rebuild the same payload `/tk:create-plan` built, carrying each step's current `status` (`todo` | `doing` | `done`) and the real `progress`. Write it as `data.json` in a fresh folder made each time with the prefix `plan-render`, per "Temporary folders" in `${CLAUDE_PLUGIN_ROOT}/skills/shared/html-outputs.md` (inlined at the end of this file), so two projects rendering at once never share a payload; that folder is `<render-dir>` below. Check the publish gate first (see **"Render for the viewport"** in `${CLAUDE_PLUGIN_ROOT}/skills/shared/html-viewing.md`): when this session can publish, add `--no-abs` to the command below, as `/tk:create-plan` did for the first render. Then run the helper with the same stable name:

```bash
node ${CLAUDE_PLUGIN_ROOT}/scripts/render-html.js --shell plan --name PLAN-<basename> \
     --out-dir plans --stable --data <render-dir>/data.json
```

`--stable` replaces the file in place, so the page keeps its URL. The markdown stays the source of truth; this page mirrors it.

The re-render rewrites the local file only, so republish it too: look the page up with `node ${CLAUDE_PLUGIN_ROOT}/scripts/render-html.js --index-url --name PLAN-<basename>`, publish the re-rendered file to that URL when one comes back (a new page when none does), and record the publish with `--index-add`, exactly as `/tk:create-plan` does under "Viewing the Artifact" in `${CLAUDE_PLUGIN_ROOT}/skills/shared/html-viewing.md`. Without the publish the hosted page stays at the state it was created in, which is the frozen page this step exists to prevent. A session that cannot publish stops at the local re-render.

A stable URL whose content has gone stale is worse than no page.
</procedure>

---

## Chain Into /tk:review (M14)

Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/session-init.js --chain execute` (M16); M14 is authoritative for the conditions, and the script decides the countable ones: the plan at 100%, every step proved or noTarget in its tally, a commit after the start, no file the plan committed modified again, and the goal check of the summary the plan names met (`goal-check`). On `pass`, announce the handoff in one line ("Execution complete, so I'm moving on to `/tk:review <start>..HEAD` by myself. Say \"no chaining\" to stop here.") and invoke `/tk:review` through the Skill tool with the `handoff.range` it printed, the range from the plan's `**Start commit:**` line to HEAD: this run committed every step, so uncommitted work alone would show the review nothing. On a fail, stop and say the condition the script printed and the next step (M14); a plan with no start line fails its `start-commit` condition, and the next step is for you to type `/tk:review` with no argument, which covers the newest unpushed commits. A plan with no check lines at all (the grep at the end of "Checks per step" prints 0; M16) fails `steps` with every step `missing`, because a step with no check line has no record to tally, not because its work fell short: say so, and when `steps` is the only condition that failed, the next step is for you to type `/tk:review` with the `handoff.range` it printed.

**Do not chain** when either brake is engaged, which the script shows as a step left unproved:

- The critical-blocker path above fired. A blocker is a hard stop that pages the human (M1); chaining past it would review work that was never finished.
- A step exhausted its 3-attempt retry bound. Same reasoning: the bound exists to stop the run, not to hand a broken state to the next stage.

In both cases, stop and page as described above, quoting the condition the script printed. The chain resumes only after the human decides what to do.

Saying "no chaining" on this run stops here (M14). That is a different opt-out from "report only" (M10), which governs whether findings get auto-fixed rather than whether the next stage fires.

## HTML Output Rules

Every HTML decision above (whether to render, `--no-abs`, publish or open locally, record the publish) is governed by the shared rules fragments, inlined here so they are in context when the render runs.

!`cat "${CLAUDE_PLUGIN_ROOT}/skills/shared/html-outputs.md"`

!`cat "${CLAUDE_PLUGIN_ROOT}/skills/shared/html-viewing.md"`
