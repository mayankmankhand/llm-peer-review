# HTML Viewing Rules

**In this copy for Codex, Antigravity and Gemini CLI:** this session cannot publish, because no tool outside Claude Code hosts a page. Every page opens locally with `bash .agents/tk/scripts/open-artifact.sh <file>`, rendered without `--no-abs`; the publishing steps below, and in any skill, do not apply.

How a page that `render-html.js` wrote reaches the user. When to render, where the file lands, and how the helper writes it are in `.agents/tk/skills/shared/html-outputs.md`.

## Viewing the Artifact

HTML artifacts are meant to be *viewed rendered in a browser*, not read as source. Do not hand the user a file link and stop: in an editor like Cursor or VS Code, clicking a file link opens the HTML source, which is exactly the friction this rule removes.

There are two viewports. **The hosted page is the primary one; the local browser open is the fallback.** This is the one decision, and every command points here rather than restating it:

```
render-html.js has printed a path
  -> Can this session publish? (the countable gate below)
    -> NO:  open it locally with open-artifact.sh. Done - this is the whole flow.
    -> YES: the render should have used --no-abs (see "Render for the viewport")
      -> publish to the private claude.ai page, record it (which stamps the local file), hand over the URL.
```

A user is never left with only a file path. Whichever branch runs, exactly one viewport opens, and neither branch asks the user for permission first; "Publishing the Artifact" below says why, and lists what is still gated.

### Render for the viewport

**Decide this BEFORE you run the render, not after.** The flag cannot be added to a file that is already written, and every call site below prints a copy-ready command; check the publish gate first, then run the command with or without the flag accordingly.

**When the session can publish, pass `--no-abs` to `render-html.js`.** Five of the seven shells turn a file reference into a `vscode://file/<absPath>` editor link, so without the flag a published page carries this machine's directory layout and account name. The flag deletes those absolute paths, and each of the five shells then renders that file reference as plain text rather than as a link - an editor link built from a relative path would leak nothing but be dead for every viewer. It also rewrites the repo root and home directory out of the page text wherever they appear as prose, so file references read as repo-relative; it does not claim to remove every absolute path on the filesystem.

The flag is keyed to the **capability gate** alone. A session that can publish renders without absolute paths, full stop: there is no later answer that could change where the page goes, so there is nothing to wait for and no second render to avoid.

A session that cannot publish renders normally and keeps its editor links, which is where they are actually useful.

### Opening it locally (the fallback)

Handing the file to the browser is not an outward-facing send: the file stays on this machine, and the browser is simply a different application opening it. This branch never asks the user for permission. If Claude Code itself asks permission to run `open-artifact.sh`, that is a permission matter, not something this rule can grant or withhold: on a copy-install, setup seeds the row into `settings.local.json`; on the plugin, each command that opens an artifact carries the grant in its `allowed-tools`, which lasts until the user's next message, and setup seeds the plugin script rows that keep it past that, so a prompt after an answered question means the project's `settings.local.json` lacks those rows: approve it once and suggest re-running setup.

Use the toolkit's opener script, which tries each platform launcher in order with real fallback and only fails when the environment is genuinely headless:

```bash
bash .agents/tk/scripts/open-artifact.sh "<file>"
```

Pass the absolute path `render-html.js` printed, typed out as literal words (see "Temporary folders" in `.agents/tk/skills/shared/html-outputs.md`; the script resolves either an absolute or a project-relative path). It handles macOS (`open`), WSL (PowerShell `Start-Process`, located on PATH or by full path, then `explorer.exe`), and Linux (`xdg-open`). It exits `0` when a launcher succeeded, `1` when every launcher failed or the path did not resolve; on WSL the headless message also prints the Windows-side (UNC) path so it can be pasted into a Windows browser.

- **On exit 0:** tell the user it opened, with the path, e.g. "Opened the review in your browser: `artifacts/html/review.html`".
- **On exit 1:** do not retry in a loop. The script already prints the "open this in your browser (not the editor)" guidance with the path, so relay that rather than restating it. It also prints `open-artifact.sh: file not found: <path>` on stderr before it tries any launcher, so that line (or `test -e "<file>"` from the project root, exit 0 meaning it resolves) settles whether the path or the environment is the cause before you call it headless (M16).

The `/playground` skill sits outside all of this: it never publishes and never auto-opens, because its output is throwaway `/tmp/` HTML the user pastes back (see the `playground` skill). It emits a clickable `file://` link in chat instead.

## Publishing the Artifact

Not in this copy: this session cannot publish, so no page is published and none is recorded in the index. Every page opens locally, as "Opening it locally" above says.
