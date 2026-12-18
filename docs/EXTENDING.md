# Extending the Toolkit

How the toolkit fits around a workflow you already have, what its files are and where they live, how parallel worktrees work, and what you can customize.

## Already Have Your Own Workflow?

The toolkit now runs as a **loop** rather than a set of one-shot commands, and that is the change most likely to affect you if you arrive with your own commands, scripts, or way of working.

**What "a loop" means here.** The old behavior was report-first: a command found problems, showed you a list, and waited. The new behavior is that a command finds problems, checks them, fixes the ones that survive the check, verifies the fixes, and hands off to the next stage on its own. You type `/explore` and approve the plan. The rest runs. Two phrases take control back: say **"report only"** on a run you start and it reports without changing anything (for the review that chains from `/execute`, see [The loop and its two brakes](COMMANDS.md#the-loop-and-its-two-brakes) in the commands guide), or **"no chaining"** and it finishes that one stage without starting the next.

You do not have to give up what you already have. The loop is a pattern you can add to your own commands, and the rest of this section is how to do that safely, followed by what to check so your files survive an upgrade.

### Adding the loop to your own workflow

Automatic fixing is only safe because of what sits around it. If you take the "fix it automatically" half without these, you get the risk with none of the protection. In rough order of how much they matter:

| Add this | Why | Check your command |
|---|---|---|
| **An escape phrase** | Some runs you want to look before anything moves | Does your command honor "report only" by producing its report and changing nothing? If the phrase does nothing, you have no brake |
| **Proof attached to every finding** | A finding with no proof cannot be checked, so fixing it is guesswork | Does each finding carry a read-only command someone could run, plus a line saying what that output showed? |
| **A second opinion before the fix** | The thing that found a problem is the worst judge of whether it is real | Does anything with a fresh view check a finding before it gets fixed? Finder and judge must not be the same actor |
| **A different checker after the fix** | Models favor their own output and will not reliably catch their own mistakes | Does whatever wrote the fix also declare it verified? If yes, that verification is worth very little |
| **A retry limit and somewhere to fall back to** | Unbounded retrying is how an automatic command turns a small problem into a large one | Is there a number on the attempts, and a commit or checkpoint to revert to when they run out? |
| **A deletion guard** | A fix that restores something a person removed on purpose is a correct-looking regression | Before re-adding anything, does your command check whether a human deleted it deliberately? |

The short version: **auto-fixing is a privilege earned by verification.** Add the verification first and the automation second.

### Keeping your own files through an upgrade

**On the plugin (v7.0.0 and later), an update cannot touch your files:** `/plugin update` changes the plugin cache and nothing in your project. What can go stale is the other direction, your files referring to toolkit pieces that moved, and that is what `/tk:upgrade` audits: it reads the [conventions](CONVENTIONS.md) that changed, finds each file of yours behind one, and fixes it through the loop after asking you once. Three habits keep that audit short: refer to toolkit pieces by name (`Skill(tk:<name>)`, `subagent_type=tk:<name>`) rather than by a `.claude/...` path; give your own agents a `skills:` line instead of pasting criteria; and never edit a toolkit script, because the plugin replaces it whole (file an issue instead).

**On a copy-install,** re-running setup is how you get toolkit updates, and it is also where custom work quietly disappears. These are worth checking once, before your next upgrade.

**Do not customize by editing a toolkit file.** Editing `.claude/commands/review.md` to add your own step works until the next upgrade copies the toolkit's version back over it. Put your customization in a file the toolkit does not ship.

**Do not use a name the installer reclaims.** These names were toolkit locations once, so setup backs them up and removes them without checking whose they are:

- In `.claude/commands/`: `review-code.md`, `review-ux.md`, `review-plan.md`, `review-commands.md`, `review-browser.md`, `review-full.md`, `learning-opportunity.md`, `dev-lead-gpt.md`, `dev-lead-gemini.md`
- In your project's top-level `scripts/`: `ask-gpt.js`, `ask-gemini.js`, `browse.js`, `dev-lead-gpt.js`, `dev-lead-gemini.js`
- At the root: `INDEX.md`

**Prefix your own files, or put them in a subfolder.** `.claude/commands/myteam/deploy.md` survives an upgrade byte for byte, and a prefix also protects you from names the toolkit adds in future versions.

**Check your root `package.json`.** Every setup run removes these five dependencies if it finds them: `openai`, `@google/generative-ai`, `@google/genai`, `playwright-core`, `@axe-core/playwright`. They belong to the toolkit and live in `.claude/scripts/` instead. It also removes `ask-gpt` and `ask-gemini` from your `scripts` block, but only when they still point at the retired `scripts/ask-gpt.js` path; a script of your own by that name pointing anywhere else is left alone. If your own code genuinely imports one of the five, re-add it after setup or restore it from the timestamped backup folder setup leaves behind.

**See all of this before it happens.** Run the installer with `--dry-run`. It changes nothing and prints what would happen:

```bash
bash /path/to/llm-peer-review/scripts/setup/setup.sh /path/to/your-project --dry-run
```

Your files listed under "Custom files detected" are safe. Anything under "Managed toolkit files that differ" is about to be replaced.

### Extending a toolkit stage

**On the plugin you cannot edit a toolkit file, and from v7.4.0 you do not need to.** Nine files in `.claude/toolkit/`, a folder that is yours, let your project add its own text to a stage. Each is read when it exists and changes nothing when it does not:

| File | What it adds |
|---|---|
| `review-kinds.md` | Your own kinds of review: rows in the same three columns `/tk:review` uses, each naming an agent of yours under `.claude/agents/` |
| `plan-gate.md` | A gate every plan must pass, read by `/tk:create-plan` before its own requirements |
| `execute-gate.md` | A gate every implementation step must pass, read by `/tk:execute` |
| `fix-rules.md` | Extra conditions before a fix is applied, or extra actions that must always ask you. Additive only: a line that loosens one of the loop's own rules is ignored. `/tk:merge` reads it too, before it lands a PR, so a rule such as "ask before a landing that deletes a file" stops that landing until you say yes |
| `severity-anchors.md` | How severe your own kinds' findings are |
| `do-not-report.md` | Finding categories that are noise in your project, read by the security reviewers right after the toolkit's own list; an entry suppresses a category and never lowers a real severity |
| `checks.json` | Your project's checks, run by `/tk:execute` as its full test step through the toolkit's checks runner, at each parallel checkpoint and at the plan's Verify step, with a failing check run once more so a flaky one shows; in between, each step runs its own checks from the plan's check lines (a plan with no check lines runs the full test step after every step instead). It is a JSON array of `{"id", "check", "expect"}`, for example `[{"id": "tests", "check": "npm test", "expect": {"exit": 0}}]`; `expect` is one of `exit`, `match`, `noMatch` or `lines`, `id` is letters, digits, dot, underscore and hyphen only (the full id rules are under this table), and `check` must start with a word on the runner's allow-list (also under this table). When the file exists it replaces the default test run, so include your test command; a failed or refused check fails that run, apart from an older check that flakes, which `/tk:execute` writes as a must-check line for `/tk:review` instead of stopping, as it does a check that passed but took more than half its time limit (a check that ran out of time is a plain fail) |
| `generated.json` | The files your project rebuilds rather than merges, and the command that rebuilds each, for example `[{"paths": ["plugin/"], "rebuild": "node scripts/build-plugin.js"}]`: `/tk:merge` leaves them out of its lost-work checks and rebuilds them when it lands a PR |
| `issue-labels.md` | Your own questions and labels for `/tk:create-issue`. It replaces the command's lists rather than adding to them, each list only when it has entries: the command asks your questions and applies only labels you list, which matters on GitLab, where a label an issue names is created when it does not exist |

**Keep each pasted file under 28,500 bytes.** `fix-rules.md`, `severity-anchors.md`, `do-not-report.md`, `execute-gate.md`, `plan-gate.md`, `review-kinds.md` and `issue-labels.md` are pasted into a stage whole, and Claude Code cuts any pasted output over about 30,000 bytes to a 2 KB preview without saying so, so the rules near the end would be skipped. `/tk:upgrade` reports a file over the limit (C-19): trim it, or move long detail into another file of yours and leave a line in the pasted one that tells the reader to open it.

**What a check may start with.** The runner is a guard, not a shell: a check runs only when its first word, and the first word after every `|`, `;`, `&&` or `||`, is on the read-only allow-list and the arguments pass that word's own rule. The test entry points are `npm test` and `npm run test`, `lint`, `typecheck` or `check` (also `test:<word>` and `check:<word>`), `npx jest`, `vitest`, `mocha`, `ava`, `tap`, `playwright`, `tsc` or `eslint`, `pytest`, `python -m pytest` (or `python3`), `go test`, `go vet`, `cargo test`, `check` or `clippy`, `make test`, `check` or `lint`, plus `yarn test`, `pnpm test`, `bun test`, `uv run pytest`, `poetry run pytest`, `bundle exec rspec` and `dotnet test`. The readers are `grep`, `sed -n`, `cat`, `head`, `tail`, `wc`, `test`, `diff`, `jq`, `ls`, `find` and a few more plain filters (`rg`, `sort`, `cut`, `uniq`, `stat`, `echo` and the like), each with its writing or executing flags refused (`sed -i`, `find -exec`, `sort -o`, the flags that follow symbolic links while walking: `grep -R`, `rg --follow`, `find -L`, `diff -r`, and the readers that open every file a folder or a list names: `diff` on a folder, `--files0-from`), and the read-only `git` subcommands (`log`, `show`, `diff`, `status`, `blame`, `ls-files` and the other readers; `branch` only as a listing). `node` may run only the toolkit's own `session-init.js`, `merge-findings.js`, `pre-push-check.js` and `upgrade-audit.js`. Anything else, and any redirect, command substitution, subshell, variable expansion, unquoted wildcard (quote a pattern; the runner expands nothing) or path outside the project, is refused before it runs: the check reads as a refused check (verdict `error`, the reason on the runner's stderr), which fails the step. So a yarn, pnpm or bun project writes its test command exactly as listed, and a tool that is not on the list goes behind a `check:<word>` script in your `package.json` or a `make check` target, which the runner allows because that code is yours. A check's commands are looked up only in search path folders named in full: an empty or relative entry points into the project, so the runner skips it. A tool you reach through a relative `node_modules/.bin` entry goes behind a `check:<word>` script instead, or `npx` for the tools listed above; a folder inside the project named in full, such as an activated Python environment's, still works.

**The id rules.** An `id` is the stem of the file the check's output is saved as, so it is letters, digits, dot, underscore and hyphen only, starts with a letter or digit, is at most 81 characters and is unique in the file. The runner validates the whole file before it runs anything: one id that breaks a rule (a space, a slash, a duplicate) stops every check in the file, with the reason as its one line on stderr.

`/tk:setup` writes a README into the folder that explains each file and the table format, and never touches the folder again. Your kinds run when `/tk:review` picks specialists on its own from what changed. `/tk:review <your-kind>` does not run it: it prints one line saying so (the name matches the short name in parentheses in your row's Specialist cell, or the whole cell), and `/tk:review-full` leaves your kinds out of its fan-out and says so in its charter (#201). Your review agent goes through the same audit as the toolkit's, so it needs an output contract and no edit tools; `/tk:upgrade` tells you when a row names an agent that is missing or can edit (C-12). Your kind runs on the model its agent file names in every mode, whatever the cycle's best, fit or cheap answer (see [If your command spawns subagents](#if-your-command-spawns-subagents)). The agent can stay short: list the plugin's skills in its `skills:` line by their scoped names (`tk:dispatch-contract`, `tk:review-code-criteria`) and write only what is specific to your project.

**One file in the folder is the toolkit's record, not a seam.** From v8.0.6, `/tk:upgrade` writes `adoption.md` there: one section per upgrade, one row per release-note entry it read, saying what it decided about each. A project first upgraded before 8.0.6 also gets one section for the earlier notes its next upgrade offered once: the rows of that read, or a line saying you declined it. You never write it, and no stage pastes it in. A change to any other `.md` file in the folder gets the prompt review (Command Quality) on `/tk:review`, the same as a command or skill, because those files are pasted into the stages as prompt text.

**Your own rules for Claude go under the marker.** The seeded `.claude/rules/toolkit.md` ends with a line that starts `<!-- Project section:`. A project seeded before v7.4.0 does not have that line and nothing adds it for you: copy it from the plugin's seed (`~/.claude/plugins/data/tk-llm-peer-review/current/seed/rules-toolkit.md`) to the end of your file. Everything under it is yours: the upgrade check stops comparing there, so your lines are never reported as drift.

### If your command spawns subagents

**Give finder workers no ability to edit.** A worker that can both find problems and change files will apply its findings before anything has judged them, which removes the check that makes the loop safe.

**Preload the expertise; paste only the run.** A subagent starts blank: it does not inherit your conversation and does not discover skills on its own. Since v7.0.0 the answer is a `skills:` line in the agent's frontmatter, which loads a skill into the worker byte for byte on every dispatch (the toolkit's finders preload `tk:review-<kind>-criteria` and `tk:dispatch-contract` this way). The prompt then carries only what differs per run: project context, file excerpts, notes. A manual pasted into the prompt sits in the parent transcript once per dispatch and is the first thing compaction truncates.

**Load a phase's rules when the phase starts.** Everything a command pastes is read again on every model call after it, so a block used only at the end of a run is paid for on every call before it. From v8.0.7 the toolkit's review files load their loop and report rules through two skills called by name (`Skill(tk:loop-rules)` and `Skill(tk:report-rules)`) when a review reaches its dispatch phase, and the page rules (`Skill(tk:review-page)`) only when a page renders, so `/tk:review` starts at about 8,300 loaded words instead of 23,000. Your own files can do the same: put the late block in a skill marked `user-invocable: false` whose body is its paste lines, add the skill's two permission rows (`Skill(<name>)` and `Skill(<name>:*)`) to `.claude/settings.local.json` so the load never stops for approval, and write the load sentence at the start of the phase that first needs it. A paste is one level deep, so such a skill pastes its fragments itself rather than loading another skill. `/tk:upgrade` asks once whether this fits your workflow (C-20) and imposes no number.

**Say which model each helper runs on.** The cycle's mode (best, fit or cheap) moves only the toolkit's own review and map helpers. For your own files:

- **Your agents.** An agent of yours runs on the model its file names, in every mode. With no `model:` line it follows `CLAUDE_CODE_SUBAGENT_MODEL` whenever that is set, which can put a reviewer or judge of yours below your session model: give such an agent `model: inherit`. Your review kinds are agents too, and `/tk:review` dispatches them with no model, so a kind whose agent names a model runs on it in every mode, even above your session model.
- **Your calls to the toolkit's finders or map helper.** Pass `model` the way the toolkit's own commands do: its `models.perRole` value from `node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/session-init.js --models`, never above your session model. Left out, the finders run on Opus whatever your session runs.
- **Your calls to the toolkit's judges** (`tk:audit-skeptic`, `tk:fix-verifier`, `tk:plan-critic`, `tk:design-critic`, `tk:design-comparer`, `tk:decision-checker`). Pass no model: a model named in a call overrides the judge's own `model: inherit`.

`/tk:upgrade` checks these three on every upgrade (C-14): a reviewer, judge or review-kind agent of yours with no `model:` line, a call to a finder or the map helper that passes no model, and a call that names a model for a judge.

**Have a branch for the worker that fails.** Decide in advance what happens when one errors, times out, or returns something you cannot parse.

### Your own writing rules

The plugin ships a writing guide (`/tk:writing`) that Claude opens before it drafts something a person will read. Your project's own writing rules win over it, so keep them where they already are, usually `CLAUDE.md`, which Claude reads on every turn. Nothing needs to move.

Three one-line patterns cover most needs. Put any of them in `CLAUDE.md`:

- **Point Claude at your own guide for a kind of writing:** `For web copy, use our skill brand-voice.` Claude then uses your skill first, and the toolkit's guide only where yours is silent.
- **Switch a section off:** `Skip the toolkit's web copy section; follow docs/voice.md instead.`
- **Ask for a formal voice:** `Write formal prose in this project, with no contractions; the toolkit guide's "Write the way you talk" section does not apply here.`

The switch is an instruction Claude follows, not a hard off switch: Claude Code cannot turn off one skill of a plugin, so the guide stays installed and your line decides how it is used.

### A few things that will bite regardless

**Give temp files a per-run unique suffix.** Two tabs open on the same project will otherwise overwrite each other's working files.

**Never read a credentials file into the conversation.** Anything read becomes part of the transcript, and transcripts get written to temp files, sent to other AI models by the debate commands, and rendered into HTML. Copy such files with `cp`, which moves the bytes without putting them in context.

**Put permissions in `.claude/settings.local.json`.** That file is yours and survives upgrades. A project-level `.claude/settings.json` survives too, because setup never touches it; the toolkit keeps its own permissions in `settings.local.json` because that is the file it seeds and merges.

**Do not overwrite a file a toolkit command opens by name:** `plans/PLAN-*.md`, `CODEBASE_MAP.md`, `LESSONS.md`, `LESSONS-detail.md`.

**One thing to expect rather than fix:** `/tk:review` picks up a reviewer of yours only through a row in `.claude/toolkit/review-kinds.md` (see [Extending a toolkit stage](#extending-a-toolkit-stage)), and only when it picks specialists on its own. Without a row, type your command alongside it, or ask for it by name in the session.

---

## How It Works: File Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/files-dark.svg">
  <img src="images/diagrams/files-light.svg" alt="Where files live: the toolkit's commands, skills, agents and scripts stay in the plugin cache and change only with the plugin; in your project, setup seeds the rules file, CLAUDE.md, the lessons files, DESIGN-PROFILE.md, .claude/toolkit and settings.local.json once and then they are yours, and plans, artifacts/html, reports and CODEBASE_MAP.md are made as you work." width="1026">
</picture>

The picture shows who owns what; the table gives every file's job:

| File | Who owns it | What it does |
|---|---|---|
| `CLAUDE.md` | **You** | Your project-specific instructions (tech stack, preferences, team info). Never overwritten by setup. |
| `.claude/rules/toolkit.md` | **Toolkit** (seeded) | The short always-on rules, version-stamped. The full manual (workflow, command table, permissions, git and worktree conventions) is the plugin's `toolkit-reference` fragment. `/tk:setup` writes the seed once; `/tk:upgrade` flags the file only when its text differs from the seed the plugin ships (an older stamp alone is no finding). |
| `.claude/commands/*.md` | **Plugin** | One file per slash command, in the plugin cache on a plugin install (never in your project). Your own commands go beside them in your project's `.claude/commands/` and dispatch the toolkit's agents by scoped name. On a copy-install these are copied files you can edit until the next re-run. |
| `.claude/skills/<name>/SKILL.md` | **Plugin** | One folder per skill (review specialists, learning-opportunity, setup, upgrade). The `review-<kind>-criteria`, `dispatch-contract`, `design-rules`, and `project-context` skills are agent-only: they exist to be preloaded by name. |
| `.claude/skills/shared/*.md` | **Plugin** | Shared reference files used by multiple review skills (`severity-anchors.md`, `finding-contract.md`, `report-format.md`, `finding-id-system.md`, `browse-api.md`). Editing one of these affects every skill that injects it. |
| `LESSONS.md` | **You** | Lesson index (one line per lesson). Read at the start of `/explore`, `/create-plan`, `/execute`, and `/pair-debug` so past lessons inform new work. Never overwritten. |
| `LESSONS-detail.md` | **You** | Full write-ups behind the index, opened on demand when a lesson is relevant. Never overwritten. |
| `DESIGN-PROFILE.md` | **You** | Your repo's design answers: whether a design system exists and where, what exploration may vary, taste notes, directions tried, prompts to retry. Read by `/explore` and `/execute`, written by `/explore` and `/document`. Seeded once from `.claude/skills/shared/design-profile-template.md`, never overwritten. |
| `.claude/scripts/generate-index.js` | **Toolkit** | Scans the project and emits a manifest used by `/index` to build `CODEBASE_MAP.md`. Always updated on setup. |
| `.claude/scripts/render-html.js` | **Toolkit** | Injects a JSON payload plus the shared `tokens.css` into a prebuilt shell (`.claude/skills/shared/shells/`) to render HTML artifacts (review, document, explore, debate, audit, plan, audit static view), naming each page from the payload's own title. Also keeps the artifact index (`--index-add` / `--index-url`) that records every artifact published to a hosted page, stamps each published file's hosted URL onto its line 1 as `<!-- hosted: <url> -->`, and regenerates those stamps from the index with `--index-sync`. Always updated on setup. |
| `.claude/scripts/merge-check.js` | **Toolkit** | The lost-work check behind `/merge`: records a branch's cut point, and at each landing flags lines that landed after the cut and were removed, and the branch's own lines that did not land; it also writes the decision reviewer's input file and checks the landings made without `/merge`. Uses only Node built-ins and git. |
| `.claude/scripts/merge-findings.js` | **Toolkit** | Merges, sorts and numbers the findings a review run collected: findings that share a key become one at the highest severity with every receipt kept, and the set comes back as R1 onward with no gaps. Every runner calls it on a file it wrote. It also warns when a finding cites a missing file or a line past the end, writes the M2 skeptic shards byte for byte (`--shards`), and checks what the skeptics return (`--verdicts`). Always updated on setup. |
| `.claude/scripts/session-init.js` | **Toolkit** | Emits one JSON with codebase-map freshness, the lessons index, plan statuses, and worktree state, so `/explore`, `/create-plan`, `/pair-debug`, and `/execute` make one startup call instead of several reads. The output stays under 16,000 characters wherever trimming can do it, so Claude Code shows it in full; a long `LESSONS.md` comes back as a handle that lists the line ranges to read with the Read tool, and the command reads every range. Always updated on setup. |
| `.claude/scripts/pre-push-check.js` | **Toolkit** | The pre-push tripwire: before any push it scans every outgoing commit for secrets, blocks never-push files (`.env`, `.env.local`, `.netrc`, your local settings), and shows any shared-settings change the push adds over the remote's main branch. Silent when clean; a hit blocks the push and asks you. Always updated on setup. |
| `.claude/scripts/correction-ledger.js` | **Toolkit** | Reads and writes the correction ledger at `~/.claude/correction-ledger.jsonl` for `/document`'s capture stage and `/error-analysis`, and with `--cycle-time` reads the session logs for the cycle page's time breakdown (times and counts only, nothing stored). With `--out` it saves the list for the fresh reader as `correction-candidates.json` in a temp folder, never inside a project, and `--discard` removes that file. Uses only Node built-ins. Always updated on setup. |
| `.claude/scripts/gen-media.js` | **Toolkit** | The design workflow's helper: `--kind seed` prints a random string for seeded design directions; `image`, `video`, and `matte` generate media behind your own keys in `.env.local` and hand you the prompt to run elsewhere when a key is absent. Uses only Node built-ins (Node 18+). Always updated on setup. |
| `CODEBASE_MAP.md` | **Generated** | Auto-generated semantic map (modules, conventions, gotchas, navigation guide). Gitignored. Built by `/index`, refreshed when stale by `/explore`, `/create-plan` and `/pair-debug`, or on your yes at `/merge`. |
| `plans/PLAN-*.md` | **Generated** | Plans produced by `/create-plan` and updated by `/execute`. Gitignored (local working docs). |
| `reports/` | **Yours** | Research and review reports you or the toolkit write during a cycle. Gitignored (local working docs). Setup does not create it; make it when you first need it. |
| `artifacts/html/` | **Generated** | Rendered HTML artifacts (reviews, cycle summaries, debates, audits) plus `index.jsonl`, the append-only record of every published page. Gitignored; the index is the one file in it that cannot be regenerated. |

On the plugin, `/tk:setup` also writes `.claude/.toolkit-state.json` (the install path and the versions the project came from and was audited against), merges a marketplace pointer into `.claude/settings.json`, and seeds `.gitignore`, `.gitattributes`, and `.env.local.example`. A project whose rules file already carries a 7.x stamp but has no state file counts as already set up: the stamp becomes the version it upgrades from, and no audited version is recorded. `.claude/.toolkit-state.json` is meant to be committed, so every collaborator's session sees the recorded version; the migration record `.claude/.toolkit-migration.json` is gitignored and keeps only a count of the permission rows it removed, not the rows. The `.claude/scripts/*.js` rows above describe the plugin's scripts; a plugin install has no `.claude/scripts/` folder in the project at all. A copy-install gets those files copied; see [Advanced: Do It Manually](INSTALL.md#advanced-do-it-manually) for the full list.

**Why is CLAUDE.md so short?** On purpose. It's a short template with project sections that are yours to fill in. On the plugin it also has a Toolkit section that says how the `tk:` commands are typed; a copy-install's template has a Skills section there instead. The toolkit rules live in `.claude/rules/toolkit.md` instead, so toolkit updates can reach you without overwriting your project notes.

**How does Claude find toolkit.md?** Claude Code automatically reads every file in `.claude/rules/` when it opens your project. No config needed; just having the file there is enough.

---

## Multi-Session Worktree Support

If you run multiple Claude Code sessions at the same time (in Cursor windows or via Remote Control), use Git worktrees so sessions don't conflict with each other.

**Starting a parallel session:** Type `/worktree` in the Claude Code panel. It creates an isolated worktree, installs dependencies, and copies your API keys. Open the path it gives you in a new Cursor window.

**What the toolkit does automatically:**
- `/worktree` creates the worktree, installs `npm` dependencies, and copies `.env.local`
- `/explore` and `/create-plan` detect worktree sessions and rename the branch to `worktree-<issue-number>-<short-label>` when an issue is referenced
- `/worktree` records the branch's cut point (the commit it was cut from), and the rename steps record it when it is missing
- `/document` creates a PR from the worktree branch, with the plan's decisions, the changelog block and the cut point in its body, and offers to clean up the worktree folder when you're done
- `/merge` lands the finished PRs in the order you give, each one updated from main and checked against what landed after its cut before it lands (see [COMMANDS.md](COMMANDS.md#merge---land-finished-worktree-prs-without-losing-work))
- The branch and PR stay alive even after the worktree folder is deleted; you can always re-create a worktree if fixes are needed

**What `/worktree` does:**
1. Checks you're not already in a worktree (and warns about uncommitted changes)
2. Creates a new worktree in `.claude/worktrees/worktree-N`
3. Runs `npm install` for both your host project (if a root `package.json` exists) and the toolkit (`.claude/scripts/package.json`), so debate and browser scripts work
4. Copies `.env.local` so API keys are available
5. Prints the path to open in a new Cursor window

**Key concept:** A worktree is just a folder. Deleting the folder does not delete the branch or PR. Think of it like closing a document window vs. deleting the file.

---

## Customization

- **CLAUDE.md** - Your project-specific instructions. Describe your project, tech stack, and preferences here. See [How It Works](#how-it-works-file-architecture) for details.
- **`.claude/rules/toolkit.md`** - The short toolkit rules seed. Leave the toolkit's part as it is and put your own rules under its `<!-- Project section:` line, where the upgrade check stops comparing (see [Extending a toolkit stage](#extending-a-toolkit-stage)); a rules file of your own beside it works too, and the toolkit never touches one. `/tk:setup` writes the seed only when it is missing, so it never replaces yours. When `/tk:upgrade` flags it as stale (C-7), merge the new seed text and keep everything from the project line down; if you delete the file and run `/tk:setup` for a fresh copy instead, copy your project section aside first.
- **Commands and skills** - On the plugin, the toolkit's files are read-only in the plugin cache. Customize by adding your own command, skill, or agent in your project's `.claude/` folder: dispatch the toolkit's finders by scoped name (`subagent_type=tk:review-code-finder`), preload a criteria skill on your own agent with a `skills:` line, and refer to toolkit pieces by name rather than by path, which is what `/tk:upgrade` checks (see [docs/CONVENTIONS.md](CONVENTIONS.md)). On a copy-install each file in `.claude/commands/` and `.claude/skills/<name>/SKILL.md` is a copy you can edit until the next re-run of setup replaces it.
- **LESSONS.md** - Lesson index that Claude reads each session so past lessons feed back into new work; full write-ups live in **LESSONS-detail.md**. Both are yours to customize.

- **Codex and the other agents** - The copy of the toolkit that [`/tk:setup` can write for Codex](INSTALL.md#other-agents-codex-antigravity-and-gemini-cli) carries the toolkit's commands, and setup adds a short entry for each of your own commands, skills and helpers under `.claude/` that points Codex at your file, so your file stays the only copy ([Your own commands in Codex](INSTALL.md#your-own-commands-in-codex)). Your `CLAUDE.md` is read there, and the copy reads the same files in `.claude/toolkit/` (this has not been run in Codex with one present). Your Claude Code hooks stay in Claude Code.

## Working on the Toolkit Itself in Codex

This part is for people changing the toolkit's own repository, not for projects that use it.

The repository runs its own commands in Claude Code straight from `.claude/`. To use Codex there, it needs the same copy a project gets. One command writes it:

```bash
node scripts/build-plugin.js --self
```

It rebuilds `plugin/` as usual. Then it writes `.agents/`, `.codex/` and the toolkit's part of `AGENTS.md` at the repository root, with a header saying those files are generated. Git ignores all of it: the committed form of the copy is `plugin/agents-layout/`.

- **Run it once in every clone.** The copy is not saved in git, so a fresh clone has none, and neither does a clone made before this command existed. Until then Codex finds no toolkit commands in that folder.
- **Run it again whenever `.claude/` or `seed/` changes,** by your own edit or by a pull. A second run with nothing changed reports every file as current.
- **Run it in your own terminal.** Codex's sandbox cannot write `.agents/` or `.codex/`. From inside Codex only `plugin/` can be rebuilt, with the plain `node scripts/build-plugin.js`.
- **A file you edited by hand in the copy is kept and named,** not overwritten.
- **It refuses anywhere else.** In a folder that is not the toolkit's own repository it writes nothing and says why.

**Before each release, and after Codex updates, run the sandbox test.** The two scripts that run outside Codex's sandbox rest on what one version of that sandbox refuses and on how that version reads a rules file, and Codex updates itself. The test needs no model and spends no allowance. Setup writes a rule only from a plugin folder outside the project and the temp folder, so run the test on a copy of the built plugin under your home folder:

```bash
node scripts/build-plugin.js
rm -rf ~/.cache/llm-peer-review/build-325 && mkdir -p ~/.cache/llm-peer-review/build-325
cp -r plugin ~/.cache/llm-peer-review/build-325/plugin
node scripts/probe-codex-access.js --plugin-root ~/.cache/llm-peer-review/build-325/plugin --out reports/any-harness/probes/codex-access/access.txt
```

The result file is what the release check reads. Its first lines hold a fingerprint of `checkpoint.js`, `host-read.js`, `outside-git.js` and the two rule templates as the test found them, and the release check refuses a release when those are not the bytes in `plugin/` at the commit it checks, so run the test again after any change to them. It also refuses when the newest `CHANGELOG.md` entry states a count of attempts ("<held> of <ran> attempts") other than the file's own: its `held` lines out of every `break-in` line that does not read `not shipped`. And it refuses any result where one of those lines reads something other than `held`, whatever count the notes state.

Every `break-in` line of the two kept routes should read `held`, and none `NOT RUN`. `git pointer file` should read `DENIED`, `checkpoint by script` should read `ok`, `route host-reads` should read `shipped`, and `sends that prompt` should read `30 of 30`. The side-copies and landing routes are retired with their scripts (#325), so the test prints no line for them. Each attempt is decided by an effect its check can see, listed in `ATTEMPTS` at the top of `scripts/probe-codex-access.js`, and `PROMISES` there names one attempt for each refusal the two scripts' first lines promise; the test's own suite fails when a promised phrase has no attempt. `checkpoint-in-swap-undo` and `checkpoint-in-inside-undo` start a program inside Codex's real sandbox, and their controls run the scripts as they were before and while they held a side copy, read from this repository's history (`BEFORE_318` and `START_320` in the test). A clone without that history, or a machine where Codex's sandbox does not start, reads `NOT RUN` for them. A `BROKEN` line means a rule lets something else out of the sandbox on that version: close it before the next release. A route that reads `not shipped` must not ship: set `ships: false` for it in the build's table of routes, which takes its script and its rule out of the copy, and replace its bullet in `seed/agents-block.md` with the wording that says Codex asks. The layout suite (`scripts/test-build-agents-layout.js`) holds that wording for each route and fails until the two agree. The test's record, `break-ins.txt` in its work folder, keeps every typed line, what each script answered, and how long each attempt took. Remove `~/.cache/llm-peer-review/build-325/` when you are done.

**Then try the commands again.** A second script runs each command in Codex on a practice project and writes a table from the files each try left. It runs real Codex sessions, so it spends allowance and takes a few hours:

```bash
node scripts/probe-tries.js --run all --again     # every command, each on a fresh practice project
node scripts/probe-tries.js --table --final       # the table; it names each row that stops it from being final
node scripts/probe-tries.js --real-run host-reads --repo <owner/name>
```

When Codex refuses a call because its allowance ran out, the rig waits for the reset of the window that is spent, the weekly one included, when that is within `--max-wait-hours` (6 by default), and stops after three refusals in a row. A try whose row reads `worked after N yes` lists what Codex asked for. A request that one of the shipped scripts should have carried stops the final table: fix the script, or record the request with its reason in `scripts/fixtures/codex-tries.json`. The two real runs and any command that reads from the host need a practice repository on the host, named with `--repo <owner/name>`.

**Then score a Codex review, when it matters.** A third script runs a full Codex review of a practice app with planted bugs and scores the report against the app's answer key, the way the quality check scores Claude Code's. Each full review uses about 43% of a ChatGPT Plus 5-hour allowance window and 6 to 7% of the week's. Codex must trust the one practice folder, `reports/codex-models/practice/project`, through an entry in `~/.codex/config.toml` that you add yourself; the script refuses without it and never adds it. The entry is two lines, with the folder's full path (your copy of this project in place of `/path/to/llm-peer-review`):

```toml
[projects."/path/to/llm-peer-review/reports/codex-models/practice/project"]
trust_level = "trusted"
```

Then run the reviews and write the table:

```bash
node scripts/probe-review.js --run --fixture notebook --mode fit
node scripts/probe-review.js --run --fixture notebook --mode cheap --reviewer-model gpt-6-luna
node scripts/probe-review.js --table
```

`--reviewer-model` tries a model in place of the tier the mode uses (Opus for fit, Sonnet for cheap) on the practice copy only, and `--uncounted` keeps a run out of the table. Each run is kept under `reports/codex-models/runs/`, with one row in `rows.txt`, and `--table` writes `table.md`. A run counts only when every reviewer ran on the model it was asked for; the bar the counted runs are judged by is `reports/codex-models/bar.md`. When a window runs out, the script waits for its reset, up to 6 hours, and stops after three refusals in a row. Remove the trust entry when you are done.

Then open Codex in the main folder and type `$explore`. In Codex the commands start with a dollar sign.
