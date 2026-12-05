#!/usr/bin/env node

/**
 * Ask GPT - Automated AI Peer Review Script
 *
 * Standalone Node.js script for running peer review debates using ChatGPT.
 * Handles OpenAI API calls, manages debate context, and orchestrates multi-turn
 * review cycles. Can be invoked from CLI, Cursor, or integrated into workflows.
 *
 * Intentionally kept as a standalone script (no shared provider module) for
 * independent model flexibility, per-provider error handling, and simpler debugging.
 * The one shared piece is the .env.local lookup, in env-local.js beside this file.
 *
 * Commands:
 *   session  - Print a new debate session id (needs no key, no network)
 *   review   - Get initial review from ChatGPT
 *   respond  - Get ChatGPT's response to Claude's feedback
 *   summary  - Generate final debate summary
 *
 * Usage:
 *   node .claude/scripts/ask-gpt.js session
 *   node .claude/scripts/ask-gpt.js review --context-file <path> [--review-type <type>]
 *   node .claude/scripts/ask-gpt.js respond --context-file <path> --debate-file <path>
 *   node .claude/scripts/ask-gpt.js summary --context-file <path> --debate-file <path>
 * 
 * Environment:
 *   OPENAI_API_KEY   Required for ChatGPT API calls
 *   GPT_MODEL        Optional model override (default: gpt-5.6-sol). Known-stale
 *                    values are auto-overridden with a warning.
 *   GPT_MAX_TOKENS   Optional max_completion_tokens override (default: 32000).
 *                    Covers reasoning + visible output for reasoning models.
 *
 *   Each variable is read from the environment first, then the project's
 *   .env.local (searched from the working directory up to the git root), then
 *   ~/.claude/plugins/.env.local. See env-local.js (issue #177).
 *
 * Scope & Assumptions:
 *   - Designed for Linux/WSL environments
 *   - Expects simple .env.local format (KEY=value, no quotes needed)
 *   - Fail-fast philosophy with one transparent retry on transient errors
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadEnvLocal, describeLookup, senderFileRefusal } = require('./env-local.js');

// Node floor (issue #197). `openai` 7.17.0 declares engines.node >=22.0.0, and on
// an older Node the SDK fails later with an error that never mentions Node. Say
// so plainly here, before `session` and before the lazy SDK require, so the first
// line a user sees names the real cause. Mirrors the gen-media.js guard. stderr,
// never stdout: stdout is the captured debate transcript.
const NODE_FLOOR = 22;
const nodeMajor = Number(process.version.replace(/^v/, '').split('.')[0]);
if (nodeMajor < NODE_FLOOR) {
  console.error(`ask-gpt.js needs Node.js ${NODE_FLOOR} or newer (the openai package requires it); you have ${process.version}.`);
  process.exit(1);
}

/**
 * `session` is handled here, ahead of everything below (issue #181): it prints a
 * new debate session id and exits, so it reads no .env.local, loads no SDK and
 * makes no network call. See printSessionId().
 */
if (process.argv[2] === 'session') {
  printSessionId(process.argv.slice(3));
}

/**
 * Load environment variables from .env.local, before anything below reads them.
 *
 * The lookup is shared with ask-gemini.js and gen-media.js in env-local.js
 * (issue #177): a real environment variable always wins, then the project's
 * .env.local (searched from the working directory upward, stopping at the git
 * root), then ~/.claude/plugins/.env.local. It starts from the working
 * directory rather than this script's folder because a plugin install runs
 * the script from the plugin cache, outside every project. Both files are
 * optional; a missing key is reported by initOpenAI().
 */
loadEnvLocal();

// Model defaults. When bumping the default here, append the previous default
// to KNOWN_STALE_GPT_MODELS so users with that value in .env.local are
// auto-routed to the new model with a warning instead of silently running on
// an old model. setup.sh greps the DEFAULT_GPT_MODEL line to display the
// current default at end of setup - keep the `const NAME = 'value';` shape.
const DEFAULT_GPT_MODEL = 'gpt-5.6-sol';
const KNOWN_STALE_GPT_MODELS = ['gpt-5.2', 'gpt-5.4', 'gpt-5.5'];

/**
 * Resolve which model to use. The hardcoded default wins over a stale env
 * override so latest toolkit = latest model. Custom env values (not on the
 * stale list, not the current default) are respected.
 */
function resolveModel() {
  const envValue = process.env.GPT_MODEL;
  if (!envValue) return DEFAULT_GPT_MODEL;
  // Case-insensitive match so values like `GPT-5.2` (wrong casing from a
  // copy-paste) still trigger the override.
  const isStale = KNOWN_STALE_GPT_MODELS.some(m => m.toLowerCase() === envValue.toLowerCase());
  if (isStale) {
    // stderr so the warning stays out of the captured debate transcript
    // that downstream `/ask-gpt` rounds re-read.
    console.error(`⚠️  Note: GPT_MODEL=${envValue} in .env.local is deprecated. Using ${DEFAULT_GPT_MODEL}. Edit .env.local to silence this.`);
    return DEFAULT_GPT_MODEL;
  }
  return envValue;
}

// Configuration
const CONFIG = {
  model: resolveModel(),
  // 32000 sits above OpenAI's recommended 25K reserve for reasoning models (per
  // their reasoning models guide) and well below gpt-5.6-sol's 128K output cap.
  // Reasoning tokens AND visible output share this budget, so 4096 was too low:
  // reasoning could consume the whole cap and leave nothing for output,
  // returning an empty body.
  // The cap is a ceiling, not a target: the model only uses what it needs.
  // Lower via GPT_MAX_TOKENS if cost-sensitive.
  maxTokens: parseInt(process.env.GPT_MAX_TOKENS, 10) || 32000,
  retryDelayMs: 1000,
};

// Constants
const MAX_FILE_SIZE = 500 * 1024; // 500KB

// Error messages
const ERR = {
  MISSING_KEY: `OPENAI_API_KEY not found in ${describeLookup()}. Set it in any one of them.`,
  MISSING_ARG: (arg) => `Missing required argument: ${arg}`,
  FILE_NOT_FOUND: (f) => `File not found: ${f}`,
  FILE_TOO_LARGE: (f, sizeMB) =>
    `File is too large (${sizeMB} MB). Maximum size is 500KB. Try a smaller file, or split it into parts.`,
  API_ERROR: (msg) => `OpenAI API error: ${msg}`,
  UNKNOWN_CMD: (cmd) => `Unknown command: ${cmd}. Use session, review, respond, or summary.`,
};

/**
 * Load the canonical finding template from the shared /review template.
 *
 * Slices the base of .claude/skills/shared/report-format.md and finding-contract.md
 * by splitting on "## Illustrative Examples", so the debate summary prompt gets
 * the format spec without the per-domain example flood. Single source of truth:
 * editing the shared template propagates to /review skills AND to this script.
 *
 * Throws loudly on missing file or missing slice marker. A silent fallback would
 * ship a malformed summary; loud failure forces the install or rename to be fixed.
 */
function loadOutputTemplate() {
  // v7.0.0 (issue #167): the template is two fragments. finding-contract.md is
  // what a finding contains (also preloaded into every finder agent);
  // report-format.md is the report a runner writes. The debate summary needs
  // the base of both: the contract without its illustrative examples, and the
  // format without its role table and audit-aware rows.
  const shared = path.join(__dirname, '..', 'skills', 'shared');
  const parts = [
    ['report-format.md', '## Staff Check Variants'],
    ['finding-contract.md', '## Illustrative Examples'],
  ];
  return parts.map(([name, marker]) => {
    const templatePath = path.join(shared, name);
    if (!fs.existsSync(templatePath)) {
      throw new Error(
        `Shared output fragment not found at ${templatePath}. ` +
        `The summary inlines finding-contract.md and report-format.md for the canonical finding format. ` +
        `Reinstall or update the tk plugin to restore them (in a copy-install or the toolkit repository, restore them from git with \`git checkout HEAD -- .claude/skills/shared/${name}\`).`
      );
    }
    const content = fs.readFileSync(templatePath, 'utf-8');
    const splitIndex = content.indexOf(marker);
    if (splitIndex === -1) {
      throw new Error(
        `Slice marker "${marker}" not found in ${templatePath}. ` +
        `loadOutputTemplate() uses this heading to isolate the base of the fragment. ` +
        `If the heading was renamed in the shared fragment, update the marker in BOTH ask-gpt.js AND ask-gemini.js in the toolkit's scripts folder (mirror parity required).`
      );
    }
    return content.slice(0, splitIndex).trim();
  }).join('\n\n');
}

// Cache for the lazily-built summary prompt. Populated on first access to
// PROMPTS.summary and reused for the rest of the process. Module-scoped so
// the getter can read and write it across calls without leaking state onto
// the PROMPTS object itself.
let _cachedSummaryPrompt = null;

// Prompt templates
const PROMPTS = {
  reviewer: `You are a senior engineer conducting a peer review. Your role is to provide constructive, actionable feedback.

Guidelines:
- Be specific: Point to exact issues, not vague concerns
- Be constructive: Suggest fixes, not just problems
- Be prioritized: Use 🚫 (Block - must fix before shipping), ⚠️ (Warn - should fix before shipping), or 💡 (Suggest - nice to have)
- Be fair: Acknowledge strengths as well as weaknesses
- Be practical: Focus on real-world impact, not theoretical perfection

Structure your review as:

## Summary
Brief overall assessment (2-3 sentences)

## Issues Found
For each issue, use a sequential R-ID (R1, R2, R3, ...) and a severity emoji. Mid-debate findings stay concise (Problem + Suggestion); the full two-sentence contract is only required in the final summary.
- **R1** 🚫 Issue title (file:line)
  - Problem: What's wrong
  - Suggestion: How to fix it

## Strengths
What's done well (bullet points)

## Questions
Any clarifying questions for the author`,

  debateFollowup: `You are continuing a peer review discussion. The author has responded to your feedback.

Guidelines:
- Acknowledge when the author makes valid counter-points
- Provide additional context if your feedback was misunderstood
- Concede gracefully when convinced otherwise
- Press on issues that remain unresolved
- Stay focused on the most important points

Structure your response as:

## Resolved
Points that are now settled (acknowledged by you)

## Still Discussing
Ongoing disagreements with your updated perspective

## New Observations
Any new points based on the author's response`,

  // Lazily build and cache the summary prompt on first access. The shared
  // output template is read once per process; subsequent reads (e.g., from a
  // future debug log accessing PROMPTS.summary twice) reuse the cached string.
  // Lazy evaluation also keeps `review` and `respond` working when the template
  // file is missing - they do not access this getter.
  get summary() {
    if (_cachedSummaryPrompt) return _cachedSummaryPrompt;
    _cachedSummaryPrompt = `You are summarizing a peer review debate between two engineers (ChatGPT as Reviewer, Claude as Author). Produce a clear, actionable summary.

The user will display your output under a "## Lead Reviewer Summary" header. Emit exactly these five sections, in order, each as an H3:

### ✅ Agreed Points
Points where both reached consensus, as terse bullets:
- [Point 1]
- [Point 2]

### 🤔 Disagreed Points
Points where there was no resolution, as terse bullets:
- **[Topic]**: Reviewer's view vs Author's view

### Top Issues
A scannable line of finding counts in this format (from the canonical template):
🚫 X Blocks: R1 (file:line - one-line What), R3 (file:line - one-line What)
⚠️ X Warns: R2 (file:line - one-line What)
💡 X Suggests: R4 (file:line - one-line What)

### 📋 Recommended Actions
Each action uses the full two-sentence contract from the canonical template below: sentence one, an optional sentence two, then a fix line. Use 🚫 (Block), ⚠️ (Warn), or 💡 (Suggest) emojis with sequential R-IDs (R1, R2, R3, ...). Mine the debate transcript (up to 3 rounds) for the reasoning behind each action, and spend what you find on picking the right sentence rather than on adding another one. The caps hold here exactly as they do in a review. Do NOT use [CRITICAL]/[MAJOR]/[MINOR] tags.

### 💬 Key Insights
Notable observations from the debate worth remembering, as terse bullets.

The canonical /review output template is inlined below in <shared_template> tags. Apply the Top Issues format and the Findings two-sentence contract to this debate summary. Ignore the Looks Good, Staff Check, Files-reviewed Summary, and Where-the-report-is-written sections inside the template - those are for full /review runs, not for debate summaries.

<shared_template>
${loadOutputTemplate()}
</shared_template>`;
    return _cachedSummaryPrompt;
  },
};

/**
 * Check if an error is transient and worth retrying.
 * Covers: timeouts, rate limits (429), server errors (5xx).
 */
function isTransientError(errorMsg) {
  const transientPatterns = [
    /timeout|timed out|ETIMEDOUT|aborted/i,
    /\b429\b|rate.?limit|too.?many.?requests/i,
    /\b50[0-9]\b|internal.?server|service.?unavailable|bad.?gateway/i,
    /ECONNRESET|ECONNREFUSED|ENOTFOUND/i,
  ];
  return transientPatterns.some(pattern => pattern.test(errorMsg));
}

/**
 * Get the next argument value, ensuring it's not another flag or missing.
 * Only checks for '--' prefix: this toolkit uses long flags exclusively,
 * so single-dash rejection is not needed.
 */
function nextArgValue(args, index, flag) {
  const value = args[index];
  if (!value || value.startsWith('--')) {
    console.error(`\n❌ Error: ${flag} requires a value`);
    process.exit(1);
  }
  return value;
}

/**
 * Command: session (issue #181). Print a new debate session id and exit 0.
 *
 * The slash command used to mint the id itself with `echo "$(date +%s)-$RANDOM"`.
 * In default permission mode a command substitution asks for approval even
 * where `echo` is allowed, so every debate stopped once before it began. This
 * subcommand runs under the script's own allowed-tools row instead, and needs
 * no key: the check at the top of the file calls it before the .env.local
 * lookup, and it never reaches the SDK or the network.
 *
 * The id keeps the old shape, `<unix seconds>-<random 1 to 32767>` (for example
 * 1747700000-29481), which warnIfSessionMismatch() reads back out of the temp
 * file names. Only function declarations and the requires above the check may
 * be used here: every other top-level const is not initialized yet.
 */
function printSessionId(extraArgs) {
  if (extraArgs.includes('--help')) {
    printHelp();
    process.exit(0);
  }
  if (extraArgs.length > 0) {
    console.error(`\n❌ Error: Unknown argument: ${extraArgs[0]}. The session command takes no options.`);
    process.exit(1);
  }
  const seconds = Math.floor(Date.now() / 1000);
  console.log(`${seconds}-${crypto.randomInt(1, 32768)}`);
  process.exit(0);
}

/**
 * Parse command line arguments.
 */
function parseArgs() {
  const args = process.argv.slice(2);
  const command = args[0];
  const parsed = {
    command,
    contextFile: null,
    debateFile: null,
    reviewType: 'code',
  };

  for (let i = 1; i < args.length; i++) {
    switch (args[i]) {
      case '--context-file':
        parsed.contextFile = nextArgValue(args, ++i, '--context-file');
        break;
      case '--debate-file':
        parsed.debateFile = nextArgValue(args, ++i, '--debate-file');
        break;
      case '--review-type':
        parsed.reviewType = nextArgValue(args, ++i, '--review-type');
        break;
      case '--help':
        printHelp();
        process.exit(0);
      default:
        console.error(`\n❌ Error: Unknown argument: ${args[i]}. Use --help to see options.`);
        process.exit(1);
    }
  }

  return parsed;
}

/**
 * Print help message.
 */
function printHelp() {
  console.log(`
Ask GPT - Automated AI Peer Review

Commands:
  session   Print a new debate session id (<unix seconds>-<random>); needs no key
  review    Get initial review from ChatGPT
  respond   Get ChatGPT's response to Claude's feedback
  summary   Generate final debate summary

Usage (<scripts> is the toolkit's scripts folder: \${CLAUDE_PLUGIN_ROOT}/scripts
under the tk plugin, .claude/scripts in a copy-install):
  node <scripts>/ask-gpt.js session
  node <scripts>/ask-gpt.js review --context-file <path> [--review-type <type>]
  node <scripts>/ask-gpt.js respond --context-file <path> --debate-file <path>
  node <scripts>/ask-gpt.js summary --context-file <path> --debate-file <path>

Options:
  --context-file   Path to file with content to review (required)
  --debate-file    Path to file with debate history (for respond/summary)
  --review-type    Type: plan, code, branch, feature (default: code)
  --help           Show this help message

Environment:
  OPENAI_API_KEY   Required for ChatGPT API calls
  GPT_MODEL        Model to use (default: gpt-5.6-sol)
                   Stale values are auto-overridden with a warning.
  GPT_MAX_TOKENS   max_completion_tokens budget (default: 32000)
                   Covers reasoning + visible output for reasoning models.

  Each one is read from the environment first, then the project's .env.local
  (from the working directory up to the git root), then ~/.claude/plugins/.env.local.

Examples:
  # Initial review
  node <scripts>/ask-gpt.js review --context-file context.md --review-type plan

  # After Claude responds, get ChatGPT's follow-up
  node <scripts>/ask-gpt.js respond --context-file context.md --debate-file debate.md

  # Generate final summary
  node <scripts>/ask-gpt.js summary --context-file context.md --debate-file debate.md
  `);
}

/**
 * Read file content.
 * Checks file size before reading to prevent oversized payloads.
 */
function readFile(filePath) {
  // Checked again here, so no path reaches the model unchecked (issue #325).
  const why = senderFileRefusal(filePath);
  if (why) throw new Error('refused: ' + why);
  const absolutePath = path.isAbsolute(filePath)
    ? filePath
    : path.join(process.cwd(), filePath);

  if (!fs.existsSync(absolutePath)) {
    throw new Error(ERR.FILE_NOT_FOUND(filePath));
  }

  const stats = fs.statSync(absolutePath);
  if (stats.size > MAX_FILE_SIZE) {
    const sizeMB = (stats.size / (1024 * 1024)).toFixed(1);
    throw new Error(ERR.FILE_TOO_LARGE(filePath, sizeMB));
  }

  return fs.readFileSync(absolutePath, 'utf-8');
}

/**
 * Warn if --context-file and --debate-file have different session ID suffixes.
 * The slash command generates a per-session ID and embeds it in both filenames
 * (e.g., /tmp/ask-gpt-context-1747700000-29481.md). A mismatch means the
 * runner likely regenerated the ID mid-flow, which would split the debate
 * across two file pairs and break script continuity. Warning only, not an
 * error: the script still runs with whatever paths it was given.
 */
function warnIfSessionMismatch(contextFile, debateFile) {
  const extractId = (p) => path.basename(p).match(/-(\d+-\d+)\.md$/)?.[1];
  const ctxId = extractId(contextFile);
  const debId = extractId(debateFile);
  if (ctxId && debId && ctxId !== debId) {
    console.error(`⚠️  Warning: context file and debate file have different session IDs (${ctxId} vs ${debId}). The debate may be missing earlier rounds.`);
  }
}

/**
 * Initialize OpenAI client.
 */
function initOpenAI() {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(ERR.MISSING_KEY);
  }

  const OpenAI = require('openai').default;
  return new OpenAI({
    apiKey,
    maxRetries: 0,
  });
}

/**
 * Sleep for specified milliseconds.
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Call ChatGPT with the given prompts.
 * Includes one transparent retry on transient errors.
 */
async function callChatGPT(client, system, user) {
  let lastError;

  // Try up to 2 times (initial + 1 retry)
  for (let attempt = 1; attempt <= 2; attempt++) {
    // Progress indicator for long API calls
    const progressTimer = setTimeout(() => {
      console.log('⏳ Still waiting for response...');
    }, 10000);

    let response;
    try {
      // Using max_completion_tokens (not max_tokens) as required by newer OpenAI models (gpt-4+)
      // See: https://platform.openai.com/docs/api-reference/chat/create
      response = await client.chat.completions.create({
        model: CONFIG.model,
        max_completion_tokens: CONFIG.maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      });
    } catch (error) {
      clearTimeout(progressTimer);
      const msg = error instanceof Error ? error.message : String(error);
      lastError = msg;

      // Check if this is a transient error worth retrying
      if (attempt === 1 && isTransientError(msg)) {
        console.log(`⚠️  Transient error detected, retrying in ${CONFIG.retryDelayMs}ms...`);
        await sleep(CONFIG.retryDelayMs);
        continue;
      }

      // Non-transient error or second attempt failed
      if (/timeout|timed out|ETIMEDOUT|aborted/i.test(msg)) {
        throw new Error('Request timed out. Try again.');
      }
      throw new Error(ERR.API_ERROR(msg));
    }

    clearTimeout(progressTimer);

    // Reasoning models can consume the entire max_completion_tokens budget on
    // reasoning, leaving no visible output (finish_reason: "length", content: "").
    // Surface the cause instead of returning an empty string silently. Also
    // surfaces refusals and other non-error empty bodies.
    //
    // Empty-body errors thrown here stay UNWRAPPED (not prefixed with "OpenAI API
    // error:" via ERR.API_ERROR) because they are first-class non-transport
    // errors. The message itself names the cause and the fix, so prefixing would
    // just add noise. Transport errors (caught above) get wrapped because their
    // raw messages are vendor-specific and the prefix gives context.
    const choice = response.choices[0];
    const text = choice?.message?.content;
    if (typeof text !== 'string' || text.trim() === '') {
      const refusal = choice?.message?.refusal;
      if (refusal) {
        throw new Error(`OpenAI returned a refusal: ${refusal}`);
      }
      const finishReason = choice?.finish_reason || 'unknown';
      const completionTokens = response.usage?.completion_tokens ?? 0;
      const reasoningTokens = response.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
      throw new Error(
        `OpenAI returned empty body (finish_reason: ${finishReason}, reasoning_tokens: ${reasoningTokens}, completion_tokens: ${completionTokens}). Raise GPT_MAX_TOKENS or shorten the input.`
      );
    }

    // Warn (but don't fail) when content is non-empty but truncated at the
    // token cap. The user still wants the partial output, but needs to know
    // it's incomplete so they can rerun with a higher GPT_MAX_TOKENS if needed.
    if (choice?.finish_reason === 'length') {
      const completionTokens = response.usage?.completion_tokens ?? 0;
      const reasoningTokens = response.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
      console.error(`⚠️  Warning: response truncated at token cap (finish_reason: length, reasoning_tokens: ${reasoningTokens}, completion_tokens: ${completionTokens}). Raise GPT_MAX_TOKENS for complete output.`);
    }
    return text.trim();
  }

  // Should not reach here, but just in case
  throw new Error(ERR.API_ERROR(lastError));
}

/**
 * Command: Initial review from ChatGPT.
 */
async function cmdReview(client, context, reviewType) {
  console.log('📝 Getting initial review from ChatGPT...\n');

  const userMessage = `Please review the following ${reviewType}:

---

${context}

---

Provide your peer review following the structure in your instructions.`;

  const response = await callChatGPT(client, PROMPTS.reviewer, userMessage);

  console.log('--- ChatGPT Review ---\n');
  console.log(response);
  console.log('\n--- End Review ---');

  return response;
}

/**
 * Command: Get ChatGPT's response to Claude's feedback.
 */
async function cmdRespond(client, context, debateHistory) {
  console.log('🔄 Getting ChatGPT response to Claude...\n');

  const userMessage = `Original content under review:

---

${context}

---

Debate so far:

---

${debateHistory}

---

Continue the peer review discussion. Respond to the author's latest points following the structure in your instructions.`;

  const response = await callChatGPT(client, PROMPTS.debateFollowup, userMessage);

  console.log('--- ChatGPT Response ---\n');
  console.log(response);
  console.log('\n--- End Response ---');

  return response;
}

/**
 * Command: Generate final summary.
 */
async function cmdSummary(client, context, debateHistory) {
  console.log('📊 Generating debate summary...\n');

  const userMessage = `Original content reviewed:

---

${context}

---

Complete peer review debate:

---

${debateHistory}

---

Synthesize this debate into the structured summary format in your instructions.`;

  const response = await callChatGPT(client, PROMPTS.summary, userMessage);

  console.log('--- Debate Summary ---\n');
  console.log(response);
  console.log('\n--- End Summary ---');

  return response;
}

/**
 * Main execution.
 */
async function main() {
  const args = parseArgs();

  if (!args.command || args.command === '--help') {
    printHelp();
    process.exit(0);
  }

  // Make the model in use visible on every run so users can confirm the
  // toolkit picked up the right model and spot stale-value overrides.
  // stderr so this diagnostic stays out of the captured debate transcript.
  console.error(`Using GPT model: ${CONFIG.model}`);

  try {
    // Each file named on the command line is checked before any key is looked
    // for (issue #325, its close-out): only the project's files and the temp
    // folder's go off this machine, and never a secret file.
    for (const file of [args.contextFile, args.debateFile]) {
      const why = file ? senderFileRefusal(file) : null;
      if (why) throw new Error('refused: ' + why);
    }
    const client = initOpenAI();

    switch (args.command) {
      case 'review': {
        if (!args.contextFile) {
          throw new Error(ERR.MISSING_ARG('--context-file'));
        }
        const context = readFile(args.contextFile);
        await cmdReview(client, context, args.reviewType);
        break;
      }

      case 'respond': {
        if (!args.contextFile) {
          throw new Error(ERR.MISSING_ARG('--context-file'));
        }
        if (!args.debateFile) {
          throw new Error(ERR.MISSING_ARG('--debate-file'));
        }
        warnIfSessionMismatch(args.contextFile, args.debateFile);
        const context = readFile(args.contextFile);
        const debate = readFile(args.debateFile);
        await cmdRespond(client, context, debate);
        break;
      }

      case 'summary': {
        if (!args.contextFile) {
          throw new Error(ERR.MISSING_ARG('--context-file'));
        }
        if (!args.debateFile) {
          throw new Error(ERR.MISSING_ARG('--debate-file'));
        }
        warnIfSessionMismatch(args.contextFile, args.debateFile);
        const context = readFile(args.contextFile);
        const debate = readFile(args.debateFile);
        await cmdSummary(client, context, debate);
        break;
      }

      default:
        throw new Error(ERR.UNKNOWN_CMD(args.command));
    }

  } catch (error) {
    console.error(`\n❌ Error: ${error.message}`);
    process.exit(1);
  }
}

main();
