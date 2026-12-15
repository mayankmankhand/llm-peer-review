#!/usr/bin/env node

/**
 * Browse - Headless Browser QA Script
 *
 * Standalone Node.js script for running headless browser sessions.
 * Reads a JSON action sequence from stdin, launches a browser, executes
 * each action in order, and returns structured JSON results.
 *
 * Intentionally kept as a standalone script (same pattern as ask-gpt.js
 * and ask-gemini.js) for independent debugging and simple invocation.
 *
 * Usage:
 *   cat actions.json | node .claude/scripts/browse.js
 *   echo '{"actions":[...]}' | node .claude/scripts/browse.js
 *   node .claude/scripts/browse.js --help
 *
 * Input (JSON via stdin):
 *   {
 *     "baseUrl": "http://localhost:3000",
 *     "autoStart": false,
 *     "actions": [
 *       { "type": "goto", "url": "/" },
 *       { "type": "screenshot" },
 *       { "type": "text" },
 *       { "type": "a11y" },
 *       { "type": "responsive" }
 *     ]
 *   }
 *
 * Output (JSON to stdout):
 *   {
 *     "ok": true,
 *     "failedAction": {...},   (only when an action failed)
 *     "url": "...",
 *     "title": "...",
 *     "console": [...],
 *     "network": [...],
 *     "errors": [...],
 *     "actions": [...]
 *   }
 *
 * Scope & Assumptions:
 *   - Designed for Linux/WSL environments
 *   - Requires playwright-core and Chromium binary installed separately
 *   - Single-session model: one browser launch per invocation
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const { chromium } = require('playwright-core');

// ── Configuration ──────────────────────────────────────────────────────────

// Where screenshots and the dev server PID file go (issue #194). On native
// Windows '/tmp' means \tmp on the current drive, which usually does not exist,
// so there the user's temp folder (os.tmpdir()) is used. Everywhere else it stays
// /tmp on purpose: os.tmpdir() follows TMPDIR, which on macOS is a per-user
// folder under /var/folders, and the toolkit grants Claude read access to /tmp
// only, so reading a screenshot from anywhere else would stop for approval.
// Native Windows support is still unverified (Linux, macOS and WSL are the
// supported platforms).
function tempDir() {
  return hostPlatform() === 'win32' ? os.tmpdir() : '/tmp';
}

const CONFIG = {
  navigationTimeoutMs: 10000,
  actionTimeoutMs: 5000,
  maxTextLength: 50 * 1024, // 50KB
  screenshotDir: tempDir(),
  screenshotPrefix: 'browse-screenshot',
  defaultBaseUrl: 'http://localhost:3000',
  serverPidFile: path.join(tempDir(), 'browse-server.pid'),
  defaultPorts: [3000, 3001, 5173, 8080, 8888],
  serverStartTimeoutMs: 30000,
  serverPollIntervalMs: 500,
  portCheckTimeoutMs: 500,
};

// Supported action types
const VALID_ACTIONS = ['goto', 'click', 'fill', 'screenshot', 'text', 'value', 'wait', 'a11y', 'responsive'];

// ── Error messages ─────────────────────────────────────────────────────────

const ERR = {
  NO_INPUT: 'No JSON input received. Pipe a JSON file into this script (cat actions.json | node <path to browse.js>) or pass the JSON as one argument (node <path to browse.js> --actions \'<json>\'). Run it with --help for the input format.',
  NO_ACTIONS_ARG: '--actions needs the JSON as its value: node <path to browse.js> --actions \'<json>\', the whole JSON inside one pair of single quotes with no apostrophe in it. Run it with --help for the input format.',
  INVALID_JSON: (msg) => `Invalid JSON input: ${msg}`,
  NO_ACTIONS: 'Input must include an "actions" array with at least one action.',
  FIRST_MUST_BE_GOTO: 'First action must be "goto" so the browser knows where to navigate.',
  UNKNOWN_ACTION: (type) => `Unknown action type: "${type}". Supported: ${VALID_ACTIONS.join(', ')}`,
  MISSING_FIELD: (action, field) => `Action "${action}" requires a "${field}" field.`,
  BROWSER_NOT_FOUND: `Chromium not found. Install it with:\n  npx playwright-core install chromium\n\nOn WSL/Linux, also run:\n  sudo npx playwright-core install-deps chromium`,
  LAUNCH_FAILED: (msg) => `Browser failed to launch: ${msg}`,
  UNSAFE_URL: (url) => `Blocked navigation to "${url}". Only http: and https: URLs are allowed. Use baseUrl for local dev servers.`,
  OFF_SITE: (url, base) => `Blocked navigation to "${url}": a relative address must stay on the base address ${base}. Give a full http: or https: address to visit another site.`,
  NAVIGATION_FAILED: (url, msg) => `Failed to navigate to ${url}: ${msg}`,
  SELECTOR_FAILED: (target, msg) => `Could not find element "${target}": ${msg}`,
  VALUE_FAILED: (target, msg) => `Could not read a value from "${target}": ${msg}`,
  TIMEOUT: (action, ms, target) => target
    ? `${action} on "${target}" timed out after ${ms}ms. Element not found, or page not fully loaded.`
    : `${action} timed out after ${ms}ms. Is the page fully loaded?`,
  SERVER_START_TIMEOUT: (ms) => `Dev server did not become ready within ${ms}ms.`,
  SERVER_SPAWN_FAILED: (command, msg) => `Could not start the dev server with "${command}": ${msg}`,
  NO_DEV_SCRIPT: 'No "dev" or "start" script found in project package.json.',
};

// ── Server auto-detection ──────────────────────────────────────────────────

/**
 * Check if a single port is responding to HTTP requests.
 * Returns true if the port responds within the timeout, false otherwise.
 */
function checkPort(port, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.request(
      { hostname: 'localhost', port, method: 'HEAD', timeout: timeoutMs },
      () => resolve(true)
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

/**
 * Detect a running dev server by checking common ports.
 * Returns the first port that responds, or null if none found.
 */
async function detectServer(ports) {
  const portsToCheck = ports || CONFIG.defaultPorts;
  for (const port of portsToCheck) {
    const alive = await checkPort(port, CONFIG.portCheckTimeoutMs);
    if (alive) return port;
  }
  return null;
}

// The port of a local baseUrl, or null for none or for another host.
function localPortOf(baseUrl) {
  try {
    const u = new URL(baseUrl);
    if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return null;
    return Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  } catch (e) {
    return null;
  }
}

// ── Server auto-start ──────────────────────────────────────────────────────

// Track the auto-started child process for cleanup
let autoStartedProcess = null;

/**
 * The platform the dev server helpers act for: process.platform, except that
 * scripts/test-browse-spawn.js sets TK_BROWSE_TEST_PLATFORM to walk the win32
 * path on Linux (and the POSIX path anywhere). Nothing else sets it.
 */
function hostPlatform() {
  return process.env.TK_BROWSE_TEST_PLATFORM || process.platform;
}

/**
 * How to start the dev server for a package.json script on a platform, as
 * { command, args, options } for spawn().
 *
 * POSIX, unchanged: npm directly, in a new process group (detached), so
 * killProcess can stop npm and the server it started together.
 *
 * win32 (issue #183): npm is a .cmd shim there, and Node cannot launch a .cmd
 * file without a shell (Node docs, "Spawning .bat and .cmd files on Windows"),
 * so autoStart never worked. It runs through the shell as one command string:
 * scriptName is only ever "dev" or "start", so there is nothing to escape, and
 * an args array with shell: true draws Node's DEP0190 warning. Not detached:
 * on Windows that gives the child a console window of its own, and killProcess
 * stops the tree by parent PID there, not by process group.
 */
function devServerCommand(scriptName, projectDir, platform) {
  if (platform === 'win32') {
    return {
      command: `npm run ${scriptName}`,
      args: [],
      options: { cwd: projectDir, stdio: 'ignore', shell: true, windowsHide: true },
    };
  }
  return {
    command: 'npm',
    args: ['run', scriptName],
    options: {
      cwd: projectDir,
      stdio: 'ignore',
      detached: true, // New process group so we can kill npm + its children together
    },
  };
}

/**
 * Kill a process and what it started, ignoring errors if it is already gone.
 */
function killProcess(pid) {
  if (!pid) return; // a spawn that failed has no process to kill
  if (hostPlatform() === 'win32') {
    // Issue #183: Windows has no process group to signal, and a plain kill
    // stops only the shell, leaving npm and the server running. taskkill /T
    // ends the whole tree and /F forces it. spawnSync, because this also runs
    // in the 'exit' handler, where nothing asynchronous gets to finish.
    // Started by its full path in the system folder, never by name: Windows
    // looks for a bare name in the project folder first (issue #329).
    const taskkill = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const r = spawnSync(taskkill, ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    if (r.error) {
      try { process.kill(pid); } catch (_) { /* already gone */ }
    }
    return;
  }
  try {
    // Kill the entire process group (negative PID) so child servers
    // spawned by npm are also terminated, not just the npm wrapper.
    process.kill(-pid, 'SIGTERM');
  } catch (_) {
    // Process already exited or group kill not supported - try direct kill
    try { process.kill(pid, 'SIGTERM'); } catch (_2) { /* already gone */ }
  }
}

/**
 * Delete stale PID file from a prior run. We do NOT kill the PID -
 * PID reuse on WSL/Linux makes that unsafe (the recorded PID may now
 * belong to an unrelated shell or editor). The port snapshot in
 * startServer will surface a leaked server if one is still bound.
 */
function cleanupOrphanPid() {
  if (!fs.existsSync(CONFIG.serverPidFile)) return;
  try {
    fs.unlinkSync(CONFIG.serverPidFile);
  } catch (_) {
    // If we can't delete, move on
  }
}

/**
 * Stop the auto-started server and clean up PID file.
 */
function stopAutoStartedServer() {
  if (autoStartedProcess) {
    killProcess(autoStartedProcess.pid);
    autoStartedProcess = null;
  }
  try {
    if (fs.existsSync(CONFIG.serverPidFile)) {
      fs.unlinkSync(CONFIG.serverPidFile);
    }
  } catch (_) {
    // Best effort cleanup
  }
}

// Register signal handlers for cleanup
process.on('SIGINT', () => {
  stopAutoStartedServer();
  process.exit(130);
});
process.on('SIGTERM', () => {
  stopAutoStartedServer();
  process.exit(143);
});
process.on('exit', () => {
  // On exit, just kill - no async work allowed
  if (autoStartedProcess) {
    killProcess(autoStartedProcess.pid);
  }
});

/**
 * Start a dev server from the project's package.json.
 * Only runs when autoStart is true and no server is already detected.
 *
 * Reads package.json from projectDir, finds a "dev" or "start" script,
 * spawns it, and polls until the port is ready.
 *
 * Returns { port, process } on success, throws on failure.
 */
async function startServer(projectDir) {
  const pkgPath = path.join(projectDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`No package.json found at ${pkgPath}`);
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
  const scripts = pkg.scripts || {};

  // Prefer "dev" over "start"
  const scriptName = scripts.dev ? 'dev' : scripts.start ? 'start' : null;
  if (!scriptName) {
    throw new Error(ERR.NO_DEV_SCRIPT);
  }

  // Clean up any orphan from a previous run
  cleanupOrphanPid();

  // Snapshot which default ports are already serving something BEFORE we spawn,
  // so the port probe below doesn't latch onto an unrelated dev server (e.g.
  // a stale process from another project on 3000) and have us QA the wrong app.
  // Probe in parallel - sequential checks would add up to 2.5s on the cold path.
  const aliveBeforeStates = await Promise.all(
    CONFIG.defaultPorts.map((p) => checkPort(p, CONFIG.portCheckTimeoutMs))
  );
  const portsAliveBeforeSpawn = new Set(
    CONFIG.defaultPorts.filter((_, i) => aliveBeforeStates[i])
  );

  // Spawn the dev server (devServerCommand holds the per-platform form)
  const server = devServerCommand(scriptName, projectDir, hostPlatform());
  const commandLine = [server.command, ...server.args].join(' ');
  const child = spawn(server.command, server.args, server.options);

  // Issue #183: a spawn that cannot start its command (no npm on PATH, or no
  // shell) reports it through an 'error' event. With no listener that event
  // threw and ended this script with a stack trace instead of its JSON; now
  // the poll below turns it into the JSON error.
  let spawnError = null;
  child.on('error', (err) => { spawnError = err; });

  autoStartedProcess = child;
  // unref so the parent's event loop isn't held open by the child. Cleanup
  // still stops it and what it started, through killProcess.
  child.unref();

  // Write PID file (a spawn that failed has no PID to record)
  if (child.pid) {
    fs.writeFileSync(CONFIG.serverPidFile, String(child.pid), 'utf-8');
  }

  // Poll until a port that was NOT already alive starts responding. Probe all
  // default ports in parallel each tick. If a port that WAS alive in the
  // snapshot is no longer alive (the unrelated server died between snapshot
  // and now), drop it so our newly-spawned server can claim that port.
  const startTime = Date.now();

  while (Date.now() - startTime < CONFIG.serverStartTimeoutMs) {
    const liveStates = await Promise.all(
      CONFIG.defaultPorts.map((p) => checkPort(p, CONFIG.portCheckTimeoutMs))
    );
    // A failed spawn is reported by now: the event fires on the next tick.
    if (spawnError) {
      stopAutoStartedServer();
      throw new Error(ERR.SERVER_SPAWN_FAILED(commandLine, spawnError.message));
    }
    CONFIG.defaultPorts.forEach((port, i) => {
      if (!liveStates[i]) portsAliveBeforeSpawn.delete(port);
    });
    const newPortIdx = CONFIG.defaultPorts.findIndex(
      (port, i) => liveStates[i] && !portsAliveBeforeSpawn.has(port)
    );
    if (newPortIdx !== -1) {
      return { port: CONFIG.defaultPorts[newPortIdx], process: child };
    }
    await new Promise((r) => setTimeout(r, CONFIG.serverPollIntervalMs));
  }

  // Timeout - clean up
  stopAutoStartedServer();
  throw new Error(ERR.SERVER_START_TIMEOUT(CONFIG.serverStartTimeoutMs));
}

// ── Selector resolution ────────────────────────────────────────────────────

/**
 * Resolve a target string into a Playwright locator.
 *
 * Supported prefixes:
 *   css:.my-class      - CSS selector
 *   text:Click me      - Text content (substring match)
 *   role:button:Submit  - ARIA role with name
 *
 * If no prefix is given, treats it as a CSS selector.
 */
function resolveLocator(page, target) {
  if (target.startsWith('css:')) {
    return page.locator(target.slice(4));
  }
  if (target.startsWith('text:')) {
    return page.getByText(target.slice(5));
  }
  if (target.startsWith('role:')) {
    const parts = target.slice(5).split(':');
    const role = parts[0];
    const name = parts.slice(1).join(':'); // rejoin in case name has colons
    // Loud failures for typos in the role: prefix. We intentionally do NOT
    // validate role names against an ARIA whitelist - that would duplicate
    // Playwright's own role list. A typo'd role name (e.g. "buton") surfaces
    // as a TimeoutError with the full target string in the message (see
    // handleClick / handleFill). The two cases we DO catch are shape errors
    // that would otherwise silently dispatch the wrong locator:
    //   "role:" / "role::Submit"        -> empty role
    //   "role:button:" (trailing colon) -> non-empty role, empty name
    if (!role) {
      throw new Error(`Invalid locator "${target}": role: prefix requires a role name (e.g., role:button or role:button:Submit)`);
    }
    if (parts.length > 1 && !name) {
      throw new Error(`Invalid locator "${target}": role: prefix has a trailing colon but no name. Use "role:${role}" or "role:${role}:<name>".`);
    }
    if (name) {
      return page.getByRole(role, { name });
    }
    return page.getByRole(role);
  }
  // Default: treat as CSS selector
  return page.locator(target);
}

// ── Action handlers ────────────────────────────────────────────────────────

/**
 * Navigate to a URL. Must be the first action in every session.
 * Resolves relative URLs against baseUrl.
 */
async function handleGoto(page, action, baseUrl) {
  // Accept `url` (canonical) or `path` (alias - same semantics, both resolved
  // against baseUrl). When neither is present but other fields are, warn so
  // that typos like "to" or "href" surface instead of silently QAing "/".
  const url = action.url || action.path || '/';
  if (!action.url && !action.path) {
    const otherKeys = Object.keys(action).filter((k) => k !== 'type');
    if (otherKeys.length > 0) {
      console.warn(`[browse.js] goto received unknown fields, defaulting to "/": ${otherKeys.join(', ')}`);
    }
  }
  // Only http: and https: are allowed as absolute URLs; relative paths resolve against baseUrl
  const isAbsolute = /^https?:\/\//i.test(url);
  const fullUrl = isAbsolute ? url : `${baseUrl}${url}`;

  // Block non-http schemes (file:, data:, javascript:, etc.)
  if (!/^https?:\/\//i.test(fullUrl)) {
    return { type: 'goto', ok: false, url: fullUrl, error: ERR.UNSAFE_URL(fullUrl) };
  }
  // A relative address is joined to the base as text, so one that starts with
  // "@" named another site (http://localhost:3000@evil.example/). It must keep
  // the base address's origin (issue #329); a full address may go anywhere.
  if (!isAbsolute && !sameOrigin(fullUrl, baseUrl)) {
    return { type: 'goto', ok: false, url: fullUrl, error: ERR.OFF_SITE(fullUrl, baseUrl) };
  }

  try {
    const response = await page.goto(fullUrl, {
      timeout: CONFIG.navigationTimeoutMs,
      waitUntil: 'domcontentloaded',
    });

    // Give the page a moment for initial JS rendering
    await page.waitForTimeout(500);

    const title = await page.title();
    const status = response ? response.status() : null;

    return {
      type: 'goto',
      ok: true,
      url: fullUrl,
      status,
      title,
    };
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return { type: 'goto', ok: false, url: fullUrl, error: ERR.TIMEOUT('goto', CONFIG.navigationTimeoutMs, fullUrl) };
    }
    return { type: 'goto', ok: false, url: fullUrl, error: ERR.NAVIGATION_FAILED(fullUrl, err.message.split('\n').slice(0, 3).join(' | ')) };
  }
}

/**
 * Click an element on the page.
 * Uses the selector prefix syntax (css:, text:, role:).
 */
async function handleClick(page, action) {
  const target = action.target;
  if (!target) {
    return { type: 'click', ok: false, error: ERR.MISSING_FIELD('click', 'target') };
  }

  try {
    const locator = resolveLocator(page, target);
    await locator.click({ timeout: CONFIG.actionTimeoutMs });
    // Wait briefly for any navigation or rendering triggered by the click
    await page.waitForTimeout(300);
    return { type: 'click', ok: true, target };
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return { type: 'click', ok: false, target, error: ERR.TIMEOUT('click', CONFIG.actionTimeoutMs, target) };
    }
    return { type: 'click', ok: false, target, error: ERR.SELECTOR_FAILED(target, err.message.split('\n').slice(0, 3).join(' | ')) };
  }
}

/**
 * Fill a text input with a value.
 * Uses the selector prefix syntax (css:, text:, role:).
 */
async function handleFill(page, action) {
  const target = action.target;
  const value = action.value;
  if (!target) {
    return { type: 'fill', ok: false, error: ERR.MISSING_FIELD('fill', 'target') };
  }
  if (value === undefined || value === null) {
    return { type: 'fill', ok: false, error: ERR.MISSING_FIELD('fill', 'value') };
  }

  try {
    const locator = resolveLocator(page, target);
    await locator.fill(String(value), { timeout: CONFIG.actionTimeoutMs });
    return { type: 'fill', ok: true, target, value };
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return { type: 'fill', ok: false, target, error: ERR.TIMEOUT('fill', CONFIG.actionTimeoutMs, target) };
    }
    return { type: 'fill', ok: false, target, error: ERR.SELECTOR_FAILED(target, err.message.split('\n').slice(0, 3).join(' | ')) };
  }
}

/**
 * Take a full-page screenshot and save it to the temp folder (see tempDir).
 * Returns the file path so Claude can read it with the Read tool.
 */
async function handleScreenshot(page, action) {
  const timestamp = Date.now();
  const filename = `${CONFIG.screenshotPrefix}-${timestamp}.png`;
  const filepath = path.join(CONFIG.screenshotDir, filename);

  try {
    await page.screenshot({
      path: filepath,
      fullPage: action.fullPage !== false, // default to full page
      timeout: CONFIG.actionTimeoutMs,
    });
    return { type: 'screenshot', ok: true, path: filepath };
  } catch (err) {
    return { type: 'screenshot', ok: false, error: `Screenshot failed: ${err.message.split('\n').slice(0, 3).join(' | ')}` };
  }
}

/**
 * Extract visible text from the page or a specific element.
 *
 * Uses innerText which returns only visible text, collapses whitespace,
 * and excludes hidden elements. Truncates at 50KB with a note.
 */
async function handleText(page, action) {
  try {
    let text;
    const target = action.target;

    if (target) {
      const locator = resolveLocator(page, target);
      text = await locator.innerText({ timeout: CONFIG.actionTimeoutMs });
    } else {
      text = await page.evaluate(() => document.body.innerText);
    }

    let truncated = false;
    if (text.length > CONFIG.maxTextLength) {
      text = text.slice(0, CONFIG.maxTextLength);
      truncated = true;
    }

    const result = { type: 'text', ok: true, text };
    if (target) result.target = target;
    if (truncated) result.truncated = true;
    return result;
  } catch (err) {
    const result = { type: 'text', ok: false, error: `Text extraction failed: ${err.message.split('\n').slice(0, 3).join(' | ')}` };
    if (action.target) result.target = action.target;
    return result;
  }
}

/**
 * Read the current value of a form field (an input, textarea, or select).
 *
 * `text` reads innerText, which is always empty for an input, so it cannot see
 * what was typed into one. This reads the field's live value instead (issue
 * #204): it is what lets a check tell a draft that survived a re-render from
 * one the re-render threw away. An element that is not a form field fails with
 * VALUE_FAILED rather than SELECTOR_FAILED, because the element was found.
 */
async function handleValue(page, action) {
  const target = action.target;
  if (!target) {
    return { type: 'value', ok: false, error: ERR.MISSING_FIELD('value', 'target') };
  }

  try {
    const locator = resolveLocator(page, target);
    const value = await locator.inputValue({ timeout: CONFIG.actionTimeoutMs });
    return { type: 'value', ok: true, target, value };
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return { type: 'value', ok: false, target, error: ERR.TIMEOUT('value', CONFIG.actionTimeoutMs, target) };
    }
    return { type: 'value', ok: false, target, error: ERR.VALUE_FAILED(target, err.message.split('\n').slice(0, 3).join(' | ')) };
  }
}

/**
 * Wait for a specified time or for a selector to appear.
 * Supports: { "type": "wait", "ms": 2000 } or { "type": "wait", "selector": "css:.loaded" }
 */
async function handleWait(page, action) {
  try {
    if (action.selector) {
      const locator = resolveLocator(page, action.selector);
      await locator.waitFor({ timeout: action.ms || CONFIG.actionTimeoutMs });
      return { type: 'wait', ok: true, selector: action.selector };
    }

    const ms = action.ms || 1000;
    await page.waitForTimeout(ms);
    return { type: 'wait', ok: true, ms };
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return { type: 'wait', ok: false, error: ERR.TIMEOUT('wait', action.ms || CONFIG.actionTimeoutMs) };
    }
    return { type: 'wait', ok: false, error: `Wait failed: ${err.message.split('\n').slice(0, 3).join(' | ')}` };
  }
}

/**
 * Run accessibility analysis on the current page using axe-core.
 * Groups violations by impact level and limits node output to avoid huge results.
 */
async function handleA11y(page) {
  let AxeBuilder;
  try {
    AxeBuilder = require('@axe-core/playwright').default;
  } catch (_) {
    return { type: 'a11y', ok: false, error: '@axe-core/playwright not installed' };
  }

  try {
    const results = await new AxeBuilder({ page }).analyze();

    const summary = { critical: 0, serious: 0, moderate: 0, minor: 0, total: 0 };
    const violations = results.violations.map((v) => {
      const impact = v.impact || 'minor';
      if (summary[impact] !== undefined) {
        summary[impact]++;
      }
      summary.total++;

      return {
        id: v.id,
        impact,
        description: v.description,
        helpUrl: v.helpUrl,
        nodes: v.nodes.slice(0, 5).map((n) => ({
          target: n.target,
          failureSummary: n.failureSummary,
        })),
      };
    });

    return {
      type: 'a11y',
      ok: true,
      violations,
      summary,
    };
  } catch (err) {
    return { type: 'a11y', ok: false, error: `Accessibility analysis failed: ${err.message.split('\n').slice(0, 3).join(' | ')}` };
  }
}

/**
 * Capture responsive screenshots at mobile, tablet, and desktop viewports.
 * Resizes the viewport, waits for reflow, takes a screenshot, then restores
 * the original viewport size.
 */
async function handleResponsive(page) {
  const viewports = {
    mobile: { width: 375, height: 812 },
    tablet: { width: 768, height: 1024 },
    desktop: { width: 1280, height: 720 },
  };

  // Save original viewport so we can restore it after
  const original = page.viewportSize();
  const timestamp = Date.now();
  const screenshots = {};

  try {
    for (const [name, size] of Object.entries(viewports)) {
      await page.setViewportSize(size);
      await page.waitForTimeout(500); // Wait for reflow
      const filename = `${CONFIG.screenshotPrefix}-${timestamp}-${name}.png`;
      const filepath = path.join(CONFIG.screenshotDir, filename);
      await page.screenshot({ path: filepath, fullPage: true, timeout: CONFIG.actionTimeoutMs });
      screenshots[name] = filepath;
    }

    // Restore original viewport
    if (original) {
      await page.setViewportSize(original);
    }

    return { type: 'responsive', ok: true, screenshots };
  } catch (err) {
    // Restore original viewport even on failure
    if (original) {
      try { await page.setViewportSize(original); } catch (_) { /* best effort */ }
    }
    return { type: 'responsive', ok: false, error: `Responsive screenshots failed: ${err.message.split('\n').slice(0, 3).join(' | ')}` };
  }
}

// ── Input validation ───────────────────────────────────────────────────────

/**
 * Validate the input JSON payload.
 * Returns { ok: true, data } or { ok: false, error }.
 */
function validateInput(input) {
  let data;
  try {
    data = JSON.parse(input);
  } catch (err) {
    return { ok: false, error: ERR.INVALID_JSON(err.message) };
  }

  if (!data.actions || !Array.isArray(data.actions) || data.actions.length === 0) {
    return { ok: false, error: ERR.NO_ACTIONS };
  }

  if (data.actions[0].type !== 'goto') {
    return { ok: false, error: ERR.FIRST_MUST_BE_GOTO };
  }

  for (const action of data.actions) {
    if (!VALID_ACTIONS.includes(action.type)) {
      return { ok: false, error: ERR.UNKNOWN_ACTION(action.type) };
    }
  }

  return { ok: true, data };
}

// ── Diagnostic collectors ──────────────────────────────────────────────────

/**
 * Set up passive diagnostic collection on a page.
 * Captures console messages, page errors, and failed network requests.
 */
function setupDiagnostics(page) {
  const diagnostics = {
    console: [],
    errors: [],
    network: [],
  };

  // Console messages (errors and warnings only to keep output focused)
  page.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error' || type === 'warning') {
      diagnostics.console.push({
        type,
        text: msg.text().slice(0, 1000), // cap individual messages
      });
    }
  });

  // Uncaught page errors (exceptions not caught by the app)
  page.on('pageerror', (err) => {
    diagnostics.errors.push({
      type: 'pageerror',
      text: err.message.slice(0, 1000),
    });
  });

  // Failed network requests (DNS, CORS, connection issues)
  page.on('requestfailed', (request) => {
    diagnostics.network.push({
      url: request.url(),
      method: request.method(),
      error: request.failure()?.errorText || 'Unknown failure',
    });
  });

  // HTTP error responses (4xx, 5xx)
  page.on('response', (response) => {
    if (response.status() >= 400) {
      diagnostics.network.push({
        url: response.url(),
        method: response.request().method(),
        status: response.status(),
      });
    }
  });

  return diagnostics;
}

// ── Main execution ─────────────────────────────────────────────────────────

/**
 * Read all of stdin into a string.
 */
function readStdin() {
  return new Promise((resolve, reject) => {
    // If stdin is a TTY (no pipe), return empty immediately
    if (process.stdin.isTTY) {
      resolve('');
      return;
    }

    let data = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

/**
 * Locate Playwright's browser cache dir. Honors PLAYWRIGHT_BROWSERS_PATH if
 * set, otherwise falls back to the OS default. Used to FS-probe whether any
 * browser is installed at all - more reliable than substring-matching error
 * messages that Playwright may rephrase between releases.
 */
function getPlaywrightBrowsersDir() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    return process.env.PLAYWRIGHT_BROWSERS_PATH;
  }
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Caches', 'ms-playwright');
  }
  // Linux / WSL default (also where this script is primarily run)
  return path.join(home, '.cache', 'ms-playwright');
}

/** True when both addresses parse and share scheme, host and port. */
function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch (_) {
    return false;
  }
}

/**
 * Start the browser with its own sandbox on (issue #329). Playwright adds
 * --no-sandbox itself unless chromiumSandbox is true, so leaving the flag out
 * would change nothing. Where the machine cannot give Chromium a sandbox (a
 * container, some WSL setups), Playwright's error says "Chromium sandboxing
 * failed!": only then start once more without it, and say so on stderr. Any
 * other error reaches the caller unchanged.
 */
const SANDBOX_FAILED = 'Chromium sandboxing failed!';
async function launchBrowser() {
  const args = ['--disable-dev-shm-usage'];
  try {
    return await chromium.launch({ headless: true, chromiumSandbox: true, args });
  } catch (err) {
    if (!String((err && err.message) || '').includes(SANDBOX_FAILED)) throw err;
    console.error('[browse.js] the browser\'s sandbox could not start on this machine, so this run starts it without the sandbox.');
    return await chromium.launch({ headless: true, chromiumSandbox: false, args });
  }
}

/**
 * Run a browser session with the given actions.
 */
async function runSession(data) {
  const baseUrl = data.baseUrl || CONFIG.defaultBaseUrl;
  let browser;

  try {
    browser = await launchBrowser();
  } catch (err) {
    const msg = err.message || '';
    // Two-stage check for "browser not installed". The FS-probe is reliable
    // ONLY when we positively know the cache dir is empty (it exists, we can
    // read it, and there's nothing inside). A missing or unreadable dir is
    // treated as "we don't know" and falls through to the string match - this
    // matters on platforms where our path computation may be incomplete (e.g.
    // native Windows uses %LOCALAPPDATA%\ms-playwright, not ~/.cache).
    let cacheDefinitelyEmpty = false;
    const browsersDir = getPlaywrightBrowsersDir();
    if (fs.existsSync(browsersDir)) {
      try {
        cacheDefinitelyEmpty = fs.readdirSync(browsersDir).length === 0;
      } catch (_) {
        // Unreadable dir - skip; the string match below still has a shot
      }
    }
    if (cacheDefinitelyEmpty) {
      return { ok: false, error: ERR.BROWSER_NOT_FOUND };
    }
    // Fallback: substring match. Catches "specific binary missing from cache"
    // and any platform where the FS-probe couldn't make a determination.
    if (msg.includes('Executable doesn\'t exist') || msg.includes('browserType.launch')) {
      return { ok: false, error: ERR.BROWSER_NOT_FOUND };
    }
    return { ok: false, error: ERR.LAUNCH_FAILED(msg.split('\n')[0]) };
  }

  const context = await browser.newContext();
  const page = await context.newPage();
  const diagnostics = setupDiagnostics(page);
  const actionResults = [];

  // Action dispatch table
  const handlers = {
    goto: (action) => handleGoto(page, action, baseUrl),
    click: (action) => handleClick(page, action),
    fill: (action) => handleFill(page, action),
    screenshot: (action) => handleScreenshot(page, action),
    text: (action) => handleText(page, action),
    value: (action) => handleValue(page, action),
    wait: (action) => handleWait(page, action),
    a11y: () => handleA11y(page),
    responsive: () => handleResponsive(page),
  };

  // Execute each action in sequence
  for (const action of data.actions) {
    const handler = handlers[action.type];
    const result = await handler(action);
    actionResults.push(result);

    // Stop on failure - no point continuing if the page is broken
    if (!result.ok) {
      break;
    }
  }

  await browser.close();

  // Build the final output
  const allOk = actionResults.every((r) => r.ok);
  const lastGoto = actionResults.filter((r) => r.type === 'goto' && r.ok).pop();

  // Page state and diagnostics print before the action results: a long result can
  // reach the reader as a cut preview of its first lines, which must still show them.
  const output = { ok: allOk };

  // The reason a run stopped, beside its status: a noisy page's console has no count
  // cap, so the action list can still fall past that cut.
  const failed = actionResults.find((r) => !r.ok);
  if (failed) output.failedAction = { type: failed.type, error: failed.error };

  // Include final page state if we navigated somewhere
  if (lastGoto) {
    output.url = lastGoto.url;
    output.title = lastGoto.title;
  }

  // Include diagnostics (only if there's something to report)
  if (diagnostics.console.length > 0) output.console = diagnostics.console;
  if (diagnostics.network.length > 0) output.network = diagnostics.network;
  if (diagnostics.errors.length > 0) output.errors = diagnostics.errors;
  output.actions = actionResults;

  return output;
}

/**
 * Print help message.
 */
function printHelp() {
  console.log(`
Browse - Headless Browser QA Script

Launches a headless browser, runs a sequence of actions, and returns
structured JSON results. Designed for Claude to use during the toolkit's browser review.

Usage (<scripts> is the toolkit's scripts folder: \${CLAUDE_PLUGIN_ROOT}/scripts
under the tk plugin, .claude/scripts in a copy-install):
  cat actions.json | node <scripts>/browse.js
  echo '<json>' | node <scripts>/browse.js
  node <scripts>/browse.js --actions '<json>'
  node <scripts>/browse.js --help

  --actions carries the same JSON as one argument, for a caller that cannot
  write a file. Put the whole JSON inside one pair of single quotes and keep
  every apostrophe out of it: Claude Code's command check refuses a quote that
  is closed and reopened mid-argument, and a JSON escape for the apostrophe
  tends to be typed back as the apostrophe itself. Match text by a part that
  has none (text matching is a substring match) and pick fill values without
  one. When both are given, the argument wins and stdin is ignored.

Input format (JSON via stdin or --actions):
  {
    "baseUrl": "http://localhost:3000",
    "autoStart": false,
    "actions": [
      { "type": "goto", "url": "/" },
      { "type": "click", "target": "text:Login" },
      { "type": "fill", "target": "css:input[name=email]", "value": "user@test.com" },
      { "type": "screenshot" },
      { "type": "text" },
      { "type": "text", "target": "css:.main-content" },
      { "type": "value", "target": "css:input[name=email]" },
      { "type": "wait", "ms": 2000 },
      { "type": "wait", "selector": "css:.loaded" },
      { "type": "a11y" },
      { "type": "responsive" }
    ]
  }

Action types:
  goto        Navigate to a URL (must be first action)
              Fields: url or path (resolved against baseUrl; url is canonical, path is an alias)
  click       Click an element
              Fields: target (selector with prefix)
  fill        Type text into an input
              Fields: target (selector with prefix), value
  screenshot  Take a full-page screenshot (saved to /tmp)
  text        Extract visible text from page or element
              Fields: target (optional, scoped extraction)
  value       Read the current value of a form field
              Fields: target (selector with prefix)
              Use it after fill: text reads an input as empty, whatever was typed
  wait        Wait for time or element
              Fields: ms (milliseconds) or selector
  a11y        Run accessibility analysis using axe-core
              Returns violations grouped by impact level
              Requires @axe-core/playwright (graceful error if missing)
  responsive  Capture screenshots at 3 viewports (mobile, tablet, desktop)
              Mobile: 375x812, Tablet: 768x1024, Desktop: 1280x720
              Screenshots saved to /tmp with viewport suffix

Selector prefixes:
  css:.my-class          CSS selector
  text:Click me          Text content match
  role:button:Submit     ARIA role with name
  .my-class              No prefix = CSS selector

Options:
  autoStart   Set to true in the input JSON to auto-detect or start a dev
              server before running actions. Checks ports 3000, 3001, 5173,
              8080, 8888 for an existing server. If none found, reads the
              project's package.json and runs "npm run dev" (or "npm run
              start"). The server is stopped automatically when done.
              Default: false (opt-in only)

  --help      Show this help message
`);
}

// ── Entry point ────────────────────────────────────────────────────────────

async function main() {
  // Handle --help
  if (process.argv.includes('--help')) {
    printHelp();
    process.exit(0);
  }

  // The action JSON comes from stdin (a piped file) or from one `--actions`
  // argument. The argument form exists for a caller that has no way to write a
  // file: a dispatched browser finder has Bash but no Write tool, and the
  // inline forms were measured in a default-mode headless session (7.6.0): a
  // quoted heredoc and a quote closed and reopened mid-argument are both
  // refused by Claude Code's command check, and a ' escape is typed back
  // as a real apostrophe by the model, which breaks the quoting. The one form
  // that runs is the whole JSON inside one pair of single quotes with no
  // apostrophe in it, which the help text says. When both are given the
  // argument wins, so a stray pipe cannot change a run.
  let input;
  const actionsAt = process.argv.indexOf('--actions');
  if (actionsAt !== -1) {
    input = process.argv[actionsAt + 1];
    if (input === undefined) {
      console.error(`\n${ERR.NO_ACTIONS_ARG}\n`);
      process.exit(1);
    }
  } else {
    input = await readStdin();
  }
  if (!input.trim()) {
    console.error(`\n${ERR.NO_INPUT}\n`);
    process.exit(1);
  }

  // Validate input
  const validation = validateInput(input);
  if (!validation.ok) {
    // Output validation errors as JSON so Claude can parse them
    console.log(JSON.stringify({ ok: false, error: validation.error }, null, 2));
    process.exit(1);
  }

  const data = validation.data;
  let serverWasAutoStarted = false;

  // Server auto-start (opt-in only)
  if (data.autoStart === true) {
    try {
      // The address the session named comes first: probing only the common ports
      // tested another project's server on 3000 while this one answered elsewhere.
      const namedPort = localPortOf(data.baseUrl);
      const namedAnswers = namedPort !== null && (await checkPort(namedPort, CONFIG.portCheckTimeoutMs));
      const existingPort = namedAnswers ? null : await detectServer();
      if (namedAnswers) {
        // data.baseUrl stands.
      } else if (existingPort) {
        data.baseUrl = `http://localhost:${existingPort}`;
      } else {
        // No server found - start one
        const projectDir = data.projectDir || process.cwd();
        const server = await startServer(projectDir);
        data.baseUrl = `http://localhost:${server.port}`;
        serverWasAutoStarted = true;
      }
    } catch (err) {
      console.log(JSON.stringify({
        ok: false,
        error: `Server auto-start failed: ${err.message}`,
      }, null, 2));
      process.exit(1);
    }
  }

  try {
    // Run the browser session
    const result = await runSession(data);

    // Output result as JSON
    console.log(JSON.stringify(result, null, 2));

    // Exit with error code if session failed
    if (!result.ok) {
      process.exit(1);
    }
  } finally {
    // Always clean up the auto-started server
    if (serverWasAutoStarted) {
      stopAutoStartedServer();
    }
  }
}

main().catch((err) => {
  // Clean up server on unexpected errors too
  stopAutoStartedServer();
  console.log(JSON.stringify({
    ok: false,
    error: `Unexpected error: ${err.message}`,
  }, null, 2));
  process.exit(1);
});
