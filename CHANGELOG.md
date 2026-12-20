# Changelog

<!-- The "What's new since v4.3.3" rollup lives at the BOTTOM of this file. When cutting a release, add the new "## vX.Y.Z" section right below this comment and extend that rollup paragraph with one sentence for the new version. -->

## v8.2.0 - The Goal Comes First (2026-12-20)

**Exploration now agrees the goal first and stops at four exits (issues #333, #328 and #218).** Every request starts with one line reading it back. `/tk:explore` asks what you will see at the end and how that is checked, then always stops and asks which way to go: stop, issue, build or plan. Build makes the change in the same session, runs the goal check and saves one checkpoint, with no plan, review or write-up. On the plan route `/tk:execute` ends on the same goal check, and a goal still unmet after two more rounds waits for your word. No model mode sends a session at or below Opus to another model. A review also moves on when you settle a finding yourself (issue #334), and two gaps in the package scan are closed (issues #335 and #336). After a long plan, the plan stage gives you the lines for a fresh session (issue #338). Exploring stops less often to ask for permission (issue #339), and Codex asks best, fit or cheap too (issues #337 and #315).

### Added

- **The read-back.** Before the first question or action on a request, Claude says in one line what it will do, what is in and what is out, where it will look and where it stops, and counts back a list you gave. It asks only when two readings would lead to different work. The always-on rules carry it too, for requests outside a command.
- **Four exits at the end of exploration.** `/tk:explore` writes its summary, shows stop, issue, build or plan with its guess, and waits for your word in plain text; it never moves on to the plan by itself. The guess leans to plan when the change touches sign-in, secrets, packages or anything sent outside. Each summary keeps your exit on its `**Next step:**` line, so one command counts how often each exit is taken.
- **Build it now.** On "build", the change is made in the exploring session, the goal check runs, and one checkpoint is saved. Actions that always ask still ask.
- **The goal and its check come first.** Exploration asks for the goal and how it will be checked: a command (run once before any work, and it must fail), a reader (the copy review on a file, given the goal sentence), you as the owner, or none with a reason.
- **Your own words in the summary.** Each request and answer that set the scope is quoted as you typed or dictated it, and the plan critic reads them beside the plan.
- **The goal check ends the work,** after build and at the end of `/tk:execute`. A failed check goes round again at most two more times; then you keep fixing, change the goal, or accept it unmet in your own words, and an unmet goal never moves on by itself. After `/tk:review`, a command check runs once more when the review's fixes changed a file.
- **Codex asks best, fit or cheap too (issues #337 and #315).** `$explore` asks "Models: best, fit or cheap?" as `/tk:explore` does, and a `mode:` word such as `$review mode:cheap` changes it for one run. Codex's models stand in for Claude's tiers, so fit, the default, starts the reviewers on `gpt-6.2-sol`, cheap starts them on `gpt-6.1-terra`, and the judges stay on your session's model. The map was set by hand: no cheaper model produced a scored Codex review that counts ([How well Codex reviews](docs/INSTALL.md#how-well-codex-reviews)).
- **Settle a finding and the review moves on (issue #334).** When a fix still fails after two tries and you say "leave it as it is", or you choose a smaller fix that leaves part of a finding open, the review records your answer and what stays open, then hands off to `/tk:document` instead of stopping. The finding's summary line reads DECIDED with what you chose and what stays open. A smaller fix you chose stays in its checkpoint; the failed tries are still undone.
- **A fresh start after a long plan (issue #338).** When a plan is ready in a session that already holds 200,000 tokens or more, `/tk:create-plan` tells you how big the session is and gives you the lines to type: `/clear`, then `/tk:execute plans/PLAN-<name>.md`. The build, the review and the write-up then start near empty instead of on top of everything the exploration and the plan read. Saying "go" there gets the same lines again, and "build here" builds where you are. Typing the build command yourself still builds in place. In Codex, the plan's closing message adds one line suggesting a new conversation (`/new`) after a long exploration.

### Changed

- **A model mode never sends a session at or below Opus to another model.** Fit and cheap move the build to a fresh Opus session only from a session above Opus; on Opus or below, "go" builds where you are.
- **A stale codebase map is offered, not rebuilt.** Exploration and the plan stage say how far behind it is and refresh it on your yes.
- **Plans name their exploration summary** on an `**Exploration summary:**` line, which the plan critic and the build's goal check read. A plan made without an exploration leaves the line out.
- **The copy review judges a goal sentence it is given,** and a reader goal is not met while that review leaves an open item for a later run.
- **The copy for Codex, Antigravity and Gemini CLI stops at the exits too,** and its rules block reads the request back.
- **Exploring stops less often to ask for permission (issue #339).** `/tk:explore` and "build it now" keep to commands your project already allows: `git` runs from the project folder rather than with `-C`, a start script is read rather than the app started, and Claude says in one line why before a command that may ask.

### Fixed

- **A dependency finding checked with `npm audit --package-lock-only` is no longer refused (issue #335).** The checks runner accepts the flag, which reads only the lock file, so the finding gets its double-check instead of being dropped as untested.
- **On Windows, the Codex package scan finds npm (issue #336).** The host reader finds `npm.cmd` and starts npm's own script with the running Node, with no command shell, where it used to stop with "no npm program was found". It refuses an npm script that is a link or sits inside your project or the temp folder.

### Upgrade steps

1. Update the plugin, then run `/tk:upgrade` in each project.
2. If your project added a rule of its own that asks "full cycle, or just do it?" when exploration ends, remove it: exploration now asks that itself.
3. An exploration summary written by an older version is refused until it carries an exit line. Finish it the current way: answer the exits, and on build or plan add the goal and your own words. A plan written by an older version still hands off, with no goal check.

Maintainer only: this release ships under the catch-rate override. Reason: the review's instructions changed since v8.1.4, whose practice runs used Claude Code 2.1.347. Claude Code is now 2.1.353, so new runs would compare two Claude Code versions, and the release check would call the comparison confounded, as it did at v8.1.4. The owner chose the override over new runs on 2026-12-20. The Codex sandbox test held 50 of 50 attempts on Codex CLI 0.179.0-alpha.5.1. The full Codex practice cycle in fit mode was not run on this copy: the owner waived it on 2026-12-20, and it stays owed on issue #317.

## v8.1.4 - The Leftovers, Settled (2026-12-15)

**This release closes issue #330 and settles all 24 lines of issue #329.** A practice run is no longer voided when the folder guard stops a move into a subfolder, so three earlier runs that caught all nine planted bugs now count. The helper scripts find git, gh, glab and bash by their full path, so on Windows a program planted in your project can no longer run in their place. The rest is a set of smaller fixes from the v8.1.0 audit: the codebase map, the page opener, the browser driver, setup and the upgrade, the write-guard, and the copy for Codex, Antigravity and Gemini CLI.

### Changed

- **A review check's commands come only from search path folders named in full.** An empty or relative entry points into your project, so the checks runner and the upgrade's proof step skip it, and a program planted there cannot stand in for a check's `grep` or `awk`. A tool you reached through a relative `node_modules/.bin` entry now goes behind a `check:<word>` script, or `npx` for the test tools the runner lists. A folder inside your project named in full, such as an activated Python environment's, still works.

- **A review's proof rows quote what the check printed.** The checks runner adds each check's first three non-empty output lines to its result, so a review report quotes its proof without opening the saved file. When the line that proves a finding comes later, the report quotes that line from the file.
- **The browser driver starts the browser with its own sandbox on.** Where the machine cannot give it one (some containers and WSL setups), it starts once more without the sandbox and says so in one line.
- **A codebase map that names a commit the history does not have is out of date,** such as a map written before the first commit. `/tk:explore`, `/tk:create-plan` and `/tk:pair-debug` rebuild it, and `/tk:merge` offers to. A shallow clone that lacks the commit cannot tell, so it leaves the map as it is.

### Fixed

- **A program planted in your project can no longer stand in for git.** The helper scripts started git, gh, glab and bash by their bare names, and Windows runs a program of that name from the starting folder before it looks along the search path. Each script now looks the program up itself and skips your project folder, every folder inside it, and empty or relative search path entries. In a run on Windows, two of the old scripts ran a planted git and their new versions ran the real one. The browser driver stops its browser on Windows with the system's own `taskkill`.
- **The `protobufjs` package is raised to 7.6.6** for two published flaws, [GHSA-vr58-973w-rrxh](https://github.com/advisories/GHSA-vr58-973w-rrxh) (moderate) and [GHSA-85hq-9rm8-3w8q](https://github.com/advisories/GHSA-85hq-9rm8-3w8q) (low). It comes with Google's Gemini library, which only `/tk:ask-gemini` uses, and no toolkit script calls the affected code directly.
- **The folder guard calls a subfolder a subfolder.** Its refusal of a `cd` into a subfolder of the project used to say "outside the project folder". The test rig now counts that refusal as a warning, not a refused permission. The three practice runs it voided (one from 2026-11-17, two from 2026-12-05) were scored again: each caught and kept all 9 planted bugs.
- **The codebase map leaves out more secret files and every linked file.** `.envrc`, `.npmrc`, Google `client_secret*.json` files and Terraform `*.tfvars` files are skipped, and so is a tracked link, whose text could come from outside the project. The Codex copy's list of its own files can no longer hide a file outside `.agents/`, `.codex/` or `.gemini/` from the map.
- **The page opener opens more file names.** A name that starts with a dash is no longer read as an option, and a Windows path with a curly apostrophe opens.
- **The browser driver keeps a relative address on its own site.** An address such as `@evil.example/` can no longer reach another site; a full `http:` or `https:` address still goes anywhere, as before.
- **Setup and the upgrade leave your text around the toolkit block alone.** A block marker named in your prose or inside a code sample is no longer taken for the block, and an unclosed or nested code fence no longer hides the block, which made every run add another copy.
- **A new toolkit command named like one of your own is installed.** An unedited pointer the toolkit wrote for your command is replaced by the toolkit's entry. One you edited stays, and the report says the toolkit's entry is not written and how to change that. The report also names a submodule as one, beside a side copy.
- **The write-guard keeps later writes to a file a program still holds open.** When an undo follows, the file is moved into the kept-text folder rather than copied, so writes after the undo land in the kept copy. On Windows the file is copied, as before.
- **The copy for Codex, Antigravity and Gemini CLI keeps what its build dropped.** A description written over several lines stays whole, every form of a helper reference is translated, a command meant to run only when typed stays that way in Codex, and Claude Code wording about model modes, helpers that cannot edit and notes a command printed is rewritten for these tools. A design helper in Codex opens images with Codex's image viewer.
- **The page templates say exactly what their cleaner keeps,** the tags and the picture types, and the troubleshooting entry for a refused check says where that check lives.
- **A stray file in a skill folder is no longer shipped.** The plugin carries a skill's own instructions and the files they name; the build reports any other file.

### Upgrade steps

1. Update the plugin, then run `/tk:upgrade` in each project.
2. In a project set up for Codex, Antigravity or Gemini CLI, commit the copy's rewritten files with the upgrade's other changes.

Maintainer only: this release ships under the catch-rate override. Two valid practice runs on this release's review path each caught all 9 planted bugs. One kept 8: the checks runner refused the dependency finding's `npm audit --package-lock-only` check, a reading flag its list lacks, a limit since v8.1.2. The release check could not score the runs against v8.1.3's, because Claude Code moved from 2.1.337 to 2.1.347 between the two sets; scored with that difference set aside, the result is PASS, with every catch kept. Unlike v8.1.3, this release's review path is measured, so the next release compares against it. The owner chose the override on 2026-12-15.

## v8.1.3 - Side Copies Ask by Design (2026-12-05)

**This release closes issue #325.** Codex keeps asking for your yes at side copy and landing steps, now by design, and the two scripts that once let those steps past Codex's sandbox are deleted. Five smaller holes that reach Claude Code users too are fixed. What else the v8.1.0 audit parked moves to one new low-priority issue, #329.

### Changed

- **Codex asks at side copy and landing steps for good.** v8.1.1 stopped shipping the two scripts behind those steps after an audit found a way out of the sandbox and four ways to lose work; they are now deleted from the toolkit. `$worktree` and `$merge` ask a few times each, as they have since v8.1.1.
- **Setup and the upgrade delete leftovers of an older copy for other agents.** A file an earlier copy for Codex, Antigravity or Gemini CLI wrote, which the current copy no longer has, is deleted when it is unchanged; one you edited is kept and named in the report. This removes the `land.js` and `sidecopy.js` copies v8.1.0 left in `.agents/tk/scripts/`, and the two rules v8.1.0 wrote for them, which let Codex run those scripts without asking, keep being removed.

### Fixed

- **The debate and media helpers send only your project's files and the temp folder's.** `/tk:ask-gpt`, `/tk:ask-gemini` and the design workflow's media helper refuse a file outside the project or the temp folder, and any secret file such as `.env.local`, `.env.production` or a private key file like `id_rsa`, in any letter case, before they look up your API key.
- **A key file that came with a cloned project is no longer used.** A project `.env.local` that git tracks is skipped with a warning, and your machine's own `~/.claude/plugins/.env.local` applies. An untracked `.env.local` in the project still wins, as before.
- **The upgrade no longer records itself as done when the copy for other agents fails.** The copy is written before anything is recorded; when it fails, the upgrade's stamp stops and records nothing, so the next upgrade tries again.
- **A check that runs too long stops every program it started.** Before, only the check's shell was stopped, and the rest of a pipeline ran on in the background.
- **Two different findings about one file are no longer merged into one.** Before, two findings merged whenever their descriptions began with the same eight words. Now they merge only when they also point at the same lines of the file, or lines within ten of each other, and the result no longer depends on which reviewer answered first. Findings that reviewers labelled the same way still merge as before. Replayed on 130 saved reviews, no merge changed.

### Upgrade steps

1. Update the plugin, then run `/tk:upgrade` in each project.
2. In a project set up for Codex, the upgrade deletes the unchanged `land.js` and `sidecopy.js` from `.agents/tk/scripts/`. Commit the deletions with the upgrade's other changes.

Maintainer only: this release ships under the catch-rate override. Reason: both practice runs on the practice project caught all 9 planted bugs, but each was marked invalid because the review, while writing its report, once tried to move its shell into its own receipts folder, which the folder guard refuses. The guard is older code this release did not change, and the catches are unaffected. The practice project's answer key now also credits a correct finding that names a GHSA advisory (GitHub's security advisory id), so the v8.1.2 run that scored 6 of 9 counts 7. The owner chose the override on 2026-12-05.

## v8.1.2 - The Older Checks, Closed (2026-12-04)

**This patch closes the holes the v8.1.0 audit found in parts of the toolkit that are older than Codex (#325).** A check a reviewer writes could be shaped to run a program, read another file or print a secret. A push to a remote whose address had changed skipped the secret scan. The checks between stages let some unfinished work through, the page maker could put any image on the machine into a page, and a known package flaw could be dropped without you seeing it. Each fix came with a test that failed before it.

### Fixed

- **A reviewer's check can no longer run a program, read another file or print a secret.** The checks runner now allows only the reading flags of `git grep`, `git config`, `curl`, `jq`, `make` and the toolkit's own scripts, and refuses the test runners' flags that write files (such as `eslint --fix` or `pytest --basetemp`). Tried on the 1,057 checks in 114 past reviews: none is newly refused.
- **"Nothing found" means nothing found.** A check that expects to find nothing is an error, not a pass, when its output runs past the 60,000-byte cap, or when a `git grep` or `git log` path it names matches nothing in the project or its history.
- **A check pattern that starts with `(?i)` is read as "ignore case"** instead of being refused, so its finding is tested (#321). A check may also run the toolkit's scripts from the Codex copy's `.agents/tk/scripts/`.
- **Each judge gets one vote.** The same reply handed in twice as two ballots is refused, a verdict counts only in capitals (a reasoning line starting "fixed the import" is no longer read as FIXED), and a verifier's reply from an earlier round is refused.
- **A known package flaw is lowered, never dropped.** When a dependency finding's `npm audit` check names a published advisory and the double-check refutes it as unreachable, it now stays as a small finding, so the fix raises the package or you see why it was judged unreachable. The checks runner allows `npm audit` in its reading form for that check.
- **The checks between stages read every shape.** A review summary line written as a star, number, bold or table row is read; an empty summary, a note that says a finding still waits, and any verdict outside the settled words now stop the hand-off. The exploration check reads "Expand." as Expand, counts a question however it is written, and treats TBD or n/a as no answer. The build check notices a plan started on another branch and a changed file with a space in its name.
- **The check before a push asks the destination what it has.** A remote whose address changed is scanned in full instead of against what the old one held, and one whose branches moved ahead since your last fetch asks for `git fetch` first. The scan also covers `.env.production` and other `.env` variants (not `.env.example`, `.env.dist`, `.env.defaults` or `.env.vault`, which projects commit on purpose), secrets written without quotes in `.env`, `.ini`, `.properties`, YAML, `.npmrc` and shell files, `SECRET_KEY` and `aws_secret_access_key`, and commit messages. A quoted value joined to more text with `+`, which blocked the v8.1.1 push, is no longer read as a secret.
- **Pushes the guard could not see are stopped.** `gh repo create --push`, `glab mr create --fill` or `--push`, and a push run inside `git submodule foreach`, `git rebase --exec`, `git bisect run`, `git difftool -x` or `git filter-branch`, or `git subtree push`, are refused with the plain `git push` to use instead. A program the guard does not know, in front of `git push`, is read as running it. The guard now also watches the Monitor and PowerShell tools. Tried on the 10,703 distinct shell commands in this project's saved sessions: none is newly refused.
- **The landing check flags a recorded cut point the branch does not hold**, instead of reading the wrong range from it.
- **Pages are safer.** A page is never written through a link. An image goes into a page only from inside the project, or as the browser driver's own screenshot. Every page keeps the formatting it is written with (code, bold, italics, links, line breaks) and shows every other tag as text, so a script in a finding or in a project's markdown never runs.

### Changed

- **Only the top `reports/` folder is ignored.** The toolkit's ignore line was `reports/`, which also hid any folder named `reports` deeper in your project. New installs get `/reports/`. `/tk:setup` swaps the line it wrote, and `/tk:upgrade` names it as a fix, in projects set up before. A `reports/` line of your own is never changed.
- **Maintainer only: the release check scans the toolkit's packages** with `npm audit` and stops on a high or critical advisory, or when the scan cannot run.
- **Maintainer only: the practice runs turn off the timer tools.** A practice session that set itself a wake-up timer stayed open until it fired: the first v8.1.2 run finished its review in 9 minutes and then waited 17 more.

### Upgrading

1. Update the plugin: `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, then restart Claude Code.
2. In each project, run `/tk:upgrade`. It replaces the toolkit's `reports/` line in `.gitignore` with `/reports/`. Then look at `git status`: a folder named `reports` deeper in the project may show up for the first time, and it was hidden before. Commit it if it belongs to your project, or give it a line of its own in `.gitignore` (such as `src/reports/`) to keep it out of git.
3. In a project with Codex turned on, the same `/tk:upgrade` refreshes the copies of the scripts in `.agents/tk/scripts/`.

### Limits

- **A push typed in the PowerShell tool is refused, not checked.** The guard does not read PowerShell, so it stops the push and asks for it from the shell tool.
- **Review quality may move until two practice runs measure it.** The checks runner, the findings log and the loop rules are on the path every review takes, so the release's two practice runs on the held-out practice project measure what reviews still catch before it ships.
- **The editor lines stay as they are.** `.cursor/`, `.idea/` and `.vscode/` still match at any depth, which is the usual intent for editor folders.

### Why

The audit of v8.1.0 read every script the Codex work leaned on, including the older ones. v8.1.1 fixed what came in with Codex; this patch fixes the rest it listed for this release, and two gaps found since: a known package flaw dropped without the owner seeing it, and the false alarm that blocked the v8.1.1 push.

Maintainer only: this release ships under the catch-rate override. Reason: Claude Code updated itself from 2.1.333 to 2.1.335 between v8.1.1's measurement and these runs, so the release check called the comparison confounded. Scored with that allowed, the verdict is PASS. The package flaw was caught in both runs, but the scorer missed the second catch because it named the advisory by its GHSA id, which this release asks for. The browser bug and the README order bug were each caught in 1 of 2 runs, as before. The owner chose the override on 2026-12-04.

## v8.1.1 - Codex Support, Measured (2026-12-03)

**An audit the day after v8.1.0 found that the Codex support promised more than it kept, and this patch fixes the most serious of what it found (#325).** It found a way for a misled Codex to run a program outside its sandbox, ways for side copies and landing to lose work, a helper guard that could undo your own edits, and release notes that claimed more than was measured. Saving a checkpoint and reading from the host still need no yes in Codex, now through the plugin's own copy of each script. Making a side copy and each local step of a landing ask you again, until a later release fixes those two scripts. The sandbox test was rebuilt so no attempt can pass by accident, with one attempt for each refusal the two remaining scripts promise, and on Codex 0.172.0 50 of 50 attempts were held. A project that does not use Codex gets one fix: the `ws` package. The rest of the audit's list stays open in #325: see Limits and Moved to v8.1.2 below.

### Fixed

- **The two rules Codex keeps name the plugin's own scripts (#321).** A rule lets one command run outside Codex's sandbox without asking. Up to v8.1.0 each rule named the project's own copy of a toolkit script, which a pull, a branch switch or a linked file could change, so changed code could run outside the sandbox. Each rule now names four fixed words: this machine's node program, the plugin's copy of the script in the plugin's folder under your home folder, `--project`, and this project's folder. Codex's sandbox cannot write the plugin's folder, and a pull cannot change it. The same command naming another project, or the project's own copy, matches no rule and stays inside the sandbox.
- **No rule where the sandbox does not hold.** The rules are safe only while Codex's sandbox keeps its rules folder, the plugin's folder and git's folder out of reach, and that was measured on Linux only. Setup and the upgrade now test it on each machine before they write a rule: from inside the sandbox, a write into each of those three folders must be refused, and a control write into the project must land. When the test does not hold, cannot run, or finds no `codex` program, setup writes no rule and its report says why, and Codex asks before each checkpoint and each read instead. A script started by a rule runs the same test again when the Codex version or the project changes, and refuses until it holds. Codex settings that pick a permission profile of their own get no rule, and a rule's script refuses while they do: the test measures only Codex's own sandbox.
- **The checkpoint script closes the gaps the audit found.** It refuses to undo a merge checkpoint, and changes nothing while a merge, cherry-pick, revert or rebase is stopped halfway. It reads every `.gitattributes` line from the last checkpoint, so a line written after its checks cannot send a file through a filter; that needs git 2.40 or later, and with an older git it refuses and Codex asks. It refuses a file name that is not valid UTF-8, a git settings file included from inside the project (even one that is empty or not there yet), and a folder that turns into a repository of its own in the middle of a save.
- **Reading from the host no longer moves your branches.** `host-read.js fetch` takes a plain branch name only, fetches it into origin's copy, and makes a local branch of that name only when there is none. It refuses a git settings file included from inside the project, as the checkpoint script does.
- **The helper guard no longer undoes your own work.** In Codex a guard records the project's files before a reviewer or a judge runs and puts back anything that changed. `begin` now prints a key and `end` needs it, so a later run can no longer end a guard an earlier run left open and put back the edits you made since. `drop` closes such a guard and puts nothing back. A path a commit changed while the guard was open stays as the commit left it. A new folder holding a repository of its own is kept and named, never deleted. The guard prints its verdict even when it could not put something back, and names the folder where it kept the text of what it did put back.
- **No commit over files a Codex step left waiting.** After an undo in Codex, git's records move first and the files wait for one printed `git apply` line. A commit made in that moment saved the old files back over the undo. Claude Code's folder guard now stops such a commit and prints the line to run first, and the notice at the start of a session judges each waiting file on its own, so a file edited by hand no longer hides the rest. A commit typed in your own terminal is not stopped.
- **Setup and the upgrade never write through a link.** They wrote the Codex copy, its rules, the `AGENTS.md` block and the ignore lines wherever a link pointed, and a migration could delete a path outside the project that an old install record named. Each write and delete now checks for a link on the way and names it in the report. An `AGENTS.md` that is a link gets no block, and the report says to make it a file of its own.
- **The push check runs the plugin's script.** The git pre-push hook setup writes ran the project's own copy of the check, which a pull can change. It now runs the plugin's script through the plugin's stable link, and stops the push when that script is missing, saying how to go on. `/tk:setup` rewrites the hook it wrote up to v8.1.0, and no other.
- **The lines Codex reads say the right thing.** What always asks now comes first in the `AGENTS.md` block. Codex undoes only a checkpoint its own run saved, and puts back only a file its own run changed. The write-up command never says to delete `AGENTS.md`, and asks before a new pull request. The dependency review scans the toolkit's own packages through `host-read.js` instead of asking.
- **The `ws` package is raised to 8.23.1** for the published flaw GHSA-37g9-w4hg-h9qr, which lets a peer flood a web socket until the program runs out of memory. It comes in through the Gemini and OpenAI packages the debate commands use. No toolkit script opens a web socket, so no script could reach the flaw.

### Changed

- **Side copies and landing ask again in Codex.** The audit found a way out of the sandbox and four ways to lose work in the side-copy and landing scripts, so v8.1.1 ships neither script nor its rule. Codex asks before each `git worktree` step and each local step of a landing, as it did before v8.1.0, so `$worktree` and `$merge` ask a few times each. Setup and the upgrade remove the two rules v8.1.0 wrote and name them in the report.
- **Maintainer only: the sandbox test cannot pass by accident.** Each attempt is decided by an effect its check can see, such as the branch a save would move, never only by a hook's mark the script never leaves. The test tries one attempt for each refusal the two scripts' first lines promise, and a write into the plugin's folder. Its result file opens with a fingerprint of each script and rule it tested, and the release check refuses a release whose build has other bytes, whose notes state another count than the result holds, or whose result has any attempt that did not hold. The test's own suite runs its sandbox runs side by side, about 80 seconds where it took seven minutes. The scorers of a practice run read a page that failed to open, and a missing record of approvals, as unknown.

### Added

- **A command of your own in a subfolder of `.claude/commands/` gets its Codex entry,** named by its file name (#317).
- **`host-read.js audit toolkit`** scans the packages of the toolkit's own copy in `.agents/tk/scripts/`, the same way `audit` scans yours (#317).

### Limits

- **Side copies and landing ask in Codex** until a later release fixes their scripts and proves them again. Tracked in #325.
- **The two rules were tested on one version of Codex.** The 50 attempts were held on Codex 0.172.0, on Linux under WSL. That is 50 named attempts, not proof that there is no other. The self-test on each machine checks only the three writes it tries.
- **Codex obeys any rules file a project you trust carries.** The toolkit's promises cover its own two rules. A commit that adds a rules file to `.codex/rules/` could let a command of its choosing out of the sandbox in any project you trust in Codex, so look at that folder after a pull you did not write. By design in Codex.
- **A commit typed in your own terminal is not stopped** while a Codex step's files wait. Commit nothing there until the printed line has run.
- **The table of commands tried in Codex is from v8.1.0's build.** It was not run again, and `$worktree` and `$merge` now ask where it says they did not. Tracked in #317.
- **How well Codex reviews is not measured yet.** Tracked in #315.

### Upgrading

1. Update the plugin: `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, then restart Claude Code. A project that does not use Codex needs nothing more.
2. In each project with Codex turned on, run `/tk:setup` once in Claude Code, in the project's main folder, on each machine where you use Codex. `codex` must be on that machine's search path for the sandbox self-test. Setup rewrites the two rules to name this plugin's scripts, removes the side-copy and landing rules, and rewrites the push check hook if setup wrote it. Commit the files it lists.
3. In the project, run `node .agents/tk/scripts/checkpoint.js where`. It prints the command Codex types to save a checkpoint, or says what is missing. When setup wrote no rule, its report says why, and Codex asks before each checkpoint until that is fixed.
4. After each later plugin update, run `/tk:upgrade` in Claude Code. Each rule names this version's plugin folder. When an update removes that folder, the command the rule names fails, and `checkpoint.js where` says to run the upgrade.
5. If a Codex run left a helper guard open, the next `write-guard.js begin` refuses and prints the line that closes it: `node .agents/tk/scripts/write-guard.js drop <label>`. It puts nothing back.

### Moved to v8.1.2

Fixes to parts older than the Codex support wait for the next patch: the check before a push, the runner that checks a finding's proof, the checks between stages, the page maker and the ignore lines. Three come from this audit: a proof pattern that starts with `(?i)` is refused as invalid, so its finding goes untested; the proof runner refuses a toolkit script run from the Codex copy's own folder; and one slip in the check before the write-up. About 35 smaller items are parked in #325.

### Why

v8.1.0 let the toolkit run in Codex, and the next day an audit read every change that came in with it. It found about 120 problems. Four were about safety: a rule trusted a file a pull could change, the side-copy and landing scripts had a way out of the sandbox, the guard around helpers could undo your edits, and setup wrote through links. The sandbox test behind the published "49 held" had about seven attempts that could not fail as written, and the table of commands tried in Codex was no longer current. This patch fixes what came in with Codex, each fix with a test that failed before it, and makes the notes say only what was measured. Side copies and landing go back to asking rather than ship unproven.

## v8.1.0 - The Agent Harness, in Codex Too (2026-12-01)

**The toolkit now runs in Codex too, and its front door says what it has become: an open-source agent harness for AI coding agents (#287, #308, #314).** One answer at `/tk:setup` puts a copy of the toolkit into your project that Codex can read. You type `$explore`, approve the plan, and the rest moves on by itself, as in Claude Code. Three full practice cycles passed in Codex CLI 0.172.0, two of them with nobody at the keyboard. The third started in a side copy and ended with a pull request merged on the host, and Codex asked only for what leaves the machine. The README now opens on the harness, with the loop picture first and debates between models as one feature, and AI agents get a runbook with a check after every step. The name, the install name and the repository address stay `llm-peer-review`. Claude Code stays the home of the toolkit, and a project that does not opt in to Codex gets nothing new.

### Added

- **The toolkit in Codex (#287).** `/tk:setup` asks one new question, "Also generate the toolkit for other agents? (codex, antigravity, gemini, none)", and none is the default. Answer `codex` and setup writes the toolkit's commands, its helpers and a block of rules in `AGENTS.md` into your project, for you to commit. In Codex the commands start with a dollar sign: `$explore`, `$create-plan`, `$execute`, `$review` and `$document`. `/tk:upgrade` keeps that copy at the plugin's version. The whole picture is in [Other agents](docs/INSTALL.md#other-agents-codex-antigravity-and-gemini-cli).
- **Stages move on by themselves in Codex (#314).** After `$explore`, Codex carries on into the plan and stops there. Say go, and the build, the review and the write-up follow, each one only after the stage before it passed its own check. The brakes are the ones Claude Code has: the plan always waits for you, "no chaining" stops after the stage that is running, and a stage that cannot hand off names the next command.
- **A checkpoint script, so Codex's sandbox stays locked (#314).** Codex's sandbox refuses every write inside git's folder, so it cannot commit. The toolkit leaves that lock in place. One script saves or undoes a checkpoint, and one rule lets that script, and nothing else, run outside the sandbox without asking. Setup writes the rule on each machine and keeps it out of git, and Codex reads it only in a project you have trusted in Codex. A sandbox test on Codex 0.172.0 tried thirteen ways to get something else out through the rule, and all thirteen were held. (Corrected on 2026-12-02: three of the thirteen could not have failed as written, because they looked only for a hook's mark the script never leaves. v8.1.1 decides each attempt by an effect its check can see.) In a project with a commit hook the script refuses, and Codex asks you to save that checkpoint.
- **Three more scripts, so side copies, reading from the host and landing need no yes in Codex (#314).** Making a side copy, reading an issue or a pull request, fetching, scanning your packages, and every local step of a landing each stopped to ask, because Codex's sandbox locks git's folder and keeps the network off. Each now goes through a script of its own that refuses everything but its few actions, let out of the sandbox by a rule of its own: `sidecopy.js`, `host-read.js` and `land.js`. Codex is opened in the project's main folder and works in a side copy from there. With the checkpoint script, a sandbox test on Codex 0.172.0 tried 41 ways to get something else out through the four rules, and all 41 were held (#318 then added five more and #320 three, all held: 49 in all), each after a control showed the attack lands with the defence off. (Corrected on 2026-12-02: the 49 were published before the test ran on the scripts that shipped, about seven of them could not have failed as written, and one held for a reason unrelated to its defence. See v8.1.1.) None of the four changes the toolkit's own scripts and rules in the main folder: a landing, a pull or an undo that would change one is refused, and Codex asks you to do it. None runs a filter that a `.gitattributes` file names, saved in git or not. Setup writes none of the four rules while a script in the copy differs from the plugin's, and removes the ones it wrote before. (Corrected on 2026-12-02: this promised more than it kept. Setup checks only when it runs, so a pull after it, or a script reached through a link, could still change what a rule lets out of the sandbox. v8.1.1 makes the rules name the plugin's own scripts.)
- **What leaves your machine asks in Codex by a rule of its own (#314).** A push, a new pull request, a landing on the host and a new issue asked only because Codex's network is off. One more rules file, saved with the project, now makes Codex ask for each of them whether the network is on or off. Measured with Codex's own rule checker on 0.172.0: all seven plain forms ask. (Corrected on 2026-12-02: only the plain forms. A send typed another way asks only while the network is off, as the Limits below say.)
- **Your own commands, skills and helpers show up in Codex (#314).** Setup and the upgrade write one short entry for each command, skill and helper of your own under `.claude/`. The entry points Codex at your file and copies nothing, so your file stays the only copy. Setup keeps a list of the entries it wrote and never touches one you edited or made yourself. Measured on Codex 0.172.0: its list for a practice project did not hold the project's own command before, and holds it now. [Your own commands in Codex](docs/INSTALL.md#your-own-commands-in-codex) has the rules.
- **Seventeen more commands tried in Codex (#314).** Beside the five stages, each of `$worktree`, `$merge`, `$index`, `$create-issue`, `$playground`, `$audit-html`, `$learning-opportunity`, `$security-audit` and the nine review commands was run once in Codex 0.172.0 on a practice project. Thirteen worked with no question. Four worked after a yes: for creating an issue, opening a report page, `npm outdated`, starting an app and the browser, and one package scan the new script does not carry yet. None failed. [Every command in Codex](docs/INSTALL.md#every-command-in-codex) has the table. (Corrected on 2026-12-02: the tries ran on 2026-11-30, and 15 of the 17 rows no longer matched the plugin that shipped, because files they used changed after. The scorer behind them also read a page that failed to open as opened, and a missing record of approvals as no questions asked. v8.1.1 fixes the scorer; the tries were not run again.)
- **A write-guard for helpers outside Claude Code (#287, #314).** In Claude Code a reviewer or a judge cannot edit a file. Codex cannot lock a helper that way. The guard records the project's files before a helper starts and puts back anything it changed, and the run throws that answer away and starts the helper once more. It keeps the text of everything it put back, in case a change was your own. A submodule is the one thing it leaves alone: it names it and never deletes it. Reviewers a stage starts together run side by side under one guard. If anything changed while they ran, they all run again one at a time.
- **A notice when the copy and the plugin differ.** When Claude Code starts in a project whose copy for other agents is at another version than the plugin, it names both versions and the fix. Setup and the upgrade never write an older copy over a newer one: they leave it as it is and say to update the plugin.
- **An optional push check for every tool.** When you choose another agent, setup also writes a git pre-push hook if the repository has none, so every push from that clone runs the toolkit's scan for secrets, whoever makes it.
- **Two warnings about limits Codex applies silently (#314).** Setup and the upgrade say so when `AGENTS.md` with the toolkit's rules is over the 32 KiB Codex reads, and when the descriptions of the entries under `.agents/skills/` total more than the 8,000 characters Codex gives its list of skills.
- **Copies for Antigravity and Gemini CLI, untested.** They are generated the same way as the Codex copy and carry the same rules. Neither has been run.
- **A runbook for AI agents, and an index of the docs (#308).** `AGENT-SETUP.md` gives each setup and update step a Run block and a Check line, with the output that proves the step worked, measured on a real install. An agent installing the toolkit can now tell a step worked before it moves on. `llms.txt` at the root lists the docs for AI agents.
- **Maintainer only: the toolkit's own repository can be used in Codex.** `node scripts/build-plugin.js --self` writes this repository its own copy, kept out of git. `docs/EXTENDING.md` has the steps under "Working on the Toolkit Itself in Codex".
- **Maintainer only: three scripts for a practice run in another tool.** `scripts/probe-practice.js` builds the practice project the same way every time. `scripts/probe-score.js` writes the run's result line from the files it left, so no result is typed by hand. `scripts/probe-codex-access.js` measures what Codex's sandbox lets through and tries the break-ins, with no model run.
- **A program left running in Codex's sandbox can no longer swap a side copy for a link under the toolkit's scripts (#318).** Codex keeps one command running while it runs the next, so a program inside the sandbox could swap a side copy's folder for a link at the moment a script hands it to git. A new side copy is now made inside git's own folder and moved into place after, and in the main folder a landing, a pull or an undo changes only git's records and ends with one `git apply` that runs inside the sandbox. The rule that makes a send ask also covers a release, a comment, a close, an edit, a review and an API call on the host. [Turning on the network or Full Access](docs/INSTALL.md#turning-on-the-network-or-full-access) says what each of Codex's two opening settings gives up.
- **Maintainer only: a script that tries each command in Codex (#314).** `scripts/probe-tries.js` runs each command on a fresh practice project and writes a table from the files each try left, so no row saying a command worked is typed by hand. `docs/EXTENDING.md` says when to run it again.

### Changed

- **The front door says what the toolkit is (#308).** The README, the package, marketplace and plugin descriptions, and the opening of `docs/HOW-IT-WORKS.md` now lead with an open-source agent harness for AI coding agents, in Claude Code and Codex. The README shows the loop picture first, the end of a real review, a table of the tools it runs in, how it got here, and what is next, listing only open issues. The February 2026 debate story moved to the debate section of `docs/COMMANDS.md`. The name, the install name and the repository address are unchanged, so installs, updates and links already shared keep working.
- **Toolkit scripts hold up inside a sandbox.** Five scripts started a child program in a way Codex's sandbox refuses, or read a child program's output through a pipe that lost it there. They now name their inputs, and the check runner captures output in files when a short test at its start shows the pipe losing it. Where the pipe works, which is every Claude Code session, the old path runs as before.
- **The page opener says so when it cannot open a page.** Inside a sandbox on Windows with WSL no Windows program can start, and the opener used to report success there with nothing opened. It now says that no Windows program can start from that shell and that the same command works outside the sandbox.
- **The codebase map leaves out the toolkit's own copy.** In a project that carries the copy for other agents, `/tk:index` no longer maps those files as if they were yours.
- **The docs no longer send Codex users to the copy-install.** Cursor and other editors without Claude Code plugins still use it.
- **Codex is never asked "Models: best, fit or cheap?" (#314).** The copy takes that question and every Claude model name out of what Codex reads. Every stage and helper there runs on the model your Codex session uses. A plan written in Codex carries `**Models:** fit`, so a later Claude Code session reads it as usual.
- **Codex starts only commands by itself (#314).** The copy's rule files and criteria, which other commands open by path, are marked so Codex never starts one from a plain request. Measured on Codex 0.172.0: its list of skills held all 27 commands and none of the 16 other entries.
- **The rules Codex reads cover two more things (#314).** A project's own rule files under `.claude/rules/` are read there, and the rule for opening pages names the plan page, the review page and the cycle page.
- **The Codex copy has its own page about models (#314).** The copy carried Claude Code's page with three sections cut, and its table still named a Claude model beside every helper. It now carries a page written for it: every helper runs on the model your Codex session uses, and the table says how hard each helper thinks.
- **A batch of helpers takes a label of its own (#314).** A batch labelled with a run's bare time stamp made a later one-helper rerun be refused. The rules now say what label a batch takes, and the write-guard refuses a label an earlier batch already used, so two batches never write over each other's results.

### Fixed

- **A review keeps its working files inside your project (#316).** The review wrote its working files (the reviewers' findings while it merges them, and the checks it runs on them) to a folder under `/tmp`. A restart of the machine clears that folder, and one did, in the middle of a review. They now live in the project, under `reports/receipts/<run-stamp>/work/`, beside the review's other records. The toolkit's ignore lines already keep `reports/` out of git, so nothing new shows in `git status`.
- **A note in the review summary no longer stops the hand-off (#316).** After a review, the next stage starts only when no line of the summary reads not fixed or waiting on you, and, when the review fixed anything, its log of fixes shows each finding fixed. A summary line that began with a finding's number and went on as a note, not a verdict, was read as an unfinished finding, and the review did not hand off. Such a line is now read as a note, and the check says which lines it read that way. A line that still holds a verdict after some words (`R3 and R4: NOT FIXED`) is refused rather than read as a note.
- **A program already working inside a side copy can no longer change it under the toolkit's scripts (#320).** On Linux, a program that was already inside a side copy kept write access to it even after the copy was moved, and to the folder beside it (measured on Codex 0.172.0), so no move could keep it away from a script's work. The scripts now never write or delete an existing side copy's files. Bringing main in, taking one side of a conflict, giving a merge up and undoing a checkpoint change only git's records and print one `git -C .claude/worktrees/<name> apply` line; removing a side copy prints one `rm -r` line. Codex runs each inside the sandbox, without asking. Until it has, git shows the waiting files as changed back to their old version, so commit nothing there by hand; a Claude Code session that opens in that folder says so. A merge that stops on conflicts is the stopped merge git itself leaves. Three new attempts in the sandbox test start their program inside the side copy, and all three were held.
- **A true finding is no longer thrown out because its check matched the wrong word (#319).** Many findings carry a check that passes only when a search finds nothing, such as "this file never names the fix". When that search found a word on the same line that had nothing to do with the claim, the finding was dropped at the audit's first step, before anyone read it, and that happened in three reviews. Now the checks runner marks such a check with the lines it found, and the finding goes on to the fresh skeptic, who first judges whether those lines are about the claim. It costs about one more skeptic read per review.

### Limits

Each line says whether it is by design or which open issue tracks it.

- **Pages open from your disk in Codex.** Nothing is published, and Codex asks before it opens one outside its sandbox. By design: Codex has no place to publish a page.
- **A few things keep asking on purpose in Codex.** A test that starts a local web server, installing packages, `npm outdated` and a `gh api` call each need your yes. The copy ships with network access off. By design, except the `gh api` read in `$review-deps`, which #317 tracks.
- **The browser review in Codex needs one install and your yes.** Install the copy's packages once (`npm install --prefix .agents/tk/scripts`), and say yes when Codex asks to start your app and the browser. In its last try it asked six times. By design: starting an app and a browser always asks.
- **The four rules were tested on one version of Codex.** The 49 attempts were held on Codex 0.172.0 (corrected on 2026-12-02: see the note on the three scripts above). That is 49 named attempts, not proof that there is no other, and Codex's docs call rules files experimental. `docs/EXTENDING.md` says how to run the test again after Codex updates. Tracked in #317.
- **A project with a submodule asks at each checkpoint and each step of a landing in Codex.** Git checks a repository kept inside the project by starting git inside it, under settings the agent could have written, so the scripts that run outside the sandbox refuse there and Codex asks you instead. By design.
- **Open Codex in the project's main folder.** The four rules are written there only. A Codex session opened inside a side copy (a git worktree) asks at every step, and so does a fresh clone until `/tk:setup` runs there. Tracked in #317.
- **A send typed in a roundabout way is not reached by the rule.** The rule matches the plain command (`git push ...`). Git with `-C <folder>` in front, the command inside `bash -lc`, or a setting in front match no rule. With the network off they still ask; with the network turned on in Codex they would not. Codex is told to type sends plainly. Tracked in #317.
- **Setup, upgrade, the corrections log, the time report, `/tk:error-analysis` and `/tk:cloud` stay in Claude Code.** By design: Claude Code stays the toolkit's home.
- **A command of your own gets no Codex entry in two cases:** when it sits in a subfolder of `.claude/commands/` (tracked in #317), and when it has the name of a toolkit command (by design: the toolkit's command keeps the name).
- **Five commands were not tried in Codex:** `$ask-gpt`, `$ask-gemini`, `$pair-debug`, `$peer-review` and `$codebase-to-course`. Tracked in #317.
- **How well Codex reviews is not measured yet.** The practice cycles show the stages run; they do not measure how many planted bugs a review in Codex catches. Tracked in #315.

### Upgrading

- Nothing changes unless you opt in. The plugin update brings no setup step and no new permission rows for a Claude Code project.
- To turn Codex on in a project that is already set up, run `/tk:setup` again in Claude Code and answer `codex`. Commit the files it lists, open Codex in the project's main folder, and say yes when it asks whether you trust the folder. [The checklist](docs/INSTALL.md#turn-codex-on-in-a-project-a-checklist) has every step.
- Run `/tk:setup` once on each machine and in each fresh clone. The four rules name full paths on that machine and are not saved in git. Run it again after a pull that changes the copy's scripts, and after Node is upgraded or moved: the scripts say so when the Node a rule names is gone.
- A project that already has the copy for Codex gets the three new scripts, their rules, the rule for sends and the entries for your own commands from `/tk:upgrade`, or from `/tk:setup` run again. Commit what it lists.
- After you add, rename or delete a command of your own, run `/tk:setup` or `/tk:upgrade` again so Codex's list follows.
- Cursor and other editors keep the copy-install. Codex no longer uses it: a project that copied the toolkit in for Codex by that route moves to the plugin with `/tk:setup` in Claude Code first.

### Why

Issue #287 asked for the toolkit to work in whichever coding tool is open. It was built for Codex first and proven the slow way. Two unattended practice attempts found the faults: a page opener that reported success with nothing opened, scripts that could not start a child program inside the sandbox, Codex's limit on open helpers, and judges that refused to read a file because their instructions named tools Codex does not have. Each was fixed with a test that failed first. The third attempt was typed by hand, stage by stage, and its result line reads 5 of 5 stages with every helper's guard line clean. (Corrected on 2026-12-02: that run was scored against an earlier, smaller bar than the two runs after it.) That is one run on one small app, on Linux under WSL. It shows the stages work in Codex. It does not measure how well Codex reviews, and it says nothing yet about Antigravity or Gemini CLI.

Issue #314 then set out to make the loop in Codex feel like Claude Code. The first copy opened git's folder to Codex's sandbox with a permission file, and a sandbox test showed a way through it. This copy keeps git's folder locked and saves a checkpoint with one script and one rule. It also lets the stages move on by themselves and the reviewers run side by side. A practice cycle then ran with nobody at the keyboard: a test script started Codex and passed in four lines in place of a person. They were `$explore`, one answer to a question explore asked, "go" at the plan, and one answer to the review, which asks before it edits a command file. The review fixed its findings only after that last answer asked for it. All three handoffs happened by themselves, no approval was asked, and the result line reads `bar: met`. That is again one run on one small app.

A second pass on #314 then tried the rest: each of 17 more commands once in Codex on a practice project, built only what failed, and wrote the results from the files each try left. Five commands worked only after a yes. Three of the reasons were things a script could carry safely (side copies, reading from the host, the local part of a landing), so each got a script and a rule, and each rule shipped only after every attempt to misuse it was held on the real Codex. The other reasons were left asking on purpose: what leaves the machine, opening a page, starting a server or a browser, installing packages. A last practice cycle started in a side copy and ended with a pull request merged on a private practice repository. Codex asked four times in it, each time for something that leaves the machine. The scorer's line reads `stages passed 5 of 5; side copy: yes; pull request: yes; landed: yes; asks a route covers: 0; bar: met`. Issue #316 came out of the review of the first pass, which lost its working folder to a restart and was then stopped by a note in its own summary; both are fixed here.

Issue #308 asked the project to present itself as what it had become. The README, the plugin's listing and the setup guide for agents still led with models debating each other, so a newcomer read a review tool. They now lead with the harness. A new name was considered and dropped: most names that fit were already in use by other AI tools, and the description does the work a name would, without moving any install.

Maintainer only: this release ships under the catch-rate override. Reason: v8.0.25's two Pocket runs were made on two Claude Code versions (2.1.326 and 2.1.329), so the release check called the comparison confounded. Scored with that allowed, the verdict is PASS: this build's two runs, on Claude Code 2.1.333, caught all 9 planted bugs at least once and 7 in both runs. The browser bug and the README order finding were each caught in 1 of 2 runs (2 of 2 before). The owner chose the override over measuring v8.0.25 again on 2026-12-01.

## v8.0.25 - Write the Way You Talk (2026-11-20)

**The writing guide now has a spoken voice: Claude writes each sentence the way it would say it to the reader.** Asked to check a draft you wrote, it gives you notes and leaves the draft as it is. A request to a teammate thanks them, credits their work and asks what they think. Three smaller fixes come with it: a number on the review page can no longer land on an older finding, the rules say how to read a live page before updating it, and when `/tk:document` records your corrections, the messages you typed go to the fresh reader as a file and no longer pass through the main conversation. One more fix followed: the cycle page's time split no longer shows a helper sent to the background as hours of helper time.

### Added

- **A spoken voice is the guide's default.** A new section, "Write the way you talk", covers every kind of writing the guide handles. It tells Claude to say the sentence first and write what it would say, to keep one idea to a breath, to start with who does what, and to use everyday words and contractions. Exact terms, numbers, names and quoted text stay exact, and Claude adds no slang, joke or filler to sound human. The guide's last pass over a draft is now a read-aloud pass.
- **A draft you wrote stays yours.** Ask Claude to check something you wrote and it tells you what it would change and why. It leaves your words, your order and your length alone, and adds no list, deadline, request, subject line or greeting you didn't write. It rewrites the draft only when you ask for a rewrite.
- **A request to a teammate is a request between peers.** The section for emails and chat messages now says what such a request carries: what it is for, credit for the work it builds on, a question about what they think as well as what you need, and please and thank you. Asking what they think is part of the same ask, and it goes in as a question, not as a list item. The section's example now says please and thanks too.
- **Maintainer only: a test holds each part in place.** Three test cases pin the three parts above by their own wording, so one part can come out without touching the others. A fourth ties the line a project copies from `docs/EXTENDING.md` to the guide's real heading.
- **Maintainer only: tests hold the review page's numbers and the saved list.** Four cases in the page renderer's suite build a practice page whose text names a number and check that no older finding is given it: once for a split note, once for every text slot of the page, once with a number inside an image tag and a long run of digits, and once with a plain less-than sign in the sentence. Ten cases in the corrections script's suite cover the saved file: the list stays off the screen, a path outside the temp folder, inside the project or under another name is refused with its own reason, an existing file is never overwritten, a link can't carry the file somewhere else, an empty list saves nothing, and the removal takes that one file only.

### Changed

- **Two of the guide's core rules say more.** Rule 3 adds "one word for one thing": once a thing has a name, keep that name to the end, because a second word sends the reader looking for a second thing. The sections for owner pages and specs no longer repeat it. Rule 4 adds: say what the reader will see or do, not the category it belongs to ("the Save button turns grey", not "the control changes state").
- **The command guide describes the new voice.** The `/tk:writing` entry in `docs/COMMANDS.md` now covers the spoken voice, the kept draft and the request between peers, in three short paragraphs.
- **Your corrections reach the fresh reader as a file.** When `/tk:document` records the times you stepped in, a fresh reader with no memory of the session reads the candidate messages and drafts a row for each real correction. Claude used to print that list into the conversation and retype it into the reader's prompt, and a retyped item once came out with words you never typed. Now the corrections script saves the list to a file in a fresh temp folder, readable only by you, and prints only counts. The reader gets the file's path in a one-line prompt, and the file is removed as soon as the read is over. What you typed no longer passes through the main conversation. Only the reader's short draft rows do, for you to accept, reword or drop as before, and nothing is written until you accept it. Filling in older rows through `/tk:error-analysis` works the same way, and says so when nothing is left to fill in. Its one-time backfill of past sessions still prints its first scan, because the count per day it reports needs each message's time; the reader there gets its file from a second scan. `docs/COMMANDS.md` describes the hand-off under `/tk:document`.
- **The corrections script has a save option and a removal mode.** For anyone calling `correction-ledger.js` directly: `--candidates` and `--backfill-candidates` take `--out <file>`, and both print as before without it. The file can only be named `correction-candidates.json`, in a folder of its own under the temp folder. The script refuses a path inside a project and never writes over an existing file. `--discard <file>` removes that one file and nothing else.
- **The rules say how to read a live page before updating it.** A session that didn't publish a page has to view its live version before it can update it. The rules said so, but not what viewing takes, so a new session's first update of a page could be refused or cost a wasted read. One new sentence says it: read the page by its link, then read every line of the saved copy that read names. Reading one file inside the page doesn't count.
- **Maintainer only: the guide's top part sits exactly on its 1,200-word cap.** The next addition there needs an equal cut. The section for messages counts 321 words of its 400.
- **Maintainer only: `/tk:document` loads 10,860 words of its 11,000-word ceiling.** The hand-off's wording added 198. The next addition to that command needs a cut of about the same size.

### Fixed

- **A number on the review page no longer lands on an older finding.** The review page carries findings that are still open from earlier reviews and gives them new numbers on every run. It used to count on from the run's last finding, so a number the run had written in a note, such as "seeded as R3", could end up on one of those older findings. Older findings are now numbered after every number the run uses or names anywhere on the page, so a number the run wrote can never point at one of them. The page's rules also tell Claude to name a finding it already fixed by what it is about, and the page template's own example no longer shows a fixed finding with a number. Expect the older findings' numbers to skip. One limit stays: an older finding keeps its own text, so a number inside that text can be out of date. `docs/COMMANDS.md` has a short paragraph on it under `/tk:review`.
- **The cycle page's time split no longer counts a background helper for hours.** The "Where the time went" section of the cycle page could show nearly a whole cycle as helper agents. On one real cycle it read 18 hours 9 minutes of 18 hours 15. That happens when the computer's clock is set back between a helper's call and its result, so the result is stamped a split second before the call. On the machine where this was found, two time services disagreed and one kept setting the clock back by about a second. The time report behind `/tk:document` read each session's log in time order, so it met such a result first, dropped it, and then treated the helper as still running until the session's last entry. A result is now matched with its call whichever of the two comes first, so a helper sent to the background adds no time again, as the page has always said. Read again with the fix, that cycle shows no helper time, and an earlier one drops from 2 hours 40 minutes to under 10 seconds, which is the four helpers that really ran in the foreground. The rest of the split is worked out as before, and the report prints the same fields. Maintainer only: four test cases hold it in place. Two failed before the fix, one guards a test run started in the background, and one shows that an early result nothing is waiting for changes nothing.

### Upgrading

- The changed guide arrives with the plugin update, with no setup step and no new permission rows. The always-on rules file didn't change, so `/tk:upgrade` has nothing new to report for it.
- What you'll notice is the voice of drafts: spoken, with contractions. Your project's own writing rules still win over the guide. If your project wants a formal voice, add one line to its `CLAUDE.md`: `docs/EXTENDING.md` has the line to copy, under "Your own writing rules".
- The three smaller fixes arrive with the same plugin update, with no setup step and no new permission rows: the rows the starter settings already carry for the corrections script and for making a temp folder cover the new calls. A session that loaded the older text of `/tk:document` keeps working, because the script prints as before without the new option. The reader opens its file from a folder under `/tmp`, which the starter settings list as an extra folder. If your project's settings dropped that line, the read may ask for permission; that case wasn't tested.
- The time split fix arrives with the same plugin update, with no setup step and no new permission rows. You'll see it on the next cycle page `/tk:document` writes. An earlier cycle's page isn't redone.
- A copy-install for other editors gets this block's changed commands, agents, skills and scripts when you re-run `setup.sh` or `setup.ps1`.

### Why

Text that followed the guide could pass every check and still read as if a machine wrote it. Asked to check a short note, Claude handed back a rewritten one, and a request to a teammate often left out credit for their work or a question about what they think. The new wording was measured before it was kept, on ten made-up writing tasks, against four pass marks fixed before any run. Readers who didn't know which draft was which picked the new-guide draft as sounding more like a person in 26 of 30 pairs and as easier to read in 20 of 30. A check of a person's own note came back changed in 0 of 6 runs, against 6 of 6 with the old guide. A request to a teammate lacked thanks, credit or a real question in 0 of 6 runs on the final wording, against 4 of 6 with the old guide. Two faults this work expected to find, formal sentences a reader has to translate and a second word for the same thing, didn't show up in 20 drafts written with the old guide, so these notes don't claim the new rules fix them.

The three smaller fixes come from the cycle that wrote the spoken voice. On its review page, a note naming a finding by number landed on an unrelated older finding. That was the fourth time, with a lesson against it already written down and the page's own template showing the pattern. An update of a page from a new session went wrong because the page was read the wrong way first, and the rules didn't say what the right way is. And the list retyped for the corrections reader came out with extra words in one item. Each fix was built against a test or a check that failed first. The review of the work then found one more case, a plain less-than sign that could hide a number, and it is fixed and tested too.

The time split fix came from the record step of that same cycle. Its page would have shown 18 of 18 hours as helper agents, so the split was left off the page and traced. In 73 session logs, 2 of 837 helper calls had a result stamped before the call, by up to half a second, and those two calls were enough to fill two cycles' pages. A later look traced those stamps to the machine's clock: no result was stamped before its call in the 11,153 tool calls logged before the clock began jumping, and 16 were in the 2,509 logged after. The plan fixed its pass marks on both real cycles before the build, and both were met. The review then added a guard case and corrected two comments that stated the rule too broadly.

## v8.0.24 - A Recommendation Shows Its Check (2026-11-18)

**Before Claude recommends a fix, a follow-up issue, a test or a setting, it now checks that the problem is real and worth acting on, and says what it checked.** A review also looks for a running app on port 8888, and a review you asked to report only now ends by saying so. The rest corrects places where one of the toolkit's instruction files had not followed a change in another.

### Added

- **A recommendation carries the check behind it.** The rule that a claim is checked at its source before it is stated now covers recommendations too. Before proposing a fix, a follow-up issue, a test or a setting, Claude confirms that the problem is real and does harm, that it is still open and not already answered by what is on hand, and that the proposal would change the result, and it says what was checked. The rule is in three places: one sentence in the always-on rules file, a sixth shape under "Check at the source" in the toolkit reference, and one clause in `/tk:explore`, where most recommendations are made. It came from the correction log's ranking: the pattern it answers is a recommendation made before its premise was checked.
- **Maintainer only: the release guide says when to record such a fix.** `docs/RELEASING.md` gains a step 7: when a release carries a fix that came from the correction log's ranking, record it once the release is out, because a ranking shows a before and after only for a fix that was recorded. The step also says how to tell that it applies: the release's changelog entries and the issues they close say so.
- **Maintainer only: the wording test holds the review's port list to the browser helper's.** A new case fails when the ports `/tk:review` probes differ from the browser helper's own list. The test also lists the deep security audit's reworded sentence as that file's own.

### Changed

- **A review looks for a running app on port 8888 too.** `/tk:review` probed four local ports (3000, 3001, 5173 and 8080) before deciding whether to run its browser check, while the browser helper it hands over to looks on five. Both now use the same five, so an app already running on port 8888 is found.
- **A review asked to report only says so in its last line.** Before, its report still ended by saying that fixes were being applied. It now ends: "Report only, as you asked: nothing was fixed on this run. The next run goes back to fixing automatically."
- **The setup guide for agents points to the changelog for older releases.** `AGENT-SETUP.md` carried a clause for every release back to v6.0.0, 1,045 words in all. It now names this file, which has a section for each of those releases, and tells an agent upgrading from v5.x or earlier to read the v6.0.0 section first.

### Fixed

- **Instruction files that had not followed a change elsewhere.** A prompt audit read the toolkit's own instruction files against each other, and the corrections the owner accepted are in. In a full release review and in the deep security audit, the general helpers are now handed the severity scale they are told to use, and in the full release review they are told to edit no file. An exploration summary lists its open questions one per line, or says there are none, in place of leaving them for the plan stage, which the rule for moving on by itself never allowed; its option comparison page no longer needs a scope choice you were never offered. The agent that checks fixes is told which fixes reach it. The two debate commands and `/tk:peer-review` say to read both rule files they name. Ten statements of fact are corrected (which agents can run commands, which reviews send out helpers, how many judging agents there are, when each reviewer is used, where the report format lives, how a project's own fix rules are loaded, and a model example that broke its own word limit), and five out-of-date phrases are tidied.

### Upgrading

- The corrections, the toolkit reference's new part and the `/tk:explore` clause arrive with the plugin update, with no setup step and no new permission rows.
- The rules file changed, so the next `/tk:upgrade` reports your `.claude/rules/toolkit.md` as behind the shipped copy (C-7, the check that compares the rules file with the shipped starter copy) and offers the merge; take it, or keep your wording. The new sentence about recommendations reaches your sessions only once you take it.

### Why

On 2026-11-16 the toolkit was read twice. A prompt audit compared its instruction files with each other and found places where one had not followed when another changed. A ranking of the correction log showed a gap in the rule about checking at the source: it named five cases, and a recommendation was not one of them. One cycle acts on both reads, so the files they share were edited and approved once.

Maintainer only: the recommendation rule is a fix that came from the correction log's ranking, so step 7 of `docs/RELEASING.md` applies to this release.

Maintainer only: this release ships under the catch-rate override. Reason: Claude Code updated itself from 2.1.325 to 2.1.326 between the v8.0.23 runs and these; both runs on this build caught all 9 planted bugs, one valid and one counted invalid for a single command the folder guard blocked; the owner waived the rerun on 2026-11-18.

## v8.0.23 - Lessons Become Checks (2026-11-15)

**Two mistakes a lesson kept warning about now have checks: one stops a command whose quoted text an apostrophe cuts, and one warns about a plan's test line that guesses what a failing test prints (#310, #311).** A push from a folder whose path holds a space now goes through (#309). A reviewer's note beside its findings no longer stops a review, and a must-check finding on the review page now closes only on a review of its own plan (#310). The troubleshooting page also covers a long session that skips or garbles a stage's last steps (#293).

### Added

- **An apostrophe check (#310).** A new plugin hook reads each command before it runs and blocks it when an apostrophe cuts its single-quoted text: a closing quote followed straight away by a letter, as in `node -e '... the plan's steps ...'`, or a quote that never closes. The block names the spot and tells Claude to put the text in a file and pass the file, which Claude does by itself. Text inside double quotes, comments and here-documents is left alone. If the check crashes or hangs, the command runs as it would have without it. Before it shipped, it was replayed over the 27,852 commands saved in this repository's sessions: it blocked 13, of which 12 had failed with a quoting error and the 13th had run on the wrong words (decided by a hand read), and it caught both recorded repeats of the mistake.
- **The plan check warns about a test line that guesses its failure line (#311).** When `/tk:create-plan` checks a new plan, it now warns about a test line whose stated failure leaves out the word a test tool prints for a failed case (`FAIL`, `FAILED`, `not ok`, or a cross mark such as `✕` or `✘`), or expects the case's name straight after that word. Four plans in this repository guessed that line wrong, because the tool printed a label, a dash or a list in between, and each spent one of a step's three tries. The warning names the fix: the word and the name on one line with room between them, for example `(?:FAIL|not ok)[^\n]*the discount rounds down`. A warning never stops a step. It reads the test runs the checks runner allows (`npm test`, `yarn`, `pnpm` and `bun test`, `pytest`, `go test`, `cargo test`, `make test`, and jest, vitest, ava, tap and playwright through `npx`); mocha is left out, because its default reporter prints no failure word.
- **A troubleshooting entry for a stage garbled by a compression (#293).** Under "Every install": if it already happened, open a new session and run that stage's command again; to keep it from happening, start a new session between cycles and leave the `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` setting alone.
- **Maintainer only: the toolkit's own repository holds a compression until the running stage ends (#293).** A script switched on in this repository's settings refuses an automatic compression while a loop stage runs and lets it through at the stage's closing step, leaving a short handoff note; the compression point here moves from 65% to 50%. It passed a replay over saved sessions and two live practice sessions before it was switched on. It is not in the plugin: whether it ships is decided after a recount of real sessions, and six fixes the review found come first.
- **Maintainer only: the follow-up read of the kept-text path (#300).** The v8.0.19 notes said issue #300 would read how often a failed word-search recheck goes to the fresh verifier. In the 6 reviews since that change, all on a build that holds it, the 9 rechecks that could have sent a fix there all passed, so it never fired; across all saved reviews it would have fired at most once in 66. That says how rare the path is, not how often the verifier is right. The path stays as it is, and the read is recorded under the trial line in `docs/HITL-MAP.md`.
- **Maintainer only: the wording test catches a sentence written into one of the merge helper's nine files only (#312).** A new sentence beside the merge helper in one of the nine review files that run it now fails the wording test, which names the files without it. It passes once the sentence is pinned word for word in all nine, or listed as that file's own with a written reason. Replayed on the checkpoint of the last such slip (#310), it names that sentence.

### Changed

- **Plans state a test's failure line in a shape that fits the tool's output (#311).** The plan command's example and the check-first rule now describe a test target's stated failure as the case's name on a line that also holds the tool's failure word, with room between the two, and say to take the word and its place from the tool's real output, never from memory.
- **A reviewer's note beside its findings no longer stops a review (#310).** Before, the review's merge step refused a reviewer's whole reply when any line of it was prose, and the review stopped there. Now each such line is set aside and the findings are kept; a line that names something the reviewer could not check is listed under "What I could not check" in the report. A reply with no finding and no `NO FINDINGS` line, or a line that looks like a broken finding, still stops the merge, because either could hide a lost finding. The two replies that stopped an earlier review in this repository now merge.
- **A must-check finding on the review page closes only on a review of its own plan (#310).** Before, a review that ran the plan check could close an open must-check finding from an earlier plan it never re-read. Now `/tk:review` names the plan it took its must-check list from, and the page closes a carried must-check finding only when it came from that plan; any other stays open, with a "Still open because" line saying why. A project's own review command that names no plan sees its must-check findings stay open.

### Fixed

- **A push from a folder whose path holds a space is no longer blocked (#309).** The push guard refused `git -C "/path/to/My Project/.claude/worktrees/worktree-1" push origin HEAD:worktree-1` as not in a standard form, so a side copy of a project whose folder name holds a space could not push. The guard now reads a folder in single quotes, or in double quotes with no `$`, backtick or backslash inside. A folder written as a variable is still blocked, since the guard cannot see what it holds, and that block now names the quoted form.

### Upgrading

- Everything arrives with the plugin update, with no setup step and no new permission rows.
- When the apostrophe check stops a command, you may see a hook error starting `quote-guard blocked this command`. Nothing is needed from you: Claude writes the text to a file and passes the file instead.
- To switch the apostrophe check off, run `export TK_QUOTE_GUARD=off` in a terminal, then start Claude Code from that same terminal; it stays off until you close that terminal.
- The apostrophe check is a Claude Code hook, so it comes with the plugin only; a copy-install for other editors has no check.
- A plan written before the update may show warnings on its test lines; they change nothing about how its steps run. To clear one, rewrite the line in the shape the warning names, or keep it and give the reason in the plan. A project whose test tool marks a failed case with none of the listed words can keep its lines the same way.
- A command of your own that reads the plan check's output keeps working: its `problems` and `missingPaths` lists are unchanged, and the warnings come as a third list, `warnings`.

### Why

An apostrophe inside single-quoted text cut a command three times although a lesson in the toolkit's own log warned about it, so the rule became a check (#310). The other three changes close gaps met in real use: a side copy of a project whose folder name holds a space could not push, one reviewer's stray prose stopped a whole review, and a review of one plan could close must-check findings from another plan while they were still open.

A compression partway through a stage leaves the session with only the start of that stage's instructions, so its closing steps (the report, the hand-off, the docs) can be skipped or garbled. In the toolkit's own repository, compressing at 65% full made that about twice as common as Claude Code's default; the hold is a first attempt to move every compression to a stage boundary instead.

Two more slips kept coming back although a lesson warned about each: a plan guessed what a failing test would print and guessed wrong in four cycles, and a sentence written into one of the nine review files when all nine needed it slipped through twice. Both now have a check instead of a lesson (#311, #312).

Maintainer only: this release ships under the catch-rate override. Reason: Claude Code updated itself from 2.1.322 to 2.1.325 between the v8.0.20 runs and these; scored with that drift allowed, 8 of 8 stable catches in both, PASS; the owner waived re-measuring on 2026-11-15.

## v8.0.22 - Stopped Before It Leaves (2026-11-12)

**The folder guard now stops a `cd` out of the project at the command that makes it, instead of one command later (#307).** Before, a command that started with `cd <full path> &&` ran wherever it pointed, Claude's shell stayed in that folder, and the guard stopped only the next command. Maintainer only: a test now ties the docs' upgrade-check counts to the conventions file (#306).

### Added

- **Maintainer only: a test ties the docs' upgrade-check counts to the conventions file (#306).** Three docs say in words how many upgrade checks run on every upgrade and how many run once, and nothing checked those words, so they went stale whenever a check's schedule moved. The docs test now counts the checks in the conventions file and fails, naming the doc and line, when a count phrase disagrees or has been reworded away.

### Changed

- **The folder guard stops a `cd` out of the project before it runs (#307).** It reads every `cd` in a Bash command, wherever one starts a command, and stops a move to any folder other than the project folder or the top folder of a git working copy such as a worktree. The stop names the folder and tells Claude to use it in the command's own paths instead (`ls <folder>/`), so the shell never leaves. A `cd` to the project folder, to a worktree's top folder, or through the project folder variable (`$CLAUDE_PROJECT_DIR`) still runs. A bare `cd` and `cd ~` are judged by the home folder they go to; `cd -`, or a folder held in any other variable, a backtick or a wildcard, is stopped because the guard cannot see where it goes. Text inside quotes, a here-document or a comment is not read as a command, and a `cd` inside `( )` or `$( )` moves nothing, so it is left alone. A helper agent's `cd` is left alone too, since it never carries to the helper's next command.

### Upgrading

- Everything arrives with the plugin update, with no setup step and no new permission rows.
- When Claude starts to move out of the project, you may see one line starting `folder-guard: this command moves Claude's shell to`. Nothing is needed from you: Claude rewrites the command with the folder in its paths.
- If the guard misbehaves, start a session with `claude --settings '{"disableAllHooks": true}'`, which turns every hook off for that session.
- The folder guard is a Claude Code hook, so it comes with the plugin only; a copy-install for other editors has no guard.

### Why

The lessons log recorded a `cd` out of the project four times. The guard said nothing about a command while the shell sat at the project folder, and its own message recommended starting a command with `cd <full path> &&`, so each time the shell stayed in the wrong folder until the next command. Stopping the `cd` at its call means the shell never leaves. The command reader was tried on 12,001 saved calls before it shipped: the first version read text inside a here-document and a quoted `|` as commands, and the version that shipped wrongly stopped no step back to the project and no helper's command. The review of this work found two more gaps, a comment holding an apostrophe and a Windows path in double quotes, and both now have tests.

Maintainer only: this release ships under the catch-rate override. Reason: No review-path file changed since v8.0.21, whose one overview-line change was already waived; the owner waived new Pocket runs on 2026-11-12.

### Notes

- Maintainer only: #293 (keeping the review's closing steps through a compression of a long session) was built in this cycle and then undone on the owner's call. Counted over this repository's saved sessions, 15 of the 20 reviews that compressed partway did so before their report, where the change would not help, and none of the other 5 lost its place. It goes back to planning; nothing of it ships.

## v8.0.21 - The Map Waits for Main (2026-11-12)

**`/tk:document` no longer refreshes the codebase map, `/tk:merge` offers to once work has landed on main, and three upgrade checks now run on a schedule that reaches every project (#303, #305).** The map describes main, and `/tk:document` runs before the work lands, often in a side copy. The upgrade's check that your own reviewer and judge agents cannot edit files now runs every time, and two one-time checks reach projects set up after they shipped. A maintainer fix keeps every failing test's name in the release check's summary (#304).

### Added

- **`/tk:merge` offers to refresh the map at its close (#303).** Once per run, after the cleanup, it asks one question when something landed, the project folder is on main, local main holds what landed, and the map is missing or 10 or more commits behind: "Refresh it with `/tk:index` now?" Yes runs `/tk:index`; no leaves the map as it is. When local main is still behind (a landing on the host you have not pulled yet) or the project folder is on another branch, it asks nothing, and its closing words tell you to run `/tk:index` on main.

### Changed

- **`/tk:document` no longer refreshes the codebase map (#303).** It rebuilt `CODEBASE_MAP.md` at the end of a cycle, often in a side copy before the work had landed, where the map described a branch rather than main and was deleted with the side copy's folder. `/tk:explore`, `/tk:create-plan` and `/tk:pair-debug` still refresh it at their start when it is missing or 10 or more commits behind, and `/tk:upgrade` still refreshes it at its close.
- **`/tk:upgrade`: the check that your own reviewer and judge agents carry no file-editing tools (C-5) runs on every upgrade (#305).** It ran only on the upgrade that crossed 7.0.0, so an agent you added after that was never checked.
- **`/tk:upgrade`: two checks now run once per project (#305).** The check that each of your own agents says what shape its answer takes (C-4, from 7.0.0) and the suggestion that git keep both sides when two branches each add a lesson (C-18, from 8.0.0) ran only on the upgrade that crossed their version, so a project set up after that never got them. They now use the run-once record v8.0.20 built: a project that began on or after a check's version gets it on its next upgrade, once, and a finding you decline does not come back.

### Fixed

- **Maintainer only: a failing test's name always reaches the release check's summary (#304).** The release check showed only the last 15 lines of a failing suite, so a case whose failure printed several lines could push an earlier case's name out of view, and a plan's check that looked for that name missed it (four times in this repository's builds). The summary now shows every `FAIL` and `not ok` line of a failing suite above those last 15 lines, then the 15 lines as before.

### Upgrading

- Everything arrives with the plugin update, with no setup step and no new permission rows. Run `/tk:upgrade` in each project's main copy.
- A project that began on 7.0.0 or later gets the answer-shape check (C-4) on this upgrade, once, and one that began on 8.0.0 or later also gets the lesson-merge suggestion (C-18), once. A project whose state file was never saved to git has no record of the version it began on, so it gets both once more.
- The no-edit-tools check (C-5) now runs on every upgrade, so a reviewer or judge agent of yours that can edit files is reported on each one.
- If you never land branches with `/tk:merge`, the map now refreshes only at the start of `/tk:explore`, `/tk:create-plan` and `/tk:pair-debug` and at the close of `/tk:upgrade`. Run `/tk:index` yourself when you want it sooner.
- A copy-install for other editors gets the changed `/document`, `/merge` and `/index` commands and loop rules when you re-run `setup.sh` or `setup.ps1`. The new upgrade schedule comes with the plugin only: a copy-install cannot be audited by `/tk:upgrade`.

### Why

The map's job is to describe main. `/tk:document` runs before the work lands, and often in a side copy, so the map it built described a branch; `/tk:merge` is the first point where the work is on main. A project that never uses side copies never runs `/tk:merge`, so it loses that automatic refresh; the issue accepted that trade.

The upgrade decided whether to run C-4, C-5 and C-18 from the version range alone. C-5 is a safety rule about agents you can add on any day, and it is cheap and exact, so it now runs every time. C-4 is a judgment read and C-18 only a suggestion, so each runs once per project and a declined finding stays declined.

Maintainer only: the #304 fix lives in the release check rather than in each test file, so it covers every suite, future ones included, and nobody has to remember to keep a failure's detail on one line.

Maintainer only: this release changes one overview line in `hitl-loop.md`, a file on the review path, so its catch-rate check asks for new Pocket runs. No review behavior changed and the test rig's budget is nearly spent, so the release ships under the catch-rate override.

### Notes

- Five scripted `/tk:merge` landings on a throwaway project ($3.32) showed the question, the yes answer and the fresh-map case behaving as written. In the yes run, the session's closing words called the refreshed map an uncommitted change, though git ignores it; that wording comes from the map step's own report, which this release does not change.

## v8.0.20 - Right Step, Right Folder (2026-11-11)

**A skipped check before a plan step's work is now caught at that step and repaired there, `/tk:setup` and `/tk:upgrade` stop with one plain line when they are started somewhere they cannot work, and reviews no longer stop to ask at two of the toolkit's own steps (#289, #290, #291, #301, #302).** Before, nothing noticed a skipped before check until the hand-off to `/tk:review` at the end of the build, when the step was already committed and could never be proved. The upgrade's two run-once checks now reach the projects that never got them. A review now reads a plan's must-check list (the open points a plan hands to its review) without asking, and a fix to a file git ignores gets its separate check. Two maintainer tools are fixed as well.

### Added

- **The next step's before command.** When a step's after run passes, the checks runner now names the exact command for the next step's before run, so the session starts the next step with its check rather than its work.

### Changed

- **`/tk:worktree` copies your settings file into the new side copy.** `.claude/settings.local.json` holds the toolkit's permission rows, and git ignores it, so a new side copy started without it and Claude asked again there for what the main copy already allows. Setup used to be the way to write one there, and setup now runs in the main copy only. The command copies the file from the main copy when the side copy has none, and never overwrites one that is there.

### Fixed

- **`/tk:execute`: a skipped before check (#290).** Each plan step runs its check twice: before the work, where it must fail the way the plan said, and after, where it must pass. When the before run was skipped, or came after the work, the after run now refuses before running anything, names the reason, and keeps a record of the miss. `/tk:execute` repairs the step right there: it sets the step's work aside (never with `git stash`, whose stack every side copy of a repo shares), takes the before run, puts the work back checked byte for byte, and takes the after run. Each repair counts against the step's 3 fix attempts. You are asked only when a check reads something that cannot be set aside, such as a live service: redo the step, or leave it unproved, in which case your words are saved with the step's checks and the hand-off to `/tk:review` stops at the end of the build, as it does for any unproved step. The tally at the end of the build now counts the misses and how many were repaired.
- **`/tk:upgrade`: the two run-once checks reach every project (#289).** Two of the upgrade's checks promise to run once per project: Claude Code's prompt audit of your own instruction files (C-13), and a question about how much text your own prompt files load up front (C-20). A project set up fresh on a check's version or later, or moved from a copy-install that new, never got it, because the upgrade only ran a check newer than the version the project was last audited at. Such a project now gets each one on its next upgrade, once. The upgrade's summary names them (`2 run-once check(s) owed [C-13, C-20]`), and its closing stamp records them in `.claude/.toolkit-state.json` as `onceDone`, so neither runs again and a finding you decline does not come back.
- **`/tk:setup` and `/tk:upgrade`: a plain stop in a side copy (#291).** Started in a side copy of a project (a git worktree), the upgrade ran from a copy that keeps its own record of the permission rows you declined and of the findings already ruled out, and that has none of the files git ignores. It asked again what you had settled and still marked the project as audited, and setup wrote a second settings file there. Both now stop with one line that names the main copy, and read and change nothing. The notices at the start of a session in a side copy, the version notice and the one about an old copy-install, send you to the main copy too. They print no folder path, because Claude reads those notices and a folder can be named anything. For the same reason the stop line prints a path only when it is made of plain path characters, and names any other folder by a fixed phrase.
- **`/tk:setup` and `/tk:upgrade`: a plain stop for a project kept below the top of a bigger repository.** Both treat a repository's top folder as the project. With the toolkit's files in a subfolder, the upgrade read the top folder instead and found nothing of yours, and setup would have written a second install at the top. Both now stop with one line that names the two folders, and the install guide gives the two ways out. Setup stops the same way for an old copy-install kept in a subfolder, with or without its manifest. An earlier fix for the upgrade's earlier-notes offer in such a project had changed nothing (#291).
- **Reviews: reading a plan's must-check list no longer stops for your approval (#302).** In default permission mode, every review that checks a plan stopped to ask before reading the plan's must-check list, because the read was a quoted text-search command. The review now reads the list through the toolkit's startup script (`session-init.js --must-check`), which your permission rows already allow, and gets the same lines: compared on 131 plans, every one matched.
- **Reviews: a fix to a file git ignores now gets its separate check (#302).** When a finding's fix belonged in a file git does not track, such as a plan, the separate check of the fix saw no change and refused, so the review asked whether to accept the fix on its own check. That check now reads such a file whole when a finding cites it and it changed after the review started. A cited file outside your project, a link, a binary, the review's own output folder and the files the push tripwire never lets out (`.env`, `.env.local`, `.claude/settings.local.json` and the like) are never shown to it; each is listed with the reason.
- **The starter lessons list carries the six lessons added since v8.0.19**, so `/tk:upgrade` recognizes them as the toolkit's own.
- **Maintainer only: a new lesson no longer turns `npm test` red (#301).** An everyday test compared the starter lesson list with `LESSONS.md`, so the next full run after every new lesson failed, often on a branch that touched neither file. The release check now makes that comparison on release runs only, as a `lesson list` line that names the missing leads and the command that rebuilds the list (`node scripts/seed-history.js`, release step 1). Everyday runs print an `info lesson list` line and never fail on it.
- **Maintainer only: the release check's own tests pass under the catch-rate override (#302).** A release run with `TK_RELEASE_CATCH_OVERRIDE` set passed the setting on to the gate's own test suite, where the five cases that expect the catch-rate check to fail saw it pass, so the gate failed its own suite. The suite now starts every gate it runs without the caller's `TK_RELEASE_` settings.

### Upgrading

- Everything arrives with the plugin update, with no setup step, no new permission rows and no new upgrade checks: the review's new call runs a script your existing rows already allow. Run `/tk:upgrade` in each project's main copy, at the top folder of its repository; [Where to run setup and the upgrade](docs/INSTALL.md#where-to-run-setup-and-the-upgrade) says what the stop line means.
- A project that began on 7.5.0 or later gets Claude Code's prompt audit of its own instruction files on this upgrade, and one that began on 8.0.7 or later also gets the prompt-size question. The audit takes a few minutes, and every edit it proposes waits for your tick on the upgrade's approval page.
- A project whose state file was never saved to git has no record of the version it began on, so it gets both checks once more, even if it had them before.
- A command of your own that runs a step's after check (`run-checks.js --plan <plan> --step <N> --phase after`) now meets the same refusal when that step has no before run that proves it. Run the step's before check before its work, as `/tk:execute` does.
- A copy-install for other editors gets the changed `/execute`, `/review` and `/worktree` commands, loop rules and scripts when you re-run `setup.sh` or `setup.ps1`. The run-once checks and the stop in the wrong folder come with the plugin only: a copy-install cannot be audited by `/tk:upgrade`.

### Why

In this repository's own builds, one before check was skipped in 236 steps with saved checks, and the miss surfaced only at the hand-off, after its step was committed and could no longer be proved. The issue also proposed marking a step in progress when its before check runs; that was dropped on measurement, because across 205 steps the mark came before the check in 70, after it in 45 and never in 90, and the session that slipped made none.

The upgrade decided what to run from one number, the version a project was last audited at. That works for a check about the toolkit's own text, and it fails for a check that promises one run per project, because a project that starts after the check arrived is never behind it. The run-once checks now have a record of their own.

Every toolkit script takes a repository's top folder as the project, and some records are kept per working copy, outside git. Supporting a side copy or a subfolder would mean changing all of them, so setup and the upgrade now say where to run instead of running in the wrong place.

v8.0.19's notes named two toolkit steps that still asked in its default-mode practice run: the review's read of the must-check list, and a fix to the plan file that could not reach the separate check. A practice session on this build ran the old read and the new one side by side: the old read stopped for approval and the new one ran. A replay of the v8.0.19 case through the real separate checker read a real fix as fixed and an edit that left the problem as not fixed, and refused the untouched file.

Maintainer only: the starter lesson list reaches no project before a release, and release step 1 rebuilds it, so checking it on every test run only turned runs red between releases. The lessons log recorded three such red runs before this change.

Maintainer only: this release changes the review path, so its catch-rate check compares against v8.0.19's two Pocket runs, this time on the same Claude Code version (2.1.322). The verdict is PASS, with no override: all seven reliable catches were kept. One of them, the export-columns bug, was caught in 1 of 2 runs (2 of 2 before): in run 2 both findings on it carried a proof written backwards or against the wrong text, so the double-check could not test them, and the review summary lists them as untested. One miss in two runs counts as noise. The two that come and go were each caught in 2 of 2 runs (the browser bug 0 of 2 before, the README order finding 1 of 2 before).

### Notes

- Before this release, one full cycle ran in default permission mode on a throwaway project, with the same task as the v8.0.19 practice run. No toolkit step stopped for approval (one did in v8.0.19: the review's read of a plan's must-check list). The session was stopped five times on commands it wrote itself: a file-reading loop, a one-line script, two lookups for a browser and a piped test run.
- In that run every plan step's check ran before and after its work, and each passing after run named the next step's before command. No before check was skipped, so the refusal and the repair did not fire.
- That run did not exercise the two review fixes. The review took the plan's open points from the plan it had written earlier in the same session, without making the new read, and its fix to the plan file was confirmed by a file search, so the separate check never needed the file. The practice session and the replay named under Why are the evidence for those two.
- That cycle ran before the setup and upgrade changes (#289, #291) joined this release. On the final build, setup seeded a fresh throwaway project at its top folder as before, setup and the upgrade each stopped with their one line in a side copy of it and changed nothing, and a one-turn session in default permission mode started with no error and no stop.

## v8.0.19 - Fewer Stops, Fairer Rechecks (2026-11-10)

**A review no longer undoes a correct fix just because the fix kept the words its check searched for, you can allow one more try at a fix, and planning and reviews no longer stop to ask for your approval at two of the toolkit's own checks (#288, #294, #295, #296, #297, #298).** A failed recheck of a file search now goes to a fresh verifier, which reads the change itself and decides, without spending a fix try. `/tk:merge` keeps one Unreleased heading in the changelog when several branches land after a release. Two maintainer tools are fixed as well (#292, #299).

### Added

- **One more try, on your word.** When a fix has failed twice, the question you get now offers "try once more". Say yes and the review fixes that one finding a third time, records the round as yours in its log, and marks that finding's line in the review summary `(round 3, the owner's choice)`. It works once per finding, and only after two tries have really failed. Nothing opens a third try by itself, and if the third fails too, the fix is undone and you are asked again without that answer.

### Fixed

- **Reviews: a fix that keeps the searched words.** A finding's proof is often a file search, and the recheck after the fix expects that search to come back empty. A correct fix can keep the words (a button that keeps its label while what it does changes), and such a fix used to read as failed, twice, and be undone. A failed recheck of that kind now goes to a fresh verifier, a separate helper that reads the change itself and decides. That costs one extra helper call and spends no fix try. A failing test, a failing build, and a recheck whose pass condition the fixing session wrote itself still fail outright.
- **Reviews: hidden-defect notes are no longer dropped.** When the double-check finds that a true finding is hidden today by another defect, it says so in a note. The script that reads its reply now lists those notes for each finding, beside the notes it already kept, so the review summary can carry them.
- **Reviews.** The separate check of a fix, and the double-check that tries to knock down findings, no longer have shell access, so neither can start a test run partway through a review. Both judge from the proof output already in front of them, and can still open and search your files.
- **`/tk:create-plan`.** The check that the files a plan names exist now runs inside the planner's existing check of its check lines, a command your project's permissions already allow, instead of a shell loop Claude Code could not check before it ran. One difference from the old loop: a path that points outside your project now shows as missing, even when the file exists there.
- **`/tk:merge`.** A changelog block that opens with an Unreleased heading joins main's Unreleased heading when the two read the same (case and square brackets aside), with its entries on top, and fills main's empty heading when they read differently. Headings with different titles still stack, as before. The script keeps the file's line endings, and each landing's line says where the block went.
- **The landing check** no longer reports the heading a join drops, or main's empty heading a fill replaces, as lost work. Any other lost heading, and every entry under one, is still reported.
- **The starter lessons list carries the six lessons added since v8.0.18**, so `/tk:upgrade` recognizes them as the toolkit's own.
- **Maintainer only: the network warning in `scripts/quality-check.js` no longer depends on the folder the rig runs from (#292).** It named this repository by the folder's name, so a practice run in a side copy (a folder named `worktree-<n>`) could clone or read the repository through the GitHub CLI with no warning. It now uses the fixed name `llm-peer-review`, matched whole and in any letter case, looks at every `gh` subcommand (`gh release download` and `gh search` included), and no longer flags a `/contents/` read of another repository. A re-check of the nine saved Pocket runs found no fetch the old check had missed.
- **Maintainer only: Pocket's answer key credits the stored-script bug in plain words (#299).** v8.0.18's run 1 caught the bug as a Block in words the key did not know ("raw page markup", "stored scripts"), so it scored as a miss. The key gains plain-consequence patterns, each guarded against Pocket's nearby problems (export cells that run as formulas, the server overwriting what the import and close-month scripts wrote, the month menu that needs scripts), and its old "raw ... note" pattern now also needs a page word, because it credited a spreadsheet-export finding. A fresh helper wrote 20 plain wordings of the bug and 10 of the nearby problems (`scripts/fixtures/quality-check/pocket/wordings.jsonl`): the old key caught 8 of the 20 and 1 of the 10; the new patterns caught 15 of 20 on the first score and none of the 10, then 20 of 20 after one change made from the five misses, so the test that holds them guards reach rather than measuring it. Re-checking all nine saved Pocket runs moved exactly one catch, run 1's, and lost none; v8.0.18 re-scores at 2 of 2 on the bug, still PASS. Each saved run keeps its old result beside it as `analysis.before-292-299.json`.

### Upgrading

- Everything arrives with the plugin update, with no setup step, no new permission rows and no new upgrade checks.
- A copy-install for other editors gets the changed commands, agents, skills and scripts when you re-run `setup.sh` or `setup.ps1`.

### Why

A recheck that searches for words can tell that the words are still there, not whether the fix worked. Until now that was enough to fail a correct fix twice and undo it. In one trial on each side, the fresh verifier called a real fix that kept its wording fixed and a fake one not fixed. That is a spot check and not a rate, so issue #300 reads the real rate after ten reviews. The extra try was already happening by hand: an approved third try had no place in the review's log and was written into the second, which made the log wrong. The hidden-defect notes were being written and then lost one step later.

In the v8.0.18 practice run, a project set up with `/tk:setup` stopped once at the planner's path check and ten times during one review, where two fix checks ran the project's tests five times each. Every stop was on a toolkit step, not on anything the project asked for. Permission rows for test commands would have let every install run project code without asking, so the steps changed instead.

The v8.0.18 landing put its block above main's empty Unreleased heading and had to be fixed by hand, and with several branches landing one after another, each later landing would have stacked one more. A replay of that landing now gives the hand-fixed file byte for byte.

Maintainer only: this release changes the review path, so its catch-rate check compares against v8.0.18's two Pocket runs. With run 1's catch scored as a miss, the stored-script bug read 1 of 2 there and counted as noise rather than a reliable catch; it now reads 2 of 2, so a release that loses it in both runs fails the check.

### Notes

- Before this release, one full cycle ran in default permission mode on a throwaway project, with the same task as the v8.0.18 practice run. The planner's check that a plan's files exist asked nothing (it asked once in v8.0.18), and the separate check of a fix and the double-check started no test run (ten stops in v8.0.18).
- One toolkit step still asked in that run: the review's read of a plan's must-check list. A fix to a file git ignores, such as a plan, also could not reach the separate check of the fix, so the review asked whether to accept it on its own check. Neither is new in this release.

### Released under the catch-rate override (maintainer only)

- Claude Code moved from 2.1.319 to 2.1.322 between v8.0.18's Pocket runs and this release's, so the release check called the comparison confounded. Scored with that change allowed, the verdict is PASS: all seven reliable catches were caught in both runs. The two that come and go are not scored. The browser bug was caught in 0 of 2 runs (1 of 2 before): run 1 did not raise it, and run 2 raised it and removed it when its proof failed. The README order finding was caught in 1 of 2 runs (1 of 2 before).

## v8.0.18 - Fresh Eyes, Fewer Breaks (2026-11-09)

**A fix can no longer pass on a recheck its own session rewrote or filled in, review pages hide more secrets, and 24 things that could break another project are fixed.** A research report from 2 November was checked against the toolkit with five measured tests, and three of them changed how a review judges findings and checks its fixes. A sort of 36 suspected breaks kept 24, and all 24 are fixed here: 19 were seen happening in a throwaway project unlike this one, and 5 were read from the prompt or script.

### Fixed

- **Reviews.** `/tk:review-full` no longer erases open findings it never looked at: it names the rows it ran, so the review page carries every other open finding forward, and a finding with no file closes when its row runs again and does not raise it. On the review page, a reviewer that failed or could not check anything no longer marks its open findings resolved. The plan you chose reaches the plan reviewer. The code and security reviewers' file searches match real files, and a directly typed code or security review has a range to search. A small `/tk:review` that skips the reviewer fan-out still loads the rules it depends on and saves its proofs under the names the scripts look for. Reviewers now aim each proof at what a right fix changes, not at a word the fix keeps, and a finding whose right fix keeps the matched words goes to a fresh check of the fix instead of rerunning its own proof. A finding found while fixes are checked takes the next free number, so the numbers already in the review no longer shift.
- **`/tk:document`.** It no longer removes the side copy of the project before it finishes, and no longer pushes a side copy's branch that was meant to stay on your machine. The PR it opens names your default branch instead of assuming `main`. A failed read of your corrections no longer marks those messages as read, and a brand-new repository gets its doc checks.
- **`/tk:execute`.** An older plan with no check lines that reaches 100% now says why it stops before review and what to type, instead of failing a check it never explains.
- **`/tk:merge`.** The PR text survives after the side copy is gone. On a project that lands through GitHub or GitLab, it reads the host's fresh copy of main. A remote that names neither GitHub nor GitLab, with both command-line tools installed, no longer stops with no way through: your answer passes to the script. When a landed branch still has open findings, its landing line points at the review page on your machine and gives the hosted link only as where it was last published.
- **`/tk:ask-gpt` and `/tk:ask-gemini`.** Asking about a whole branch compares it with your default branch instead of assuming `main`.
- **Pages.** Updating a page published in an earlier session can be refused until this session has viewed it. That refusal no longer counts as a failed publish: the session follows its message, then publishes the page it rendered.
- **Browser checks.** Auto-start tests an `http://localhost` or `http://127.0.0.1` address your session names before the common ports. When that address does not answer, or the session names another kind of address, it tests the first common port that does, whatever app that is, so the browser reviewer and the design loop now check the page's address and title against your project. A session whose output is too long to show whole still shows the reason a step failed and the page's address and title, because they now come first, and its console and network errors come before the step results.
- **Design.** Undoing a design round that lost its comparison no longer stops to ask, once `/tk:setup` has added its permission row (see Upgrading).
- **`/tk:audit-html`** finds scripts that merely contain the word it searches for, async and `.mjs` generators, and file names with spaces or accents.
- **The correction log** reads each correction's stage from the session instead of guessing it from one exchange, so new corrections no longer invent `execute` runs in the count that picks where a fix belongs. Corrections already in the log keep their old guess.
- **The manual.** Its copies of Rule 1 (the loop runs by itself) and Rule 4 (show your work) match the always-on rules file again.

### Changed

- **Review pages hide more secrets.** The proof under each finding is masked with all 15 of the push guard's secret patterns (it had only 8). The command a check ran is masked as well as its output, every line of a private key goes (a key on one line and a PGP block too), and so does a value given with `=` or `:` to a name that holds a secret-sounding word (pass, password, pwd, secret, token, `_key` or `-key` anywhere in the name, credentials, cookie), quoted or not. Still shown: a name with no secret-sounding word, values under 8 characters (quote marks count), and, without quotes, a value after a name that is just `PWD` or `OLDPWD` or one that reads as code (a dot and no digit, a leading `$` or `<`, or a bracket). A finding carried over from a page made before this update keeps its old masking on its output.
- **A recheck the fix's own session rewrote or filled in can no longer pass the fix by itself.** The review keeps each recheck it writes. A recheck that was rewritten proves nothing, so the kept one runs again, and if that fails, one fresh check of the fix decides. A recheck whose expected result the fixing session filled in is held to its first run, and a pass on it goes to a fresh check too. That extra look spends no fix round and happens once per round.
- **A true finding survives the double-check when another bug hides it.** The double-check of Warns and Suggests no longer refutes a real finding only because a different defect stops its code from running today: it stands, with a note naming the hiding bug, and the note goes in the review summary. The three-vote double-check on Blocks is unchanged.
- **The true part of a refuted finding becomes a finding.** When a double-checker refutes a finding but notes a part that is true, that part is now checked and fixed like any finding, once, instead of waiting in the summary. Direct reviews and the debates follow the same steps.

### Upgrading

- Everything but one permission row arrives with the plugin update.
- Rerun `/tk:setup` to add that row, `Bash(git revert *)`, so undoing a lost design round does not stop to ask; `/tk:upgrade` lists it as missing until you do (C-9, the check that your permission rows match the shipped starter settings).
- A copy-install for other editors gets the command, skill and script changes when you re-run `setup.sh` or `setup.ps1`, but not the new permission row.

### Why

The 2 November report proposed ideas for the loop, and measured tests decided what was built. Replaying 14 saved review runs found 2 FIXED verdicts on problems that were still there, each resting on a recheck the fixing session rewrote or filled in. The double-check refuted true findings that another bug hid in 3 of 5 runs, and in none of 5 with the new sentence, while a planted false finding was still refuted every time with it, 16 of 16. Of 20 notes the double-check had left about true parts, 5 stood on a fresh proof, and the owner would fix all 5. A recovery notice for sessions that Claude Code compresses failed its test and was not built; the fallback is #293. The review of this work raised 44 findings and fixed the 16 that survived its double-check.

### Released under the catch-rate override (maintainer only)

- Claude Code moved from 2.1.312 to 2.1.319 between v8.0.16's Pocket runs and this release's, so the release check called the comparison confounded. Scored with that change allowed, the verdict is PASS: no reliable catch was missed twice. Two were missed once each. In run 1 the review raised the stored-script bug as a Block, but in words the answer key's patterns do not match ("raw page markup", "stored scripts"). In run 2 the README order finding's proof used a pattern anchor that JavaScript does not read, so the double-check removed it. The browser bug, which comes and goes, was caught in 1 of 2 runs (2 of 3 before).

## v8.0.17 - Landings That Finish, Notes That Catch Up (2026-11-04)

**Landings stop less and check more, and older projects get their unread release notes once (#284, #285, #286).** A landing from a worktree no longer stops at its own push. A landing that combined a conflict in `CLAUDE.md` or one of your add-on instruction files waits for your yes, and your own fix rules that name a landing now apply to it. A project first upgraded before 8.0.6 gets a one-time offer to check its own files against the earlier release notes it never read.

### Fixed

- **A landing's own push no longer stops at the push guard (#284).** When a `cd` into a worktree does not stick, `/tk:merge` names the worktree on every git command, so its push reads `git -C <worktree> push origin HEAD:<branch>`, and the push guard blocked that form, so every such landing stopped and you had to type the push yourself. The guard now accepts `git -C <folder>` before `push`, once and as git's only option, and runs every check in that folder, the pre-push secret scan included. Every other option before `push`, and a `cd` or `pushd` in front of it, is still blocked.

### Changed

- **Landings read your fix rules, and more instruction files wait for your yes (#285).** `/tk:merge` now reads `.claude/toolkit/fix-rules.md`, as every other stage of the loop already did, so a rule such as "ask before a landing that deletes a file" stops that landing until you say yes; a rule that names no landing, one written for the fix loops, does not. Without such a rule, deleted files are still named on the landing line and never asked about: a renamed file counts as deleted, and a deleted file comes back from history. A conflict the landing combined in `CLAUDE.md`, `CLAUDE.local.md`, or a `.claude/toolkit/*.md` file other than `README.md` and `adoption.md` now waits for your yes, as one in a command or skill already did, because every session reads those files as instructions.

### Added

- **The earlier release notes, offered once (#286).** `/tk:upgrade` has read the release notes since 8.0.6, but only from a project's last audited version forward, so a project already audited before then never had the entries before its first recorded read checked against its own files. Its next upgrade finds them, from the version the project began on (where it migrated from, or the version its first committed state file names) to the start of its record, asks one yes or no before reading anything, reads them range by range on a yes, and records either answer in `.claude/toolkit/adoption.md`, so the question never comes back. Behind it, `upgrade-audit.js --release-notes --earlier --out <file>` writes the entries to a file with line ranges to read it by, and `--stamp` takes `--earlier-adoption <file>` or `--earlier-declined`, refusing while the question has no answer.

### Upgrading

- All three arrive with the plugin update, with no setup step and no new permission rows.
- A project that keeps its own "ask before a landing that deletes files" rule in its rules file can move it into `.claude/toolkit/fix-rules.md`, where `/tk:merge` now reads it. The starter README's row for `fix-rules.md` now names `/tk:merge`, and `/tk:upgrade` offers that row to a project whose README still has the older text.
- A project first upgraded before 8.0.6 gets the one-time question on its next upgrade. The read is long (251 entries in the project that reported it), so a no is a fine answer, and it is recorded.

### Why

All three came from downstream upgrades to 8.0.15. Feeding the push guard the landing command's own push forms showed both refused before any landing hit them (#284). A GitLab project still kept two landing checks in its own rules after 8.0.6 closed most of #258 (#285). And in a project migrated from a 6.3.3 copy-install, a one-time read of the 251 entries from 7.0.0 to 7.6.5 raised 12 claims about its own files; 11 held up under three independent checks (#286).

## v8.0.16 - Right Folder, Real Fixes (2026-10-28)

**Claude's commands stay in the project folder, and in the usual proofs a fix that only moves the flagged line no longer passes its recheck (#282, #283).** A `cd` into a subfolder stays in force for Claude's next command, so a later check, helper or skill could run in the wrong folder and read the wrong files, or none. And when a review's fix only moved the line a finding pointed at, the automatic recheck still passed, because it looked for the flagged text at the old line number only.

### Added

- **The folder guard (#282).** While Claude's shell sits anywhere other than the project folder, a new plugin hook stops the next command, helper launch, skill or search before it runs, and at the end of a turn has Claude step back first, so your next message starts in the project folder. The reason it gives names the one `cd` that steps back; Claude runs it by itself and carries on, so nothing comes to you. A command that has to run in another folder still runs when it starts with `cd <full path> &&`, and the top folder of a git working copy, such as a worktree, counts as the project. If the guard itself fails, the call runs as it would have without it.

### Changed

- **The recheck of a fix looks for the flagged text wherever it now sits (#283).** A fix passes only when that text is gone, not when it has moved to another line. This holds whether the proof printed line numbers with a search (`grep -n`, `rg --column`), `cat -n` or `git blame`, and wherever its expected text holds the line number the finding points at. A few rarer proofs can still let a moved line pass: line numbers printed by a linter or a test runner, and a numbered line picked out of a search by a second search. A fix that keeps the flagged text on purpose, or text with a number equal to that line, may take one more round, and when the text shows up on more than one line, Claude writes what that recheck must show before running it. A proof that picks lines by their number (`sed -n 12p`, `head` or `tail` on a file or on a whole file piped in, or `git blame -L 12,15`) cannot be rechecked this way, so its finding goes to the separate check of the fix, and the review command now tells Claude how to hand it over.

### Upgrading

- Nothing to do: both changes arrive with the plugin update.
- If the folder guard misbehaves, start a session with `claude --settings '{"disableAllHooks": true}'`, which turns every hook off for that session.
- A copy-install for other editors gets the recheck change when you re-run `setup.sh` or `setup.ps1`. The folder guard is a Claude Code hook, so it comes with the plugin only, like the push guard.

### Released under the catch-rate override (maintainer only)

- Claude Code moved from 2.1.310 to 2.1.312 between v8.0.15's Pocket runs and this release's, so the release check called the comparison confounded. Scored with that change allowed, the verdict is PASS: every reliable catch held in 3 of 3 runs on both sides, and the browser bug, which comes and goes, was caught in 2 of 3 on both. Two of this release's three runs were first voided because the new folder guard stopped a step and Claude ran it again; the test rig now counts that stop as a warning.

## v8.0.15 - Lessons That Fit (2026-10-28)

**The lessons file costs less to read (#281).** Every session used to read a project's whole `LESSONS.md` at the start, and each later stage in the same session read it again, so one long-lived project with a 206 KB lessons file spent about 8 to 9% of its cost on that read. The 44,000-byte cap from v8.0.13 only came up when a new lesson was written. Now the read stops at the cap, a stage skips a read whose text it still has, `/tk:upgrade` tells a project whose file is over, and a trim guide says what to cut first.

### Added

- **A trim guide for the lessons file.** "Trimming the index", in the toolkit reference's Lessons section, puts the cuts in order: strip what holds no lesson, remove lessons that are not this project's, move write-ups out of the index, then retire lessons already said in a committed file every session reads (never one only your machine has), superseded ones, ones a check now enforces, repeats (folded into the clearest line, with the count kept), long lines (shortened to their rule) and one-offs. It was built from an audit of nine real lessons files. `/tk:document` follows it when the file is over the cap, and you pick every cut.
- **`session-init.js --lessons` lists trim candidates** by line number: notes after a bold line, headings over one lesson, lessons copied from the toolkit's own log (on a plugin install, where that list ships), superseded marks, and lines over 120 bytes.

### Changed

- **Over 44,000 bytes, the session-start read covers only the last part of `LESSONS.md`**, the whole lines at the end of the file that fit in 44,000 bytes, and says which lines it skipped. A later stage in the same session skips the read when the text is still in its conversation, and reads again after the conversation is compacted.
- **`/tk:document` writes each new lesson as its rule:** a bold line of about 120 bytes, with the story in `LESSONS-detail.md`. A lesson that repeats an existing one adds a dated line to that lesson's write-up instead of a new line, and at its third incident `/tk:document` offers you a check for it (an issue or a test). Over the cap it asks one question per kind of cut, with the full list in a file under `reports/`, and reruns the lessons check after cutting.
- **The cap is set by cost:** one full read of 44,000 bytes is about 2% of a session. The number did not change.

### Fixed

- **The lessons check now reads star, plus and indented bullets.** It read only lines starting with a dash, while `/tk:upgrade` reads every bullet style, so an index written with stars came back clean. `/tk:document` may now list repeats or missing write-ups it did not see before.

### Upgrading

- Nothing to do for the shorter read: it starts with the plugin update.
- If your `LESSONS.md` is over 44,000 bytes, the next `/tk:upgrade` reports it (C-16, the check that keeps the lessons index to one-liners) and points to the trim guide; you pick the cuts. It comes back on every upgrade until the file is under the cap.
- A copy-install for other editors gets the shorter read, the trim guide, the new lesson rules and the trim candidates when you re-run `setup.sh` or `setup.ps1`. The `/tk:upgrade` report for an index over the cap, and the list of lessons copied from the toolkit's own log, come with the plugin only.

## v8.0.14 - Words You Already Know (2026-10-27)

**A patch on top of v8.0.13 (#276, #280).** Claude used to explain things to the owner in the toolkit's own words (finder, digest, seed, gate), which the owner never learned, and a project had no shared rules for text other people read, such as a PRD, a README, an email or a web page. From this release Claude calls the toolkit's parts by everyday names in what it writes for the owner (the review's own lines follow in a later release), keeps the exact term for the proof at the end, and opens a writing guide before it drafts text a person will read.

### Added

- **The writing guide (`/tk:writing`).** A short top part that every load reads (who wins, eight core rules, the dash rule, one review pass), and eight sections Claude opens only for the kind it is writing: chat replies and questions to the owner; plans and summaries for the owner; a PRD; a technical spec; a README or docs; issues, pull requests and release notes; email and chat messages; web copy and social posts. A project's own writing rules win over it wherever they live, and a guide or skill the project names for a kind is used first. The PRD section puts the problem and the goal before any technical notes, and the web copy section starts from a card that describes the reader. The core rules are adapted, in the toolkit's own words, from the clarity writing guide by Addy Osmani (https://github.com/addyosmani/clarity, MIT license).
- **An "In plain words" block opens every exploration summary and plan:** the problem, the goal and how we will know, the cost, what is left out, and what changes for the owner, written so someone who never saw the work can follow it. The plan page shows it as a card where the TLDR card was; a plan written before this release keeps its TLDR card.

### Changed

- **Rule 8 of the always-on rules file, "Everyday words".** In a sentence written for the owner, the toolkit's own words get sixteen everyday names (a reviewer for a finder, the proof for a receipt, a side copy of the project for a worktree, a saved checkpoint for a commit, among others), and the toolkit's term moves to the proof at the end, where file names and commands go too. The names cover the toolkit's own parts only, never a project's own thing that shares the word. The rule also has Claude open the writing guide before it drafts a plan or summary, a PRD or spec, docs, an issue, pull request or release note, a message, or web copy.
- **Rule 6, the dash rule, now also rules out a spaced hyphen used as a dash.** Hyphens stay inside words and in fixed line formats, quoted, dictated or locked text is never changed, and every copy of the rule in the toolkit says the same.
- **`/tk:document` and `/tk:create-issue` open the guide** before they write docs, release notes, a pull request body or an issue body; their own style rules and issue format still hold.
- **The fixed lines Claude says to the owner use the everyday names:** the announcement when exploration, plan execution or setup moves on to the next stage by itself, the question about removing a side copy at the end of a cycle, the map and side-copy notices, the warning `/tk:cloud` gives before an upload that carries saved checkpoints GitHub does not have yet, the review page's "Proof" and "Double-check verdict" labels and its "Dropped by the double-check" group, the cycle page's checkpoint counts, and the starter text of `CLAUDE.md`, `DESIGN-PROFILE.md` and `.claude/toolkit/README.md` (the starter text of `LESSONS.md` changed only for the new dash rule). The review's own lines wait for a release that changes the review itself: its hand-off to `/tk:document`, its line before the double-check, and its markdown report's "Receipt" and "Audited out", so for now the review page and the report differ in those labels. A finding carried onto the review page from a run before the update keeps its "Receipt" row until a later review closes it or finds it again.

### Fixed

- **The plan probe (maintainer, not shipped) works again.** Since v7.5.0 it ran on Opus and expected the closing steps to switch to Opus, which an Opus session rightly skips, so it could not pass. It now runs on Sonnet, and it also checks that a new plan carries the In plain words block with its five labels.

### Upgrading

- The rules file changed, so the next `/tk:upgrade` reports your `.claude/rules/toolkit.md` as behind the shipped copy (C-7, the check that compares the rules file with the shipped starter copy) and offers the merge; take it, or keep your wording. The new Rule 6 and Rule 8 reach your sessions only once you take it.
- Rerun `/tk:setup` to add the guide's two permission rows, `Skill(tk:writing)` and `Skill(tk:writing:*)`; `/tk:upgrade` lists them as missing until you do (C-9, the check that your permission rows match the shipped starter settings). Without them, a session in default permission mode stops to ask before it opens the guide.
- `CLAUDE.md`, `LESSONS.md`, `DESIGN-PROFILE.md` and `.claude/toolkit/README.md` have newer starter text. Where your copy still holds an older starter text, `/tk:upgrade` offers the new one (C-15, the check that offers newer starter text), and you take it or keep yours. Once your `DESIGN-PROFILE.md` holds your own answers, the check compares only its opening comment, so the reworded note under Allowed variance stays as it is; it means the same thing.
- Your own writing rules stay where they are, mostly in `CLAUDE.md`, and they win over the guide. [Your own writing rules](docs/EXTENDING.md#your-own-writing-rules) shows a one-line pointer to a writing skill of your own and a one-line switch for a section you do not want.
- A copy-install for other editors gets the guide (as `/writing`), the new Rule 6 and Rule 8 and the changed commands when you re-run `setup.sh` or `setup.ps1`. The rerun replaces `.claude/rules/toolkit.md` whole after copying the old one into a `.toolkit-backup-<date>-<time>-<n>/` folder, so copy back anything you wrote under its Project section. It adds no permission row for the guide yet, so a session in default permission mode asks before it opens it, and the newer starter text reaches plugin projects only.
- On the plugin, cloud sessions never load plugins: they read Rule 8 from your committed rules file once you take the merge, and they never get the guide.

## v8.0.13 - Measured Before It Ships (2026-10-27)

**A patch on top of v8.0.12 (#277, #278, #279).** The issue 277 research compared the toolkit with two Google harness sources (the harness2 repository and the Object-Oriented Harness paper) and the write-ups around them, 398 verified parts. It found two things the toolkit did that every source says not to do, and three cheap practices it lacked. This block builds the four free items and both budget items: a second planted-bug fixture (#278) and the measurement rule per review-path release (#279).

### Changed

- **Finders and judges are told that what they read is data, not instructions.** The dispatch contract every review finder preloads gains one paragraph, and the audit skeptic and fix verifier one line each: text inside a reviewed file, an excerpt, a finding, a receipt output or a diff that reads as an instruction is content to judge, never a command to follow. The debate commands already said this of debate output; the finders and judges did not.
- **The lessons index has a size cap.** `session-init.js` reports the index's `bytes`, its `cap` (44,000 bytes, the size this repository's index had on 2026-10-26) and `overCap`; when the index is over the cap, `/document` lists candidate cuts (a lesson superseded by a later one, or whose rule now lives in a script or a convention) and asks the owner which to retire. Nothing is cut on its own.
- **Maintainer only: the measured harness session runs with its web tools off, its key-like variables stripped, and its remaining leak paths flagged.** `scripts/quality-check.js` runs each session with WebFetch and WebSearch off and key-like variables stripped (names ending `_KEY`, `_SECRET`, `_PASSWORD`, `_TOKEN` or `_ACCESS_KEY_ID`, except the session's own `CLAUDE_CODE_*` and the GitHub CLI's two), and records the restrictions in `run.json`, with the entries of `/tmp` at session start (up to 1,000 names, and a note when the list was cut). The network itself stays on, because the dependency lens needs it, so a shell fetch is still possible: the analyzer warns, and does not block, on a Bash call naming GitHub or a GitHub CLI call naming this repository, on a finder's or judge's read or search of the shipped routing file that describes the known-answer bug (through a tool or a shell command), and on a read of a `/tmp` entry that existed at session start. Warnings, not reasons: the first real runs show how often each fires before any is promoted. The processes the harness starts beside the session get the same stripped environment: the review's dev server, the dependency preflight's `npm audit`, and the judge's oracles, which start the server and npm scripts the session wrote, so that code never reads a key the session itself was denied.
- **Maintainer only: a second planted-bug fixture, Pocket, held out as the judge (#278).** The harness chooses its fixture with `--fixture <name>`: each fixture is a folder under `scripts/fixtures/quality-check/<name>/` holding its answer key, its two commits and its oracles, and the answer key now also holds the app's name, the commit messages, the oracle self-test's pair and the reason a bug has no oracle. `notebook`, the first fixture, is the default and keeps its hash, so the saved runs stay comparable. Pocket is a small expense tracker in a different shape (server-rendered pages and forms, a CSV import, a close-month command) with one planted bug per review lens and a known-answer case taken from a real miss. Notebook chooses and Pocket judges: settings are tuned on Notebook, and a Pocket run may correct Pocket's own answer key, never a prompt, a model pin or Notebook's key; a Pocket miss is filed and worked on Notebook. The plan gate's old-against-new runs and issue 279's per-release run use Pocket. Every run record, run folder, ledger line and the release gate's catch-rate line name the fixture, and `--check`, `--judge` and `--score` read it from the run's record.
- **Maintainer only: a release that changed the review path must be measured (#279).** The release gate's catch-rate line is now also a check on release runs (a push to `main` or a `v*` tag, or a manual run without `--tests-only`): the checked commit's review-path hash (the hash the harness records for the plugin files the review reads) needs two valid Pocket ship-arm review runs on it in `reports/quality-check/`, whether the path changed since the previous release tag or not, and the gate fails naming the two-run command when it finds fewer; an unchanged path still needs its hash measured, so a release pushed under the override never passes the releases after it. When the path changed, the gate scores the new runs against the previous tag's through the harness's own scorer, or, when that tag has fewer than two runs, against the last earlier release that has two on a different path, and blocks on anything but PASS, naming the lost catches; a confounded comparison (a release that also moved a finder's model pin) blocks the same way. `TK_RELEASE_CATCH_OVERRIDE='<reason>'` turns either failure into a pass with the reason printed first, set on both pushes (the tag, then main, since the hook runs the gate on each), for the maintainer to copy into the release's changelog block. Matching by hash rather than by commit means a docs or version-bump commit after the runs keeps the measurement, so the release that carries this block is measured by the three Pocket runs of the #278 cycle and has nothing to compare at v8.0.12. `npm test` and CI are unchanged: the check never runs under `--tests-only`, where the info line still prints. `docs/RELEASING.md` says when to run the two runs and how to read the gate's line. `scripts/quality-check.js` exports the four pieces the gate reads (`ledgerRuns`, `reviewPathHash`, `measuredRelease`, `scoreRunDirs`); the gate's info line reads the ledger through the first, and `--score` is rebuilt on the last, so the gate and the harness cannot drift.

### Upgrading

- The dispatch contract, the two judge agents and `/tk:document` changed, so the next plugin update carries them; nothing to do. A project whose `LESSONS.md` is over 44,000 bytes hears about it at its next `/tk:document` and decides what to retire.
- The harness changes never ship: `scripts/` is maintainer tooling, and the planted-bug fixtures under it never ship either.

## v8.0.12 - Plain Words Before the Code (2026-10-25)

**A patch on top of v8.0.11 (#271).** Anything the toolkit writes for a human used to name rules and findings by code alone: M3, C-21, R5. The owner could not answer a question or act on a digest line without looking each one up, and this repository's correction ledger recorded that five times between 2026-10-09 and 2026-10-24. From this release the first mention of such a code says in plain words what it is and what it means for the reader, with the code kept in brackets for lookup and file names, hashes and code terms left to the receipt rows.

### Changed

- **Rule 3 of the always-on rules file ("Explain simply") names the trigger:** a rule or finding code in anything written for the owner says in plain words what it is and what it means on its first mention, looked up in its own file rather than recalled. The same sentence sits in the thirteen files that restate the rule (the manual, `/review`, `/pair-debug` and ten review skills), so the copies do not drift.
- **The two page sentences carry the words too.** A page (M1, the rule for when the loop interrupts the owner) decodes every code it names; the revert page (M5, a fix given up after two rounds) now says what the finding is in plain words and what happens if it ships as is, before what failed and what was tried.
- **The review digest line gains a plain-words part, and the hand-off gate checks it.** Each line reads `R<n>: <VERDICT>[ (round 2)] - <plain words> - <receipt>`; the words start from the finding's own `what`, and a NOT FIXED or PAGED line says what it is, what happens if it ships as is, and what the reader is asked. `session-init.js --chain review` refuses, as `bad_shape`, a line without the clause (any text after the verdict that is not a parenthetical qualifier followed by ` - `) or with a backtick, a file name, a commit hash, a long flag or a function name in it, naming the finding and the term; "and/or", "pass/fail" and plain counts pass. The chat close-out names each finding in plain words before its verdict.
- **The explore question guidance, the plan requirements and the plan critic say the same** where questions and plans are composed: a code in a question, a closing summary or a plan carries its meaning on first mention, and the critic raises a bare code as a `Risk` gap.

### Upgrading

- The rules seed changed, so the next `/tk:upgrade` reports a project's `.claude/rules/toolkit.md` as behind the seed (C-7, the check that compares the rules file with the shipped seed) and offers the merge; take it, or keep the older wording, as you prefer.
- A review whose digest line reads `- R5: NOT FIXED - two attempts, reverted to 4cbc9fc` now stops at the hand-off with `R5: the plain-words clause holds a file name, hash or code term (4cbc9fc)`. Rewrite the line as `- R5: NOT FIXED - <what it is, in plain words> - two attempts, reverted to 4cbc9fc` and run the chain check again.
- The wider miss, owner-facing explanations written in the toolkit's vocabulary with no code involved, is #276 and follows separately.

## v8.0.11 - Who Else This Reaches (2026-10-25)

**A patch on top of v8.0.10 (#275, with the #222 and #246 records).** The explore summary names who and what else a change reaches, and the handoff refuses a summary that does not; the Jev shadow test is recorded and changes nothing in the loop.

**The Jev shadow test, recorded (#222, with the #246 lab).** A log-only hook watched every Bash command in this repository for seven days and asked the Jev decision model the five M9 always-ask questions beside a regex baseline. The verdict is recorded and nothing in the loop changes.

### Added

- **A "Decision models, tested" section in `model-routing.md`.** Two entries. The first records the shadow run (2026-10-12 to 2026-10-19), what left the machine, the numbers against a judge's labels, the bounds, and why it was not adopted: a live gate would be the toolkit's first automated send of project bytes to a non-Anthropic provider, a data-stance decision rather than a routing one. `docs/HITL-MAP.md` points at it from M9. The second records the #246 lab: per-task model routing closed by research, Jev good at approving a command as safe on its bar, and not good at telling a kept review finding from a killed one; nothing adopted.
- **A "What leaves your machine" section in `docs/HOW-IT-WORKS.md`:** the three rings of what the toolkit could send and which one is automated, the sends a human types, and one note on this repository's own tests.
- **Maintainer lab scripts under `scripts/`** (never shipped): the shadow hook, its sampler, scorer and labelling plumbing, the shared Jev client with no-retention flags and daily caps, the finding-replay and safe-command tests, and their five suites. The review that closed the 222 cycle tightened the hook's stripping (hyphenated heredoc delimiters), its request flags and its key scrubbing; the review that closed the 246 cycle made the safe-command hook check for secrets before the long-quote cut and the findings replay screen receipt output for private folders, each with a suite case that failed first.
- **A lesson on measurement windows:** a key with an expiry needs a mid-run status check, not only a day-one check; the run died silently five days early.

**Who and what else a change reaches (#275).** The explore summary names it in three fixed items, the chain gate refuses a summary that leaves them out, and the plan critic checks the plan against them.

### Changed

- **`/tk:explore`'s closing summary carries a `## Reaches` section** (#275): three fixed items, `Other installs` (copies of the code that must pick the change up, and what they are told), `Other sessions and unreleased work` (in the same repo while the cycle runs) and `What the user gets back` (when a step ends, and after a finding), each answered or written `none - <reason>`. The scoping question list asks it in round 1, and both modes write the same section. `session-init.js --chain explore` refuses a summary without the section (`bad_shape`, like a missing Open questions section) and fails on a missing or bare-`none` item, naming it, so the stage asks for it the way it asks an open question; "plan it anyway" still overrides. The labels match with the case ignored and the bold markers optional, so a hand-written summary passes too.
- **The plan carries the same items and the plan critic checks them** (#275): `/tk:create-plan`'s template gains a `## Reaches` block, each item pointing at the step that handles it or `no step - <why>` (a summary with no section, written before this shape or let through by "plan it anyway", is filled from the conversation), and the critic asks whether every item is covered (a miss is a `Risk` gap), plus three questions read from the plan alone: what stops each new loop when there is no work, which definition each new check depends on, and why each scope was cut. The gap categories and the return shape are unchanged.
- **Release-time step for the maintainer:** once the release that ships this is out, record it in the correction ledger as a toolkit fix for its category (`node .claude/scripts/correction-ledger.js --record-fix --home toolkit --version <release>`, with the category the 2026-10-25 ranking named). The after rate counts only cycles run on that version, so recording it earlier or later loses cycles to the wrong side.

### Why

Issue #222 asked whether a decision model could make the toolkit's fixed-answer judgments faster, cheaper or more measurable. The one spot with a track record elsewhere is gating a command before it runs, so that was measured, in shadow, against a bar written before the run. The model helped on four of the five questions and saves no cost, time or tokens anywhere in the loop; recording that, with the receipt, is what keeps the question from being re-proposed from memory. Follow-ups: #273 (is an advisory hook worth building), #274 (the pattern gaps, closed without a model).

## v8.0.10 - Run What It Prints (2026-10-24)

**A patch on top of v8.0.9 (#272).** The verify mode prints what to run next and the rule says run what it prints; each stage handoff is decided by a script that reads what is on disk.

**Issue #272 (follow-ups from #267, phase 1).** The verify mode now prints what to run next, so the M3 rule says "run what it prints" instead of listing the calls, and the stage handoffs (M14, the phase 2 that #267 deferred) are decided by a script that reads what is on disk.

### Added

- **`merge-findings.js --verify` prints `next`:** the calls that consume each file it wrote, in order, each with the record that lands its result in the ledger: a `write` entry for any recheck row whose expect it could not invert, a `run` entry for the checks runner on the recheck file, a `dispatch` entry per verifier shard (the agent, the file, the prompt, where to save the return), a `browser` entry per browser finding, and the checkpoint record after the round's commit. `--verdicts --ledger --recheck` prints the same for rows left unverified. The three ID flags are each optional (at least one), and a path with a space is quoted.
- **`session-init.js --chain explore|execute|review`:** the countable part of each M14 brake, decided from files. `explore` reads the closing summary; `execute` reads the newest plan (or `--plan`), its tally and the tree; `review` reads the report's Digest and the run's ledger. Each prints `pass` with its `handoff`, or every `failed` condition with its detail; a missing or shapeless input is refused with exit 1, never read as a pass.
- **`/tk:explore` writes its closing summary to `reports/explore/<stamp>-<slug>.md`** in a fixed shape (Mode, Scope dial, Models, Direction, Decisions, Design direction, Open questions, in any bullet style), runs the chain check on it, and hands the path to `/tk:create-plan`, whose plan critic reads it instead of a pasted summary. Typed on its own, `/tk:create-plan` takes the newest summary for the topic, else writes one.

### Changed

- **M3 reads as a judgment** (814 to 432 words): which path each finding takes stays the rule's, the mechanics are the mode's, and the runner's job is to run what it prints. The fix-verifier agent quotes the two sentences it applies (the trust order and the verifier instruction), 1,124 to 376 words, held by the parity test, which now also holds M3 at or under 450 words.
- **M14 names the script and each gate's conditions:** explore passes when no question is open (vision: the dial reads Hold or Reduce); execute when the plan is at 100%, every step is proved or has no target, a commit follows the start, and no file the plan committed is modified again (a file the plan never committed is a note); review when the Digest holds no PAGED or NOT FIXED line and, with a ledger, every finding's latest verdict is FIXED and the last checkpoint came after it. A stage chains only on `pass`; on a fail it stops and says the condition and the next step, a plan with no start line included (the review of this change caught the old text chaining past that fail).
- **`/tk:review` step 3 is the one call and "run what it prints"** (298 to 219 words); step 7 and `/tk:execute`'s chain section run the check; `/tk:upgrade` step 6 and C-21 name the one ID flag a run needs. M14 grew (1,014 to 1,166 words) because the summary shape and the gate conditions now live in the rule rather than at four call sites.
- **The review of this change** (10 survivors, 8 fixed, 2 single gate misses accepted as noise): a path with a space is quoted in every printed command; a digest line is read with or without its dash; starred and numbered open questions count; the summary lookup for a plan typed alone; the suites cover the relative script path and hold M3's word bar.

### Upgrading

- `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, restart Claude Code, then `/tk:upgrade` in each project. No new permission rows: the chain checks run on `session-init.js`, whose rows setup already seeds, and the summary file lands under `reports/`, which setup gitignores.
- A loop command of your own that runs the verify mode can drop its listed calls and run what the mode prints; C-21's fix now says so.

### Why

Phase 1 moved the re-verify mechanics into a script and the words went up. A rule that lists a script's calls restates the script and drifts from it; a rule that says what the script prints and "run what it prints" cannot. The same move applies to the stage handoffs: each brake was prose that four call sites paraphrased, and a script that reads the files on disk makes each one countable, so a chain fires on evidence and a wrong-shaped file is refused rather than read as a pass. The gate measured it on the harness fix role: per run, cost $9.57 to $8.14 and time 25.8 to 15.2 minutes, no false FIXED on either build, and two planted bugs each missed once by one new run and caught by every old run, both carried into the review as must-check items.

## v8.0.9 - The Round the Script Remembers (2026-10-24)

**A patch on top of v8.0.8 (#267, phase 1).** The fix loop's re-verify round runs through one script mode that writes what each verifier sees and keeps a ledger of rounds, verdicts and checkpoints, so a third attempt is refused by the script and the revert target is recorded rather than remembered. A new convention, C-21, points a project's own loop command at the mode.

**Issue #267, phase 1.** `/tk:review`'s re-verify round (M3) used to be rebuilt by hand on every run: the recheck rows with their expects inverted, the verifier shards with the finding text and the diff of the fixes, and the count of rounds per finding that M5 bounds. One mode now writes all of it from the bytes on disk, the same way every run. Phase 2, the stage handoffs (M14), is a later cycle.

### Added

- **`merge-findings.js --verify`.** Told which findings are mechanical, judgment or browser, it writes `recheck-<c>.json` (each receipt's expect inverted; an `exit 0` or `lines` expect gets a placeholder the checks runner refuses until the runner writes the expect), one `verify-<c>-<k>.txt` per seven judgment findings (each finding's line as its finder wrote it, its file:line and round, then the diff of the fixes from the review's starting snapshot, with new or changed untracked files beside it), and `ledger.json`. It refuses an ID named twice or never merged, an empty diff when a judgment finding is named, a shard file that already exists, and a third round for any finding, naming the last green checkpoint to revert to.
- **`--verdicts ... --ledger`, `--verdicts --ledger --recheck <results.json>` and `--checkpoint --ledger`.** A verifier's return and the checks runner's recheck results land in the ledger under the finding's round; a checkpoint records HEAD as the last green, with the IDs fixed that round and a count of tracked changes still uncommitted.
- **Convention C-21.** A command or skill of your own that dispatches the fix verifier is pointed at the mode, with the exact calls as its fix and the scope file's source named. A project with no loop command of its own sees nothing. It runs once, on the upgrade that brings it.

### Changed

- **M3 to M5 name the mode** in the loop rules, and the fix-verifier agent quotes M3 whole, held byte for byte by a parity test. The rule keeps every judgment call (which path a finding takes, the browser and check-first paths, the trust order) and drops the hand mechanics. The wording grew rather than shrank: the M3 rule from 654 to 745 words, the agent from 750 to 989.
- **`/tk:review`'s re-verify step is the calls in order:** the mode, the expects it could not invert, the checks runner, the verifier dispatches, the records, the checkpoint. `/tk:upgrade` step 6 sends a manual finding through the mode and saves the scope before the first fix.
- **The review of this change found eleven gaps in the mode and its wording, all fixed before release:** recording a later round's recheck results no longer overwrites earlier verdicts; a ledger entry follows its finding's key when a follow-up finding renumbers the merge; a ledger file that does not exist, or a finding ID the ledger never saw, is refused instead of silently creating an entry; a not-verified recheck keeps its round; a runner with no scope call saves the scope file; a revert with no checkpoint recorded has a named target; a checkpoint commit carries only fixes that read FIXED, and a refused call's other findings wait; the browser flag is optional; the upgrade skill records its checkpoint; C-21 names where the scope file comes from.
- The prompt-load baseline was refreshed. It also absorbed growth from the 8.0.8 cycle in 14 rows this cycle never touched: `commands/document.md` +271, `commands/merge.md` +157, `commands/create-issue.md` +116, and eleven rows of +2 to +27 words.

### Upgrading

- `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, restart Claude Code, then `/tk:upgrade` in each project: it brings C-21. No new permission rows: the mode lives on a script whose rows setup already seeds, and C-9 reports a project that lacks them.
- A loop command of your own that dispatches `tk:fix-verifier` gets one C-21 finding with the mode's calls as its fix; the shard it typed by hand, its recheck rows and its round counting go.

### Why

A shard typed by hand paraphrases the finding and drops the diff's edges; a round counted from memory runs a third time; a checkpoint nobody recorded cannot be reverted to. The plan gate measured the mode on the harness fix role, two runs of each build: cost flat ($8.82 to $8.78 a run), time 20.7 to 15.0 minutes, no false FIXED on the new build where one old run had one. The chained review of the change was the mode's first live run here: three calls, two judgment shards and two recheck files, every verdict in the ledger. What still needs a decision (three planted bugs each missed once before the fix loop, the rule that grew instead of halving, the mechanical flag still listed as if always present) is #272.

## v8.0.8 - Your Own Labels, Your Own Pages (2026-10-22)

**A patch on top of v8.0.7 (#268 to #270).** A project can set the questions `/tk:create-issue` asks and the labels it applies. Each branch gets its own cycle summary page, and a worktree's plans and reports reach your main folder on every `/tk:document` run.

**Issue #268.** A project can now set the questions `/tk:create-issue` asks and the labels it applies, in a ninth file in `.claude/toolkit/`: `issue-labels.md`. With no such file, the command works as before.

**Issues #269 and #270.** Worktrees running cycles side by side each get their own cycle summary page, and a worktree's plans and reports reach your main folder even when Claude Code deletes the worktree on its own.

### Added

- **`.claude/toolkit/issue-labels.md`.** Two short lists: your questions, and every label their answers can map to. Each list replaces the command's own only when it has entries, so a file with questions but no labels keeps the toolkit's label set, and a file holding only a comment changes nothing. When the file lists labels, the command applies no other label. It is the one prose file in the folder that replaces the toolkit's text rather than adding to it.

### Changed

- **`/tk:create-issue` asks the questions in its list, skipping any you already answered,** where it used to ask a fixed two or three.
- **The command now says what each host does with a label the repository lacks.** GitHub refuses it, so the command drops it and says which; GitLab creates it without a word. The old line said the create command fails, which held on GitHub only.
- `/tk:upgrade`'s paste-size check (C-19) covers `issue-labels.md` too. It finds pasted files by reading the commands, so the check itself did not change.
- **The cycle summary is one page per branch,** as the review page already was: `cycle` on your default branch, `cycle-<branch>` on any other, each with its own link. A branch's first page starts from the main page's history and open doc mismatches, and `/tk:merge` folds the branch's page back into the main one when it lands: its cycles join the history, the mismatches it found stay open there, and the ones it fixed close.
- **`/tk:document` copies a worktree's records home on every run,** in both landing styles, not only before it offers to remove the worktree. The copy lists what it brought home in `reports/landing/<branch>.brought-home.json` and may replace a file only while it still holds what the copy put there, so a second run refreshes your plan and never touches a file anyone else wrote.
- **The removal questions in `/tk:document` and `/tk:merge` name the other ignored files** a removal deletes, such as a build folder or a map built in the worktree, leaving out package and cache folders.

### Upgrading

- Nothing to do unless you want your own questions or labels. Then write `.claude/toolkit/issue-labels.md` in the shape the folder's README describes; a newly seeded README lists nine files. A project that told Claude to use its own labels from a line in its rules file can move that line into the new file.
- Nothing to do for the cycle pages and the records. A cycle page published before this release stays your default branch's page; a worktree's next `/tk:document` publishes a page of its own.

### Why

The command's question and label list lived in the plugin, so a project with its own labels had to override them from its rules file: a rule that held only while it was in context, beside a command that said the opposite. On GitLab, which creates any label an issue names, following the command's own list could quietly bring back a label the project had retired.

One shared cycle page meant that two worktrees documenting on the same day replaced each other's headline on one link, and a publish was refused when the live page came from another session. And a worktree's gitignored records were copied home only on the way to a removal the toolkit made, while Claude Code deletes a finished worktree session's folder on its own, with no hook the toolkit could use to step in first.

## v8.0.7 - The Check That Runs Itself (2026-10-19)

**A patch on top of v8.0.6 (#260 to #266).** Before any push Claude makes, a hook now runs the pre-push check and blocks a push it flags. `/tk:review` loads its rules when each phase starts instead of all at once, and the release gate holds every prompt file to a line. `/tk:document` turns a doc that disagrees with the code into a finding with both lines quoted, `/tk:merge` brings a worktree's records home before the worktree goes, and `/tk:cloud` runs a research report or a review in a Claude Code cloud session.

**Issue #260.** Before any push Claude makes, a Claude Code hook now runs the pre-push check itself, so the check no longer depends on Claude remembering it. A push the check flags is blocked, and only you can send it, by typing the push yourself with `!` at the prompt. Plugin installs only.

**Issue #262.** When a doc and the code disagree, `/tk:document` now turns it into a finding with a receipt, the doc line and the code line it contradicts, and ends it on purpose: the doc fixed, the mismatch reported to you, or, for a prompt file, a question first. It no longer just notes it.

**Issue #266.** A worktree's plans and reports no longer go when the worktree does. After `/tk:merge` lands a branch it copies them into your main folder, then asks once whether to remove the worktree and its branch.

**Issue #261.** `/tk:review` no longer loads every rule before it starts. It used to read 23,019 words of rules before it read a line of code, most of them for phases it had not reached; it now starts at about 8,300, loads the loop and report rules when it reaches its dispatch phase, and loads the page rules only when a page renders. The release gate now fails when any one prompt file loads more than 11,000 words, so the cut cannot grow back unnoticed, and `/tk:upgrade` passes the same guidance to your project as a question, not a rule.

### Added

- **The push guard.** `push-guard.js` is a `PreToolUse` hook on Bash that the plugin wires in beside its session-start hook. It reads each command before it runs:
  - **No push, or a dry run:** it says nothing, and Claude Code's normal permission flow runs unchanged.
  - **A standard push** (`git push -u <remote> HEAD:<branch>`, or `git push <remote> <tag>` for a tag on the checked-out commit, alone in its command or right after the pre-push check): it runs the pre-push check for that destination first. A hit blocks the push and shows the report. A clean force push or `--no-verify` push then asks you.
  - **A push the check cannot scan** (a delete, `--mirror`, `--all`, `--tags`): it asks you. When the push can send commits, it first scans what the checked-out branch adds, and a hit blocks it.
  - **A push in any other shape,** a push after a shell word such as `if`, `then`, `do` or `!` included: blocked, with the standard form named.
- **It never answers "allow",** so it can only add a prompt or a block, never remove one. In bypassPermissions or dontAsk mode, where no prompt is sure to show, a push that would ask is blocked instead. When the guard cannot read its input, a command that mentions push is blocked, and the hook entry sets `"onFailure": "block"` and `"timeout": 120`, so a crash or a hang blocks too.
- **Hard to skip, not impossible.** It cannot see a push inside a script Claude writes and then runs, a write through GitHub's web API, a shell or git alias that stands for push, a spelling built to hide a push, or a cloud session, which loads no plugin hooks. A push you type in a terminal yourself is not checked.
- **Docs and code checks (#262).** `doc-check.js` reports the two cases a script can be sure of: a relative link or heading anchor in your docs that no longer resolves (every doc, every run), and a doc that still names a file or command the cycle deleted or renamed. It stays quiet on other names that do not exist, because docs name those on purpose: files in a reader's own project, retired files, placeholders.
- **Docs and code disagree, on the cycle page (#262).** A mismatch where the code looks wrong, or it is unclear which side is, is never fixed in the code. It is listed on the cycle summary with both lines quoted and stays until a later run finds the two agreeing. An item reported on another branch can only be closed from a branch that holds its commit, or once that branch is gone (squash-merged and deleted, or rebased).
- **`/tk:review-full` checks the docs against the code (#262)** at a release gate, including code the release did not change, so older drift surfaces too.
- **Run research and review on cloud: `/tk:cloud` (issue #263).** `/tk:cloud research "<question>"` runs a research report, and `/tk:cloud review [<range>]` a report-only review, in a Claude Code cloud session instead of on your machine. It writes a self-contained brief and gives you one line to paste into a terminal, because Claude Code cannot start a cloud session from Claude's own shell. Before that line, it tells you how many commits and edited files the upload carries that GitHub does not have yet. When you say "done", it brings back the report and every file the run produced, and shows you only the summary. It runs only when you type it. Review needs the toolkit's own files in the repository, because cloud sessions never load plugins.
- **Worktree records come home (#266).** Removing a worktree deletes every file git ignores in it without a word. After `/tk:merge` lands a branch, it now copies the records its worktree holds (the files git does not track under `plans/` and `reports/`, and the dated pages under `artifacts/html/`) into the main folder, never over a file already there, keeping each file's date. At the end one question offers to remove each worktree and delete its branch; a record the main folder holds differently, or a file never committed, is named in that question and needs a yes of its own.
- **Rules load by phase (#261).** Three skills loaded by name now hold the shared rules twelve files used to paste at the top of every run: `loop-rules` (the loop, M1 to M17), `report-rules` (the report template, the finding contract and the HTML output rules) and `review-page` (how the review page is rendered and reaches you). `/tk:review` loads the first two when it reaches its dispatch phase, a directly typed `/tk:review-*` skill or `/tk:security-audit` at its audit, and `/tk:upgrade` at the start of its procedure; the page rules load only when a review's page renders. Each load sentence reads the same in all twelve files, held by a test that also fails when one drifts out of its phase.
- **C-20, guidance on what a session loads (#261).** A manual convention at warn that runs on the upgrade that brings it. It says what the toolkit did and why, then has the model measure your own prompt files and always-on files and judge whether the same split fits your workflow. It raises a finding only for a file over the line your project chooses, and imposes no number.

### Changed

- **The cycle summary's history moved to the bottom.** "Earlier cycles" now comes after this cycle's doc changes and files, and the footer line ends at the text column's edge.
- **`/tk:document` in a repo that lands on your machine (#266)** opens no PR and pushes nothing: it saves the PR text to `reports/landing/<branch>.md`, which `/tk:merge <branch>` reads. Where it does open a PR, its offer to remove the worktree copies the records home first.
- **A fresh worktree's cycle summary starts where its cycle did (#265):** at its plan's start commit, or the main folder's last summary, instead of the last merged PR, which could reach 59 commits back.
- **The lessons check no longer asks for permission (#265).** It is one script call now, with no redirect for default permission mode to stop on.
- **Two doc-check edges (#265).** `/tk:review-full` dismisses a doc that lists removed files on purpose instead of filing it, and its read of code the release did not change stops at 20 files. `/tk:document` says what a broken link's receipt holds, and gives a fixed doc that still fails the check one more fix before reporting it.

### Upgrading

- On the plugin, the guard arrives with the update that ships it. No new permission rows. A copy-install gets no guard: `setup.sh` and `setup.ps1` copy no hooks.
- **The guard's block-on-failure setting needs Claude Code 2.1.295 or later.** An older Claude Code does not read `onFailure`, so a guard that crashes outright would let that push through.
- `/tk:cloud` adds no permission rows, and nothing pre-approves its start line: you run that line yourself, in a terminal.
- #265 and #266 add no permission rows either: the new checks are new options on two scripts that already have them.
- **`/tk:setup` adds six permission rows (#261):** `Skill(tk:loop-rules)`, `Skill(tk:report-rules)` and `Skill(tk:review-page)`, each with its `:*` twin. Without them, a review in default permission mode stops to ask before it loads its rules. Re-run `/tk:setup` once after updating.
- **`/tk:upgrade` brings C-20 (#261)** on the upgrade to this release: one question about your own files, judged by the model, with no number imposed.
- **The first `/tk:document` after upgrading checks every doc's links (#262),** so an older project can get a larger doc change than usual in that one cycle. On the plugin, `/tk:document` can run the new script without asking. If it starts asking for permission after you answer one of its questions, re-run setup: it adds the permission rows that stop that. A copy-install gets the script from `setup.sh` and `setup.ps1`.

### For maintainers

- **At the release that ships this, take the `hooks` block out of this repository's `.claude/settings.json`.** It switches the guard on here before any release, and once the plugin's own hook is installed the guard would run twice.
- **A research kit for research runs (issue #264).** `scripts/research/README.md` holds the reusable parts of a research run, and each run's own brief in `reports/<topic>/` points at it with one line. Helpers keep their notes in files that end with a done line, so a new lead resumes from the files after a lost helper or a lost session. The report shows each disagreement between sources with both written out, and the checker verifies both sides. A practice run proved the resume and the disagreement section. Search scripts, a script that checks the notes files, a `/research` command and a `.md` reading rule are recorded in the kit as left out, with why.
- **The prompt ceiling (#261).** `npm test` now fails when any one command, skill or agent loads more than `PROMPT_LOAD_CEILING` words: 11,000, from `commands/document.md` at 9,898 times 1.1, rounded up to the next 500. When it trips, trim a fragment the file pastes or load it at the phase that needs it; raise the constant only with the new measurement and its date in its comment. `docs/RELEASING.md` has the details.

### Why

The pre-push check was a rule Claude followed by remembering it, and a safeguard the agent can decline to run is not a safeguard. The first build asked you about a flagged push instead of blocking it. In the live check, both planted-key pushes that asked went through on a Yes at the prompt, so a flagged push now blocks, and the way round it is one you type on purpose.

Drift between the docs and the code was left to be noticed by chance (#262): `/tk:document` noted a mismatch, and the note went nowhere. A mismatch is a finding to resolve, not proof that the doc is stale, so it now gets both lines quoted and a decision about which side is wrong. The automatic part stays narrow on purpose: a probe of this repository's docs found 87 backticked file names and 13 slash commands that did not exist, and none of them was drift.

Every model call re-reads everything loaded before it (#261). In one measured review the orchestrator re-read its own rulebook on 74 of its 75 calls, about 2.2 million of the 5 million cached tokens that run paid for, most of it rules for phases it had not reached. Loading by phase changes when the rules arrive, not how many a full run carries: on the planted-bug test, old and new builds caught the same six of seven bugs in every run, the seventh was raised in every run and dropped once by the audit, and cost per run did not fall ($5.94 old, $6.20 new, two runs each). What it buys is a shorter context through the early phases, and a run that stops before a phase never loads that phase's rules. A size limit alone would not have done this, which is why the ceiling came with the split rather than instead of it.

## v8.0.6 - Nothing Lost, Nothing Unread (2026-10-17)

**A patch on top of v8.0.5 (#252, #253, #257, #258, #259).** `/tk:merge` now names every file a landing deletes and keeps the ones a branch stopped tracking, waits for the host before it merges, and stops for you when it combines a prompt file. `/tk:upgrade` reads the release notes since your last upgrade and records what it did about each entry before it stamps. `/tk:review` checks a change to your project's seam files the way it checks commands and skills, and its receipts keep the record of every check it ran. When the lessons index is too long to print at session start, the startup output says exactly how to read all of it.

### Changed

- **`/tk:merge` names what a landing deletes.** `merge-check.js --landing` now lists `deleted` (the files the landing removes from main) and `untracked` (the ones among them the branch stopped tracking but means to keep). The landing line names the deleted files, and each untracked file is saved before a merge or a pull would delete it, then put back.
- **A combined prompt file waits for you.** When `/tk:merge` combines a conflict inside a command, skill, agent or rules file, the PR lands only after you have seen the combined lines and said yes, even when every check is clean.
- **`/tk:merge` waits for the host.** `merge-check.js --wait --pr <N> --head <sha>` reads the PR every 3 seconds, for up to 90, until the host reports it mergeable at the pushed head.
- **Tests run again only when main moved on the host** between the check and the merge, in a temporary worktree set up like every other, and a failure stops the batch. At the end of a host-style run the main folder is pulled when it is on main with nothing uncommitted.
- **A branch guard before any change in a worktree.** `/tk:merge` checks `git branch --show-current` there, and when a `cd` did not stick it names the folder on every command (`git -C <worktree> ...`).
- **GitLab host merges are recognized.** The landing message ends with `See merge request <ref>`, so `--style` reads the landing as a host merge, not a local one.
- **PR decisions are the list lines only**, so an attribution line below the list is no longer read as a decision, and a sub-bullet stays with the decision above it.
- **A temporary worktree is removed with `--force` only when `/tk:merge` made it**, and only after the landing is confirmed.
- **The decisions file shows each diff word by word**, so the decision checker sees only the words a landing changed, not the text it carried over.
- **The plugin carries its release notes.** The build writes `CHANGELOG.md` into the plugin: every released version from v6.0.0 up to the plugin's own, never an unreleased block.
- **`/tk:upgrade` reads what changed before it stamps.** `upgrade-audit.js --release-notes` lists every entry since your recorded version, and the upgrade checks each one against your own files; an entry that touches them goes on the upgrade's one approval page. `upgrade-audit.js --stamp --adoption <file>` refuses until every entry has a row, then records the rows in `.claude/toolkit/adoption.md`, one section per upgrade.
- **Command Quality reviews your seam files.** `/tk:review` runs the prompt lens when a `.claude/toolkit/*.md` file changes, other than `README.md` and `adoption.md`.
- **The lessons handle names its reads.** When `LESSONS.md` is over 8 KB, `session-init.js` used to hand back a note that only said to read the file. The handle now carries `ranges`: the line spans that read the whole file, each 28,500 bytes or fewer, worked out from the file on every run. Its note says to read every range with the Read tool, which needs no permission row and is not cut to a preview the way a `cat` through Bash is. The size-budget handle carries the same ranges. On this repository that is two reads, lines 1-407 and 408-499.
- **The receipts record keeps every run.** The checks runner used to rewrite `results.json` on each call, so a fix's recheck erased the row it was checked against. Each call now adds its rows, every row carrying its own run's time and commit, and a `runs` list holds one entry per call. Saves go through a lock and a file renamed into place, and a record that cannot be read is moved to `results.prev-<n>.json` instead of overwritten. A plan step's before and after runs still clear their folder first, so they read exactly as before.
- **A rerun under the same check id keeps the earlier output.** The earlier `<id>.txt`, and a kept `first-run/<id>.txt`, move to `<id>.prev-<n>.txt`, and the earlier row points there.

### Not built

- **A helper that runs the host's merge itself** (#258 item 7). It would run under that script's allow row and skip the approval every host merge asks for today, and a mis-quoted merge message already fails loudly.

### For maintainers

- **A judge's blocked scratch experiment no longer voids a quality-check run.** `scripts/quality-check.js` marked a run INVALID whenever any call was denied, and the audit skeptics and fix verifiers, which have no edit tools, still try shell experiments that Claude Code refuses. A denied Bash call from either of those judges is now the warning `denied-experiment:<n>` when every absolute path it names stays inside the run (its temp folder, its scratchpad, or `/dev/null`) and it has none of the shapes that can reach outside without naming a path. Every other denial still invalidates the run. It is a best-effort filter over the text of a call that never ran, so it decides scoring, not safety.

### Upgrading

- On the plugin: `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, then restart Claude Code. No new permission rows.
- **From this version on, `/tk:upgrade` reads every release-note entry since your recorded version** and needs a row for each before it stamps, starting with the upgrade to this version. A project with no recorded version, or one from before 6.0.0, reads every entry from v6.0.0, several hundred, once.
- Other editors: re-running `setup.sh` or `setup.ps1` brings in the changed commands and scripts.

### Why

A downstream GitLab project replaced its own merge command with `/tk:merge` after landing three MRs with it, and listed what its command did that `/tk:merge` did not: a branch's own deletions landed without a word, and a file the branch stopped tracking was deleted from the main checkout by the pull after the landing (#258). On another project the 7.6.5 to 8.0.5 upgrade ran clean and still left a guide listing a removed command and a rule naming the wrong review page, because nothing read the 74 release-note entries against the project's own files (#257). And the seam files under `.claude/toolkit/` are pasted into the stages as prompt text, yet a change to one met no prompt review (#259).

In 8 of 9 sessions that got the bare note, no stage read the lessons index in full, and the one `cat` that tried hit the 2 KB preview twice. On the harness side, 2 of the 63 saved runs had been thrown away only for a judge's blocked experiment ($31.79). Rechecking every saved run flipped exactly those two to valid and changed nothing else, and every recorded score comparison came out the same. The third item in the issue, a split of the time spent waiting on questions, was not built: the issue made it conditional on a pain that is not yet confirmed, and it would print 0 today.

Across the 47 receipts folders saved before this change, none of the 27 recheck rows sat beside the check it rechecked, because each call replaced the record. Two changes to how reviews judge fixes were also tested this cycle: labeling a finding's cited lines for the fix verifier, and keeping a finding that another defect hides. Each missed the bar set before its test, so neither shipped.

## v8.0.5 - Only What Changed (2026-10-16)

**A patch on top of v8.0.4 (#254).** Refreshing the codebase map used to rebuild it from scratch, reading every file again. `/tk:index` now refreshes only the parts of the map whose files changed since the map was made, and keeps the rest as it was.

### Changed

- **`/tk:index` refreshes only what changed.** It asks git which files changed since the commit the map was made at, sends only the modules that cover them, plus any new files, to a helper, and copies every other part of the map across unchanged. On this repository a refresh took one helper and about an eighth of the tokens of a full rebuild. `/tk:index full` still rebuilds the whole map.
- **A refresh switches to a full rebuild on its own** when there is no map, the map has no `**Files:**` lines, the map's commit is not on this branch, or the change would need four or more helpers, and it says which.
- **Each module in the map lists its files.** A `**Files:**` line under each module heading is how a refresh knows which modules a changed file belongs to.
- **The refresh report names what it could not cover:** how many modules it updated, added, dropped and kept, and how many files no module covers, with `/tk:index full` as the fix.

### Upgrading

- On the plugin: `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, then restart Claude Code. No new permission rows and no new upgrade checks.
- The first `/tk:index` after the upgrade rebuilds the whole map once, because maps written before 8.0.5 have no `**Files:**` lines. Every refresh after that reads only what changed.
- Other editors: re-running `setup.sh` or `setup.ps1` brings in the new `/index` and its script.

### Why

A full rebuild of this repository's map sends five helpers through every file, about 1.8 million tokens, even when a handful of files changed, and `/tk:document` asks for one every 10 commits. On the same 10 commits, a refresh read about 237,000 tokens with one helper, and a replay of the last ten such windows found nine a refresh could handle with three helpers or fewer. A blind judge compared both maps on the 31 changed files: the refresh was right on 30, the full rebuild on 26. The one file the refresh got wrong kept an old, incomplete sentence because the helper did not correct it; it is right again after the next `/tk:index full`.

## v8.0.4 - No Stops on the Way (2026-10-15)

**A patch on top of v8.0.3 (#250).** In default permission mode, four toolkit steps could stop a session for approval on commands the toolkit itself chose. They now run without a prompt, and one fast test run no longer causes a false slowdown line.

### Fixed

- **The host check's fallback no longer asks.** In a project whose git remote names neither GitHub nor GitLab, the toolkit checks which of `gh` and `glab` is installed with `command -v`. Two exact permission rows now cover those two commands and nothing else.
- **The plan-name, branch-name and cycle-marker checks no longer ask.** `/tk:create-plan`, `/tk:explore` and `/tk:document` used `$?` or a pipe into `grep` for them, and default permission mode stops on both. Each check now prints its answer: `ls` for a free plan name, the session script's new `worktree.issueBranch` field for a branch already named for its issue, and `git rev-list --count` for the cycle marker.
- **`/tk:review` saves its scope without a redirect.** The session script takes `--out` and writes the file itself, only under `reports/receipts/` and never through a symlink.
- **One fast test run no longer causes a false "grew" line.** The usual test time now comes down only after two fast passing runs in a row, to the slower of the two.

### Upgrading

- On the plugin: `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, then restart Claude Code, then `/tk:upgrade` in each project. It reports two new permission rows, `Bash(command -v gh)` and `Bash(command -v glab)`, as missing (C-9), and `/tk:setup` adds them. Only a project with no github.com or gitlab.com remote ever runs them.
- Other editors: re-running `setup.sh` or `setup.ps1` merges the two rows into `.claude/settings.local.json`.

### Why

The v8.0.3 release check ran a full cycle in default permission mode and stopped three times on the toolkit's own steps. A short probe found the real causes: the `$?` variable, not the `;` before it, and a `grep` with no permission row. The same probe saw a model misread a silent exit code, so every replaced check now prints its answer instead.

## v8.0.3 - Where the Time Went (2026-10-15)

**A patch on top of v8.0.2 (#248, #249).** A full cycle could take hours with no way to see where the time went, and the loop quietly paid for slow and repeated test runs. The cycle page now shows where it went, and the full test step keeps track of its own cost.

### Added

- **The cycle page shows where the time went.** A new section on the page `/tk:document` keeps: Claude working, tests, helper agents, waiting on you, and away (gaps over 15 minutes), with each one's share. Below them come counts of test and check runs (the full test runs among them), your messages, and quiet stretches over 2.5 minutes (time already inside the rows above), then the full test runs' cost. It reads the session logs of every working copy of the repository, so a cycle that began in the main copy and carried on in a worktree is counted whole, while a worktree running a cycle of its own beside it is left out. It reads them as times and counts only: no message text, command or path leaves them, nothing is stored, and the correction-ledger opt-out turns it off too.
- **The full test step keeps its cost.** Each run's time is saved in `reports/checks/history.jsonl` in the main copy. A passing run that takes over 1.5 times the usual time is flagged once, in the build's summary and on the cycle page, and becomes the new usual. So does a passing run under two thirds of the usual time, so a speed-up does not hide the next slowdown.
- **A test run on unchanged code is skipped.** When every tracked and new file is the same as at the last passing run, uncommitted edits included, `/tk:execute` and `/tk:merge` skip the run with a one-line note and count it as green. The check reads git without locking it. Ignored files and git tags are not part of it; `--no-skip` forces a run.

### Changed

- **A status line before long waits.** The always-on rules ask Claude to say in one line what is coming before anything expected to take over a minute, and to answer every question before moving on. Existing projects get the new rules text through `/tk:upgrade`.
- **`/tk:explore` opens with a short recommendation**, five lines or fewer, then the questions. In vision mode the recommendation is a first direction to react to, not a narrowed scope.

### Upgrading

- On the plugin: `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, then restart Claude Code, then `/tk:upgrade` in each project. No new permission rows and no new upgrade checks.
- `/tk:upgrade` reports your `.claude/rules/toolkit.md` as behind the seed (C-7), because of the new status-line sentence. Its fix merges the seed's text into your copy and keeps everything under your `<!-- Project section:` line.
- Other editors: re-running `setup.sh` or `setup.ps1` replaces `.claude/rules/toolkit.md` whole, after copying the old one into a `.toolkit-backup-<date>-<time>-<n>/` folder in your project. Copy back anything you wrote under its Project section from that backup.
- The test history starts empty in each project: the first full run sets the usual time.

### Why

On 2026-10-14 the full suite had grown from about 80 to 164 seconds in five days with no warning, the loop ran it nine times, four of them avoidable, and finding where three hours went took a one-off read of the session log. A cost nobody sees is a cost nobody fixes.

## v8.0.2 - One Fewer Command (2026-10-14)

**A patch on top of v8.0.1.** `/tk:package-review` is removed: `/tk:ask-gpt` and `/tk:ask-gemini` already do its job. Nothing else changes in how the loop runs.

### Removed

- **`/tk:package-review`.** It bundled a project's code into one markdown file for you to paste into ChatGPT or Gemini by hand. `/tk:ask-gpt` and `/tk:ask-gemini` run that review as a debate for you, so the manual bundle had no job left. The debates' "file is too large" message no longer points at it.

### Upgrading

- On the plugin: `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, then restart Claude Code. The command is gone once you update. No new permission rows and no new upgrade checks.
- Other editors: re-running `setup.sh` or `setup.ps1` removes `.claude/commands/package-review.md`, backed up first into a `.toolkit-backup-<date>-<time>-<n>/` folder; the pre-flight names it before anything changes. A copy you edited is removed the same way, so copy back anything you wrote in it.

### Why

The command predates the debates and had become a second, manual way to do what they do. One fewer command is one fewer thing a new user has to read past.

## v8.0.1 - No False Alarm, Checked at the Source (2026-10-14)

**A patch on top of v8.0.0, which stays the release to read first if you are coming from 7.x.** Issues #243, #238, #235, #245, #244, #237 and #241. After updating, run `/tk:upgrade` in each project. Claude checks a claim at its source before stating it, and says so when one comes from memory. The pre-push tripwire stops blocking on a settings change the branch never made, and it catches the correction ledger's hand-off files by name again. The correction scan also sees a message you type while Claude is still working. A copy-install rerun removes the files the toolkit dropped, and `/tk:upgrade` flags a file of yours too big to paste whole. Cycles in parallel worktrees stop overwriting one review page: each branch gets its own, and the cycle summary stays one shared log.

### Fixed

- **A merge of main no longer blocks the push on main's settings change.** (#243) A branch that merged the default branch carried that branch's commits in its push, so a `.claude/settings.json` change already reviewed on main blocked a branch that never touched the file. The tripwire now counts a settings change only when the file differs between the branch and where it forked from the remote's default branch, and the block shows just that difference: the rows the branch adds. A branch's own change still blocks, and so does every case the check cannot settle: no default branch on the remote, a history with two fork points, or a copy of main older than what the branch merged.
- **The ledger's hand-off files are caught by name again.** (#238) `/document` had been writing its hand-off as `rows.json` and the error-analysis backfill as `backfill.json`, names the tripwire's never-push list does not hold. They are now `correction-rows.json` and `correction-backfill-rows.json`, both on the list and in the gitignore ledger block, so one that lands inside a repo by mistake cannot be pushed.
- **The correction scan sees messages typed while Claude works.** (#235) Claude Code stores a message typed mid-turn as a queued attachment, not as a user message, so `correction-ledger.js --candidates` never offered one, and a mid-turn redirect is often exactly a correction. The scan now reads it like any other message, taking its sender stamp from inside the attachment: a subagent's report or a task notice queued the same way is still dropped, and one with no stamp is still kept. A short reply typed mid-turn still meets the same length gate, unless it answers an interrupt. On this repo's transcripts since 2026-10-01 the scan kept all 94 earlier candidates and added 15, every one a message typed mid-turn.
- **A copy-install rerun removes files the toolkit dropped.** (#245) Re-running `setup.sh` or `setup.ps1` kept `.claude/agents/review-finder.md`, which 8.0.0 removed, so on a copy-install it still answered a dispatch by name that reaches nothing on the plugin. Both installers now read the plugin's own list of dropped files, `scripts/historical-managed-paths.txt`, and remove each `.claude/` file the toolkit no longer ships and no older cleanup handles: today `review-finder.md`, `dev-lead-1.md`, `ui-spec.md` and `output-template.md`. The pre-flight names each path before anything changes, each file is backed up first, only a regular file at that exact path goes, and without the list file nothing is removed.
- **Parallel worktree cycles no longer overwrite one standing page.** (#237) Every working copy published to one review page, and a worktree's render read the page it replaced from its own empty `artifacts/html/`, so it started from nothing and could hide the open findings another cycle left; the fix was copying the newest page in by hand. The review page is now one per branch: `review` on the default branch, `review-<branch>` on any other (with a short hash when the branch name had to be cleaned up, so `feature/x` and `feature-x` stay apart), and the cycle summary stays one shared log. Both are read and written in the main copy's `artifacts/html/` from any worktree, so removing a worktree takes neither with it. `render-html.js --standing --name review [--branch <b>]` prints which page that is, whether it exists, how many findings it holds open and its link: the review prompts use it to decide whether to render, and `/tk:merge` uses it to end a landed branch's line with its open count when any remain. Inside a git submodule, the index and the standing pages now live in the submodule's own folder instead of a hidden folder every submodule shared.

### Added

- **Claude checks a claim at its source before stating it.** (#241) A correction that kept coming back across projects: Claude answered from what it remembered when the real source was one step away, such as a menu path it never checked, a fact about your setup it assumed, a link it never opened, a rule's reach it recalled, or an outcome it reasoned about instead of running. The always-on Self-Service paragraph of `.claude/rules/toolkit.md` gains one sentence: a claim with a checkable source (a link, a file, a command, a version, earlier work) is checked there before it is stated, and one that cannot be checked says it comes from memory. The manual's Self-Service section names the five shapes, `/tk:explore` reads the issue, earlier plans, the code a change touches and `LESSONS.md` before it asks you anything, and `/tk:execute` checks that a step it asks you to take in your own setup exists there before giving it. The rules file grows by 33 words, which every project reads on every turn.
- **`/tk:upgrade` flags a file of yours too big to paste whole (C-19).** (#244) The stages paste six of your files from `.claude/toolkit/` whole, and Claude Code cuts any pasted output over about 30,000 bytes to a 2 KB preview without saying so. C-19 runs on every upgrade, reads which files are pasted from the plugin's own commands and skills, and reports each one over 28,500 bytes, the margin the toolkit holds its own pasted files to. It measures size only and never reads the text. Its fix shortens the file without dropping a rule, through the normal upgrade loop; the rerun checks the size, so read the shortened file once yourself.

### Upgrading

- `/tk:upgrade` runs C-19 on every upgrade. A project whose pasted files are all at or under 28,500 bytes sees nothing.
- `/tk:upgrade` reports your `.claude/rules/toolkit.md` as behind the seed (C-7), because of the new Self-Service sentence. Its fix merges the seed's text into your copy and keeps everything under your `<!-- Project section:` line.
- Other editors: re-running `setup.sh` or `setup.ps1` replaces `.claude/rules/toolkit.md` whole, after copying the old one into a `.toolkit-backup-<date>-<time>-<n>/` folder in your project. Copy back anything you wrote under its Project section from that backup.
- Other editors: re-run `setup.sh` or `setup.ps1`. The pre-flight lists each dropped file it will remove, `review-finder.md` among them, and backs each one up, so the 8.0.0 advice to delete `review-finder.md` by hand no longer applies.
- Nothing to run for the per-branch review pages. Your default branch keeps its existing page and link; the first review on any other branch publishes a new private page named after it.

### Why

Every false block makes "push anyway" more automatic for the real one, and a downstream project overrode two in one day, on two branches, for one change already on main. The tripwire's never-push check already treated published history as no news; the settings check now does the same, comparing content rather than which commits are on main, because the merge commit itself shows main's change.

A message typed while Claude is still working is often the moment you saw it heading the wrong way, and the ledger never counted one. In the #228/#230 cycle the scan found nothing at all, because that cycle's one correction was typed mid-turn.

A copy-install and the plugin should behave the same for the same command, and a leftover agent made them differ: the 8.0.0 notes had to ask copy-install users to delete it by hand. Reading the plugin's own list means the next file the toolkit drops leaves both installs the same way, with no installer edit.

A file cut to its first 2 KB still runs, so nothing fails: the stage just skips a gate or an always-ask rule near the end. The loop rules themselves were over the limit from 7.6.3 to 8.0.0 and nothing noticed. C-19 holds your pasted files to the guard the toolkit already holds its own to.

Each of those from-memory answers had its source within reach, and you had to point at it. Checking first costs one read or one command; a confident wrong answer costs a round trip and some trust. The cycle that added the rule tripped it twice: its plan said the seed history would carry the new sentence downstream and that a copy-install rerun keeps your Project section, and reading the upgrade audit and the installer showed both were wrong.

One shared review page cannot hold two branches safely: a review marks an open finding fixed when it looked at that file and did not find it again, and a sibling branch's copy of the file never had the other branch's change. Splitting the page by branch keeps each one honest, while the cycle log, which records past events rather than open findings, stays shared. Following the index to the newest page's file, the issue's first idea, would have pointed into worktree folders that are deleted when their cycle ends, so both pages now live where the index already did.

## v8.0.0 - Two Removals, Rules That Fit (2026-10-13)

**A major release on top of v7.6.5, which stays additive on v7.0.0 and v6.0.0 (#228 to #232, and the harness research).** Two removals promised in 7.0 land: the generic `review-finder` agent and prose receipt expectations. Reviews and upgrades since 7.6.3 read loop rules truncated at Claude Code's paste limit, and splitting the rules file fixes that. After updating, run `/tk:upgrade` in each project. Also new: `/tk:merge` lands worktree PRs checked for lost work, every plan step proves itself before and after (M17), the correction ledger turns its counts into fixes, upgrade receipts run through the checks runner, and the startup output fits what Claude Code shows.

### Removed

- **The `review-finder` agent.** It was deprecated in 7.0 in favor of the per-kind finders (`review-code-finder`, `review-ux-finder` and the rest). `/tk:setup` still removes an old copy when it moves a copy-install onto the plugin, and `/tk:upgrade`'s C-2 now runs on every upgrade, so a project whose own command still dispatches `review-finder` hears that the dispatch reaches nothing.
- **Prose receipt expectations.** A receipt's `expect` must be an object with exactly one of `exit`, `match`, `noMatch` or `lines`. A plain sentence is now refused like any malformed expect: the check still runs and saves its output, but it proves nothing, so a review finding reads as untested and a `.claude/toolkit/checks.json` entry turns the test step red.

### Added

- **`/tk:merge` lands worktree PRs, checked for lost work.** (#232) `/tk:merge 241 242` lands PR #241 and then PR #242, one at a time. For each it brings the branch up to date with main, fixes the conflicts, and lands it only when four checks pass: your tests; nothing other work added after the branch's cut is removed (rule 1); every line the PR added makes it in (rule 2); and no decision of the PR contradicts one that landed after its cut (rule 3). The first problem stops that PR and tells you in plain English what would be lost, who wrote it, and what you can do. It is human-triggered and never chained into, and a landing on the host always asks first.
- **A fresh reviewer judges the decisions.** (#232) The new `decision-checker` agent reads one file, this PR's decisions beside those of every landing since its cut, and names each pair that cannot both hold, even across files. `merge-check.js` builds that file, so the reviewer never sees the conflict fix or the line checks.
- **The cut point is recorded.** (#232) `/tk:worktree`, and the branch renames in `/tk:explore`, `/tk:create-plan` and `/tk:document`, record the commit each branch was cut from. Git's merge-base cannot stand in for it: once a branch is updated from main, the merge-base moves past every line the branch never saw.
- **PRs carry their decisions, changelog block and cut.** (#232) `/tk:document` writes `## Decisions`, `## Changelog` and a `Cut from:` line into the PR body, and the landing commit repeats them, so they outlive a squash and a deleted worktree. PRs opened before this update still land: their cut comes from git's branch log, and their decisions from the PR text and changes.
- **Landings made another way are checked on the next run.** (#232) Each `/tk:merge` run first checks every landing since its last run: a merge commit fully, and a squash for removed work when its PR carries a `Cut from:` line. A rebase made with the host's button, and a squash made with GitLab's button, are not checked.
- **The lessons files keep both sides on a merge (C-18).** (#232) `/tk:upgrade` offers two `.gitattributes` lines, `LESSONS.md merge=union` and `LESSONS-detail.md merge=union`, so two branches that each add a lesson no longer conflict there, and `/tk:merge` merges a lesson written twice. `CHANGELOG.md` gets no such line on purpose: its block goes back in by rule instead.
- **Check lines in every plan.** (#231) `/tk:create-plan` writes lines under each step: a target that must fail before the work and pass after it, a guard on anything the step could break, or `Check: no target - <reason>`. The plan critic also asks whether each stated failure would really show. The kinds of check (example, user flow, must-never, old vs new, and must and must-not lines for text edits) are in the manual's new "Kinds of check" section.
- **`/tk:execute` builds check-first.** (#231) For each step it writes the target first, runs the before check, does the work, runs the after check, and commits when it passes. The full test suite runs at parallel checkpoints and at the plan's Verify step rather than after every step. A plan written before this release has no check lines and runs the way it always did.
- **Plan mode in the checks runner.** (#231) `run-checks.js --plan <file>` takes `--lint`, `--step N --phase before|after`, or `--tally`. Records land in `reports/checks/<plan>/step-<N>/<phase>/`, and the tally gives each step a status: proved, unproved, noTarget, missing or problem. A before run also fails a target whose output already meets its after expect, because a pass after the work would then prove nothing.
- **Slow and flaky flags.** (#231) Every check reports its run time, and one that took over half its time limit is flagged `slow`. With `--rerun-failures`, a check that fails and then passes is flagged `flaky` and still counts as a fail, with its first run kept under `first-run/`. A slow check that passed, an older check that flakes, or a guard already broken before the work becomes a `[check]` line for `/tk:review` instead of stopping the build; a check that runs out of time is a plain fail.
- **`/tk:review` reads the plan's check records.** (#231) It seeds a finding for each `[check]` line and for each step whose checks are missing, would not run, or did not prove it. Those step findings come to you rather than the fix loop, because a step cannot be proved after its work. A logic bug a test can show is fixed check-first: the failing test is written before the fix and kept in your tests.
- **A month view in `/tk:error-analysis`.** (#231) The ledger rollup counts each group and each kind by month, counts only, so you can see whether a kind of correction falls after a change meant to prevent it.
- **Rows keep what you asked and how you would have put it.** (#229) A ledger row now also holds what you had asked and, when you wrote one, your own rewrite of what you wanted (capped at 1,200 characters). Like the other private fields, these stay on your machine: never summarized, published or sent to another model.
- **Each category gets a home.** (#229) A category seen in one repo belongs in that project's own files. One seen in several repos belongs in `~/.claude/CLAUDE.md`, unless most of its rows came up during the toolkit's own stages; then it belongs in the toolkit.
- **A fix loop that reads evidence only where it came from.** (#229) Acting on a category reads its rows from inside the repo they came from, drafts the fix for its home, and waits for your approval. A global or toolkit fix is written in generic words, and a toolkit fix leaves its repo only as a generic note you approve, filed as a toolkit issue.
- **Before-and-after rates.** (#229) Once a fix lands you record it, and later rankings show the category's rate per `/tk:document` cycle before and after. A change counts as real only once each side has at least five cycles.
- **Older rows can be filled in.** (#229) On request, rows recorded before the new fields existed get them from transcripts still on disk, without adding any row. Rows from a worktree count with its main repository.

### Changed

- **The startup output fits what Claude Code shows.** (harness research) Claude Code replaces a command output over about 30 KB with a short preview, and `session-init.js` printed about 42 KB in this repository, so a command reading it lost the lessons, the plan list and the model settings. The output is now held under 16,000 characters wherever trimming can do it: a `LESSONS.md` over 8 KB comes back as a handle (its size and a note to read the file), a map overview over 8 KB is cut at a line end (`map.overviewCut`), and only the newest 10 plans are listed in full. When the total is still over, the object shrinks in a fixed order: lessons to a handle, then the overview, then the name-only plan entries, which move to `plansOmitted`. The newest 10 plans, the models and the worktree are never trimmed. Every mode leads with the fields a command acts on, so `--scope` puts `scopeLine` and the baseline in its first 2 KB.
- **Commands read what the startup output leaves out.** (harness research) `/explore`, `/create-plan`, `/execute` and `/pair-debug` read `LESSONS.md` directly when the JSON carries a handle instead of the content, `/create-plan` reads the trimmed plan list, and `/review` reads its saved scope back with `head -c 2000` instead of `cat`.
- **Skeptics get shards a script wrote.** (harness research) `merge-findings.js --shards` writes each M2 tier-2 shard and the tier-3 ballot from the finder lines and the saved receipt outputs, byte for byte, so a skeptic's whole prompt is one line naming its tier and its shard file. `--verdicts` checks each return against its IDs and the closed verdict set and tallies the tier-3 vote; a line that opens with an ID but carries prose decides nothing. A merged finding with one source whose check was refused is still sharded, with that source marked untested; a finding with no saved output at all still stops the run.
- **A finding's citation is checked.** (harness research) After the merge, `merge-findings.js` warns on stderr when a finding cites a missing or deleted file or a line past the end; `--rev` and `--base` check a saved review at the commit it covered. Warnings only: stdout and the exit code are unchanged.
- **Model-routing guardrail 3 holds the build fixed.** (harness research) The A/B receipt a new model pin needs now runs both arms on the same build and the same Claude Code version, as well as the same session model.

### Fixed

- **The loop rules arrive whole.** Claude Code swaps any pasted output over about 30,000 bytes for a 2 KB preview, and `hitl-loop.md` had been over that since 7.6.3, so `/tk:review`, the review skills and `/tk:upgrade` read only the start of the loop rules. Rules M9 to M17 move unchanged into `hitl-stages.md`, pasted beside `hitl-loop.md` everywhere, and every citation points at the file that holds the rule. `/tk:upgrade` reads `conventions.md` instead of pasting it, and a test fails any pasted file over 28,500 bytes.
- **`/tk:upgrade` findings survive the new rule.** Every receipt the upgrade audit writes now expects exit 0, which each check gives only while its finding stands, and keeps its sentence in a `shows` field for the reader. The locally-edited-script receipt (C-6) now exits 0 only while your backup copy still differs from the installed hash. The upgrade steps tell the runner to write a `match` expect for the findings it judges by hand.
- **Docs follow.** The seeded `.claude/toolkit/README.md` no longer promises that a prose expect is judged, and the install manual lists `merge-check.js` in its script lists, as setup copies it.
- **`/tk:upgrade` receipts run through the checks runner.** (#228, #230) A default run of `upgrade-audit.js` writes each finding's receipt as a call-back the runner already allows: `node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/upgrade-audit.js --receipt <id> --release <version>`, plus the run's `--from` when it had one. The ID is the first 16 hex characters of the SHA-256 of the finding's key, so no file name or line from your project reaches the command. The call-back reruns the detection and runs that one finding's own check, so the runner saves exactly what the check prints. Before, the runner refused nearly every check the audit wrote (awk programs, brace groups, `node -e`, environment assignments), so the audit's first tier killed every script finding as RECEIPT FAILED. On five local installs, 24 of 24 receipts were refused before and none after, and every saved output matched the finding's own check byte for byte.
- **A moved plugin link stops the upgrade instead of letting another release vouch.** (#228, #230) The stable link moves when a session starts. When it does not lead to the running audit, the audit still prints its findings, writes each receipt as the finding's own check, and ends with one stderr line and exit 1: start a new session, and if it stops the same way there, report the line as a toolkit issue. A call-back that reaches a release other than the one that wrote it runs nothing and says `upgrade-audit: not run:` (exit 3); a release from before call-backs answers `unknown argument --receipt`. The upgrade skill's rule 5 says neither output is a kill: relay the line and stop.
- **The correction scan skips messages Claude Code stamps as machine-sent.** (#228, #230) `correction-ledger.js --candidates` drops subagent reports, background task notices, a skill's text as it loads, compaction summaries and other harness notes, by the sender stamps Claude Code writes on each transcript entry. The list is closed and fails open: an entry with no stamp, or a stamp the scan does not know, stays a candidate. Across this machine's transcripts since 2026-10-01, the 219 machine-stamped candidates of 537 are gone, nothing else was dropped, and one person's reply to an interrupt, which a machine note used to take, is now paired with it.

### For maintainers

- `scripts/quality-check.js` gains `--role skeptic`, which replays one review's audit dispatch in a scratch project holding that range's own git history and the plans its findings cite, and `--role fix`, which runs `/review` with its fix loop and judges the final tree with a "gone" and a "works" oracle per planted bug, so a fix that deletes the feature reads as broken, not fixed. The scorer calls a comparison CONFOUNDED when the build and the arm both moved, sorts each lost planted bug into refused, refuted or failed, and leaves a refused check out of the count as harness-lost, in the baseline runs as well as the candidate runs.
- `scripts/release-check.js` prints one info line naming the newest valid measured fixture run, its build and Claude Code version, and the review-path files changed since. It never fails the gate and is silent without the measurement ledger.

### Upgrading

- Update the plugin (`claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`), restart Claude Code, then run `/tk:upgrade` in each project. The restart matters: the stable plugin link moves at session start, and an upgrade run in the session that took the update stops on the stale link (#228).
- `/tk:upgrade` reports any of your own commands that still dispatch `review-finder` (C-2, now on every upgrade), offers the `.gitattributes` lines that merge the lessons files with git's union driver (C-18), offers the two new `.gitignore` lines for the ledger's private files, and offers the rules file's one changed line, which names both rules files.
- A `.claude/toolkit/checks.json` entry with a sentence as its `expect` must become an object, for example `{"exit": 0}` for a test command.
- Eight new permission rows for `/tk:merge`: four allow rows for `merge-check.js` (at the plugin cache path and the stable `current` path, each with and without arguments), `Bash(git merge *)` and `Bash(glab mr view *)`, and two ask rows, `Bash(gh pr merge *)` and `Bash(glab mr merge *)`, because a merge on the host leaves the machine. C-9 reports the rows a project lacks, and re-running `/tk:setup` merges them. `/tk:review` now reads its saved scope with `head -c`, which no seeded row names, so a default-mode session may ask once.
- Other editors: re-run `setup.sh` or `setup.ps1` to copy `merge-check.js`, the `decision-checker` agent, `hitl-stages.md`, the updated scripts and the new permission rows. A copy-install keeps its old `.claude/agents/review-finder.md`: delete it by hand once none of your own commands dispatch it.

### Why

**The removals and the split.** 7.0 promised both removals for 8.0, and keeping a prose expect meant keeping a model judgment inside a step that is meant to be decided by machine. The paste limit was found while landing this release's PRs: the rules file had grown past it two releases earlier, and nothing failed loudly, because a truncated paste still looks like a file.

**Land without losing work (#232).** Issue #232 asked what happens when four worktrees are cut from main, two land, two more are cut, and then the first batch's other two land. Replayed in scratch repositories, one whole-file "keep mine" conflict fix dropped 9 lines of two earlier landings, including changes that never conflicted, and git reported nothing. The checks key on the recorded cut point because it is the one fact that does not move when a branch is updated. Rule 3 exists because two PRs can each be right alone and contradict once both land: in the live dry run it stopped two landings that both line checks passed.

**Check first (#231).** A step used to be called done when the whole test suite passed, and new tests were written after the code, so a check could pass whether or not the work did anything. Writing each step's failing check first, for a stated reason, and keeping its before and after records lets the build and the review prove each step instead of trusting a summary of it.

**The ledger loop (#229).** The first coding of the ledger showed which kinds of correction repeat, but the count stopped there: no step turned it into a change, and no number showed whether a change worked. Reading a category's private text only from inside its own repo keeps one project's words out of another's fix.

**Receipts that call back (#228, #230).** The 7.6.3 runner made every receipt pass a guard that refuses programs, and the audit's receipts were programs, so the upgrade's audit could prove nothing; moving each check behind the audit itself keeps the runner strict. The scan guessed who wrote a message from its text, while Claude Code already records the sender on every entry, so the scan now reads that.

**The harness research.** The startup size was a live defect the research found on the way, and it grows with `LESSONS.md`, so every install with a long lesson index was losing its startup fields. Script-written shards remove the one step where the model retyped what a skeptic judges; M2's own rule is that a reviewer can only judge the bytes it is given. The citation check warns rather than drops because a wrong line number does not make a finding wrong: in the replay, real findings also cited a line past the end.

---

## v7.6.5 - Name the Command (2026-10-10)

**A patch on top of v7.6.4, which stays additive on v7.0.0 and v6.0.0.** Issue #226, merged as PR #227. The four spots the #221 triage left for a later cycle now name their command and its pass signal (M16), and the work turned up a worktree check that misread a subfolder of the main copy.

### Fixed

- **Worktree detection reads a subfolder correctly.** From a subfolder of the main copy, git prints `--git-dir` as a full path and `--git-common-dir` as a relative one (`../../.git`), so every check that compared the two raw strings called the main copy a worktree. `session-init.js` now resolves both paths before comparing, so `/explore` and `/create-plan` no longer risk renaming your branch to `worktree-<N>-...`. The prompt checks in `/worktree` (which refused to run there), `/document` (which could start its worktree cleanup) and the fallbacks in `/explore` and `/create-plan` run `git rev-parse --path-format=absolute --git-dir --git-common-dir` and compare its last two lines. Git older than 2.31 prints the flag back as an extra first line; on that Git, a run from a subfolder can still misread, as it did before.
- **`/index` reads which chunks not to auto-retry.** `generate-index.js` prints `overflowChunkIds`, the chunks over the per-chunk target, and the no-auto-retry exception reads that list instead of asking the model to compare two numbers.
- **`/package-review` names its compare command.** "Changed Files" lists files with `git status --porcelain` and `git diff --name-status main...HEAD`, says that no output means nothing changed, and falls back to the status list when the repo has no `main` branch.
- **Host detection and the `/worktree` checks cite M16** and state their pass signals: an exit code, or two lines that match or differ.

### Upgrading

- Update the plugin (`claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`), restart Claude Code, then run `/tk:upgrade` in each project. No new permission rows: the commands named here are covered by the existing `git rev-parse`, `git status` and `git diff` rows.
- Other editors: re-run `setup.sh` or `setup.ps1` to copy the updated `session-init.js` and `generate-index.js`.

### Why

#221 made "run before you reason" a rule and named the command at 46 of its 50 triage spots; #226 tracked the last four so they would not slip. Testing the new worktree pass signal from a subfolder showed the old comparison was wrong there, in the startup script and in four prompts, so the fix went wherever the comparison lived.

---

## v7.6.4 - Execute What You Judged (2026-10-10)

**A patch on top of v7.6.3, which stays additive on v7.0.0 and v6.0.0.** Found by a full pre-release review of the v7.6.3 range: five lenses, a three-vote audit on the Block, and four adversarial rounds on the fix. The loop runs as before. Four #221 triage spots that never got a step are tracked in #226.

### Fixed

- **The checks runner executes the words its guard judged, never the raw line.** `run-checks.js` judged the tokenizer's words and then ran the check text as written through bash, so anything bash expands after the guard reached a file the read fence never saw: a dollar-quoted path, the `${CLAUDE_PLUGIN_ROOT}` literal while the variable is unset, a home spelling inside a word, an unquoted wildcard, a path behind `--flag=`. Three independent voters reproduced it from a scratch folder. The command is now rebuilt from the judged tokens, every word single-quoted, with the recorded operators and the five harmless redirection forms, and that line is what bash runs. node's script path is the one word the runner expands itself: the plugin root from its own environment (the check is refused when the variable is unset), the home folder for the stable path. An unquoted wildcard, a dollar before a quote and a home variable inside a word are refused with a reason that says so. Two adversarial rounds of three skeptics each followed the fix, every skeptic working in a scratch project with a canary file outside it. Round one got past the first fix twice: a symlinked folder followed by a parent step, which the fence resolved lexically while the kernel follows the link first (reads now resolve one existing prefix at a time, and a parent step that climbs above the root is refused even when the target is missing), and sort's `--compress-program` and `-T` flags, which run a program or write temp files (refused, with GNU's unambiguous long-option prefixes and attached short-flag values covered too). Round two found the third family, the next bullet.
- **A reader that follows the links it discovers while walking is refused.** `grep -R`, `rg --follow`, `find -L` and `diff -r` open whatever a symlink inside the project points at, which the read fence cannot judge, so each is refused with a reason that names the plain form to use instead (`grep -r` follows only the links a check names). The second adversarial round found this after the one follow-up generation the loop allows (M5); a third round, on the owner's call, closed it with fixtures and refused two neighbours the fence cannot judge either: `diff` on a folder operand, which walks the folder itself, and the list-fed openers (`sort`, `wc`, `file` and `find` with `--files0-from`), which open every file a list names. A final round of two skeptics found no bypass.
- **A pipeline fails when an early stage fails.** bash runs with pipefail, so `grep` over a missing file piped to `head` no longer passes a must-not-match or line-count check; a stage ended by SIGPIPE because a later stage closed early still counts as a clean run.
- **A quoted pattern that looks like a home path is allowed.** `grep -n "~/.claude/plugins/data" docs/INSTALL.md` used to be refused as a home-relative read. A quoted tilde is literal text, and grep's pattern slot is exempt from the path fence while its file arguments and `-f` values are still judged.
- **Seven more test wrappers** are accepted in their narrow forms: `yarn test`, `pnpm test`, `bun test`, `uv run pytest`, `poetry run pytest`, `bundle exec rspec` and `dotnet test`.
- **A cut bottom line is marked.** A review page headline over 25 words now ends in three dots instead of reading as a complete sentence.
- **The manual and the seed README say what a check may start with**, that redirects, substitutions, unquoted wildcards and outside paths are refused, and the id rules: letters, digits, dot, underscore and hyphen, starting with a letter or digit, unique, at most 81 characters, and one bad id stops the whole file before any check runs.
- **A browser capture is copied under `reports/receipts/<run-stamp>/` before its receipt is written.** The browser worker saves screenshots to the temp folder on purpose (#194) and the runner's read fence refuses that folder, so a receipt on the capture itself was always refused; the orchestrator now copies the capture first and the check reads the copy.
- **A refused check is reported as refused, not as a disproven claim.** The Audited out line and the page's audit verdict carry the runner's reason (`RECEIPT FAILED (refused: ...)`), so a reader can tell a checks-file problem from a code problem.
- **Prose receipt expectations have a removal release.** The dispatch contract says a prose `expect` is accepted until v8.0.0, so finders write the object form now.
- **The deps-finder Haiku record reads unsettled, not revoked.** The run-2 kill rested on a false premise (the fix release the finding named exists, per the finder's own npm output), so under the harness rule the verdict is RERUN: the finder stays on Opus, the entry stays listed, and a new A/B decides the pin.

535 checks in `scripts/test-run-checks.js`, every hostile fixture with a canary.

### Upgrading

- Update the plugin (`claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`), restart Claude Code, then run `/tk:upgrade` in each project. No new permission rows.
- Other editors: re-run `setup.sh` or `setup.ps1` to copy the new `run-checks.js`.
- A receipt or a `checks.json` entry that used an unquoted wildcard, an attached pattern flag such as `-e.`, sort's compress-program flag, a flag that follows links while walking (`grep -R`, `rg --follow`, `find -L`, `diff -r`), `diff` on a folder, or a `--files0-from` list is refused now; quote the pattern, name the files, or use the plain recursive form (`grep -r`).

### Why

The runner's header, the changelog and the plan all said reads were confined to the project root, and every hostile fixture the plan critic had named was refused. The fixtures modelled what the author imagined; the defect was structural, the guard judged one text and bash ran another. The fix makes the executor consume the guard's output, and the adversarial rounds, with a canary outside a scratch project, are what found the families the fixtures had not modelled.

---

## v7.6.3 - Run Before You Reason (2026-10-09)

**A patch on top of v7.6.2, which stays additive on v7.0.0 and v6.0.0.** Issue #221, merged as PR #225. The loop runs as before, with one rule added under it: when a command can settle a question, the stage runs the command and reads the result, and reasons only about what no command can answer. The question that opened the issue, whether deterministic chores should go to a Haiku sub-agent, was answered by measurement, and the answer was no.

### Added

- **Rule M16, run before you reason** (`.claude/skills/shared/hitl-loop.md`; rationale and measurements in `docs/HITL-MAP.md`). A stage names the command and its pass signal (an exit code, a pattern the output must or must not contain, or a line count), runs it from the project root, and reads the result. About forty prompt spots that said "check" or "verify" now name their command. A check leaves the main session for a sub-agent only when its output is large and irregular and a judge or a human reads the answer afterward; a single command never earns a hand-off.
- **`run-checks.js`, the guarded checks runner** (`.claude/scripts/run-checks.js`, shipped by both installers and listed in the permissions table). `node .claude/scripts/run-checks.js --checks <file.json> --out <dir>` runs a JSON list of `{"id", "check", "expect"}` from the project root and decides each one by machine. `expect` is an object with exactly one of `exit` (the exit code), `match` (a regex the saved output must contain), `noMatch` (one it must not) or `lines` (`{"min", "max"}` on non-empty output lines); a prose string hands the verdict back to the stage as `model`. Every output is saved as `<out>/<id>.txt`, ending in `exit N`, the shape the review page's receipt slot reads; `<out>` must sit under `reports/` or the system temp folder. The runner is an executor with a guard, not a shell: a check runs only when every segment starts with a read-only command on its allow-list and passes that command's own rule. Command substitution, redirects, subshells, background jobs, environment assignments, acting flags (`sed -i`, `find -exec`, `git branch <name>`) and reads outside the project root (home-relative paths, parent paths, symlinks that leave the project, `$VAR` expansions) are refused before anything runs, with verdict `error` and the reason on stderr. `noMatch` and `lines` pass only when the command ran cleanly, so a misspelled path never confirms an absence. 225 checks in `scripts/test-run-checks.js`, every hostile fixture carrying a canary.
- **Review receipts run through the runner** (M2 tier 1). A finder writes each receipt as a `check` and an `expect` object; the orchestrator saves them as a checks file as each specialist returns, runs the file, and the saved output is the receipt the report and the standing page show. A check the runner refuses, or whose expectation fails, is RECEIPT FAILED and the finding goes to Audited out. The plan's seeded must-check items take the same shape, and M3 re-checks every mechanical fix through the same runner (`<lens>-<n>-recheck` rows with the flipped expectation); judgment fixes still go to the fix-verifier.
- **The `/execute` test step, and `checks.json`.** A step is green only when the project's tests pass. By default that is `npm test` or `pytest`, run through the runner so the log is saved without a redirect and a failure is read from the failing row's saved file, never whole; npm's stock placeholder script (`no test specified`) counts as no tests. When `.claude/toolkit/checks.json` exists it is the whole test step: the stage runs exactly its checks, so list your test command in it, and a failed or refused check turns the step red. It is the seventh project-owned seam ([EXTENDING.md](docs/EXTENDING.md)).
- **Convention C-17, a check step names its command** (suggest). `/tk:upgrade` reports a list line in your own commands and skills that opens with verify, check, confirm, ensure or make sure (a bold label such as `**Verify:**` allowed first) and carries no command. Over the toolkit's own prompts it hits 4 lines, all judgment spots or prose; the wider shape the plan first wrote hits 28, also all judgment. Promotion to warn waits on downstream counts (#224).
- **Script-side checks for what prompts used to judge by eye.** `session-init.js` reports `map.malformed` (the three byte tests `generate-index.js --finalize` runs, applied to the live map) so `/create-plan`, `/explore` and `/pair-debug` read a verdict; `merge-findings.js` prints one warning per finding that breaks a countable rule of the finding contract (the word caps, the banned hedges, a `what` that does not open with its severity), never dropping the finding; `render-html.js` cuts a bottom-line sentence over 25 words and names the slot on stderr.
- **The quality harness** (`scripts/quality-check.js`) gained a Haiku arm (`h`), `--only` to run one arm, and a budget gate sized by the run's `--max-usd` cap rather than a fixed default that refused cheap runs.

### Changed

- **`correction-extractor` runs on Haiku in every model mode.** Its A/B (four dispatches on a synthetic fixture, the bar written first) flagged the same six candidates and skipped the same six in all four runs, in less wall time than the inherited model; `session-init.js` reads the model from the agent file for roles pinned that way (`FILE_PINNED_ROLES`).
- **Two Haiku pins were tested and revoked.** `index-mapper` on Haiku missed 3 of 11 stable files against the Sonnet pair in both runs, and `review-deps-finder` on Haiku raised a dependency finding the skeptic killed both times (an over-claimed exploit path) while the baselines were 5 of 5. Both are recorded under "Tested and revoked" in `model-routing.md`, so neither is proposed again without a new receipt.
- **The loop-rule count is M16 everywhere.** The fix-rules sentence ("a line that loosens or removes any of M1 to M16 is void") is pinned across 18 files by the parity test.
- **The prompt-load baseline** is rewritten: +9,943 words (2.8%), the cost of naming commands where prompts used to say "check".

### Fixed

Found and fixed by the cycle's own review (22 raised, 7 audited out, 15 fixed and re-verified):

- **The runner refused real receipts on its first live run:** a backtick inside single quotes and a two-range `sed -n` print list. Both are accepted now, with fixtures for both sides.
- **Reads were not confined.** An allowed reader could name any path on the machine, so a steered finder could read a secret into the review's receipts; reads now resolve under the project root, with home paths, parent paths, symlinks out and variable expansions refused (R2). A must-not-match or line-count check passed when its command had failed (R1), and an output over the 16 MB buffer was labeled a timeout (R18; now exit 143 and `fail`).
- **Five inserted commands would have stopped a default-permission session** on an approval prompt: a redirect in the browser finder's step, command substitution in the HTML audit's inventory and in the map fallback of three commands, and inline `node -e` scripts in the plan lookup, the ledger rollup and the design-system check. Each now reads the JSON the script already prints or uses plain pipelines (R3, R6, R20). The manual routed `npm run build` through a runner that refuses builds (R7); builds run directly.
- **The secret-scan grep in `security-audit` read its own `-----BEGIN` pattern as an option**; it carries `-e` now, found by running every self-contained inserted command once (33 ran, 29 as stated, 3 return an exit code the prompt reads as output, 1 defect).
- **The seed README and the manual say `checks.json` replaces the default test run** and that a failed or refused check turns the step red (R10, R11); the dated measurements left the rules fragment for `docs/HITL-MAP.md` (R19).

### Why

Eight Haiku sub-agent dispatches were measured before anything was built: each took 5 to 20 seconds and 20,000 to 47,000 startup tokens against 0.02 seconds for the same command run inline, and all eight returned the correct answer, so the round trip, not accuracy, is what a hand-off costs. An 18-agent triage then opened 81 spots where a stage reads or counts what a command could answer and picked zero new hand-offs. The real gap was not who runs the check but that forty prompts said "check" without naming one. The runner exists because each receipt used to be its own tool call through the permission system; a script with a seeded allow row would run every finder-written command unprompted, so it had to be a guarded executor, and the review's first finding against it (reads were not confined) is the shape of risk that guard is for.

### Upgrading

- Update the plugin (`claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`), restart Claude Code, then run `/tk:upgrade` in each project. Its permission-row check (C-9) reports the four `run-checks.js` allow rows the seed now carries (at the plugin cache path and the stable `current` path, each with and without arguments), and a rerun of `/tk:setup` merges them; C-17 then reports any check step of your own that names no command, at suggest, never auto-fixed.
- Optional: add `.claude/toolkit/checks.json` to replace the default test run with your own checks; its shape is in [EXTENDING.md](docs/EXTENDING.md). List your test command in it, or it never runs.
- Other editors: re-run `setup.sh` or `setup.ps1` to install `run-checks.js` and the changed scripts. The installer's permission merge now adds `Bash(node .claude/scripts/run-checks.js)` and its ` *` form, and the same pair for `merge-findings.js`, which v7.6.0 copied without a row.
- A project command that writes findings by hand gives each receipt an `expect` object (`{"exit": N}`, `{"match": "regex"}`, `{"noMatch": "regex"}` or `{"lines": {"min", "max"}}`), the form `merge-findings.js` and the runner read.

---

## v7.6.2 - Only What Was Reviewed (2026-10-09)

**A patch on top of v7.6.1, which stays additive on v7.0.0 and v6.0.0.** Two fixes found on downstream 7.6.0 runs, plus one path fix found along the way. The loop runs as before.

### Fixed

- **The standing review page resolves only what a run reviewed** (#219). The page reported an old finding resolved whenever its lens ran again, whatever the run reviewed, so a review of one file could close findings on files it never read. A review payload now carries `reviewedFiles`, the paths the run reviewed, and an old finding from a lens that ran is resolved only when its file is in that list. A finding on a file the run did not review, or one with no file, is carried forward and marked `carried`, the same way a finding from a lens that did not run already was. `/tk:review` sends `reviewedFiles` from its saved scope (the range plus staged, unstaged and untracked files) and leaves it out on `/tk:review full`, and the shared payload rules (`html-render-review.md`) document the key for the direct-run review skills too. The seeded must-check findings (`plan-critic`, `design-critic`, `interaction-pass`) now count as the `plan` lens, so they can resolve; other hyphenated tokens still match whole, so a `security` run never resolves a `security-audit` finding.
- **An interrupt points at the message typed after it** (#220). The correction ledger's pre-filter (`correction-ledger.js --candidates`) no longer emits the bare "[Request interrupted by user]" line as a candidate. The next message typed after it is one, even when short, tagged `after_interrupt: true` and paired with the turn that was cut off. When a session ends at the interrupt, the follow-up is the opening message of a session that starts within ten minutes; only a session's opening entry can answer, so a message in a session running side by side is never claimed. A slash command right after an interrupt counts the interrupt as having no follow-up, since the scan cannot read a command's arguments. Those are counted in a new `interruptsWithoutFollowUp` field, and `/tk:document` says one line when it is above zero.
- **`--no-abs` strips a nested worktree's root.** A page rendered from `.claude/worktrees/<name>` kept that folder as a path prefix once published; the renderer now strips the worktree's own root as well as the main checkout's, the longer one first.

### Notes

- A payload that sets `lenses` without `reviewedFiles` resolves by lens alone, as before, and says so on stderr on every such run.
- Known, not fixed here: a standing page rendered in a fresh worktree has no predecessor on disk, so the renderer would publish it without carrying the shared page's open findings. Until it reads the predecessor from the index, copy the main checkout's `artifacts/html/review.html` into the worktree before rendering there.
- `seed/historical-seed-blocks.txt` and `seed/toolkit-lesson-leads.txt` are regenerated through v7.6.1.

### Why

The standing page is where an owner looks to see what is still open, so a finding marked resolved by a run that never read its file is a silent loss: the page looked cleaner than the code was. The ledger defect is the same shape at the capture end: an interrupt is where a person corrects the run, and the pre-filter kept the marker and dropped the correction.

### Upgrading

- Update the plugin (`claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`), restart Claude Code, then run `/tk:upgrade` in each project. No new permission rows.
- A project's own command that renders the standing review page with `lenses` should also pass `reviewedFiles`; without it the page behaves as before and prints a note on stderr.
- `correction-ledger.js --candidates` output gains `after_interrupt` on each candidate and a top-level `interruptsWithoutFollowUp`.
- Other editors: re-run `setup.sh` or `setup.ps1` to replace the changed scripts.

---

## v7.6.1 - The Clause Follows the Rows (2026-10-06)

**A patch on top of v7.6.0, which stays additive on v7.0.0 and v6.0.0.** Three fixes, all found on one downstream `/tk:upgrade` run from 7.5.1 to 7.6.0, and nothing here changes how the loop runs.

### Fixed

- **The missing-ask-rows finding names the harm its rows carry** (#216). `/tk:upgrade`'s C-9 reported every missing ask row with one fixed sentence, "so a force push matches the allow row for git push and runs without asking", even when the only missing row was `Bash(npm install *)`, and the audit's own skeptic refuted a true finding on that sentence. The clause now follows from the rows: when a push-family row is missing (a `git push` form, or the mirror remote), the sentence names a force push or another push that deletes or rewrites remote history; otherwise it says that any allow row matching one of those commands lets it run without asking, which is conditional on purpose, because the seed allows only the bare `npm install`. The key, severity, fix and receipt are unchanged, and every push-family seed row is proven on its own in the test suite.
- **"on that file"** (#217). The merge sentence at nine prompt sites told the runner to run `merge-findings.js` "on that path" right after naming the folder the findings file lives in, and a run handed over the folder, which the script reported as a directory read error. The sentence now says "on that file" at every site and in the parity constant that pins them, and the helper, handed a folder, reads the `findings.jsonl` inside it; an empty folder is reported as that missing file, and a path that does not exist still exits with `not_found`.
- **The seeded extension README defines its terms and states the floor** (#215). `.claude/toolkit/README.md` used "seed" and "preload" without saying what they are, and its additive section never said that a project's `severity-anchors.md` cannot lower the toolkit's own floors, which every reviewer that reads the file enforces. Three paragraphs change and no other line, so an installed project is offered exactly three updates on its next upgrade.

### Notes

- The release's own review found that the first fix still over-claimed for an install missing only a delete, mirror or prune row, and widened the clause before this tag; it also found the merge helper's header still documenting the file form alone, and the README's new preload definition sitting as a third clause in one parenthesis. All three were fixed before this tag. One suggestion was left as it was on purpose: naming `severity-anchors.md` in the additive heading would have been a fourth changed paragraph.
- `seed/historical-seed-blocks.txt` is regenerated in this release so it carries the v7.6.0 blocks: that is what lets C-15 recognise a 7.6.0 install's README paragraphs as seed text and offer the 7.6.1 wording.

### Why

A finding's sentence is what the audit's skeptic judges, so a sentence that overstates the harm kills a true finding: the upgrade run that surfaced #216 lost a real gap that way and recovered it only because the sibling finding's fix happened to merge every missing row. The two wording fixes are the same shape at a smaller scale: a prompt that names the wrong noun costs a failed call, and a README that uses a term it never defines costs a project owner a guess.

### Upgrading

- Update the plugin (`claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`), restart Claude Code, then run `/tk:upgrade` in each project. No new permission rows.
- C-15 offers the three changed paragraphs of `.claude/toolkit/README.md` to a project still on the 7.6.0 text, each as a line on the batch page and applied only on your tick.
- Other editors: re-run `setup.sh` or `setup.ps1` to replace the changed scripts.

---

## v7.6.0 - The Seeded Files, Checked (2026-10-06)

**A minor release on top of v7.5.1, which stays additive on v7.0.0 and v6.0.0.** The loop runs as before. Two checks join the set `/tk:upgrade` runs on every upgrade: the files setup seeded once (`CLAUDE.md`, `LESSONS.md`, `DESIGN-PROFILE.md`, `.claude/toolkit/README.md`) are compared block by block against every seed the toolkit has shipped (C-15), and the lessons index is checked for write-ups that belong in the detail file and for lessons inherited from the toolkit's own log (C-16). A sixth project seam names the security findings that are noise in a project, a dispatched finder can say what it could not check, and the browser finder hands its actions to the helper in one line. The rest is a text pass over the prompt files, chosen hunk by hunk from a bundled prompt audit of this repository and of three projects on the plugin, and the four follow-ups that audit raised ship here too: the map's size cap moves into the scanner's `--finalize` (#210), the review's merge-and-number pass becomes a script every runner calls (#211), the 48 wording sites the pass deferred are tidied (#212), and `/tk:upgrade` remembers the findings its audit refuted, `/tk:document` knows where an upgrade's record goes and the broad `npm install` row comes back as a seed ask row (#213).

### Added

- **`/tk:upgrade` checks the seeded files** (convention C-15). A seeded block is one text unit a seed shipped: the opening comment of `DESIGN-PROFILE.md` and of `LESSONS.md`, each comment in `CLAUDE.md`, each paragraph of `.claude/toolkit/README.md`. `seed/historical-seed-blocks.txt` holds every such block each release from v6.0.0 shipped, hashed (62 entries), and the detector reports a block in the project's file that equals an older seed's text but not the current seed's, with the current text as the fix; a block that equals no seed version is the owner's own rewrite and is never reported, so a deliberate edit is told from drift by history, not by guesswork. A file that is an older seed's line for line is one finding, and a `${CLAUDE_PLUGIN_ROOT}` in a file of the project's own is reported with the stable `~/.claude/plugins/data/tk-llm-peer-review/current` path as the fix. The files are read the way the history was hashed (byte order mark, CR and trailing blanks dropped), so a file saved on Windows still matches. Each receipt prints the block and its hash.
- **`/tk:upgrade` checks the lessons index** (convention C-16). While `LESSONS-detail.md` is absent, a bullet beyond one sentence or over 300 characters is reported, as one finding listing the lines (a period after a single letter, such as e.g., is not a sentence end); and a bullet whose bold lead is one of the toolkit's own lessons is reported, because the copy-installers and the v7.0.x plugin seed wrote the toolkit's log into fresh projects. `seed/toolkit-lesson-leads.txt` carries every lead the toolkit's log has ever had (215). The fixes create the detail file from the seed and move the write-ups there, or remove the inherited bullet.
- **A sixth project seam, `.claude/toolkit/do-not-report.md`.** One bullet per finding category that is noise in the project. The security review, the security audit and the security finder read it right after the toolkit's own list; the Universal Anchors still win over any entry.
- **A dispatched finder can say what it could not check.** A line `NOT CHECKED: <one sentence>` beside its findings or its `NO FINDINGS` is a disclosure, never a finding: no ID, no receipt, no audit, and `/tk:review` copies it under "What I could not check" with the specialist's name. The orchestrator no longer reads such a line as a parse failure.
- **`browse.js --actions '<json>'`.** The actions JSON as one argument, for a dispatched finder that has no Write tool. Measured in a headless default-mode session: the quoted heredoc on stdin was denied, the one-argument form ran with no prompt, and an apostrophe inside it cannot be written as a JSON escape because the model types the escape back as the apostrophe, so the JSON must hold none. The file-on-stdin form stays for direct runs.
- **`scripts/seed-history.js`** (maintainer, not shipped) rewrites the two history seeds from every release tag plus the working tree; `--check` exits 1 when either is stale, and CONTRIBUTING's release order runs it before the bump.
- **A prompt parity suite**, `scripts/test-prompt-parity.js`: the disclosure line, the six seam files, the reload-then-fallback sentence and the merge sentence must read the same at every site that carries them.
- **The map's size cap lives in `generate-index.js --finalize`** (#210). A map over about 10k tokens is trimmed by the script in a fixed order, each step only while the map is still over: the Directory Tree to depth 3, then to depth 2, then the Gotchas section, then Conventions, then the Navigation Guide. The Module Guide is never cut by the script. It writes the `<!-- Trimmed: ... -->` header line itself, keeps the file's own line endings, and its JSON gains `tokensBefore`, `trimmed` and `overCap`; a map still over the cap after every step is written and flagged, and `/tk:index` then shortens Module Guide purposes to one line and runs the step once more. A map under the cap stays byte for byte, and a step that cuts nothing is not listed.
- **`merge-findings.js`, the review's merge-and-number pass** (#211). A runner writes every finding line it collected to a file and runs `node <plugin root>/scripts/merge-findings.js <file>`: findings that share a key merge into one that keeps the highest severity, every receipt (`receipts`), the specialists joined as one string and the original lines under `sources`; the set comes back sorted block, warn, suggest, numbered R1 onward with no gaps, with the raw and merged counts on stderr. `NO FINDINGS` and `NOT CHECKED:` lines are skipped and counted, and a line that is not JSON stops the run with nothing on stdout. The dedup key rule now lives in this script, and `render-html.js` requires it from there.
- **`/tk:upgrade` remembers what its audit refuted** (#213). The stamp at the end of a run records the keys of the audit script's findings the skeptics killed in `tk-refuted-findings.json` in the git directory, beside the offered-rows record and never committed; the next audit leaves those keys out and ends its stderr line with the suppressed count. Only a finding whose key digests the text it is about is remembered, a line or a seeded block, so a line that changes is reported again; a finding about a whole file (missing rows, the rules text, the lessons index) is left out of the record, with a note, and returns on the next audit. Only kills are carried: a fix you declined still comes back, as C-7, C-15 and C-16 promise, and a finding the model raised by hand is never recorded.
- **`Bash(npm install *)` is a seed ask row** (#213). The 7.3.0 upgrade retired the broad row and a project that lost it was never offered it back; the seed now carries it in its `ask` list, so C-9 offers it to a project that holds it in no list and leaves a project that still allows it alone.

### Changed

- **The prompt text pass** (18 edits that change behaviour, each approved on one page): the review's merge rule no longer breaks gap-free finding IDs; the fallback workers of `/tk:review-full` and of the five fan-out skills receive the dispatch and finding contracts, not only the criteria; the security exploit rule sits where the dispatched finder reads it; the accessibility pass audits the whole page; the eight finders report a finding at the severity the anchors give it instead of leading with the worst; `/tk:document` rebuilds the map only when it is missing or ten commits behind, and a typed `/tk:document` asks before opening its PR; the artifact tab icon is one plain word; `/tk:upgrade` creates the cycle issue only on yes, hands the lost permission rows to the user, stops only on the toolkit's own marketplace file, hands the audit the session files too, and refreshes the map at the end; `/tk:setup` migrates a copy-install of any version and relays the "not a git repository" stop; the seed README's example agent carries `model: inherit` and a criteria preload; the loop rules count agents among prompt files and the correction ledger's files among the never-push files; the design loop's serve step follows the browser criteria's auto-start rule; and text on the accent colour uses a token that passes contrast in both themes.
- **Browser QA no longer waits for a running server.** `/tk:review` dispatches the browser finder when a server answers or the project has a `dev` or `start` script the finder can start in the background, and skips it only when neither exists; a hand-started server is for direct runs, where the user is there to approve it.
- **The map retry pins the session model** instead of passing none: a call with no model parameter follows `CLAUDE_CODE_SUBAGENT_MODEL` when a user has set it (measured on Claude Code 2.1.289), which could have landed the retry on the model that just failed.
- **The docs**: the conventions page lists the every-upgrade checks as bullets instead of one paragraph; the README explains the review helpers, the map helper and the session model, says why a fit or cheap plan starts a fresh Opus session, and describes the two new checks in plain words; the agent guide and the manual's `/upgrade` row name them; the README's copy-install section is a short pointer to the migration.
- **Nine runners share one merge sentence.** `/tk:review` Phase 3, `/tk:upgrade` step 4, the five fan-out criteria files, `/tk:review-full` and `/tk:security-audit` each described the merge-and-number pass in their own words; they now carry one sentence, pinned by the parity suite, that hands the pass to `merge-findings.js`. Two findings that describe one defect under different keys stay the model's call, made before the helper runs by giving one the other's key and noting the merge in the report.
- **`/tk:index` Step 5 writes the full synthesis and lets `--finalize` apply the cap.** The command's own trimming instructions are gone; Step 6 reads the script's `trimmed` list for its trimmed-sections line.
- **`/tk:document` routes upgrade records.** What a `/tk:upgrade` run changed, which conventions ran and what was declined goes to `CHANGELOG.md` when the project has one and nowhere when it does not, never `CLAUDE.md`, which C-11 scans; the run's report, its receipts, the stamp and the cycle issue are the record.
- **The tidy pass** (#212): wording changes at 44 of the 48 sites the text pass deferred (the other four had already been rewritten by the follow-ups above), 62 replacements in 30 files. The `--no-abs` repeat after seven render commands is gone, the two hand-written pages are named in one sentence at two sites, the browser evidence fields read in their canonical order everywhere, the seeded-files lists name `.claude/toolkit/README.md`, capitals that boosted a reason already on the line are lowercased, and release numbers, issue tags, dated history and test receipts leave the runtime text.

### Measured

- `npm test` runs 20 suites, all green on the release commit; `scripts/test-upgrade-audit.js` holds 505 checks, `scripts/test-setup-project.js` 325, `scripts/test-render-html.js` 309, `scripts/test-build-plugin.js` 176, `scripts/test-generate-index.js` 89, `scripts/test-prompt-parity.js` 40, `scripts/test-merge-findings.js` 31 and `scripts/test-seed-history.js` 31.
- Catch-rate run on the release tree (the review, arm ship): PASS, 9 of 9 planted bugs raised (7 of 7 stable ones), no contract break, $5.53 and 8.8 minutes against the two baseline runs' $5.60 and 10.6 minutes.
- Prompt load since v7.5.1: 341,651 to 349,150 words across the loaded prompts (+2.2%, of which +0.55% came with the follow-ups and their review); the upgrade skill carries most of it (+1,557 words: the two entries it inlines and the refuted-record step), the five fan-out finders gained 131 words each for the merge and re-key sentences their criteria now carry, and the tidy pass took 83 words off each debate command.
- The whole-range review (v7.4.3 to this release, 177 commits, best mode): 17 deduplicated findings (20 from seven specialists plus 7 must-check items the plan critic carried; 3 corroborations merged), no Blocks; 3 audited out, 14 fixed and confirmed, five of them prompt edits approved on one page. Two were defects in the new checks themselves: the detector hashed raw lines while its history was normalized, and the sentence rule counted an abbreviation as a break.
- The follow-ups' review (`545388e` to `f459551`, 11 commits, fit mode) was the merge helper's first live run: eleven raw lines (eight from six specialists, three must-check items the plan carried) came back as nine findings with two corroborations folded in, no Blocks; 5 audited out, 4 fixed and confirmed, two of them prompt edits approved on one page. One was a design slip in the refuted record: a dozen of the audit's keys name only a file and never change, so one wrong kill would have hidden that check for good, and the record now keeps content keys only. The other three: the re-key step was written at `/tk:review` alone and now sits at all nine runners, both installers' script lists gained the parity check the manual's table already had, and the setup guide's follow-up sentence counts right.
- The follow-ups' verification (`reports/verify-210-213-2026-10-05.md`, not shipped): each fix reverted once and its checks seen red (15 in the scanner suite, 12 in the audit suite for the refuted record, 2 there and 6 in the setup suite for the seed rows, 2 in the parity suite, and every check of the helper's suite and the renderer's once the helper is removed); four live runs against temporary folders: the helper over a set assembled from the last review (7 raw to 6 merged, the block-level merge first), `--finalize` on a padded copy of this repository's map (Gotchas dropped, 11,190 to 8,242 tokens), the audit with a refuted record (one suppressed on the second run), and one merged row through the review shell.
- Not yet checked live: a `/tk:upgrade` run on a real project with C-15 or C-16 findings or a refuted record (the detectors and the record ran on fixtures and on this repository's own build), and the catch-rate harness's paid sessions, which the review read rather than re-ran.

### Upgrading

- Update the plugin (`claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`), restart Claude Code, then run `/tk:upgrade` in each project. Five new permission rows: four allow rows for the merge helper, `Bash(node <tk-plugin-cache>/*/scripts/merge-findings.js *)` and `Bash(node <tk-plugin-cache>/*/scripts/merge-findings.js)` plus the same pair at the stable `~/.claude/plugins/data/tk-llm-peer-review/current/scripts/merge-findings.js` path, and one ask row, `Bash(npm install *)`. `/tk:upgrade`'s C-9 reports the rows a project lacks, and re-running `/tk:setup` merges them.
- C-15 and C-16 run on every upgrade from now on. Each of their findings edits a file of yours that setup seeded once, so it goes on the batch page as a line of its own and is applied only on your tick; one left unticked stays open and comes back next time.
- `.claude/toolkit/do-not-report.md` is optional: create it only when a security category is noise in your project (the format is in the seeded `.claude/toolkit/README.md`; that README's "six files" table is the current seed text, so C-15 may offer it to a project still on the five-file version).
- A review kind of yours may return `NOT CHECKED:` lines beside its findings; nothing changes for one that does not.
- A browser-driving agent of yours with no Write tool can pass its actions as `node <plugin root>/scripts/browse.js --actions '<json>'`, with no apostrophe anywhere in the JSON.
- An upgrade's record (what it changed, which conventions ran, what you declined) now goes to your `CHANGELOG.md` when you have one and nowhere otherwise; `CLAUDE.md` is never written, because C-11 scans it.
- A finding the upgrade's own audit refuted stays out of later upgrades while its line is unchanged. The skill records it at the stamp; the record lives in your git directory and is never committed, so a fresh clone starts clean.

---
## v7.5.1 - Your Own Helpers, Checked (2026-10-04)

**A patch on top of v7.5.0, which stays additive on v7.0.0 and v6.0.0 (#209).** The loop runs as before. One check is new: `/tk:upgrade` now tells a project when its own agents, or the toolkit helpers its commands call, can run on the wrong model, and how to fix it. The README explains the model modes for those files and names C-13.

### Added

- **`/tk:upgrade` checks the models of your own agents and helper calls** (#209, convention C-14). v7.5.0's modes move only the toolkit's own review and map helpers, and nothing checked a project's own files against the same routing rule. C-14 runs on every upgrade and reports three cases at Should fix, each with its fix:
  - **An agent of yours with no `model:` line**, when its name or description carries a reviewer or judge role word, or a row of your review kinds names it. It follows `CLAUDE_CODE_SUBAGENT_MODEL` whenever that is set, which can put a judge below the work it judges. The fix is `model: inherit`. An agent whose model line names any model is your choice and is never reported.
  - **A call to a toolkit finder or the map helper that passes no model.** Left out, the finders run on Opus from any session, above their own judges when the session is cheaper. The fix passes `model` the way the toolkit's own commands do, from `session-init.js --models`, never above your session model.
  - **A call that names a model for a toolkit judge** (the audit skeptic, fix verifier, plan critic, design critic or design comparer). A model in the call overrides the judge's `model: inherit`, so the fix takes it off.

  A passing mention such as "it runs on Opus" on a finder call's line never counts as passing a model, so it cannot hide a call that passes none. Each receipt runs the detector's own code on the lines it read, so it fails once the fix lands.

### Changed

- **The README explains the modes for your own files** (#209). "If your command spawns subagents" now says which model each kind of helper of yours runs on and what to write; "Extending a toolkit stage" says a review kind runs on its agent file's model in every mode, even above your session model when that file names a stronger one; and the upgrade section names C-13, the one-time prompt audit v7.5.0 added, beside C-14.
- **The manual's `/upgrade` row** now lists the project's review kinds, left out since v7.4.0, and the models its own agents and helper calls run on.
- **Two stale lines fixed.** The README said `/review` never picks up a reviewer of yours, which v7.4.0's review kinds changed, and AGENT-SETUP listed the checks that run on every upgrade without C-12.

### Measured

- `scripts/test-upgrade-audit.js` holds 448 checks, and every rule the C-14 entry states has one. Drift checks tie its lists of agent names and model names to the toolkit's own agents and to the roster test, and a copy of the detector with one model name removed fails them.
- A read-only dry run on a 7.5.1 build gave zero C-14 findings on this repository and one on the five toolkit projects on this machine: a true positive, a reviewer agent with no model line. With no false positives, no rule changed after it was approved.
- Only the upgrade skill loads more: 671 words (16,737 to 17,408), the C-14 entry it inlines.
- The review of the whole release range raised 11 findings (13 before merging: 8 from the reviewers, 5 gaps the plan critic carried) and kept 4, all fixed and confirmed by a fresh verifier, plus one its own fix loop found: the model-name list had no drift test, a passing model name on a finder call's line could hide a missing model, and two README fixes.
- Not yet checked: a live `/tk:upgrade` run (the audit, its approval page and the rerun) on a real project. The dry runs called the audit script directly.

### Why

v7.5.0 made the helpers' models a choice per cycle and tested the toolkit's own prompts against the routing rule: a judge runs on the session model, and a finder never runs above the session that calls it. A project's own files were never checked. A reviewer agent of yours with no model line, or a command of yours that calls a toolkit finder without a model, could run a finder above its judges or a judge below its work, and `/tk:upgrade` said nothing. The README explained the modes only for the toolkit's own helpers, and never named C-13. C-14 runs on every upgrade because agents and prompts can change on any day. Your review kinds keep running on their agent file's model: the README now says so, rather than the toolkit changing how it calls them.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. Then, in each project, `/tk:upgrade`.

- **C-14** (new, runs on every upgrade): `/tk:upgrade` reports each agent or call of yours that breaks the model routing rule, through the usual audit and approval page. A project with no agents or commands of its own sees nothing new.
- `/tk:setup` has no new permission rows this time.

**Other editors:** re-run `setup.sh` or `setup.ps1` to replace the changed files.

---

## v7.5.0 - Measured Before It Shipped (2026-10-04)

**A minor release on top of v7.4.3, which stays additive on v7.0.0 and v6.0.0 (#205, #206, #207, #208).** The loop runs as before. What changes: commands load about 11% fewer words, each cycle picks how its review and map helpers run (best, fit or cheap), every helper setting was measured before it shipped, and the review's scope line now comes from a script.

### Changed

- **Commands load less** (#206). The HTML rules file that 21 commands and skills pasted whole is split in three: a core every page-making command keeps, the viewing and publishing rules (`html-viewing.md`), and the own-files rules only `/audit-html` uses. `/explore` and `/audit-html` load the viewing rules on demand, through a new `html-viewing` skill, only when they render a page. Each command now pastes only the parts it uses.
- **Prompts written for older models are cleaned up** (#206). History notes and about 130 issue tags are gone from the prompts (the reason a rule exists stays; when it was added goes), CRITICAL headings and shouted rules read plainly, and a rule that keeps a number now gives its reason. Each change was checked first against the lessons that explain why the rule exists.
- **Stale pointers fixed** (#206). `/create-plan` and `/document` pointed at a branch naming rule and a ledger rationale in the wrong file; every finder loaded a retired four-field finding format and its example; five criteria files told finders to report in a shape they no longer return; the command table described `/package-review` wrongly.
- **Commands do the work they used to hand you** (#206). `/review-browser` starts the dev server itself, once, and runs the Chromium install when the browser is missing (a `sudo` step stays with you); `/pair-debug` reads the terminal output and log files it can reach and asks only for what only you can see; `/codebase-to-course` opens the finished course in your browser instead of printing its path.
- **The three-vote audit cannot push a finding below its severity floor** (#206). An exposed secret stays at least a Warn even when the voters downgrade it.
- **The rules file `/setup` writes** now describes only the plugin install, under a plain Rules heading. Existing projects receive the new text through C-7.
- **The review and map helpers run on measured settings** (#205). The eight review finders run on Opus at medium effort (they followed the session model, at high), and the map helper on Sonnet at medium (from low); see Measured. The judges (audit skeptic, fix verifier, plan and design critics, design comparer) and the correction extractor now say `model: inherit` in their agent files, so a `CLAUDE_CODE_SUBAGENT_MODEL` setting can no longer move a judge below your session model.
- **The rest of the prompt audit's list is done** (#207, 44 items, one commit each). Three pairs of rules that contradicted each other now agree (ten review skills said "reports only" and then fixed; `/review-copy` forbade suggesting wording its findings then rewrote; `/explore` capped its rounds and then said keep going). Pointers to text a reader never loads are fixed, and the remaining history notes, issue tags, shouted capitals and unexplained number caps are gone or explained. The shared browser criteria start the dev server once before giving up, and `/upgrade` tells a missing prompt-audit skill apart from a failed call.
- **The review's scope line comes from the script** (#208). `session-init.js --scope` now returns a ready `scopeLine`: what is reviewed, why that range, and the model mode with where it came from. `/review` prints it as its first words and opens the report with it, so it reads the same on every run; before, the review wrote it from rules each time and did not reliably print it. When older unpushed commits are left out, the line names the range that includes them.
- **Best mode keeps the map helper on Sonnet** (#208). The review finders still run on your session model in best, but the map helper stays on Sonnet at medium effort, the setting measured for it: on the measured chunk the session model added cost and no coverage.
- **The browser review never runs a dev server in the foreground** (#208), where it held the shell until the call timed out. The shared browser criteria prefer `browse.js`'s `autoStart`, which starts the project's `dev` (else `start`) script in the background and stops it when that browser session ends, so it is kept in every later session. A project with neither script gets a background start that logs to a file and is stopped when the review ends.
- **The README opens with a 20-second summary**, and its version-by-version history now lives only in this file.

### Added

- **`/tk:upgrade` runs Claude Code's prompt audit on your own files, once** (#206, convention C-13). On the upgrade that brings C-13, it asks Claude Code's built-in audit to read your `CLAUDE.md` and `.claude/` files for instructions newer models no longer need. Plugin files are left out; a finding on the toolkit part of your rules file goes to the digest as toolkit text you can report to the toolkit; every proposed edit waits for your approval, like any prompt edit. When the audit is unavailable, the step says so in one line and suggests running `/claude-api prompt-audit` yourself. It never retries.
- **`/review-commands` checks for prompt debt** (#206). Its criteria name six patterns of instructions written for older models: verification rituals, emphasis boosters, mandatory procedures, stale examples, contradictory rules and dated config. A line that states its reason is not a finding.
- **A warn-only report of what each command loads** (#206). `npm test` prints the words each command, skill and agent loads against `scripts/prompt-load-baseline.json` and warns when one grows; it never fails a run. Maintainer tool: `scripts/prompt-load.js`.
- **A test that every skill a command loads by name has its two permission rows** in the seed, so an on-demand skill cannot ship without them again.
- **Model modes: best, fit or cheap** (#205). `/explore` asks "Models: best, fit or cheap? [fit]" and `/create-plan` writes the answer into the plan as its `**Models:**` line. Best runs the review helpers on your session model and keeps the map helper on Sonnet, the model it was measured on (#208); fit (the default) runs every review and map helper on the measured settings, never above your session model; cheap runs them all on Sonnet. The judges run on your session model in every mode. A `mode:best`, `mode:fit` or `mode:cheap` word on `/review`, `/review-full`, a `/review-<kind>` skill or `/index` sets the mode for one run, and the review's scope line names the mode it used. Fit and cheap plans build on Opus: `/create-plan` says "go" when your session already runs on Opus and gives the fresh-session steps otherwise, and `/execute` says in one line when it runs on another model.
- **A planted-bug quality check** (#205; maintainer tool, never shipped). `scripts/quality-check.js` runs headless Claude Code sessions on a small app with eight planted bugs and a known-answer case, and on one chunk of this repository; scores each run on what survives the audit into the report; and keeps a spend ledger against an approved budget. It chose the settings above and checked #206 and #207 for lost catches.

### Measured

- Words each command, skill and agent loads, start of the cycle against the end: 377,988 to 337,810 in total (-10.6%). `/review` -8.4%, `/upgrade` -16.1%, `/execute` -19.5%, `/explore` -33.8%, `/audit-html` -44.3%, `/codebase-to-course` -67.1%. Each session carries 11 more words, the new skill's description.
- A headless smoke cycle in default permission mode ran `/tk:review`, `/tk:create-plan`, `/tk:audit-html` and two `/tk:upgrade` cases on a build of this work. It found one defect, the new skill's missing permission rows, fixed before release.
- The final audit raised about 30 findings on older text the cycle never touched. They are filed as #207 rather than chased: each rerun of the audit finds new items on unchanged text.
- The review of the whole range raised 14 findings; none survived its audit.
- **#206 and #207 lost no catch.** On the planted-bug check the builds before and after #206 each caught the same 8 stable bugs in both of two runs ($5.87 and $5.90 a run), and the build after #207 held all 8 ($6.03).
- **Review finders:** Opus at high effort twice as the baseline (8 of the 9 both times; $6.03 a run, 11.2 minutes); Opus at medium (all 8; $5.57, 8.8 minutes), kept; Sonnet at medium (missed the known-answer bug in both runs; $4.24), dropped. That is the same bug that revoked a Sonnet pin on 2026-08-29, missed for the third time.
- **Map helper:** Opus at medium twice as the baseline; Opus at low missed a file both baseline runs covered, twice, dropped; Sonnet at medium covered every such file for $0.50, kept.
- **Every mode routes as it says.** Eleven headless runs (best, fit, cheap, a plan's Models line, `/index`, `/review-code`, `/execute` on Sonnet, `/create-plan`) put every helper on its mode's model and every judge on the session model, for $25.45.
- **Smoke-level evidence:** one small app and one chunk catch a setting that loses a bug outright, not a small difference between two settings, and each setting is one line in its agent file. $95.59 spent in all, of $150 approved, $6.72 of it on #208's three runs.
- The review of #205 and #207 kept 10 of 19 findings and fixed all 10, plus one its own fix loop found, each confirmed by a fresh verifier; the biggest was that fit, on a Sonnet session, put the finders above their judges. Follow-ups: #208.
- **The map helper's answer cap is not what limits its coverage** (#208). With the chunk's answer limit raised from about 2000 tokens to 4,100, two Sonnet runs on the measured chunk covered 16 and 17 files (18 before), short of the bar of more than 18 in both runs, so per-chunk limits were reverted ($0.57 and $0.58 a run).
- **The scope line comes first** (#208). In one headless review run on this work, it was the session's first chat text ($5.57; one run, so smoke-level).
- The review of #208 raised 12 findings (7 from the reviewers, plus 5 gaps the plan critic carried to it) and kept 4, all fixed and re-checked: the capped-range hint named a command without the plugin's `tk:` prefix (the plugin build copies scripts unchanged, so the hint now names only the range), two stale descriptions of best mode, and the README sentence saying a copy-install tracks `main`, which the summary rewrite had dropped.

### Why

Claude Code's new prompt audit flagged instructions that newer models follow too literally, and it never measures the bigger cost: `/review` loaded about 21,000 words per run, much of it rules it never applied. Cleaning the words alone would have left the weight; cutting the weight blind could have dropped a rule some command depends on. So every flag was checked against the lessons behind the rule before it changed, every edit was approved on a page, and every command now loads only what it uses.

#205 asked for a per-cycle choice between quality and cost. Moving the review helpers to a cheaper model is the one change in this release that can lose real bugs, so each setting was measured before it shipped, against a known-answer case taken from a real bug, and #206 and #207 were measured the same way for lost catches. #207 finishes #206's list: the items its final audit raised on older text, each checked against the lessons first.

#208 closes three gaps the review of that work left open. The scope line was written from rules on every run and came out differently, so the script now builds it and the review only prints it. The map helper's thin coverage looked like its answer cap, but doubling the cap changed nothing, so that change was reverted and the result recorded where the next re-measure will find it. A dev server run in the foreground could hold a browser review until its shell timed out. Best mode keeps the map helper on Sonnet because, on the measured chunk, the session model only added cost.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. Then, in each project, `/tk:setup` and `/tk:upgrade`.

- `/tk:setup` adds two permission rows, `Skill(tk:html-viewing)` and `Skill(tk:html-viewing:*)`. Without them, `/tk:explore` and `/tk:audit-html` stop to ask the first time they render a page.
- **C-13** (new, runs once, on the upgrade that brings it): `/tk:upgrade` runs the prompt audit on your own `CLAUDE.md` and `.claude/` files. Each proposed edit is a finding you approve on the run's one approval page; nothing in the plugin is offered.
- **C-7** brings the new rules-file text (the plain Rules heading, the plugin-only install text) into your `.claude/rules/toolkit.md`, above its project marker.
- `/tk:setup` also adds `Skill(claude-api)` and `Skill(claude-api:*)`, the rows C-13's prompt audit needs.
- The model modes need no setup: a plan without a `**Models:**` line runs fit. To run the review helpers on your session model instead, answer best at `/explore`, or add `mode:best` to a review.

**Other editors:** re-run `setup.sh` or `setup.ps1` to replace the changed files.

---

## v7.4.3 - Gaps, Not Grades (2026-09-22)

**A patch on top of v7.4.2, which stays additive on v7.0.0 and v6.0.0.** One change, to how the loop's judges decide: the plan and design critics return gaps instead of grades, a blind side-by-side judge keeps or reverts each design round, a behaviour pass checks what a screenshot cannot show, and the gaps the judges leave open are audited by the review instead of lost.

### Changed

- **Judges return gaps, not grades** (#204). The design critic's score out of 10 is now a label that decides nothing, and the plan critic returns no score at all: its biggest gaps, or the literal `No material gaps`, which ends its loop. `/tk:create-plan` closes with one line that counts them ("Plan critic: 7 gaps; 4 fixed, 1 left open on purpose, 2 carried to review").
- **A blind side-by-side judge decides each design round** (#204). After each round, a new `design-comparer` agent sees the version before the round's design changes and the version after, as `A.png` and `B.png` in both orders, never told which is newer. The new version wins both times: the loop continues. The old one wins both times: that round's design checkpoint is reverted (`git revert`, never a reset) and the loop stops. Anything else stops the loop and keeps the new version. The built surface is committed as round 0 first; new work gets up to 5 rounds, improve gets 2.
- **Each design round checks behaviour, not just looks** (#204). An interaction pass writes a short `browse.js` session for every control that holds state (a field, a two-step button, a panel) and the result it must show, before running it: type, wait past a re-render, read it back. Its fixes are committed on their own before the design changes, so a lost comparison cannot undo them.
- **Open gaps travel to the review instead of being lost** (#204). A plan can carry a `## Must-check for review` section: the plan critic's second-round gaps, the design gaps two final critiques agree on, and interaction sessions that still fail. The orchestrated `/tk:review` enters each line into its audit as a finding, so it is confirmed or dismissed with proof, and a `[behaviour]` line always selects Browser QA, even on a small diff.
- **A browser decides browser-shaped fixes** (#204). When a judgment finding's truth depends on what a page renders or does and the page can be served, its fix is verified by a `browse.js` check written before the fix, instead of by a verifier reading the diff.

### Added

- **`browse.js` reads a form field's value** (#204). The new `value` action returns what is in an input, textarea or select; `text` reads `innerText`, which is always empty for an input. It is how a check tells a draft that survived a re-render from one that was thrown away.
- **Review criteria for state a re-render throws away** (#204). The code and browser criteria now name the defect class: code that empties and rebuilds part of a page loses any typed draft, focus, armed two-step control, open panel or scroll position inside it, and none of that shows in a screenshot.
- **The plan template names each design surface's source file**, so a design gap carried to the review points at the file it is about.

### Measured

- Five fresh design critics on one unchanged screenshot scored 4, 4, 4, 5, 4; five plan critics on one unchanged plan scored 8, 7, 8, 7, 7. The one-point wobble is the same size as the step the old stop rule read, and no recorded loop ever reached its 9/10 bar.
- The side-by-side judge matched a bar written in advance on all twelve validation verdicts (a known rendering defect, a fixed gap and an unchanged page, each in both orders, twice). The shipped look-only agent then matched it 6 of 6, including `neither` on the unchanged pair.
- In a loop drill the critic scored 5 on every version, including the one the judge preferred in both orders. Two fixes that a diff reading would have passed were measured NOT FIXED in a browser.
- The review of this work seeded the plan's six must-check gaps and dismissed each with proof, then fixed all 12 findings that survived its audit.

### Why

A score out of 10 looked like a measurement and behaved like noise: it moved by a point on identical input, the same size as the step the stop rule read, and the kept "best score" once described a state no commit held. The gaps, not the number, caught every real defect the loops found. So the judges now return what can be acted on, a blind comparison makes the one decision the loop needs, and whatever the judges leave open is handed to the review, where it is audited instead of forgotten. The design loop had also only ever looked at screenshots, which cannot show a draft wiped by a re-render: in the downstream cycle that raised #204, 26 review findings followed a design loop whose critic could not have raised one of them. The interaction pass and the `value` action close that gap.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. Then, in each project, `/tk:setup` and `/tk:upgrade`. The restart matters this time: a session that loaded the old `plan-critic` still returns a score, which the new `/tk:create-plan` treats as malformed; it redispatches once, then stops the critic loop with a note.

**Other editors:** re-run `setup.sh` or `setup.ps1` to replace the changed files.

---

## v7.4.2 - The Silent Middle (2026-09-22)

**A patch on top of v7.4.1, which stays additive on v7.0.0 and v6.0.0.** One fix, and nothing here changes how the loop runs. It is released on its own because the bug it closes is the one that hides every later update: a project on a stale plugin was told it was current.

### Fixed

- **A stale plugin is no longer invisible** (#203). `/tk:setup` and `/tk:upgrade` reported "nothing to do" when the installed plugin was itself behind the latest release, and said nothing about the plugin, so an upgrade could silently accomplish nothing. Both now name the plugin update steps when a run changed nothing, and stay quiet when it did something. The message is the one the toolkit already had; no new wording was invented.

  There is deliberately no network call and no upstream version check. A local one cannot see this: when the bug was hit, the installed plugin was 7.3.0 and the local marketplace clone's pinned tag was also `v7.3.0`, so the two agreed and the staleness was upstream in a clone five commits behind. The line is unconditional advice, not a detection, which is why it fires only on a run that changed nothing. The same notice is **not** in `session-start.js`: that hook never calls git and never writes anything, and giving it a per-project frequency limit would have made a read-only hook stateful, so the equal-version branch there is still silent by choice.

### Notes

- `upgrade-audit.js` carries a fourth byte-identical copy of `PLUGIN_UPDATE_STEPS` rather than the first cross-require between these scripts, because each script under `.claude/scripts/` is self-contained so it can ship and run standalone. `scripts/test-session-start.js` now pins all four source copies together, mutation-tested.
- The release's own review found three defects in the first draft of the fix and all three were fixed before this tag. The sharpest was the same class of bug the issue is about: the new gate listed five of the eight things a setup run can write, so an ordinary re-run straight after a plugin update printed "the plugin itself may be older than the latest release" above its own Undo line. It now reads the change record the run already computes.

### Why

The loop's promise is that it says the true thing at the moment it matters, which is what v7.4.1 was named for. A run that reports "nothing to do" while the reason it found nothing is that it is looking at a stale copy of itself breaks that promise in the quietest way available: nothing fails, nothing is labelled, and you walk away believing you are current. Every version check in the toolkit compares the project with the installed plugin and branches three ways; the branch where they match was silent, and that silence is exactly where a stale plugin hides.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. Then, in each project, `/tk:setup` and `/tk:upgrade`. The first command is the one people skip: it moves the tag pointer this marketplace pins, and without it the second command reads the old pointer and installs the version you already have. That is the bug this release is about.

**Other editors:** re-run `setup.sh` or `setup.ps1` to replace the changed scripts.

---

## v7.4.1 - Say the True Thing at the Moment It Matters (2026-09-22)

**A patch on top of v7.4.0, which stays additive on v7.0.0 and v6.0.0.** Nothing here changes how the loop runs. Two cycles held on `main` after v7.4.0 ship together: the outside-audit batch (#196, #200, #202) and three fixes for things that failed in a confusing way (#195, #197, #201), plus what the release's own whole-range review found.

### Fixed

- **A review that could not finish no longer ships anyway** (#202). Three gaps in the auto loop, found by an outside audit and confirmed against the prompts. A review specialist still failing after its one retry is now a hard stop: you are paged with three answers (retry, continue anyway, stop) and the hand-off to `/document` waits, where before it left a note and carried on to a push. A finding whose audit could not run is marked `unaudited` and is report-only, never auto-fixed. And the fixes a review makes are measured from a snapshot of the tree as the review found it, so uncommitted work you had in progress is never handed to the fix verifier as if it were a fix. A directly typed `/review-*` run takes the same snapshot before its first fix.
- **The push scanner reports more of what it cannot read** (#200). A binary archive, database file, dump, backup, SQLite side file, or binary with no extension is now reported as unscannable instead of passing in silence; images, fonts, `.DS_Store` and `Thumbs.db` stay silent. A text file that `.gitattributes` marks `-diff` or `binary` used to print no lines at all, so no secret pattern ever read it; it is now recognised by its bytes and scanned as text. That byte test reads only the first 8000 bytes of a file, so a video or image larger than the scanner's 64 MB read buffer stays silent instead of blocking the push as unreadable (found by this release's own review).
- **Pushes that delete always ask** (#196). Eight ask rows join the six force-push rows: `--mirror`, `--delete`, `-d` in either position, `--prune`, the shortened spellings git accepts (`--m`, `--de`, `--pru` and longer), and `git remote add --mirror` (`--mi` and longer), which sets a remote up so that every later plain push is a mirror push with no `--mirror` token for the other rows to see (found by this release's own review). M9's force-push clause now names mirror pushes and remote branch deletes.
- **Three small text fixes** (#202, housekeeping). `/peer-review` shows a real description in the command picker; it was the one command with no title line, so the plugin build fell back to its file name. The contributing guide's issue link works outside GitHub. The description in `.claude/scripts/package.json` no longer says the package lives in a `.claude/scripts/` folder, which is not where the plugin keeps it.
- **`/document` no longer stops the chained loop on a fresh repository** (#195). With no cycle marker and no merged PR, the cycle-window fallback said "the last 20 commits" and named no command, so the model improvised one around a `$(...)` substitution, which default permission mode stops to ask about. The fallback now names its commands as literal single calls, and a repository shorter than the window is summarised against git's empty tree so a first cycle still gets a page.
- **The debate scripts say when Node is too old** (#197). On Node 20 a GPT debate failed inside the `openai` package with an error that never mentioned Node. `ask-gpt.js` now exits with one plain line below Node 22 and `ask-gemini.js` below Node 20, each naming the package that sets its floor, before `session` and before any SDK loads. The floors differ on purpose: `@google/genai` 2.23.0 runs on Node 20, so a Gemini debate that works today keeps working. The test suite holds each script's floor to the `engines` line in the lockfile, so a later SDK bump that raises a floor fails a test instead of leaving the guard stale.
- **A focused review says when it skips a project kind** (#201). `/tk:review <kind>` with a kind the project declared in `.claude/toolkit/review-kinds.md` ran to completion and reported clean, having examined nothing from it. It now prints one line saying that kind runs on auto-detect only and how to include it, and `/tk:review-full` says in its charter that project kinds are not in its fan-out. The issue's fuller options, a focus argument that matches project kinds and a `review-full` that includes them, stay open.

### Added

- **For maintainers of this repo** (nothing lands in your project): **`npm test`** runs every suite plus the plugin build check (`release-check.js --tests-only`); `npm run test:release` is the full gate. **GitHub Actions** runs `npm test` on every push and pull request to this repository. **Dependabot** watches the scripts' packages for security updates only. See CONTRIBUTING.

### Measured

- The seven push ask rows were measured in headless default-mode sessions on Claude Code 2.1.278 and git 2.43.0: 14 destructive spellings ask, and an ordinary push, `-u`, `--dry-run`, `--progress`, `--porcelain`, a tag, a path remote and a branch named `fix-d-flag` do not. The remote-add row was measured the same way: `--mirror=push` and `--mi` ask, an ordinary remote add and `-f` run. Two limits hold: `git push origin :branch` has no row that works (a rule ending in `:*` is read as the older prefix spelling), and `git -C <dir> push` is not seen by any `git push` row. M9 covers both.
- `git stash create`, which takes the snapshot, writes no ref, no stash entry and no working file, but does briefly lock git's index. When another git process holds that lock the snapshot fails; the review then measures from its pinned end and says so.

### Why

The loop's promise is that nothing is fixed or shipped on the strength of a review nobody checked. Each of the three gaps broke that promise quietly: missing coverage was disclosed but never stopped anything, an unaudited finding was labelled but still acted on, and a fix check could be handed work that was never a fix. None needed new machinery, only a brake where the rules already had a label. The push guards are the same idea one layer down: the scanner and the ask rows are the last things between the loop and a remote, so what they cannot see should stop the push rather than pass it.

The three smaller fixes share one shape: something failed in a way that pointed at the wrong cause. A chained loop stopped for an approval because a prompt left a gap the model filled with the one construct that asks; a debate died inside a library with an error that never said Node; a focused review reported clean about a kind it had never looked at. In each case the fix is to say the true thing at the moment it matters: name the commands, name the floor, name the skip.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. Then, in each project, run `/tk:setup` again to add the eight ask rows (it keeps every row of yours and never re-adds one you deleted), and `/tk:upgrade`. Without the plugin update, `/tk:setup` still carries the old seed and adds nothing.

**Other editors:** re-run `setup.sh` or `setup.ps1` to merge the ask rows and replace the changed scripts.

---

## v7.4.0 - A Folder the Project Owns (2026-09-21)

**On top of v7.3.1, which stays additive on v7.0.0 and v6.0.0.** Project extension seams (#199). The loop is unchanged, and a project with no `.claude/toolkit/` folder sees no change.

### Added

- **A project can extend a stage without editing a plugin file** (#199). Five files in `.claude/toolkit/`, a folder the project owns, are read when present and ignored when absent: `review-kinds.md` (the project's own review kinds, as rows in `/tk:review`'s three columns, each naming an agent under `.claude/agents/`), `plan-gate.md` and `execute-gate.md` (read by `/tk:create-plan` and `/tk:execute` before their own requirements), `fix-rules.md` (extra preconditions and always-ask actions, additive only: a line that loosens M1 to M15 is void), and `severity-anchors.md` (weighting for the project's own kinds). Every file that inlines the loop rules or the severity anchors reads the project's file right after them, because an inline inside an inlined file does not expand; the commands that apply the loop rules by citing them (`/tk:execute`, `/tk:document`, `/tk:pair-debug` and the debate commands) read `fix-rules.md` beside that citation, so a project's always-ask rule holds where edits happen and not only in review. Both gates are additive only as well: a gate line that loosens M1 to M15 or waives a toolkit requirement is void.
- **A project review kind goes through the same audit as a toolkit kind.** It is dispatched by the name in its row with the same per-run prompt, never takes the under-50-lines inline path, and a row whose agent is not found is skipped with a digest line instead of falling back to `general-purpose`. It runs on the auto-detect path only.
- **A project section in the seeded rules file.** `.claude/rules/toolkit.md` ends with a marker line that starts `<!-- Project section:`. C-7 stops comparing there, `--stamp` leaves it byte for byte, and setup never rewrites it, so a project's own rules are no longer a finding on every upgrade. A file with no marker compares whole, as before, and its finding says where the project's lines belong.
- **Setup seeds `.claude/toolkit/README.md`** when it is absent, explaining each file and the table format. The folder is never managed: a migration keeps every file in it.

### Measured

- The read is `cat .claude/toolkit/<file> 2>/dev/null || true`. In default permission mode on Claude Code 2.1.278 it ran with no approval stop on the plugin and on a copy-install with no settings file at all, from a command and from a skill preloaded into a finder subagent. An absent file shows as Claude Code's note that the command printed nothing, so every read carries a label saying that note means the project adds none.
- A project agent can preload the plugin's skills by their scoped names (`skills:` listing `tk:review-code-criteria` and `tk:dispatch-contract`): both arrived in the subagent. A project's review agent can therefore be the toolkit's criteria plus its own additions.

### Upgrading

- **C-12: A project review kind names a live agent** (Since 7.4.0, runs on every upgrade). It reads `.claude/toolkit/review-kinds.md` when the project has one and reports a row that has other than three cells, names no `subagent_type`, names a `tk:` agent, names an agent no file defines, or names one that can edit. A row is matched by the name an agent file declares, and by its file name only when it declares none. The fix is to add or correct the agent, fix the row, or remove it. The agent's output contract is not checked on every upgrade (C-4 is a manual, ranged check), so that part stays with the project.
- **Existing projects do not receive the rules-file marker automatically.** A rules file that still matches the seed above the marker is current, so no finding ever delivers the line. To keep your own rules in that file, copy the `<!-- Project section:` line from the plugin's `seed/rules-toolkit.md` to the end of `.claude/rules/toolkit.md` and write under it.
- The plugin build keeps `.claude/toolkit/` paths project-relative (`KEEP_PROJECT_PATHS`); before this it reported them as unresolved.

---

## v7.3.1 - Fewer Stops, Safer Pushes (2026-09-17)

**On top of v7.3.0, which stays additive on v7.0.0 and v6.0.0.** Follow-ups from the 7.2.0 and 7.3.0 cycles (#185 to #194, #198). The loop is unchanged.

### Changed

- **Setup seeds a row for every plugin script** (#185, #188). A plugin command's script grant ended at the next user message, and a stage the loop started on its own got none, so in default permission mode a toolkit script stopped for approval there. The seed now carries every script rule the plugin grants in two spellings: at the plugin cache folder, filled in by `/tk:setup` with this machine's absolute folder, and at the stable `~/.claude/plugins/data/tk-llm-peer-review/current` path, which also covers the push check run outside any command. Measured in a default-mode headless cycle (setup, explore, plan, execute, review, document): 0 toolkit-script prompts. The first form of these rows began with a wildcard, which let `node -e "<code>" <fake path>` run unasked; the chained review found it, the rows now start with a literal folder, and the injection was measured denied. A plugin root outside the plugin cache gets no cache rows.
- **Force pushes always ask** (#192). Six ask rows cover `--force` forms, `-f`, `-uf` and a `+` refspec. Ask takes precedence over the `git push` allow row: measured, 8 force forms asked and 6 normal pushes ran. `git push --mirror` is not covered yet (#196). Both installers merge the ask rows into copy-installs too.
- **Retired rows are removed in one step, and `npm install *` is left alone** (#186, #198). `Bash(npm install *)` is off the retired list, so a project that adds packages with `npm install <name>` keeps it on every upgrade; every other retired row is one C-9 finding. C-9 also reports missing ask rows.
- **C-11 skips history** (#187). Lines in `LESSONS.md` and `LESSONS-detail.md` that start with a date or a version are not flagged for naming an old command.
- **Debate scripts on `openai` 7 and `@google/genai` 2** (#193). `openai` 7 needs Node.js 22 or newer; README and SETUP say so. A live debate round against each provider was not run for this release: the configured keys were rejected. A Node version check is tracked in #197.

### Fixed

- **The push check catches a secret whose value holds the other quote** (#191). The value is also read to the quote that opened it; the old rule stays beside the new one, so no earlier hit is lost.
- **The push check's hook form warns when it gets no ref lines** (#190) instead of passing silently; it still exits 0.
- **`browse.js` uses the Windows temp folder** on Windows for screenshots and its PID file (#194); `/tmp` stays elsewhere. README says browser QA is not yet supported on native Windows.

### Added

- **CONTRIBUTING: isolating headless verification sessions** (#189), with an example `headless-session.sh` run and the split proof for flows that edit `.claude/` files.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. Then, in each project, run `/tk:setup` again to add the new script and ask rows (it keeps every row of yours and never re-adds one you deleted), and `/tk:upgrade`.

**No new conventions.** C-9 gains the missing-ask-rows finding; C-11 gains the history exemption.

**Other editors:** re-run `setup.sh` or `setup.ps1` to merge the ask rows. Node.js 22 or newer for the debate scripts.

**Suites at the tag:** browse-spawn 21, build-plugin 170, correction-ledger 86, debate-session 18, env-local 52, gen-media 133, generate-index 66, pre-push-check 179, release-check 156, render-html 308, session-init 87, session-start 98, setup-project 303, upgrade-audit 365 checks; installer guarantees 153; `build-plugin.js --check` clean at 122 files.

---

## v7.3.0 - Everything Since 6.3.3, Checked (2026-09-16)

**On top of v7.2.0, which stays additive on v7.0.0 and v6.0.0.** A top-down audit of everything that changed from v6.3.3 to v7.2.0, with every regression it found fixed here, and a review you type with no range now covering the plan's own commits.

**Audit counts (2026-09-16).** 92 commits and 141 source files between the tags, read in 20 shards plus one cross-area pass: 380 shard rows and 9 cross-area rows, every receipt rerun; 32 candidate regressions judged by a fresh skeptic per area; 22 distinct regressions survived (with the narrower claims carved out of refuted rows) and 11 rows were audited out. All 22 are fixed in this release; most trace to one root, the 7.0.0 plugin build rewriting names and permissions for the plugin path and leaving the copy-install path behind. Suites at HEAD eacea72, every one exit 0: browse-spawn 18, build-plugin 168, correction-ledger 86, debate-session 18, env-local 52, gen-media 133, generate-index 66, pre-push-check 173, release-check 156, render-html 308, session-init 86, session-start 98, setup-project 293, upgrade-audit 349; installer guarantees 152; `build-plugin.js --check` clean.

### Changed

- **A review typed with no range starts from the plan** (#184). `/review` with no range used to take your newest 20 unpushed commits and never look at the plan, so on a pushed branch it found nothing and after a long cycle it dropped the oldest commits. `session-init.js --scope` now consults the newest plan's `**Start commit:**` first and uses it while at least one commit after it is unpushed, with no cap however long the span (a range argument narrows it); a plan whose commits are all pushed counts as shipped, and the review stops and names the range to pass. The first line always says which source it used and why. The 20-commit fallback stays for a project with no plan that applies. The shipped-plan message names the range to pass without a command form, and the plan is read under the git root, so a review typed from a subfolder finds it (review of this cycle, R2 and R7).

### Fixed

- **A 6.x copy-install re-running setup no longer keeps the old HTML rules file** (#184, audit row R8). `.claude/rules/html-outputs.md` moved to `.claude/skills/shared/` at 7.0.0, but neither installer treated the old path as a rename, so the stale copy stayed, still auto-loaded and listed as custom. Both installers now back it up and remove it like any other renamed file; the installer suite plants one and checks.
- **The installers' merge-failure message names the right file** (#184, R7). When the permissions merge fails, the message sent you to a table in `.claude/rules/toolkit.md`, which has held no table since 7.0.0; it now names `.claude/skills/shared/toolkit-reference.md`.
- **Shared scripts stopped naming plugin-only commands** (#184, R5). `ask-gpt.js`, `ask-gemini.js`, `browse.js` and `correction-ledger.js` ship in both the plugin and the copy-install, and their messages named `/tk:package-review`, `/tk:review-browser` and `/tk:document`, commands a copy-install does not have. The messages now describe the step without a command form.
- **The tripwire's markdown skip is now in the release notes** (#184, R19). Since 7.0.0 the `netrc-record` pattern skips `.md`, `.markdown` and `.mdx` files, the fix for #166's false positive on ordinary sign-in documentation; the 6.3.3 notes said a realistic example in a document would block a push, and no later section said otherwise. The limit: a real netrc record pasted into a markdown file passes; a file named `.netrc` or `_netrc`, and every other pattern in a markdown file, still block.
- **Copy-installs get the permission rows the 7.x prompts need** (#184, R1, R2, R3). The template `setup.sh` and `setup.ps1` merge into every copy-install had no `Bash(mktemp -d /tmp/*)` row while sixteen prompts now make that call, only the exact-form `session-init.js` row while `/review` passes `--scope`, and no rows for `setup-project.js` and `upgrade-audit.js`; each was a new approval stop that 6.3.3 did not have. The four rows are in the template now; a copy-install picks them up on its next setup run.
- **The rules seed is true on both installs** (#184, R6). `.claude/rules/toolkit.md` told every project it ran the toolkit as a plugin named `tk` and pointed at the plugin's manual path, and the installers copied that text into copy-installs. One text now says what each install does; C-7 carries it to projects on their next upgrade.
- **The shipped manual explains its plugin-root paths** (#184, R12). `toolkit-reference.md` in the plugin writes every toolkit path with the plugin-root variable, which only a plugin command resolves; one sentence now says it means the folder behind the stable `current` path.
- **`/review-full` reviews Operations again and copes with no plan** (#184, R14, R15). Since 7.0.0 the Operations lens dispatched the security finder, whose criteria cover none of logging, deployment or rollback and stay quiet by rule, so a deploy or config change got nothing from that lens while the report said Operations was checked; and the Design & Completeness lens dispatched the plan finder even with no plan file, which cannot ask and returned nothing. The skill now runs a fifth sub-agent with the Operations charter, names the security row honestly, and switches the plan finder for a general worker when no plan exists, saying so in the summary. Each general worker carries the dispatch and finding contracts, so its findings arrive as JSONL with receipts like the typed finders' (review of this cycle, R3).
- **Three stale sentences in prompt files** (#184, R13, R16, R18). `html-outputs.md` said setup seeds the open-artifact permission, false on the plugin, where the command carries it; `criteria-security.md` pointed at "the output template", split away at 7.0.0; `design-rules.md` diagnosed every gen-media prompt as an unloaded plugin when the usual cause is the per-message grant limit (#185).
- **`/document` and `/codebase-to-course` follow the temp-folder and HTML rules** (#184, R17, R20). The ledger's accepted rows now go into a fresh `mktemp -d` folder like every other scratch file, and the course command inlines the HTML output rules like every other renderer.
- **Docs caught up with the 7.0.0 layout** (#184, R9, R10, R11, R21, R22). README no longer lists `.claude/rules/html-outputs.md` as copied or updated; `docs/CONVENTIONS.md` says that C-9, C-10 and C-11 run on every upgrade alongside C-7; the Upgrading steps in README and AGENT-SETUP say the `current` link moves only when a session starts on the new release; AGENT-SETUP's troubleshooting points at Step 1c; CONTRIBUTING's shared-files list names every injected fragment.

### Added

- **`scripts/setup/headless-session.sh`** (maintainer-only): runs a headless session against a plugin build under a scratch home, so a product-level test never touches the real `~/.claude`; `--baseline` and `--verify` prove it. It passes the build folder as an allowed directory too: a plugin command inlines fragments from the plugin root, and a `--plugin-dir` outside the plugin cache is blocked from `cat` until the session is told about it (the first #184 scenario run ended at turn zero on exactly that). After the run it checks that the credentials link survived, since a token refresh that replaced it would leave the real login on a stale token (review of this cycle, R8).

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. A project with a project-scope install entry updates it from that project with `claude plugin update tk@llm-peer-review --scope project`. Then run `/tk:upgrade` in each project: C-7 carries the install-neutral rules text, and the prompts that changed are in the plugin itself.

**No new conventions.**

**Other editors:** re-run `setup.sh` or `setup.ps1`. It adds the four permission rows the 7.x prompts call, backs up and removes the old `.claude/rules/html-outputs.md`, and replaces the changed scripts.

**Suites at the tag:** browse-spawn 18, build-plugin 168, correction-ledger 86, debate-session 18, env-local 52, gen-media 133, generate-index 66, pre-push-check 173, release-check 156, render-html 308, session-init 87, session-start 98, setup-project 293, upgrade-audit 349 checks; installer guarantees 152; `build-plugin.js --check` clean at 122 files.

---

## v7.2.0 - The Review Sees the Work (2026-09-16)

**A minor release on top of v7.1.0, which stays additive on v7.0.0 and v6.0.0 (#178, #179, #180, #181, #182, #183).** The loop runs as before. What changes: the review that `/execute` chains into sees the work again, and setup, `/tk:upgrade` and the push check stop surprising the projects that use them.

### Why

The loop's promise is that `/execute` hands finished work to a review that checks it, and that promise was broken: `/execute` commits every green step, and `/review` looked only at uncommitted work, so every chained review ended with "No changes detected" and the auto-fix loop had nothing to fix. The 7.1.0 upgrades for downstream projects were held, because each would have run setup and upgrade repairs this release corrects: setup rewrote `.claude/settings.local.json` with no backup outside a migration, `/tk:upgrade` could offer back a permission row the owner had removed on purpose and missed stale lines, the push check blocked a placeholder such as `${CLAUDE_PLUGIN_ROOT}` and scanned the wrong commits when a push did not go to the branch's upstream, and several commands stopped for approval in default permission mode. There was also no written way back to an older release.

### Fixed

- **A review chained from `/execute` reviewed nothing** (#182). `/execute` commits every green step, and `/review` looked only at uncommitted work, so it reported "No changes detected". `/review` now resolves its scope first with `session-init.js --scope`: `/execute` writes the plan's `**Start commit:**` once and hands over `<start>..HEAD`, and a `/review` typed on a clean tree covers the newest 20 unpushed commits and says how many it left out. The review names its range in its first line, pins the end so its own fix commits are verified as the fix, and sizes, detects and dispatches over the range plus uncommitted work. `/tk:upgrade` commits its fixes with named paths and reviews its own range.
- **The push check** (#178) no longer blocks a whole-value placeholder (`${NAME}`, `${{ secrets.X }}`, `your-key-here`) while a real value later on the same line still blocks, hides a flagged value up to its closing quote, and scans what the push's destination lacks, from the repository's hook (git's own ref lines) and from Claude's M11 call, which now names `<remote> <ref>`.
- **`/tk:setup`** (#180) backs up `.claude/settings.local.json` and `.claude/settings.json` on every run that changes them, stops with nothing written when one does not parse, names the rows it adds and removes, keeps the file's indentation, never adds back a row this working copy was already offered (a record in the git directory, so a clone starts fresh), and sweeps an early install's root helper script only when its content matches a toolkit copy. The seed narrows `git config` to the one read the toolkit makes and `npm install` to a plain install (the worktree install now asks once), adds the four `glab` rows, and retires the `/index` grep rows.
- **`/tk:upgrade`** (#179): C-9, C-10 and C-11 run on every upgrade. C-9 treats `Bash(x:*)` and `Bash(x *)` as one row, counts a row in allow, ask or deny as present, restores only rows a migration record names, and never offers back a recorded row. C-10 flags lines naming toolkit paths the project does not have, with their comment lines. C-11 also reads `LESSONS.md`, `DESIGN-PROFILE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md`. Every receipt checks what its detector checks, and every finding carries a stable key the rerun uses to decide it is fixed.
- **Approval stops in default permission mode** (#181): scratch files go in a folder from one `mktemp -d` call and are written with the file-writing tool; the debate session id comes from `ask-gpt.js session` and `ask-gemini.js session`; `/index` finishes its map with `generate-index.js --finalize`; GitLab issue and merge request bodies go through `--description-file`.
- **Leftovers** (#183): every suite passes with a space in the temp path, with a global git ignore file, and from a checkout under `/tmp`; the three scripts that tell you to update name both update steps; `--version` builds restamp every stamped file; `generate-index.js` reads `git ls-files -z`; `browse.js` starts the dev server on Windows and reports a failed start as JSON; `--set-axial` writes the axial map under a lock; the build no longer turns a file name shaped like a command into a scoped name, which had broken the playground's `playground.html` link in every plugin install.

### Added

- **Rollback, teammate and automatic-update steps** in `toolkit-reference.md` and the README, and `upgrade-audit.js --rollback-to <version>`, the one command that lowers a project's recorded version before an older release is reinstalled. The reinstall runs from a folder that is not a project: run inside one, the plugin commands also delete the toolkit's entries from that project's `.claude/settings.json`.
- **`TK_LEDGER_DIR`** moves the correction ledger and its summary files for a test run; capture still reads the real session transcripts.
- **Tests:** `test-session-init.js`, `test-generate-index.js`, `test-debate-session.js` and `test-browse-spawn.js` are new.

### Notes on what was deliberately left out

- **A plugin command's script permission ends at your next message,** so in default mode a script a command runs after you answer a question still asks for approval, and a stage the loop starts on its own ("go" into `/execute`, then `/review` and `/document`) gets no permission of its own. Documented; the fix is for a later release.
- **Found while verifying, filed for later:** `/tk:upgrade` removes all retired permission rows as one finding, so a project that still needs `npm install *` must decline the whole set; C-11 flags past-tense history lines that name old commands; outside a command nothing grants the push check's script in default mode; the push check's hook form passes when it is given no ref lines.
- **Also left for later releases:** detecting a secret that contains an apostrophe, the seeded `Bash(git push *)` row also covering force pushes, the `openai` 7 and `@google/genai` 2 upgrades, full native Windows support for `browse.js`, and verification sessions writing auto-memory into the real `~/.claude`.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code. A project with a project-scope install entry updates it from that project with `claude plugin update tk@llm-peer-review --scope project`. Then run `/tk:upgrade` in each project.

**No new conventions.** C-9, C-10 and C-11 now run on every upgrade, and C-11 also reads `LESSONS.md`, `DESIGN-PROFILE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md`, so a project already upgraded to 7.1.0 can see new findings. C-9 offers to remove the rows the seed narrowed or retired (`Bash(git config *)`, `Bash(npm install *)` and the two `/index` grep rows) as one finding: decline it when an app of yours needs `npm install *`.

**Going back:** the rollback steps are in the README and `toolkit-reference.md`; run them from a folder that is not a project.

**Other editors:** re-run `setup.sh` or `setup.ps1` to pick up the changed scripts.

**Suites at the tag:** build-plugin 168, setup-project 293, upgrade-audit 349, pre-push-check 173, release-check 156, render-html 308, session-init 72, session-start 98, correction-ledger 86, generate-index 66, gen-media 133, env-local 52, debate-session 18, browse-spawn 18 checks; installer guarantees 149.

---

## v7.1.0 - Updates You Can Check and Undo (2026-09-14)

**A minor release on top of v7.0.1, which stays additive on v7.0.0 and v6.0.0 (#172, #173, #174, #175, #176, #177).** Nothing here changes how the loop runs. What changes is how an update reaches a project: from a release tag, announced at session start, with a repair path for projects migrated on 7.0.x.

### Why

A read-only audit after v7.0.1 found that what the toolkit shipped could quietly break the projects using it. The marketplace served `./plugin` from `main`, so every push to `main` was a release: six commits changed `plugin/` after the v7.0.0 tag without a version bump. Nothing compared a project's recorded version with the running plugin, and `/tk:upgrade` from 7.0.0 to 7.0.1 checked no conventions at all. The build rewrote some project-relative paths into plugin paths, so `/tk:review-deps` failed with ENOLOCK, the Browser QA install command failed, and the commands finder never looked at a project's own commands. The seeds were copies of this repository's own files, carrying its maintainer permission rows and `defaultMode: acceptEdits` into every project. On the plugin a project's own `.env.local` was never read. C-2's receipts could never pass, so true findings died in the audit. Issue and PR bodies passed through double quotes, where the shell ran every backtick span.

### Added

- **A release gate.** `scripts/release-check.js` runs every `scripts/test-*.js` suite (exit codes only), checks that `plugin/` matches its source, that the version went up if `plugin/` changed since the previous release tag, that the marketplace entry is a `git-subdir` source naming this repository on path `plugin` pinned to `v<version>`, and that the tag exists at the checked commit (and, on a push to `main`, on the remote at the same commit). `scripts/git-hooks/pre-push`, installed once per clone with `scripts/setup/install-hooks.sh`, runs the M11 tripwire on every push, runs the gate on a push to `main` or a `v[0-9]*` tag, and refuses any pushed ref that is not the checked-out commit, since the tripwire scans only `HEAD` and its upstream. Maintainer-only; none of it ships.
- **Releases come from tags.** The `tk` marketplace entry is now `{"source": "git-subdir", "url": "mayankmankhand/llm-peer-review", "path": "plugin", "ref": "v7.1.0"}`, so work merged to `main` reaches nobody until a release tags it.
- **A version guard.** The plugin's SessionStart hook is now a Node script, `session-start.js`. It links `~/.claude/plugins/data/tk-llm-peer-review/current` to the running plugin (a junction on Windows), then tells Claude to relay a notice when the project's recorded version (`auditedVersion`, else `previousVersion`, else `version` in `.claude/.toolkit-state.json`) is older than the plugin (run `/tk:upgrade`), newer than the plugin (update the plugin; pushes will be blocked), or when an old copy-install still sits in a project with no state file. The pre-push tripwire prints the version it ran as and blocks a push from a plugin older than the record. Recorded versions are validated before they are compared or printed.
- **One key lookup, `env-local.js`,** shared by `ask-gpt.js`, `ask-gemini.js` and `gen-media.js`. Per variable, first value wins: the environment, then the project's `.env.local` (from the working directory up to the git root), then `~/.claude/plugins/.env.local`. Blank values count as unset, and only the toolkit's own key and model variables are read from either file, so a cloned repository's `.env.local` cannot redirect a machine-wide key.
- **`seed/`,** the files `/tk:setup` writes, written for a downstream plugin project: a clean `CLAUDE.md`, lessons and design-profile templates with `tk:` names, `settings.local.json` with only the toolkit's rows and no `defaultMode`, a `.gitignore` that never ignores the state file, and `retired-permission-rows.txt`, the rows the 7.0.0 and 7.0.1 seeds shipped that the new seed drops.
- **Upgrade repairs for 7.0.x migrations.** C-9: permission rows match the shipped seed, in both directions, plus rows of the project's own that a 7.0.0 migration removed although their script is still there (since changed in 7.2.0: C-9 to C-11 run on every upgrade, and C-9 restores only rows a migration record names); `defaultMode` is raised as a question and never changed without an answer. C-10: seeded root files carry no copy-install lines, a `.gitignore` or `.gitattributes` line the migration dropped comes back, and a migration record git still tracks is flagged. C-11: the project's own files name toolkit commands, skills and agents with the `tk:` prefix. All three are dated 7.1.0, so every 7.0.x project has them in range on its first upgrade.
- **`gen-media.js --prompt-file`,** so a prompt holding `$`, backticks or quotes arrives byte for byte.
- **Tests:** `test-session-start.js`, `test-env-local.js` and `test-release-check.js` are new.

### Changed

- **C-7 runs on every upgrade** and fires only when the rules file's text (stamp line aside) differs from the shipped seed. `--stamp` also moves the stamp of a rules file whose text still matches, and never lowers a recorded version.
- **`/tk:setup`** recognizes a copy-install from before the manifest by its rules-file stamp, sweeps the root helper scripts those installs left, and treats `VERSION` as the toolkit's only when the install wrote it. It merges `.gitattributes` and `artifacts/README.md` instead of replacing your lines, keeps `version` current on a plugin re-run, and prints an undo line on every run that changes files, ordered so that following it restores the tree (the tests run it). The migration record keeps a count of removed permission rows, not the rows, and is gitignored.
- **The build** keeps project-meaning references as project paths through a `SITE_OVERRIDES` table that fails when a listed phrase disappears, quotes every inline `cat` of a `${CLAUDE_PLUGIN_ROOT}` path (unquoted, a plugin root with a space inlined nothing), scopes `/review-*` and `/ask-*` names, and fails when `plugin/seed/` carries a copy-install path or ignores the state file.
- **Every receipt `upgrade-audit.js` writes** single-quotes its arguments; C-5's receipt accepts any indentation and CRLF, as its detector does; C-6 no longer presents a diff against the current plugin as the project's edit.
- **Issue and PR commands** take a single-quoted title and, on GitHub, a `--body-file` in a fresh `mktemp -d` folder; never double quotes and never `$(...)`, which asks for approval even when the command is allowed. Plan, explore, review and debate data files use per-run names, and compound receipts are wrapped in `{ ...; }` before their output is redirected.
- **The permission table in `toolkit-reference.md`** matches the rows setup writes, and a build test keeps the two from drifting.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review`, then `claude plugin update tk@llm-peer-review`, and restart Claude Code (the version notice runs at session start). A project that also has a project-scope install entry updates it from that project with `claude plugin update tk@llm-peer-review --scope project`. Then run `/tk:upgrade` in each project; the session notice names each project that is behind.

**The conventions this release introduces:** C-9 permission rows match the shipped seed; C-10 seeded root files carry no copy-install lines; C-11 toolkit names carry the `tk:` scope. C-7 now runs on every upgrade. A project migrated on 7.0.x should expect findings from all four; `defaultMode` is asked about, never auto-fixed.

**Other editors:** re-run `setup.sh` or `setup.ps1`; it now copies `env-local.js` beside the debate scripts.

**Maintainers:** run `bash scripts/setup/install-hooks.sh` once per clone, then follow the release order in `CONTRIBUTING.md`.

### Notes on what was deliberately left out

- **Rollback and collaborator docs, and `autoUpdate`,** the rest of #175, are deferred (since changed in 7.2.0: all three are documented).
- **The commands finder on a project's own commands** is fixed in the build but not yet proven end to end: the verification scenario's change was small enough that the review size gate reviewed it inline, by design (since changed in 7.2.0: the review chained from `/execute` sees committed work).
- **On GitLab, creating an issue or merge request still stops for one approval** when its body has lines starting with `#`: `glab` has no body-file flag, and a multi-line single-quoted body is not auto-approved (since changed in 7.2.0: bodies go through `--description-file`, with the inline form as the fallback).
- **Known gaps, left for later releases:** C-9's lost-rows check is not limited to 7.0.0 records, C-10's stale-line predicates are narrow, C-11 skips `LESSONS.md`, and a plugin-mode setup re-run rewrites `settings.local.json` without a backup (since changed in 7.2.0: all four are fixed).

**Suites at the tag:** build-plugin 124, setup-project 227, upgrade-audit 211, session-start 97, env-local 52, release-check 140, pre-push-check 77, render-html 308, correction-ledger 59, gen-media 133 checks; installer guarantees 149.

---

## v7.0.1 - The Tripwire Reads Mail Links (2026-09-13)

**A patch on top of v7.0.0, which stays additive on v6.0.0 (#168).** Nothing here changes how the loop runs. The pre-push tripwire stops treating a mail client's mangled link as a password, and the fixes committed on `main` after the v7.0.0 tag ship in a version, so existing plugin installs receive them.

### Why

Some mail clients linkify an address that is already a `mailto:` link and write `https://mailto:user@example.com`. The tripwire's `url-with-credentials` pattern reads that as username `mailto`, password `user`, at `example.com`, and blocks the push. A downstream project carried a local patch for it, but the plugin does not keep locally edited toolkit files and the tripwire has no allow-list, so the fix was lost on every upgrade. It had to ship.

The second reason is the version itself. A plugin install updates only when the version changes, so the fixes listed under v7.0.0's "Fixed on `main` after the tag" never reached an existing 7.0.0 install. This bump delivers them.

### Fixed

- **A mangled `mailto:` or `tel:` link no longer blocks a push.** Right after `://` the pattern now skips exactly `mailto:` or `tel:`, in any case. The word must be followed by its colon, so a real username that only starts with one, such as `mailtoadmin` or `telco`, is still caught, and a real credential on the same line as a mangled link still blocks and is still masked in the report. Masking needed no change: it is built from the same pattern list.
- **The receipt masker in `render-html.js` names the one deliberate difference.** Its comment said to keep its patterns in step with the tripwire's; it keeps the broader URL pattern on purpose, because over-masking a mail link on a published page costs nothing. Found by this cycle's review.
- **Every fix listed under v7.0.0's "Fixed on `main` after the tag"** now ships in a tagged version.

### Notes on what was deliberately left out

- **A real credential whose username is exactly `mailto` or `tel` is missed.** It has the same shape as a mangled link, so no pattern can separate the two. The concession is written beside the pattern.
- **The skip applies after any scheme, not only `http` and `https`.** The review raised it; the audit judged a database login named exactly `mailto` or `tel` too unlikely to matter. It stays open as a note rather than a change.

### Upgrading

**Claude Code users:** `claude plugin marketplace update llm-peer-review && claude plugin update tk@llm-peer-review`, restart or `/reload-plugins`, then `/tk:upgrade` in each project. No convention changed, so the audit has nothing new to check. **Other editors:** re-run `setup.sh` or `setup.ps1` to replace the tripwire.

**Suites on `main`:** build-plugin 56, setup-project 41, upgrade-audit 28, pre-push-check 50, render-html 308, correction-ledger 59, gen-media 89 checks. The tripwire's seven new checks were proven by putting the old pattern back: exactly the three that show the fix failed.

---

## v7.0.0 - The Plugin, Typed Finders, and the Upgrade Audit (2026-09-12)

**A major release on top of v6.3.3 (#167). The loop itself is unchanged; what changed is how the toolkit reaches a project and how a review carries its expertise.** Claude Code users install the toolkit as a plugin and stop copying files; every review dispatch goes to a typed agent that already knows its job; and an upgrade audits the project's own files instead of overwriting them.

### Why

Two reliability problems sat underneath a cost complaint. The `/review` orchestrator hand-pasted each specialist's manual into every dispatch (four specialists, roughly 24,000 pasted words on top of the 13,600 it had inlined for itself), and those pasted words lived in the parent transcript, where auto-compaction keeps only the first 5,000 tokens of each invoked skill: a review that compacted mid-run lost its own instructions. The M2 skeptics and M3 verifiers had no agent type at all and landed on `general-purpose`, Edit tool included. Meanwhile the copy-install had an upgrade story that came down to "re-run setup and hope your customizations survive": the installer's manifest gate caught edits to toolkit files, but nothing looked at the project's own commands to see whether they still worked against the new version. Five downstream repositories on this machine showed every shape: one with four custom commands and four custom agents carrying twenty-two path pointers into toolkit files, one with two local edits to a toolkit script.

Claude Code plugins settle the delivery half: a plugin ships commands, skills, agents, hooks, and scripts read-only from a versioned cache, updates in one command, installs its own npm dependencies from its lockfile, and cannot ship rules files or settings, which is exactly the boundary between what the toolkit owns and what a project owns. Agent frontmatter settles the dispatch half: a `skills:` line preloads a skill into the subagent byte for byte, and its inline-cats resolve there, so a per-kind finder can be a thin agent that loads the existing criteria rather than a prose translation of them.

### Added

- **The plugin.** `.claude-plugin/marketplace.json` makes this repository the marketplace; `scripts/build-plugin.js` emits `plugin/` from `.claude/` (commands, agents, skills with their shells, the runtime scripts, the package files at the plugin root, a `seed/` folder, `managed-paths.json`, a SessionStart hook that links `~/.claude/plugins/data/tk-llm-peer-review/current` to the installed version, and `plugin.json` versioned from `VERSION`), rewriting every `.claude/...` reference to `${CLAUDE_PLUGIN_ROOT}`, every dispatch and Skill reference to the plugin's scoped name, and injecting `allowed-tools` for the scripts each command runs, collected by following its inline-cat chains. `--check` fails when the committed `plugin/` is stale; the pre-push tripwire runs it. The plugin is named `tk`, so commands are `/tk:explore`, `/tk:review`, and so on: a plugin's commands, skills, and agents resolve only under their scoped names (verified in Step 1; bare names reach project files only).
- **Eight typed finders**, `review-<kind>-finder` for code, ux, copy, security, plan, deps, commands, and browser. Each preloads its `review-<kind>-criteria` skill (the specialist's How to Review body, reading budget, severity anchors, finding ids, and the finding contract) and the `dispatch-contract` skill (single pass, JSONL out, never audits its own findings) through its `skills:` line, runs at high effort on the session model, and declares no edit tools (Bash only for the browser and dependency finders, which run tooling). `/review` dispatches them with project context, file excerpts, and run notes only. `review-full` fans out to the code, plan, ux, and security finders.
- **`audit-skeptic` and `fix-verifier`**, the typed judges M2 and M3 name: no Edit, Write, or NotebookEdit, high effort, session model, each quoting its instruction verbatim from the loop fragment. **`plan-critic`** scores a plan out of 10 from a fresh context (Read only, never told the round or the target) and `/create-plan` fixes its gaps for up to two rounds before the approval stop.
- **`/setup`** (`scripts/setup-project.js`, 40 checks): seeds a fresh project (write-when-absent files, line-merged `.gitignore`, key-merged marketplace pointer and permissions, `.claude/.toolkit-state.json`) or migrates a copy-install (classifies every managed file against the installer's manifest hash, pages on locally modified ones, backs up, removes, reseeds, strips dead permission rows and the stale `.claude/scripts/node_modules`, records `.claude/.toolkit-migration.json`), and hands a migration off to `/upgrade`. Refuses a dirty tree without `--force`; reports in the installer's dry-run shape and ends with the one-line undo.
- **`/upgrade`** and **the conventions document** (`skills/shared/conventions.md`, linked from `docs/CONVENTIONS.md`; `scripts/upgrade-audit.js`, 26 checks). A convention is a countable unit: id, since-version, scope, detector, the looks-behind signal, and the fix shape. The script selects the entries in the range (last audited version, plugin version], inventories the files the project owns, and emits candidate findings as JSONL with a grep receipt each; the skill judges the one `manual` convention itself, runs the M2 audit with `audit-skeptic`, pages once with the batch of prompt files, fixes, re-verifies with the same detector, runs one sample `/review`, stamps the state file, and chains into `/document`. The migration from a copy-install is the same run with the range starting at the copy-install's version.
- **`design-rules` as a named skill**, so `/explore` and `/execute` load the design workflow by name when their design step fires.
- **`skills/shared/dispatch-format.md`** (the JSONL finding format, inlined by both the orchestrator and the dispatch contract), **`finding-contract.md`** and **`report-format.md`** (the two halves of the former `output-template.md`: what a finding contains, preloaded into finders, and the report a runner writes), **`criteria-<kind>.md`** (each specialist's How to Review body, inlined by the direct-run skill and the preloadable criteria skill alike, moved with a byte check).

### Changed

- **`.claude/rules/toolkit.md` is a short seed** (the critical rules, the workflow line, git and self-service in a paragraph each, a pointer): the long manual moved to `skills/shared/toolkit-reference.md`, and `.claude/rules/html-outputs.md` moved to `skills/shared/html-outputs.md`, inlined by the eighteen commands and skills that render HTML instead of loading every turn. Both keep their version stamps; `bump-version.sh`, both installers, and `CONTRIBUTING.md` follow.
- **`/review` Phase 2** no longer reads skill files or pastes criteria, roles, the review lens, or the single-pass contract. Phase 4 names `audit-skeptic`; the fix loop names `fix-verifier`. The debate scripts read the two new template fragments.
- **`model-routing.md`** lists every agent with model, effort, tools, and caller; the fallback rule starts with `/reload-plugins` (an agent added mid-session is not dispatchable until the session reloads it, verified twice) and says what to paste when falling back to `general-purpose`.
- **`/worktree`** knows the plugin owns the toolkit's dependencies, so a new worktree installs nothing for them.
- **`review-finder` is deprecated**, kept whole for one release because downstream commands dispatch it by name; removed in 8.0.
- **The pre-push tripwire** exempts its own committed plugin copy and runs the plugin build check.
- **The installer scripts** print one line pointing Claude Code users at the plugin, retarget the two moved rules files, and stamp them where they now live.

### Upgrading

**Claude Code users:** `/plugin marketplace add mayankmankhand/llm-peer-review`, `/plugin install tk@llm-peer-review`, restart or `/reload-plugins`, then `/tk:setup` in each project. A copy-install migrates on that run and hands off to `/tk:upgrade`. API keys move to `~/.claude/plugins/.env.local` or the environment: the scripts read upward from the plugin cache and stop one level short of `~/.claude/.env.local`, measured in Step 1; a good moment to rotate them.

**The conventions this release introduces**, each audited by `/tk:upgrade` with a receipt: C-1 refer to toolkit pieces by name, never by path; C-2 a dispatch names a typed agent (`review-finder` deprecated); C-3 criteria reach a worker by preload, not by paste; C-4 every agent declares an output contract; C-5 finders and judges carry no edit tools; C-6 toolkit scripts are upstream-only; C-7 seeded files carry the current stamp; C-8 permissions point at the plugin, not at removed scripts.

**Other editors:** re-run `setup.sh` or `setup.ps1` as before. The two moved rules files land under `.claude/skills/shared/`; a project's old `.claude/rules/html-outputs.md` stays until the plugin migration removes it, and is listed as managed.

**Suites on `main`:** build-plugin 54, setup-project 40, upgrade-audit 26, pre-push-check 40, render-html 308, correction-ledger 59, gen-media 89 checks.

### Fixed on `main` after the tag

- **A project that already commits `.claude/settings.json` paged on its first `/tk:setup`.** `claude plugin install -s project` adds its entry to that file moments before setup runs, and the migration is meant to ignore exactly that change. It read the git status through a helper that trims its output, which strips the leading space from a first line like ` M .claude/settings.json` and shifts the columns, so a *tracked* settings file never matched the exemption and the run stopped with "commit or stash your changes first". Nothing was written when it paged, and `--force` proceeded normally; an *untracked* settings file, the case both live migrations had, was always fine. The status is now read NUL-separated and untrimmed.
- **The release notes above claimed 38 setup checks passing.** At the tag, two of those 38 were failing: they had been written against the manifest-less fixture, which pages on provenance no matter what, so they could never pass, and the failure summary was misread as passing lines. They are rewritten on the right fixture, together with a third check proving that another uncommitted file still pages, for 40 green.
- **`/tk:setup` and `/tk:upgrade` treated permission rows for your own scripts as dead.** Every `Bash(node .claude/scripts/...)` row matched, so setup deleted the row for a script the project wrote itself and the audit flagged it. A row is now dead only when it has a legacy toolkit shape or names a script the project will not have once setup's removals are done. The audit's receipt now lists exactly the dead rows, quoted for the shell.
- **The maintainer's pre-push plugin check read the working folder instead of the commit.** A `plugin/` rebuilt but not committed let a stale commit through, and an unrelated uncommitted edit could block a fresh one. It now exports the committed tree at `HEAD` to a temporary folder, checks that, and removes the folder. It still runs only in the toolkit repository.
- **Migrating a copy-install from before v5.5.0 left behind files the toolkit had since renamed or deleted,** reported as your own custom files. The shipped managed-paths list now also carries the thirteen paths earlier releases shipped and the source has since dropped (`scripts/historical-managed-paths.txt`).
- **Docs corrected by the release review:** Requirements names the tested platform and the native Windows link caveat; both migration sections say to copy the API keys to `~/.claude/plugins/.env.local` or export them; the rules seed is described as written only when missing; the update sections say "stops to ask" instead of "page"; the manual copy-install sections sit under the copy-install heading; API-KEYS names the file to open; `docs/CONVENTIONS.md` is written for the reader; AGENT-SETUP's old-CLAUDE.md steps point at the right step.
- **Prompt text corrected by the release review:** the finder fallback in `/review` and in the model routing fragment pastes the shared criteria and contract fragments, not the skill files, whose include lines do not expand when pasted; `/tk:upgrade` holds its commit until the sample review has seen the fixes, and its step cross-references point at the right steps; the design seed-script advice names the plugin's own permission and `/reload-plugins`; the rules seed says setup merges and prunes the permissions list in `settings.local.json`; convention C-7's fix says to delete the rules file and run `/setup`.
- Installs from `main` get these fixes. An existing 7.0.0 install picks them up with v7.0.1.

**Suites on `main` after these fixes:** build-plugin 56, setup-project 41, upgrade-audit 28, pre-push-check 43, render-html 308, correction-ledger 59, gen-media 89 checks; installer guarantees hold.

---

## v6.3.3 - The Tripwire Learns GitLab (2026-09-05)

**A patch on top of v6.3.2, which stays additive on v6.3.0 over v6.0.0 (#164).** Nothing here changes how the loop runs. The M11 pre-push tripwire learns six credential formats it could not see, and gains the test file it never had. Re-run `setup.sh` (or `setup.ps1`) to pick it up.

### Why

The tripwire caught AWS, GitHub, Google, Slack and OpenAI credentials and had no pattern for `glpat-`, the GitLab personal access token. On a GitLab-hosted install that is the single most likely credential to appear in the tree, because the toolkit itself authenticates with `glab`. A measurement made this concrete: six credentials committed to a throwaway repository under innocuous key names produced exactly one hit.

The generic `secret-assignment` fallback was not the safety net it looked like. It matches only when a value is **both** quoted **and** sitting under a recognized key name, and the shapes that actually occur fail both halves: an unquoted `token: glpat-...` as `glab` writes it, an `export GITLAB_TOKEN=`, an `.npmrc` `_authToken=` line, a bare JWT with no key name at all.

### Added

- **Six patterns.** `gitlab-pat` for `glpat-`, `gitlab-token` for GitLab's deploy, runner, service-account, pipeline-trigger and cluster-agent tokens, `npm-token` for npm access tokens, `pypi-token` for PyPI publish tokens, `jwt` for JSON Web Tokens, and `netrc-record` for a netrc credential record pasted somewhere that is not a `.netrc`. Nine patterns become fifteen. `pypi-token` and the credential-shape requirement on `netrc-record` were both added by this cycle's own review, not by the original change.
- **`.netrc` and `_netrc` are never-push files.** A committed netrc is entirely credentials, so there is no line to match and the name is the check.
- **`scripts/test-pre-push-check.js`, 31 checks.** The tripwire was the only runtime script with no test file, and it is the security-critical one. Each new pattern gets a hit and a near-miss, both real false-positive sentences are pinned, and the `.netrc` filename check, its base exemption, whole-line masking and the 0/1/2 exit contract are covered.

### Notes on what was deliberately left out

- **No `anthropic-key` pattern.** `sk-ant-` already matches the existing `openai-key` pattern, and since one report line is emitted per matching pattern, adding it would report every Anthropic key twice for no new detection.
- **`.npmrc` and `.pypirc` are not never-push files.** Both are routinely committed with no credential in them, so flagging them by name would block ordinary pushes and train the "push anyway" reflex the tripwire exists to prevent. Their token lines are caught by `npm-token` and `pypi-token` instead, one pattern per registry, because the two formats share nothing. An earlier draft of this section claimed `npm-token` covered both; it does not, and the review caught it.
- **`netrc-record` needs two things at once**: the record shape, and a value that looks like a credential (eight characters or more, with at least one digit). The shape alone was not enough. The first version shipped in this cycle matched "The login and password fields are required.", because any filler word satisfies the middle slot and any six-letter word satisfies the value; the review caught it and five such sentences are now pinned as tests. The cost is that a bare `password <value>` line, and a real credential of eight-plus letters carrying no digit, are both missed. A file actually named `.netrc` is caught by name whatever it contains.

### Upgrading

Nothing to migrate. Re-running setup replaces `.claude/scripts/pre-push-check.js`; if you have edited your copy, the installer's manifest gate warns and backs up as usual. One caveat worth knowing: `netrc-record` can still fire on prose that spells a record out with a credential-shaped value in it, so a document showing a realistic example rather than describing one will block a push. Ordinary sign-in documentation no longer trips it.

---

## v6.3.2 - The Standing Cycle Page (2026-09-04)

**A patch on top of v6.3.1, which stays additive on v6.3.0 over v6.0.0 (#163).** Nothing here changes how the loop runs. It gives the cycle summary the treatment the review page got in #161, and closes a wrap-guard gap that five shells were carrying. Re-run `setup.sh` (or `setup.ps1`) to pick it up.

### Why

A cycle summary had the same backlog problem the review page had, and the evidence was sitting on disk: twenty-seven `document-*.html` files, one per run, going back months. Nobody reads the twenty-seventh, because reading one changes nothing about the next. The page also answered the wrong question. Its narrative was real but compressed into a small card, while a forty-path file inventory owned the layout, so the page told you *which files moved* when what you opened it for was *what changed and why*.

### Changed

- **The cycle summary is now one standing page per repository**, at `artifacts/html/cycle.html`, replaced on every `/document` run. It carries a running one-line-per-cycle log beneath the current cycle, so being away for three cycles no longer loses two of them, and it says what changed since you last opened it, naming the cycle the page used to show.
- **The page leads with its narrative.** Before / What changed / Why take the first screen, the cycle's name is the loudest element on the page, and the file inventory moves to the bottom where a mechanical record belongs. `Why` is routed from the `### Why` section `/document` already writes into this changelog, rather than composed twice.
- **A cycle may carry one diagram**, as self-contained inline SVG, when it has a flow worth drawing. Most cycles will have none. Anything that does not parse as SVG is dropped without touching the rest of the page.

### Fixed

- **Five shells had no wrap guard** (plan, document, explore, audit, docview), recorded as open in the v6.3.1 notes below. One unbroken URL, hash, or file path pushed the whole page sideways. The guard now lives once on `body` in `tokens.css`: `overflow-wrap` is inherited, so it covers all seven shells and any added later, and the gap cannot reopen.
- **The commit chart painted over the note above it.** `.chart` had a fixed `height`, so a bar plus its two-line label overflowed upward with `align-items:flex-end`. Found by the design critic, not by a test.

### Upgrading

Your existing `document-*.html` files are inert and safe to delete; `artifacts/html/` is gitignored, so they never left your machine. Nothing else is needed and there is no migration script: the next `/document` writes the standing page under a name no repository has used before. That naming is deliberate. `--name` feeds both the filename and the artifact index key, and the timestamped pages already own `document`, so the standing page is named `cycle` to keep a stale index row from capturing it.

---

## v6.3.1 - The Page That Can Go Empty (2026-09-03)

**A patch on top of v6.3.0, which stays additive on v6.2.0 over v6.0.0 (#162).** Nothing here changes how the loop runs. It makes two of v6.3.0's headline promises true in a real run and closes the defects its review found. Re-run `setup.sh` (or `setup.ps1`) to pick it up.

### Fixed

- **The evidence on the page is now written by the audit, not typed by hand.** v6.3.0's renderer read a check's output from a file, but nothing in the review orchestrator wrote that file: on the release's own first run, every receipt that reached the page had been typed. The audit now saves each check's output to `reports/receipts/<run-stamp>/` as it runs, with the form shared by the orchestrator and every directly typed `/review-*` skill, and the renderer accepts a receipt file only from that folder: a plain file, under 64 KB, resolved through real paths so a symlink out of the folder is refused. Secret-shaped tokens in a receipt are masked before rendering, with the same patterns the push tripwire scans for.
- **The standing review page is rendered once per run, after the auto-fix loop.** It used to be published before any fix, so it showed as open the findings the loop fixed minutes later and its "What I already fixed" list was always empty. It now shows what the loop fixed, with the check that confirmed each fix, and what it left open, and the loop's digest is appended to the markdown report so the fixes survive a cleared chat. The page renders whenever the run has findings or the page already exists, so a clean run can take it to empty; the "3 or more findings" gate no longer applies to it.
- **A focused single-lens run merges into the standing page instead of overwriting it.** A payload names the lenses that ran; the renderer carries the other lenses' open findings forward, marked, renumbered after this run's IDs, and names a carried blocker in the bottom line rather than reporting them resolved. The whole-repo security audit has its own lens token, so a later change-scoped security review cannot resolve audit findings it never re-examined.
- **Six renderer edge cases** from the v6.3.0 review: an exit line past the six-line cut, or glued to output that ended without a newline, still sets the exit code; the audited-out log obeys the receipt and label rules; an unreadable previous page is reported as such rather than as a first run; a Block is never demoted while a lower finding renders in full; and a finding's identity no longer includes its line number, so a moved line is neither new nor resolved.
- **Drift from the four-field retirement** in README, the CHANGELOG rollup, the review fragment, the rules file, the debate shell and fragment, the two debate scripts, and the ten skills' render line, which now all name the standing page. The plan page is republished after `/execute` re-renders it.

### Notes from the cycle

- The renderer suite went from 266 to 292 checks. Every new assertion failed before its fix, and the plan-status assertions now read the markup the shell's own script renders in a stub DOM rather than echoing the payload.
- The cycle's review ran the new receipts pipeline for real: 21 findings, 21 saved receipt files, 15 survivors fixed and re-verified in the same run, and the standing page's first empty state.
- Open from that review's split notes, never findings: a carried receipt's heading still reads as fresh, the README names the finding contract once, and the five shells this cycle did not touch carry no wrap guard.

---

## v6.3.0 - Earn the Second Sentence (2026-09-03)

**Additive on top of v6.2.0, which is additive on v6.1.x over v6.0.0 (#161).** Nothing here changes how the loop runs: `/review` still chains from `/execute` and hands off to `/document` on its own, with the same two brakes. What changes is what a finding says and where the page lives. v6.0.0 is still the release to read first when upgrading from v5.x. Re-run `setup.sh` (or `setup.ps1`) to pick it up.

### Why

The toolkit had generated roughly 24 review pages averaging 2,359 words of reader-facing prose, and they were not being read. A 24-agent research pass (compiler diagnostics, scanner and test reporters, Lighthouse, alert-fatigue literature, BLUF and plain-language standards, typographic hierarchy) found the cause was not the layout. The four-field template mandated four fields whether or not there were four things to say, and its skip rule said anything not worth four fields should not be reported at all. The only way to report a small true thing was to inflate it: "Why it matters" and "Example" were half of every page, and "Why it matters" opened on a file path rather than a consequence in 42% of cases.

### Changed

- **The finding contract.** Sentence one, 18 words, opens with the severity spelled out (`Blocks.` / `Should fix.` / `Optional.`) and carries the defect and its consequence through a harm verb from a closed list. Sentence two, 22 words, only if it answers who is hit, when it fires, or why now. A fix line, 20 words, stating a cost and naming both options. Confidence lives in the main verb, and eleven hedge phrases are banned by name. No rule IDs, hashes, flags, function names or file paths in open prose. **The skip rule is inverted:** a finding must survive compression to one sentence with an honest harm verb, so the small true thing gets reported and the thing needing a paragraph to sound important does not.
- **Caps are code, not prompt prose.** An 800-word budget inlined into nine skills and a "one line" spec for the headline were both ignored by the measured output, three attempts running. `render-html.js` now counts the words, reports every violation to stderr before the link is handed over, and enforces the page budget by demoting the lowest-ranked findings to one-line rows. Nothing is truncated and nothing is dropped.
- **Findings are ranked by locus, meaning whether only a human can answer the finding, rather than by the severity label** that `severity-anchors.md` already calls unreliable in both directions. Specialist groups collapse into one ranked list; a real artifact had rendered a Suggest above eight Warns.
- **One standing review page per repository.** The review artifact joins plan and docview in the identity-keyed row: `--stable`, replaced in place, carrying only what is open. Before overwriting, the renderer reads the page it is replacing and says what is new, what is still open and what has been resolved, so a finding you already saw stops presenting itself as news, and a page with nothing left says so. The markdown stays timestamped, because that one is the archive.
- **The review markdown is written to disk** at `reports/review-<who>-<timestamp>.md`. Every cut above is justified by "the long fields survive in the markdown", and nothing wrote that file: the report was chat scrollback, lost on a clear.
- **The plan page shows real status.** Steps carry `todo` / `doing` / `done` and `/execute` re-renders as it goes. One plan page had sat beside a markdown file recording 62 completed checkboxes while showing every step as not started.

### Added

- **Evidence on the page, for the first time.** Every finding already carried a runnable check that the audit executed and then threw away. Its output now has a typed slot, rendered through `textContent` into a monospace block: it could not ride the old field path, which uses `innerHTML` and eats the characters machine output is made of. The renderer reads those bytes off disk itself, and stdout supplied inline with no file behind it is refused, because model-typed text wearing machine output's clothes is worse than no receipt at all.
- **A first screen.** The page opens on a bottom line in display type (is it safe to ship, the one other thing that matters, what happens next), a disposition sentence of counts, and the base-rate lists that make a short findings list believable: what was already fixed, and what could not be checked. The audited-out log moves behind the page's one and only disclosure; nothing decision-relevant is ever collapsed.
- **A wider type scale.** Body 16px to 17px, a display step above h1, weights opened from 500/600 to 400/700, and `--measure`. The old scale spent 17 of its 25 sizes below body size with 1.34x of headroom above it, which is a plateau rather than a hierarchy. Colors and spacing are untouched. Two long-standing errors in `html-look.md` are corrected against the code.
- **18 new assertions** in `scripts/test-render-html.js` (266 total, up from 248) covering what a prompt cannot enforce: a receipt carrying `<` and `&` surviving rendering, inline stdout being refused, a missing receipt degrading rather than failing, the retired labels being dropped with a named error, demotion instead of truncation, locus outranking severity, and the standing page reporting new, carried and resolved across runs.

### Removed

- **The 5px severity rail and the severity badge**, now that the severity word leads the sentence: it survives copy-paste, greyscale and peripheral vision, and 5px of color did none of those. The badge still renders for a finding whose text does not carry the word, so an older payload never loses severity.
- **The blanket carve-out** in `design-rules.md` that exempted the toolkit's own look from design work. It is state `exists` with the normal allowed-variance rules, which is where the protection belongs; a blanket exemption also blocked fixing the look when it was measurably failing its reader.

### Notes from the cycle

- Re-rendering the three largest real past payloads through the new pipeline, with no rewriting of their prose, cuts them **60%, 67% and 80%**.
- The design critic scored the page 5/10 then 6/10 under the M15 bound for load level improve, and caught two real defects rather than opinions: findings were still bordered cards the direction had rejected, and the receipt echoed its command and exit line twice. Gaps left at the bound are recorded in the plan.
- Three measurements quoted early in the cycle were wrong and were corrected: stripping HTML tags with a regex left the contents of the `<style>` and `<script>` blocks in the word counts. The review page average is 2,359 words, not 3,890, and the plan HTML is 21% *shorter* than its markdown, not 60% longer.
- The research recommended a third change that is **not** in this release: moving the one to three real decisions out of the artifact and into the terminal at a pause. The chain is unchanged, and verified so.

---

## v6.2.0 - The Design Workflow (2026-09-02)

**Additive on top of v6.1.1, which stays a patch on v6.1.0 over v6.0.0 (#160).** Nothing here changes how the loop runs; it adds a design step to it. v6.0.0 is still the release to read first when upgrading from v5.x. Re-run `setup.sh` (or `setup.ps1`) to pick it up.

### Added

- **A design workflow that follows Techniques 1 to 6 of Anshu Chimala's "How to turn your AI into a world-class designer".** When a feature has a look, `/explore` runs a named "Design exploration" step: it checks whether the repo already has a design system (detection signals, then one confirmation, remembered in a user-owned `DESIGN-PROFILE.md`) and sets a load level (none, improve, new). New work gets an idea list you react to, three directions seeded from random strings, three working prototypes side by side in the playground to pick from, and then, in `/execute`, a fresh-context design critic that scores each round until the design clears 9/10 or the round budget runs out. Improve gets one critic pass plus polish. A repo with a design system keeps it: only layout, composition, motion, and copy vary inside one, and going further pages you. Every mechanic lives once in `.claude/skills/shared/design-rules.md`; `/explore`, `/create-plan`, `/execute`, `/document`, and the playground skill cite it. The toolkit's own artifact look is untouched.
- **M15, the design loop bound.** A round is one screenshot, one critic dispatch, and one fix pass with the polish checklist inside it; new work gets up to 5 rounds with a converging check after round 2, improve gets 2; every round is checkpointed and the best-scoring one is kept; running out is a digest entry, never a hard stop. Media and divergence asks are M1 pages exempt from the page cap. Rationale in `docs/HITL-MAP.md`.
- **`gen-media.js`** (`.claude/scripts/`, dependency-free, Node 18+): `--kind seed` prints the random string the directions are derived from; `image`, `video`, and `matte` generate media behind your own keys in `.env.local` (images reuse `OPENAI_API_KEY` or `GEMINI_API_KEY`, video and matting take a new optional `FAL_KEY`). With no key it exits 2 with a ready-to-paste prompt and the file to paste back. A submitted fal.ai job that is not collected exits 3 with a request id, and `--request-id` collects it later without paying twice. Sandboxed tests (`scripts/test-gen-media.js`, 89 assertions) run without a network or a key. The pre-push tripwire now recognises the fal.ai key shape.
- **`design-critic`**, a fourth worker in `.claude/agents/`: Read only, no model pin (a scoring critic whose verdict is final is a judge, and judges inherit), given one screenshot and the fixed contract, returning `Score: N/10` and the gaps.
- **`DESIGN-PROFILE.md`, seeded once by both installers** from `.claude/skills/shared/design-profile-template.md` and never overwritten, like `CLAUDE.md` and `LESSONS.md`. Scenario 22 in both installer suites covers the seed-once behavior and the new managed script.
- **Guides:** README introduces the workflow under `/explore` and lists the new file, script, agent, and key everywhere it inventories them; API-KEYS gains a "Media Generation (optional)" section; SETUP and AGENT-SETUP name the optional key.

### Notes from the cycle's review

- The review of this cycle caught 14 issues that were fixed before anything was pushed: the test's fake keys were shaped like real ones and tripped the toolkit's own tripwire (now assembled at runtime, and the local history was replayed so no commit ever carried a key shape); the resume promise had no flag behind it; failures after a fal.ai submission dropped the request id; the output directory was checked only after the provider was paid; polish was placed in a "last round" the loop cannot know in advance; the critic contract asked for text its own return shape had no room for; and nobody was assigned to build the prototypes the playground lays out.
- Technique 7 onward is not adopted yet. `/review-ux` is deliberately unchanged.

---

## v6.1.1 - Plan Page Regression Fix (2026-09-01)

**A patch on top of v6.1.0, which stays additive on top of v6.0.0.** Nothing here changes behavior; it fixes one v6.1.0 regression and adds the guard that would have caught it. Re-run `setup.sh` (or `setup.ps1`) to pick up the fixed shell.

### Fixed

- **Every rendered plan page opened with a wall of schema text above its title (#159).** v6.1.0's hosted-URL stamp was documented inside `plan-shell.html`'s header comment by writing the stamp out as a literal HTML comment. HTML comments do not nest, so that literal closing marker ended the shell's own header comment at line 18, and the remaining 77 lines of schema documentation rendered as visible text on every plan page `/create-plan` produced. The paragraph now describes the stamp in prose, with a sentence saying why it is not written literally. The other six shells were never affected. Reported, bisected across v5.5.0, v6.0.0, and v6.1.0, and diagnosed to the line by @sqmayank, who also supplied a negative-tested guard implementation; the toolkit folded that guard into its existing suite rather than shipping a second test entry point.

### Added

- **Two guards, because the bug was invisible to every layer that existed.** The defect read as a comment to anyone scanning the source, rendered without complaint (the helper only checked its two placeholders), and no test read the shells. Now `render-html.js` refuses to render a shell whose comments do not open once and close once (a nested opener, a stray closer typed into the prose, or a comment that never closes: each ends the header early with the same symptom), naming the shell, the line, and which defect it found. That is the layer that protects a downstream project that hand-edits a shell. And `scripts/test-render-html.js` renders all seven shells through that guard (the real one, not a copy of its logic), asserts each placeholder appears exactly once and the render-data island is present, reads every rendered page the way a browser does to assert it paints no static text and that the header documentation never survives comment-stripping, and runs a copied helper against a shell broken all three ways to prove each refusal fires. The suite grows from 188 to 248 checks; the new checks were mutation-tested by restoring the bug, and separately by the stray-closer variant, and confirming the suite fails naming `plan-shell.html:18` both times. The review of this cycle caught that the first version of the guard only knew the nested case and that the first page check passed by a coincidence of the header's wording; both were fixed before this note was written.
- **The three-vote audit can downgrade instead of kill (#158, added to this release on 2026-09-02).** M2's tier-3 vote had two outcomes, `STANDS` and `REFUTED`, and `REFUTED` meant logged and never fixed, so a skeptic who thought a Block was real but over-called had no way to say so: in the #155/#156 review two real Blocks died 3/3 on severity alone and were fixed only because a human overrode the rule. Each voter now returns one of `STANDS`, `DOWNGRADE Warn`, `DOWNGRADE Suggest`, or `REFUTED`. The runner tallies in a fixed order: two or more `REFUTED` kills; otherwise two or more `STANDS` keeps the Block; otherwise the finding survives at the higher level the downgrade ballots named, keeps its R-ID, skips tier 2, and its Receipt row says "downgraded from Block" with the ballots. A downgrade ballot must name which Block condition fails (normal-action reach, harm beyond the triggering user, no workaround), or it counts as `STANDS`; that is what keeps the new verdict from becoming a soft vote. Any skeptic that refutes a finding can also attach one `split:` line naming a true sub-claim inside it, which the report lists under Audited out as an open digest item, never as a finding. Tier 2 is unchanged. The review of this addition caught that the two-ballot fallback (one voter failed twice) still described only the old outcomes, so a lone STANDS plus DOWNGRADE pair would have moved a Block on one ballot; it now downgrades only when both remaining ballots downgrade and otherwise keeps the Block. Files: `hitl-loop.md` (M2), `output-template.md`, `html-render-review.md`, `severity-anchors.md`, and the rationale in `docs/HITL-MAP.md`. Re-run setup to pick up the prompt files.

---

## v6.1.0 - Hosted Viewport + Correction Ledger (2026-09-01)

**Additive on top of v6.0.0, which is still the release to read first.** v6.0.0 (the next section down) is the one that changed behavior: the loop runs auto by default, and nothing in this release changes that. If you are upgrading from v5.x or earlier, read the v6.0.0 notes before these. This release builds on it: the hosted page becomes the primary viewport for every HTML artifact and publishing no longer asks, `/document` gains a correction ledger that `/error-analysis` ranks, the Windows installer catches up with the bash one and both harden upgrades, and the GitLab column is tested end to end. Implements #155, #156, and #157, plus a review of the whole range since v6.0.0 (the items tagged "holistic pass"). Re-run `setup.sh` / `setup.ps1` to pick everything up.

### Added

- **Correction ledger (#157).** `/document` gains a capture stage: it finds the moments you stepped in during the cycle, has a fresh subagent read them cold, and records each one as a row with an open code you write in your own words. A new `/error-analysis` command groups those open codes into categories, counts them, and ranks them. The point is to replace fixing-at-first-sighting with knowing which problems are frequent. `LESSONS.md`'s own capture rule already assumed counting ("the user typed the same correction twice") without having a counter; this is the counter.
- New `.claude/scripts/correction-ledger.js` (dependency-free), `.claude/agents/correction-extractor.md`, and the `/error-analysis` skill, all shipped by the installers. A one-time backfill of older transcripts exists (`--since` on `--candidates`), but it runs only when you ask and only for the repo you name.
- **Every published file carries its hosted URL on line 1 (holistic pass).** Finding the page a local file was published to meant opening the index. Now the file's first line is an HTML comment, `<!-- hosted: <url> -->`, so anyone opening it or grepping the directory finds its page. `artifacts/html/index.jsonl` remains the single record (append-only, one JSON line per publish, keyed to the repository so worktrees share it); the stamp is a derived copy of it. `render-html.js --index-add` writes both, and a new `--index-sync` regenerates every stamp from the newest record per file and prints `index-sync: N stamped, M missing`. Markdown twins (`PLAN-*.md`) are not stamped: Claude reads those.
- **The installer guarantee suites cover the new upgrade behavior (holistic pass).** A guarantee that lives only in prose is a guess, so each new installer behavior listed under Fixed has a check: the bash suite grew from 51 to 129 checks and the PowerShell suite from 51 to 148. Every new check was mutation-tested (the behavior was broken on purpose to confirm the check fails), and the PowerShell suite was run from WSL, through a Windows network path into the Linux filesystem.

### Changed

- **The hosted page is now the primary viewport for HTML artifacts (#155).** Plans, reviews, cycle summaries and the rest are published to a private Claude-hosted page under claude.ai and you get the link; the local browser open is the fallback, used when the session cannot publish (Cursor, or the feature is off). Exactly one viewport opens either way, so you are never handed a bare file path.
- **Publishing no longer asks for consent (holistic pass).** The page is private by default under your own account, and the toolkit never changes a page's sharing setting, so publishing is not an outward-facing send under the loop's always-ask rule (M9). The ask is gone for every artifact type, review and debate included; the local fallback never asked either. What still asks: every other M9 action (prompt-file edits, releases and version bumps, deleting user data, force pushes), any send to a destination other than a private claude.ai page (an issue or PR comment, email, a shared drive), and sharing a page. The rule's other named exemption is unchanged: the pull request `/document` opens at the end of a chained cycle still goes out without a separate ask, and a publish to a private claude.ai page now sits beside it as the second exemption. `/error-analysis` output is never published at all, the M11 pre-push tripwire still scans every push, and `--no-abs` still strips machine-identifying paths from every published page. The trade-off, stated honestly: a review or debate page can hold findings you have not read yet, so Claude says in one clause what such a page contains when it hands you the link. One more thing to know: an update to a `--stable` page (plans, docview) that you have since shared reaches whoever you shared it with.
- **Dark mode.** The shared token file gained a full dark palette, keyed to the viewer's theme, which matters now that these pages are read on someone else's machine. Severity colors are re-derived rather than reused: light-mode badges are white text on the fill, dark-mode badges are near-black text on a lighter fill. Every text-on-surface pairing is measured against WCAG AA rather than assumed.
- **Shells declare `color-scheme` and tint their state surfaces (holistic pass).** Scrollbars and form controls follow the palette instead of staying light in dark mode. On chips, signal and veto tags, NEW/MOD/DEL tags, the version pill, and the recommended-option badge sit on new `-soft` tint tokens that clear AA in both palettes; the vetoed audit card is muted with a surface and full-opacity text (7.03:1 light, 5.81:1 dark) instead of a fade that fell under 4.5:1.

### Fixed

- **Published pages no longer carry the paths that identify your machine (#155).** Five shells turned each file reference into a `vscode://file/<absolute path>` editor link, so a published page disclosed your directory layout and account name; those links were also dead for anyone but you. A publish-bound render now passes `--no-abs`, which drops the editor links and rewrites the repo root and your home directory out of the page text. File references read as repo-relative. Paths elsewhere on the filesystem (`/tmp`, `/usr`) are left alone deliberately - they identify nothing.
- **Browser QA screenshots survive publishing (#155).** `browse.js` returns a filesystem path, which a hosted page cannot read, so published browser reports showed broken images. Images are now inlined as base64 `data:` URIs at render time, under a size budget; anything unreadable or over budget is replaced with a visible note instead of a broken image.
- **The artifact index follows you into a worktree (#155).** It resolved against the current directory, so a worktree got its own empty index and a re-published plan created a duplicate page instead of updating the existing one. It is now keyed to the repository.
- **`/review-ux`'s Research sub-agent can actually search (#155).** It was dispatched to do web search through an agent that grants none, so it returned heuristics indistinguishable from research. The skill now runs the searches itself and passes the results down.
- **`/review` dedup defines which severity a merged finding inherits (#155).** It takes the highest of its sources. Severity routes the audit, so a Block merged down to a Warn would have faced one skeptic where three are required.

- **The GitLab column of `host-cli.md` is now tested, and three defects are fixed (#156).** Every documented `glab` invocation was run against `glab 1.115.0` on a live GitLab repo (~270 issues, 31 merged MRs). Most of the column was correct as written. Three things were not. (1) The merged-MR lookup piped into `jq`, which is not a toolkit dependency and appears in no permission entry or setup doc - on a machine without it the command died with `command not found`, breaking `/document`'s cycle-window detection. It now uses glab's own `--jq` with server-side ordering (`--order merged_at --sort desc`), so it needs no external binary and no client-side sort. (2) The stated reason for that pipe - that `--jq` is a `gh` flag glab lacks - was simply false. (3) The issue-URL anchor rule matched only `/-/issues/<N>`, but GitLab's API returns the canonical URL as `/-/work_items/<N>`, so the documented pattern failed against the API's own output; it now matches either form. Also new: a note that MRs imported from GitHub carry an empty `merge_commit_sha` (29 of 31 in the tested repo), with the `git log --merges` fallback that handles it.
- **Direct `/review-*` runs dedup the way `/review` does (holistic pass).** A skill typed directly (say `/review-code`) that fanned out sub-agents merged their combined findings without a rule for which severity the merged finding keeps. It now keeps the highest severity of its sources, the same rule as the orchestrator, so the M2 audit routes it the same way. While there, `/peer-review` was dropped from `html-outputs.md`'s list of HTML call sites.
- **`setup.ps1` caught up with `setup.sh` (holistic pass).** Three blocks the bash installer already had were missing on Windows: the `settings.local.json` permission merge (adds missing template entries, removes known-stale ones, never touches a project-level `.claude/settings.json`), the legacy `INDEX.md` removal with its `.gitignore` cleanup, and the `.claude/plans/` to `plans/` migration. The practical cost: a Windows upgrade never received new permission entries, such as the ones for `pre-push-check.js` and `correction-ledger.js`. Two defects fixed on the way: a reorder-only edit to a managed file slipped past the overwrite gate, because the diff summary is order-insensitive (the file is now hashed as well), and a failed `package.json` rewrite is now a warning that names the backup instead of silence.
- **Upgrades are harder to leave half-done, on both installers (holistic pass).** The manifest is written to a temp file and renamed into place, so a run that dies mid-write leaves the old manifest rather than a truncated one. The backup folder now also holds the previous `.claude/.toolkit-manifest.json` and the pre-merge `.gitignore` and `.claude/settings.local.json`, so a rollback has everything it needs. A file of yours sitting at a path the toolkit newly ships is treated as locally modified: it gates the run instead of being silently replaced. The upgrade banner is version-neutral and points at `CHANGELOG.md` and `AGENT-SETUP.md` instead of stale v5.0 text. A failed permission merge is reported as a warning and leaves the file unchanged.
- **Nineteen review findings on the installer and stamp work, each landed with a test that failed first (holistic pass).** Stamp containment now normalizes paths and compares real paths on both sides, so a `..` segment or a symlink inside the repo can no longer point a stamp at a file outside it; only `.html` mirrors and plain `https://` URLs are accepted; a stamp that gained CRLF endings is replaced instead of doubled; a leading BOM is dropped; Windows casing is folded. The settings merge no longer depends on a temp directory and installs `settings.local.json` in place, so a symlinked file and its mode survive; each installer manages only its own `browse.js` path form on a network-mounted target instead of flipping the other's entries; manifest keys are sorted; the "new this version" box needs an actual version change; the interrupted-run scenario now plants the partial manifest a crash really leaves, and two other checks that could not fail were made falsifiable.
- **A fresh install now ignores the seeded `settings.local.json` (holistic pass).** The toolkit tracks that file as the seed for the permission merge, so its own `.gitignore` could never list it, and a downstream `git add -A` staged a file full of machine paths that the pre-push tripwire then refused. Both installers append the ignore line once. If the file is already tracked, they warn and name `git rm --cached` instead of claiming it is never pushed.
- **Eleven findings from the whole-range review (holistic pass).** Images embed before the `--no-abs` scrub, so a screenshot under your home directory no longer shows as unavailable only on the published page; a bare home directory path is elided too; a file reference that carried only an absolute path keeps a repo-relative reference instead of vanishing. The correction ledger deletes its hand-off file only inside the temp directory and resolves the main copy without a git 2.31 flag, so the opt-out marker holds on older git. The tripwire reports an added secret-container binary (`.pfx`, `.p12`, key files) as unscannable, and a clean run prints nothing. A legacy upgrade box now points at the changelog, and the docs that quote suite counts quote the counts at HEAD.
- **Documentation caught up with what ships (holistic pass).** README's two file lists (the "Copies into your project" bullet and the manual-copy table) omitted `correction-ledger.js`, and the manual-copy table also omitted `package-lock.json`; its generated-files table omitted `reports/` and `artifacts/html/` (both gitignored). `AGENT-SETUP.md`'s v6.0.0 block now says its viewport and always-ask wording has since changed and points at the unreleased block, which carries the current behavior. `DEMO-SCRIPT.md`'s plan step and presenter cues now describe the hosted link first, with the browser open as the fallback. README and `AGENT-SETUP.md` each gained an after-upgrade checklist item telling project owners to retire any "report first" wording left in their own `CLAUDE.md`. The permissions table in `toolkit.md` gains rows for four scripts the settings already allow (`render-html.js`, `session-init.js`, `correction-ledger.js`, `open-artifact.sh`) and for the artifact-opener launchers (`xdg-open`, `explorer.exe`, `powershell.exe`); that file is a prompt file, so the rows land once the prompt-file approval in this cycle is given. And the README sentence claiming the installer test suite covers custom files in `.claude/agents/` now says plainly that the suite plants one there.

### Notes

- Data lives at `~/.claude/`, per machine, append-only, outside every repo. The mechanism ships to every install; the data never leaves the machine that wrote it. Two fields hold near-verbatim fragments and are structurally excluded from every rollup; `/error-analysis` never publishes and never sends anything to an external model.
- Opt out per repo with `touch .claude/.no-correction-log`. Nothing is captured at all for that repo, and the marker applies repo-wide: it is honored from any subdirectory and from a linked worktree, not just from the directory holding it.
- Review findings are deliberately not logged here. They already reach `LESSONS.md`, and a review writes a durable report every run, so recurrence is already answerable for findings and unanswerable for corrections.
- Installs made before v5.5.0 carry no manifest. Their differing managed files are labelled `[differs, provenance unknown]` in the pre-flight and replaced with a backup, with no prompt, because the installer cannot tell a local edit from an older toolkit version. On such an install, run `--dry-run` (or `-DryRun`) first and read that list; copy anything you customized out of the backup folder afterwards.
- A project that keeps its own root `VERSION` file or its own `.gitattributes` will have it replaced on upgrade (backed up first): both are toolkit-managed files.
- On upgrade, only the permissions list in `.claude/settings.local.json` is merged (missing template entries added, known-stale ones removed). Every other top-level setting in that file is left alone, so anything you set there yourself survives the upgrade.
- A v4.2-era install has its toolkit dependencies cleaned out of the root `package.json` by setup, but `package-lock.json` is not touched, so the two no longer agree. Run `npm install` at the project root afterwards to bring the lock file back in line.

---

## v6.0.0 - Auto by Default (2026-08-30)

**Breaking: the toolkit now runs auto by default.** A command that used to hand you a report and wait now fixes what it found, re-verifies its own fixes, and starts the next stage on its own, which is why this release is 6.0.0 and not 5.6.0. Two per-run phrases put you back in charge: say "report only" and the run tells you what it found without changing anything, or say "no chaining" and it finishes the stage it is on without starting the next. Implements #143, #145, #146, #147, #148, #149, #150, #151, #152, and #154, plus a stage-chaining cycle that shipped without an issue number. Re-run `setup.sh` / `setup.ps1` to pick it up.

### Added

- **Review findings now have to prove themselves before you see them** (#148) - Until now `/review` handed you whatever the specialists reported, deduplicated and nothing more. Findings now pass a three-tier audit first. Every finding ships with a receipt: one safe read-only command such as a grep or a test, plus a line stating what its output must show for the finding to stand, and the run actually executes it. What survives goes to a fresh skeptic subagent told to refute it, with rejection as the default when in doubt, and a Block-severity finding faces three independent skeptics instead of one, so no lone agent can kill the most serious findings. Expect noticeably shorter reports: on the audit's first live run, all seven receipts passed and the skeptics then killed four of the seven findings, including the only Block. The cost is extra subagents and some waiting before you see anything. One honest limit: the filtering came almost entirely from the skeptics rather than the receipts, since the same specialist that writes a finding also writes its check. As shipped under this issue the tiers ran only inside the `/review` orchestrator, even though the rules text already claimed them for directly typed `/review-*` runs; that gap was closed separately in this release.

- **A pre-push tripwire that reads every outgoing commit** (#149, `.claude/scripts/pre-push-check.js`) - Before any push, the loop now runs a script over exactly the commits that push would publish. It looks for three things: secrets in added lines (private key blocks, common cloud and AI provider key formats, URLs with a password in them, and generic `token = "..."` assignments), never-push files newly introduced by those commits (`.env`, `.env.local`, your local `settings.local.json`), and any change to the shared `.claude/settings.json`, with the changed lines printed so a settings change is approved knowingly instead of riding along unnoticed. It reads commit by commit rather than the combined diff, because a secret added in one commit and removed in a later one leaves no trace at the endpoint but still lands in public history. A clean run prints nothing and the push proceeds; a hit blocks the push, prints the report with the matched values masked, and pages you, because only you can say "push anyway". It fails closed: a path it cannot parse is reported as unscannable rather than skipped, and if the script errors or is missing, the loop runs the same three checks by hand. One boundary worth knowing: this is a rule the toolkit follows before it pushes, not a git hook. A `git push` you type yourself in a terminal goes out unscanned.

- **The toolkit now works on GitLab, not just GitHub** (#143) - `/create-issue`, `/explore`, and `/document` used to hardcode `gh`, so a GitLab-hosted project had to re-apply its own `glab` edits to those three prompts after every toolkit re-setup. They now read the repo's remote address at the moment they need it and pick `gh` or `glab` from what it says, so both the SSH and the HTTPS form of a remote work. Nothing is configured at setup time and no state is stored, so there is nothing to keep in sync; a self-hosted GitLab or GitHub Enterprise remote falls back to whichever CLI is installed, and asks you once if both are. The shared reference carries whole commands rather than just tool names, because the flags and field names differ per host, and a pasted GitLab issue URL now parses correctly even when the project sits under nested groups. `/review-deps` deliberately keeps calling `gh` on every host, with a note in its prompt explaining why, because it inspects the GitHub repos of your npm dependencies rather than the host your own project sits on.

- **The loop's rules live in one file** (#147, `.claude/skills/shared/hitl-loop.md`) - The old "report first, wait for approval" instruction was copied into every review skill, the rules file, and most commands, which is how a toolkit ends up contradicting itself halfway through a rewrite. The mechanics now live in one place, and each command and skill in the loop carries a one-line pointer to it plus its own verdict on whether a human changes the outcome at that stage. It matters on the day you disagree with something the loop did, because there is then exactly one place to look and one place to change.

- **A README section for people who already have their own workflow** - New "Already Have Your Own Workflow?" section, for someone who arrives with their own commands rather than adopting the toolkit's. It explains what the move to an auto loop changes, then lists the six things that have to be in place before automatic fixing is safe to copy into a workflow of your own: an escape phrase, proof attached to every finding, a second opinion before the fix, a different checker after it, a retry limit with a checkpoint to fall back to, and a guard against re-adding something a person deleted on purpose. The second half is upgrade survival: the exact filenames setup reclaims without asking (nine old command names, five old top-level `scripts/` names, and root `INDEX.md`), the five toolkit dependencies every run strips out of `package.json` plus the two old `ask-gpt` / `ask-gemini` script entries when they still point at the retired `scripts/` path, and the `--dry-run` flag that prints all of it first. It is also honest about one thing it cannot fix: `/review` will not pick up a reviewer you wrote, because its specialist list is fixed. CONTRIBUTING's list of shared reference files is current again.

- **A written model-routing rule** (`.claude/skills/shared/model-routing.md`) - Until now only `/index` chose a model for its workers, and it did so in prose that nothing enforced. There is now one rule covering every dispatch: worker "finders" may pin a cheaper model, while judges (the M2 skeptics and voters, the M3 verifier), code-writing agents, and the main loop always stay on your session model. A judge never runs below the tier of the work it judges. The rule also carries its own guardrails, including the requirement that no pin ships without a measured A/B receipt.

- **Agent definitions in `.claude/agents/`** - Worker roles (`review-finder`, `index-mapper`) are now real files whose model, effort, and tool access are applied by Claude Code on every dispatch, replacing prose instructions that could silently do nothing (the #131 failure). Both installers copy the new folder, and custom files you add there are protected by the same guarantee as `commands/` and `skills/`.

- **A second viewport for every HTML artifact** (#154) - Plans, reviews, cycle summaries, debates, explorations, and audit views are still written to disk and still opened in your local browser, exactly as before. When the session can publish, the same file is now *also* published as a private Claude-hosted page and you get a link. Purely additive: if publishing is unavailable (Cursor, or the feature is off), the step is skipped silently and nothing is lost, because the local open already happened. Consent is asked once and is deliberately narrower than session-wide - a yes covers plan, document, explore, docview, and audit artifacts, while review and debate artifacts ask again every time, because a consent granted at plan time predates the findings and a review can quote code you have not read yet.

- **An index of everything published** (#154) - Every publish appends one line to `artifacts/html/index.jsonl` recording type, name, local path, URL, and timestamp, so a past artifact can be found again. It is append-only and never read-then-rewritten, so two sessions publishing at once cannot clobber each other. The identity-keyed types (plan views and `/audit-html` static views) look their name up in it and update their existing page instead of piling up duplicate links. Gitignored, like the rest of `artifacts/html/`.

- **Artifacts carry their own page title** (#154) - `render-html.js` writes the payload's title into the page's `<title>`, so a plan is named for the plan and a review for the review, rather than all seven shells shipping their generic default. That tag is the browser-tab label locally and the page name when published; a title supplied alongside a published file is ignored when the file carries its own tag, so this is the only place a per-artifact name can come from.

### Changed

- **The loop now fixes what it finds instead of stopping at a report** (#147) - Before this release every review ended in a list and waited for you to type "fix it", the debates asked once (Yes, Partial, or No) before implementing anything, and `/peer-review`'s action plan sat behind the same global "wait until I say fix it" rule. Now the run keeps going on its own. The reviewers still never touch your files, but once the report is out the same run fixes the findings that survived the check, re-verifies each fix with something other than whatever made it, and sends every finding out one of three doors: page you now, land in the end-of-run digest with its evidence, or drop into a log of dismissed non-issues. How it reaches you: re-running `setup.sh` or `setup.ps1` replaces the managed command, skill, and rules files, and the loop is automatic from the next session on, with no prompt and no per-project switch, so the two per-run phrases below are how you take it back on any single run. This is why the release is 6.0.0 and not 5.6.0: nothing was renamed or removed, but what a command does once it starts is no longer what it did before.

- **The other half of that change: the stages now start each other** - `/explore` calls `/create-plan` once the conversation has converged, the plan is then presented and the chain deliberately stops for your approval, `/execute` calls `/review` on a clean finish, and `/review` calls `/document` once its fix loop has settled. Every handoff is announced in one line before it fires, so you can interrupt, and every transition has a brake: an unanswered question keeps `/explore` in the conversation, a blocker or an exhausted retry bound stops `/execute` where it is, and a rollback, a tripwire hit, or a question waiting on you stops `/review` before a cycle summary gets written over work that was rolled back. Plan approval is the one gate left in the cycle, which is why `/create-plan` is the single stage written to chain into nothing. One knock-on: a chained `/document` can open its pull request without a separate approval, because you approved the plan and the push already cleared the secret scan.

- **Every auto-fix is bounded, reversible, and has to show its receipt** (#147) - Letting the toolkit change code without asking only works if a bad change is cheap to undo, so three brakes ship with it. The loop commits after each unit of work that passes its checks and treats those commits as its undo button, so one bad fix reverts without dragging good work along. A finding gets at most two fix rounds; still failing after the second, the loop reverts to the last of those commits, stops, and pages you with what it tried, rather than leaving half-finished edits behind. A fix that would undo something your git history shows you did deliberately is never applied quietly, even when the finding is technically correct. And the end-of-run digest has to state what actually ran with the evidence beside it (the command and its output, the count delta, the diff stat), because "all 12 fixed" with nothing behind it is the failure this release was most worried about.

- **Two per-run phrases take back control, and they do different things** (#147) - Say "report only" to stop the changing: that run tells you what it found and edits nothing. Say "no chaining" to stop the handoff: the run finishes its own stage and does not start the next. They are deliberately separate knobs, so you can have either without the other. Both last exactly one run, because a sticky mode gets switched on once and then silently forgotten. One precision worth knowing: "report only" governs the fixing, not the checking, so a report-only report is still the audited survivors plus the audited-out log. "report only" shipped with this rewrite; "no chaining" arrived with stage chaining later in the same cycle.

- **A short list of things that still always ask** (#147) - Auto by default is not auto for everything. Five kinds of action never apply on their own, whichever stage reaches them: releasing or bumping this project's own version (ordinary dependency updates are not on the list and go through the normal loop), editing prompt files (the toolkit's own command, skill, and rules files, and their copies in any project that installed it), deleting user data, sending anything off your machine to a human audience, and force pushes. Everything in one run that needs your approval is batched into a single page instead of interrupting you five times, and the loop keeps working on the rest while it waits. The list is short on purpose: rare gates stay meaningful. Two exceptions to the outward-send rule are named in the rule itself, both added later in this same release: the pull request `/document` opens at the end of a chained cycle, and an artifact publish you already consented to this session.

- **What each stage stopped asking you** (#147) - Inside each stage, the check-ins are gone. `/execute` announces which steps it is about to run in parallel and starts, where it used to ask "OK to proceed?" and wait. `/document` drafts this session's lessons, commits, and pushes instead of walking you through each step one confirmation at a time, with the pre-push secret check still standing in front of every push. `/pair-debug` applies the fix once a check confirms the root cause and you agree with the diagnosis, instead of waiting for a second "fix it". And `/explore`, `/create-plan`, and `/pair-debug` refresh a codebase map that is 10 or more commits stale by running `/index` themselves rather than asking. What stays yours: `/explore` and `/pair-debug` are conversations you drive, the debates and any `/review-*` you type by hand are still yours to start, and the three worktree cleanup steps that turn on your intent (uncommitted changes, branch naming, deleting a worktree folder) still ask.

- **The review report shows its evidence and logs what it threw out** (#148) - Each surviving finding gains a **Receipt** row naming the check that was run and what its output showed, so the evidence sits next to the claim instead of being implied. A new "Audited out" section at the end lists every killed finding on one line with its verdict and a one-clause reason. On any run that found something, that section is never omitted and prints `Audited out: none` when nothing was killed, so a report that quietly skipped its audit is easy to spot; a run that found nothing at all has nothing to audit and prints neither. The Overall Verdict and the "lead with the top 5" readability backstop are now computed from survivors, so a Block the audit killed no longer forces a `changes-requested` verdict. The HTML view carries both additions with no change to its shell.

- **Typing a single review command now gets the same audit as the full `/review`** (#151) - Before this release only the orchestrated `/review` put its findings through the three-tier check; a directly typed `/review-code`, `/review-ux`, or `/review-security` reported whatever it found. All ten review skills (the nine `/review-*` plus `/security-audit`) now run it. The extra subagents are a real cost and are announced in one line before they fire. A direct run still fixes what survives; the one thing it does not do is hand off to the next stage. Two boundaries: a browser review's receipts re-read the screenshots it already captured rather than driving the browser twice, and a run that found nothing skips the audit entirely. Live-tested on one of the ten: a direct `/review-commands` run produced 27 raw findings from four reviewers, 23 after dedup, all 23 receipts executed, 7 killed by the skeptics, and 16 survivors fixed and re-verified. The other nine carry the same instruction but have not been run through it, and that single run is what caught six skills lacking the tool access to execute the receipts they were being told to run.

- **The severity rubric now says what a label actually costs** (#150) - The shared rubric every reviewer reads now opens by stating what a Block, Warn, or Suggest decides: how hard the audit checks the finding (three independent skeptics for a Block, one skeptical pass otherwise), whether the report reads `changes-requested`, and the order findings are numbered in. It also says plainly that severity does not decide whether you get interrupted, so inflating a finding buys extra subagents and nothing else. A new calibration rule separates a solo or local tool from a production service: scale-and-hardening findings such as no rate limiting or no monitoring land a level lower on a personal script and often should not be reported at all, while a production bump requires both halves of the risk, a failure that strikes unattended and one that reaches users who cannot undo it. The floors did not move: an exposed secret in a solo tool is still at least a Warn. This is guidance the reviewers read, not a check that runs, so a mislabeled finding is still possible; what changed is what the shared rubric they all already read now tells them.

- **Outside AI feedback is graded on that same scale, and now gets audited too** (#150, #151) - `/ask-gpt` and `/ask-gemini` now read the shared rubric before writing their Recommended Actions, because an external reviewer's instinct is to grade every missing rate limit as critical, and the label it picks decides how many skeptics the audit then spends on that action. `/peer-review` dropped its own High/Medium/Low column and uses Block/Warn/Suggest like everything else, so a finding from another model and a finding from `/review-code` sit on one comparable scale. One thing does change about running a debate: its Recommended Actions now go through the same three-tier audit before anything is applied. After the summary, the run executes each action's check, sends the survivors to a skeptic (three for a Block), and posts the result in chat, the surviving actions with their receipts and then the ones it threw out, before the first fix. `/peer-review` is the exception and dispatches no skeptics, because checking each claim against the code is what it already does.

- **A fixed tab icon per artifact type** (#154) - Each of the seven artifact types now publishes with the same icon every time, because the icon is how you find a page again among open tabs and a changed one reads as a different page. Also corrects `artifacts/README.md`, which called that whole folder disposable: `artifacts/html/index.jsonl` is the one file in it that cannot be regenerated.

- **The audit no longer bottlenecks on one agent** - M2's skeptical pass and M3's judgment re-verification used to hand every finding to a single subagent, whose runtime grew with the finding count (measured at 15-20 seconds per finding, up to 7 minutes on a big report). Both now split across parallel agents, one per 7 findings, with verdict formats unchanged. Receipt checks also run as each reviewer returns instead of waiting for the whole wave.

- **`/index` chunk workers pin through frontmatter** - Same Sonnet tier as before, now enforced by the agent file rather than a sentence in the prompt, so the cost message you approve is the model that actually runs.

### Fixed

- **`/document` could summarize from the wrong starting commit** (#143) - When the cycle marker file is missing or stale, `/document` falls back to the last merged pull request to decide where the cycle window starts. It asked for that PR with a command that sorts by the date the PR was opened, not the date it was merged, so an old PR merged late handed back a stale starting point and the summary quietly covered the wrong range of work. Both the GitHub and the GitLab lookups now sort on the merge date explicitly and take the newest. This one bites existing GitHub users too, not only the new GitLab path.

- **Dead links in installed projects** - Neither installer copies `docs/`, but seven links across six files under `.claude/` pointed at `docs/HITL-MAP.md` for the reasoning behind the loop, so every downstream project received a path that does not resolve. All seven now link to that file on GitHub instead of shipping a 26KB maintainer document that nothing reads at runtime. Four other stale references went with them: the toolkit rules described `settings.json` as holding debate permissions it no longer has, both debate scripts told you to re-run a setup path that is absent downstream, `generate-index.js` cited a gitignored plan file, and the lessons log cited review artifacts that are the maintainer's own local files with nothing saying so. A new installer-guarantee scenario now runs against a real install and fails if an inline-read target or a `docs/` citation stops resolving, which is the part that catches this class next time: every one of these gaps resolved fine in the source repo and only broke once installed. The bash suite is now 51 assertions, up from the 49 the `setup.sh` fix above was verified against, and passes clean. The PowerShell mirror was added in lockstep and has been run on Windows: both suites return 51 passed, 0 failed, with matching internals.

- **`setup.sh` could abort on an empty directory** - The script enables `failglob` globally, which overrides the `nullglob` guards that eight of its file-copy loops relied on. An existing-but-empty managed directory (for example `.claude/skills/shared/`) would kill setup with a bare `no match` error instead of copying nothing and moving on. All eight loops now disable `failglob` for their duration and restore it afterward. Two code comments that asserted the wrong behavior were corrected. Verified with real installs at both commits; the installer guarantee suite passes 49/49.

### Notes

- **The auto loop stops at the toolkit's edge** (#147) - The behavior change applies inside this repo and inside projects that installed the toolkit. A user-level `~/CLAUDE.md` outside one deliberately keeps the old report-first wording, because the machinery that makes automatic fixing safe (checkpoint commits, bounded rounds, independent re-verification) is not present there. So upgrading this repo does not change how Claude behaves in an unrelated project on the same machine.

- **Running an AI debate now takes a deliberate detour** - `/review` hands straight to `/document`, so the natural pause where you used to type `/ask-gpt` or `/ask-gemini` is gone. The debates and `/peer-review` are never chained into on purpose, since starting one is a costly choice, but getting that window back is now a four-step move: say "no chaining" when you approve the plan so `/execute` runs and stops, type `/review no chaining`, run the debate, then type `/document` yourself. A `/review-*` specialist you type directly also ends with its own report and never chains; only the orchestrated `/review` hands off.

- **Published pages carry the paths of files on your machine** (#154) - Five of the seven artifact shells turn each file reference into an editor link built from the full local path, so a published page carries your directory layout and account name alongside its content, and those links are dead for everyone else because they only resolve on the machine that made them. The consent rule now requires this to be said in one clause during the first ask of a session, because a yes given without knowing it is not an informed yes. The pages are still private by default; this is about what you are agreeing to send, not who can see it.

- **The tripwire is a guard, not a full secret scanner** (#149) - The pattern list is a hand-picked set of common credential formats and is deliberately not exhaustive; the script stays dependency-free rather than wrapping a tool like gitleaks, so a clean run means nothing obvious was found, not that the push is provably clean. Two behaviors are worth knowing before you meet them. A never-push file that already exists on the remote is not re-flagged, because this repo tracks `settings.local.json` as the seed template and alarming on it every push would only train the habit of overriding the tripwire; when there is no remote copy to compare against, every match blocks instead. And the script does not scan its own file, since its pattern list matches itself. Both installers copy it and the permission to run it ships in the settings template, so an existing project picks it up on the next `setup.sh` or `setup.ps1` run. Both sides are tested: the bash and PowerShell guarantee suites were each run and each returns 51 passed, 0 failed.

- **Browser QA reports do not publish cleanly** (#154) - `browse.js` writes each screenshot to disk and hands back a filesystem path, and nothing in the pipeline turns those images into something a hosted page can show, so a published browser review renders with broken images. The rule now says to either skip publishing that one report or state in the link line that the screenshots appear only in the local copy. This is a stated gap rather than a fix, so you meet it in a sentence instead of in a broken page.

- **The GitLab half of this had never been run when v6.0.0 shipped** (#143) - Every `glab` command was written from glab's published CLI documentation and executed zero times, because there was no `glab` on the machine the toolkit was authored on. It has since been executed end to end against `glab 1.115.0` on a live repo, and three defects were found and fixed in Unreleased (#156) - see that entry. One claim in this section was wrong when written: `--jq` is **not** a `gh`-only flag, `glab` has it too, so the merge lookup never needed the `jq` pipe it shipped with. The other caveat named here stands untested: `--output json` has moved between glab versions, and older builds want `-F json`. One more thing GitLab users should expect: the `glab` permission entries are documented in the toolkit rules but deliberately not seeded into a fresh install, so you either add the ones you use to your own `.claude/settings.local.json` or approve each call at the prompt. GitHub behavior is unchanged and remains the tested path.

- **A pin was tested and revoked.** The headline proposal of #152 was to run `/review`'s specialists one tier down for speed. It was measured the way the new rule requires: the same diff reviewed twice, pinned and inherited, survivors compared after the audit. The pinned arm was 15% faster and missed a real bug in installer code that the inherited arm caught, so the pin was dropped and the receipt recorded in the routing rule under "Tested and revoked". Review specialists continue to run on your session model. The mechanism stays in place for a future pin that earns its receipt.

---

## v5.5.0 - Installer Guardrails + Model Refresh (2026-08-05)

> **First GitHub release since v5.2.0 - cumulative, not breaking.** This release rolls up v5.3.0 (security review domain + sharper reviewers) and v5.4.0 (bounded verifier-gated loops), neither of which was published to GitHub, plus the v5.5.0 changes below. Re-running setup once picks up all three versions.

Implements #134, #138, #139, #140. Additive, with one deliberate behavior change in the installers (called out below). Re-run `setup.sh` / `setup.ps1` to pick up the updated scripts, command, and rules files.

### Added
- **Local-modification guardrails in both installers** (#138) - Setup now writes `.claude/.toolkit-manifest.json` (an EOL- and stamp-normalized sha256 per managed file, regenerated every run) and uses it in the pre-flight to classify each differing managed file: locally modified, merely outdated, or provenance unknown. Locally modified files gate the run before any write: an interactive terminal prompts `Continue? [y/N]`; a non-interactive run aborts listing the files and instructing `--force` (bash) / `-Force` (PowerShell), the new flags that skip the gate. Every replaced modified file is backed up as before and listed with its backup path in a post-setup summary, so re-applying local changes is a checklist instead of an archaeology dig. A file whose hash equals the incoming version counts as clean, which keeps interrupted runs and first upgrades from pre-manifest versions warning-free. The manifest is gitignored and the format is byte-identical across both installers, so a project can be set up from WSL and re-set-up from Windows against the same manifest. Guarantee suites updated in lockstep (49 bash + 49 PowerShell assertions).
- **`/worktree` carries the codebase map** (#140) - The worktree command now copies `CODEBASE_MAP.md` into the new worktree exactly like `.env.local` (skip if missing, never overwrite), with a `Map:` line in the summary. Fresh worktrees no longer start blind or trigger a full `/index` regeneration.

### Changed
- **Debate scripts pin the current flagship models** (#139) - `/ask-gpt` defaults to `gpt-5.6-sol` (128K output cap, 1.05M context) and `/ask-gemini` to `gemini-3.6-flash` (65,536 output cap; chosen over the preview-only Pro tier for GA status). The old defaults `gpt-5.5` and `gemini-3.1-pro-preview` joined the stale lists, so an old pin in `.env.local` auto-overrides with a stderr notice. Output caps verified against the official model pages; the 32,000-token default budget is unchanged and safely under both caps.
- **WSL opener drops wslview, goes PowerShell-first** (#134) - `open-artifact.sh` no longer calls wslview: its interop detection is version-dependent (newer WSL registers binfmt interop as `WSLInterop-late`), its error text leaked into tool output, and its exit 0 was blindly trusted. PowerShell `Start-Process` (trustworthy exit code, works whenever interop is functional) is now the first rung, with `explorer.exe` as best-effort fallback. The Windows system root is derived via `wslpath` instead of hardcoded `/mnt/c`, so custom automount roots work, and a genuinely headless failure now also prints the Windows-side (UNC) path, which - unlike the Linux path - can be pasted into a Windows browser. The retired `Bash(wslview *)` permission is removed from the settings template and, on bash setup runs, from existing installs via the stale-permission cleanup (setup.ps1 has no permission-merge step, so Windows-only installs keep the grant until one is added).

### Fixed
- **Transitive dependency advisories cleared** - `npm audit fix` in `.claude/scripts/` moved protobufjs to 7.6.5 and ws to 8.21.2 within the existing SDK ranges, clearing all published advisories (audit now reports 0 vulnerabilities).

### Behavior change
- **Non-interactive re-setup over locally modified managed files now aborts** instead of silently replacing them (backups were and are always made). Interactive runs are prompted. Automated flows that intend to discard local modifications must pass `--force` / `-Force`. Fresh installs and clean upgrades are unaffected - the gate only fires when a managed file was actually edited locally.

## v5.4.0 - Bounded Verifier-Gated Loops (2026-07-03)

Implements #137. Additive prompt-file and doc changes, no breaking changes. Re-run `setup.sh` / `setup.ps1` to pick up the updated command, rules, script, and shared files.

### Added
- **Fix-then-re-verify protocol** (#137) - After you approve review fixes ("fix it" on `/review` findings, or "Yes"/"Partial" on `/ask-gpt`/`/ask-gemini` Recommended Actions), the fixes are re-verified instead of assumed done. Mechanical findings (a test, build, script exit code, or browser action proved the issue) re-run that exact check inline; judgment findings get ONE fresh subagent per round, briefed with the approved finding IDs, original finding text, file:line, and the diff, and it must return a countable per-finding verdict ("R3: FIXED" / "R3: NOT FIXED" plus a one-line receipt). Hard cap: 2 rounds - round 2 re-fixes and re-checks only the NOT FIXED set, then status is reported honestly. Anything new discovered while verifying is report-only. Review reports (all entry points, via the shared output template) now announce the loop so it is never a surprise.
- **Debate early exit on convergence** (#137) - `/ask-gpt` and `/ask-gemini` debates now run "up to 3 rounds": after round 2, if the reviewer's "Still Discussing" and "New Observations" sections are both settled (absent, empty, or only a none-style placeholder with no substantive bullet), the debate ends early and goes straight to the summary - saving an API round on debates that already agree. The maximum stays 3, never extended. The gate is worded byte-identically in both mirror files, and all round-count copy (README, DEMO-SCRIPT, API-KEYS, the embedded script summary prompts) now says "up to 3 rounds".

### Changed
- **`/execute` fix loop bounded** (#137) - Small failures get max 3 fix attempts per step, each iterating against that step's verification output (the failing test or build result). A plan's Verify step counts as a step under the SAME shared budget - no fresh allowance when the same failure resurfaces. The 3rd failed attempt routes into the existing critical-blocker path (stop, explain, suggest re-running `/create-plan`). Parallel step agents carry the same bound through a new Agent Contract item, so a background agent cannot loop unbounded on a doomed step.
- **`/index` failed-chunk auto-retry** (#137) - A failed or empty chunk subagent is retried once silently before the user is interrupted (then: retry again vs continue with partial coverage). Oversized chunks (`totalTokens` above `chunkTargetTokens`, now documented in the manifest field list) skip the doomed auto-retry and go straight to the user. If EVERY chunk failed after retries, `/index` stops and leaves the existing map untouched instead of offering partial coverage.

## v5.3.0 - Security Review Domain + Sharper Reviewers (2026-06-18)

Implements #136. Additive: new skills and reviewer-prompt sharpening, no breaking changes. Re-run `setup.sh` / `setup.ps1` to pick up the new skills and updated command/shared files.

### Added
- **Application-security review domain** (#136) - `/review` now runs a dedicated security pass on **every code change**, and a new standalone **`/security-audit`** does a deep whole-repo pass on demand. The light lens (`review-security`) hunts the diff-catchable vulnerability classes - hardcoded secrets, SQL/command/code/template injection, XSS, path traversal, unsafe deserialization, SSRF, weak crypto - through an adversarial "what can a malicious user do?" lens, requires a concrete source-to-sink exploit sentence per finding, and stays silent via a **danger-spot gate** when a change touches no security-sensitive sink. It is a **never-gate specialist** (security is never skipped just because a diff is small) and nudges toward `/security-audit` when a change crosses a trust boundary (new route/upload/webhook, auth, crypto, secrets). The deep `/security-audit` enumerates entry points, checks authorization per route, inventories crypto, and recommends a `gitleaks` history scan. Both defer dependency CVEs to `/review-deps`. The security prompts borrow ideas (source-to-sink reasoning, a required exploit scenario, a do-not-report list) from Anthropic's open-source claude-code-security-review as prompt text, not a dependency.

### Changed
- **Sharper reviewers across `/review`** (#136) - Each reviewer's expert persona (Staff Engineer, Staff Security Engineer, Staff Editor, etc.) is now wired into the **dispatched subagent that actually finds issues**, which forms a one-line design-level verdict before line-level nits (previously the persona only applied on direct skill calls). Every finding must now carry a **receipt** - the `file:line`/snippet that proves it, or it is dropped - and a new near-empty shared `do-not-report.md` (a noise-scoped sibling of `LESSONS.md`, grown from real false alarms) suppresses known-noise classes. Reports now open with an **Overall Verdict** line (approve / approve-with-nits / changes-requested) and apply a **readability backstop** (lead with the top 5 findings, collapse the rest, once a report exceeds 7). Because security is a never-gate specialist, code reviews now always fan out to subagents rather than taking the fast inline path for tiny diffs - the deliberate cost of never size-gating security.

## v5.2.0 - Installer Guarantees + Token Economy (2026-06-11)

> **First GitHub release since v5.0.0 - cumulative, not breaking.** This release rolls up v5.0.1 (WSL opener + Windows installer fixes) and v5.1.0 (HTML render pipeline), neither of which was published to GitHub, plus the v5.2.0 changes below. Re-running setup once picks up all three versions.

### Added
- **Installer pre-flight report, `--dry-run`, and a tested custom-file guarantee** (#133) - Both installers now print a read-only pre-flight report BEFORE creating, modifying, or deleting anything: the install type and version gap (e.g. `upgrade (v4.0.0 -> v5.1.0)`), which staged migrations will run, every managed toolkit file that differs from the incoming version (with a `+added/-removed` line summary - a locally edited managed file about to be overwritten is no longer a silent surprise), every custom file detected inside toolkit-managed directories with the explicit statement that setup will not modify or delete it, and the backup location announced up front instead of after the fact. Stale `.toolkit-backup-*` folders from past runs are flagged for cleanup. A new `--dry-run` flag (bash) / `-DryRun` switch (PowerShell) prints the report and exits with zero changes. The long-implicit custom-file guarantee is now enforced by scratch-project test suites (`scripts/setup/test-installer-guarantees.sh` / `.ps1`, toolkit-repo only, never copied to projects) that plant custom files in every managed directory - including a nested command subdirectory - and verify byte-for-byte survival through a full fresh-install -> local-edit -> dry-run -> upgrade -> re-run cycle; 37/37 assertions pass on Linux bash and on Windows PowerShell 5.1. The version-stamp line in the two managed rules files is ignored during comparison, so a pure version bump is never misreported as a local edit. `.env.local.example` (previously the one managed file overwritten without backup) now goes through `safe_copy` in both installers. Re-run `setup.sh` / `setup.ps1` to pick it up.
- **Faster command startup with one session-init call** (#131) - `/explore`, `/create-plan`, `/pair-debug`, and `/execute` each began with 4-5 sequential reads (`CODEBASE_MAP.md` staleness checks, `LESSONS.md`, `plans/` listing, worktree detection) before any real work. A new dependency-free `.claude/scripts/session-init.js` emits all of it as one JSON (map freshness plus a System Overview summary, the lessons index, plan files with progress/status, and worktree state), so each command makes one call instead of several roundtrips. The script is strictly read-only and fail-soft (it exits cleanly with `exists:false` when the map/lessons/plans are absent) and follows the `generate-index.js` pattern (zero deps, data to stdout, diagnostics to stderr). Each command keeps its original manual reads as a labeled fallback, so older installs without the script behave identically. Both installers copy the new script; add `Bash(node .claude/scripts/session-init.js *)` to `settings.local.json` to pre-approve it. Re-run `setup.sh` / `setup.ps1` to pick it up.
- **Lessons now feed back into future runs** (#125) - `LESSONS.md` used to be written but never read, so the same mistakes could recur. It is now split into a short always-read index (`LESSONS.md`, one line per lesson) plus full write-ups in a new `LESSONS-detail.md` that load on demand. `/explore`, `/create-plan`, `/execute`, and `/pair-debug` read the index at session start (the same point they read `CODEBASE_MAP.md`; `/execute` reads lessons but not the map) and open a lesson's detail only when it is relevant, keeping the per-session cost to the ~1.3k-token index instead of the ~8k-token detail file. `/document`'s capture step now shows the current index first to avoid duplicates, writes new lessons to both files, and runs a dedupe/cleanup pass, with a tightened trigger (the same mistake twice, a review caught something Claude should have known, or you repeated a correction); capture stays user-approved. Backward compatible: a pre-split flat `LESSONS.md` is still read whole. Both installers seed `LESSONS-detail.md` only on a fresh install (an existing flat `LESSONS.md` is preserved, with a migration tip). Re-run `setup.sh` / `setup.ps1` to pick it up.
- **Conditional unit-test steps in `/create-plan`** (#121) - Plans now decide for themselves whether to include a dedicated "Verify" test step, instead of never planning tests. A new `## Test Steps (conditional)` block (modeled on the existing "Execution Order Tags" conditions) adds the step when the plan changes verifiable logic - WRITE new tests for new business logic (a pricing calculator), RUN existing tests after a refactor of covered code (a parser) - and skips it for docs/config/comment-only or exploratory/research plans ("when in doubt, skip it"). The decision reads from the task descriptions plus `CODEBASE_MAP.md` signals (a `tests/` directory, a test framework in dependencies); no extra codebase scanning. When the project has no test runner, the plan adds a flagged *optional* "Set up <framework> (optional - recommended)" step with the idiomatic tool auto-detected (Vitest/Jest for JS, pytest for Python; generic wording if unclear); the Verify step depends on the code steps and never on that optional step, so deleting it never leaves a dangling reference. Each test step carries a plain-English `_Why this step:_` note for non-technical readers.

### Changed
- **`/review` restructured for token economy (structured findings, diff gating, leaner payloads)** (#130) - Four reinforcing changes plus a correctness fix to the toolkit's biggest token/latency multiplier. **Structured findings (R3):** dispatched specialists now emit findings as JSONL (one object per line, schema aligned to the HTML shell) instead of prose; the `/review` orchestrator dedups mechanically by key and derives both the markdown report and the HTML payload from that one structure, so findings are authored once and formatted twice instead of up to three times. **Diff-size gate (R4):** a new Phase 1.5 reviews changes under 50 lines inline instead of fanning out to specialists (never-gated: Dependency Security, `/review-full`, and explicit focus calls like `/review code`). **Leaner payloads (R5):** the orchestrator no longer passes `html-render-review.md` to dispatched specialists (they never render HTML) and hands them pre-read file excerpts instead of having each subagent re-read every file. **Reading budgets (R6):** a new shared `reading-budget.md`, inlined into all 8 review skills, caps how much each reviewer opens. **Impossible-instruction fix (R12b):** six skills told dispatched subagents to "run four sub-agents in parallel", which a subagent cannot do (subagents cannot spawn subagents); that fan-out is now scoped to direct invocation, with the single-pass rule enforced in the orchestrator's dispatch contract where it actually executes. Direct `/review-*` calls are unchanged - the JSONL contract and single-pass rule apply only to orchestrator-dispatched subagents. Re-run `setup.sh` / `setup.ps1` to pick up the updated command and skill files.
- **`/index` chunk subagents now actually run on Sonnet** (#131) - `/index`'s cost message told users its parallel chunk analysis ran on "Sonnet via general-purpose subagent", but the dispatch never specified a model, so the chunk agents silently inherited the session model (Opus or Fable when active) - the toolkit's single largest input-token job, running several times more expensive than advertised. The Step 3 dispatch now pins the chunk agents to Sonnet (`model=sonnet`), making the message true; synthesis (Step 4) deliberately stays on the session model ("pin down, inherit up", since main-loop model switches bust the prompt cache while subagent pins do not). No installer change beyond the updated command file. Re-run `setup.sh` / `setup.ps1` to pick it up.
- **Plan creation is now roughly 2x faster** (#129) - `/create-plan` was the last default-on command that hand-wrote its entire HTML view as model output (~2,950 slow tokens per plan, roughly doubling plan-creation time). It now emits a compact JSON payload that `render-html.js` injects into a new prebuilt `plan` shell. Two new helper flags make the migration possible: `--out-dir <dir>` (plan views land in `plans/`, next to their canonical markdown) and `--stable` (writes exactly `<name>.html` with no timestamp and overwrites on re-run - the right behavior for identity-keyed views that are replaced on re-plan). The `/audit-html` opt-in static view migrated the same way onto a new generic `docview` shell (block-based JSON: prose, lists, tables, code) with sortable tables and auto-collapsing long sections built into the shell once. Default helper behavior for the five existing artifact types is unchanged. `/playground` is now the only hand-rendered HTML in the toolkit. Re-run `setup.sh` / `setup.ps1` to pick up the updated helper.
- **`/review-plan` Quality Gate softened to match** (#121) - The plan-compliance reviewer's gate changed from "Tests written?" to "Tests written (when the plan warranted them)?" so it no longer flags plans that correctly skipped tests. This closes a loop: `/review-plan` already graded test presence, but `/create-plan` never planned tests, so a plan could be dinged for something the planning step never asked for.

### Fixed
- **Windows installer parity gaps closed** (#133) - Mirroring the pre-flight work into `setup.ps1` (and grepping it for prerequisite logic first, per the #126 lesson) surfaced four pre-existing gaps, all fixed: `setup.ps1` never copied `VERSION` into the target project, so Windows installs could not report a version gap on upgrade; it lacked the v3.5 legacy command cleanup, so Windows upgrades from the v3.4 era kept stale `review-*.md` command files alongside the skills that replaced them; its issue-91 dependency cleanup list was missing `@google/genai`; and it resolved paths with `.Path` instead of `.ProviderPath`, which crashes the byte-comparison in `Invoke-SafeCopy` when the toolkit is run from a UNC location such as `\\wsl.localhost\...`. `setup.ps1` also now creates `plans/` like `setup.sh` does. Re-run `setup.ps1` to pick these up.
- **`/create-plan` HTML filename no longer doubles the `PLAN-` prefix** (#130) - The Run-the-Helper step defined `<basename>` as the full markdown plan name (e.g. `PLAN-issue-129`) while the command template used `--name PLAN-<basename>`, so a literal reading produced `--name PLAN-PLAN-issue-129` and an HTML file (`PLAN-PLAN-issue-129.html`) that no longer paired with its markdown twin or got replaced on re-plan. `<basename>` is now defined as the identifier *after* the `PLAN-` prefix (e.g. `issue-129`), consistent with `plan-shell.html` and `html-outputs.md`. Surfaced by the issue-130 review before/after comparison. Re-run `setup.sh` / `setup.ps1` to pick up the fix.

---

## v5.1.0 - HTML Render Pipeline (2026-06-09)

A performance, reliability, and accessibility overhaul of how toolkit commands produce HTML. Three issues. **#120:** review (and every other) HTML report now opens fast - commands stopped hand-writing the whole ~13KB file and instead emit a compact JSON payload that a new helper injects into a prebuilt shell. **#127:** HTML files are now uniquely timestamped, so a same-day re-run never collides and the old "Claude must read the stale file before overwriting it" double-cost is gone. **#122:** `/explore`'s options HTML now fires reliably (the gate is unchanged - vision mode + 2+ options - but the step is explicit and unmissable). Markdown stays canonical everywhere; this only changes how the HTML view is generated. Re-run `setup.sh` / `setup.ps1` (or follow `AGENT-SETUP.md`) to pick it up.

### Added
- **`render-html.js` data-injection pipeline** (#120, #127) - New zero-dependency `.claude/scripts/render-html.js` is the single renderer for all five cycle-bound HTML types (review, document, explore, debate, audit report). A command emits only a compact findings JSON; the helper injects it plus the shared design tokens into a prebuilt shell, computes a unique `YYYY-MM-DD-HHMMSS` filename (with a `-N` same-second guard), and writes a self-contained file (inline CSS + JSON + renderer JS, no CDN, works offline). Because a script overwriting a file has no "read-before-overwrite" constraint, the stale-file read-then-overwrite cycle that doubled cost on same-day re-runs is eliminated. The helper validates `--shell` against an allowlist (no path traversal) and escapes `<`, U+2028, and U+2029 in the JSON island so embedded markup cannot break the data block.
- **Prebuilt shells + shared `tokens.css`** - New `.claude/skills/shared/shells/` holds one `<type>-shell.html` per output (inline CSS plus a vanilla-JS renderer that builds the DOM from the injected JSON, with graceful handling of missing/empty fields) plus `tokens.css`, the machine-usable mirror of `html-look.md`. Both installers now copy the new folder and script, and a `Bash(node .claude/scripts/render-html.js *)` permission is merged into downstream `settings.local.json`.

### Changed
- **HTML generation rewired across `/review` (+ 8 specialists), `/document`, `/explore`, `/ask-gpt`/`/ask-gemini`, `/audit-html`** - These now produce JSON and call the helper instead of hand-writing HTML. The shared `html-render-review.md` / `html-render-debate.md` templates were rewritten to document the data schema and helper call, and the commands no longer inline `html-look.md` (the helper injects `tokens.css`). The gates that decide *when* to render are unchanged. Hand-rendered exceptions kept as-is: plan HTML (`/create-plan`), the `/audit-html` single-file static view, and `/playground`.
- **Timestamped artifact naming** (#127) - Files in `artifacts/html/` are now `<name>-YYYY-MM-DD-HHMMSS.html`. Plan HTML and the audit single-file view keep their stable identity-keyed names.
- **`/explore` options HTML made reliable** (#122) - The options-comparison HTML step is now an explicit "REQUIRED when 2+ options are being compared" instruction with a sharp definition of what counts (two or more distinct, named directions the user is actively deciding between, each with a tradeoff). The gate (vision mode + 2+ options) is unchanged; it was previously an easy-to-skip sub-bullet.

### Fixed (accessibility + robustness pass)
- **Warn color now meets WCAG AA** - The amber used for warn text and badges was 3.2:1 (below the 4.5:1 AA floor). A darker `--warn-strong` (`#b45309`, ~5:1) now backs text and badge surfaces, while the bright `#d97706` stays for the decorative card border only. Corrected a false "all three pass AA" claim in `html-look.md`.
- **No-JS fallback, landmarks, and headings** - Each shell now carries a `<noscript>` note (the old hand-written HTML rendered without JS; the shell+renderer approach needed a fallback), wraps its content in a `<main>` landmark, and renders card titles / group labels as real headings for screen-reader navigation. The `/document` commit chart gained a `role="img"` plus a summarizing `aria-label`, and the `/audit-html` verdict gained a non-color glyph cue (color is no longer the only signal).

Re-run `setup.sh` / `setup.ps1` (or follow `AGENT-SETUP.md`) to pick this up.

---

## v5.0.1 - WSL Opener + Windows Installer Fix (2026-06-08)

Two fresh-install reliability fixes. **#119:** HTML artifacts now open reliably on WSL - the opener moved from prose Claude ran by hand into a deterministic script (`.claude/scripts/open-artifact.sh`) with real fallback, so it no longer silently no-ops when no browser launcher is on PATH. **#126:** the Windows installer (`setup.ps1`) now copies `generate-index.js`, so `/index` and `/document` work out of the box on fresh Windows installs (closing a follow-up deferred in v5.0.0). Windows users who installed before this version should re-run `setup.ps1` to pick up the fix.

### Fixed
- **HTML opener silently failed on WSL** (#119) - The "Opening the Artifact" step in `html-outputs.md` was prose Claude ran by hand (`wslview` -> `explorer.exe` -> `xdg-open`); on a WSL distro with none of those on PATH it silently no-opped and the artifact never displayed. Replaced with `.claude/scripts/open-artifact.sh`: deterministic platform detection (macOS `open`; WSL `wslview` -> located/full-path PowerShell `Start-Process` -> `explorer.exe`; native Linux `xdg-open` gated on `DISPLAY`), real exit-code-driven fallthrough, apostrophe-safe Windows path quoting, and a genuine-headless exit-1 that prints the path. `html-outputs.md` now calls the script and branches on its exit code; a single narrow permission `Bash(bash .claude/scripts/open-artifact.sh *)` replaces the per-launcher permission surface, and the script is propagated by both installers. Also reconciled a contradiction: `html-outputs.md` had claimed `/playground` "opens the same way", but playground intentionally does not auto-open.
- **`setup.ps1` never copied `generate-index.js`** (#126) - The Windows installer omitted the index-generator script, so fresh Windows installs hit `MODULE_NOT_FOUND` when `/index` (and `/document`'s map refresh) ran; `setup.sh` already copied it. `setup.ps1` now copies `generate-index.js` (and the new `open-artifact.sh`) via a dep-free `foreach` plus a preflight check, mirroring `setup.sh`. Closes the follow-up explicitly deferred in v5.0.0. A `PARITY:` comment in both installers and a corrected `bump-version.sh` header guard against the recurring "update one installer, forget the other" drift. The sibling `VERSION`-copy gap noted in v5.0.0 was verified inert (nothing downstream reads `$TARGET/VERSION`) and deliberately left as-is.

Re-run `setup.sh` / `setup.ps1` (or follow `AGENT-SETUP.md`) to pick this up.

---

## v5.0.0 - HTML Milestone (2026-05-25)

The major version bump marks a milestone, not a breaking change - everything here is additive. v5.0.0 brings HTML output to the toolkit. Toolkit outputs a human reads (plans, reviews, debate summaries, the `/document` cycle summary, `/explore` option comparisons) can now render an HTML view alongside the canonical markdown, governed by one rule file (`.claude/rules/html-outputs.md`). The new `/playground` skill produces throwaway interactive HTML for in-the-loop decisions, and the new `/audit-html` skill helps downstream projects spot their own markdown that would read better as HTML. Markdown stays the source of truth everywhere; HTML is the rendered view for the human. Re-run `setup.sh` (or follow `AGENT-SETUP.md`) to pick it up.

### Added
- **HTML output rule and shared visual reference** (#113) - Foundation for #102. New `.claude/rules/html-outputs.md` documents when toolkit commands produce HTML: the Reader/Claude principle (markdown for Claude, HTML for the human, playground for the user-doing-something), the default-on list (`/codebase-to-course`, `/create-plan`, `/document` cycle summary), Claude's-judgement triggers per other command, and the playground export-loop rule. New `.claude/skills/shared/html-look.md` defines minimal v1 visual tokens: typography, neutral color palette, severity badge hex (Block `#dc2626`, Warn `#d97706`, Suggest `#2563eb`), and the copy-button pattern. `setup.sh` and `setup.ps1` propagate the new rule with the same version-stamp pattern as `toolkit.md`; `bump-version.sh` now stamps both rule files per release. New gitignored `artifacts/html/` for cycle-bound HTML output. Sub-issues B (playground skill), C (plans + reviews HTML), D (explore + debate + document HTML) build on top of this foundation.
- **HTML output for `/create-plan` and `/review` family** (#115) - Sub-issue C of #102. Plans get default-on HTML at creation: `/create-plan` writes `plans/PLAN-*.html` alongside `PLAN-*.md` as a one-shot snapshot (never re-rendered by `/execute`). Reviews get HTML when Claude's judgement gate fires - 3+ findings, OR visual evidence (browser screenshots), OR severity mix spans 2+ levels (e.g. Block + Warn). New shared snippet `.claude/skills/shared/html-render-review.md` inlines into all 9 review surfaces (`/review` orchestrator + 8 specialists) so rendering logic stays in one place: HTML skeleton, finding card template, severity-colored left borders, `vscode://` file:line links that resolve in Cursor/VS Code and degrade gracefully elsewhere, sticky Top Issues header, and the announce-upfront message ("Generating an HTML view because [reason]. Say 'skip HTML' if you want markdown only."). The orchestrator and `/review-full` render a Specialist Chips header showing which domains were covered; specialists called directly skip the chips. Subagents dispatched by `/review` do NOT emit their own HTML - only the orchestrator writes the combined HTML, preventing duplicate artifacts. Markdown remains canonical everywhere. New tracked `artifacts/README.md` makes the gitignored `artifacts/html/` directory discoverable in fresh clones. `.gitignore` now also covers `plans/PLAN-*.html` so plan HTML companions never enter the repo.

- **HTML output for `/explore`, debate summaries, and `/document`** (#116) - Sub-issue D of #102, completing user-facing HTML coverage. Three wirings, all reusing the #115 shared look (`html-look.md`): (1) `/explore` vision-mode option comparison writes a persisted side-by-side `artifacts/html/explore-{topic}-{date}.html` when 2+ options are compared (Claude's judgement); the existing `/playground` dispatch stays a separate interactive path (throwaway in `/tmp/`). (2) `/ask-gpt` and `/ask-gemini` Step 6 generate a debate-summary HTML (per-round Claude-vs-model two columns + synthesis) when the final summary lists 3+ Recommended Actions; a new shared template `.claude/skills/shared/html-render-debate.md` holds the gate, naming, and structure for both commands. (3) `/document` generates a default-on one-page cycle summary `artifacts/html/document-{date}.html` every run, scoped to "since the last `/document` run" via an `artifacts/html/.last-cycle` marker (commit SHA, written as the final step so an interrupted run re-summarizes rather than skips); the first run falls back to the last merged PR. `/explore` and `/document` read `html-look.md` on demand (only when generating) rather than always-inlining, since they run often but rarely produce HTML; the debate commands inline it because the template also carries gate logic. The debate HTML gate is a single countable trigger (3+ Recommended Actions) kept consistent across the template, both command headings, and `html-outputs.md`. D4 (`/learning-opportunity`) and D5 (`/pair-debug`) deferred to a follow-up. No `setup.sh`/`setup.ps1`/`bump-version.sh`/`.gitignore` changes needed: the shared-file glob and existing `artifacts/html/` ignore cover the new template and marker.

- **`/audit-html` skill and HTML-feature install/upgrade nudge** (#117) - Closes the discovery gap from #102: downstream installs and version-bump upgrades previously had no way to learn that the HTML feature existed or to apply the same "markdown is the source, HTML is the view" principle to their own project's markdown. Three pieces: (1) `.claude/rules/html-outputs.md` gains a "Your Own Files (downstream projects)" section that documents the two-layer principle (toolkit outputs already render HTML automatically; the project's own long human-read markdown can get optional additive views), the signal taxonomy (read-every-session tracker, walls of text, file-the-human-hunts, existing hand-built HTML view), and the hard vetoes (Claude-read, canonical / data-source self-description, GitHub-native, lives in `.claude/`). The section declares itself the source of truth that the new skill inlines verbatim. (2) New `.claude/skills/audit-html/SKILL.md` (`/audit-html`): scans the project's markdown via `Glob` (excluding `node_modules`, `.git`, `dist`, `build`, `out`, `coverage`, `.next`, `.nuxt`, `vendor`, `target`, `__pycache__`, `.claude/`, plans, artifacts, plus `.gitignore` output dirs), applies the signals and vetoes, reports candidates with the "why" each fired, detects existing HTML-generation infrastructure (a `package.json` dashboard script or a `.js` that reads `.md` and emits HTML) and offers to align it with `html-look.md` tokens instead of rebuilding, and renders a static view of the top candidate only on explicit request. Report-only by default; the source markdown is never touched. (3) `setup.sh` and `setup.ps1` capture an `IS_UPGRADE` flag before any `mkdir`/copy runs (presence of `.claude/rules/toolkit.md` is the upgrade signal), then print a "new this version" announcement on upgrade (independent of the legacy-migration gate, so a plain version bump no longer lands silently) and add a Step 5 in "What to do next" pointing fresh installs at `/audit-html`. New `Skill(audit-html)` and `Skill(audit-html:*)` permissions in the committed `settings.local.json` baseline; README "Update an Existing Project" and AGENT-SETUP "After Setup" each gain a one-line additive-not-migration nudge.

### Fixed
- **`setup.ps1` never copied `.claude/skills/`** (#113, discovered mid-execution) - Pre-existing gap surfaced while implementing #113: the PowerShell installer had no skills propagation logic at all, so Windows users running `setup.ps1` received no review skills, no learning-opportunity skill, and no shared reference files. Now mirrors the bash skills loop (`shared/*.md` first, then each per-skill directory) with matching try/catch error handling. Two related setup.ps1 gaps remain as potential follow-ups (no `VERSION` copy, no `generate-index.js` copy).
- **Review fixes on the #113-#116 HTML feature** (#102 follow-up) - A diff review of the shipped sub-issues surfaced gaps, now fixed:
  - `setup.sh` and `setup.ps1` create `artifacts/` and propagate the tracked `artifacts/README.md`. Previously orphaned: the feature wrote to `artifacts/html/` downstream but the orientation README never shipped, and `.gitignore` pushed an `artifacts/html/` rule for a directory that did not exist (R1).
  - HTML artifacts auto-open in the user's browser (`open` / `wslview` / `explorer.exe` / `xdg-open`) via a new "Opening the Artifact" rule in `html-outputs.md`. Previously the user got a file link that opens HTML source in the editor, not the rendered page (R4).
  - `bump-version.sh` collapses its two duplicated version-stamp blocks into one loop over a `RULES_FILES` array (R6).
  - `/ask-gpt` and `/ask-gemini` HTML headings match the review skills ("HTML Companion (when gate fires)") with the 3+ Recommended Actions trigger stated in the body (R7).
  - `/explore`'s HTML bullet is now four scannable sub-bullets marking the `artifacts/html/` file as the canonical record and the playground as the disposable throwaway (R9, R14).
  - `/document`'s cycle summary states its chosen window in plain English on fallback so a wrong scope (e.g. a marker from another branch) is catchable (R10).
  - `artifacts/README.md` corrected (plan renders live in `plans/`, not `artifacts/`) and gained a disposability note (R5).

---

## v4.6.0 - Debate Hardening

### Changed
- **`/ask-gpt` and `/ask-gemini` final summaries now use the 4-field finding structure** (#103, PR #104) - Each Recommended Action emits What / Why it matters / Example / Suggested fix, sourced from the canonical `.claude/skills/shared/output-template.md` via a new `loadOutputTemplate()` slice. Mid-debate severity vocabulary unified from `[CRITICAL/MAJOR/MINOR]` to 🚫/⚠️/💡 + R-IDs, matching `/review`. End-to-end the user now sees one severity language across `/review`, `/ask-gpt`, and `/ask-gemini`.
- **"Disagreed Points" emoji changed from ⚠️ to 🤔** to avoid collision with Warn severity in the same report.
- **`loadOutputTemplate()` is lazy and memoized** via a `get summary()` getter on the PROMPTS object. The `review` and `respond` paths still work when the template file is missing; only `summary` requires it.
- **Loud-failure error paths** when the shared template is missing or the slice marker has been renamed. Errors name both scripts and the specific marker constant to update, satisfying the mirror-parity requirement.
- **Skill permissions for `/explore`, `/create-plan`, `/execute`, `/review`** added to `.claude/settings.local.json` so subagents do not prompt mid-flow.

### Fixed
- **`/ask-gpt` and `/ask-gemini` silent empty bodies** (#101) - Both scripts previously returned `''` with exit code 0 when a token cap was exhausted by reasoning tokens, a refusal hit, or a safety block triggered. Detection now actively inspects `finish_reason` / `finishReason`, `refusal`, `safetyRatings`, and reasoning/thoughts token counts, then throws a descriptive error naming the cause AND the fix (e.g. "Raise GPT_MAX_TOKENS or shorten the input"). Truncation (`finish_reason: length` with non-empty content) prints a stderr warning with token counts but does not fail.
- **`/ask-gpt` and `/ask-gemini` token caps raised from 4096 to 32000** (#101) - The previous 4096 cap could be entirely consumed by reasoning/thinking tokens on long contexts, leaving zero for visible output. New `GPT_MAX_TOKENS` / `GEMINI_MAX_TOKENS` env overrides for users who want a lower cap to limit cost.
- **`/ask-gpt` and `/ask-gemini` tab-collision in /tmp paths** (#101) - Two parallel Cursor or Claude Code tabs running the same command would clobber each other's `/tmp/ask-*-{context,debate}.md` files. Each invocation now generates a session ID (`$(date +%s)-$RANDOM`) via Step 1.5 of the command and embeds it in every temp file path. The debate file's first line is `<!-- Session: <id> -->` so the ID stays recoverable after context compression. A `warnIfSessionMismatch` helper warns when `--context-file` and `--debate-file` carry different session IDs.

### Notes
- **Mirror parity** between `ask-gpt.js` and `ask-gemini.js` (and between their `.md` command files) is enforced by convention. Any change to one is mirrored in the other; the loud-failure error message reminds future editors to update both scripts when the slice marker is renamed.
- **Settled action items from the post-merge `/ask-gpt` + `/ask-gemini` debate** (PR #104 follow-up): replace heading-based template slicing with explicit `BEGIN_REVIEW_FINDING_OUTPUT_CONTRACT` / `END_...` markers, narrow the slice to just the reusable finding contract, rename the helper to `loadFindingOutputContract()`, bracket-wrap meta-instructions in the summary prompt, align R-line shape across all surfaces, standardize the recovery command on `git restore`. Not in this release; tracked as a future follow-up titled "Harden debate summary prompt against template drift."
- **Re-running setup** picks up the new scripts, the new permissions, and the updated command files.

---

## v4.5.1 - Documentation Audit

### Changed
- **README rewrite for non-AI-fluent newcomers** (#99) - Repositioned for colleagues you would forward the link to. New headline ("AI peer review for your work."), debate-output screenshot moved to the top as the orientation hook, new "How key commands work" section with 4-6 line callouts for `/explore` (scoping vs vision modes), `/create-plan`, `/execute`, `/review`, `/ask-gpt` and `/ask-gemini`, `/create-issue`. AGENT-SETUP path promoted to the recommended setup option. "Slash command", "Cursor", and "Claude Code" are now defined inline before any command name is referenced.
- **"What's new since v4.3.3" rollup** added at the top of CHANGELOG.md and linked from README so returning users get one upgrade story for v4.4.0 -> v4.4.1 -> v4.5.0 -> v4.5.1 instead of reading four release notes separately.
- **AGENT-SETUP.md graveyard trimmed.** Kept only the last three release-notes blocks inline (v4.5.0, v4.4.1, v4.4.0). Older entries point at CHANGELOG.md. File shrank from 291 to 213 lines.
- **Cost claims removed** from CHANGELOG.md (v4.4.0 entry) and AGENT-SETUP.md per the issue 99 review comment. Replaced "a few dollars" and "10-40k tokens saved" projections with "See `/index` output for actual cost."
- **API-KEYS.md** gained a "deprecated model warning" subsection explaining v4.5.0's auto-override behavior in plain language. Verified current defaults (`gpt-5.5`, `gemini-3.1-pro-preview`) match the JS sources.
- **SETUP.md** got a beginner-clarity pass: top-of-file pointer to AGENT-SETUP as the recommended path, one-line explainers for Node.js, GitHub CLI, Cursor, and npm.
- **CONTRIBUTING.md** Releasing section updated with the v4.5.0 model-bump checklist ordering and the `gh release create` step.
- **`.claude/rules/toolkit.md`** permissions table reconciled with `.claude/settings.local.json` (missing rows added for `git rev-list`, `bash scripts/setup/bump-version.sh`, `bash -n` syntax checks, the `GPT_MODEL=... node -e` probe entry, and `Skill(review-commands)`).
- **LESSONS.md** received a single annotation on the "version bumps touch more files than you think" entry to reflect setup.sh's path under `scripts/setup/`.

### Fixed (found during `/review-copy` of the rewritten README)
- **"Slash command" never defined** for the new newcomer audience - now explained inline in the opening section with a one-sentence framing of Claude Code and Cursor as the editors where slash commands live.
- **"What's new" placement** interrupted first-time readers - moved below Requirements so it does not block the headline-to-workflow-to-commands narrative.
- **"Tell your AI agent" instruction** did not say where to paste the message - now specifies the AI chat panel.
- **Broken internal anchors** discovered during link verification: README's `SETUP.md#step-4-...-bash-workflow` (heading was renamed during the SETUP audit) and API-KEYS's `README.md#full-setup-all-features` (section was consolidated). Both retargeted to live anchors.

### Notes
- **No behavior, workflow, or setup-script changes.** Re-running setup refreshes the doc files copied to downstream projects (`CLAUDE.md`, `LESSONS.md`, and `settings.local.json` are still preserved per existing rules).
- **Slash command files and skill files were not modified.** The user reviewed the audit framing for these prompt files mid-execution and judged them current. A new `feedback-prompt-files-approval` memory captures that prompt files require explicit per-change approval going forward.
- **`/ask-gemini` did not run** for this release - issue 99 worked through the structured `/explore` -> `/create-plan` -> `/execute` -> `/review-copy` flow rather than a debate cycle.

---

## v4.5.0 - Model Default Safety Net

### Added
- **Stale-model auto-override in `/ask-gpt` and `/ask-gemini`** (#100) - Each script now holds a `KNOWN_STALE_*_MODELS` list. If `GPT_MODEL` or `GEMINI_MODEL` in `.env.local` matches a previous default (e.g. `gpt-5.2`, `gpt-5.4`, `gemini-3-flash-preview`), the script ignores the env value, uses the current default, and prints a one-line warning. Custom values not on the stale list are still respected silently - this only catches users who copied an old `.env.local.example` once and never updated. Result: latest toolkit = latest models, no manual file edits required.
- **"Using <provider> model: X" print on every script run.** `ask-gpt.js` and `ask-gemini.js` print which model fired at the start of each invocation so users can confirm overrides took effect and notice when an auto-override happened.
- **Setup output shows current model defaults.** `scripts/setup/setup.sh` extracts the defaults from the runtime scripts at install time (greps `const DEFAULT_*_MODEL = '...'`) and prints them before "What to do next", with a one-liner noting we never read or write `.env.local`.
- **Maintainer reminder in `bump-version.sh`.** A new manual-TODO bullet covers updating `DEFAULT_*_MODEL`, appending the previous default to `KNOWN_STALE_*_MODELS`, and syncing `.env.local.example` + `API-KEYS.md` whenever a model is bumped.

### Fixed (found during `/review`)
- **Stale-model check is now case-insensitive.** A value like `GPT_MODEL=GPT-5.2` (wrong casing from a copy-paste) now triggers the override; previously the lowercase-only comparison silently let it through.
- **"Using model X" and deprecation warning routed to stderr.** Both diagnostic lines now use `console.error` instead of `console.log` so they stay out of the captured `/tmp/ask-*-debate.md` transcript that subsequent rounds re-read.
- **`bump-version.sh` reminder reordered.** The model-bump checklist is now a single ordered step ("append OLD default to KNOWN_STALE FIRST, then update DEFAULT") so a maintainer can't paste the new value into the stale list by accident.
- **Help text wording harmonized between `ask-gpt.js` and `ask-gemini.js`.** Both now say "Stale values are auto-overridden with a warning." instead of listing specific values inline, so the help line scales when more stale values are added later.

### Notes
- **`.env.local` is never read or written by any of this code.** Security design constraint: the file contains API keys, so all override logic lives in the Node scripts where the env value is already in memory. No backup files containing keys are created. No setup-time file edits touch `.env.local`. Users who want to silence the warning edit the file themselves.
- **No model bumps in this release.** Current defaults (`gpt-5.5`, `gemini-3.1-pro-preview`) are unchanged - confirmed via [ai.google.dev](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-pro-preview) that Gemini 3.1 Pro still ships only as `-preview`. This release is the machinery; future model bumps benefit from it automatically.
- **Issue #100's original framing was scoped up during `/explore`.** The issue asked for a passive "print defaults at end of setup" so users could eyeball-compare. During exploration the scope expanded to an active safety net once it was clear that passive printing relies on users manually fixing stale files - which most don't.

---

## v4.4.1 - Richer Review Explanations

### Changed
- **All review findings now follow a rigid 4-field structure** (#98) - `What / Why it matters / Example / Suggested fix`. The previous format was `Description / Why / Fix direction`. The new structure adds a real-world Example field (user or system consequence, not abstract risk) so each finding feels justified at any severity, even Suggest. Updated in `.claude/skills/shared/output-template.md`; all 8 review skills inherit automatically via `!cat` injection.
- **Skip rule added to `.claude/skills/shared/severity-anchors.md`.** Purely cosmetic findings (typos in non-user-facing comments, trailing whitespace, missing periods, single-char vars in short scopes, mixed quote-style preferences) with no functional/security/a11y/maintainability impact are dropped entirely instead of being bulked up to fit the 4-field structure. The existing Universal Anchors floors (secrets, data loss, a11y, requirements) still override the skip rule when relevant.
- **Suggest-severity illustrative example with boundary annotation** added to `output-template.md`. The example carries a meta-note ("would be skipped if X, is a Suggest because Y") that teaches the model the threshold between Skip and Suggest, not just the format. The current 3 examples were all Block or Warn - the model had no template for borderline cases.
- **`/review` orchestrator DRYed up.** The previously hardcoded duplicate Output Format block now inlines the shared template via `!cat`, wrapped in `<shared_template>` XML tags to isolate heading hierarchy. The orchestrator supplement now covers only what is orchestrator-specific: `[specialist]` tags, code+browser merge field order, and the suppress-inlined-Summary instruction.

### Fixed (found during /ask-gemini peer review)
- **Code+browser merged findings now preserve browser evidence.** When both specialists flag the same issue, the merged finding keeps Screenshot, Evidence, Expected, Actual fields in addition to the 4 base fields. Previously these would be silently dropped on dedup. Explicit merge field order: What -> Why -> Example -> Screenshot -> Evidence -> Expected -> Actual -> Suggested fix.
- **Duplicate Summary block in `/review` output.** The DRY refactor inlined the shared template's own Summary block under the orchestrator's own Summary block, producing two Summary blocks per report. Fixed by adding an explicit "do NOT render the inlined Summary" instruction in the orchestrator supplement.

### Notes
- **No new permissions, no setup-script changes.** All 8 review skills inherit the new structure automatically via existing `!cat` references. Downstream projects re-running setup just refresh the three modified shared/orchestrator files.
- **Issue 98's original framing ("model forced to manufacture issues" via biased phrasing) was reframed during `/explore`.** The actual problem turned out to be thin explanations + low severity bar, not invented findings. The "all clean" outcome question is deferred to a future issue.
- **`/ask-gemini` peer review caught two real bugs in the DRY refactor** (duplicate Summary, lost browser fields) that the initial `/review-*` skills did not. Confirms the value of running peer review after `/execute` even on small structural changes.
- **`/ask-gpt` did not run** for this release - OpenAI returned 429 quota exceeded on the initial review call. Gemini's 3-round debate was the only second opinion.

---

## v4.4.0 - Codebase Map Replaces INDEX.md

### Changed
- **`/index` is now a Codebase Map generator** (#97) - Issue #97 audited v3.4's flat-tree `INDEX.md` and found it did not save tokens (Claude still had to grep/read files to learn what they did). v4.4.0 replaces the flat tree with `CODEBASE_MAP.md`, a semantic map containing module purposes, entry points, dependencies, conventions, gotchas, and a navigation guide. `/index` now orchestrates parallel Claude subagents (one per ~250k-token chunk, max 5 chunks) to analyze the codebase, then synthesizes their findings into a ~10k-token map.
- **Consumer commands read `CODEBASE_MAP.md`** - `/explore` Phase 2, `/create-plan`, and `/pair-debug` all read the map at session start to inform their work. `/explore` performs a staleness check (compares HEAD with the map's commit) and warns if drift is detected. If the map is missing on first `/explore`, `/explore` auto-runs `/index` (lazy generation).
- **`/document` regenerates the map via `/index`** instead of calling the scanner directly. The map represents "the codebase at the last `/document` checkpoint."
- **`.claude/scripts/generate-index.js` repurposed.** The script no longer writes `INDEX.md` directly; it now emits a JSON manifest (per-file token estimates, chunk assignments, directory tree, current commit) consumed by `/index`. Same filename, completely new behavior - minimizes upgrade surprises.

### Removed
- **`INDEX.md` retired.** Setup detects and removes old `INDEX.md` files during upgrade (the original is preserved in `.toolkit-backup-*/` per issue #79). Downstream projects upgrading from v4.3.x have their old `INDEX.md` cleaned up automatically.

### Fixed (found during review of this release)
- **`GPT_MAX_TOKENS` env var now actually takes effect in `/ask-gpt`.** Surfaced while running the /ask-gpt review of issue #97 itself - the script's `maxTokens` was hardcoded to 4096 despite docs referencing the env var. One-line wire-up so the override works as advertised.

### Notes
- **Inspiration credit:** the semantic-map approach is inspired by [Cartographer](https://github.com/kingbootoshi/cartographer), a Claude Code plugin with the same goal. Rather than depending on an external plugin (which carries lifecycle risk - one variant `pect0ral/claude-cartographer` is already 404), v4.4.0 builds a native equivalent that integrates with this toolkit's existing slash command surface.
- **No new permissions needed.** The existing `Bash(node .claude/scripts/generate-index.js *)` permission covers the refactored scanner. Agent tool calls (subagent spawning) are built-in to Claude Code and not gated by allowlist.
- **The v3.4 lesson stands, with nuance.** The original lesson against mid-session scanning was correct, but it was over-applied during v3.4 to cancel one-time upfront generation as well, which left an empty file tree behind. v4.4.0 restores upfront generation while keeping mid-session scanning off. See LESSONS.md for the full re-read.

---

## v4.3.3 - GPT-5.5 Default

### Changed
- **`/ask-gpt` default model bumped from `gpt-5.4` to `gpt-5.5`** (#95) - OpenAI released GPT-5.5 on 2026-04-23. Updated default in `.claude/scripts/ask-gpt.js`, `.env.local.example`, and `API-KEYS.md`. Users on a different slug are unaffected: `GPT_MODEL` env var override still works the same way.
- **`/ask-gemini` default unchanged.** Verified during issue #95 research that `gemini-3.1-pro-preview` is still the only Gemini 3.1 Pro slug Google offers - no GA replacement exists yet.
- **Version stamps reconciled.** v4.3.2 shipped without `bump-version.sh` running, so `package.json`, `.claude/rules/toolkit.md`, and the `AGENT-SETUP.md` title all still claimed `4.3.1`. Bumping to `4.3.3` restamps all three. AGENT-SETUP also gains a backfilled "What was new in v4.3.2" block to close the gap in its release-notes section.

### Notes
- No setup-script, workflow, or behavior changes beyond the model default. Re-running setup refreshes the model default, version stamp, and `AGENT-SETUP.md` release-notes section.

---

## v4.3.2 - Gemini SDK Migration

### Fixed
- **`/ask-gemini` migrated from `@google/generative-ai` (EOL) to `@google/genai`** (#92) - Google deprecated the old SDK on 2025-08-31; no further bug fixes or security patches will land. Swapped `.claude/scripts/ask-gemini.js` to the actively-maintained `@google/genai` package. The three commands (`review`, `respond`, `summary`) behave identically: same prompts, same outputs, same `GEMINI_MODEL` / `GEMINI_USE_CONCAT_PROMPT` env knobs. Internally, the old `getModel()` helper was replaced by `buildRequest()` since the new SDK has no separate model object - model name and config now travel with each `client.models.generateContent({ model, contents, config })` call.
- **Setup-script cleanup recognizes both old and new dep names** - `scripts/setup/setup.sh` now lists both `@google/generative-ai` and `@google/genai` in its `TOOLKIT_DEPS` arrays, so users upgrading from a v4.2.x install still get the dead `@google/generative-ai` stripped from their root `package.json` even after this migration ships.

### Changed
- **`.claude/scripts/package.json`** now pins `"@google/genai": "^1.51.0"` instead of `"@google/generative-ai": "^0.24.1"`.
- **`AGENT-SETUP.md`** install description updated to reference the new SDK. Historical "What was new in v4.3.0" entries left intact - they accurately describe the v4.3 state when the dep was `@google/generative-ai`.

### Notes
- No user-facing behavior change. Existing `.env.local` `GEMINI_API_KEY` works as-is.
- Verified by running all three commands (`review`, `respond`, `summary`) plus the `GEMINI_USE_CONCAT_PROMPT=1` fallback path against the live API on the new SDK.
- Surfaced during `/review-deps` for issue #91 but left out of that PR's scope (issue #91 was about quarantining deps, not changing which deps are used).

---

## v4.3.1 - Periodic Audit Cleanup

### Fixed
- **`/ask-gpt` and `/ask-gemini` debate file flow** (#93 R1, R2) - The cumulative debate file passed to the script's `respond` mode was only being assembled in Step 5 (after all three rounds completed), so each `respond` call in rounds 1-3 ran without prior context (or failed on a missing file). Rewrote Steps 3-5 in both commands to build the debate file incrementally: each script call and each Claude turn appends to `/tmp/ask-gpt-debate.md` (or the Gemini equivalent) before the next step runs. The initial review is now seeded into the file in Step 3 so round 1's `respond` has full context.
- **`/worktree` now installs toolkit deps in new worktrees** (#93 R3) - After the v4.3.0 quarantine, fresh worktrees lacked `.claude/scripts/node_modules`, so `/review-browser`, `/ask-gpt`, and `/ask-gemini` silently failed in newly created worktrees until the user installed toolkit deps separately. Step 5 now installs both host project deps and toolkit deps as two separate `npm install --prefix` calls. Step 7's printed summary shows both install statuses.
- **LF line endings enforced for `.claude/scripts/`** (#93 D1) - Added `.claude/scripts/** text eol=lf` to `.gitattributes` (matching the existing `scripts/**` rule). Prevents Windows CRLF from breaking Node shebangs in toolkit runtime scripts.

### Changed
- **"Use this when / Don't use this when" markers added to nine commands and skills** (#93 R4) - The toolkit.md convention says every command should open with this guidance so users can pick the right one at a glance. Added markers to: `/explore`, `/create-plan`, `/execute`, `/document`, `/ask-gpt`, `/ask-gemini`, `/create-issue`, `/package-review`, and the `learning-opportunity` skill. Each block names a sibling command for the "Don't use" cross-reference.
- **`README.md` worktree section** clarified to mention that `/worktree` installs both host project and toolkit deps.

### Notes
- Driven by the periodic `/review-commands` audit run on 2026-05-03 (issue #93). The full audit report is committed at `reports/review-commands-2026-05-03.md`.
- The audit also surfaced six Suggest-level polish items (R5-R10) which are tracked in the report but not addressed in this release.
- Stale path reference in `LESSONS.md` corrected (#93 D2): browse.js path updated from the pre-v4.3 `scripts/browse.js` to `.claude/scripts/browse.js`. User-owned file, no functional impact.

---

## v4.3.0 - Quarantined Toolkit Deps

### Fixed
- **Toolkit runtime deps no longer pollute downstream `package.json`** (issue #91) - The four toolkit runtime deps (`openai`, `@google/generative-ai`, `playwright-core`, `@axe-core/playwright`) and the three runtime scripts (`ask-gpt.js`, `ask-gemini.js`, `browse.js`) now live in a quarantined `.claude/scripts/` folder with its own `package.json`. End users who clone a downstream project no longer inherit toolkit-only deps when they run `npm install` at the project root.
- **Env parser tolerates `export` prefix** (issue #85) - The `.env.local` parser in `ask-gpt.js` and `ask-gemini.js` now strips an optional leading `export ` from each line. Users who copy from shell-style examples (`export OPENAI_API_KEY=...`) get the key picked up instead of the misleading "OPENAI_API_KEY not found" error. `.env.local.example` also gains a one-line note steering users to the right format.
- **Unknown CLI flags fail fast in ask-gpt/ask-gemini** (issue #83) - `parseArgs` previously had no `default` case, so a typo like `--debate-files` was silently dropped and resurfaced later as a confusing "Missing required argument: --debate-file". Unknown flags now exit with a clear message pointing at `--help`.

### Changed
- **Install command for runtime deps is now `npm install --prefix .claude/scripts`** instead of `npm install @google/generative-ai openai ...` at project root. README.md, SETUP.md, AGENT-SETUP.md, and the setup-script "What to do next" output have all been updated.
- **Runtime scripts moved from `scripts/` to `.claude/scripts/`** in both the toolkit repo and downstream installs. Permissions, slash commands (`/ask-gpt`, `/ask-gemini`), and the shared `browse-api.md` reference have been updated to the new path.

### Migration
- **Auto-migrate on next setup run.** Re-running `setup.sh` or `setup.ps1` detects v4.2-and-earlier installs and:
  - Backs up `scripts/ask-gpt.js`, `ask-gemini.js`, `browse.js` to `.toolkit-backup-*/` and removes them.
  - Removes the four toolkit deps from the project's root `package.json` (preserves all other deps).
  - Removes `ask-gpt` / `ask-gemini` entries from the project's root `package.json` `scripts` block, but only when their command body still points at the old `scripts/<name>.js` path - protects user customizations.
  - Cleans stale `Bash(node scripts/...)` permissions from `.claude/settings.local.json` and adds the new `.claude/scripts/` equivalents.
- **CI/automation note**: any downstream pipeline calling `node scripts/ask-gpt.js`, `node scripts/ask-gemini.js`, or `node scripts/browse.js` directly will need to update the path to `node .claude/scripts/...`. Slash commands (`/ask-gpt`, `/ask-gemini`, `/review-browser`) need no change.
- After the migration, run `npm install --prefix .claude/scripts` to install the deps in the new quarantined location. Your old root `node_modules/` may still contain the toolkit packages - run `npm install` (or `npm prune`) at the project root to reconcile if needed.
- **Edge cases the migration does NOT cover automatically.** Clean these up manually if they apply:
  - Toolkit deps moved into `devDependencies` instead of `dependencies` (the migration only touches `dependencies` to avoid surprising changes).
  - Custom `ask-gpt` / `ask-gemini` npm scripts that no longer point at the literal `node scripts/<name>.js` path - the migration leaves these alone to protect user customizations.
  - Project-local Playwright/axe/openai installs you've added for your own code - not touched by the migration since they aren't toolkit-attributable.

---

## v4.2.2 - Documentation Audit

### Fixed
- **Documentation drift across user-facing docs** (issue #90) - Audited README.md and API-KEYS.md against the current toolkit state and fixed counts/lists that had drifted as features shipped.
  - `README.md` "Quick Setup" - replaced a single dense paragraph with a Copies / Preserves / Always-updates / Stays-in-toolkit-repo bullet list. Corrected the file list to include `.claude/skills/` and `browse.js`.
  - `README.md` "Full Setup" - removed the stale "the other 14 commands" count and named the two dependency groups inline so readers see they are independently optional.
  - `README.md` "How It Works: File Architecture" - added a `.claude/skills/<name>/SKILL.md` row, noting `project-context` is agent-only.
  - `README.md` "Customization" - updated the review-skill list from 6 to 8 (adds `review-deps`, `review-copy`) and corrected the path to point at `.claude/skills/<name>/SKILL.md`.
  - `API-KEYS.md` - replaced the stale "16 commands" count and clarified that `/review-browser` has its own optional Playwright install (no API key required).

### Notes
- No code, workflow, or downstream-propagated changes. README.md and API-KEYS.md are not copied to downstream projects by `setup.sh`. Re-running setup picks up the new VERSION and toolkit.md stamp; the doc fixes are visible only to people viewing the toolkit repo on GitHub or before they install.
- Brittle counts that drift each release were replaced with phrasing that ages well rather than re-citing a number that will need updating again.

---

## v4.2.1 - Rename-Aware Cleanup

### Fixed
- **Stale files after upstream renames** (issue #80) - `setup.sh` and `setup.ps1` now maintain a rename map (old name -> new name) alongside the existing legacy-command list. On install, old-named files in `.claude/commands/` and `scripts/` are backed up to `.toolkit-backup-*/` and removed, so renamed slash commands no longer pile up alongside their replacements. Covers the `dev-lead-gpt` / `dev-lead-gemini` -> `ask-gpt` / `ask-gemini` renames for both commands and runtime scripts.

### Notes
- Each removal is logged individually during setup so the user sees exactly what was cleaned up.
- Backup behavior from v4.2 is unchanged - any customizations you made to the old-named file survive in the timestamped backup directory.

---

## v4.2 - Safe Upgrades

### Added
- **Automatic backup before overwrite** (issue #79) - `setup.sh` and `setup.ps1` now preserve any file they would overwrite or delete by copying it to `.toolkit-backup-<YYYYMMDD-HHMMSS>/` at the target project root, with mirrored paths. Upgrades no longer destroy user customizations.
- **Byte-identical skip** - Files that match the incoming version byte-for-byte are left alone: no copy, no backup, no mtime change. Clean installs produce no backup directory.

### Changed
- **`.gitignore` propagation** - Added `.toolkit-backup-*/` to the toolkit's `.gitignore`. The existing `.gitignore` merge logic propagates this entry to target projects on the next install, so backup directories stay out of version control automatically.

### Notes
- Safe by default - no prompts, no flags. Backward compatible.

---

## v4.1 - Copy Review Skill

### Added
- **`/review-copy` skill** - Copy clarity and reader orientation review. Checks whether content orients a fresh reader. Use for web pages, blog posts, landing pages, guides, prototypes, and any reader-facing deliverable.
- **`/review` dispatcher integration** - Added `copy` to the `/review` command's focus arguments and dispatch table, so `/review copy` works and unified review can auto-dispatch copy reviews.
- **Shared reference updates** - Added Copy Review severity section to `severity-anchors.md` and Copy row to `output-template.md` specialist table.
- **Toolkit rules** - Added `/review-copy` row to the command reference table in `toolkit.md`.

### Notes
- No new permissions needed - `/review-copy` uses Read, Glob, Grep, Agent, and WebSearch, all already in `settings.local.json`.

---

## v4.0.1 - Setup Fixes

### Fixed
- **VERSION file now copied to target** (issue #73) - setup.sh checked for VERSION in preflight but never copied it. Now copies it alongside other upstream-owned files.
- **browse.js pipe permissions** (issue #75) - Added `echo`/`cat` pipe permission entries for browse.js. setup.sh now also injects absolute-path variants dynamically per project, so Claude won't prompt for permission when using the full filesystem path.

### Improved
- **Permission merge block hardened** - Paths passed via environment variables instead of string interpolation, fixing a latent quoting bug on paths with special characters. Stale absolute-path permissions from old project locations are cleaned up automatically on re-run.

---

## v4.0 - Plans Unlocked

### Changed
- **Plan location** - Plans moved from `.claude/plans/` to `plans/` at the project root. The `.claude/` directory is a protected path in Claude Code - only `commands`, `agents`, and `skills` subdirectories are excepted. Plans in `.claude/plans/` triggered permission prompts on every read/write, even in "Edit automatically" mode. Moving to `plans/` eliminates this friction.
- **setup.sh migration** - Setup now automatically detects and moves existing plan files from `.claude/plans/` to `plans/` when updating downstream projects. The old `.claude/plans/` directory is removed if empty.
- **Documentation** - All references to `.claude/plans/` updated across commands, skills, rules, README, and .gitignore.

---

## v3.5 - Skills Layer

### Added
- **Skills architecture** - Review commands migrated to `.claude/skills/` for agent discoverability
- **`/review` command** - Unified orchestrator that auto-detects changes, dispatches specialist skills in parallel, and combines findings into one report
- **`/review-deps` skill** - Dependency and supply chain security review (npm audit, outdated packages, maintainer risks, licenses)
- **`/codebase-to-course` command** - Turn any codebase into an interactive HTML learning guide
- **`project-context` skill** - Agent-only skill that provides project context to subagents
- **browse.js improvements** - Server auto-start (opt-in), accessibility scanning via axe-core, responsive viewport screenshots
- **Shared reference files** - `.claude/skills/shared/` eliminates duplicated content across review skills

### Changed
- Review commands (review-code, review-ux, review-plan, review-commands, review-browser, review-full) are now skills with SKILL.md format
- `/learning-opportunity` migrated to skill format (Claude can now offer it proactively)
- setup.sh copies `.claude/skills/` directories and handles legacy cleanup
- Browser QA now requires `@axe-core/playwright` for accessibility testing (optional)
- settings.local.json adds `npm audit` and `npm outdated` permissions

### Migration
- Re-run setup.sh to upgrade: old review command files are automatically deleted
- Add `@axe-core/playwright` to browser QA dependencies: `npm install @axe-core/playwright`
- Add `"Bash(npm audit *)"` and `"Bash(npm outdated *)"` to settings.local.json permissions if you have a custom config

---

## 3.4

- **Auto-generated project index** (issue #70) - New `/index` command and `INDEX.md` file. A deterministic Node script (`.claude/scripts/generate-index.js`) generates a file tree of all git-tracked files as indented markdown lists. Helps Claude understand project structure without burning tokens on blind exploration.
  - `setup.sh` generates `INDEX.md` on first run and copies the generator script
  - `/document` regenerates `INDEX.md` after each session
  - `/index` rebuilds `INDEX.md` on demand
  - `/explore` reads `INDEX.md` at the start of Phase 2 (falls back to manual discovery if missing)
  - `INDEX.md` is gitignored (local-only, machine-generated)
  - New permission: `node .claude/scripts/generate-index.js`

---

## 3.3

- **Self-Service guidance** (issue #69) - New "Self-Service" section in `toolkit.md` tells Claude to run commands itself instead of asking the user. Covers dev servers, tests, builds, dependency installs, service status checks, and linting. Explicit carve-outs for screenshots, judgment calls, and destructive actions.

---

## 3.2

- **Demo script** (issue #66) - Added `DEMO-SCRIPT.md`, a 5-minute presenter's script for live-demoing the full toolkit workflow. Covers explore, plan, execute, review, and AI peer review using a sample task. Includes timing markers, narration cues, fallback tips, and a pre-demo checklist.
- **Fix procedure block in debate commands** (issue #61) - Steps 6 (Present Results) and 7 (Await Approval) were outside the `<procedure>` block in both `ask-gpt.md` and `ask-gemini.md`. Moved the closing tag to after Step 7.
- **Fix Write tool guard in subagents** (issue #67) - When `/ask-gpt` or `/ask-gemini` runs as a background subagent, the Write tool rejects new file creation without a prior Read. Added Read-before-Write pattern at all 4 file creation points in both commands. Also replaced shell `cat` concatenation in Step 5 with Read/Write instructions.

---

## 3.0

- **Review findings cleanup** - Fixed broken internal link in README.md, SETUP.md step ordering (npm install before clone), and CHANGELOG strikethrough dead weight from v1.4.
- **`/peer-review` rewrite** - Was 23 lines of unstructured prose. Now has a severity-based evaluation framework, verdict summary table, and structured output template matching other review commands.
- **`/pair-debug` approval step** - Added Step 5 ("Wait for Approval") so the command doesn't dead-end after presenting a fix report.
- **`/execute` blocker examples** - "Critical blocker" is now defined with concrete examples (API incompatibility, bad architecture) vs. non-blockers (typos, syntax errors).
- **`/review-full` wording** - Clarified "don't reproduce specialist reviews" to mean "don't duplicate effort, but do recommend which specialist command to run next."
- **`/create-plan` parallel examples** - Added a concrete example of parallel vs sequential steps.
- **`browse.js` error messages** - Error messages now keep the first 3 lines instead of truncating to just the first, preserving debugging info from Playwright errors.
- **AGENT-SETUP.md fix** - "What gets updated" section now lists browse.js alongside ask-gpt.js and ask-gemini.js.

---

## 2.4

- **`/explore` vision mode** (issue #65) - The `/explore` command now has two gears. **Scoping mode** (default, existing behavior) for concrete features. **Vision mode** for strategy, ideation, and "I'm not sure what to build yet" thinking. Claude auto-detects which mode based on your input and announces the pick. Say "switch to vision mode" or "switch to scoping mode" at any time to override.
  - Vision mode questions: 10-star thinking, premise challenges, temporal questions, permission to scrap and rethink
  - Scope Dial: after exploring, pick Expand / Hold / Reduce to transition from big-picture to concrete direction
  - Phase 2 (codebase analysis) is optional in vision mode - skip straight to `/create-plan` if there's no code to analyze yet
  - Mixed-signal tiebreaker: defaults to scoping mode when input is ambiguous
- **`/explore` optional ASCII diagrams** - Phase 2 now includes lightweight ASCII diagrams when the feature involves flows, data paths, or multi-step processes. Claude auto-includes, asks, or skips based on the feature. Diagrams use indented arrows to surface hidden assumptions - each arrow is a place where things can break. Inspired by gstack's approach (issue #64).
- **Setup scripts now copy `browse.js`** - Previously, setup.sh and setup.ps1 only copied ask-gpt.js and ask-gemini.js. Now browse.js is included in both preflight checks and the copy step, so `/review-browser` works in new projects.
- **Playwright/chromium install guidance** - AGENT-SETUP.md, README.md, SETUP.md, and the setup script output now include optional steps for installing playwright-core and chromium. Dependency verification commands added ("Check what's already installed").
- **README "Full Setup (All Features)" section** - One-stop sequence for users who want every optional dependency installed, with verification commands.
- **`/review-browser` prompt improvements** - Self-healing server check (no forced question), auth wall guidance, confirmation step after initial screenshot, session cap (3-5, max 8), failure recovery guidance, `Why` field in finding template, network failure example in docs.
- **`/explore` prompt improvements** - UI/UX Preferences scope fixed (works after vision mode Hold/Reduce), Scope Dial Expand termination (caps at 3), mixed-signal tiebreaker asks user instead of silently defaulting, phase markers for transitions, vision-mode closing summary maps to `/create-plan` fields and includes diagrams.

---

## 2.3

- **`/review-browser` command** (issue #63) - QA a running web app using a headless browser. Claude navigates pages, clicks buttons, fills forms, takes screenshots, and reports findings with visual evidence. Uses a single-session JSON-in/JSON-out model with passive diagnostics (console errors, page errors, failed network requests).
- **`scripts/browse.js`** - Standalone headless browser script powered by Playwright. Accepts a JSON action sequence via stdin, runs all actions in one browser session, and returns structured JSON results. Supports `goto`, `click`, `fill`, `screenshot`, `text`, and `wait` actions with selector prefixes (`css:`, `text:`, `role:`).
- **`playwright-core` dependency** - Library-only install (no auto-download). Browser binary installed separately via `npx playwright-core install chromium`.
- **`/review-ux` cross-reference** - Updated to point users to `/review-browser` for testing running applications.

---

## 2.2

- **`/worktree` command** - Create an isolated parallel session from inside Cursor with one command. Creates a worktree, installs npm dependencies, copies `.env.local`, and prints the path to open in a new window. Pairs with `/document` for end-of-session cleanup (PR creation and worktree deletion).
- **`cp` permission added** - `Bash(cp *)` added to `settings.local.json` for copying `.env.local` into worktrees.

---

## 2.1.1

- **API-KEYS.md guide** - New beginner-friendly guide for setting up API keys using environment variables (recommended) or `.env.local` (fallback). Covers OpenAI and Gemini setup for bash/zsh and PowerShell.
- **Plan folder convention** - Plans now live in `.claude/plans/PLAN-issue-XX.md` (matching PLM project pattern). `/create-plan`, `/review-plan`, and `/review-full` updated. Legacy root-level plans still detected.
- **Version numbers aligned** - `package.json` (2.1.0), `VERSION` (2.1), and `CHANGELOG` now agree.
- **PowerShell .gitignore merge** - `setup.ps1` now merges `.gitignore` entries instead of overwriting (matching `setup.sh` behavior).
- **Script improvements** - File size guard (500KB limit), progress feedback during API calls, Gemini client initialized once, tighter transient error detection.
- **README setup restructured** - Two-path decision (Quick Setup vs Reusable Command) replaces four equal-weight options. Advanced options in collapsible section.
- **Debate file safety** - `/ask-gpt` and `/ask-gemini` now write each round to separate files and concatenate at summary, preventing data loss from mid-write errors.
- **Command prompt fixes** - Clearer wording in debate commands, explicit file overlap guidance in `/execute`, commit convention reference in `/document`, error handling notes, routing header on `/pair-debug`, `<rules>` tags on `pair-debug` and `create-issue`.
- **Explore Phase 2 structured** - Codebase analysis phase now has clear guidance on what to look at, when to stop, and what to present.
- **Missing permissions added** - `git worktree` and `git rev-parse` in `settings.local.json`.

---

## 2.1

- **Worktree support for multi-session workflows** - Running multiple Claude Code sessions no longer causes branch conflicts. The toolkit now detects worktree sessions and manages them automatically.
  - `/explore` and `/create-plan` auto-rename the worktree branch to `worktree-<issue-number>-<short-label>` when an issue is referenced
  - `/document` creates a PR from the worktree branch and offers to delete the worktree folder when you're done
  - New "Worktree Workflow" section in toolkit rules with setup guidance and conventions
  - `git worktree` added to the permissions table

---

## 2.0

- **`/review` renamed to `/review-code`** - The old `/review` command is now `/review-code`. Same functionality, plus a 4th sub-agent (Performance & Maintainability) and severity anchors.
- **4 new review commands** - Specialized reviews for different types of work:
  - `/review-commands` - Review slash command prompts for quality, workflow completeness, and cross-command consistency. Staff PM check.
  - `/review-plan` - Check if implementation matches a plan file. Auto-detects the most recent plan in `.claude/plans/`. Staff PM check.
  - `/review-ux` - UX review from code/markup - usability, accessibility, user flows, plus competitive research via web search. Staff Designer check.
  - `/review-full` - Pre-release cross-domain check. Mile wide, inch deep. Ends with Ready / Ready with conditions / Not ready recommendation. Staff Architect check.
- **Severity anchors** - All review commands share minimum severity floors: security exposure, data loss, accessibility blockers, and unmet requirements are never downgraded below Warn.
- **"Use this when" guidance** - Every review command now has clear guidance at the top for when to use it and when not to.
- **Removed `/ui-spec` command** - The `/ui-spec` command, `.claude/ui-reference/` folder, and all references have been removed. UI/UX preferences are now handled directly in `/explore` and `/create-plan`.
- **UI/UX preferences in `/explore` and `/create-plan`** - `/explore` now proactively asks about look and behavior for UI features. `/create-plan` includes an optional UI/UX Design section in the plan template.

---

## 1.4.4

- **Full default permissions** - `settings.local.json` now ships with 51 permissions covering all toolkit workflows (git, gh, npm, debate scripts, file tools, web tools, utilities). New projects no longer need to approve actions one by one. (Issue #53)
- **Permission syntax fix** - Migrated from deprecated `:*` syntax to space-asterisk (`Bash(git commit *)`) across both settings files.
- **Command templates use Write tool** - `/ask-gpt` and `/ask-gemini` now use Claude's Write tool instead of `cat` heredocs for creating context and debate files. Avoids permission prompts and follows Claude Code best practices.
- **`defaultMode: acceptEdits`** - New projects default to auto-approving file edits after a command is given. Plans and reports still show before execution.
- **Cleaned up settings.json** - Removed 3 redundant permission entries that are now covered by `settings.local.json`.

---

## 1.4.3

- **Fix: stale global commands** - Setup scripts (`setup.sh`, `setup.ps1`) now detect when `~/.claude/commands/` has files that share names with toolkit commands and warn you. Global copies override project-level commands, which causes outdated behavior even after updating the toolkit. Fix: delete the global copies. (Issue #52)
- **Troubleshooting docs** - Added "Commands seem outdated" entry to AGENT-SETUP.md, SETUP.md, and README.md.

---

## 1.4.2

- **Version discoverability** - Setup now stamps the installed version into `.claude/rules/toolkit.md` so users can check what version they're running. README has a new "Checking Your Version" section explaining where to look and how to update.
- **README: "How It Works" section** - New section explaining the file architecture: which files are yours (CLAUDE.md, LESSONS.md) vs. managed by the toolkit (toolkit.md, commands). Answers "why is CLAUDE.md empty?" and "how does Claude find toolkit.md?"
- ~~**README: "UI Spec & Design" section** - New section explaining what `.claude/ui-reference/` contains, that reference files are read-only libraries, and the `/ui-spec` -> `UI-SPEC-*.md` -> `/execute` flow.~~ (Removed in v2)
- **CLAUDE.md guiding comments** - Added HTML comments explaining this file is yours and pointing to toolkit.md and README for context.

---

## 1.4.1

- **XML structural tags** - Added XML tags (`<rules>`, `<procedure>`, `<template>`, `<output_format>`, `<conditions>`, `<guidelines>`, `<reference>`, `<phase>`, `<examples>`) to 9 AI-parsed files. Helps AI models distinguish content types (rules vs templates vs examples). Markdown headers stay for readability; XML wraps content blocks for parsing. No behavior change for users.

---

## 1.4

- *Note: This version introduced `/ui-spec` and related UI features, which were removed in v2.0.*
- **Model updates** - `/ask-gpt` now defaults to GPT-5.4 (was 5.2). `/ask-gemini` now defaults to Gemini 3.1 Pro Preview (was 3 Flash Preview).

---

## 1.2

- **`/review` refined** - Cleaned up the two-mode review introduced in v1.1 (removed "What Claude Missed" self-check, simplified sub-agent coordination).
- **Toolkit versioning** - Setup scripts now display version number in banner. VERSION file at repo root.

---

## 1.1

### Ruflo Patterns

Adopted 5 patterns from AI research to improve the core commands.

**`/review` - Simplified Two-Mode Review:**
- Small changes (1-2 files): single-pass review, no sub-agents
- Bigger changes (3+ files): three focused sub-agents in parallel - Security, Code Quality, Logic
- Severity: 🚫 Block / ⚠️ Warn / 💡 Suggest
- Finding IDs (R1, R2...) - say "fix R2 and R5" to approve specific fixes
- Staff Engineer Check for big-picture evaluation

**`/pair-debug` - New Command:**
- Focused debugging partner (not a teacher - that's `/learning-opportunity`)
- Logs-first habit: always starts with "check the logs"
- Repro contract: gathers expected vs actual, error text, environment
- Hypothesis + check IDs (H1/H2, C1/C2) - user picks which check to run

**`/create-plan` - Parallelization Tags:**
- Steps tagged `[parallel]` or `[sequential]` with deliverables and dependencies
- Optional Goal State section for features with 3+ steps

**`/execute` - Parallel Execution:**
- Pre-flight check: lists files per agent, downgrades to sequential if overlap
- User confirmation before spawning parallel work
- Integration checkpoint after parallel steps complete

**Compaction:**
- `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` set to 65% in `.claude/settings.json`

---

### Breaking: CLAUDE.md Split

Toolkit instructions have moved out of `CLAUDE.md` into `.claude/rules/toolkit.md`.

**What changed:**
- `CLAUDE.md` is now a short, project-specific template (your project info, preferences)
- `.claude/rules/toolkit.md` contains all toolkit rules (workflow, commands, git guidance, permissions)
- `toolkit.md` is auto-loaded by Claude Code and always updated when you re-run setup
- `CLAUDE.md` is never overwritten - it's yours to customize

**What existing users need to do:**
1. Re-run setup (`setup-claude-toolkit .` or `bash /path/to/setup.sh`)
2. Move any project-specific info from your old `CLAUDE.md` into the new `CLAUDE.md` template
3. Delete your old `CLAUDE.md` and re-run setup if you want a fresh template

**Why:** Previously, toolkit updates couldn't reach existing users because `CLAUDE.md` was skipped if it existed. Now, toolkit rules update automatically via `toolkit.md`, and your project info stays safe in `CLAUDE.md`.

### New Features

- **LESSONS.md** - Track what you learn across sessions. Created on first setup, never overwritten.
- **Staff Engineer Check** in `/review` - Big-picture evaluation: right approach, shortcuts to clean up, what to push back on
- **Outcomes section** in `/create-plan` - Record what actually happened vs. what was planned
- **"When to Stop"** in `/execute` - Stop and re-plan on critical blockers instead of pushing through
- **Subagent Strategy** - Guidance for Claude to use subagents for research and parallelize independent work

### Fixes

- **`/document` command** - Now aware of LESSONS.md and CHANGELOG.md. Includes file ownership guidance (won't edit `toolkit.md`). Clarifies what goes where: README for features, CLAUDE.md for project info, CHANGELOG for user-facing changes, LESSONS for learnings.

---

## What's new since v4.3.3

If you last installed v4.3.3, sixty-seven releases have shipped on top of it. v4.4.0 replaced the old flat-tree `INDEX.md` with a semantic `CODEBASE_MAP.md` that `/explore`, `/create-plan`, and `/pair-debug` read at session start. v4.4.1 tightened every review skill to a 4-field `What / Why it matters / Example / Suggested fix` structure so even low-severity findings feel justified. v4.5.0 added a stale-model safety net so `/ask-gpt` and `/ask-gemini` auto-override known-old defaults in `.env.local` and print the model that actually fired. v4.5.1 is a documentation-only release: README repositioned for newcomers, AGENT-SETUP graveyard trimmed, unmeasured cost claims removed, broken anchors fixed. v4.6.0 hardens the debate path: silent empty bodies and parallel-tab `/tmp` collisions are gone (#101), and `/ask-gpt` + `/ask-gemini` final summaries now use the same 4-field finding structure as `/review` (#103). v5.0.0 is the HTML milestone: human-read toolkit outputs (plans, reviews, debates, cycle summaries, `/explore` comparisons) gain optional HTML views, plus the new `/playground` and `/audit-html` skills - all additive, with markdown still canonical. v5.0.1 makes HTML artifacts open reliably on WSL (a deterministic opener script with real fallbacks) and fixes the Windows installer so `/index` works out of the box. v5.1.0 rewires HTML generation through a prebuilt-shell pipeline (`render-html.js`): reports open faster, filenames are timestamped so re-runs never collide, and an accessibility pass lands. v5.2.0 adds installer pre-flight reports with `--dry-run` and a tested custom-file guarantee, cuts command startup to one `session-init.js` call, restructures `/review` for token economy, pins `/index`'s heavy lifting to Sonnet, renders plan HTML through the shared pipeline (about 2x faster), splits the lessons log into an always-read index plus on-demand detail, and lets plans include test steps when the work warrants them. v5.3.0 adds an application-security review domain - a `review-security` lens that runs on every code change inside `/review` plus a standalone `/security-audit` for deep whole-repo passes - and sharpens every reviewer (expert personas wired into the dispatched subagents, a finding-level receipt rule, an overall verdict line, and a readability backstop). v5.4.0 bounds every open-ended loop with a verifier gate: approved review fixes are re-verified with countable verdicts (max 2 rounds), `/execute` caps fix retries at 3 attempts per step, debates end early when round 2 converges (up to 3 rounds), and `/index` auto-retries a failed chunk once before asking. v5.5.0 adds manifest-based overwrite guardrails to both installers (local edits inside managed files now warn, back up, and require confirmation or `--force` instead of being silently reverted), refreshes the debate scripts to `gpt-5.6-sol` and `gemini-3.6-flash`, reworks the WSL artifact opener (PowerShell-first, wslview dropped, UNC path printed when genuinely headless), and makes `/worktree` carry `CODEBASE_MAP.md` into new worktrees. v6.0.0 is the breaking one: the loop stops handing you a report and waiting, and instead fixes what it found, re-verifies its own fixes, and starts the next stage on its own, with "report only" and "no chaining" as the two per-run brakes. Around that sit the machinery that makes it safe (findings must carry a runnable receipt and survive a skeptical audit before anything is fixed, a pre-push tripwire reads every outgoing commit for secrets, and fixes are bounded and revertible), GitLab support alongside GitHub, and a second viewport that publishes any HTML artifact to a private Claude-hosted page while still opening it locally. v6.1.0 builds on that without changing it: the hosted page becomes the primary viewport for every HTML artifact (published to a private Claude-hosted page without a consent ask, the local browser open as the fallback, and each local file stamped with its page URL on line 1), `/document` keeps a correction ledger that `/error-analysis` ranks (the data never leaves your machine), `setup.ps1` reaches parity with `setup.sh` and both installers harden upgrades (atomic manifest, fuller backups, a gate for a file of yours at a path the toolkit newly ships), and the GitLab column of `host-cli.md` is tested end to end with three defects fixed. Re-run `setup.sh` (or ask your AI agent to follow [`AGENT-SETUP.md`](AGENT-SETUP.md)) to pick everything up. v6.1.1 is a patch on top of that: it fixes a v6.1.0 regression that dumped the plan shell's header comment onto every rendered plan page, and adds a guard so no shell can ship that way again. v6.2.0 adds the design workflow: when a feature has a look, `/explore` runs a named design step (an existing design system is never overwritten; new work gets three seeded prototypes to pick from), `/execute` runs a fresh-context design critic under the new M15 bound, `gen-media.js` generates seeds, images, video, and matted video behind your own keys with a prompt handoff when a key is absent, and both installers seed a user-owned `DESIGN-PROFILE.md` once. v6.3.0 rewrites what a review finding says. The four-field template (What / Why it matters / Example / Suggested fix) is gone: a finding is now one sentence carrying the defect and the harm, a second only when it can say who is hit or when it fires, a fix line that states a cost, and the check's real output attached instead of paraphrased. The caps are counted by `render-html.js` rather than requested by a prompt, and the review page becomes one standing page per repository that carries only what is open, says what changed since you last opened it, and can go empty. v6.3.1 is a patch on top of it: the receipt file the page reads is now actually written by the audit as each check runs, the standing page is rendered once per run after the fix loop so what it shows as open is what the loop left open, a focused single-lens run merges into that page instead of overwriting it, and the twenty-seven defects the v6.3.0 review found are fixed along with the fifteen its own review then found. v6.3.2 gives the cycle summary the same treatment: it becomes one standing page per repository that leads with what changed and why instead of a file inventory, keeps a running log of earlier cycles so time away does not lose them, and may carry a diagram when the cycle has a flow worth drawing; the wrap guard that five shells were missing now lives once in the shared tokens. v6.3.3 teaches the pre-push tripwire six credential formats it could not see, GitLab's `glpat-` above all, since the toolkit authenticates with `glab` on a GitLab install; it also gives the tripwire the test file it never had. See full per-version details below. v7.0.0 turns the toolkit into a Claude Code plugin: install once per machine, seed each project with `/tk:setup`, update with `/plugin update` and then `/tk:upgrade`, which audits the project's own files against the conventions that changed and fixes them through the loop; every review dispatch goes to a typed finder agent that preloads its criteria, and the copy-install scripts stay for other editors. v7.0.1 is a patch on top of it: the pre-push tripwire stops blocking a push over a mail client's mangled `https://mailto:` link, and the fixes made on `main` after the v7.0.0 tag reach existing plugin installs. v7.1.0 makes updates safe to take: the plugin installs from release tags behind a release gate, each session says when a project and the running plugin are on different versions, a project's own `.env.local` is read again, and `/tk:upgrade` repairs projects migrated on 7.0.x. v7.2.0 makes the review that `/execute` chains into see the committed work again, and stops setup, `/tk:upgrade` and the push check from surprising the projects that use them: settings backups and named rows, upgrade repairs that run on every upgrade, a push check that passes placeholders, fewer approval stops in default permission mode, and written steps for going back to an older release. v7.3.0 reads everything that changed from v6.3.3 to v7.2.0 again and fixes the 22 regressions it found, most of them the 7.0.0 plugin build leaving the copy-install path behind, and a review you type with no range now starts from your plan's own commits and says why. v7.3.1 closes the follow-ups those releases left open: toolkit scripts stop asking for approval in the middle of the loop, force pushes always ask, `/tk:upgrade` removes retired permission rows in one step and leaves `npm install *` alone, and the debate scripts move to the current OpenAI and Gemini libraries (Node.js 22 or newer). v7.4.0 lets a project extend a toolkit stage without editing a plugin file: five optional files in `.claude/toolkit/`, a folder the project owns, add its own review kinds, plan and execute gates, fix rules and severity anchors, and a project with no such folder sees no change. v7.4.1 is a patch on top of it: a review that could not finish no longer ships anyway, pushes that delete always ask, the push check reports more of what it cannot read, and `/tk:document`, the debate scripts and a focused review each say the true thing where they used to fail in a confusing way. v7.4.2 closes the one gap that hid every other update: a project running a stale plugin was told it was current, because every version check compared the project with the installed plugin and nothing compared that plugin with the latest release. v7.4.3 changes how the loop's judges decide: the plan and design critics return gaps instead of grades, a blind side-by-side judge keeps or reverts each design round, a behaviour pass checks what a screenshot cannot show, and the gaps the judges leave open are audited by the review instead of lost. v7.5.0 makes the prompts lighter and the helpers' models a choice: commands load about 11% fewer words, `/explore` asks whether a cycle runs its review and map helpers best, fit or cheap, every helper setting was measured before it shipped (the review helpers on planted bugs, the map helper on one chunk of this repository), and the review's scope line now comes from a script. v7.5.1 is a patch on top of it: `/tk:upgrade` now checks, on every upgrade, that a project's own agents and the toolkit helpers its commands call run on the model they should (C-14), and the README explains the model modes for those files and names C-13. v7.6.0 checks the files setup seeded once against every seed the toolkit has shipped (C-15) and keeps the lessons index to one-liners (C-16), adds a seam for the security findings that are noise in a project, lets a dispatched finder say what it could not check, and carries a text pass over the prompt files from a bundled prompt audit, with that audit's four follow-ups in the same release: the map's size cap and the review's merge pass moved into scripts, the upgrade audit remembers the findings it refuted, and the deferred wording sites are tidied. v7.6.1 is a patch: the upgrade audit's missing-ask-row finding names the harm the missing rows actually carry, the review's merge helper takes the folder the prompt points it at, and the seeded extension README defines its terms and says a project cannot lower the toolkit's severity floors. v7.6.2 is a patch: the standing review page resolves only findings on files the run reviewed, and the correction ledger captures the message typed after an interrupt instead of the interrupt marker. v7.6.3 adds rule M16, run before you reason: a guarded read-only runner (`run-checks.js`) executes the review's receipts and the `/tk:execute` test step and decides each one by machine, a project can list its own test step in `.claude/toolkit/checks.json`, `/tk:upgrade` suggests naming the command in a check step that names none (C-17), and `correction-extractor` runs on Haiku. v7.6.4 is a patch: the checks runner executes the words its guard judged instead of the raw check line, so nothing bash expands reaches a file the read fence never saw and no reader follows a link it discovers while walking, a pipeline fails when an early stage fails, quoted patterns and seven more test wrappers are accepted, and the manual lists what a check may start with. v7.6.5 is a patch: worktree detection no longer calls a subfolder of the main copy a worktree, `/tk:index` reads the list of oversized chunks from its scanner, and `/tk:package-review` and the host and worktree checks name their commands. v8.0.0 removes the generic `review-finder` agent and prose receipt expectations, splits the loop rules so reviews and upgrades read them whole again, and adds `/tk:merge`, check-first plans, the ledger's fix loop and upgrade receipts the checks runner accepts. v8.0.1 is a patch: Claude checks a claim at its source before stating it, the push guard stops blocking on a settings change carried in from main, the correction scan reads messages typed while Claude works, a copy-install rerun removes files the toolkit dropped, `/tk:upgrade` flags a pasted file of yours over the paste limit, and each branch gets its own review page. v8.0.2 is a patch: `/tk:package-review` is removed, because `/tk:ask-gpt` and `/tk:ask-gemini` run that review as a debate. v8.0.3 is a patch: the cycle page shows where the time went, the full test step keeps its own cost and skips a run on unchanged code, and Claude says what is coming before a long wait. v8.0.4 is a patch: the host check's fallback, the plan-name, branch-name and cycle-marker checks and the review's scope save no longer stop a default-mode session, and one fast test run no longer causes a false slowdown line. v8.0.5 is a patch: `/tk:index` refreshes only the parts of the map whose files changed, and rebuilds the whole map only when it has to. v8.0.6 is a patch: `/tk:merge` names what a landing deletes and waits for the host, `/tk:upgrade` reads the release notes against your project before it stamps, `/tk:review` checks your seam files and keeps every check's record, and a long lessons index is read in full. v8.0.7 is a patch: a hook runs the pre-push check before any push Claude makes, `/tk:review` loads its rules when each phase starts instead of all at once, `/tk:document` turns a doc that disagrees with the code into a finding, `/tk:merge` brings a worktree's records home, and `/tk:cloud` runs research and review in a cloud session. v8.0.8 is a patch: your own questions and labels for `/tk:create-issue`, a cycle page per branch, and a worktree's records brought home on every `/tk:document` run. v8.0.9 is a patch: the fix loop's re-verify round runs through one script mode that writes the verifier shards and the recheck rows and keeps a ledger of rounds, verdicts and checkpoints, and convention C-21 points a project's own loop command at it. v8.0.10 is a patch: the verify mode prints what to run next and the M3 rule says run what it prints, and each stage handoff is decided by a script that reads the files on disk. v8.0.11 is a patch: the explore summary names who and what else a change reaches in three fixed items, the handoff refuses a summary that leaves one out, the plan critic checks the plan against them, and the Jev shadow test is recorded with nothing in the loop changed. v8.0.12 is a patch: a rule or finding code written for the owner carries its meaning in plain words on first mention, the review digest line carries the words before the receipt, and the hand-off gate refuses a line without them or with a file name, hash, flag, function name or backticked term in it. v8.0.13 is a patch: the review's finders and judges treat what they read as data, never as instructions, the lessons index has a size cap that `/tk:document` reports with candidate cuts, and the maintainer's release gate blocks a release whose review is not measured on a second planted-bug project. v8.0.14 is a patch: Claude calls the toolkit's own parts by everyday names in anything written for the owner, a writing guide (`/tk:writing`) covers eight kinds of text a person reads, every exploration summary and plan opens with an In plain words block, and the dash rule also rules out a spaced hyphen used as a dash. v8.0.15 is a patch: over its 44,000-byte cap the session-start read covers only the last part of `LESSONS.md` and names what it skipped, a later stage skips a read whose text it still has, `/tk:document` writes new lessons as their rule and follows a nine-step trim guide over the cap, and `/tk:upgrade` reports an index over the cap. v8.0.16 is a patch: a plugin hook keeps Claude's commands in the project folder after a `cd` into a subfolder, and the review's recheck of a fix looks for the flagged text wherever it now sits, so in the usual proofs a fix that only moves the flagged line no longer passes. v8.0.17 is a patch: a landing from a worktree no longer stops at its own push, `/tk:merge` reads the project's fix rules and waits for a yes on a conflict it combined in an instruction file, and a project first upgraded before 8.0.6 is offered its earlier release notes once. v8.0.18 is a patch: a fix can no longer pass on a recheck its own session rewrote or filled in, review pages hide more secrets, and 24 things that could break another project are fixed. v8.0.19 is a patch: a review no longer undoes a correct fix that kept the words its check searched for, you can allow one more try at a fix, and planning and reviews no longer stop for approval at two of the toolkit's own checks. v8.0.20 is a patch: a skipped check before a plan step's work is caught at that step and repaired there, `/tk:setup` and `/tk:upgrade` stop with one line in a side copy or in a project kept below the top of a bigger repository, the upgrade's two run-once checks reach every project, and a review no longer stops at its read of a plan's must-check list or at a fix to a file git ignores. v8.0.21 is a patch: `/tk:document` no longer refreshes the codebase map and `/tk:merge` offers to once work has landed on main, the upgrade's check that your own reviewer agents cannot edit files runs on every upgrade, and two more upgrade checks run once per project. v8.0.22 is a patch: the folder guard stops a `cd` out of the project at the command that makes it, so Claude's shell never leaves the project folder. v8.0.23 is a patch: a command whose quoted text an apostrophe cuts is stopped before it runs, a plan's test line that guesses what a failing test prints draws a warning, a push from a folder whose path holds a space goes through, and a reviewer's note beside its findings no longer stops a review. v8.0.24 is a patch: before Claude recommends a fix, a follow-up issue, a test or a setting it checks that the problem is real and says what it checked, a review looks for a running app on port 8888 too, and a review asked to report only says so in its last line. v8.0.25 is a patch: Claude writes each sentence the way it would say it, a draft you ask it to check comes back with notes and is left as it is, a number on the review page no longer lands on an older finding, and the messages you typed reach the corrections reader as a file. v8.1.0 runs the toolkit in Codex too: one answer at `/tk:setup` writes a copy Codex reads, its stages move on by themselves as in Claude Code, and four small scripts keep Codex's sandbox locked while they save checkpoints, make side copies, read from the host and land work; the README and the plugin listing now present the toolkit as an open-source agent harness for AI coding agents. v8.1.1 is a patch: the two rules Codex keeps name the plugin's own scripts and are written only where a self-test shows the sandbox holds, side copies and landing ask again in Codex, the helper guard no longer undoes your own work, and the notes say only what was measured. v8.1.2 closes the audit's holes in the older checks: a reviewer's check may use only reading flags, the push scan asks the remote what it holds and reads more kinds of secret, the push guard stops pushes it could not see, every page shows unknown markup as text, and a known package flaw is lowered instead of dropped. v8.1.3 closes issue #325: Codex asks at side copies and landing by design and their two scripts are deleted, the debate and media helpers send only project and temp files and never a secret, a key file that came with a cloned project is skipped, and findings that only open alike stay apart. v8.1.4 closes issue #330 and settles issue #329: a practice run is no longer voided when the folder guard stops a move into a subfolder, the helper scripts find git, gh, glab and bash by their full path so a program planted in a project cannot run in their place, a review check's commands come only from search path folders named in full, and smaller audit fixes reach the map, the page opener, the browser driver, setup, the upgrade and the copy for other agents. v8.2.0 puts the goal first: every request is read back in one line, exploration asks for the goal and its check and then stops at four exits (stop, issue, build or plan), the build and the plan route both end on that check, a long plan offers a fresh session for the build, a settled finding lets the review move on, and Codex asks best, fit or cheap too.
