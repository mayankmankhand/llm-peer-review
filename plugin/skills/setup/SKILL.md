---
name: setup
description: Seed a project for the LLM Peer Review plugin, or migrate a copy-install onto it - the short rules file, gitignore lines, folders, LESSONS.md, DESIGN-PROFILE.md, the README of the .claude/toolkit/ extension folder, the marketplace pointer and permissions; managed toolkit files are removed (backed up first) and every custom file is kept. Run once per project after installing the plugin.
allowed-tools:
  - Bash
  - Read
  - Skill
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/setup-project.js *)"
  - "Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/setup-project.js)"
---

# Setup

**Use this when:** You installed the `tk` plugin and want this project ready for it: a fresh project, or one that carried the copy-installed toolkit (`setup.sh` or `setup.ps1`, any version).
**Don't use this when:** The project is already on the plugin and you want its custom files audited against a newer toolkit version (that is `/tk:upgrade`), or you are inside the toolkit's own repository.

## Critical Rules

<rules>

1. **The script decides, you relay.** Everything happens in `node ${CLAUDE_PLUGIN_ROOT}/scripts/setup-project.js`: detection, the page, the backup, the removal, the seed, the settings merge, the report. Never reproduce a step of it by hand, never edit a managed file yourself, and never "help" by deleting something the script chose to keep.
2. **A page is a decision (M1).** Exit code 3 means the script stopped before writing anything and needs a human answer. Present it as a decision a non-engineer can make: what it found, what the recommended default is, what `--force` will do. Only a clear yes reruns it.
3. **The toolkit's own repository is not a project.** The script checks whether `.claude-plugin/marketplace.json` at the root names the toolkit itself (a marketplace named `llm-peer-review`, or one that lists a plugin named `tk`) and exits 1 with `setup-project: this is the toolkit's own repository (its marketplace file names the toolkit); nothing to seed.` before it reads or writes anything (M16); relay that line and stop, and never read the JSON yourself: the source tree is what the plugin is built from, not something to seed. A project that publishes a plugin of its own has a marketplace file too, and is seeded like any other.
4. **No em dashes or en dashes** in anything you write, and no spaced hyphen standing in for one: rewrite the sentence. Hyphens stay inside words and in fixed line formats that ask for them. Quoted, dictated or locked text is never changed, even for a dash.

</rules>

## Procedure

<procedure>

1. **Guard.** The script makes the toolkit's-own-repository check itself, as its first act (rule 3): exit 1 with a message beginning `setup-project: this is the toolkit's own repository` means relay it and stop (M16); you never open the JSON yourself.

2. **Ask about other agents, then run the script** from the project root, once. Unless the user already said, ask one question first: "Also generate the toolkit for other agents? (codex, antigravity, gemini, none)", and say with it that Codex is tested; the Antigravity and Gemini CLI copies are generated but have never been run. Say too that naming a tool also adds the toolkit's push check as a git pre-push hook when the repository has none, so every push from this clone is checked, including ones typed by hand. None is the default.

   ```bash
   node ${CLAUDE_PLUGIN_ROOT}/scripts/setup-project.js
   ```

   When the answer names tools, add `--agents` with them comma-separated and `--git-hook` (`--agents codex,gemini --git-hook`): the first copies the toolkit into the project for those agents, the second writes a git pre-push hook when the repository has none, so every push from this clone, from those agents or typed by hand, runs the toolkit's push check. When the answer is none, add `--agents none`. With no clear answer add neither, and the script keeps the choice `.claude/.toolkit-state.json` records (none for a project that never chose).

   It detects one of four situations and says which in its first lines: a fresh project; a copy-install with its manifest (every managed file is classified against the manifest hash); a copy-install without a manifest (an install from before v5.5.0, provenance unknown, recognized by `VERSION` beside `.claude/commands/review.md` or, for an install from before `VERSION` was copied into projects, by the toolkit stamp in `.claude/rules/toolkit.md`); or a project already on the plugin (seed check only). On a migration it refuses to start on a dirty git tree, because the undo relies on git holding the tree as it was before the run.

3. **Read the exit code.**
   - **0, done.** Relay the report verbatim, and never shorten these lines, because each one is how the user learns what changed in a file they own:
     - the `.claude/settings.local.json` rows by name: `added:`, `removed:`, and `not added again`, the toolkit rows this working copy was offered before and the file no longer has (a row the user deleted stays deleted);
     - the `Offered-rows record:` line, which says the record is new, unreadable, or could not be written;
     - the `Backup:` line, the folder holding every settings file as it was before this run (and every removed file, after a migration);
     - `Kept as your own:`, root `scripts/` files that carry a helper script's name but are the project's own, and stay;
     - a `skipped (--force)` line for a settings file setup could not merge and left exactly as it was;
     - the `Toolkit copy for` lines: every file written for the other agents, and each one kept as it is because it was edited here, which setup never overwrites;
     - the `Git pre-push hook:` line, which says the hook was written, or names the hook already there and the line to add to it.

     When the run changed anything, the report ends with a one-line undo that restores the project when followed left to right (tracked files to check out, then files to delete, then files to copy back from the backup folder or restore by hand), and with a `Next:` line that steps 4 and 5 follow.
   - **3, paged.** Relay what it found: locally modified toolkit files with their diff summaries, files of unknown provenance (including a `VERSION` file it names for removal, so the user can say if it is the project's own), a dirty tree, a migration outside a git repository, or a settings file it cannot merge (`.claude/settings.json` or `.claude/settings.local.json` is not valid JSON or has the wrong shape; setup never replaces a file it cannot merge). State the recommended default (commit or stash first; outside a git repository, put the project under git and commit first, because a `--force` migration there has no `git checkout` undo and only the backup folder to restore from; on locally modified files, proceed, since each one is backed up and becomes an `/tk:upgrade` finding with the diff as its receipt; on a settings file, fix it by hand and rerun, since `--force` leaves that file exactly as it is and adds no permission row to it). Ask one question. On a clear yes, rerun the same command with `--force` added, keeping every option the first run carried (`--agents`, `--git-hook`): a paged run saves nothing, so an option left off is an answer lost. On anything else, stop.
   - **1, error.** Relay the message and stop. Do not retry blindly; the message names the cause.

4. **After a migration, hand off.** Say the things the report cannot: the first push will stop and ask you about the settings change (the pre-push tripwire, M11 in `${CLAUDE_PLUGIN_ROOT}/skills/shared/hitl-stages.md`, reads a new marketplace pointer in `.claude/settings.json` as a change to confirm); if the plugin was installed in this same session, `/reload-plugins` registers its commands and agents; the migration's locally modified files are now `/tk:upgrade` findings; the API keys need no move, because the debate and media scripts look for each key in a real environment variable first, then the project's own `.env.local` (from the working folder up to the git root, so the project's existing file keeps working), then `~/.claude/plugins/.env.local`; and from the next session on, a notice at session start asks for `/tk:upgrade` whenever the plugin is newer than the version this project was last audited at. Then announce the handoff in one line ("Setup complete, so I'm moving on to `/tk:upgrade` by myself to double-check your own files against this version's conventions. Say \"no chaining\" to stop here.") and invoke `/tk:upgrade` through the Skill tool. Say "no chaining" stops here (M14).

5. **Otherwise, follow the report's `Next:` line.** When it says to run `/tk:upgrade` (the project carries a rules file stamped by an older plugin, so its own files predate this version), announce the handoff in the same one line as step 4 and invoke `/tk:upgrade` through the Skill tool; "no chaining" stops here (M14). When it says to update the plugin first, relay that and stop. On a fresh project or a seed check, stop after the report: nothing pre-dates the plugin, so there is nothing to audit. Mention where the API keys go: the debate and media scripts take each key from a real environment variable first, then the project's own `.env.local` (from the working folder up to the git root), then `~/.claude/plugins/.env.local`, one file shared by every project on the machine. Only the toolkit's own key and model variables are read from those files. `API-KEYS.md` in the toolkit repository has the details.

</procedure>

## What the seed writes

<reference>

Write-when-absent, never overwritten: `CLAUDE.md`, `LESSONS.md`, `LESSONS-detail.md`, `DESIGN-PROFILE.md`, `.env.local.example`, `.gitattributes`, `artifacts/README.md`, `.claude/toolkit/README.md`, `plans/`, `artifacts/`, and the short rules file `.claude/rules/toolkit.md` stamped with the plugin version. Line-merged: `.gitignore`. Key-merged: `.claude/settings.json` (the marketplace pointer and the enabled plugin, which is what tells a collaborator's Claude Code to offer the install) and `.claude/settings.local.json` (`additionalDirectories`, the allowlist and the force-push ask rows, listed row by row in the toolkit reference's Permissions table; it sets no `defaultMode`, writes no row for a script in the project's own `.claude/scripts/`, which is dead under the plugin, and does write rows for the plugin's own scripts, at this machine's plugin cache folder and at the stable path, because a command's `allowed-tools` grant ends at the user's next message). Every path is listed in the report.

A copy-install's managed files (the toolkit's commands, agents, skills, scripts, including the helper scripts early installs put in the root `scripts/` folder, rules, and the manifest, plus `VERSION` only when the install wrote it: the manifest lists it, `.claude/commands/review.md` sits beside it, or it holds the rules-file stamp's version; a project's own `VERSION` stays) are backed up to `.toolkit-backup-<stamp>-plugin/` and removed; a file the manifest does not list is a custom file and is never touched. `.claude/.toolkit-state.json` records the install path and the version the project came from; `.claude/.toolkit-migration.json` records the migration, including every locally modified file with its backup path.

With `--agents`, setup also copies the toolkit for those agents from the plugin's `agents-layout/` folder: the skills to `.agents/skills/`, the scripts and shared files to `.agents/tk/`, the helpers to `.codex/agents/`, `.agents/agents/` (Antigravity) or `.gemini/agents/`, and the toolkit block between `<!-- tk:begin -->` and `<!-- tk:end -->` in `AGENTS.md` (and `GEMINI.md` for Gemini CLI), added to a file of the project's own and replaced in place on a rerun. `.agents/tk/manifest.json` records what it wrote, so a rerun, or `/tk:upgrade` after a plugin update, replaces only the files nobody edited; an edited file is kept and named. The state file records the choice as `agents`. `--git-hook` writes git's pre-push hook only when the repository has none.

</reference>
