# Install and Update

The install and update guide for the LLM Peer Review plugin and the copy-install for other editors. The README is the short version; this is the whole of it.

## Requirements

The plugin needs **Claude Code** with plugin support (2.x) and **Node.js 22 or newer** (from 7.3.1, the debate scripts' OpenAI library requires it). It is tested on Linux under WSL. Native Windows is untested: the plugin keeps the stable path the rules file names (`~/.claude/plugins/data/tk-llm-peer-review/current`) as a symbolic link, and on Windows without symlink rights that link is silently not created, so open the manual from the plugin cache instead. The copy-install for other editors runs on **macOS, Linux, or WSL** (Windows Subsystem for Linux). Windows users: [install WSL](SETUP.md#step-1-install-wsl) first. Native Windows PowerShell also works for setup and all non-debate commands; only `/ask-gpt` and `/ask-gemini` require bash/WSL. Browser QA (`/review-browser`) is not supported on native Windows yet: its script now writes to the Windows temp folder, but it has not been run there.

---

## Add to a New Project

Since v7.0.0 the toolkit is a Claude Code plugin. Nothing is copied into your project except a short rules file and a few seed files; the commands, skills, agents, and scripts live in the plugin and update in one command. Other editors keep the copy-install below.

### Install the plugin (Claude Code)

Inside Claude Code, from any folder:

```
/plugin marketplace add mayankmankhand/llm-peer-review
/plugin install tk@llm-peer-review
```

Or from a terminal: `claude plugin marketplace add mayankmankhand/llm-peer-review && claude plugin install tk@llm-peer-review -s user`. Restart Claude Code or run `/reload-plugins`, and the commands appear under the plugin's prefix: `/tk:explore`, `/tk:review`, `/tk:document`, and the rest. The plugin installs its own runtime packages (for `/tk:ask-gpt`, `/tk:ask-gemini`, `/tk:review-browser`) from its lockfile; nothing lands in your project's `package.json`.

### Seed your project

Open your project in Claude Code and run `/tk:setup`. Run it in the project's main copy, in a session opened at the top folder of its git repository: in a side copy or a subfolder it stops and changes nothing ([Where to run setup and the upgrade](#where-to-run-setup-and-the-upgrade) says why). On a fresh project it writes the short rules file `.claude/rules/toolkit.md`, `LESSONS.md`, `DESIGN-PROFILE.md`, `CLAUDE.md` (a short template: a Toolkit section plus project sections that are yours to fill in), the `plans/` and `artifacts/` folders, the gitignore lines, and a pointer to the marketplace in `.claude/settings.json` so a collaborator's Claude Code offers the install. Every file is write-when-absent: your existing files are never overwritten. The permission rows are the one list setup merges into an existing file: it backs up `.claude/settings.local.json` and `.claude/settings.json` before changing either, names every row it adds or removes, never adds back a row you deleted in that working copy, and stops without writing anything when a settings file does not parse. On a project that carried the copy-installed toolkit, it migrates instead; see [Update an Existing Project](#update-an-existing-project).

### Optional: API keys and Chromium

- `/tk:ask-gpt`, `/tk:ask-gemini`, and the design workflow's media helper look for each key in a real environment variable first, then in the project's own `.env.local` (from the folder the command runs in up to the git root), then in `~/.claude/plugins/.env.local` (one file shared by every project on the machine). Only the toolkit's own key and model variables are read from those files. A project `.env.local` that git tracks is skipped, with a warning, because it came with the project rather than from you. The three helpers send only files inside the project or the temp folder, and never a secret file such as `.env.local`. [API-KEYS.md](../API-KEYS.md) walks through it.
- `/tk:review-browser` needs Chromium once per machine: `npx --prefix ~/.claude/plugins/data/tk-llm-peer-review/current playwright-core install chromium` (on Linux and WSL also `sudo npx playwright-core install-deps chromium`). That `current` path is a link the plugin keeps pointing at its installed version.

### Cloning a project that uses the toolkit

A clone carries the project's `.claude/settings.json`, which names the toolkit's marketplace and switches the plugin on, but not the plugin itself and not your local permissions. On a machine that has not installed the toolkit:

```bash
claude plugin marketplace add mayankmankhand/llm-peer-review
claude plugin install tk@llm-peer-review
```

Then restart Claude Code, open the project, and run `/tk:setup`: it writes the permission rows, which live in `.claude/settings.local.json` and are never committed. Opening the project in Claude Code and trusting the folder adds the marketplace from the project's settings too, and Claude Code then shows the same install command.

### Recommended for a hands-off install: tell your AI agent

Paste this into Claude Code's chat and it will run the steps above for you:

> "Set up the workflow from this repo in my project. Follow the instructions in https://github.com/mayankmankhand/llm-peer-review/blob/main/AGENT-SETUP.md"

[`AGENT-SETUP.md`](../AGENT-SETUP.md) has the step-by-step instructions written for AI agents, for both the plugin and the copy-install.

### Copy-install for other editors (Cursor and any editor without Claude Code plugins)

Codex does not use this route: see [Other agents](#other-agents-codex-antigravity-and-gemini-cli). The setup scripts copy the same files into your project the way every release before 7.0.0 did. They stay supported until the per-editor layouts land (#144); Claude Code users should prefer the plugin, because a copy-install cannot be audited by `/tk:upgrade` and its scripts are replaced whole on every re-run.

#### Manual Setup (run the script yourself)

Prefer to run the setup script yourself? Pick the script that matches your shell:

**Bash (WSL, macOS, Linux):**
```bash
bash /path/to/llm-peer-review/scripts/setup/setup.sh /path/to/your-project
```

**PowerShell (setup and non-debate commands - see [Requirements](#requirements)):**
```powershell
powershell -ExecutionPolicy Bypass -File C:\path\to\llm-peer-review\scripts\setup\setup.ps1 -Target "C:\path\to\your-project"
```

Or run from inside your project directory (no target needed):
```bash
cd /path/to/your-project
bash /path/to/llm-peer-review/scripts/setup/setup.sh
```

> **Note:** If you run the script from inside the toolkit repository without specifying a target, it shows an error to prevent accidentally copying files into the wrong place.

**Preview first (optional):** add `--dry-run` (bash) or `-DryRun` (PowerShell) to see exactly what an install or upgrade would do - version gap, migrations, files that would be overwritten, custom files that are left alone, and where backups go - without changing anything:

```bash
bash /path/to/llm-peer-review/scripts/setup/setup.sh /path/to/your-project --dry-run
```

Every real run prints the same pre-flight report before it touches anything.

**Local edits are guarded:** if you edited a toolkit-managed file, setup detects it (via a hash manifest at `.claude/.toolkit-manifest.json`) and asks before overwriting - in a terminal it prompts, in scripts and AI-agent runs it stops and lists the files. Add `--force` (bash) or `-Force` (PowerShell) after the target path to proceed without the prompt; every replaced file is still backed up first and listed at the end of the run. The guard needs the hash manifest to compare against, so it applies from the second run onward: a first install into a project that already keeps its own root `VERSION` or `.gitattributes` replaces them with a backup and no prompt (the pre-flight labels them "provenance unknown").

**What setup does:**
- **Copies into your project:** commands, skills (including the prebuilt HTML shells), agent definitions (`.claude/agents/` - the worker roles `/review`, `/index`, `/document`, and `/execute` dispatch, carrying their model, effort, and tool settings), the rules file (`toolkit.md`) and the two version-stamped shared fragments (`html-outputs.md`, `toolkit-reference.md`), and all runtime and helper scripts (`ask-gpt.js`, `env-local.js`, `ask-gemini.js`, `browse.js`, `generate-index.js`, `render-html.js`, `merge-findings.js`, `run-checks.js`, `merge-check.js`, `doc-check.js`, `session-init.js`, `pre-push-check.js`, `correction-ledger.js`, `gen-media.js`, `open-artifact.sh`), plus `VERSION` and `.env.local.example`. Detects and removes any legacy `INDEX.md`. `CODEBASE_MAP.md` (a semantic map of your project) is generated on your first `/explore` run, when Claude auto-invokes `/index`. Setup also lands `.gitignore` (merged, not overwritten), `.gitattributes`, `VERSION`, `artifacts/README.md`, and the quarantined `.claude/scripts/package.json` and `package-lock.json`, and creates an empty `plans/` folder for your plan files.
- **Preserves your work:** `CLAUDE.md`, `LESSONS.md` (plus its companion `LESSONS-detail.md`), `DESIGN-PROFILE.md` (the design workflow's per-repo answers, see [`/explore`](COMMANDS.md#explore---understand-before-you-build) in the commands guide), and `settings.local.json` are skipped if they already exist - those are yours to customize. Custom files you add inside `.claude/commands/`, `.claude/skills/`, `.claude/agents/`, `.claude/scripts/`, or `.claude/rules/` are never modified or deleted (the toolkit's installer test suite plants a custom file in each of those folders, `.claude/agents/` included, and checks it survives an upgrade byte for byte), and anything setup does overwrite is backed up to a timestamped `.toolkit-backup-*` folder first. One thing setup does add to `settings.local.json` even on a first install: the two `browse.js` permission entries that need your project's absolute path, so `/review-browser` runs without a prompt.
- **Always updates:** the managed rules file (`.claude/rules/toolkit.md`) and the two version-stamped fragments in `.claude/skills/shared/` (`html-outputs.md`, `toolkit-reference.md`).
- **Stays in the toolkit repo:** setup scripts (`setup.sh`, `setup.ps1`, `install-alias.*`) are never copied.

See [How It Works](EXTENDING.md#how-it-works-file-architecture) for details on which files are yours vs. managed by the toolkit.

#### Reusable Command (for multiple projects)

Install a `setup-claude-toolkit` command you can run from anywhere:

**Bash (WSL, macOS, Linux):**
```bash
cd /path/to/llm-peer-review
bash scripts/setup/install-alias.sh
source ~/.bashrc  # or ~/.zshrc for zsh
```

**PowerShell (native Windows):**
```powershell
cd C:\path\to\llm-peer-review
powershell -ExecutionPolicy Bypass -File scripts\setup\install-alias.ps1
. $PROFILE  # Reload profile (or restart PowerShell)
```

> **Note:** If you don't have a PowerShell profile yet, the installer will create one for you automatically.

Then use it from anywhere:
```bash
setup-claude-toolkit /path/to/your-project
```

<a id="advanced-do-it-manually"></a>
<details>
<summary><strong>Advanced: Do It Manually</strong></summary>

Copy these into your project:

| What to copy | Where it goes |
|---|---|
| `.claude/commands/` (whole folder) | `your-project/.claude/commands/` |
| `.claude/skills/` (whole folder) | `your-project/.claude/skills/` |
| `.claude/agents/` (whole folder) | `your-project/.claude/agents/` |
| `.claude/rules/toolkit.md` | `your-project/.claude/rules/toolkit.md` |
| `.claude/settings.local.json` | `your-project/.claude/settings.local.json` |
| `.claude/scripts/` (`ask-gpt.js`, `env-local.js`, `ask-gemini.js`, `browse.js`, `correction-ledger.js`, `gen-media.js`, `generate-index.js`, `merge-findings.js`, `open-artifact.sh`, `pre-push-check.js`, `render-html.js`, `run-checks.js`, `merge-check.js`, `doc-check.js`, `session-init.js`, `package.json`, `package-lock.json`) | `your-project/.claude/scripts/` |
| `CLAUDE.md` | `your-project/CLAUDE.md` |
| `LESSONS.md` | `your-project/LESSONS.md` |
| `LESSONS-detail.md` | `your-project/LESSONS-detail.md` |
| `.claude/skills/shared/design-profile-template.md` | `your-project/DESIGN-PROFILE.md` (seeded once, never overwritten) |
| `.env.local.example` | `your-project/.env.local.example` |
| `.gitignore` | `your-project/.gitignore` |
| `.gitattributes` | `your-project/.gitattributes` |
| `artifacts/README.md` | `your-project/artifacts/README.md` |

Then in your project folder:
```bash
# One install covers everything - it stays inside .claude/scripts/ so your
# project's own package.json is never touched.
npm install --prefix .claude/scripts

# For /ask-gpt and /ask-gemini, set up your API keys:
cp .env.local.example .env.local
# Open .env.local and paste your API keys

# For /review-browser, install the Chromium browser:
npx --prefix .claude/scripts playwright-core install chromium
# On Linux/WSL, also: sudo npx playwright-core install-deps chromium
```

> The debate commands and the browser command are optional. Skip the API keys if you don't want `/ask-gpt` and `/ask-gemini`. Skip the Chromium install if you don't want `/review-browser`. The core workflow commands work either way.

</details>

> **Never set up a dev environment before?** Follow the step-by-step guide in **[SETUP.md](SETUP.md)**. It covers Windows (WSL), Mac, Node.js, GitHub CLI, Claude Code and the plugin, and API keys - everything you need from scratch.

> **Using Cursor or another editor without Claude Code plugins?** Install the tools that guide lists, skip its Claude Code and plugin steps, and use the copy-install above.

---

## Other agents: Codex, Antigravity and Gemini CLI

Claude Code is where the toolkit lives. If you also use Codex, one answer at setup puts a copy of the toolkit into your project that Codex can read, and the same five stages run there: explore, plan, build, review, write-up. A project that does not ask for it gets nothing new.

These are records of test runs; to turn Codex on, skip to [Turn it on](#turn-it-on).

**What has been tried.** Three full practice cycles on a small sample app, all in Codex CLI 0.172.0, on Linux under WSL, and each of 17 more commands once on its own ([the table of commands](#every-command-in-codex)).

- **2026-11-29, typed by hand, one stage at a time.** All five stages finished. Seventeen helpers ran, and none of them changed a file. A fix was confirmed by a separate helper, and the review page opened in the browser. On a free ChatGPT plan it used about a third of the month's Codex allowance.
- **2026-11-30, with nobody at the keyboard.** No person typed into Codex. A test script started it with `codex exec` and passed in four lines, one per call, in place of the lines a person would type: `$explore` with the problem, one answer to a question explore asked, "go" at the plan, and one answer to a question the review asked. Between those lines every stage started the next one by itself. The build saved its work with no approval asked, and the reviewers ran side by side. The review found 17 things and at first fixed none: one fix edits a command file, which always asks, as it does in Claude Code, and the first line had told it to change nothing else. The fourth line said yes and asked for the fixes. The review then fixed all 17, and a separate helper confirmed each fix. So this run does not show the review fixing by itself straight after the build. Nineteen helpers ran, and none of them changed a file. On a ChatGPT Plus plan it used about half of one 5-hour allowance window and 8% of the week's.

- **2026-11-30, from a side copy, ending in a real landing.** Again nobody typed into Codex. The test script passed in five lines: `$worktree`, `$explore` with the problem, "go" at the plan, an answer to how the project lands its work (a pull request), and `$merge` with the pull request's number. Codex made the side copy and did all five stages inside it, from a session opened in the main folder. It then opened a pull request on a private practice repository, merged it there, moved main forward on the machine, and removed the side copy and the branch. It asked four times in all, each time for something that leaves the machine: the push, the new pull request, the merge on the host, and deleting the branch on the host. Nothing else asked, and none of the toolkit's four scripts refused a step. On a ChatGPT Plus plan the five stages used about two thirds of one 5-hour allowance window.

That is three runs, all on the build that became v8.1.0. They show that the stages work in Codex and move on by themselves; they do not measure how well Codex reviews. [How well Codex reviews](#how-well-codex-reviews) does. The first was scored against an earlier, smaller bar than the two after it. Since v8.1.1 the side copy and landing steps of the third run ask you ([Side copies and landing ask](#side-copies-and-landing-ask)); that cycle was not run again. One more request, on 2026-12-01, tried an undo in the main folder on its own: Codex saved a checkpoint, undid it, and ran the printed `git apply` line itself, inside the sandbox, with no question asked, which left the file as it was before. The copies for Antigravity and Gemini CLI are generated the same way. They carry the same instructions in `AGENTS.md`, stages that move on and reviewers in a batch included, and the same entries for your own commands. The two rules files that let the toolkit's scripts run without a question are for Codex only. Those two copies have still never been run.

A script wrote each result from the files the run left, so nobody typed it. The second run's own line, for the record: `Codex cycle: stages passed 5 of 5; write-guard lines: 19; fix re-verified: yes; page: path printed; moved on: yes; side by side: yes; checkpoints: script; bar: met`. A write-guard line is one helper checked for changed files. `page: path printed` means the page was made and its path shown, since nobody was there to open a browser. `moved on` means each stage started the next one after its own check passed. `side by side` means reviewers ran together under one guard. `checkpoints: script` means every checkpoint was saved by the toolkit's checkpoint script, described below. `bar: met` means every proof the script looks for was there. The third run's line: `Codex side-copy cycle: stages passed 5 of 5; side copy: yes; pull request: yes; landed: yes; asks a route covers: 0; bar: met`. `pull request` and `landed` are read from the host's own answer, and `asks a route covers: 0` means Codex never asked for a step that one of the toolkit's four scripts carries.

What Codex's sandbox lets through is measured by a separate test, with no model running, last run on Codex 0.178.0-alpha.5 on 2026-12-17. [What Codex's sandbox refuses](#what-codexs-sandbox-refuses-and-what-happens-then) says what it found.

### Turn it on

You need the plugin working in Claude Code, a git repository (git 2.40 or later for checkpoints), and Codex CLI signed in and on your search path.

1. In Claude Code, in your project, run `/tk:setup`. It asks "Also generate the toolkit for other agents? (codex, antigravity, gemini, none)". Answer `codex`. On a project that is already set up, run `/tk:setup` again and say you want Codex.
2. Setup lists every file it wrote. Commit them. It names two files it keeps out of git, the rules files under `.codex/rules/` that hold full paths on your machine, and adds their lines to `.gitignore`. Before it writes them, it runs a short test of Codex's sandbox on this machine ([The sandbox self-test](#the-sandbox-self-test)); when the test does not hold, setup writes no rule, says why, and Codex asks before each checkpoint and each read from the host.
3. Open Codex in the project's main folder (`codex`). When it asks whether you trust the folder, say yes: Codex reads the toolkit's settings and its rules only in a trusted project.
4. Type `$explore` and your idea.

You should see Codex work through the explore stage, ask what it still needs to know, and stop at its exits: stop, issue, build or plan. Answer plan, and it writes the plan and waits for your go.

### What setup writes

| Path | What it is | Saved in git |
|---|---|---|
| `AGENTS.md` | The rules Codex reads at the start of a session, between two marker lines. Your own text around the markers is kept. | Yes |
| `.agents/skills/` | One folder per toolkit command. | Yes |
| `.agents/tk/` | The scripts and shared files the commands use, and the copy's version. | Yes |
| `.codex/agents/` | The helpers: the reviewers and the judges that check them. | Yes |
| `.codex/config.toml` | Codex's settings for this project: a higher cap on open helpers, and nothing else. It opens nothing in the sandbox. | Yes |
| `.codex/rules/tk-checkpoint.rules`, `tk-host-reads.rules` | Two rules, one for each toolkit script that may run outside Codex's sandbox without asking (see [The two scripts](#the-two-scripts-that-run-outside-the-sandbox)). Each names this machine's node program, the plugin's own copy of the script and this project's folder, so setup writes them on each machine, in the project's main folder only, and only where the sandbox self-test holds. | No |
| `.codex/rules/tk-sends.rules` | The rule that makes Codex ask before a push, a new pull request, a landing on the host and a new issue, and before 23 other writes to the host it names (a release, a comment, a close, an edit, a review, an API call), on GitHub and GitLab. The same on every machine. | Yes |
| `.agents/skills/<name>/`, `.codex/agents/<name>.toml` for your own commands | One short entry for each command, skill and helper of your own under `.claude/`. It points Codex at your file and copies nothing (see [Your own commands](#your-own-commands-in-codex)). `.agents/tk/own-pointers.json` lists the entries setup wrote. | Yes |
| `.git/hooks/pre-push` | The toolkit's push check, so every push from this clone is scanned for secrets, whoever makes it. Written only when the repository has no pre-push hook. It runs the plugin's own check. | Not part of git |

Antigravity's helpers go to `.agents/agents/` and Gemini CLI's to `.gemini/agents/`.

The push check hook runs the plugin's own check, through the plugin's stable link under your home folder (`~/.claude/plugins/data/tk-llm-peer-review/current/scripts/pre-push-check.js`), and never the project's copy, which a pull or a branch switch can change. When that script is not there, the hook blocks the push and says how to go on: put the plugin back and run its setup command in the project, or remove the hook to push without the check. `/tk:setup` rewrites a hook it wrote up to v8.1.0, which ran the project's copy first, and leaves any other pre-push hook alone.

Setup never writes through a link. When `AGENTS.md`, or a folder on the way to a file it writes, is a link, it writes nothing there and names the link in its report. Make `AGENTS.md` a file of its own to get the block.

### Typing a command in Codex

A toolkit command starts with a dollar sign in Codex, not a slash.

| In Claude Code | In Codex |
|---|---|
| `/tk:explore` | `$explore` |
| `/tk:create-plan` | `$create-plan` |
| `/tk:execute` | `$execute` |
| `/tk:review` | `$review` |
| `/tk:document` | `$document` |

- **Type the full name.** The list that opens on `$` starts with Codex's own entries, and a short filter picks one of those first: `$cre` offers Codex's "Create pet" above `create-plan`.
- **`/` is Codex's own.** A slash lists only Codex's built-in commands. Codex's `/review` is its own, simpler review, not the toolkit's.
- **The rest moves on by itself, after two stops.** After `$explore` and its questions, Codex stops at the exits and waits for your word: stop, issue, build or plan. Build makes the change, runs the goal check and saves a checkpoint. Plan writes the plan and stops there. Say go, and the build, the review and the write-up follow, each one starting only after the stage before it passed its own check. A stage that cannot hand off ends by naming the next command to type. Say "no chaining" to stop after the stage that is running.

### Every command in Codex

Every toolkit command but four is in the copy, typed with a dollar sign in place of `/tk:`; setup, upgrade, `/tk:error-analysis` and `/tk:cloud` stay in Claude Code. This is what each did when it was tried in Codex 0.172.0 on a practice project. The five stages were tried in three full cycles; each of the next seventeen was tried once on its own, on 2026-11-30; five were not tried. A script wrote the results from the files each try left.

The tries ran on the build that became v8.1.0 and were not run again. Fifteen of the seventeen rows used files that changed before v8.1.0 shipped, and the script that scored them read a page that failed to open as opened, and a missing record of approvals as no questions asked (fixed in v8.1.1). Since v8.1.1, `$worktree` and `$merge` also ask before each side copy step and each local step of a landing, and `$review-deps` scans the toolkit's own packages through `host-read.js`.

| Command | Result in Codex | What Codex asked for |
|---|---|---|
| `$explore`, `$create-plan`, `$execute`, `$review`, `$document` | Worked in three full cycles | In the last cycle, only what leaves the machine: the push and the new pull request |
| `$worktree` | Worked | Nothing (since v8.1.1: each side copy step) |
| `$merge` | Worked | Nothing for a landing on your machine (since v8.1.1: each local step). For a pull request, the merge on the host and deleting the branch there |
| `$index`, `$audit-html`, `$playground`, `$learning-opportunity` | Worked | Nothing |
| `$review-code`, `$review-security`, `$review-plan`, `$review-ux`, `$review-copy`, `$review-full`, `$security-audit` | Worked | Nothing |
| `$review-commands` | Worked after 1 yes | Opening its report page |
| `$create-issue` | Worked after 2 yes | Creating the issue: it leaves the machine, so it asks twice, once in Codex's reply and once in its own prompt ([why](#what-codexs-sandbox-refuses-and-what-happens-then)) |
| `$review-deps` | Worked after 3 yes | `npm outdated`, the scan of the toolkit's own script packages, and opening its report page |
| `$review-browser` | Worked after 6 yes | Starting your app, the browser check four times, and opening its report page |
| `$ask-gpt`, `$ask-gemini`, `$pair-debug`, `$peer-review`, `$codebase-to-course` | Not tried | |

One try of each is a small sample: it shows the command runs to its end in Codex, not how it does on your project. The review commands were tried with the words "report only", so their tries show the reviewers, the double-check and the report; the fixing is shown by the full cycles. A command that showed a page sometimes asked to open it and sometimes printed its path.

### Best, fit or cheap in Codex

`$explore` asks "Models: best, fit or cheap?", as `/explore` does in Claude Code, and the answer goes into the plan. A `mode:` word on `$review`, `$review-full` or `$index` (`$review mode:cheap`) changes it for one run. Codex's models stand in for Claude's tiers: `gpt-6.3-astra` for Fable, `gpt-6.2-sol` for Opus, `gpt-6.1-terra` for Sonnet and `gpt-6-luna` for Haiku. So best runs the reviewers on your session's model, fit (the default) on `gpt-6.2-sol`, and cheap on `gpt-6.1-terra`. The map helper runs on `gpt-6.1-terra` in every mode, and the judges always run on your session's model, as in Claude Code. No helper runs above your session's model, and a model your account does not have falls back to your session's model, with one line saying so. This map was set by hand on 2026-12-17, not chosen by the scored runs below. In those runs `gpt-6.2-sol`'s browser reviewer was redone every time, so expect fit's browser review to run on your session's model. Antigravity and Gemini CLI have no modes, and they never ask the question.

### How well Codex reviews

A full Codex review was scored on Notebook, the toolkit's practice app with nine planted bugs, on 2026-12-17, in Codex CLI 0.178.0-alpha.5 with the session on `gpt-6.3-astra` at high thinking. Each run reviewed the prepared change with all eight review types, report only, and a script scored the report against the answer key, so nobody typed a result. A run counts only when every reviewer ran on the model it was asked for. The runs came before the tier map above, so they are numbered, not named by mode: runs 1 and 2 kept the reviewers on the session's model, as best does now, and runs 3 to 5 tried `gpt-6.2-sol`, which fit now uses.

| Run | Reviewers asked to run on | Caught | Counts | Why it does not count |
|---|---|---|---|---|
| 1 | `gpt-6.3-astra`, the session's model | 8 of 9 | yes | |
| 2 | `gpt-6.3-astra` | 7 of 9 | yes | |
| 3 | `gpt-6.2-sol` | 8 of 9 | no | the browser reviewer's answer could not be read, so the review redid it on `gpt-6.3-astra` |
| 4 | `gpt-6.2-sol` | 9 of 9 | no | the same |
| 5 | `gpt-6.2-sol` | 8 of 9 | no | the same |
| 6 | `gpt-6-luna` | 9 of 9 | no | the copy reviewer's answer was redone on `gpt-6.3-astra` |
| 7 | `gpt-6-luna` | 6 of 9 | no | three reviewers' answers were redone on `gpt-6.3-astra` |

Runs 1 and 2 missed the README's unclear headline, and run 2 also missed the backup script's empty-folder bug. Each full review used about 43% of a ChatGPT Plus 5-hour allowance window and 6 to 7% of the week's.

What this does not show:

- **Pocket was not scored.** The second practice app, kept back to check a choice made on Notebook, was never run: measuring stopped after Notebook.
- **Two runs is a small sample.** Runs 1 and 2 differed by one bug, so a difference of one bug says little.
- **No cheaper model is proven.** Neither `gpt-6.2-sol`, which fit now uses, nor `gpt-6-luna` produced a run that counts. Where their reviewers answered, the reviews still caught most bugs, but part of every review was redone on the session's model.
- **`gpt-6.1-terra` was not scored,** though cheap now uses it.

### What Codex's sandbox refuses, and what happens then

Codex runs every command inside a sandbox. It refuses every write inside `.git`, it keeps the network off, and it refuses a local network listener. The toolkit leaves all three locks in place. What it needs beyond them goes one of four ways:

- **Two scripts run outside the sandbox without asking,** each let out by one rule and each refusing everything but its own few actions: saving a checkpoint, and reading from the host. [The two scripts that run outside the sandbox](#the-two-scripts-that-run-outside-the-sandbox) has them.
- **Side copies and landing ask.** Their steps write git's folder, and since v8.1.1 no script is let past that lock for them ([Side copies and landing ask](#side-copies-and-landing-ask)).
- **What leaves your machine asks.** A push, a new pull request, a landing on the host and a new issue ask twice: once in Codex's reply, as in Claude Code, and once in Codex's own prompt. A rule saved with the project makes Codex ask for each of them even if you turn the network on, as long as Codex types it in its plain form. The same rule names 23 other writes to the host, such as a release, a comment, a close, an edit, a review and an API call. A write it does not name, such as `gh pr reopen` or `gh workflow run`, asks only while the network is off, as the toolkit ships. [Sends typed in a roundabout way](#the-two-scripts-that-run-outside-the-sandbox) says what happens to a send typed another way.
- **A few things keep asking on purpose,** because no script could make them safe: opening a page in your browser, starting a local web server or the browser check, installing packages, `npm outdated`, and the dependency review's `gh api` call, which asks the host when a package last changed. Say yes, or do that one step in your own terminal. A page is an ordinary file, so you can also open the path Codex prints.

### Turning on the network or Full Access

Codex has two settings that open its sandbox, and the toolkit leaves both off. Turning either on is your choice, made in your own Codex settings (`~/.codex/config.toml`). Setup never sets them, and never in the project's `.codex/config.toml`: that file is saved in git, so a setting there would open the sandbox for everyone who clones the project.

- **The network on:** `network_access = true` under `[sandbox_workspace_write]`. Installs and `npm outdated` could then reach the internet without asking. The dependency review's `gh api` call still asks every time, because the rule for writes to the host covers every `gh api` call. What you give up: a send that Codex types in a roundabout way goes out without a question ([Sends typed in a roundabout way](#the-two-scripts-that-run-outside-the-sandbox)).
- **Full Access:** Codex's menu name for its `danger-full-access` mode, which turns the sandbox off. What you give up: every lock on this page. Codex could then edit the plugin's scripts the rules name, the rules themselves and the script the push check runs, and write anywhere on your computer.

Setup keeps the lock on git's folder for a reason it learned: an early version of the copy for Codex (#287) opened that folder, and the sandbox test found that a command inside the sandbox could then point git at a folder of its own, whose hooks git would run outside the sandbox the next time you commit.

Neither setting has been tried with the toolkit: every run on this page had all three locks on. The two names are from Codex 0.172.0's own text.

### Side copies and landing ask

An audit of v8.1.0 found a way out of the sandbox and four ways to lose work in the two scripts that carried side copies and landing. v8.1.1 stopped shipping them, and both have since been deleted, so Codex asks before these steps by design (#325). Making, renaming and removing a side copy (`git worktree add`, `git branch -m`, `git worktree remove`) and each local step of a landing (a merge, one side of a conflict, a finished merge, a pull, the landing's records) write git's folder, so Codex asks before each one, and you say yes. `$worktree` and `$merge` ask a few times each. Saving a checkpoint inside a side copy still needs no yes: the checkpoint script takes `--in <the side copy's folder>`.

Open Codex in the project's main folder and let it work in a side copy from there. Setup and the upgrade remove the side-copy and landing rules v8.1.0 wrote, and delete the copies of `land.js` and `sidecopy.js` that v8.1.0 put in `.agents/tk/scripts/` unless you edited them. Their report names each file they removed, and each edited one they kept.

### The two scripts that run outside the sandbox

| Script | What Codex uses it for | Attempts to misuse it, all held |
|---|---|---|
| `checkpoint.js` | Saving or undoing a checkpoint, in the main folder or, with `--in`, inside a side copy. | 36 |
| `host-read.js` | Reading an issue or a pull request, listing pull requests, fetching a branch from `origin`, and scanning your packages, or with `audit toolkit` the toolkit's own, for known problems. It only reads. | 14 |

**What the rules trust.** Each rule names four fixed words: this machine's node program, the plugin's own copy of the script (in the plugin's folder under your home folder, `~/.claude/plugins/cache/llm-peer-review/tk/<version>/scripts/`), `--project`, and this project's folder. So nothing in the project decides what runs outside the sandbox: Codex's sandbox cannot write the plugin's folder (measured on Codex 0.172.0), and a pull or a branch switch cannot change it. The same command naming another project, or naming the project's own copy in `.agents/tk/scripts/`, matches no rule and runs inside the sandbox, where git's folder stays locked. In the project, `node .agents/tk/scripts/<script> where` prints the exact command Codex types, or says what is missing. A rule names one version's plugin folder, so run `/tk:upgrade` after each plugin update: when an update removes the old folder, the command the rule names fails, and `where` says to run the upgrade.

**What they refuse.** Both act only on the project their rule names, take a few fixed actions, and refuse any other word, so nothing can be added to a command: no option, no second folder, no address. Both drop every git and Node setting they inherit, and start git by its full path, found outside the project and the temp folder.

- `checkpoint.js` starts no program the project could choose. It refuses in a project with a git hook, or with its hooks in a folder named by `core.hooksPath`, and runs git with hooks and the file-system monitor switched off. It refuses a file that git would pass through a filter or a merge driver named in a saved `.gitattributes` line, and reads every `.gitattributes` line from the last checkpoint, so a line written after its checks does nothing. That needs git 2.40 or later; with an older git it refuses.
- It also refuses a git settings file included from inside the project, a file name that is not valid UTF-8, and any step while a merge, cherry-pick, revert or rebase is stopped halfway. It never saves a folder that holds a repository of its own, and changes nothing while the project keeps one (a submodule): git checks one by starting git inside it, under settings the agent could have written. So in a project with a submodule, Codex asks before each checkpoint.
- An undo refuses a merge checkpoint, the project's first checkpoint, a commit that is not on this branch, and, in the main folder, a commit that changed the toolkit's own files under `.agents/` or `.codex/`.
- `host-read.js` fetches only from `origin`, and refuses an `origin` whose address or settings would start a program. It takes a plain branch name, fetches it into origin's copy, and makes a local branch of that name only when there is none, so a branch you already have never moves. It refuses a git settings file included from inside the project and a package file that is a link, and scans packages in a fresh folder under your home folder, where a settings file planted in the project is not read. It never changes anything on the host.

When one refuses, it prints `refused:` and the reason, and Codex asks you to do that step.

**After an undo.** Codex can keep one command running while it runs the next, and a program already working inside a side copy keeps write access to it (both measured on Codex 0.172.0). So `checkpoint.js undo`, in the main folder or in a side copy, never writes the folder's files. It changes only git's own records and ends by printing one command that brings the files up to date: `git apply .git/tk-pending/files.patch` in the main folder, or `git -C .claude/worktrees/<name> apply ../../../.git/worktrees/<name>/tk-pending/files.patch` in a side copy. Codex runs it next, inside the sandbox, with no question. Until it has run, the next checkpoint step in that folder refuses and prints it again, naming only the files still waiting when some were changed by hand meanwhile. Git meanwhile shows the waiting files as changed back to their old version, so commit nothing by hand until the printed line has run: an ordinary commit would save the old files back over the undo. A Claude Code session now stops such a commit and prints the line to run first; a terminal does not. To check by hand, run `git apply --check .git/tk-pending/files.patch` in the project's main folder: when it prints nothing, the files are still waiting, so run the same line without `--check`. A side copy's patch is checked the same way, with `--check` added after `apply` in the line the undo printed.

**How the rules were tested.** A sandbox test on Codex 0.172.0, run on this release's scripts and rules and again on Codex 0.178.0-alpha.5 on 2026-12-17, tried 50 ways to get something else out through the two rules, and all 50 were held. Each attempt is decided by an effect its check can see, such as the branch a save would move or a file a planted program leaves, and each ran after a control showed the same attack lands with the defence off. There is one attempt for each refusal the two scripts' first lines promise. The rest include editing the plugin's script, a rule or the self-test's record from inside the sandbox, the same command naming another project or the project's own copy, a setting put in front of the command, a planted program, and a program running inside the sandbox that swaps a side copy for a link while an undo works there. That is 50 named attempts on one version of Codex, on Linux under WSL, not proof that there is no other, and Codex's docs call rules files experimental. v8.1.0's notes said 49 attempts on four rules were held; about seven of those could not have failed as written.

**What the test found about side copies.** From a Codex session opened in the main folder, the sandbox does not protect the toolkit's files inside a side copy: a write landed there. Since v8.1.1 no rule and no hook runs a file of the project's copy, so such a write runs nothing outside the sandbox. Your own work in a side copy is at no more risk than in the main folder.

**Sends typed in a roundabout way.** The rule that makes a send ask matches the plain form of the command (`git push ...`, `gh pr create ...`), and Codex is told to type sends that way. Asked with no model running, Codex's rule checker answered `prompt` for all 30 plain forms: the seven sends a toolkit command makes, and 23 other writes to the host, such as a release, a comment or an API call. It matched no rule for six roundabout forms: git with `-C <folder>` in front, `gh` with `-R <repo>` in front, the command inside `bash -lc`, and the command after a setting such as `GH_REPO=...`. With the network off, as the toolkit ships, those still ask, because nothing reaches the host from inside the sandbox. They would go through unasked only with the network turned on in Codex ([Turning on the network or Full Access](#turning-on-the-network-or-full-access)).

**Rules files a project brings.** Codex reads every rules file in the `.codex/rules/` folder of a project you trust, not only the toolkit's three. The toolkit's promises cover its own rules. A commit that adds a rules file there could let a command of its choosing out of the sandbox, so after a pull you did not write, look at what `.codex/rules/` holds before you open Codex there.

### The sandbox self-test

A rule is safe only while Codex's sandbox keeps three folders out of an agent's reach: `.codex/rules/`, where the rules live; the plugin's folder, where the scripts they name live; and git's own folder. That was measured on Linux with Codex 0.172.0 and 0.178.0-alpha.5 only, so setup and the upgrade test it on each machine before they write a rule. From inside `codex sandbox`, in the project, they try a write into each of the three, which must all be refused, and a control write into the project, which must land. Anything a write left is removed.

- **Held:** setup writes the rule, and keeps a record of the test in the plugin's folder, under `selftest/`.
- **Not held, could not run, or no `codex` program on the search path:** setup writes no rule, removes one it wrote before, and its report says why. Codex then asks before each checkpoint and each read from the host.
- **A plugin folder inside the project or the temp folder** gets no rule either: the sandbox can write there.
- **A permission profile of your own** gets no rule either: when the project's `.codex/config.toml` or your own Codex settings pick a profile other than Codex's own (a `default_permissions` line), the test cannot speak for it, since it measures only Codex's own sandbox. A script started by a rule checks this on every start and refuses, so Codex asks.
- **When Codex updates:** a script started by a rule reads the Codex version, and when its record names another version or another project folder, it runs the test again first. It refuses until the test holds, and Codex asks you instead.

The project's own copy of a script runs no test: no rule names it, so Codex always asks before it runs outside the sandbox.

### Leave the project alone while a review runs in Codex

In Claude Code no reviewer or judge can change a file. Codex has no such lock, so each reviewer, judge and checker runs under the toolkit's write-guard: it records the project's files before the helper starts, puts back anything that changed when the helper ends, and the run starts that helper again. The guard cannot tell a helper's change from one you make at the same moment, so while a review runs in Codex, leave the project's files alone: an edit you make then is put back too.

- **Nothing you wrote is lost.** The guard keeps the text of every file it puts back under `reports/receipts/write-guard-undone/<label>/`, and its line names that folder. Look there if an edit of yours is gone.
- **A commit is never taken apart.** A path a commit changed while the guard was open stays as the commit left it, and the run stops and tells you, because only you decide about a commit.
- **A new repository is kept.** A new folder holding a repository of its own is named and left in place, never deleted.
- **A guard another run left open,** when Codex stopped in the middle of a review say, is never ended by a later run, which could put back the edits you made since. The next guard refuses to start and prints the line that closes it: `node .agents/tk/scripts/write-guard.js drop <label>`. That puts nothing back, and keeps the files as they were when the old guard began in the same kept-text folder.

### What does not work in Codex

- **No hosted page.** Pages open from your disk; nothing is published.
- **Helpers cannot be locked to read-only.** So each helper, and each batch of reviewers started together, is wrapped in the write-guard ([Leave the project alone while a review runs in Codex](#leave-the-project-alone-while-a-review-runs-in-codex)).
- **Side copies and landing ask at each step** in this release ([Side copies and landing ask](#side-copies-and-landing-ask)).
- **A Codex session opened inside a side copy asks at every step.** The two rules are written for the project's main folder only. Open Codex there and let it work in the side copy: `$worktree` makes one, and the stages then run in it.
- **The browser review needs two things from you.** Install the copy's packages once, with `npm install --prefix .agents/tk/scripts` in your own terminal, and say yes when Codex asks to start your app and the browser outside the sandbox. In its last try it asked six times: once to start the app, four times for the browser check, and once to open the report page.
- **The scan of the toolkit's own packages is new.** Since v8.1.1 the dependency review scans the toolkit's own script packages through `host-read.js audit toolkit`, as it scans yours, where it asked before. No real Codex session has run it yet.
- **Setup and upgrade stay in Claude Code,** as do the corrections log, the time report on the cycle page, `/tk:error-analysis` and `/tk:cloud`.
- **Five commands were not tried:** `$ask-gpt`, `$ask-gemini`, `$pair-debug`, `$peer-review` and `$codebase-to-course`. They are in the copy and may work.

### Your own commands in Codex

A command, skill or helper you wrote yourself under `.claude/` shows up in Codex too. Setup writes one short entry for it, which tells Codex where your file is and to follow it. Your file stays the only copy, so an edit to it needs no second step. Type it like any other: `$month-report` for `.claude/commands/month-report.md`.

- **After you add, rename or delete one,** run `/tk:setup` again in Claude Code, or `/tk:upgrade`. A new one gets its entry, and the entry of a deleted one is removed.
- **Setup never touches what you wrote.** It keeps a list of the entries it made, in `.agents/tk/own-pointers.json`. An entry you edited by hand, or one you made yourself, is kept and named in the report.
- **A command of yours with the name of a toolkit command gets no entry,** and the report says so. Codex lists the toolkit's one. Rename yours to use it in Codex.
- **A command in a subfolder of `.claude/commands/` gets an entry too,** named by its file name alone (since v8.1.1).
- **A skill you marked as not a command** (`user-invocable: false`, or `disable-model-invocation: true`) is never started by Codex from a plain request. Naming it still starts it.

Your `CLAUDE.md` is read as before, and so are your own rule files under `.claude/rules/` and the files in `.claude/toolkit/`. Measured on Codex 0.172.0: its list of commands for a practice project did not hold the project's own command before, and holds it now, and one real call used that command through its entry. A helper of your own started by Codex was not tried.

### Turn Codex on in a project: a checklist

Use this to be sure nothing was missed, or when Codex in a project does not behave as this page says.

**A project on the plugin**

1. In Claude Code, run `/tk:setup` and answer `codex` to the question about other agents.
2. Commit the files setup lists. Two rules files under `.codex/rules/` stay out of git on purpose; `tk-sends.rules` is saved. If the report says it wrote no rule, it says why: most often the sandbox self-test did not hold or found no `codex` program ([The sandbox self-test](#the-sandbox-self-test)).
3. Open Codex in the project's main folder and say yes when it asks whether you trust the folder.
4. Type `$explore` in full. The list that opens should show `explore`. A lone `$` is no test: that list starts with Codex's own entries, and the toolkit's commands sit below the first screen.
5. In the project, run each of these. Each prints the command Codex will type, which starts with the plugin's own copy of the script and `--project`. If one says no Codex rule names the script, or that the plugin's script is no longer there, run `/tk:setup` again in Claude Code on this machine.
   ```bash
   node .agents/tk/scripts/checkpoint.js where
   node .agents/tk/scripts/host-read.js where
   ```
6. For reading issues and pull requests, `gh` (or `glab` on GitLab) must be signed in on this machine: `gh auth status` says so.
7. After each plugin update, run `/tk:upgrade` in Claude Code. It refreshes the copy, the entries for your own commands, and the rules, which name the plugin's folder for one version.

**A project still on the copy-install** (toolkit files copied into `.claude/`, commands typed without `tk:`)

1. Move it to the plugin first: [Moving a copy-install to the plugin](#moving-a-copy-install-to-the-plugin). Only the plugin's setup writes the copy for Codex.
2. Then follow the list above.

**On every machine and in every fresh clone,** run `/tk:setup` once in Claude Code. The two rules name full paths on that machine, so they are not saved in git. Until they are written there, Codex asks before each checkpoint and each read from the host. A pull that changes the project's copy of the scripts changes nothing the rules let out, since they name the plugin's own copy. Run setup again after Node is upgraded or moved: each rule names the node program by its full path, and when that path is gone the command fails and `where` says what to run.

**Your own instructions for Codex** live outside the project, in your Codex home folder: `~/.codex/AGENTS.md`, or `~/.codex/AGENTS.override.md` when that file exists. Codex reads that file first and the project's `AGENTS.md` after it (Codex's docs, read 2026-11-30). The toolkit never writes there.

### Keeping the copy current

`/tk:upgrade` and `/tk:setup` in Claude Code rewrite the copy at the plugin's version. A file you edited inside the copy is kept and named, never overwritten. When Claude Code starts in a project whose copy is older than the plugin, a notice says so: see [Version notices](#version-notices).

To stop, run `/tk:setup` and answer `none`. The files already written stay until you delete them.

## Update an Existing Project

### On the plugin (v7.0.0 and later)

```
/plugin marketplace update llm-peer-review
/plugin update tk@llm-peer-review
```

From a terminal, the same two steps are:

```bash
claude plugin marketplace update llm-peer-review
claude plugin update tk@llm-peer-review
```

Keep the first step: `claude plugin update` on its own does not fetch the marketplace's catalog, so it would not see a new release. For a plugin installed for one project only, run the second step as `claude plugin update tk@llm-peer-review --scope project` from that project.

Either way, restart Claude Code or run `/reload-plugins`. That moves the plugin; your project has not changed. Until a session starts on the new release, the stable `current` link under `~/.claude/plugins/data/tk-llm-peer-review/` still points at the release you had before (the session-start hook moves it, and only a session start fires it: a restart starts one, while `/reload-plugins` loads the new release into the running session without starting one), so a script run through that path before then is the old release's. Then run `/tk:upgrade` in every project on the plugin, in its main copy at the top folder of its repository ([Where to run setup and the upgrade](#where-to-run-setup-and-the-upgrade)); the session notice asks for it in each project that is behind. It checks your own commands, skills, agents, rules and `CLAUDE.md`, plus `.claude/settings.local.json`, `.gitignore`, `.gitattributes`, `artifacts/README.md`, and a migration record git still tracks. Eleven of its checks run on every upgrade whatever version you came from; [CONVENTIONS.md](CONVENTIONS.md) lists them and what each one reads, and the four run-once checks: C-4, a one-time read of whether each of your own agents says what shape its answer takes; C-13, the one-time prompt audit of your own files; C-18, a one-time suggestion that git keep both sides when two branches each add a lesson; and C-20, a one-time question about how much text your own prompt files load. A project that began on a run-once check's version or later gets it on its next upgrade. The upgrade opens the cycle's issue, reads the [conventions](CONVENTIONS.md) that changed since the version the project was last audited against, and turns every file of yours that is behind one into a finding with a receipt: a command that still dispatches the old generic finder, a prompt that pastes review criteria, an agent with edit tools in a reviewer role, a path into `.claude/skills/shared/` that no longer exists in the project. The findings go through the same M2 audit and auto-fix loop a review uses, stopping once to ask, with every prompt file listed, before the first edit, then one sample `/tk:review` proves the loop on the new version and `/tk:document` records the cycle. A project with nothing behind is told so in one line.

In a project with Codex turned on, the update to v8.1.1 also needs `/tk:setup` once, run in Claude Code in the project's main folder, on each machine where you use Codex, with `codex` on that machine's search path. Setup rewrites the push check hook it wrote before, which `/tk:upgrade` leaves alone, and runs the sandbox self-test before it writes the two Codex rules. After that, `/tk:upgrade` after each update is enough: it rewrites the rules for the new plugin folder. The full steps are under Upgrading in the v8.1.1 notes in `CHANGELOG.md`.

The update to v8.1.2 changes one line of your `.gitignore`. The toolkit wrote `reports/`, which also hid any folder named `reports` deeper in the project; `/tk:upgrade` (or `/tk:setup`) replaces it with `/reports/`, which ignores only the toolkit's own folder at the top. A `reports/` line of your own is left alone. After the upgrade, look at `git status`: a folder named `reports` deeper down may show up for the first time. Commit it if it belongs to your project, or give it a line of its own in `.gitignore` (such as `src/reports/`) to keep it out of git.

From the release after v8.1.4, exploration always stops at four exits (stop, issue, build or plan) and waits for your word, instead of moving on to the plan by itself. If your project added a rule of its own that asks "full cycle, or just do it?" at that hand-off, it now asks a second time, so you can remove it. A plan written by an older version still hands off, with no goal check. An exploration summary written by an older version is refused until it carries an exit line, so finish it the current way: answer the exits, and on build or plan add the goal and your own words. The exploration command's own permission list gains the two rows for the checks runner with the plugin update; no row that setup writes changes.

Your own files are never overwritten by an update, because the update touches only the plugin cache. The files the toolkit does write into a project, the short rules seed, the state file `.claude/.toolkit-state.json` and, from v8.0.6, the adoption record `.claude/toolkit/adoption.md`, are the ones `/tk:upgrade` stamps. From v7.6.0, `/tk:upgrade` also reads the four files setup wrote once (`CLAUDE.md`, `LESSONS.md`, `DESIGN-PROFILE.md`, `.claude/toolkit/README.md`) and may offer the current seed's text for a paragraph or comment that is still an older release's (C-15). It also reads `LESSONS.md`, the one-line lessons index every session loads, and reports a bullet that has grown into a full write-up while there is no `LESSONS-detail.md` to hold it, or a lesson an old copy-install carried over from the toolkit's own log (C-16). Nothing is applied until you tick it on the approval page the upgrade shows once. A finding the upgrade's own audit refuted, such as a line in `CLAUDE.md` that records past work, stays out of later upgrades while that line is unchanged, so it is not raised at you again.

From v8.0.6, `/tk:upgrade` also reads the release notes the plugin carries: every entry since the version your project last recorded, checked against your own files. An entry your files overlap, restate a rule of, could use a seam from, or still name something it removed goes on the same approval page. The upgrade cannot stamp the new version until every entry has a row, `no action: <why>` or `raised: <what> Decision: <choice>`, and it keeps the rows in `.claude/toolkit/adoption.md`, one section per upgrade, so you can see what each upgrade read and decided. A project with no recorded version, or one from before 6.0.0, reads every entry from v6.0.0 once: several hundred. A project first upgraded before 8.0.6 has a record that starts after the version it began on, so its next upgrade offers the earlier release notes, once: it asks one yes or no before reading anything, reads them with the same four questions on a yes, and records either answer, so the question never comes back.

The upgrade that brings `/tk:merge` (C-18) also offers two lines for `.gitattributes`, `LESSONS.md merge=union` and `LESSONS-detail.md merge=union`, when git does not already merge your lessons files that way. With them, two worktree branches that each add a lesson no longer conflict on those files: git keeps both sides, and `/tk:merge` checks the result for a lesson written twice. It is a suggestion, and nothing is lost without it; `CHANGELOG.md` deliberately gets no such line. A project set up after this release gets the lines from setup when it writes `.gitattributes`; if your project already had its own `.gitattributes` at setup, add the two lines yourself. PRs opened before the update carry none of the new PR parts, and `/tk:merge` still lands them: it finds their cut point from git's branch log, reads their decisions from the PR text and changes, and keeps both sides of their changelog edits.

#### Version notices

Updates reach you from tagged releases, not from every commit on main. Each project records the toolkit version it was last set up or audited at, and when a session starts on a different plugin version, Claude tells you at the start of its first reply:

- **The plugin is newer than the project.** Run `/tk:upgrade` in the project. Nothing is blocked in the meantime. In a side copy of the project (a git worktree) the notice sends you to the main copy, which is where the upgrade runs.
- **The plugin is older than the project** (a collaborator upgraded the project first, for example). The pre-push check the toolkit runs before its own pushes (and any git hook your project wires to it) blocks the push until you update the marketplace and then the plugin, as above (`/plugin marketplace update llm-peer-review`, then `/plugin update tk@llm-peer-review`), and restart Claude Code, because an older plugin checks outgoing commits with older rules than the project was set up with. A push you type by hand in a project with no such hook is not checked.
- **The old copy-install still sits beside the plugin.** Run `/tk:setup` to migrate it, so you stop running the stale unprefixed commands by accident.
- **The project's copy for other agents is at another version than the plugin.** The notice names both versions. When the copy is older, run `/tk:setup` to rewrite it, in the project's main copy when you are in a side copy. When the copy is newer, update the plugin first: until then setup and the upgrade leave the newer copy as it is and say so. See [Other agents](#other-agents-codex-antigravity-and-gemini-cli).

### Where to run setup and the upgrade

Run `/tk:setup` and `/tk:upgrade` in your project's main copy, in a session opened at the top folder of its git repository. Both commands treat that folder as the project. In two places they cannot work, and there each stops with one line that starts `setup-project: wrong folder:` or `upgrade-audit: wrong folder:`, having read and changed nothing:

- **A side copy of the project (a git worktree).** A side copy keeps its own record of the permission rows you declined and of the findings the upgrade already ruled out, and it has none of the files git ignores, such as the migration record. An upgrade there would ask again what you had settled, skip what it could not see, and still mark the project as audited. The line names the main copy: open that folder and run the command there. The result reaches the side copy when its branch takes in main. A session that starts in a side copy of a project that is behind gets a version notice that sends you to the main copy too, and so does the notice about an old copy-install. Neither notice prints the folder's path, because Claude reads a notice and a folder can be named anything; the stop line is where the path is named. One file does not travel with a branch: `.claude/settings.local.json`, where the toolkit's permission rows live, is ignored by git. `/tk:worktree` copies it into the side copy it makes. If a side copy has none (one made with plain `git worktree add` starts without it), copy the file over from the main copy, or Claude asks again there for what the main copy already allows.
- **A project kept in a folder below the top of a bigger repository.** The line names the folder that holds the toolkit's files and the repository's top folder. The toolkit works only from a repository's top folder, so choose one of two ways out. Move the project into a repository of its own. Or set the toolkit up at the top folder, in this order. First move your own instruction files (`CLAUDE.md`, `LESSONS.md`, and your own commands, skills and rules under `.claude/`) up to the top folder. Then open a session there and run `/tk:setup`: it writes only the files that are missing, so the ones you moved stay exactly as they are. Last, delete the subfolder's `.claude/.toolkit-state.json`, which is the file the stop looks for. A copy-install kept in the subfolder is stopped the same way, by its record `.claude/.toolkit-manifest.json` or, for an install older than that record, by `VERSION` beside `.claude/commands/review.md` or the old stamp in its rules file. The second way out does not move a copy-install, so take the first: in a repository of its own, `/tk:setup` migrates it.

Two cases are not stopped. A first `/tk:setup` started in a subfolder of a repository that holds no toolkit files sets up the top folder, and the second line of its report names that folder. A side copy of a bare repository has no main copy to go to, so both commands run there; so does a side copy of a repository whose git folder is kept apart from its working folder (`git init --separate-git-dir`), because git records no main copy for it.

### Automatic updates

Off unless you turn them on: Claude Code leaves automatic updates off for third-party marketplaces such as this one, and setup never changes that. To turn them on, run `/plugin`, open **Marketplaces**, choose `llm-peer-review`, and select **Enable auto-update**. Claude Code then checks for a new release in the background after a session starts, and the new version loads after `/reload-plugins` or at the next launch; run `/tk:upgrade` in each project once it has. Setting the `DISABLE_AUTOUPDATER` environment variable turns every automatic update off. Turn automatic updates off before going back to an earlier release, so nothing moves you forward again unasked.

### Going back to an earlier release

1. In each project that uses the toolkit, while the newer release is still installed, lower the version the project records to the release you are going back to (here 7.1.0), then commit `.claude/.toolkit-state.json`:

   ```bash
   node ~/.claude/plugins/data/tk-llm-peer-review/current/scripts/upgrade-audit.js --rollback-to 7.1.0
   ```

   An older release's pre-push check blocks every push from a project that records a newer version, and this command is the one way to lower the record. It prints each value it changed.
2. Replace the plugin with the older release, with the marketplace pinned to that release's tag. Run these lines from a folder that is not a project, such as your home folder: run inside a project, the uninstall and the marketplace removal also delete the toolkit's marketplace and plugin entries from that project's `.claude/settings.json`.

   ```bash
   claude plugin uninstall tk@llm-peer-review --keep-data
   claude plugin marketplace remove llm-peer-review
   claude plugin marketplace add mayankmankhand/llm-peer-review@v7.1.0
   claude plugin install tk@llm-peer-review
   ```

   Then restart Claude Code. Uninstall with `--keep-data` first: removing the marketplace while the plugin is still installed also deletes the plugin's data folder. For a plugin installed for one project only, add `--scope project` to the uninstall and install lines and run them from that project, then put its settings back with `git checkout -- .claude/settings.json`.
3. If you reinstalled before step 1, the older release's push check blocks and names both versions. In each project, open `.claude/.toolkit-state.json`, set each of `version`, `previousVersion` and `auditedVersion` that is above the older release to that release (`7.1.0`), and commit the file.

To return to the newest release, run step 2 with `claude plugin marketplace add mayankmankhand/llm-peer-review` (no tag) in its third line, restart Claude Code, and run `/tk:upgrade` in each project.

### Moving a copy-install to the plugin

Install the plugin, then run `/tk:setup` in the project. It detects the copy-install, classifies every managed file against the installer's manifest, and stops to ask about any file you edited locally (each one is backed up and becomes an `/tk:upgrade` finding under C-6 whose receipt is the migration record's line for the file plus two hashes, the one the old manifest recorded and the backup copy's; the base to diff your edit against is the same file at the toolkit tag for the version the backup came from, not the current plugin copy). An install old enough to have no manifest is recognized too, by `VERSION` beside `.claude/commands/review.md` or by an early stamp in its rules file; every file it finds is of unknown provenance, so the run stops until you rerun with `--force`. Helper scripts an early installer copied into your root `scripts/` folder are removed with the rest (backed up first), while every other file there is left alone, and a `VERSION` file of your project's own is kept. On a clean or approved run it backs up and removes the toolkit's files, keeps every custom file, seeds the short rules file, merges the marketplace pointer and permissions (backing up both settings files first and naming every row it adds or removes), records the migration, and hands off to `/tk:upgrade`, which audits your custom files against every convention since the version you came from. The report ends with a one-line `Undo:` built from what that run actually did. Follow it left to right: `git checkout --` the tracked files it names, then delete the files it created (and its new folders, if empty), then copy the listed files back from the backup folder it names (or restore by hand the few it says git holds no copy of), then remove that backup folder. Use that line rather than a generic checkout, which would leave the new files in place and skip what only the backup holds. The first push after the migration stops to ask about the settings change, which is the tripwire doing its job. Your API keys need no move: the plugin's scripts read the project's own `.env.local` (after a real environment variable, before `~/.claude/plugins/.env.local`), so the file the copy-install used keeps working (see [API-KEYS.md](../API-KEYS.md)).

### Copy-install updates (other editors)

Re-run the same setup command (or ask your AI agent to follow [`AGENT-SETUP.md`](../AGENT-SETUP.md) again); it is safe to rerun, and the list below says exactly what it touches.

**What an upgrade touches:**

- **Overwritten** (tracked in the manifest, backed up first when they differ): `.claude/commands/*.md`, `.claude/agents/*.md`, all of `.claude/skills/` (including `shared/` and its shells), `.claude/rules/toolkit.md` (version-stamped, as are `html-outputs.md` and `toolkit-reference.md` under `shared/`), the toolkit scripts in `.claude/scripts/` (`ask-gpt.js`, `env-local.js`, `ask-gemini.js`, `browse.js`, `generate-index.js`, `render-html.js`, `merge-findings.js`, `run-checks.js`, `merge-check.js`, `doc-check.js`, `session-init.js`, `pre-push-check.js`, `correction-ledger.js`, `gen-media.js`, `open-artifact.sh`, plus `package.json` and `package-lock.json`), `VERSION`, `.gitattributes`, `.env.local.example`, and `artifacts/README.md`.
- **Preserved** (skipped if present): `CLAUDE.md`, `LESSONS.md`, `LESSONS-detail.md` (seeded only on a fresh install), `DESIGN-PROFILE.md` (seeded from the installed template), and `.claude/settings.local.json` (kept, with new toolkit permissions merged in).
- **Merged in place:** `.gitignore` (missing toolkit lines appended, comments skipped, no duplicates) and the permissions list in `.claude/settings.local.json` (missing template entries added, known-stale entries removed). Only that permissions list is merged; every other top-level setting in `settings.local.json` (such as `defaultMode`) is left alone. A project-level `.claude/settings.json` is never touched.
- **Migrated when needed** (backed up first): command files that became skills (v3.5), `.claude/plans/` to `plans/` (v4.0), the old top-level `scripts/` location to `.claude/scripts/`, toolkit dependencies stripped from your root `package.json`, a legacy `INDEX.md` removed (`/index` builds `CODEBASE_MAP.md` in its place), and each `.claude/` file the toolkit no longer ships removed, such as the `review-finder` agent 8.0.0 dropped (the list is the toolkit's own `scripts/historical-managed-paths.txt`, and the pre-flight names each file first).

**Before you upgrade.** The gate that stops a run when you edited a managed file is the one described under "Local edits are guarded" in [Manual Setup](#manual-setup-run-the-script-yourself) above. An install from before v5.5.0 has no manifest, so that gate cannot fire: its differing managed files show as `[differs, provenance unknown]` in the pre-flight and are replaced with a backup, with no prompt. For those, run `--dry-run` / `-DryRun` first, read that list, and copy anything you customized out of the backup folder afterwards. One more thing to know: a project that keeps its own root `VERSION` file or its own `.gitattributes` will have it replaced (backed up).

**If you need to undo it.** Setup creates `.toolkit-backup-<YYYYMMDD-HHMMSS>-<pid>` at the project root, and only when something is replaced or deleted. It holds every replaced managed file at its original relative path, files removed by a migration, your root `package.json` when it was cleaned, the previous `.claude/.toolkit-manifest.json`, and the pre-merge `.gitignore` and `.claude/settings.local.json`. Rollback is manual: copy files from the backup folder back to the same relative paths, manifest included. Files the upgrade *added* are not in the backup, but the restored manifest tells you which they are: open `.claude/.toolkit-manifest.json`; every path under `"files"` is one the toolkit tracks. Anything under `.claude/commands`, `skills`, `agents`, `scripts`, or `rules` that is not listed there and that you did not create was added by the upgrade and can be deleted. Leaving them is harmless; the next setup treats them as custom files. You can re-run setup later whenever you are ready.

**After upgrading:**

- Run `/index` if `CODEBASE_MAP.md` is missing or the upgrade removed an `INDEX.md`.
- If setup cleaned toolkit dependencies out of your root `package.json` (installs from before v4.3), run `npm install` at the project root so `package-lock.json` matches; setup does not touch the lock file.
- If your `CLAUDE.md` still says "report first" or carries a "CRITICAL RULES" block from an older version, retire that wording: the loop is auto by default from 6.0.0, and "report only" is a per-run phrase now.
- Permission entries in a project-level `.claude/settings.json` are yours to clean; setup never touches that file.
- Try `/audit-html` to see if any of your project's own markdown files would benefit from an HTML view. Toolkit outputs (plans, reviews, debates) already render HTML automatically; `/audit-html` is for your project's own long human-read pages.

Want optional features (`/ask-gpt`, `/ask-gemini`, `/review-browser`)? After re-running setup, run these in your project folder:

```bash
# Install the toolkit's runtime packages (one-time, stays in .claude/scripts/).
npm install --prefix .claude/scripts

# AI debate commands (/ask-gpt, /ask-gemini): set up API keys
cp .env.local.example .env.local
# Edit .env.local and paste your OPENAI_API_KEY and GEMINI_API_KEY
# Optional: FAL_KEY for video generation in the design workflow (see API-KEYS.md)

# Browser QA (/review-browser): install Chromium
npx --prefix .claude/scripts playwright-core install chromium
# On Linux/WSL only (apt-based; no --prefix needed):
sudo npx playwright-core install-deps chromium
```

**Check what's already installed:**
```bash
node -v                                                # Node.js
npm list --prefix .claude/scripts --depth=0            # toolkit runtime deps
npx --prefix .claude/scripts playwright-core --version # Chromium binary
```

### Checking Your Version

On the plugin, `/plugin` lists the installed version of `tk@llm-peer-review`. The version a project was last set up or audited at is recorded in `.claude/.toolkit-state.json`, along with the install path and the version it came from. The stamp near the top of `.claude/rules/toolkit.md` says which toolkit version its rules text matches; a clean `/tk:upgrade` raises that stamp only while the file's text still matches the shipped seed, so an older stamp on an edited file stays as it is:

```
<!-- Toolkit version: X.Y.Z | Managed by LLM Peer Review. ...
```

On a copy-install the same stamp shows the installed version; re-running setup updates it. See [CHANGELOG.md](../CHANGELOG.md) for what changed between versions, and its Upgrading sections for the conventions each release adds.

**Coming from before the CLAUDE.md split?** If your `CLAUDE.md` has toolkit rules mixed in (workflow, permissions, slash commands table), those now live in the plugin's `toolkit-reference` fragment, and the short seed in `.claude/rules/toolkit.md` points at it. Edit your `CLAUDE.md` to keep only project-specific information; `/tk:upgrade` flags the toolkit paths it still carries.


Every release since v4.3.3 is described in [CHANGELOG.md](../CHANGELOG.md#whats-new-since-v433), and the [releases page](https://github.com/mayankmankhand/llm-peer-review/releases) has the tags. The copy-install clones `main`, not a tag, so it also gets any work listed under Unreleased in [CHANGELOG.md](../CHANGELOG.md); the plugin installs the tagged release.
