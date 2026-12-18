# LLM Peer Review

[![CI](https://github.com/mayankmankhand/llm-peer-review/actions/workflows/test.yml/badge.svg)](https://github.com/mayankmankhand/llm-peer-review/actions/workflows/test.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Plugin version](https://img.shields.io/badge/dynamic/json?label=plugin&query=%24.version&url=https%3A%2F%2Fraw.githubusercontent.com%2Fmayankmankhand%2Fllm-peer-review%2Fmain%2Fplugin%2F.claude-plugin%2Fplugin.json)](CHANGELOG.md)

**An open-source agent harness for AI coding agents. You type one command and approve a plan; your agent explores, plans, builds, reviews and writes up, and every fix has to prove itself before it lands. Works in Claude Code and Codex. Free and open source.**

**For** anyone who builds software with an AI coding agent, from product managers to engineering teams, and wants the plan questioned before the code exists.

**Try it:** [install the plugin in two minutes](#try-it-in-two-minutes).

**AI agent doing the install?** Follow [AGENT-SETUP.md](AGENT-SETUP.md), a runbook with a check after every step. [llms.txt](llms.txt) lists the docs.

**Status:** the [latest release](https://github.com/mayankmankhand/llm-peer-review/releases) is the version in the badge above; every change is in [CHANGELOG.md](CHANGELOG.md).

## The problem

AI coding agents build the thing in minutes. Nobody questions the plan first, so what gets built is the first idea, polished. And a model checking its own work mostly agrees with itself. A harness puts a check at every stop: the plan is judged before any code exists, each build step has to pass a check it failed before, and each review finding has to survive a skeptical double-check before anything changes.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/diagrams/overview-dark.svg">
  <img src="docs/images/diagrams/overview-light.svg" alt="The toolkit as one line: gate in, explore, your exit (stop, issue, build or plan), create-plan with a critic loop, you approve, execute with a check loop and the goal check, review with an audit and fix loop, document, then merge when you start it; gate out, the check before every push, sits under document and merge; a dotted branch leads to the GPT or Gemini debate." width="578">
</picture>

In words: a check runs when Claude Code opens, you type `/tk:explore` and pick an exit, on plan `/tk:create-plan` writes the plan, you approve it, then `/tk:execute`, `/tk:review` and `/tk:document` run in turn. From a worktree (a parallel copy of your project), `/tk:document` opens a pull request (or saves its text, if your branches land on your machine), and you land it with `/tk:merge`, which checks that no work was lost. Before any push Claude makes, a second check looks for secrets. Every stop, up close: [How it works](docs/HOW-IT-WORKS.md).

- **You type `/tk:explore`, then pick an exit:** stop, issue, build or plan. On plan, the rest chains once you approve the plan: solid arrows run by themselves, dotted ones start with you.
- **Two brakes, one run each.** "No chaining" stops the handoff to the next stage. "Report only" stops the editing.
- **The same loop runs in Codex.** There the commands start with a dollar sign (`$explore`), and after you approve the plan the stages move on by themselves, as in Claude Code.

## A finding has to prove itself

Before you see the plan, a critic that never saw the conversation judges it. Each build step starts with a check that fails and is done when that check passes. Each review finding carries a runnable check and has to survive a fresh-eyes double-check before anything is changed. What survives is fixed, confirmed by a separate checker that did not make the fix, and saved as its own checkpoint.

## What a run looks like

The end of a real review, copied from its report: a December 2026 cycle on Codex side copies.

```
- Specialists run: 5 of 5
- Files reviewed: 32
- Blocks: 0 | Warns: 9 | Suggests: 3 (audit survivors)
- Deduplicated findings: 18 (20 raw findings from specialists), plus 4 seeded from split notes; audited out: 10

- R2: FIXED - Editing one landed file before the apply no longer drops the guard, so the files still waiting keep the next step refused - new landing test, failing before and passing after; fresh checker
- R12: FIXED - Pull now succeeds and moves nothing when the local main is ahead of the remote - new landing test, failing before and passing after; fresh checker
- R22: FIXED - A run stopped right after claiming a side copy no longer leaves that copy busy for good - two new side copy tests, one failing before and passing after; fresh checker

Full suite after the fixes: 45 of 45 suites exit 0
```

Five reviewers raised 20 findings. After merging, with 4 notes carried from earlier, the double-check threw out 10 and the 12 survivors were fixed (R numbers are findings; three are shown). Each fix names its proof.

## Where it runs

| Tool | Status | How to turn it on |
|---|---|---|
| Claude Code | Works | The plugin: [Try it in two minutes](#try-it-in-two-minutes) |
| Codex | Works, tested on Codex CLI 0.178.0-alpha.5; review quality [partly measured](docs/INSTALL.md#how-well-codex-reviews) | Answer `codex` at `/tk:setup` in Claude Code: [Other agents](docs/INSTALL.md#other-agents-codex-antigravity-and-gemini-cli) |
| Antigravity and Gemini CLI | Generated, never run | The same answer at `/tk:setup` writes their copy |
| Cursor and other editors | Supported through the copy-install | [docs/INSTALL.md](docs/INSTALL.md) |

## Commands, ranked

| Command | What it does |
|---|---|
| `/tk:explore` | Understand the problem and pressure-test the idea before any code, in scoping or vision mode |
| `/tk:create-plan` | Write a step-by-step plan with status tracking, judged by a fresh-context critic before you see it |
| `/tk:execute` | Build it check-first: each step's check fails before the work and passes after it; commit each green step and update the plan as it goes |
| `/tk:review` | Detect what changed, run the right specialists, audit their findings, fix the survivors, re-verify every fix |
| `/tk:document` | Update the docs, lessons, and changelog to match what was built, with a standing cycle summary |
| `/tk:ask-gpt` | Debate a plan or a change with ChatGPT, up to three rounds, verdict at the end |
| `/tk:ask-gemini` | The same debate with Gemini |

Every command, including the review skills, is described in [docs/COMMANDS.md](docs/COMMANDS.md); the full table is in the shipped manual, [toolkit-reference.md](.claude/skills/shared/toolkit-reference.md#slash-commands). How one debate led to four fixes: [the debate story](docs/COMMANDS.md#ask-gpt-and-ask-gemini---debate-with-another-ai).

## Try it in two minutes

Inside Claude Code, from any folder:

```
/plugin marketplace add mayankmankhand/llm-peer-review
/plugin install tk@llm-peer-review
```

Restart Claude Code, open your project, and run `/tk:setup`. It writes a short rules file and a few seed files; nothing else lands in your project, and your own files are never overwritten.

Needs Claude Code 2.x with plugin support and Node.js 22 or newer. Also use Codex? One answer at setup adds the toolkit for it: see [Other agents](docs/INSTALL.md#other-agents-codex-antigravity-and-gemini-cli). Cursor and other editors use the copy-install in [docs/INSTALL.md](docs/INSTALL.md). API keys are needed only for the debates: [API-KEYS.md](API-KEYS.md).

## How we got here

- **January 2026:** a way to stop copying feedback between Claude and ChatGPT by hand, inspired by [Zevi Arnovitz's workflow on Lenny's Podcast](https://www.youtube.com/watch?v=1em64iUFt3U).
- **February 2026:** the first full debate reviewed this codebase before it went public; two of its fixes landed the same day.
- **v5.2.0, June 2026:** lessons from past runs feed into later ones.
- **v6.0.0, August 2026:** the loop runs by itself. A review fixes what it found and checks its own fixes.
- **v7.0.0, September 2026:** a Claude Code plugin instead of copied files.
- **v8.0.0, October 2026:** every build step proves itself with a check that fails first, and `/tk:merge` lands work checked for anything lost.
- **v8.1.0, December 2026:** the same loop in Codex.

Every repository on [this profile](https://github.com/mayankmankhand) was built with it, in daily use since January 2026; the [releases page](https://github.com/mayankmankhand/llm-peer-review/releases) has the history.

## What's next

Only work that has an open issue:

- Measure how well the review catches bugs in Codex, and record its sessions ([#315](https://github.com/mayankmankhand/llm-peer-review/issues/315))
- Close what Codex still lacks next to Claude Code ([#317](https://github.com/mayankmankhand/llm-peer-review/issues/317))
- Run the Antigravity and Gemini CLI copies for real ([#287](https://github.com/mayankmankhand/llm-peer-review/issues/287))
- Keep the full trace of every run ([#251](https://github.com/mayankmankhand/llm-peer-review/issues/251))
- Have each exploration set a measure of success ([#218](https://github.com/mayankmankhand/llm-peer-review/issues/218))

## Docs

- [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md): the whole toolkit in pictures, one stop at a time
- [docs/INSTALL.md](docs/INSTALL.md): install, update, go back to an earlier release, the toolkit in Codex, the copy-install for other editors
- [docs/COMMANDS.md](docs/COMMANDS.md): how each command works, which review to use, how the debates run
- [docs/EXTENDING.md](docs/EXTENDING.md): keep your own workflow, extend a stage, the file architecture, parallel worktrees
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): what to do when something fails
- [docs/DEMO-SCRIPT.md](docs/DEMO-SCRIPT.md): a five-minute walkthrough
- [API-KEYS.md](API-KEYS.md): keys for the debates and the optional media generation
- [docs/SETUP.md](docs/SETUP.md): a new computer from scratch, on Windows or Mac
- [AGENT-SETUP.md](AGENT-SETUP.md): for an AI agent doing the install
- [llms.txt](llms.txt): the docs in one list, for AI agents
- [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md)

## Prior art

The debate feature has neighbors: [Perplexity's Model Council](https://www.perplexity.ai/hub/blog/introducing-model-council) and [Karpathy's LLM Council](https://github.com/karpathy/llm-council) give a consensus-and-divergence answer to one question. Here the debate is one stop on a full build loop, run on a plan or a change when you ask.

## License

MIT, see [LICENSE](LICENSE).

Built by [Mayank Mankhand](https://www.linkedin.com/in/mayankmankhand/), AI product manager. More at [github.com/mayankmankhand](https://github.com/mayankmankhand).
