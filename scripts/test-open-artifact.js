#!/usr/bin/env node
'use strict';
// test-open-artifact.js - the page opener's WSL ladder (issue #287).
//
// .claude/scripts/open-artifact.sh tries PowerShell first, whose exit code can
// be trusted, then explorer.exe, whose exit code cannot: explorer "running" is
// reported as an opened page. Inside a sandbox that blocks WSL's interop socket
// (Codex's, measured 2026-11-29) no Windows program can start at all, so the
// opener said "opened" with nothing on the screen. These cases pin the ladder
// with fake Windows programs on a private PATH, so no real browser ever opens:
// each fake exits with the code its case sets, and the fake wslpath points the
// script's full-path fallbacks at an empty folder.
//
// The ladder is the script's WSL branch, chosen by /proc/version, so the cases
// run on WSL only and say so when skipped. Run: node scripts/test-open-artifact.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', '.claude', 'scripts', 'open-artifact.sh');
let passed = 0;
const failures = [];
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  ok  ' + name); }
  else { failures.push(name); console.log('  FAIL ' + name + (detail ? ' - ' + String(detail).replace(/\s+/g, ' ').slice(0, 300) : '')); }
}

let procVersion = '';
try { procVersion = fs.readFileSync('/proc/version', 'utf8'); } catch (e) { procVersion = ''; }
if (!/microsoft|wsl/i.test(procVersion)) {
  console.log('  skip the WSL ladder cases: this machine is not WSL, and the script picks its branch from /proc/version');
  console.log('\n0 checks passed (6 skipped).\n');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'open-artifact-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* best effort */ } });
const bin = path.join(tmp, 'bin');
const winroot = path.join(tmp, 'winroot');
const log = path.join(tmp, 'ran.log');
fs.mkdirSync(bin);
fs.mkdirSync(winroot);
const page = path.join(tmp, 'page.html');
fs.writeFileSync(page, '<p>page</p>\n');
function fake(name, body) {
  fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + body + '\n');
  fs.chmodSync(path.join(bin, name), 0o755);
}
// wslpath -u 'C:\Windows' answers the empty fake folder, so no full-path
// fallback reaches the real Windows; wslpath -w answers a fixed Windows path,
// or $FAKE_WINPATH when set, and refuses a name that starts with a dash as the
// real one does (it reads it as an option).
// printf with %s, never echo: sh's echo would read the \f in the path as a form feed.
const argsLog = path.join(tmp, 'ps-args.log');
fake('wslpath', 'if [ "$1" = "-u" ]; then echo "' + winroot + '"; exit 0; fi\n'
  + 'case "$2" in -*) echo "wslpath: $2: invalid option" >&2; exit 1 ;; esac\n'
  + 'if [ -n "${FAKE_WINPATH:-}" ]; then printf \'%s\\n\' "$FAKE_WINPATH"; else printf \'%s\\n\' \'C:\\fake\\page.html\'; fi');
// The fake PowerShell logs that it ran, and its arguments one per line to a second log.
fake('powershell.exe', 'echo powershell >> "' + log + '"; printf \'%s\\n\' "$@" >> "' + argsLog + '"; exit "${FAKE_PS_EXIT:-1}"');
fake('explorer.exe', 'echo explorer >> "' + log + '"; exit 1');
const CMD_BODY = 'echo cmd >> "' + log + '"; exit "${FAKE_CMD_EXIT:-1}"';

// One run of the opener on the private PATH. `cmd` says whether cmd.exe exists.
// `file` and `cwd` default to the page by its full path.
function run(env, cmd, file, cwd) {
  fs.rmSync(log, { force: true });
  fs.rmSync(argsLog, { force: true });
  fs.rmSync(path.join(bin, 'cmd.exe'), { force: true });
  if (cmd) fake('cmd.exe', CMD_BODY);
  const r = spawnSync('bash', [SCRIPT, file || page], { encoding: 'utf8', cwd: cwd || tmp, env: Object.assign({ PATH: bin + ':/usr/bin:/bin' }, env) });
  const ran = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  const args = fs.existsSync(argsLog) ? fs.readFileSync(argsLog, 'utf8') : '';
  return { status: r.status, out: (r.stdout || '') + (r.stderr || ''), ran, args };
}

console.log('the page opener on WSL');
let r = run({ FAKE_PS_EXIT: '0' }, true);
check('287: PowerShell opening the page is success, and nothing else is tried', r.status === 0 && r.ran.join(',') === 'powershell', 'status ' + r.status + ' ran ' + r.ran.join(','));

r = run({ FAKE_PS_EXIT: '1', FAKE_CMD_EXIT: '0' }, true);
check('287: with PowerShell failing and Windows programs able to start, explorer is still the fallback', r.status === 0 && r.ran.includes('explorer'), 'status ' + r.status + ' ran ' + r.ran.join(','));

r = run({ FAKE_PS_EXIT: '1', FAKE_CMD_EXIT: '1' }, true);
check('287: the opener fails honestly when no Windows program can start',
  r.status === 1 && !r.ran.includes('explorer') && /could not auto-open/.test(r.out) && r.out.includes(page) && /C:\\fake\\page\.html/.test(r.out) && /outside the sandbox/.test(r.out),
  'status ' + r.status + ' ran ' + r.ran.join(',') + ' | ' + r.out);

r = run({ FAKE_PS_EXIT: '1' }, false);
check('287: with no cmd.exe to ask, explorer stays the last resort as before', r.status === 0 && r.ran.includes('explorer') && !r.ran.includes('cmd'), 'status ' + r.status + ' ran ' + r.ran.join(','));

// #329: PowerShell reads the four curly single quotes (U+2018 to U+201B) as
// quote marks too, so each is doubled like the plain one, or a folder named
// with one breaks the single-quoted path and the page never opens.
const curly = 'C:\\fake\\a\u2018b\u2019c\u201Ad\u201Be\'f\\page.html';
r = run({ FAKE_PS_EXIT: '0', FAKE_WINPATH: curly }, true);
const doubled = "Start-Process 'C:\\fake\\a\u2018\u2018b\u2019\u2019c\u201A\u201Ad\u201B\u201Be''f\\page.html'";
check('329: curly quotes in a path are doubled for PowerShell', r.status === 0 && r.args.includes(doubled), 'status ' + r.status + ' args ' + r.args);

// #329: a name that starts with a dash was read as an option by wslpath (and
// by open and xdg-open), so the page never opened. It now gets ./ in front.
fs.writeFileSync(path.join(tmp, '-page.html'), '<p>dash</p>\n');
r = run({ FAKE_PS_EXIT: '0' }, true, '-page.html', tmp);
check('329: a file name that starts with a dash is opened', r.status === 0 && r.ran.join(',') === 'powershell', 'status ' + r.status + ' ran ' + r.ran.join(',') + ' | ' + r.out);

console.log('');
if (failures.length === 0) { console.log(passed + ' checks passed.\n'); process.exit(0); }
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(f => console.log('  - ' + f));
process.exit(1);
