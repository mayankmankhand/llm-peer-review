# How LLM Peer Review works

LLM Peer Review is an open-source agent harness for AI coding agents, in Claude Code and Codex. You type `/tk:explore`, answer a few questions and approve one plan; the rest runs as a line, and at every stop a model that did not do the work checks it. This page shows that line, each stop on it, the hooks that guard it, and where every file lives. Each picture has a short text version under it.

**How to read the pictures.** The thick blue line runs on its own. A dotted line is a step you start. A blue-tinted shape is a check the work must pass: a fresh-eyes judge (a model that sees the work without having done it), a test, or a question the step settles before it moves on. Solid blue is you approving, or the next command taking over (outlined when it waits for you). Amber marks a loop that repeats work (its limit is written on it), a side trip off the line, or a notice to you. A dashed box is a hook. Red means the line stops or asks you; green means done. The files picture uses its own three: blue-tinted for the toolkit's files, green for yours, grey for files made as you work.

The commands carry the `tk:` prefix on the plugin. On the copy-install for other editors the same commands run without it (`/explore`).

## The whole line

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/overview-dark.svg">
  <img src="images/diagrams/overview-light.svg" alt="The toolkit as one line from top to bottom: gate in, explore, your exit (stop, issue, build or plan, where build makes the change, runs the goal check and saves a checkpoint), create-plan with a critic loop of up to 2 rounds, you approve, execute with a check loop on every step and the goal check at the end, review with an audit and fix loop of up to 2 tries, document, then merge when you start it; gate out, the check before every push, sits under both document and merge; a dotted branch leads to the GPT or Gemini debate." width="765">
</picture>

1. **Gate in.** When Claude Code opens, a hook checks the plugin and your project are on the same version.
2. **You start the line** with `/tk:explore`. It reads your request back, agrees the goal and its check with you, and stops at four exits for your word: stop, issue, build or plan. Build makes the change, runs the goal check and saves a checkpoint, with no plan, review or write-up. On plan you approve the plan `/tk:create-plan` writes: that is the second stop.
3. **The rest runs on its own:** `/tk:execute` builds it and ends on the goal check, `/tk:review` audits and fixes it, `/tk:document` writes it up. Each amber stop is a loop with a hard limit, so nothing goes round forever.
4. **Dotted lines are yours to start:** `/tk:merge` lands work from a parallel worktree, and `/tk:ask-gpt` or `/tk:ask-gemini` starts a debate with another model.
5. **Gate out.** Before any push Claude makes, a check looks for secrets and other things that must not leave your machine.

Two phrases change a run: "report only" stops the editing, "no chaining" stops the handoff to the next stop.

## Station by station

### `/tk:explore`: question the idea before any code

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/explore-dark.svg">
  <img src="images/diagrams/explore-light.svg" alt="Inside explore: you type it; it reads your request back, then the issue, plans, code and lessons, builds the map when it is missing and offers a refresh when it is stale; it asks scoping or vision and which models; questions come in rounds of 3 to 4, over 2 to 3 rounds, the goal and its check first, with a design step for UI work; the closing summary ends at four exits, stop, issue, build or plan; build makes the change, runs the goal check and saves a checkpoint, plan hands off to create-plan, and build or plan with a question still open waits until you answer; on plan you can also say plan it anyway." width="1134">
</picture>

- **It reads before it asks:** the issue, earlier plans, the code the change touches and your lessons file, so it never asks what the repo already answers.
- **Two quick choices first:** scoping (narrow a concrete idea) or vision (think bigger), and which models to use: best, fit or cheap.
- **Then questions, in rounds:** three or four at a time, over two or three rounds. In vision mode a scope dial lets you expand, hold or reduce. Work with a screen gets a design step: three directions drawn for you to pick from.
- **It reads your request back first:** one line saying what it will do, what is in and out, where it will look and where it will stop. It asks only when two readings would lead to different work.
- **The goal and its check come first:** what you will see at the end, and how that is checked: a command, a fresh reader (the copy review), you, or none with the reason. A command check runs once before any work and must fail then.
- **It always stops at four exits:** stop, issue, build or plan, with its guess, and waits for your word. Build or plan with an open question, or a Reaches item left blank or answered with a bare "none" (who and what else the change reaches: other installs of the code, other sessions and unreleased work in the same repo, and what you get back when a step ends and when something is found wrong), waits until you answer; on plan you can also say "plan it anyway". Stop and issue go through as they are.
- **The goal check ends the work:** after build, or at the end of `/tk:execute`. A failed check gets two more rounds; then you keep fixing, change the goal, or accept it unmet in your own words.

### `/tk:create-plan`: a plan with a check on every step

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/create-plan-dark.svg">
  <img src="images/diagrams/create-plan-light.svg" alt="Inside create-plan: it follows explore, reads the map, the lessons and your plan gate, writes the plan with a check on every step that must fail first, lints the check lines, and has a fresh plan critic name the gaps, fixed for up to 2 rounds with round-2 gaps carried to review; an HTML page shows the plan and you approve it; execute starts only when you say go." width="449">
</picture>

- **Every step carries its own proof:** a check that must fail before the work, for a reason written in advance, and pass after it. A lint confirms each check line can actually run.
- **A plan critic reads it cold.** It sees only the plan and the exploration's summary, never who wrote it or what earlier critics said, and names the biggest gaps, including whether the plan covers everyone and everything the exploration said the change reaches.
- **Two rounds of fixes at most.** Gaps still open after round two are not argued away; they go on the review's must-check list.
- **This is where you approve.** The plan opens as a page; nothing is built until you say go. In a large session it tells you to start the build in a fresh session, and gives you the lines to type.

### `/tk:execute`: build it check-first

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/execute-dark.svg">
  <img src="images/diagrams/execute-light.svg" alt="Inside execute: from your approved plan it records where the run starts; for every step it writes the check first, the check must fail before the work for the stated reason, it does the work, the check must pass after, and it commits the step; a failing step gets up to 3 fix attempts and then stops and asks you; UI steps run a design loop of up to 5 rounds new or 2 improve; after the last step it hands off to review." width="737">
</picture>

- **Check first, every step:** the check must fail before the work for the reason the plan stated, and pass after it. A check that already passes proves nothing, so it does not count.
- **Every green step is committed,** so a later problem can be undone one step at a time.
- **Three fix attempts per step, then it stops and asks you.** It never pushes through a broken plan.
- **Steps that build a screen run a design loop:** a fresh critic names the biggest gaps, and a side-by-side judge, never told which version is newer, decides whether each round made it better. Up to five rounds for something new, two for an improvement.

More on all three: [How key commands work](COMMANDS.md#how-key-commands-work).


### `/tk:review`: audit every finding, then fix

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/review-dark.svg">
  <img src="images/diagrams/review-light.svg" alt="Inside review: what changed goes to one finder per lens; each finding's check runs; skeptics, one per seven findings and three votes on a Block, try to refute the rest; survivors are fixed and a verifier that is never the fixer checks each fix; a failed fix gets up to 2 tries, then it is undone and you are asked. Failed checks and refuted findings go to the audited-out log." width="476">
</picture>

- **Finders look, one per lens:** code, security, UX, copy, plan compliance and more, picked by what changed.
- **Every finding brings a check anyone can run.** A finding whose check does not show what it claims is dropped before anyone argues about it.
- **Skeptics try to knock the rest down:** one skeptic per seven findings, and three independent votes on anything marked Block. What they refute goes to the audited-out log, not into your code.
- **Survivors get fixed, and the fixer never grades its own fix.** A separate verifier, or the original check run again, decides. A script writes what each verifier sees (the finding as found, the diff of the fixes) and keeps the count of rounds, so a third try you did not approve is refused rather than forgotten.
- **Two tries, then stop.** A fix still failing after two tries is undone and you are asked. You can approve one more try for that finding, or leave it as it is; nothing opens a third by itself. A finding you settle, by leaving it as it is here or by choosing a smaller fix when the review asks you how to fix it, is written down with what stays open, and only after the verifier has said it is not fixed. The review then moves on to the write-up by itself and names each finding you settled.

**Outside Claude Code, a guard stands in for a lock.** In Claude Code a reviewer or a judge has no tool that can edit a file. Codex cannot lock a helper that way, so there the toolkit wraps each helper in a write-guard. It records the project's files before the helper starts. When the helper answers, it puts back anything the helper changed, and the run throws that answer away and starts the helper once more. The guard does not stop a write; it finds one and undoes it. The one thing it never undoes is a change inside a submodule, a repository inside yours: it leaves that folder alone and names it in its line. Reviewers a stage starts together run as one batch under one guard. The guard cannot tell two helpers' changes apart, so when anything changed during a batch it puts the files back, and the run throws every answer of that batch away and starts those helpers again one at a time. See [Other agents](INSTALL.md#other-agents-codex-antigravity-and-gemini-cli).

More: [How key commands work](COMMANDS.md#how-key-commands-work).

### `/tk:document`: write it up, keep what you taught it

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/document-dark.svg">
  <img src="images/diagrams/document-light.svg" alt="Inside document: it follows review; updates README, CLAUDE.md, CHANGELOG, lessons and the design profile, leaving the map for merge to offer once the work lands; keeps a correction ledger of what you corrected on your machine, saving nothing until you accept it; commits; in a worktree pushes and opens a PR, or saves its text for merge; writes the cycle page of what changed and why; and ends the line." width="719">
</picture>

- **The docs catch up with the code:** README, CLAUDE.md, the changelog, the lessons file and the design profile.
- **It notices what you had to correct** and keeps it in a correction ledger that never leaves your machine. Nothing is saved until you accept it.
- **A cycle page says what changed and why,** refreshed every run, one page per branch so worktrees never overwrite each other's.
- **From a worktree it first copies the plans and reports into your main folder,** because removing a worktree, by hand or when Claude Code closes its session, deletes them.
- **From a worktree it pushes the branch and opens a pull request** (a `/tk:document` you type yourself asks first), which you land with `/tk:merge`. Where your branches land on your machine instead, it opens no pull request and saves its text for `/tk:merge`. The line ends here.

### `/tk:merge`: land parallel work without losing any

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/merge-dark.svg">
  <img src="images/diagrams/merge-light.svg" alt="Inside merge: you type it with the pull requests in your order; it looks for landings made without merge, brings each branch up to date and fixes the conflicts, then runs four checks, the tests and three lost-work rules with a fresh decision checker; any flag stops that pull request and asks you to fix, keep, land as is or stop; otherwise it lands locally, asks you once before landing on GitHub or GitLab, and moves to the next." width="882">
</picture>

- **You choose the order:** `/tk:merge 241 242` lands one pull request, then the next. It is never started for you.
- **Four checks before anything lands:** the project's tests, plus three rules keyed on where the branch was cut. Would this landing remove work another one added? Do all of this branch's own lines arrive? Does one of its decisions contradict a decision that landed after it was cut? A fresh decision checker judges the last one.
- **Any flag stops that pull request** and asks you: fix it, keep it on purpose, land it as it is, or stop.
- **Landing on GitHub or GitLab asks you once** per run.
- **Then it brings each worktree's records home:** the plans, reports and receipts git does not track, which removing the worktree would delete. It also folds each branch's cycle page into the main one. One question at the end offers to remove each worktree and its branch.
- **Then it may ask about the map:** when something landed and the codebase map is missing or 10 or more commits behind main, it asks once whether to refresh it with `/tk:index`. Say no and the map stays as it is.


## Gate in and gate out

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/hooks-dark.svg">
  <img src="images/diagrams/hooks-light.svg" alt="Two gates. Gate in, the session-start hook: when Claude Code opens it links the stable path to the installed plugin and tells you what to update when the plugin and project versions differ. Gate out, the pre-push check: before Claude pushes it runs four checks on what the push adds; any hit blocks the push and asks you, otherwise the push goes out." width="980">
</picture>

- **Gate in is the plugin's session-start hook.** It runs every time a session starts, keeps a stable path pointing at the installed plugin, and when the plugin and your project are on different versions, or an old copy-install is still around, tells you what to run: update the plugin, `/tk:upgrade` or `/tk:setup`.
- **Gate out is the pre-push check,** a script Claude runs before every push it makes. It reads what the push adds: secrets in any new line; files that must never leave your machine (`.env` files, `.claude/settings.local.json`, the correction ledger); a permission change in `.claude/settings.json`; and a plugin older than the project.
- **A push guard makes the check hard to skip.** The plugin's second Claude Code hook sees every command Claude runs and, before a push, runs the pre-push check itself, so the check no longer depends on Claude remembering it. A push in any shape other than the standard one is blocked, with the standard form named. So is a push the check flags, and only you can send that one anyway, by typing the push yourself with `!` at the prompt; a force push, `--no-verify`, or a push the check cannot scan asks for your approval instead. It is hard to skip, not impossible: it cannot see a push inside a script Claude writes and then runs (one named like the pre-push check included), a write through GitHub's web API, a shell or git alias that stands for push, a spelling built to hide a push, or a cloud session, which loads no plugin hooks.
- **Any hit blocks the push, and Claude shows you the report.** A push you type yourself in a terminal is not checked unless your repo wires the same script in as a git hook.

Two more hooks are not gates. They watch the folder Claude works in and the commands it types:

- **A folder guard keeps Claude's commands in the project folder.** A `cd` into a subfolder stays in force for Claude's next command, and the toolkit's scripts take their paths from the project folder, so a check, helper or skill started from a subfolder reads the wrong files or none. The plugin's third hook looks at where Claude's shell is before each command, helper launch, skill and search, and again at the end of each turn. Anywhere other than the project folder, or the top folder of a git working copy such as a worktree, it stops the call, or the end of the turn, and names the one `cd` that steps back; Claude runs it by itself and carries on. It also reads each command's own `cd`, wherever one starts a command: a `cd` to any other folder is stopped before it runs, so the shell never leaves, and Claude names that folder in the command's paths instead. A helper's `cd` is left alone, since it never reaches the helper's next command. Unlike the push guard, this one fails open: if it crashes or times out, the call runs as it would have without it, since a call in the wrong folder can be undone and a wrong push cannot.
- **An apostrophe check stops a command whose quoted text is cut.** Claude often writes a short program inside single quotes, and an apostrophe in its text ("the plan's steps") ends the quote early, so the shell either stops with an error or runs the command on the wrong words. The plugin's fourth hook reads each command before it runs and blocks it only when a closing single quote is followed straight away by a letter, or a single quote never closes; text inside double quotes, comments and here-documents is left alone. The block names the spot and tells Claude to put the text in a file and pass the file, which Claude does by itself. It fails open like the folder guard, and you can switch it off (see [Troubleshooting](TROUBLESHOOTING.md)).

## Side trips

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/side-trips-dark.svg">
  <img src="images/diagrams/side-trips-light.svg" alt="Side trips off the main line: worktree before explore makes a parallel folder and branch that lands later with merge; index writes the codebase map, offered when it is old; the GPT or Gemini debate from a plan or a review runs up to 3 rounds and ends in a verdict of agreed and disagreed points and ranked actions, which go through the same audit as review; peer review sorts pasted findings into real, opinion or dismissed." width="1103">
</picture>

- **`/tk:ask-gpt` and `/tk:ask-gemini`** argue a plan or a change with another model for up to three rounds and end with a verdict: what they agreed on, what they did not, and ranked actions. The actions go through the same audit as review findings before anything changes.
- **`/tk:peer-review`** takes findings you paste from any other model and sorts each into real, opinion or dismissed, checked against the code.
- **`/tk:worktree`** opens a parallel folder and branch so two pieces of work never collide; that work lands later with `/tk:merge`.
- **`/tk:index`** writes `CODEBASE_MAP.md`, the map every stop reads first. It runs on its own when the map is missing; when the map is ten or more commits old, `/tk:explore` and `/tk:create-plan` offer it and wait for your word.

## Where files live

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/diagrams/files-dark.svg">
  <img src="images/diagrams/files-light.svg" alt="Where files live: the toolkit's commands, skills, agents and scripts stay in the plugin cache and change only with the plugin; your project gets none of them; in your project the toolkit's rules file takes your notes under its project line, setup seeds CLAUDE.md, LESSONS.md, DESIGN-PROFILE.md, .claude/toolkit and settings.local.json once and then they are yours, and plans, artifacts/html, reports and CODEBASE_MAP.md are made as you work and kept out of git." width="1026">
</picture>

- **The toolkit stays in the plugin cache** and changes only when you update the plugin. None of its commands, skills, agents or scripts are copied into your project.
- **`/tk:setup` seeds a few files once, then they are yours** and are never overwritten: `CLAUDE.md`, `LESSONS.md`, `DESIGN-PROFILE.md`, `.claude/settings.local.json`, and `.claude/toolkit/` for your own extensions.
- **`.claude/rules/toolkit.md` is the toolkit's short rules file.** Your own notes go under its project line, and `/tk:upgrade` keeps them when the rules change.
- **Working files stay out of git:** `plans/`, `artifacts/html/`, `reports/` and `CODEBASE_MAP.md`.

More: [How It Works: File Architecture](EXTENDING.md#how-it-works-file-architecture).

## What leaves your machine

The toolkit sorts everything it could send into three rings. Only the first is automated out of the box; the second needs an opt-in you write; the third is never automated.

- **Ring 1, automated, and only in the toolkit's own public repository:** stripped command text (file bodies replaced by size markers, long quoted strings cut, anything secret-shaped withheld), file paths, the toolkit's own prompt text, review findings with their code excerpts, receipt output and diffs. Never in this ring: anything under `plans/`, `artifacts/` or `reports/` (except `reports/receipts/`), any env file, the correction ledger.
- **Ring 2, your project:** nothing automated leaves it without an opt-in you write for that project, naming what each spot sends and to whom. Today no toolkit stage sends anything from your project to a model other than the one your session runs on.
- **Ring 3, never automated anywhere:** your words and your users' words (prompts, transcripts, the correction ledger, error-analysis rows), secrets, screenshots, env files.

The sends a human types stay as they are: `/tk:ask-gpt` and `/tk:ask-gemini` go to the model you name (`/tk:peer-review` sends nothing: it weighs feedback you paste in), an issue or pull request comment goes to your host, and a rendered page goes to a private `claude.ai` page that only you can open until you share it. Gate out, the pre-push check, scans every push the toolkit makes.

One note on the toolkit's own tests: in October 2026 its maintainers ran measured, log-only tests in this repository, under the owner's approval, that sent Ring 1 bytes to one outside provider (TypeSafe's Jev, a model that answers a fixed yes-or-no question with a probability, reached through OpenRouter). The test hooks were removed from the maintainers' own settings when the tests ended, the verdicts are recorded under "Decision models, tested" in `.claude/skills/shared/model-routing.md`, and nothing from those tests runs in the plugin.

## Every command and skill

**Commands you type.**

| Command | What it is for |
|---|---|
| `/tk:explore` | Scope or think through a feature before writing code |
| `/tk:create-plan` | Turn an explored idea into a step plan with status tracking |
| `/tk:execute` | Build it step by step against the plan |
| `/tk:review` | See what changed and run the right reviewers |
| `/tk:document` | Bring the docs and lessons up to date after shipping |
| `/tk:merge` | Land finished worktree pull requests in your order, with proof nothing was lost |
| `/tk:worktree` | Work on features in parallel, or keep an experiment apart |
| `/tk:index` | Build or rebuild `CODEBASE_MAP.md` |
| `/tk:ask-gpt`, `/tk:ask-gemini` | A second opinion through a debate of up to three rounds |
| `/tk:peer-review` | Judge which findings from another model are real |
| `/tk:pair-debug` | Investigate a specific bug or error |
| `/tk:create-issue` | Capture a short bug or feature on GitHub or GitLab |
| `/tk:codebase-to-course` | Turn a codebase into an interactive learning page |

**Skills you can type.** Eight review lenses, each also used inside `/tk:review`: `/tk:review-code`, `/tk:review-security`, `/tk:review-ux`, `/tk:review-plan`, `/tk:review-commands`, `/tk:review-copy`, `/tk:review-deps` (known flaws in dependencies) and `/tk:review-browser` (a headless browser on your running app). Then `/tk:review-full` (a go or no-go before a release), `/tk:security-audit` (a deep audit of the whole repo), `/tk:audit-html` (which markdown would read better as a page), `/tk:error-analysis` (rank what you keep correcting), `/tk:learning-opportunity` (a concept at three levels of depth), `/tk:playground` (a throwaway page to compare options), `/tk:setup` (seed a project) and `/tk:upgrade` (check your own files after a plugin update).

**Behind the scenes.** Sixteen helper agents, never typed: eight finders, one per review lens; six fresh-eyes judges (the audit skeptic, the fix verifier, the plan critic, the design critic, the side-by-side design judge and the decision checker), which always run on your session's own model; and two workers, the map builder and the correction reader. Twelve more skills are reference material the commands load: the criteria each finder reads, and the shared rules for dispatching, viewing pages and design.

The full manual is [COMMANDS.md](COMMANDS.md); setup and updates are in [INSTALL.md](INSTALL.md).
