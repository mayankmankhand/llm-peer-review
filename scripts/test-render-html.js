#!/usr/bin/env node
'use strict';
//
// test-render-html.js - assertions for the payload transforms, the
// repository-keyed artifact index, and the hosted stamp / --index-sync modes
// in .claude/scripts/render-html.js.
// (issues #155 items 2, 3, 5; holistic pass, plan Step 3; holistic review
// R1, R14, R27)
//
// Maintainer-only: lives under scripts/, which the installers never propagate, so
// downstream projects do not inherit it.
//
// Follows the repo's existing dependency-free test convention (see
// scripts/test-correction-ledger.js): assert, print, exit non-zero on any
// failure. No test framework, nothing added to .claude/scripts/package.json.
//
// Every test renders into a throwaway temp directory, and the index and stamp
// tests build their own git repos, so a run never touches the real
// artifacts/html/ or stamps a real mirror.
//
// Usage: node scripts/test-render-html.js

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const SCRIPT = path.resolve(REPO, '.claude', 'scripts', 'render-html.js');

let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failures.push(name + (detail ? ' :: ' + detail : '')); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

function tmpdir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'render-' + label + '-'));
}

// Run a rendered page's own <script> against a stub DOM and return the markup
// it built, so a test can read what a viewer would see rather than what the
// data island echoes (issue #162, R37). The stub covers exactly the calls the
// shells make - createElement, createTextNode, appendChild, textContent,
// innerHTML, className, id, title, style, setAttribute, getElementById for the
// data island - and nothing else, on purpose: a call it does not know throws,
// which is the signal to extend it rather than to let a render pass unread.
// The page's data, where the page maker writes its notes. Since the review of
// issue 325 every page carries the cleaner's source, which holds the words of
// its own "image unavailable" note, so a count over the whole page counts them.
function dataIsland(html) {
  const m = html.match(/<script type="application\/json" id="render-data">([\s\S]*?)<\/script>/);
  return m ? m[1] : '';
}

function renderDom(html) {
  const vm = require('vm');
  const island = html.match(/<script type="application\/json" id="render-data">([\s\S]*?)<\/script>/);
  const scripts = [];
  html.replace(/<script>([\s\S]*?)<\/script>/g, function (m, body) { scripts.push(body); return ''; });
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function TextNode(s) { this.text = String(s); }
  TextNode.prototype.serialize = function () { return esc(this.text); };
  Object.defineProperty(TextNode.prototype, 'textContent', { get: function () { return this.text; } });
  function Node(tag) {
    this.tagName = tag; this.childNodes = []; this.attrs = {}; this.style = {};
    this.className = ''; this._text = ''; this._html = null;
  }
  Object.defineProperty(Node.prototype, 'textContent', {
    get: function () {
      if (this._html != null) return this._html.replace(/<[^>]*>/g, '');
      return this._text + this.childNodes.map(function (c) { return c.textContent; }).join('');
    },
    set: function (v) { this._text = String(v == null ? '' : v); this._html = null; this.childNodes = []; }
  });
  Object.defineProperty(Node.prototype, 'innerHTML', {
    get: function () { return this._html != null ? this._html : this.inner(); },
    set: function (v) { this._html = String(v == null ? '' : v); this._text = ''; this.childNodes = []; }
  });
  ['id', 'title'].forEach(function (name) {
    Object.defineProperty(Node.prototype, name, {
      get: function () { return this.attrs[name] || ''; },
      set: function (v) { this.attrs[name] = String(v); }
    });
  });
  Node.prototype.appendChild = function (c) { this.childNodes.push(c); return c; };
  // The document view makes its table headers sortable; a click never comes here.
  Node.prototype.addEventListener = function () {};
  Node.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
  Node.prototype.getAttribute = function (k) { return this.attrs[k] == null ? null : this.attrs[k]; };
  Node.prototype.inner = function () {
    if (this._html != null) return this._html;
    return esc(this._text) + this.childNodes.map(function (c) { return c.serialize(); }).join('');
  };
  Node.prototype.serialize = function () {
    const self = this;
    let attrs = '';
    if (this.className) attrs += ' class="' + esc(this.className) + '"';
    Object.keys(this.attrs).forEach(function (k) { attrs += ' ' + k + '="' + esc(self.attrs[k]) + '"'; });
    const style = Object.keys(this.style).map(function (k) { return k + ':' + self.style[k]; }).join(';');
    if (style) attrs += ' style="' + esc(style) + '"';
    return '<' + this.tagName + attrs + '>' + this.inner() + '</' + this.tagName + '>';
  };
  const dataEl = new Node('script');
  dataEl.textContent = island ? island[1] : '';
  const body = new Node('body');
  const document = {
    title: '', body: body,
    createElement: function (t) { return new Node(t); },
    createTextNode: function (s) { return new TextNode(s); },
    getElementById: function (id) { return id === 'render-data' ? dataEl : null; }
  };
  vm.runInNewContext(scripts.join('\n'), {
    document: document, JSON: JSON, Object: Object, Array: Array, Number: Number,
    String: String, Math: Math, isFinite: isFinite, console: console
  });
  return body.serialize();
}

// Render a payload and return the page text. cwd defaults to the repo root.
// `env` is merged over the real environment, the way the hardening cases do
// it: the home-directory image case (holistic review, R1) points HOME at a
// fixture so nothing is ever written under the real home directory.
function render(dir, name, data, extraArgs, cwd, env) {
  const dataPath = path.join(dir, name + '.json');
  fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
  const args = [SCRIPT, '--shell', 'review', '--name', name,
                '--out-dir', dir, '--stable', '--data', dataPath].concat(extraArgs || []);
  const out = execFileSync('node', args,
    { encoding: 'utf-8', cwd: cwd || REPO, stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.assign({}, process.env, env || {}) }).trim();
  return { path: out, html: fs.readFileSync(out, 'utf-8') };
}

// The rendered page is client-side: a JSON data island plus the shell's renderer
// JS. So a grep over the whole FILE cannot tell what the page displays - every
// shell's source contains the literal "vscode://file/" whether or not a link is
// ever built. Assertions about content must run against the data island, and
// assertions about link-vs-text against the shell's rendering branch.
function dataIsland(html) {
  // Match the real <script> TAG, not the prose in a shell's header comment -
  // several shells describe the island (and document an "absPath" field) in a
  // comment above it, so a plain indexOf finds the documentation first.
  const re = /<script[^>]*\bid=["']render-data["'][^>]*>/g;
  let m, last = null;
  while ((m = re.exec(html)) !== null) last = m;
  if (!last) throw new Error('no render-data script tag in the page');
  const start = last.index + last[0].length;
  return html.slice(start, html.indexOf('</script>', start));
}

// A 1x1 transparent PNG, built here so the test needs no fixture file on disk.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk' +
  'YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// ---------------------------------------------------------------------------
// Item 2: --no-abs strips absolute local paths
//
// The control render matters as much as the stripped one. Without it, a bug
// that made the renderer emit nothing at all would pass every "path is absent"
// assertion below - an assertion that cannot fail is documentation wearing a
// test's clothes.
// ---------------------------------------------------------------------------
function noAbsTests() {
  console.log('\n--no-abs (issue #155 item 2)');
  const dir = tmpdir('noabs');
  const FAKE_ABS_PATH = '/home/someone/private-dir/src/a.js';
  const payload = {
    title: 'AbsPath',
    findings: [{
      id: 'R1', severity: 'blocks', what: 'top level',
      file: { relPath: 'src/a.js', absPath: FAKE_ABS_PATH, line: 7 },
      fields: [{ label: 'Nested', value: 'see below' }]
    }, {
      id: 'R2', severity: 'warns', what: 'deeply nested',
      file: { relPath: 'src/b.js', absPath: '/home/someone/private-dir/src/b.js' }
    }]
  };

  // Control: WITHOUT the flag the editor links must still be there. If this
  // fails, every assertion in the stripped case below is meaningless.
  const control = dataIsland(render(dir, 'ctl', payload).html);
  check('control: absPath reaches the page without --no-abs', control.indexOf('private-dir') !== -1);
  check('control: absPath key is present without --no-abs', control.indexOf('absPath') !== -1);

  const stripped = dataIsland(render(dir, 'strip', payload, ['--no-abs']).html);
  check('--no-abs removes the top-level absPath', stripped.indexOf(FAKE_ABS_PATH) === -1);
  check('--no-abs removes every absPath, not just the first',
        stripped.indexOf('private-dir') === -1);
  check('--no-abs leaves no absPath key at all', stripped.indexOf('absPath') === -1);
  check('--no-abs keeps relPath, so the reference is still readable',
        stripped.indexOf('src/a.js') !== -1 && stripped.indexOf('src/b.js') !== -1);
  check('--no-abs keeps the rest of the finding intact',
        stripped.indexOf('deeply nested') !== -1);

  // Every shell that builds an editor link must render plain text instead when
  // absPath is absent. This is a source assertion because the branch it guards
  // only runs in a browser.
  // Assert the real shape POSITIVELY. The previous form here tested two regexes
  // that matched no shell at all, so `!a || !b` was always true and the check
  // could not fail - it reported PASS for the exact regression it named
  // (issue #155 review, R9). Every vscode://file/ concatenation must reference
  // file.absPath and nothing else.
  ['review', 'document', 'explore', 'debate', 'audit'].forEach(function (shell) {
    const src = fs.readFileSync(
      path.join(REPO, '.claude/skills/shared/shells', shell + '-shell.html'), 'utf-8');
    check(shell + '-shell renders plain text when absPath is absent',
          /if \(!file\.absPath\)/.test(src));

    // Find every place the shell BUILDS the scheme (concatenation, not prose).
    const builds = src.match(/["']vscode:\/\/file\/["']\s*\+\s*[A-Za-z_$][\w.$]*/g) || [];
    check(shell + '-shell builds at least one editor link (control)', builds.length > 0,
          'found ' + builds.length);
    check(shell + '-shell builds every editor link from file.absPath only',
          builds.every(function (b) { return /\+\s*file\.absPath$/.test(b); }),
          builds.join(' | '));
  });

  // The index modes take no render arguments; --no-abs must be rejected there
  // alongside --stable and --data, or a mixed command line silently wins.
  let rejected = false, msg = '';
  try {
    execFileSync('node', [SCRIPT, '--index-url', '--name', 'x', '--no-abs'],
      { encoding: 'utf-8', cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { rejected = true; msg = String(e.stderr || ''); }
  check('index mode rejects --no-abs', rejected);
  check('index-mode rejection names the flag', msg.indexOf('--no-abs') !== -1, msg.trim());

  // --no-abs must scrub absolute paths out of ORDINARY TEXT too, not just the
  // absPath key - the --no-abs rule in html-viewing.md promises the page
  // carries no machine-identifying paths, and a key-name denylist cannot
  // deliver that (issue #155 review, R6).
  const HOME = require('os').homedir();
  const prose = {
    title: 'Prose',
    findings: [{
      id: 'R1', severity: 'warns', what: 'see ' + path.join(REPO, 'src/x.js'),
      fields: [
        { label: 'Receipt', value: 'grep -n q ' + path.join(REPO, 'src/x.js') },
        { label: 'Elsewhere', value: 'also ' + path.join(HOME, 'Desktop/notes.txt') }
      ]
    }]
  };
  const scrubbed = dataIsland(render(dir, 'prose', prose, ['--no-abs']).html);
  check('--no-abs scrubs the repo root out of prose text',
        scrubbed.indexOf(REPO) === -1);
  check('--no-abs scrubs the repo root out of a receipt command',
        scrubbed.indexOf('grep -n q src/x.js') !== -1, scrubbed.slice(0, 200));
  check('--no-abs elides the home directory to ~',
        scrubbed.indexOf(HOME) === -1 && scrubbed.indexOf('~/Desktop/notes.txt') !== -1);

  const unscrubbed = dataIsland(render(dir, 'prose-ctl', prose).html);
  check('control: prose paths survive WITHOUT --no-abs',
        unscrubbed.indexOf(REPO) !== -1);

  // The home prefix pair is HOME + path.sep, so a BARE home path with nothing
  // after it (a shell prompt, "HOME=/home/user", "$HOME is /home/user")
  // survived the scrub and leaked the account name (holistic review, R14).
  // The bare form is replaced only as a whole token: a sibling directory that
  // merely starts with the same characters is a different path and stays, and
  // /tmp and /usr are never touched.
  const bare = {
    title: 'BareHome',
    findings: [{
      id: 'R1', severity: 'warns', what: 'home is ' + HOME,
      fields: [
        { label: 'Prompt',  value: 'user@host:' + HOME + '$ ls' },
        { label: 'Env',     value: 'HOME=' + HOME },
        { label: 'Sibling', value: 'sibling ' + HOME + '2/x.txt' },
        { label: 'Dotted',  value: 'dotted ' + HOME + '.bak/y.txt' },
        { label: 'Period',  value: 'it lives in ' + HOME + '.' },
        { label: 'Tmp',     value: 'tmp /tmp/render-x/shot.png and /usr/bin/node' }
      ]
    }]
  };
  const bareOut = dataIsland(render(dir, 'bare', bare, ['--no-abs']).html);
  check('--no-abs elides a bare home directory to ~ (R14)',
        bareOut.indexOf('home is ~') !== -1 && bareOut.indexOf('home is ' + HOME) === -1,
        bareOut.slice(0, 200));
  check('--no-abs elides the home directory inside a shell prompt (R14)',
        bareOut.indexOf('user@host:~$ ls') !== -1);
  check('--no-abs elides the home directory in an env assignment (R14)',
        bareOut.indexOf('HOME=~') !== -1);
  check('a sibling path that merely starts with the home directory is left alone',
        bareOut.indexOf(HOME + '2/x.txt') !== -1 && bareOut.indexOf(HOME + '.bak/y.txt') !== -1);
  check('a sentence-ending period after the bare home directory does not block the elision',
        bareOut.indexOf('it lives in ~.') !== -1 && bareOut.indexOf('it lives in ' + HOME) === -1);
  check('paths under /tmp and /usr are still left alone',
        bareOut.indexOf('/tmp/render-x/shot.png') !== -1 && bareOut.indexOf('/usr/bin/node') !== -1);

  // A file object that carried only absPath (no relPath) was reduced to {line}
  // by the strip, and every shell's `relPath || absPath` guard then hid the
  // reference entirely (holistic review, R27). The strip now derives relPath
  // from absPath before deleting it: repo-relative when the path is under the
  // main copy or the working copy, the literal "external file" when it is
  // under neither. The worktree half of that rule is exercised in
  // relPathWorktreeTest below.
  const onlyAbs = {
    title: 'OnlyAbs',
    findings: [{
      id: 'R1', severity: 'warns', what: 'only abs, under the repo',
      file: { absPath: path.join(REPO, 'src', 'only-abs.js'), line: 3 }
    }, {
      id: 'R2', severity: 'warns', what: 'only abs, external',
      file: { absPath: '/usr/lib/node_modules/x/index.js' }
    }, {
      id: 'R3', severity: 'warns', what: 'relPath already given wins',
      file: { relPath: 'src/given.js', absPath: path.join(REPO, 'src', 'other.js') }
    }]
  };
  const onlyOut = dataIsland(render(dir, 'only-abs', onlyAbs, ['--no-abs']).html);
  check('--no-abs derives a repo-relative relPath from a lone absPath (R27)',
        onlyOut.indexOf('"relPath":"src/only-abs.js"') !== -1, onlyOut.slice(0, 300));
  check('the derived reference keeps its line number', onlyOut.indexOf('"line":3') !== -1);
  check('a lone absPath outside every repo root becomes "external file", not nothing (R27)',
        onlyOut.indexOf('"relPath":"external file"') !== -1, onlyOut.slice(0, 300));
  check('a relPath the payload already carried is not overwritten',
        onlyOut.indexOf('"relPath":"src/given.js"') !== -1 && onlyOut.indexOf('src/other.js') === -1);
  check('the lone absPath itself is still gone from the page',
        onlyOut.indexOf('absPath') === -1 && onlyOut.indexOf(REPO) === -1);

  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// R27 from a worktree: the derived relPath must strip the WORKING copy's root,
// not only the main copy's, or a worktree render would call every one of its
// own files "external file". Own temp repo, because a worktree is needed.
// ---------------------------------------------------------------------------
function relPathWorktreeTest() {
  console.log('\nderived relPath from a worktree (holistic review, R27)');
  const root = tmpdir('relwt');
  const main = path.join(root, 'main');
  fs.mkdirSync(main);

  function git(cwd, args) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  }

  try {
    git(main, ['init', '-q']);
    git(main, ['config', 'user.email', 't@example.com']);
    git(main, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(main, 'README.md'), 'x\n');
    git(main, ['add', '.']);
    git(main, ['commit', '-qm', 'init']);
    const wt = path.join(root, 'wt');
    git(main, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);

    const out = dataIsland(render(root, 'wt-abs', {
      title: 'WtAbs',
      findings: [{ id: 'R1', severity: 'warns', what: 'wt',
                   file: { absPath: path.join(wt, 'src', 'wt-only.js'), line: 2 } }]
    }, ['--no-abs'], wt).html);
    check('a lone absPath under the WORKING copy derives a relPath from that root (R27)',
          out.indexOf('"relPath":"src/wt-only.js"') !== -1, out.slice(0, 300));
    check('the worktree path is gone from the page', out.indexOf(wt) === -1);

    git(main, ['worktree', 'remove', '--force', wt]);
  } catch (e) {
    check('worktree relPath test set up a git repo and worktree', false, e.message);
  }

  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Item 3: local images become data: URIs, with a bounded budget
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Issue 325 (ledger I1 to I3): writes, images and markup
// ---------------------------------------------------------------------------
function issue812Tests() {
  console.log('\n812. the page maker: writes, images and markup (issue 325)');
  const dir = tmpdir('812');
  const g = function (args) { return execFileSync('git', args, { cwd: dir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }); };
  g(['init', '-q']);
  const node = function (args) { return spawnSync('node', [SCRIPT].concat(args), { cwd: dir, encoding: 'utf-8' }); };

  // I1: a link at the output path, a linked output folder, and a linked file
  // the hosted stamp writes into: each wrote into the link's target.
  const victim = path.join(dir, 'victim.txt');
  fs.writeFileSync(victim, 'keep me\n');
  const data = path.join(dir, 'data-812.json');
  fs.writeFileSync(data, JSON.stringify({ title: 'L', findings: [] }));
  const outDir = path.join(dir, 'out');
  fs.mkdirSync(outDir);
  fs.symlinkSync(victim, path.join(outDir, 'linked.html'));
  const atLink = node(['--shell', 'review', '--name', 'linked', '--out-dir', outDir, '--stable', '--data', data]);
  const realOut = path.join(dir, 'real-out');
  fs.mkdirSync(realOut);
  fs.symlinkSync(realOut, path.join(dir, 'link-out'));
  const inLinkedFolder = node(['--shell', 'review', '--name', 'folder', '--out-dir', path.join(dir, 'link-out'), '--stable', '--data', data]);
  fs.symlinkSync(victim, path.join(dir, 'stamp-link.html'));
  node(['--index-add', '--type', 'review', '--name', 'stamped', '--local', path.join(dir, 'stamp-link.html'), '--url', 'https://claude.ai/artifact/abc812']);
  const plain = node(['--shell', 'review', '--name', 'plain', '--out-dir', outDir, '--stable', '--data', data]);
  check('812: the page is never written through a link',
    atLink.status !== 0 && /link/.test(atLink.stderr) && inLinkedFolder.status !== 0 && /link/.test(inLinkedFolder.stderr)
      && fs.readFileSync(victim, 'utf-8') === 'keep me\n' && fs.readdirSync(realOut).length === 0
      && plain.status === 0 && fs.lstatSync(path.join(outDir, 'plain.html')).isFile(),
    'link: ' + atLink.status + ' ' + atLink.stderr.slice(0, 120) + ' | folder: ' + inLinkedFolder.status + ' ' + inLinkedFolder.stderr.slice(0, 120)
      + ' | victim: ' + JSON.stringify(fs.readFileSync(victim, 'utf-8').slice(0, 60)) + ' | real-out: ' + fs.readdirSync(realOut).join(','));

  // I2: any local file named like an image was inlined, wherever it was and
  // through a link. Now: inside the project (the folder the render runs from),
  // or the browser driver's own screenshot in its temp folder.
  const inside = path.join(dir, 'shots', 'in.png');
  fs.mkdirSync(path.dirname(inside), { recursive: true });
  fs.writeFileSync(inside, PNG_1X1);
  const elsewhere = tmpdir('812-outside');
  const outside = path.join(elsewhere, 'private.png');
  fs.writeFileSync(outside, PNG_1X1);
  const viaLink = path.join(dir, 'shots', 'via-link.png');
  fs.symlinkSync(outside, viaLink);
  const shotDir = process.platform === 'win32' ? os.tmpdir() : '/tmp';
  const shot = path.join(shotDir, 'browse-screenshot-' + Date.now() + '812.png');
  fs.writeFileSync(shot, PNG_1X1);
  let imgs;
  try {
    imgs = render(dir, 'imgs-812', { title: 'I', findings: [{ id: 'R1', severity: 'warns', what: 'shots', fields: [
      { label: 'In', value: '<img src="' + inside + '" alt="in">' },
      { label: 'Out', value: '<img src="' + outside + '" alt="out">' },
      { label: 'Link', value: '<img src="' + viaLink + '" alt="link">' },
      { label: 'Shot', value: '<img src="' + shot + '" alt="shot">' }
    ] }] }, [], dir);
  } finally { fs.rmSync(shot, { force: true }); }
  const inlined = (imgs.html.match(/data:image\/png;base64,/g) || []).length;
  const omitted = (dataIsland(imgs.html).match(/image unavailable/g) || []).length;
  check('812: an image outside the project is not inlined',
    inlined === 2 && omitted === 2 && imgs.html.indexOf(outside) === -1,
    'inlined ' + inlined + ', omitted ' + omitted);

  // I3: the markup fields reached innerHTML as written, so a payload holding
  // a script, an event handler or a javascript: link ran in the page. The
  // tags real pages use still render.
  const hostile = '<code>a</code> <strong>b</strong> <em>c</em> <a href="https://example.com/x">d</a><br>'
    + '<img src=x onerror=alert(1)><script>alert(2)</script><a href="javascript:alert(3)">e</a><iframe src="x"></iframe>';
  const pages = {
    review: { title: 'R', subtitle: hostile, findings: [{ id: 'R1', severity: 'warns', what: hostile, fix: hostile, fields: [{ label: 'F', value: hostile }] }] },
    explore: { title: 'E', summary: hostile, decisions: [hostile], options: [{ name: 'One', fields: [{ label: 'F', value: hostile }] }] },
    debate: { topic: 'D', rounds: [{ n: 1, claude: hostile, model: hostile }], synthesis: { agreed: [hostile], actions: [{ id: 'R1', severity: 'warn', what: hostile }] } }
  };
  const bad = [];
  Object.keys(pages).forEach(function (shell) {
    const p = path.join(dir, shell + '-812.json');
    fs.writeFileSync(p, JSON.stringify(pages[shell]));
    const r = node(['--shell', shell, '--name', shell + '-812', '--out-dir', dir, '--stable', '--data', p]);
    if (r.status !== 0) { bad.push(shell + ': render failed ' + r.stderr.slice(0, 120)); return; }
    let built;
    try { built = renderDom(fs.readFileSync(r.stdout.trim(), 'utf-8')); } catch (e) { bad.push(shell + ': ' + e.message); return; }
    if (/<script|<iframe|onerror|javascript:/i.test(built)) bad.push(shell + ': unsafe markup reached the page');
    if (!/<code>a<\/code>/.test(built) || !/<strong>b<\/strong>/.test(built) || !/<a href="https:\/\/example\.com\/x">d<\/a>/.test(built)) bad.push(shell + ': the allowed tags were lost');
  });
  check('812: payload text reaches each page escaped', bad.length === 0, bad.join(' | '));

  // Review of issue 325: the other four shells set their markup fields as
  // written too, the document view's from a project's own markdown. They pass
  // through the same cleaner, and their inline tags still render.
  const others = {
    plan: { title: 'P', subtitle: hostile, plain: [{ label: 'L', value: hostile }], tldr: hostile, goalState: { current: hostile, goal: hostile } },
    audit: { title: 'A', subtitle: hostile, candidates: [{ file: 'STATUS.md', verdict: 'candidate', signals: ['long'], reason: hostile }] },
    document: { title: 'C', subtitle: hostile, whatShipped: hostile, why: hostile, prNote: hostile },
    docview: { title: 'D', sourcePath: 'docs/x.md', sections: [{ heading: 'H', blocks: [{ type: 'prose', html: hostile }, { type: 'list', items: [hostile] }, { type: 'table', headers: ['h'], rows: [[hostile]] }] }] }
  };
  const bad2 = [];
  Object.keys(others).forEach(function (shell) {
    const p = path.join(dir, shell + '-325r.json');
    fs.writeFileSync(p, JSON.stringify(others[shell]));
    const r = node(['--shell', shell, '--name', shell + '-325r', '--out-dir', dir, '--stable', '--data', p]);
    if (r.status !== 0) { bad2.push(shell + ': render failed ' + r.stderr.slice(0, 120)); return; }
    let built;
    try { built = renderDom(fs.readFileSync(r.stdout.trim(), 'utf-8')); } catch (e) { bad2.push(shell + ': ' + e.message); return; }
    if (/<script|<iframe|onerror|javascript:/i.test(built)) bad2.push(shell + ': unsafe markup reached the page');
    if (!/<code>a<\/code>/.test(built) || !/<strong>b<\/strong>/.test(built) || !/<a href="https:\/\/example\.com\/x">d<\/a>/.test(built)) bad2.push(shell + ': the allowed tags were lost');
  });
  check('325 review: the plan, audit, cycle and document view pages clean their markup too', bad2.length === 0, bad2.join(' | '));

  // Review of issue 325: an image the cleaner drops left an empty row; it
  // shows the same "image unavailable" note the page maker writes.
  const dropped = path.join(dir, 'dropped-325r.json');
  fs.writeFileSync(dropped, JSON.stringify({ title: 'R', findings: [{ id: 'R1', severity: 'warns', what: 'shots', fields: [
    { label: 'Plain', value: '<img src="http://example.com/a.png" alt="a">' },
    { label: 'Bare', value: '<img alt="none">' }] }] }));
  const dr = node(['--shell', 'review', '--name', 'dropped-325r', '--out-dir', dir, '--stable', '--data', dropped]);
  let droppedPage = '';
  try { droppedPage = renderDom(fs.readFileSync(dr.stdout.trim(), 'utf-8')); } catch (e) { droppedPage = 'error: ' + e.message; }
  check('325 review: an image the cleaner drops shows the image unavailable note',
    dr.status === 0 && (droppedPage.match(/image unavailable/g) || []).length === 2 && droppedPage.indexOf('http://example.com/a.png') === -1,
    'exit ' + dr.status + ' :: notes ' + (droppedPage.match(/image unavailable/g) || []).length + ' :: ' + droppedPage.slice(0, 160));

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
}

function imageTests() {
  console.log('\nimage embedding (issue #155 item 3)');
  const dir = tmpdir('img');
  const small = path.join(dir, 'shot.png');
  fs.writeFileSync(small, PNG_1X1);

  // Over the 12MB encoded budget on its own.
  const big = path.join(dir, 'huge.png');
  fs.writeFileSync(big, Buffer.concat([PNG_1X1, Buffer.alloc(13 * 1024 * 1024)]));

  const missing = path.join(dir, 'gone.png');

  // Rendered from the test's own folder, which holds the images: since issue
  // 325 an image is inlined only from inside the project, the folder a render
  // runs from.
  const r = render(dir, 'img', {
    title: 'Img',
    findings: [{
      id: 'R1', severity: 'warns', what: 'shots',
      fields: [
        { label: 'Small',   value: '<img src="' + small + '" alt="s">' },
        { label: 'Missing', value: '<img src="' + missing + '" alt="m">' },
        { label: 'Remote',  value: '<img src="https://example.com/x.png" alt="r">' }
      ]
    }]
  }, [], dir);
  check('a readable local image becomes a data: URI',
        r.html.indexOf('data:image/png;base64,') !== -1);
  check('the raw filesystem path is gone from the page',
        r.html.indexOf(small) === -1);
  check('a missing image is replaced with a visible note',
        dataIsland(r.html).indexOf('image unavailable') !== -1);
  check('a missing image does not abort the render',
        r.html.indexOf('shots') !== -1);
  check('a remote URL is left untouched',
        r.html.indexOf('https://example.com/x.png') !== -1);

  // Markup shapes that previously fell through the regex with no data URI, no
  // note, and no stderr line (issue #155 review, R20). Also asserts the swap is
  // anchored to src: a duplicate path in alt must not absorb the data URI.
  // The unquoted shape names the image relative to the render's working folder
  // (dir): an unquoted attribute value ends at a space, and the temp folder's
  // path may hold one (issue #183).
  const shapes = render(dir, 'shapes', {
    title: 'Shapes',
    findings: [{ id: 'R1', severity: 'warns', what: 'x', fields: [
      { label: 'GtInAlt',  value: '<img alt="cart > checkout" src="' + small + '">' },
      { label: 'Unquoted', value: '<img src=' + path.basename(small) + '>' },
      { label: 'DupInAlt', value: '<img alt="' + small + '" src="' + small + '">' }
    ] }]
  }, null, dir);
  const uriCount = (shapes.html.match(/data:image\/png;base64,/g) || []).length;
  check('a ">" inside an attribute no longer breaks the match', uriCount >= 1);
  check('all three img shapes embed (quoted-with-gt, unquoted, duplicated)',
        uriCount === 3, 'embedded ' + uriCount + ' of 3');
  // The payload lives in a JSON island, so its quotes arrive backslash-escaped:
  // src="  is written as  src=\".  Match either form rather than assuming.
  check('the data URI lands in src, not in a duplicate alt',
        /src=\\?["']data:image\/png;base64,/.test(shapes.html));
  check('a duplicated path in alt is NOT the one that got the data URI',
        !/alt=\\?["']data:image/.test(shapes.html));

  const rb = render(dir, 'big', {
    title: 'Big',
    findings: [{ id: 'R1', severity: 'warns', what: 'oversize',
                 fields: [{ label: 'Huge', value: '<img src="' + big + '" alt="h">' }] }]
  }, [], dir);
  check('an over-budget image is dropped', rb.html.indexOf('data:image/png;base64,') === -1);
  check('an over-budget image says so visibly', rb.html.indexOf('image omitted') !== -1);
  check('an over-budget image reports its size', /over the embed budget/.test(rb.html));

  // A screenshot under the HOME directory but outside the repo. Under --no-abs
  // the path scrub ran BEFORE the embedder, so the src was rewritten to ~/...
  // first and the embedder then could not read it: "image unavailable" on the
  // publish-bound render only, while the local render embedded it fine
  // (holistic review, R1). HOME is pointed at a fixture directory rather than
  // the real one - os.homedir() reads HOME on posix and USERPROFILE on win32,
  // and the script takes its home prefix from os.homedir() - so the fixture
  // lives in the temp dir and the real home directory is never written to.
  const fakeHome = path.join(dir, 'home');
  const homeShot = path.join(fakeHome, 'shots', 'page.png');
  fs.mkdirSync(path.dirname(homeShot), { recursive: true });
  fs.writeFileSync(homeShot, PNG_1X1);
  const homeEnv = { HOME: fakeHome, USERPROFILE: fakeHome };
  const homePayload = {
    title: 'HomeShot',
    findings: [{ id: 'R1', severity: 'warns', what: 'home shot',
                 fields: [{ label: 'Shot', value: '<img src="' + homeShot + '" alt="h">' }] }]
  };
  const hc = render(dir, 'home-ctl', homePayload, [], dir, homeEnv);
  check('control: a home-directory image embeds WITHOUT --no-abs',
        hc.html.indexOf('data:image/png;base64,') !== -1 && dataIsland(hc.html).indexOf('image unavailable') === -1);
  const hs = render(dir, 'home-strip', homePayload, ['--no-abs'], dir, homeEnv);
  check('a home-directory image still embeds as a data: URI under --no-abs (R1)',
        hs.html.indexOf('data:image/png;base64,') !== -1);
  check('--no-abs does not turn a readable home-directory image into "image unavailable" (R1)',
        dataIsland(hs.html).indexOf('image unavailable') === -1);
  check('the home-directory path is gone from the --no-abs page',
        hs.html.indexOf(fakeHome) === -1);

  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Item 5: the artifact index is keyed to the repository, not the cwd
// ---------------------------------------------------------------------------
function indexTests() {
  console.log('\nrepository-keyed index (issue #155 item 5)');
  const root = tmpdir('idx');
  const main = path.join(root, 'main');
  fs.mkdirSync(main);

  function git(cwd, args) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  }

  try {
    git(main, ['init', '-q']);
    git(main, ['config', 'user.email', 't@example.com']);
    git(main, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(main, 'README.md'), 'x\n');
    git(main, ['add', '.']);
    git(main, ['commit', '-qm', 'init']);

    // Write a record from the MAIN copy.
    const mainOut = execFileSync('node',
      [SCRIPT, '--index-add', '--type', 'plan', '--name', 'probe',
       '--local', 'p.html', '--url', 'https://example.com/probe'],
      { cwd: main, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    check('main copy writes into its own repo root',
          mainOut === path.join(main, 'artifacts/html/index.jsonl'), mainOut);

    // A worktree of that same repo must share the index.
    const wt = path.join(root, 'wt');
    git(main, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);

    const wtOut = execFileSync('node',
      [SCRIPT, '--index-add', '--type', 'plan', '--name', 'probe2',
       '--local', 'q.html', '--url', 'https://example.com/probe2'],
      { cwd: wt, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    check('a worktree writes into the MAIN repo index, not its own',
          wtOut === path.join(main, 'artifacts/html/index.jsonl'), wtOut);

    const lookup = execFileSync('node', [SCRIPT, '--index-url', '--name', 'probe'],
      { cwd: wt, encoding: 'utf-8' }).trim();
    check('a worktree finds a record written from the main copy',
          lookup === 'https://example.com/probe', lookup || '(empty)');
    check('the worktree did NOT create its own index',
          !fs.existsSync(path.join(wt, 'artifacts/html/index.jsonl')));

    // A worktree's own artifact lives under the WORKTREE, not the main copy,
    // and the render prints that absolute path. Refusing it as "outside the
    // repo" was the first design flaw the holistic-pass review caught: the
    // row landed in the shared index and the mirror stayed unstamped.
    const wtFile = path.join(wt, 'plans', 'PLAN-wt.html');
    fs.mkdirSync(path.dirname(wtFile), { recursive: true });
    fs.writeFileSync(wtFile, '<!doctype html>\n<title>wt</title>\n');
    const wtStamp = spawnSync('node',
      [SCRIPT, '--index-add', '--type', 'plan', '--name', 'PLAN-wt',
       '--local', wtFile, '--url', 'https://example.com/wt'],
      { cwd: wt, encoding: 'utf-8' });
    check('a worktree can stamp its own artifact by absolute path',
          wtStamp.status === 0 && fs.readFileSync(wtFile, 'utf-8').split('\n')[0] === '<!-- hosted: https://example.com/wt -->',
          (wtStamp.stderr || '').trim() || fs.readFileSync(wtFile, 'utf-8').split('\n')[0]);
    const wtRel = spawnSync('node',
      [SCRIPT, '--index-add', '--type', 'plan', '--name', 'PLAN-wt',
       '--local', 'plans/PLAN-wt.html', '--url', 'https://example.com/wt2'],
      { cwd: wt, encoding: 'utf-8' });
    check('a relative --local from a worktree resolves to the worktree file',
          wtRel.status === 0 && fs.readFileSync(wtFile, 'utf-8').split('\n')[0] === '<!-- hosted: https://example.com/wt2 -->',
          (wtRel.stderr || '').trim());
    // Strip the stamp before syncing. The previous form of this check asserted
    // a stamp the --index-add just above had already written, so a sync that
    // did nothing at all still passed it (holistic-pass review, R7). The
    // control proves the stamp is really gone; the sync must bring it back.
    fs.writeFileSync(wtFile, '<!doctype html>\n<title>wt</title>\n', 'utf-8');
    check('control: the worktree stamp was stripped before sync',
          fs.readFileSync(wtFile, 'utf-8').split('\n')[0] === '<!doctype html>');
    const wtSync = spawnSync('node', [SCRIPT, '--index-sync'], { cwd: wt, encoding: 'utf-8' });
    check('--index-sync from a worktree re-stamps the worktree file with the newest url',
          wtSync.status === 0 && fs.readFileSync(wtFile, 'utf-8').split('\n')[0] === '<!-- hosted: https://example.com/wt2 -->',
          (wtSync.stdout || '').trim() + ' ' + (wtSync.stderr || '').trim());
    const outside = spawnSync('node',
      [SCRIPT, '--index-add', '--type', 'plan', '--name', 'PLAN-out',
       '--local', path.join(root, 'elsewhere.html'), '--url', 'https://example.com/out'],
      { cwd: wt, encoding: 'utf-8' });
    check('a path outside both roots is still refused from a worktree',
          outside.status !== 0 && /inside the repository/.test(outside.stderr || ''), (outside.stderr || '').trim());

    git(main, ['worktree', 'remove', '--force', wt]);
  } catch (e) {
    check('index test set up a git repo and worktree', false, e.message);
  }

  // Outside a repo, the fallback must still work rather than throwing.
  const bare = path.join(root, 'norepo');
  fs.mkdirSync(bare);
  try {
    const out = execFileSync('node',
      [SCRIPT, '--index-add', '--type', 'plan', '--name', 'n',
       '--local', 'n.html', '--url', 'https://example.com/n'],
      { cwd: bare, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'],
        env: Object.assign({}, process.env, { GIT_CEILING_DIRECTORIES: root }) }).trim();
    // No `|| out.length > 0` escape hatch: --index-add always prints a non-empty
    // path on success, so that disjunct was unconditionally true and the named
    // behavior was never asserted (issue #155 review, R22).
    check('outside a repo it falls back to the working directory rather than failing',
          out === path.join(bare, 'artifacts/html/index.jsonl'), out);
  } catch (e) {
    check('outside a repo it does not throw', false, e.message);
  }

  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Hosted stamp and --index-sync (holistic pass, plan Step 3)
//
// Every case runs inside its own temp git repo: --local is resolved against
// the repo root the index is keyed to, and the stamp is WRITTEN to that file,
// so a case that ran from this repo would rewrite a real mirror.
// ---------------------------------------------------------------------------
// Tolerates a trailing CR so a count over a CRLF-saved mirror sees its stamp,
// which is what the duplicate-stamp check below needs to measure (R15).
const STAMP_LINE = /^<!-- hosted: \S+ -->\r?$/;

function stampTests() {
  console.log('\nhosted stamp and --index-sync (holistic pass, Step 3)');
  const root = tmpdir('stamp');
  const main = path.join(root, 'main');
  fs.mkdirSync(main);
  const INDEX = path.join(main, 'artifacts/html/index.jsonl');

  function git(args) {
    return execFileSync('git', args, { cwd: main, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  }
  // Status, stdout and stderr together: the warnings under test go to stderr
  // on a SUCCESSFUL run, which execFileSync does not hand back.
  function run(args) {
    const r = spawnSync('node', [SCRIPT].concat(args), { cwd: main, encoding: 'utf-8' });
    return { status: r.status, out: r.stdout || '', err: r.stderr || '' };
  }
  function lines(file) { return fs.readFileSync(file, 'utf-8').split('\n'); }
  function stampCount(file) { return lines(file).filter(function (l) { return STAMP_LINE.test(l); }).length; }
  function rowCount() {
    return fs.existsSync(INDEX) ? fs.readFileSync(INDEX, 'utf-8').split('\n').filter(Boolean).length : 0;
  }
  function addArgs(name, local, url) {
    const a = ['--index-add', '--type', 'plan', '--name', name, '--url', url];
    return local ? a.concat(['--local', local]) : a;
  }

  try {
    git(['init', '-q']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(main, 'README.md'), 'x\n');
    git(['add', '.']);
    git(['commit', '-qm', 'init']);

    // No index yet: sync has nothing to do and must say so rather than fail.
    const s0 = run(['--index-sync']);
    check('--index-sync with no index exits 0 and reports zero counts',
          s0.status === 0 && s0.out.trim() === 'index-sync: 0 stamped, 0 missing', s0.out.trim() || s0.err.trim());

    // A real plan render, so the stamp lands on a real mirror and the <title>
    // check below measures the real shell, not a stub.
    const dataPath = path.join(root, 'plan.json');
    fs.writeFileSync(dataPath, JSON.stringify({
      title: 'Stamp Plan', tldr: 'x', steps: [{ name: 's1', subtasks: ['a'] }]
    }), 'utf-8');
    const planPath = execFileSync('node',
      [SCRIPT, '--shell', 'plan', '--name', 'PLAN-stamp', '--out-dir', 'plans', '--stable', '--data', dataPath],
      { cwd: main, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const original = fs.readFileSync(planPath, 'utf-8');
    check('control: the rendered plan starts with the doctype and carries no stamp',
          original.split('\n')[0] === '<!doctype html>' && stampCount(planPath) === 0);

    // (a) first publish: one stamp on line 1, doctype on line 2.
    const a = run(addArgs('PLAN-stamp', 'plans/PLAN-stamp.html', 'https://example.com/one'));
    check('--index-add exits 0 with an existing --local', a.status === 0, a.err.trim());
    const la = lines(planPath);
    check('--index-add puts the stamp on line 1',
          la[0] === '<!-- hosted: https://example.com/one -->', la[0]);
    check('--index-add keeps the doctype on line 2', la[1] === '<!doctype html>', la[1]);
    check('--index-add writes exactly one stamp line', stampCount(planPath) === 1, 'found ' + stampCount(planPath));

    // (b) re-publish under a new URL: the stamp is REPLACED, never doubled.
    const b = run(addArgs('PLAN-stamp', 'plans/PLAN-stamp.html', 'https://example.com/two'));
    check('re-publish exits 0', b.status === 0, b.err.trim());
    const lb = lines(planPath);
    check('re-publish replaces the stamp instead of adding a second',
          stampCount(planPath) === 1, 'found ' + stampCount(planPath));
    check('re-publish carries the NEW url', lb[0] === '<!-- hosted: https://example.com/two -->', lb[0]);
    check('re-publish leaves everything after line 1 byte-identical to the render',
          fs.readFileSync(planPath, 'utf-8').slice(lb[0].length + 1) === original);

    // (c) the hosted publisher reads only the first 8KB for the <title>.
    const html = fs.readFileSync(planPath, 'utf-8');
    const titleEnd = html.indexOf('</title>') + '</title>'.length;
    check('the <title> tag is still within the first 8192 bytes after stamping',
          titleEnd > 8 && Buffer.byteLength(html.slice(0, titleEnd), 'utf-8') <= 8192,
          'title ends at byte ' + Buffer.byteLength(html.slice(0, titleEnd), 'utf-8'));
    check('the title inside that window is the payload title',
          /<title>Stamp Plan<\/title>/.test(html.slice(0, 8192)));

    // (d) a --local that names no file: warn, still record, still exit 0.
    const before = rowCount();
    const d = run(addArgs('gone', 'artifacts/html/gone.html', 'https://example.com/gone'));
    check('a missing --local still exits 0', d.status === 0, d.err.trim());
    check('a missing --local still appends the row', rowCount() === before + 1);
    check('a missing --local warns on stderr',
          d.err.indexOf('index-add: local file not found, row recorded without a stamp: ') !== -1 &&
          d.err.indexOf('gone.html') !== -1, d.err.trim() || '(no stderr)');
    check('a missing --local keeps stdout as the index path', d.out.trim() === INDEX, d.out.trim());

    // (e) a --local that escapes the repo root: refuse, and write nothing.
    const before2 = rowCount();
    const e = run(addArgs('esc', '../escape.html', 'https://example.com/esc'));
    check('a relative --local outside the repo root is rejected', e.status !== 0);
    check('the rejection says why', e.err.indexOf('inside the repository') !== -1, e.err.trim());
    check('a rejected --local appends nothing', rowCount() === before2, 'rows ' + rowCount() + ' vs ' + before2);
    const e2 = run(addArgs('esc', path.join(root, 'escape.html'), 'https://example.com/esc'));
    check('an absolute --local outside the repo root is rejected too', e2.status !== 0 && rowCount() === before2);
    const e3 = run(addArgs('nolocal', '', 'https://example.com/nolocal'));
    check('--local stays optional', e3.status === 0 && rowCount() === before2 + 1, e3.err.trim());

    // (f) two rows share a name; the lookup must return the later one.
    const f = run(['--index-url', '--name', 'PLAN-stamp']);
    check('--index-url returns the newest of two rows sharing a name',
          f.out.trim() === 'https://example.com/two', f.out.trim() || '(empty)');

    // Two TIMESTAMPED runs under one shared name, each with its own mirror and
    // its own page - the shape every review and document row has. Sync must
    // give each mirror its own URL; "newest per name" would hand the older
    // mirror the newer run's page.
    const reviewData = path.join(root, 'review.json');
    fs.writeFileSync(reviewData, JSON.stringify({ title: 'Review', findings: [] }), 'utf-8');
    function renderReview() {
      return execFileSync('node', [SCRIPT, '--shell', 'review', '--name', 'review-orchestrator', '--data', reviewData],
        { cwd: main, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    }
    const rev1 = renderReview();
    const rev2 = renderReview(); // same second: the -2 guard names it, so the two never collide
    check('control: two timestamped renders under one name are two files', rev1 !== rev2, rev1 + ' vs ' + rev2);
    run(['--index-add', '--type', 'review', '--name', 'review-orchestrator', '--local', rev1, '--url', 'https://example.com/rev1']);
    run(['--index-add', '--type', 'review', '--name', 'review-orchestrator', '--local', rev2, '--url', 'https://example.com/rev2']);
    check('control: --index-add gave each timestamped mirror its own url',
          lines(rev1)[0] === '<!-- hosted: https://example.com/rev1 -->' && lines(rev2)[0] === '<!-- hosted: https://example.com/rev2 -->');

    // (g) sync: a stamp that was stripped (a re-render, or a hand edit) comes
    // back from the index, and the missing mirror is counted, not fatal.
    fs.writeFileSync(planPath, original, 'utf-8');
    fs.writeFileSync(rev1, lines(rev1).slice(1).join('\n'), 'utf-8');
    check('control: the stamps were removed before sync', stampCount(planPath) === 0 && stampCount(rev1) === 0);
    const g = run(['--index-sync']);
    check('--index-sync exits 0 with a missing mirror in the index', g.status === 0, g.err.trim());
    check('--index-sync re-stamps the file from the index',
          lines(planPath)[0] === '<!-- hosted: https://example.com/two -->', lines(planPath)[0]);
    check('--index-sync writes exactly one stamp line', stampCount(planPath) === 1);
    check('--index-sync gives each timestamped mirror ITS OWN url, not the newest under that name',
          lines(rev1)[0] === '<!-- hosted: https://example.com/rev1 -->' && lines(rev2)[0] === '<!-- hosted: https://example.com/rev2 -->',
          lines(rev1)[0] + ' | ' + lines(rev2)[0]);
    check('--index-sync reports the counts', g.out.trim() === 'index-sync: 3 stamped, 1 missing', g.out.trim());
    check('--index-sync lists the missing path on stderr',
          g.err.indexOf('index-sync: local file not found: ') !== -1 && g.err.indexOf('gone.html') !== -1,
          g.err.trim() || '(no stderr)');
    const snap = fs.readFileSync(planPath, 'utf-8');
    const g2 = run(['--index-sync']);
    check('--index-sync is idempotent',
          fs.readFileSync(planPath, 'utf-8') === snap && g2.out.trim() === 'index-sync: 3 stamped, 1 missing');

    // (h) the index modes take no render arguments, and only one runs at a time.
    const h = run(['--index-sync', '--stable']);
    check('--index-sync rejects a render flag', h.status !== 0);
    check('--index-sync rejection names the flag', h.err.indexOf('--stable') !== -1, h.err.trim());
    const hx = run(['--index-sync', '--index-add', '--name', 'x', '--url', 'https://example.com/x']);
    check('--index-sync and --index-add are mutually exclusive',
          hx.status !== 0 && hx.err.indexOf('mutually exclusive') !== -1, hx.err.trim());
  } catch (err) {
    check('stamp test set up a git repo and rendered a plan', false, err.message);
  }

  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Containment, stamp targets, and stamp parsing (holistic-pass review:
// R11, R12, R14, R15, R16, R17, R18, R19)
//
// Own temp repo once more: every case here either tries to make a stamp land
// OUTSIDE the repo or hands the stamper a file it must refuse, so a case that
// escaped from this repo would rewrite something real.
// ---------------------------------------------------------------------------
function hardeningTests() {
  console.log('\ncontainment and stamp hardening (holistic-pass review)');
  const root = tmpdir('harden');
  const main = path.join(root, 'main');
  fs.mkdirSync(path.join(main, 'plans'), { recursive: true });
  const INDEX = path.join(main, 'artifacts/html/index.jsonl');
  const DOC = '<!doctype html>\n<title>h</title>\n';

  function git(args) {
    return execFileSync('git', args, { cwd: main, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  }
  // `env` is merged over the real environment: the win32 cases below set the
  // platform hook, and every other case must see it unset.
  function run(args, env) {
    const r = spawnSync('node', [SCRIPT].concat(args),
      { cwd: main, encoding: 'utf-8', env: Object.assign({}, process.env, env || {}) });
    return { status: r.status, out: r.stdout || '', err: r.stderr || '' };
  }
  function add(name, local, url, env) {
    return run(['--index-add', '--type', 'plan', '--name', name, '--local', local, '--url', url], env);
  }
  function lines(file) { return fs.readFileSync(file, 'utf-8').split('\n'); }
  function stampCount(file) { return lines(file).filter(function (l) { return STAMP_LINE.test(l); }).length; }
  function rowCount() {
    return fs.existsSync(INDEX) ? fs.readFileSync(INDEX, 'utf-8').split('\n').filter(Boolean).length : 0;
  }
  // A row written by hand, the way --index-sync's header says the index can
  // be appended to. Bypasses every --index-add check on purpose: sync has to
  // hold its own line against whatever the index contains.
  function appendRow(local, url) {
    fs.mkdirSync(path.dirname(INDEX), { recursive: true });
    fs.appendFileSync(INDEX, JSON.stringify({
      at: new Date().toISOString(), type: 'plan', name: 'hand', local: local, url: url
    }) + '\n', 'utf-8');
  }
  // path.join would collapse the "." and ".." segments these cases depend on,
  // so the spellings are built by plain concatenation.
  const plansDir = path.join(main, 'plans');
  const dotted = function (file) { return plansDir + path.sep + '.' + path.sep + file; };

  try {
    git(['init', '-q']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(main, 'README.md'), 'x\n');
    git(['add', '.']);
    git(['commit', '-qm', 'init']);

    // (a) R11: an absolute row whose path carries ".." after the repo-root
    // prefix passed the old string-prefix test and stamped a file outside
    // the repository.
    const outside = path.join(root, 'outside.html');
    fs.writeFileSync(outside, DOC, 'utf-8');
    appendRow(plansDir + path.sep + '..' + path.sep + '..' + path.sep + 'outside.html', 'https://example.com/dotdot');
    const s1 = run(['--index-sync']);
    check('--index-sync skips an absolute row with ".." after the repo root',
          s1.status === 0 && s1.err.indexOf('resolves outside the repository') !== -1, s1.err.trim() || s1.out.trim());
    check('the file that ".." pointed at outside the repo is untouched',
          fs.readFileSync(outside, 'utf-8') === DOC, lines(outside)[0]);

    // (b) R17: a symlink inside plans/ that resolves to a file outside.
    const target = path.join(root, 'target.html');
    fs.writeFileSync(target, DOC, 'utf-8');
    const link = path.join(plansDir, 'link.html');
    let linked = false;
    try { fs.symlinkSync(target, link); linked = true; }
    catch (err) { check('symlink fixture could be created', false, err.message); }
    if (linked) {
      const beforeLink = rowCount();
      const l = add('link', 'plans/link.html', 'https://example.com/link');
      check('--index-add refuses a symlink that resolves outside the repository',
            l.status !== 0 && /inside the repository/.test(l.err), l.err.trim() || '(exit ' + l.status + ')');
      check('the refused symlink appends no row', rowCount() === beforeLink);
      check('the symlink target outside the repo is untouched by --index-add',
            fs.readFileSync(target, 'utf-8') === DOC, lines(target)[0]);
      appendRow('plans/link.html', 'https://example.com/link-hand');
      const s2 = run(['--index-sync']);
      check('--index-sync skips a symlink row that resolves outside the repository',
            s2.status === 0 && /resolves outside the repository: .*link\.html/.test(s2.err), s2.err.trim());
      check('the symlink target outside the repo is untouched by --index-sync',
            fs.readFileSync(target, 'utf-8') === DOC, lines(target)[0]);
    }

    // (c) R11: two spellings of one file must be one byFile key. The dotted
    // spelling is the OLDEST and the NEWEST row with the plain one between,
    // so two keys would stamp the newest url first and the middle one last.
    const twin = path.join(plansDir, 'twin.html');
    fs.writeFileSync(twin, DOC, 'utf-8');
    appendRow(dotted('twin.html'), 'https://example.com/twin-a');
    appendRow(twin, 'https://example.com/twin-b');
    appendRow(dotted('twin.html'), 'https://example.com/twin-c');
    const s3 = run(['--index-sync']);
    check('two spellings of one file collapse to one byFile key (newest row wins)',
          s3.status === 0 && lines(twin)[0] === '<!-- hosted: https://example.com/twin-c -->', lines(twin)[0]);
    check('--index-sync counts one file for the two spellings and reports the skips',
          s3.out.trim() === 'index-sync: 1 stamped, 0 missing, 2 skipped', s3.out.trim());

    // (d) R14 / R18: only an HTML mirror may be stamped.
    const md = path.join(plansDir, 'PLAN-x.md');
    fs.writeFileSync(md, '# Plan\n', 'utf-8');
    const beforeMd = rowCount();
    const m = add('PLAN-x', 'plans/PLAN-x.md', 'https://example.com/md');
    check('--index-add refuses a --local that is not an .html mirror',
          m.status !== 0 && m.err.indexOf('must name an .html mirror') !== -1, m.err.trim() || '(exit ' + m.status + ')');
    check('a refused .md --local appends no row', rowCount() === beforeMd);
    check('the .md file is untouched by --index-add', fs.readFileSync(md, 'utf-8') === '# Plan\n', lines(md)[0]);
    appendRow('plans/PLAN-x.md', 'https://example.com/md-hand');
    const s4 = run(['--index-sync']);
    check('--index-sync skips a hand-written row that names a non-html file',
          s4.status === 0 && /skipped, not an \.html mirror: .*PLAN-x\.md/.test(s4.err), s4.err.trim());
    check('the .md file is untouched by --index-sync', fs.readFileSync(md, 'utf-8') === '# Plan\n', lines(md)[0]);
    check('--index-sync counts the non-html row as skipped',
          s4.out.trim() === 'index-sync: 1 stamped, 0 missing, 3 skipped', s4.out.trim());
    const htm = path.join(plansDir, 'p.htm');
    fs.writeFileSync(htm, DOC, 'utf-8');
    const h = add('htm', 'plans/p.htm', 'https://example.com/htm');
    check('control: .htm is accepted as an HTML mirror', h.status === 0 && stampCount(htm) === 1, h.err.trim());

    // (e) R12: the url guard is an allowlist. "--!>" closes an HTML comment
    // just as "-->" does, and the old denylist let it through.
    ['https://example.com/x--!>', 'https://example.com/<x', 'http://example.com/x'].forEach(function (bad) {
      const beforeUrl = rowCount();
      const u = add('bad-url', 'plans/twin.html', bad);
      check('--url is refused: ' + bad, u.status !== 0 && rowCount() === beforeUrl, u.err.trim() || '(exit ' + u.status + ')');
    });
    check('a refused --url never reaches the mirror',
          lines(twin)[0] === '<!-- hosted: https://example.com/twin-c -->', lines(twin)[0]);
    appendRow(twin, 'https://example.com/x--!>');
    const s5 = run(['--index-sync']);
    check('--index-sync ignores a hand-written row whose url could close the comment',
          s5.status === 0 && lines(twin)[0] === '<!-- hosted: https://example.com/twin-c -->', lines(twin)[0]);

    // (f) R15: a mirror re-saved with CRLF ends its stamp line in "\r".
    const crlf = path.join(plansDir, 'crlf.html');
    fs.writeFileSync(crlf, '<!-- hosted: https://example.com/crlf-old -->\r\n<!doctype html>\r\n<title>c</title>\r\n', 'utf-8');
    const c = add('crlf', 'plans/crlf.html', 'https://example.com/crlf-new');
    const crlfText = fs.readFileSync(crlf, 'utf-8');
    check('a CRLF-terminated stamp is replaced, not duplicated',
          c.status === 0 && stampCount(crlf) === 1, 'found ' + stampCount(crlf));
    check('the replaced CRLF stamp carries the new url',
          /^<!-- hosted: https:\/\/example\.com\/crlf-new -->\r?\n/.test(crlfText), JSON.stringify(crlfText.split('\n')[0]));
    check('everything after the replaced CRLF stamp is byte-identical',
          crlfText.slice(crlfText.indexOf('\n')) === '\n<!doctype html>\r\n<title>c</title>\r\n', JSON.stringify(crlfText));

    // (g) R19: a UTF-8 BOM must not be pushed to line 2, in front of the doctype.
    const bom = path.join(plansDir, 'bom.html');
    fs.writeFileSync(bom, '\uFEFF<!doctype html>\n<title>b</title>\n', 'utf-8');
    const bb = add('bom', 'plans/bom.html', 'https://example.com/bom');
    const bomText = fs.readFileSync(bom, 'utf-8');
    check('a BOM file ends up with the stamp at byte 0 and no U+FEFF before the doctype',
          bb.status === 0 && bomText.indexOf('<!-- hosted: https://example.com/bom -->') === 0 &&
          bomText.slice(0, bomText.indexOf('<!doctype')).indexOf('\uFEFF') === -1,
          JSON.stringify(bomText.slice(0, 60)));
    check('the BOM is dropped, not moved', bomText.indexOf('\uFEFF') === -1 && bomText.indexOf('<!doctype html>') !== -1);

    // (h) R16: on win32 the cwd and git's canonical path can differ only in
    // case. RENDER_HTML_PLATFORM=win32 is the script's hook for exercising
    // that branch from here; the flipped path exists only case-insensitively.
    const WIN = { RENDER_HTML_PLATFORM: 'win32' };
    const flipped = main.replace(/[a-z]/i, function (ch) {
      return ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase();
    });
    check('control: the case-flipped root really differs from the root', flipped !== main, flipped);
    const winLocal = path.join(flipped, 'plans', 'win.html');
    if (process.platform !== 'win32') {
      const beforeWin = rowCount();
      const w0 = add('win', winLocal, 'https://example.com/win');
      check('control: a case-flipped root is outside the repo on posix',
            w0.status !== 0 && rowCount() === beforeWin, w0.err.trim());
    }
    const beforeW1 = rowCount();
    const w1 = add('win', winLocal, 'https://example.com/win', WIN);
    check('under win32 a case-flipped root still counts as inside the repo',
          w1.status === 0 && rowCount() === beforeW1 + 1, w1.err.trim() || '(exit ' + w1.status + ')');
    const winFile = path.join(plansDir, 'win.html');
    fs.writeFileSync(winFile, DOC, 'utf-8');
    appendRow(path.join(plansDir, 'WIN.html'), 'https://example.com/win-upper');
    appendRow(winFile, 'https://example.com/win-lower');
    const s6 = run(['--index-sync']);
    check('control: on posix the upper-case spelling is a second, missing file',
          / 1 missing/.test(s6.out), s6.out.trim());
    const s7 = run(['--index-sync'], WIN);
    check('under win32 the byFile key folds case, so the two spellings are one file',
          s7.status === 0 && / 0 missing/.test(s7.out), s7.out.trim());
    check('under win32 the newest row for the folded key wins',
          lines(winFile)[0] === '<!-- hosted: https://example.com/win-lower -->', lines(winFile)[0]);
  } catch (err) {
    check('hardening test set up a git repo', false, err.message);
  }

  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Color scheme, tint tokens, and measured contrast (holistic review: R28,
// R30, R31)
//
// Every case reads a RENDERED page, because tokens.css only reaches a shell
// through render-html.js. Contrast is measured with the WCAG relative-
// luminance formula against the token values the page actually carries, and
// the text/background pairing under test is read out of the shell's own rule
// rather than assumed, so a tone change that pushes a state under AA fails
// here instead of in a reader's browser. The audit veto case composites the
// card's opacity over the page ground first, the way a browser paints it:
// that is what turned a 7:1 pairing into the 4.06:1 the finding measured.
// ---------------------------------------------------------------------------
function themeContrastTests() {
  console.log('\ncolor scheme, tint tokens, and contrast (holistic review: R28, R30, R31)');
  const dir = tmpdir('theme');
  const SHELLS = ['review', 'debate', 'document', 'explore', 'audit', 'plan', 'docview'];
  const SOFT = ['--accent-soft', '--positive-soft', '--warn-soft', '--block-soft'];

  // Render one shell from the minimal payload every shell accepts.
  function renderShell(shell) {
    const dataPath = path.join(dir, shell + '.json');
    fs.writeFileSync(dataPath, JSON.stringify({ title: 'Theme ' + shell }), 'utf-8');
    const out = execFileSync('node',
      [SCRIPT, '--shell', shell, '--name', 'theme-' + shell, '--out-dir', dir, '--stable', '--data', dataPath],
      { encoding: 'utf-8', cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return fs.readFileSync(out, 'utf-8');
  }
  // Body of the first CSS rule with exactly this selector, comments stripped.
  // The selector must be followed by "{" directly, so ".chip" does not match
  // ".chip.on" or ".chips", and it must start a selector, so ":root" does not
  // match inside ":root[data-theme=...]".
  function ruleBody(css, selector) {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp('(?:^|[\\s}])' + esc + '\\{([^}]*)\\}').exec(css);
    return m ? m[1].replace(/\/\*[\s\S]*?\*\//g, '') : null;
  }
  // { '--bg': '#ffffff', ... } from a rule body.
  function tokens(body) {
    const out = {};
    (body || '').replace(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g, function (_, k, v) { out[k] = v; });
    return out;
  }
  // The declared value of one property in a rule body, or null when absent.
  function prop(body, name) {
    const m = new RegExp('(?:^|;)\\s*' + name + '\\s*:\\s*([^;]+)').exec(body || '');
    return m ? m[1].trim() : null;
  }
  function tokenName(value) {
    const m = /var\((--[\w-]+)\)/.exec(value || '');
    return m ? m[1] : null;
  }

  // WCAG 2.x: relative luminance per sRGB channel, ratio (L1 + .05) / (L2 + .05).
  function rgb(hex) {
    let h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    return [0, 2, 4].map(function (i) { return parseInt(h.slice(i, i + 2), 16); });
  }
  function lum(hex) {
    const c = rgb(hex).map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) {
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  // `hex` painted at `alpha` over `ground`, per channel.
  function over(hex, alpha, ground) {
    const f = rgb(hex), g = rgb(ground);
    return '#' + f.map(function (v, i) {
      return ('0' + Math.round(alpha * v + (1 - alpha) * g[i]).toString(16)).slice(-2);
    }).join('');
  }
  function palettes(page) {
    return {
      light: tokens(ruleBody(page, ':root')),
      darkMedia: tokens(ruleBody(page, ':root:not([data-theme="light"])')),
      darkAttr: tokens(ruleBody(page, ':root[data-theme="dark"]'))
    };
  }

  const pages = {};
  SHELLS.forEach(function (s) { pages[s] = renderShell(s); });
  const pal = palettes(pages.review);
  check('control: the light palette parsed out of the rendered page',
        pal.light['--bg'] === '#ffffff' && pal.light['--text-muted'] === '#52525b', JSON.stringify(pal.light));
  check('control: both dark blocks parsed out of the rendered page',
        pal.darkMedia['--bg'] === '#18181b' && pal.darkAttr['--bg'] === '#18181b');

  // R28: color-scheme, so the parts the browser draws itself (scrollbars,
  // form controls) follow the palette instead of staying light in dark mode.
  SHELLS.forEach(function (s) {
    const p = pages[s];
    check(s + '-shell declares color-scheme: light dark on bare :root (R28)',
          /color-scheme\s*:\s*light dark\s*(;|$)/.test(ruleBody(p, ':root') || ''));
    check(s + '-shell declares color-scheme: dark in both dark blocks (R28)',
          /color-scheme\s*:\s*dark\s*(;|$)/.test(ruleBody(p, ':root:not([data-theme="light"])') || '') &&
          /color-scheme\s*:\s*dark\s*(;|$)/.test(ruleBody(p, ':root[data-theme="dark"]') || ''));
    check(s + '-shell pins color-scheme: light under an explicit light choice (R28)',
          /color-scheme\s*:\s*light\s*(;|$)/.test(ruleBody(p, ':root[data-theme="light"]') || ''));
  });

  // R30: the tint tokens exist in every rendered shell, in all three blocks.
  SHELLS.forEach(function (s) {
    const q = palettes(pages[s]);
    const missing = SOFT.filter(function (t) { return !(q.light[t] && q.darkMedia[t] && q.darkAttr[t]); });
    check(s + '-shell carries every tint token in the light palette and both dark blocks (R30)',
          missing.length === 0, 'missing ' + missing.join(' '));
  });
  check('the two dark blocks agree on every tint token',
        SOFT.every(function (t) { return pal.darkMedia[t] === pal.darkAttr[t]; }));
  check('a tint is a tint: no tint token repeats --bg-muted in either palette',
        SOFT.every(function (t) {
          return pal.light[t] && pal.darkAttr[t] &&
                 pal.light[t] !== pal.light['--bg-muted'] && pal.darkAttr[t] !== pal.darkAttr['--bg-muted'];
        }));

  // The exact regression R30 named: .chip.on had become .chip plus a text color.
  const chip = ruleBody(pages.review, '.chip'), chipOn = ruleBody(pages.review, '.chip.on');
  check('control: review-shell has both the .chip and .chip.on rules', !!chip && !!chipOn);
  check('review .chip.on background differs from .chip (R30)',
        !!chip && !!chipOn && prop(chipOn, 'background') !== null &&
        prop(chip, 'background') !== prop(chipOn, 'background'),
        prop(chip, 'background') + ' vs ' + prop(chipOn, 'background'));

  // Every text-on-tint state, measured from the rule the shell ships. The
  // background must be one of the tint tokens (a state drawn on --bg-muted is
  // the flattening R30 reported, however readable) and the pairing must clear
  // AA in both palettes.
  const PAIRS = [
    ['review', '.chip.on'], ['audit', '.tag--signal'], ['audit', '.tag--veto'],
    ['document', '.tag-new'], ['document', '.tag-mod'], ['document', '.tag-del'],
    ['document', 'h1 .pill'], ['explore', '.option .pick-badge']
  ];
  PAIRS.forEach(function (pair) {
    const body = ruleBody(pages[pair[0]], pair[1]);
    const fg = tokenName(prop(body, 'color')), bg = tokenName(prop(body, 'background'));
    [['light', pal.light], ['dark', pal.darkAttr]].forEach(function (p) {
      const t = p[1];
      const ok = !!(fg && bg && SOFT.indexOf(bg) !== -1 && t[fg] && t[bg]);
      const r = ok ? contrast(t[fg], t[bg]) : 0;
      check(pair[0] + ' ' + pair[1] + ' is a tint and its text clears AA 4.5:1 in ' + p[0] + ' (R30): ' + r.toFixed(2),
            ok && r >= 4.5, fg + ' on ' + bg + (ok ? '' : ' (not a tint token, or undefined)'));
    });
  });

  // R31: the vetoed audit card. The reason text is read from its own rule and
  // the card's opacity, when it has one, is composited over --bg first.
  const veto = ruleBody(pages.audit, '.cand--veto');
  const reason = ruleBody(pages.audit, '.cand--veto .cand-reason');
  check('control: audit-shell has the .cand--veto and .cand--veto .cand-reason rules', !!veto && !!reason);
  const alpha = prop(veto, 'opacity') === null ? 1 : parseFloat(prop(veto, 'opacity'));
  const vetoBg = tokenName(prop(veto, 'background')), vetoFg = tokenName(prop(reason, 'color'));
  [['light', pal.light], ['dark', pal.darkAttr]].forEach(function (p) {
    const t = p[1];
    const ok = !!(vetoFg && vetoBg && t[vetoFg] && t[vetoBg] && t['--bg']);
    const r = ok ? contrast(over(t[vetoFg], alpha, t['--bg']), over(t[vetoBg], alpha, t['--bg'])) : 0;
    check('audit vetoed-card reason text clears AA 4.5:1 in ' + p[0] + ' as painted (R31): ' + r.toFixed(2),
          ok && r >= 4.5, vetoFg + ' on ' + vetoBg + ' at opacity ' + alpha);
  });
  check('the vetoed card no longer fades its text with opacity (R31)',
        prop(veto, 'opacity') === null, 'opacity ' + prop(veto, 'opacity'));

  fs.rmSync(dir, { recursive: true, force: true });
}

// Structural checks over every shell (issue #159). A malformed header comment
// in a shell - a nested opener, a stray closer, an unclosed comment - is
// invisible in the source (it reads as a comment), invisible to the helper's
// placeholder checks, and invisible to every test that greps the file: it only
// shows on the rendered page, where the rest of the header lands above the
// title as visible text. v6.1.0 shipped exactly that in plan-shell.html.
//
// Two rules shape this block (review of #159, R1 and R4). The guard under test
// is the helper's own, never a copy of it: every shell is rendered THROUGH the
// helper, so a tightened guard is exercised for all seven and cannot drift
// from a duplicate here. And the rendered-page assertion reads the whole
// document the way a browser does, anchored on nothing: the leak lands in
// <head>, before any <body> tag, and the shells build their <h1> in JS, so a
// window "between <body> and <h1>" only ever matched by coincidence.
function shellStructureTests() {
  console.log('\nshell structure (issue #159)');
  const shellsDir = path.join(REPO, '.claude/skills/shared/shells');
  const shells = fs.readdirSync(shellsDir).filter(function (f) { return /-shell\.html$/.test(f); }).sort();
  check('all seven shells are present', shells.length === 7, shells.join(', '));

  const dir = tmpdir('shell');
  const dataPath = path.join(dir, 'probe.json');
  fs.writeFileSync(dataPath, JSON.stringify({ title: 'Structure probe', steps: [{ name: 'One' }] }));

  // What a browser would paint from the static document: strip comments the
  // way the parser does, then every element the shells keep non-visible
  // content in, then all tags. A rendered shell draws its entire page from
  // the data island in JS, so what is left must be whitespace - for the whole
  // document, not a window. (Every shell was probed to confirm the empty
  // baseline before this became an assertion.)
  function staticVisibleText(html) {
    return html.replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<title[\s\S]*?<\/title>/g, '')
      .replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<style[\s\S]*?<\/style>/g, '')
      .replace(/<noscript[\s\S]*?<\/noscript>/g, '')
      .replace(/<[^>]+>/g, '')
      .trim();
  }
  function renderShell(script, shellName, name) {
    return spawnSync('node', [script, '--shell', shellName, '--name', name,
                              '--out-dir', dir, '--stable', '--data', dataPath],
                     { encoding: 'utf-8', cwd: REPO });
  }

  shells.forEach(function (shell) {
    const src = fs.readFileSync(path.join(shellsDir, shell), 'utf-8');
    check(shell + ' carries /*__TOKENS__*/ exactly once',
          src.split('/*__TOKENS__*/').length - 1 === 1);
    check(shell + ' carries __RENDER_DATA__ exactly once',
          src.split('__RENDER_DATA__').length - 1 === 1);
    check(shell + ' carries the render-data island', /id="render-data"/.test(src));
    check(shell + ' documents its schema in the header (sentinel control)', /SCHEMA/.test(src));

    // The real guard: the helper refuses a malformed comment, so a clean exit
    // here IS the per-shell comment check.
    const name = shell.replace(/-shell\.html$/, '');
    const r = renderShell(SCRIPT, name, 'probe-' + name);
    check(shell + ' renders through the helper (comment guard included)', r.status === 0, r.stderr);
    if (r.status !== 0) return;
    const html = fs.readFileSync(r.stdout.trim(), 'utf-8');
    const leaked = staticVisibleText(html);
    check(shell + ' rendered page paints no static text',
          leaked === '', 'leaked: ' + JSON.stringify(leaked.slice(0, 80)));
    check(shell + ' header documentation does not survive comment-stripping',
          !/SCHEMA/.test(html.replace(/<!--[\s\S]*?-->/g, '')));
  });

  // Negative runs: copy the helper and the shells into a temp tree that keeps
  // their relative layout (the helper locates shells from its own __dirname),
  // break plan-shell's header three ways, and the copied helper must refuse
  // each one naming the shell and the line.
  const tree = path.join(dir, 'tree');
  fs.mkdirSync(path.join(tree, '.claude/scripts'), { recursive: true });
  fs.mkdirSync(path.join(tree, '.claude/skills/shared/shells'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(tree, '.claude/scripts/render-html.js'));
  // The renderer requires its key rule from merge-findings.js beside it
  // (issue #211), so a copy of one without the other cannot load.
  fs.copyFileSync(path.join(path.dirname(SCRIPT), 'merge-findings.js'), path.join(tree, '.claude/scripts/merge-findings.js'));
  fs.readdirSync(shellsDir).forEach(function (f) {
    fs.copyFileSync(path.join(shellsDir, f), path.join(tree, '.claude/skills/shared/shells', f));
  });
  const copiedScript = path.join(tree, '.claude/scripts/render-html.js');
  const brokenPath = path.join(tree, '.claude/skills/shared/shells/plan-shell.html');
  const clean = fs.readFileSync(brokenPath, 'utf-8');
  [
    { label: 'nested opener', line: '    <!-- hosted: <url> -->', what: 'opener inside an open comment' },
    { label: 'stray closer',  line: '  flow: render --> publish --> record', what: 'closer with no comment open' },
  ].forEach(function (mutation) {
    const lines = clean.split('\n');
    lines.splice(17, 0, mutation.line);   // becomes line 18, inside the header
    fs.writeFileSync(brokenPath, lines.join('\n'));
    const bad = renderShell(copiedScript, 'plan', 'PLAN-broken');
    check('helper refuses a ' + mutation.label, bad.status === 1, 'exit ' + bad.status);
    check('the ' + mutation.label + ' refusal names the shell and the line',
          bad.stderr.indexOf('plan-shell.html:18') !== -1, bad.stderr.trim());
    check('the ' + mutation.label + ' refusal says which defect it found',
          bad.stderr.indexOf(mutation.what) !== -1, bad.stderr.trim());
    check('no file is written for the ' + mutation.label,
          !fs.existsSync(path.join(dir, 'PLAN-broken.html')));
  });
  // Unclosed: drop the header's own closer.
  fs.writeFileSync(brokenPath, clean.replace(/^-->$/m, '   '));
  const unclosed = renderShell(copiedScript, 'plan', 'PLAN-broken');
  check('helper refuses an unclosed comment', unclosed.status === 1, 'exit ' + unclosed.status);
  check('the unclosed refusal says which defect it found',
        unclosed.stderr.indexOf('never closes') !== -1, unclosed.stderr.trim());

  // #329: the render guides send a writer to a template's header for the tags
  // that survive the page's cleaner, and only the review template listed them.
  // The list is read from the cleaner itself (sanitizeHtml's `keep` table in
  // render-html.js), so a tag added to or dropped from the cleaner fails here
  // until every header that carries the cleaner says the same.
  const renderSrc = fs.readFileSync(path.join(REPO, '.claude/scripts/render-html.js'), 'utf8');
  const keepTable = /function sanitizeHtml\([\s\S]*?var keep = \{([^}]*)\}/.exec(renderSrc);
  const keptTags = keepTable ? (keepTable[1].match(/[A-Za-z]+(?=\s*:)/g) || []).sort() : [];
  const tagWrong = [];
  shells.forEach(function (shell) {
    const text = fs.readFileSync(path.join(shellsDir, shell), 'utf8');
    if (text.indexOf('/*__SANITIZE__*/') === -1) return;
    const header = (/<!--([\s\S]*?)-->/.exec(text) || ['', ''])[1].replace(/\s+/g, ' ');
    const said = /cleaner that keeps (.+?), and turns any other tag into text/.exec(header);
    const named = said ? said[1].replace(/\([^)]*\)/g, ' ').split(/,| and /).map(function (t) { return t.trim(); }).filter(Boolean).sort() : [];
    if (named.join(',') !== keptTags.join(',')) tagWrong.push(shell + ' [' + named.join(',') + ']');
  });
  check('329: every page template names the tags its cleaner keeps',
        keptTags.length >= 9 && tagWrong.length === 0, 'cleaner keeps [' + keptTags.join(',') + ']; wrong: ' + tagWrong.join(' | '));

  fs.rmSync(dir, { recursive: true, force: true });
}

noAbsTests();
relPathWorktreeTest();
shellStructureTests();
imageTests();
indexTests();
stampTests();
// ==========================================================================
// The finding contract, the standing page, and live plan status (issue #161).
// These assert the three things the prompt CANNOT enforce: that caps are
// counted rather than requested, that machine output survives rendering, and
// that the page remembers what the reader already saw.
// ==========================================================================
function findingContractTests() {
  console.log('\nfinding contract, standing page, plan status (issue #161)');
  const dir = tmpdir('contract');

  // Run the renderer and capture BOTH streams. The stderr accounting is the
  // point of several of these cases, and the shared render() helper returns
  // stdout only.
  function run(name, data, extraArgs, shell) {
    const dataPath = path.join(dir, name + '.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    // cwd is the temp dir, not the repo: the helper resolves reports/receipts/
    // against the working copy it runs in, and these tests must never write
    // receipts into the real one (issue #162).
    const r = spawnSync('node', [SCRIPT, '--shell', shell || 'review', '--name', name,
      '--out-dir', dir, '--stable', '--data', dataPath].concat(extraArgs || []),
      { encoding: 'utf-8', cwd: dir });
    const out = (r.stdout || '').trim();
    return { status: r.status, stderr: r.stderr || '', path: out,
             html: out && fs.existsSync(out) ? fs.readFileSync(out, 'utf-8') : '' };
  }
  // dataIsland() returns the raw JSON text; every assertion below wants the object.
  const island = function (html) { return JSON.parse(dataIsland(html)); };
  const finds = function (d) {
    const g = (d.groups || []).filter(function (x) { return !/^audited out$/i.test(x.label || ''); });
    return g.reduce(function (a, x) { return a.concat(x.findings || []); }, []);
  };

  // --- machine output survives rendering ---------------------------------
  // The exact characters that broke the old path: an angle bracket that looks
  // like a tag, and an ampersand. They must arrive verbatim, because the shell
  // renders the receipt through textContent rather than innerHTML.
  const rdir = path.join(dir, 'reports', 'receipts', 't');
  fs.mkdirSync(rdir, { recursive: true });
  const rcpt = path.join(rdir, 'receipt.txt');
  fs.writeFileSync(rcpt, 'TypeError at <anonymous>\nif (a<b) f() && g()\n', 'utf-8');
  const hostile = run('hostile', { title: 'T', groups: [{ label: 'code', findings: [
    { id: 'R1', severity: 'warn', what: 'Should fix. A thing breaks.',
      receipt: { cmd: 'node x.js', stdoutFile: rcpt, exit: 1 } }] }] });
  const hr = finds(island(hostile.html))[0].receipt;
  check('a receipt containing "<" and "&" survives to the page verbatim',
    hr && hr.stdout.join('\n').indexOf('<anonymous>') !== -1 &&
    hr.stdout.join('\n').indexOf('if (a<b) f() && g()') !== -1,
    hr ? JSON.stringify(hr.stdout) : 'no receipt');
  check('the receipt local path never reaches the page',
    hr && hr.stdoutFile === undefined && hostile.html.indexOf(rcpt) === -1);

  // --- fabricated receipts are refused -----------------------------------
  // Every other byte of a payload is model-typed. Output supplied inline has no
  // file behind it, so presenting it as the machine's own words would be a lie
  // the monospace block makes convincing.
  const fake = run('fake', { title: 'T', groups: [{ label: 'code', findings: [
    { id: 'R1', severity: 'warn', what: 'Should fix. A thing breaks.',
      receipt: { cmd: 'echo hi', stdout: ['I INVENTED THIS'], exit: 0 } }] }] });
  check('stdout supplied inline with no file is dropped, not rendered',
    fake.html.indexOf('I INVENTED THIS') === -1 && /supplied stdout inline/.test(fake.stderr));

  // --- a missing receipt file degrades, never fails ----------------------
  const gone = run('gone', { title: 'T', groups: [{ label: 'code', findings: [
    { id: 'R1', severity: 'warn', what: 'Should fix. A thing breaks.',
      receipt: { cmd: 'x', stdoutFile: path.join(rdir, 'nope.txt') } }] }] });
  check('a missing receipt file degrades to no receipt and still renders',
    gone.status === 0 && gone.html.length > 0 &&
    finds(island(gone.html))[0].receipt === undefined &&
    /receipt output unreadable/.test(gone.stderr));

  // --- a merged finding renders as the merge pass emits it -----------------
  // merge-findings.js (issue #211) joins specialists into one string and adds
  // `receipts` and `sources` beside the primary's `receipt`. The shell shows
  // the joined string as the finding's lens and carries the extra keys along
  // untouched, so the merge pass needs no shell change.
  const mergedRow = run('merged', { title: 'T', groups: [{ label: 'code', findings: [
    { id: 'R1', severity: 'block', specialist: 'code, ux', what: 'Blocks. A thing breaks.',
      key: 'a.js:a-thing-breaks',
      receipt: { cmd: 'node x.js', stdoutFile: rcpt, exit: 1 },
      receipts: [{ check: 'grep a a.js', expect: 'x' }, { check: 'grep b a.js', expect: 'y' }],
      sources: [{ severity: 'warn', specialist: 'code', what: 'Should fix. A thing breaks.' },
                { severity: 'block', specialist: 'ux', what: 'Blocks. A thing breaks.' }] }] }] });
  const mf = finds(island(mergedRow.html))[0];
  check('a merged finding renders with its joined specialist string, receipts and sources intact',
    mergedRow.status === 0 && mf && mf.specialist === 'code, ux' &&
    Array.isArray(mf.receipts) && mf.receipts.length === 2 &&
    Array.isArray(mf.sources) && mf.sources.length === 2 &&
    mf.receipt && mf.receipt.stdout && mf.receipt.stdout.length === 2,
    mergedRow.stderr + ' ' + JSON.stringify(mf).slice(0, 300));

  // --- the retired four-field labels are refused -------------------------
  // Dropped rather than fatal: aborting would leave a 21-finding run with no
  // artifact at all, which is a worse outcome than a page missing two rows.
  const retired = run('retired', { title: 'T', groups: [{ label: 'code', findings: [
    { id: 'R1', severity: 'warn', what: 'Should fix. A thing breaks.', fields: [
      { label: 'Why it matters', value: 'RETIRED-A' },
      { label: 'Suggested fix', value: 'RETIRED-B' },
      { label: 'Expected', value: 'KEPT' }] }] }] });
  check('retired four-field labels are refused with a named error, render survives',
    retired.status === 0 &&
    retired.html.indexOf('RETIRED-A') === -1 && retired.html.indexOf('RETIRED-B') === -1 &&
    retired.html.indexOf('KEPT') !== -1 &&
    /retired four-field labels/.test(retired.stderr));

  // --- over budget demotes, and never truncates --------------------------
  const many = [];
  for (let i = 1; i <= 14; i++) {
    many.push({ id: 'R' + i, severity: i <= 2 ? 'block' : 'suggest',
      what: 'Should fix. Finding number ' + i + ' breaks a thing that matters.',
      context: new Array(12).join('padding word '), fix: new Array(10).join('cost word ') });
  }
  const over = run('over', { title: 'T', groups: [{ label: 'code', findings: many }] });
  const od = finds(island(over.html));
  const demoted = od.filter(function (f) { return f.demoted; });
  check('an over-budget payload demotes rather than truncating',
    demoted.length > 0 && od.every(function (f) { return /breaks a thing that matters\.$/.test(f.what); }),
    demoted.length + ' demoted');
  check('demotion respects the open-findings ceiling',
    od.filter(function (f) { return !f.demoted; }).length <= 9);
  check('the word accounting is reported on stderr, not onto the page',
    /open prose \d+\/700 words/.test(over.stderr) && over.html.indexOf('cap 18') === -1);
  check('per-field cap violations are counted on stderr',
    /over cap: /.test(run('cap', { title: 'T', groups: [{ label: 'code', findings: [
      { id: 'R1', severity: 'warn', what: new Array(40).join('word ') }] }] }).stderr));

  // --- the bottom line's 25-word slot cap is enforced here, not asked for ---
  // (issue #221, D11 and G2): a 30-word entry renders as its first 25 words
  // plus a visible cut marker (three ASCII periods, never a Unicode ellipsis)
  // and its slot is named on stderr; a 20-word entry is untouched and carries
  // no marker, so a reader can tell a cut sentence from a complete one.
  const nWords = function (n) { const w = []; for (let i = 1; i <= n; i++) w.push('w' + i); return w.join(' '); };
  const cutMark = '...';
  const bl = run('bottomline', { title: 'T', bottomLine: [nWords(20), nWords(30), 'Then it ships.'],
    groups: [{ label: 'code', findings: [{ id: 'R1', severity: 'warn', what: 'Should fix. One thing breaks.' }] }] });
  const blOut = island(bl.html).bottomLine || [];
  check('a 30-word bottom-line entry renders as its first 25 words plus the three-dot cut marker',
    blOut[1] === nWords(25) + cutMark, JSON.stringify(blOut[1]));
  check('a 20-word bottom-line entry is untouched, and so is the short third slot',
    blOut[0] === nWords(20) && blOut[2] === 'Then it ships.', JSON.stringify(blOut));
  check('the untouched slots carry no cut marker',
    String(blOut[0]).slice(-3) !== cutMark && String(blOut[2]).slice(-3) !== cutMark, JSON.stringify(blOut));
  check('the trimmed slot is named on stderr by its index, and the untouched slots are not',
    /over cap: bottomLine\[1\] 30\/25 words/.test(bl.stderr) && !/bottomLine\[0\]|bottomLine\[2\]/.test(bl.stderr),
    bl.stderr.trim());

  // --- locus outranks the severity label ---------------------------------
  // severity-anchors.md calls a self-assigned severity unreliable in both
  // directions, so it must not be the primary sort.
  const ranked = run('rank', { title: 'T', groups: [{ label: 'code', findings: [
    { id: 'RB', severity: 'block', what: 'Blocks. A block with no locus.' },
    { id: 'RU', severity: 'suggest', locus: 'user', what: 'Optional. Only you can answer this.' }] }] });
  const rf = finds(island(ranked.html));
  const iU = rf.findIndex(function (f) { return f.id === 'RU'; });
  const iB = rf.findIndex(function (f) { return f.id === 'RB'; });
  check('a user-locus finding outranks a Block that carries no locus', iU < iB, 'RU@' + iU + ' RB@' + iB);

  // --- the standing page remembers ---------------------------------------
  const base = { title: 'T', groups: [{ label: 'code', findings: [
    { id: 'R1', severity: 'warn', file: { relPath: 'a.js', line: 1 }, what: 'Should fix. Alpha breaks.' },
    { id: 'R2', severity: 'warn', file: { relPath: 'b.js', line: 2 }, what: 'Should fix. Beta breaks.' }] }] };
  const first = run('review', base);
  check('the first run in a repository says so',
    /First review recorded/.test(island(first.html).sinceLast || ''));

  const second = run('review', { title: 'T', groups: [{ label: 'code', findings: [
    base.groups[0].findings[0],
    { id: 'R3', severity: 'warn', file: { relPath: 'c.js', line: 3 }, what: 'Should fix. Gamma breaks.' }] }] });
  const sd = island(second.html);
  check('the standing page replaces rather than accumulating',
    first.path === second.path && fs.readdirSync(dir).filter(function (n) {
      return /^review.*\.html$/.test(n); }).length === 1);
  check('the second run reports new, carried and resolved',
    /1 new finding/.test(sd.sinceLast) && /1 still open/.test(sd.sinceLast) && /1 resolved/.test(sd.sinceLast),
    sd.sinceLast);
  check('only the new finding is flagged new',
    finds(sd).filter(function (f) { return f.isNew; }).map(function (f) { return f.id; }).join() === 'R3');
  check('the internal key never leaks into the page',
    finds(sd).every(function (f) { return f._key === undefined; }));

  const empty = run('review', { title: 'T', groups: [] });
  check('a page with nothing open says so',
    /Nothing open/.test(island(empty.html).sinceLast || ''), island(empty.html).sinceLast);

  // --- live plan status ---------------------------------------------------
  const plan = run('PLAN-t', { title: 'P', steps: [
    { name: 'One', status: 'done' }, { name: 'Two', status: 'doing' }, { name: 'Three' }] }, [], 'plan');
  // Rendered, not echoed. The data island carries whatever the payload said,
  // so reading status back out of it passed with the feature deleted, and the
  // class names live in the stylesheet whether or not the script ever applies
  // them (v6.3.0 review, R37). The shell's own script runs against a stub DOM
  // instead, and the assertion reads the badge it built for each row.
  const badges = renderDom(plan.html).match(/class="status-badge status-(?:todo|doing|done)">[^<]*/g) || [];
  check('the rendered plan badges each step with its own status, To Do when absent',
    badges.length === 3 && /status-done">[^<]*Done$/.test(badges[0]) &&
    /status-doing">[^<]*In Progress$/.test(badges[1]) && /status-todo">[^<]*To Do$/.test(badges[2]),
    badges.join(' | ') || '(no badges rendered)');
  const prog = renderDom(run('PLAN-p', { title: 'P', progress: { percent: 40, label: '2 of 5' },
    steps: [{ name: 'One' }] }, [], 'plan').html);
  check('the rendered progress bar and label carry the payload percent',
    /progress-fill[^>]*width:40%/.test(prog) && /Overall progress: 40% \(2 of 5\)/.test(prog));
  // #276: the plan's In plain words block arrives as label and value rows and
  // renders as a card in the TLDR card's place; a payload that still carries
  // only tldr (a plan written before the block) keeps its TLDR card.
  const plainDom = renderDom(run('PLAN-w', { title: 'P', plain: [
    { label: 'The problem', value: 'notes go <strong>missing</strong>' }, { label: 'The cost', value: 'nothing is spent' }],
    steps: [{ name: 'One' }] }, [], 'plan').html);
  check('a plan payload\'s plain rows render as an In plain words card',
    /<h2>In plain words<\/h2>/.test(plainDom) && /<strong>The problem:<\/strong> <span>notes go <strong>missing<\/strong><\/span>/.test(plainDom) &&
    /<strong>The cost:<\/strong>/.test(plainDom) && !/<h2>TLDR<\/h2>/.test(plainDom), plainDom.slice(0, 400));
  const tldrDom = renderDom(run('PLAN-l', { title: 'P', tldr: 'an older plan', steps: [{ name: 'One' }] }, [], 'plan').html);
  check('a plan payload with only tldr still renders its TLDR card',
    /<h2>TLDR<\/h2>/.test(tldrDom) && /an older plan/.test(tldrDom) && !/In plain words/.test(tldrDom), tldrDom.slice(0, 400));
}

// ==========================================================================
// Issue #162: the receipts folder, the merge by lens, and the edge cases the
// v6.3.0 review found (R1, R6, R7, R8, R9, R10, R23). Every assertion here
// was run against the v6.3.0 renderer first and failed there.
// ==========================================================================
function issue162Tests() {
  console.log('\nreceipts folder, merge by lens, renderer edge cases (issue #162)');
  const dir = tmpdir('162');                       // the working copy: no git, so both roots fall back to it
  const out = path.join(dir, 'out');
  const rdir = path.join(dir, 'reports', 'receipts', 'run-1');
  fs.mkdirSync(rdir, { recursive: true });

  function run(name, data, extraArgs, shell) {
    const dataPath = path.join(dir, name + '.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    const r = spawnSync('node', [SCRIPT, '--shell', shell || 'review', '--name', name,
      '--out-dir', out, '--stable', '--data', dataPath].concat(extraArgs || []),
      { encoding: 'utf-8', cwd: dir });
    const p = (r.stdout || '').trim();
    return { status: r.status, stderr: r.stderr || '', path: p,
             html: p && fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : '' };
  }
  const island = function (html) { return JSON.parse(dataIsland(html)); };
  const finds = function (d) {
    return (d.groups || []).filter(function (g) { return !/^audited out$/i.test(g.label || ''); })
      .reduce(function (a, g) { return a.concat(g.findings || []); }, []);
  };
  function finding(id, extra) {
    return Object.assign({ id: id, severity: 'warn', specialist: 'code',
      what: 'Should fix. ' + id + ' breaks a thing that matters.' }, extra || {});
  }
  function page(findings, extra) {
    return Object.assign({ title: 'T', groups: [{ label: 'code', findings: findings }] }, extra || {});
  }

  // --- R1: the receipts folder is the only place a receipt may come from -----
  const okFile = path.join(rdir, 'ok.txt');
  fs.writeFileSync(okFile, 'MACHINE-SAID-THIS\nexit 0\n', 'utf-8');
  const inside = run('inside', page([finding('R1', { receipt: { cmd: 'echo', stdoutFile: okFile } })]));
  const ir = finds(island(inside.html))[0].receipt;
  check('a receipt file inside reports/receipts/ is read',
    ir && ir.stdout && ir.stdout.join('\n') === 'MACHINE-SAID-THIS', ir ? JSON.stringify(ir) : 'no receipt');
  const rel = run('relative', page([finding('R1', { receipt: { cmd: 'echo',
    stdoutFile: path.join('reports', 'receipts', 'run-1', 'ok.txt') } })]));
  check('a receipt path relative to the working copy resolves into the folder',
    (finds(island(rel.html))[0].receipt || {}).stdout !== undefined, rel.stderr.trim());

  const outsideFile = path.join(dir, 'typed-by-hand.txt');
  fs.writeFileSync(outsideFile, 'HAND-TYPED\n', 'utf-8');
  const outside = run('outside', page([finding('R1', { receipt: { cmd: 'echo', stdoutFile: outsideFile } })]));
  check('a receipt file outside reports/receipts/ is refused by name',
    outside.status === 0 && outside.html.indexOf('HAND-TYPED') === -1 &&
    finds(island(outside.html))[0].receipt === undefined && /outside reports\/receipts/.test(outside.stderr),
    outside.stderr.trim());

  let linked = null;
  try { fs.symlinkSync(outsideFile, path.join(rdir, 'link.txt')); linked = path.join(rdir, 'link.txt'); } catch (e) { linked = null; }
  if (linked) {
    const viaLink = run('link', page([finding('R1', { receipt: { cmd: 'echo', stdoutFile: linked } })]));
    check('a symlink inside the folder that lands outside it is refused',
      viaLink.html.indexOf('HAND-TYPED') === -1 && /outside reports\/receipts/.test(viaLink.stderr), viaLink.stderr.trim());
  }
  const bigFile = path.join(rdir, 'big.txt');
  fs.writeFileSync(bigFile, new Array(64 * 1024 + 2).join('x'), 'utf-8');
  const big = run('big', page([finding('R1', { receipt: { cmd: 'echo', stdoutFile: bigFile } })]));
  check('a receipt file over 64 KB is refused, and the render survives',
    big.status === 0 && finds(island(big.html))[0].receipt === undefined && /larger than 64 KB/.test(big.stderr),
    big.stderr.trim());

  // --- R6: the exit code survives a long output -----------------------------
  const longFile = path.join(rdir, 'long.txt');
  fs.writeFileSync(longFile, 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nl9\nexit 3\n', 'utf-8');
  const long = run('long', page([finding('R1', { receipt: { cmd: 'x', stdoutFile: longFile, exit: 1 } })]));
  const lr = finds(island(long.html))[0].receipt;
  check('an exit line past the six-line cut still sets the exit code, and the file wins over the payload',
    lr && lr.exit === 3 && lr.stdout.length === 7 && /3 more lines/.test(lr.stdout[6]) &&
    !lr.stdout.some(function (l) { return /^exit /.test(l); }),
    lr ? JSON.stringify(lr) : 'no receipt');

  // --- R7: the audited-out log obeys the receipt rules too ------------------
  const audited = run('audited', { title: 'T', groups: [
    { label: 'code', findings: [finding('R1')] },
    { label: 'Audited out', findings: [finding('R2', {
      receipt: { cmd: 'x', stdout: ['I INVENTED THIS TOO'] },
      fields: [{ label: 'Why it matters', value: 'RETIRED-AUDITED' }, { label: 'Audit verdict', value: 'REFUTED' }] })] }] });
  check('an audited-out finding cannot carry inline stdout or a retired label',
    audited.html.indexOf('I INVENTED THIS TOO') === -1 && audited.html.indexOf('RETIRED-AUDITED') === -1 &&
    audited.html.indexOf('REFUTED') !== -1, audited.stderr.trim());

  // --- R8: an unreadable previous page is not a first run ---------------------
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'damaged.html'), '<html>not something this script wrote</html>', 'utf-8');
  const damaged = run('damaged', page([finding('R1')]));
  const dd = island(damaged.html);
  check('a previous page that cannot be read says so instead of claiming a first run',
    damaged.status === 0 && /could not be read/.test(dd.sinceLast || '') && !/First review/.test(dd.sinceLast || '') &&
    finds(dd).every(function (f) { return !f.isNew; }), dd.sinceLast);

  // --- R9: a Block is never demoted while a lower finding renders in full ----
  const floorFindings = [];
  for (let i = 1; i <= 9; i++) floorFindings.push(finding('S' + i, { severity: 'suggest', locus: 'user' }));
  floorFindings.push(finding('B1', { severity: 'block' }));
  const floor = run('floor', page(floorFindings));
  const ff = finds(island(floor.html));
  const b1 = ff.filter(function (f) { return f.id === 'B1'; })[0];
  check('with the ceiling reached, the lowest-ranked non-Block is demoted and the Block stays open',
    b1 && !b1.demoted && ff.filter(function (f) { return f.demoted; }).length === 1 &&
    ff.filter(function (f) { return f.demoted; })[0].severity === 'suggest',
    ff.map(function (f) { return f.id + (f.demoted ? '(demoted)' : ''); }).join(' '));
  check('the floor changes who is demoted, not the ranking',
    ff.map(function (f) { return f.id; }).pop() === 'B1');

  // --- R10: a moved line keeps a finding's identity ---------------------------
  run('moved', page([finding('R1', { file: { relPath: 'a.js', line: 10 } })]));
  const moved = island(run('moved', page([finding('R1', { file: { relPath: 'a.js', line: 20 } })])).html);
  check('a finding whose line moved is neither new nor resolved',
    /Nothing has changed/.test(moved.sinceLast || ''), moved.sinceLast);

  // --- merge by lens ------------------------------------------------------------
  const codeF = finding('R1', { specialist: 'code', file: { relPath: 'a.js' } });
  const uxF = finding('R2', { specialist: 'ux', file: { relPath: 'b.css' },
    receipt: { cmd: 'echo', stdoutFile: okFile } });
  const full = island(run('merge', page([codeF, uxF])).html);
  check('a full run opens both lenses', finds(full).length === 2);

  const codeOnly = run('merge', page([codeF], { lenses: ['code'] }));
  const cd = island(codeOnly.html);
  const carried = finds(cd).filter(function (f) { return f.carried; });
  check('a single-lens run carries the other lens\'s open finding forward instead of resolving it',
    finds(cd).length === 2 && carried.length === 1 && carried[0].id === 'R2' && !carried[0].isNew &&
    /2 still open/.test(cd.sinceLast || '') && /1 carried/.test(cd.sinceLast || '') && !/resolved/.test(cd.sinceLast || ''),
    cd.sinceLast);
  check('a carried finding keeps the receipt its own run read off disk',
    carried.length === 1 && carried[0].receipt && carried[0].receipt.stdout.join('') === 'MACHINE-SAID-THIS');
  check('the rendered page marks the carried finding',
    /carried-flag">carried</.test(renderDom(codeOnly.html)));

  const fullAgain = island(run('merge', page([codeF])).html);
  check('a run with no lenses key is a full run, so the untouched finding resolves',
    finds(fullAgain).length === 1 && /1 resolved/.test(fullAgain.sinceLast || ''), fullAgain.sinceLast);

  const shared = page([finding('R1', { specialist: 'code', file: { relPath: 'a.js' } }),
    finding('R2', { specialist: 'code, ux', file: { relPath: 'b.css' } })]);
  run('shared', shared);
  const sd = island(run('shared', page([shared.groups[0].findings[0]], { lenses: ['ux'] })).html);
  check('a merged finding whose lenses include one that ran is not carried',
    finds(sd).length === 1 && /1 resolved/.test(sd.sinceLast || ''), sd.sinceLast);

  const smuggled = run('smuggle', page([finding('R1', { carried: true, isNew: true,
    receipt: { cmd: 'x', stdout: ['SMUGGLED'] } })]));
  check('the renderer-set flags cannot be supplied by the payload to skip the receipt guard',
    smuggled.html.indexOf('SMUGGLED') === -1 && finds(island(smuggled.html)).every(function (f) { return !f.carried; }));

  // --- issue #219: a lens running is not evidence about a file it never reviewed ---
  // A downstream /review ran its security lens over a range of prompt fixes and
  // the page reported resolved a user-locus security finding raised days earlier
  // on another range. `reviewedFiles` names what the run looked at; an old finding
  // resolves only when its lens ran AND its file is in that list.
  const secA = finding('R1', { specialist: 'security', locus: 'user', file: { relPath: 'a.js' } });
  run('scope-a', page([secA]));
  const sa = run('scope-a', page([], { lenses: ['security'], reviewedFiles: ['b.js'] }));
  const saD = island(sa.html);
  check('a finding on a file the run did not review is carried, not resolved (#219)',
    finds(saD).length === 1 && finds(saD)[0].carried === true &&
    /still open/.test(saD.sinceLast || '') && !/resolved/.test(saD.sinceLast || ''), saD.sinceLast);
  check('the carry note names the unreviewed-file reason (#219)',
    /on files it did not review/.test(sa.stderr), sa.stderr.trim());
  check('the sinceLast clause says the carried finding was not re-checked (#219)',
    /not re-checked by this run/.test(saD.sinceLast || ''), saD.sinceLast);

  run('scope-b', page([secA]));
  const sb = island(run('scope-b', page([], { lenses: ['security'], reviewedFiles: ['./a.js'] })).html);
  check('a finding on a reviewed file resolves, with ./ stripped before the compare (#219)',
    finds(sb).length === 0 && /1 resolved/.test(sb.sinceLast || ''), sb.sinceLast);

  run('scope-c', page([secA]));
  const sc = run('scope-c', page([], { lenses: ['security'] }));
  check('with no reviewedFiles a lens that ran still resolves its findings, as before (#219)',
    finds(island(sc.html)).length === 0 && /1 resolved/.test(island(sc.html).sinceLast || ''), island(sc.html).sinceLast);
  check('with no reviewedFiles the renderer says on stderr that it resolved by lens alone (#219)',
    /no reviewedFiles/.test(sc.stderr), sc.stderr.trim());
  // The note is the live proof that a caller sends the list, so it must not
  // depend on there being something to resolve (review of the #219 cycle, R4).
  const fresh = run('nolist-fresh', page([], { lenses: ['code'] }));
  check('a missing reviewedFiles is noted even with no previous page and nothing to resolve (#219)',
    /no reviewedFiles/.test(fresh.stderr), fresh.stderr.trim());

  run('scope-d', page([finding('R1', { specialist: 'security' })]));
  const sd2 = run('scope-d', page([], { lenses: ['security'], reviewedFiles: ['a.js'] }));
  check('a file-less finding is carried when reviewedFiles is set: the page cannot tell it was re-checked (#219)',
    finds(island(sd2.html)).length === 1 && finds(island(sd2.html))[0].carried === true &&
    /with no file/.test(sd2.stderr), sd2.stderr.trim());

  // A full check looks at the project, not a list of files, and raises a finding
  // again if it still holds, so one with no file ends there or nowhere (review
  // 2026-11-07-133045, R12). The two rows only a full check sets mark it.
  ['operations', 'completeness'].forEach(function (row) {
    run('full-' + row, page([finding('R1', { specialist: row }), finding('R2', { specialist: 'security' })]));
    const full = island(run('full-' + row, page([], { lenses: [row, 'security'], reviewedFiles: ['a.js'] })).html);
    check('a full check resolves a file-less finding in a row that ran (' + row + ')',
      finds(full).length === 0 && /2 resolved/.test(full.sinceLast || ''), full.sinceLast);
  });
  run('full-carried', page([finding('R1', { specialist: 'plan' })]));
  const fullOther = island(run('full-carried', page([], { lenses: ['operations'], reviewedFiles: ['a.js'] })).html);
  check('a full check still carries a file-less finding from a row that did not run',
    finds(fullOther).length === 1 && finds(fullOther)[0].carried === true, JSON.stringify(finds(fullOther)).slice(0, 200));

  // The seeded must-check items (review.md Phase 3) are re-read from the plan
  // on every orchestrated run, so the plan lens running is the evidence, file
  // or no file. Before #219 their tokens never matched any lens. Since #310
  // that holds only for the plan the run names in mustCheckPlan: the renderer
  // stamps each must-check finding a payload brings with it (seededFrom), and
  // a carried one closes only when it belongs to the plan the run names.
  const plansDir = path.join(dir, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });
  const LINE_A = '- [check] a-1 (step 2): passes, but its record shows the A gap still open.';
  fs.writeFileSync(path.join(plansDir, 'own.md'), '# Own\n\n## Must-check for review\n- [plan] Step: the own plan line.\n', 'utf-8');
  fs.writeFileSync(path.join(plansDir, 'A.md'), '# A\n\n## Must-check for review\n' + LINE_A + '\n', 'utf-8');
  fs.writeFileSync(path.join(plansDir, 'B.md'), '# B\n\n## Must-check for review\n- [plan] Step: a B line only.\n', 'utf-8');
  fs.writeFileSync(path.join(plansDir, 'C.md'), '# C, the follow-up to A\n\n## Must-check for review\n' + LINE_A + '\n', 'utf-8');
  function mustCheck(id, specialist, extra) {
    return finding(id, Object.assign({ specialist: specialist, fields: [{ label: 'Source', value: LINE_A }] }, extra || {}));
  }
  const planRun = function (plan, extra) { return Object.assign({ lenses: ['plan'], reviewedFiles: [] }, plan ? { mustCheckPlan: plan } : {}, extra || {}); };
  ['plan-critic', 'design-critic', 'interaction-pass'].forEach(function (tok) {
    run('seeded-' + tok, page([finding('R1', { specialist: tok })], { mustCheckPlan: 'plans/own.md' }));
    const sp = island(run('seeded-' + tok, page([], planRun('plans/own.md'))).html);
    check('a ' + tok + ' finding resolves when the plan lens runs on its own plan (#219, #310)',
      finds(sp).length === 0 && /1 resolved/.test(sp.sinceLast || ''), sp.sinceLast);
  });
  // The findings /review seeds from a plan's tally and its [check] lines
  // (#231) carry `check-first` and are re-read from the plan the same way, so
  // the plan lens running on their own plan resolves them too.
  run('seeded-check-first', page([finding('R1', { specialist: 'check-first' })], { mustCheckPlan: 'plans/own.md' }));
  const cf = island(run('seeded-check-first', page([], planRun('plans/own.md'))).html);
  check('a check-first finding resolves when the plan lens runs on its own plan (#231, #310)',
    finds(cf).length === 0 && /1 resolved/.test(cf.sinceLast || ''), cf.sinceLast);

  // 310: the #300 review nearly closed three findings from the #293 plan by
  // listing the plan lens for a run that read only the #300 plan.
  const stamped = island(run('mc-other', page([mustCheck('R1', 'check-first')], planRun('plans/A.md'))).html);
  const other = run('mc-other', page([], planRun('plans/B.md')));
  const otherD = island(other.html);
  check('310: a must-check finding from another plan stays open when the plan check runs',
    finds(stamped)[0] && finds(stamped)[0].seededFrom === 'plans/A.md' &&
    finds(otherD).length === 1 && finds(otherD)[0].carried === true && finds(otherD)[0].seededFrom === 'plans/A.md' &&
    /still open/.test(otherD.sinceLast || '') && !/resolved/.test(otherD.sinceLast || '') && /another plan/.test(other.stderr),
    JSON.stringify([finds(stamped)[0] && finds(stamped)[0].seededFrom, otherD.sinceLast, other.stderr.trim()]));

  run('mc-noplan', page([mustCheck('R1', 'plan-critic')], planRun('plans/A.md')));
  const noplan = run('mc-noplan', page([], planRun(null)));
  const noplanD = island(noplan.html);
  check('310: with no plan named a must-check finding stays open and a note says why',
    finds(noplanD).length === 1 && finds(noplanD)[0].carried === true && !/resolved/.test(noplanD.sinceLast || '') &&
    /mustCheckPlan/.test(noplan.stderr), JSON.stringify([noplanD.sinceLast, noplan.stderr.trim()]));

  // An unstamped finding (seeded before #310, or by a run that named no plan)
  // belongs to whichever plan still holds its Source line word for word.
  run('mc-unstamped', page([mustCheck('R1', 'check-first')]));
  const underB = island(run('mc-unstamped', page([], planRun('plans/B.md'))).html);
  const underA = island(run('mc-unstamped', page([], planRun('plans/A.md'))).html);
  check('310: an older finding with no stamp belongs to the plan that holds its source line',
    finds(underB).length === 1 && finds(underB)[0].carried === true && !finds(underB)[0].seededFrom &&
    finds(underA).length === 0 && /1 resolved/.test(underA.sinceLast || ''),
    JSON.stringify([underB.sinceLast, underA.sinceLast]));

  run('mc-merged', page([mustCheck('R1', 'security, check-first', { file: { relPath: 'a.js' } })], planRun('plans/A.md')));
  const merged = island(run('mc-merged', page([], { lenses: ['security'], reviewedFiles: ['a.js'], mustCheckPlan: 'plans/B.md' })).html);
  check('310: a merged finding with a must-check source is not closed by its other lens',
    finds(merged).length === 1 && finds(merged)[0].carried === true, merged.sinceLast);

  run('mc-twice', page([finding('R1', { specialist: 'check-first', fields: [{ label: 'Source', value: '- [check] z-9 (step 1): a line no plan here holds.' }] })]));
  run('mc-twice', page([], planRun('plans/A.md')));
  const twice = island(run('mc-twice', page([], planRun('plans/A.md'))).html);
  check('310: a run that carries a finding never stamps it',
    finds(twice).length === 1 && finds(twice)[0].carried === true && finds(twice)[0].seededFrom === undefined,
    JSON.stringify(finds(twice)).slice(0, 300));

  run('mc-followup', page([mustCheck('R1', 'check-first')], planRun('plans/A.md')));
  const followup = island(run('mc-followup', page([], planRun('plans/C.md'))).html);
  check('310: a stamped finding closes under a follow-up plan that copied its source line',
    finds(followup).length === 0 && /1 resolved/.test(followup.sinceLast || ''), followup.sinceLast);

  const smuggledStamp = island(run('mc-smuggle', page([mustCheck('R1', 'check-first', { seededFrom: 'plans/B.md' })], planRun('plans/A.md'))).html);
  const bare = island(run('mc-smuggle-bare', page([mustCheck('R1', 'check-first', { seededFrom: 'plans/B.md' })])).html);
  check('310: the stamp is the renderer\'s: a payload\'s own seededFrom is replaced, or dropped with no plan named',
    finds(smuggledStamp)[0].seededFrom === 'plans/A.md' && finds(bare)[0].seededFrom === undefined,
    JSON.stringify([finds(smuggledStamp)[0].seededFrom, finds(bare)[0].seededFrom]));

  // Review of #310, R7: a named plan the renderer cannot use (outside the
  // project, or unreadable) is treated as absent: it stamps nothing, closes
  // nothing, leaves no key on the page, and says so on stderr.
  const mcOutside = run('mc-outside', page([mustCheck('R1', 'check-first')], planRun('../outside-plan.md')));
  const outsideD = island(mcOutside.html);
  check('310 review: a named plan outside the project is treated as absent',
    finds(outsideD)[0] && finds(outsideD)[0].seededFrom === undefined && outsideD.mustCheckPlan === undefined &&
    /mustCheckPlan names a file outside the project, so it is treated as absent/.test(mcOutside.stderr),
    JSON.stringify([finds(outsideD)[0] && finds(outsideD)[0].seededFrom, outsideD.mustCheckPlan, mcOutside.stderr.trim()]));
  run('mc-unreadable', page([mustCheck('R1', 'check-first')], planRun('plans/A.md')));
  const unreadable = run('mc-unreadable', page([], planRun('plans/no-such-plan.md')));
  const unreadableD = island(unreadable.html);
  check('310 review: an unreadable named plan is treated as absent, so a carried finding stays open',
    finds(unreadableD).length === 1 && finds(unreadableD)[0].carried === true && unreadableD.mustCheckPlan === undefined &&
    /mustCheckPlan names a file that could not be read, so it is treated as absent/.test(unreadable.stderr),
    JSON.stringify([unreadableD.sinceLast, unreadable.stderr.trim()]));

  // Review of #310, R15: the reason a must-check finding stayed open reached
  // only the terminal; the page now says it on the finding, once per carry.
  const whyRow = function (f) { return (f && Array.isArray(f.fields) ? f.fields : []).filter(function (r) { return r && r.label === 'Still open because'; }); };
  const otherRows = whyRow(finds(otherD)[0]);
  const twiceRows = whyRow(finds(twice)[0]);
  check('310 review: a carried must-check finding says on the page why it stayed open',
    otherRows.length === 1 && /another plan/.test(otherRows[0].value) && otherRows[0].value.indexOf('plans/A.md') !== -1 &&
    twiceRows.length === 1 && whyRow(finds(noplanD)[0]).length === 1,
    JSON.stringify([otherRows, twiceRows, whyRow(finds(noplanD)[0])]));

  // security-audit has its own token on purpose (security-audit/SKILL.md): a
  // small security pass must never resolve a whole-repo audit finding.
  run('audit-sep', page([finding('R1', { specialist: 'security-audit', file: { relPath: 'a.js' } })]));
  const as = island(run('audit-sep', page([], { lenses: ['security'], reviewedFiles: ['a.js'] })).html);
  check('a security-audit finding is carried by a security run, even on a reviewed file (#219)',
    finds(as).length === 1 && finds(as)[0].carried === true, as.sinceLast);

  // --- R23: the debate shell refuses the retired labels too --------------------
  const debate = run('debate', { topic: 'T', synthesis: { actions: [{ id: 'R1', severity: 'warn',
    what: 'Should fix. A thing breaks.', fields: [{ label: 'Suggested fix', value: 'RETIRED-DEBATE' },
    { label: 'Expected', value: 'KEPT-DEBATE' }] }] } }, [], 'debate');
  check('the debate page drops rows carrying the retired labels and names the refusal',
    debate.status === 0 && debate.html.indexOf('RETIRED-DEBATE') === -1 && debate.html.indexOf('KEPT-DEBATE') !== -1 &&
    /retired four-field labels/.test(debate.stderr), debate.stderr.trim());

  fs.rmSync(dir, { recursive: true, force: true });
}

// ==========================================================================
// The review of the #162 cycle: what a first real run of merge by lens
// surfaced (R1, R8, R9, R12, R13, R20). Each assertion failed before its fix.
// ==========================================================================
function cycle162ReviewTests() {
  console.log('\nreview of the #162 cycle: carried findings, glued exit lines, secret scan');
  const dir = tmpdir('162r');
  const out = path.join(dir, 'out');
  const rdir = path.join(dir, 'reports', 'receipts', 'run-2');
  fs.mkdirSync(rdir, { recursive: true });
  function run(name, data, extraArgs, shell) {
    const dataPath = path.join(dir, name + '.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    const r = spawnSync('node', [SCRIPT, '--shell', shell || 'review', '--name', name,
      '--out-dir', out, '--stable', '--data', dataPath].concat(extraArgs || []),
      { encoding: 'utf-8', cwd: dir });
    const p = (r.stdout || '').trim();
    return { status: r.status, stderr: r.stderr || '', path: p,
             html: p && fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : '' };
  }
  const island = function (html) { return JSON.parse(dataIsland(html)); };
  const finds = function (d) {
    return (d.groups || []).filter(function (g) { return !/^audited out$/i.test(g.label || ''); })
      .reduce(function (a, g) { return a.concat(g.findings || []); }, []);
  };
  function finding(id, extra) {
    return Object.assign({ id: id, severity: 'warn', what: 'Should fix. ' + id + ' breaks a thing that matters.' }, extra || {});
  }

  // --- R1: a finding tagged only by its group still belongs to that lens ---
  run('grouponly', { title: 'T', groups: [{ label: 'code', findings: [finding('R1', { file: { relPath: 'a.js' } })] }] });
  const g2 = island(run('grouponly', { title: 'T', lenses: ['code'], groups: [{ label: 'code', findings: [] }] }).html);
  check('a finding tagged only by its group label resolves when that lens runs again',
    finds(g2).length === 0 && /1 resolved/.test(g2.sinceLast || ''), g2.sinceLast);

  // --- R8 and R9: a carried Block reaches the headline, and carried findings get fresh IDs ---
  const uxBlock = finding('R1', { severity: 'block', specialist: 'ux', file: { relPath: 'b.css' }, what: 'Blocks. Beta breaks everything.' });
  const codeWarn = finding('R2', { specialist: 'code', file: { relPath: 'a.js' } });
  run('carriedblock', { title: 'T', groups: [{ label: 'x', findings: [uxBlock, codeWarn] }] });
  const cb = island(run('carriedblock', { title: 'T', lenses: ['code'],
    bottomLine: ['Safe to ship.', 'Nothing else matters.', 'The loop fixes the rest.'],
    disposition: '1 raised, 0 fixed.',
    groups: [{ label: 'code', findings: [finding('R1', { specialist: 'code', file: { relPath: 'a.js' } })] }] }).html);
  const cbFinds = finds(cb);
  const carriedOne = cbFinds.filter(function (f) { return f.carried; })[0];
  check('a carried Block is named in the bottom line above it',
    Array.isArray(cb.bottomLine) && /carried/i.test(cb.bottomLine[0]) && /block/i.test(cb.bottomLine[0]) && cb.bottomLine.length <= 3,
    JSON.stringify(cb.bottomLine));
  check('the disposition counts what was carried',
    /carried/.test(cb.disposition || ''), cb.disposition);
  check('a carried finding is renumbered after this run\'s last ID, so no two findings share one',
    carriedOne && carriedOne.id === 'R2' &&
    new Set(cbFinds.map(function (f) { return f.id; })).size === cbFinds.length,
    cbFinds.map(function (f) { return f.id + (f.carried ? '(carried)' : ''); }).join(' '));

  // --- Named numbers: a carried finding never takes a number this run's payload names ---
  // Four reviews, the last on 2026-11-18, published or nearly published a page
  // whose text pointed at the wrong finding: a split note ending "(seeded as
  // R12)", or a line of the fixed list, named a finding that had since left
  // the payload, the carried findings were numbered from the highest id still
  // in it, and one of them landed on the named number. Each case below renders
  // a first page with one finding from another lens, then a second page from
  // the code lens alone, and reads the number the carried finding was given.
  const carriedIdOf = function (name, second) {
    run(name, { title: 'T', groups: [{ label: 'ux', findings: [finding('R1', { specialist: 'ux', file: { relPath: 'b.css' } })] }] });
    const c = finds(island(run(name, Object.assign({ title: 'T', lenses: ['code'] }, second)).html))
      .filter(function (f) { return f.carried; });
    return c.length === 1 ? c[0].id : 'carried ' + c.length;
  };
  const ownFinding = function (extra) {
    return finding('R1', Object.assign({ specialist: 'code', file: { relPath: 'a.js' } }, extra || {}));
  };
  const ownGroup = function (extra) { return [{ label: 'code', findings: [ownFinding(extra)] }]; };

  const afterSplit = carriedIdOf('named-split', { groups: ownGroup().concat([{ label: 'Audited out', findings: [
    finding('R2', { specialist: 'code', fields: [
      { label: 'Double-check verdict', value: 'REFUTED' },
      { label: 'Split note', value: 'a narrower claim holds (seeded as R3)' }] })] }]) });
  check('named numbers: a carried finding never takes the number a split note names',
    afterSplit === 'R4', 'the carried finding is ' + afterSplit + '; the note names R3, so R4 is the first free number');

  // One render per slot, the slot alone naming R7: a slot the walk skipped
  // would leave its carried finding at R2, and the detail names that slot.
  const slots = {
    bottomLine: { bottomLine: ['R7 was the one that mattered.'], groups: ownGroup() },
    disposition: { disposition: '1 raised, R7 fixed.', groups: ownGroup() },
    alreadyFixed: { alreadyFixed: ['R7: the stale link was fixed.'], groups: ownGroup() },
    couldNotCheck: { couldNotCheck: ['R7 could not be checked again.'], groups: ownGroup() },
    looksGood: { looksGood: ['The fix for R7 reads well.'], groups: ownGroup() },
    topIssues: { topIssues: { block: [], warn: ['R7 (a.js:1 - a thing)'], suggest: [] }, groups: ownGroup() },
    subtitle: { subtitle: 'Covers R7.', groups: ownGroup() },
    summary: { summary: [{ label: 'Fixed', value: 'R7' }], groups: ownGroup() },
    what: { groups: ownGroup({ what: 'Should fix. This breaks what R7 fixed.' }) },
    context: { groups: ownGroup({ context: 'It fires where R7 did.' }) },
    fix: { groups: ownGroup({ fix: 'One line, the same as R7.' }) },
    fields: { groups: ownGroup({ fields: [{ label: 'Proof', value: 'the check for R7 printed 0' }] }) }
  };
  const missed = Object.keys(slots).map(function (slot) {
    const id = carriedIdOf('named-' + slot.toLowerCase(), slots[slot]);
    return id === 'R8' ? '' : slot + ' gave ' + id;
  }).filter(Boolean);
  check('named numbers: every text slot of the payload counts',
    missed.length === 0, missed.join(', '));

  // What does not count: a number inside a tag (an image address is not text
  // the page prints), a run of more than four digits, a letter before the R,
  // and a lowercase r. Beside them the same payload names R7 in plain text, so
  // a walk that reads nothing fails here too, not only one that reads too much.
  const afterNoise = carriedIdOf('named-noise', {
    bottomLine: ['R7 is the one to read.', 'Also PR223, r40 and R12345 came up.'],
    groups: ownGroup({ fields: [{ label: 'Screenshot', value: '<img src="shots/R99.png" alt="R98">' }] }) });
  check('named numbers: text inside a tag and a long digit run do not count',
    afterNoise === 'R8', 'the carried finding is ' + afterNoise + '; R8 means only the plain R7 was read');

  // A less-than sign in a sentence is not a tag. A browser prints
  // "5 < 10, see R7 > 3" as it is written, so that R7 is a number the reader
  // sees and a carried finding has to stay clear of it. A tag opens only where
  // a letter, a slash, an exclamation mark or a question mark follows the
  // bracket. The image beside it is a real tag, so a reader that stopped
  // dropping tags altogether fails here too (review of this change, R10).
  const afterPlainSign = carriedIdOf('named-plain-sign', {
    bottomLine: ['It holds when 5 < 10, see R7 > 3 for the rest.'],
    groups: ownGroup({ fields: [{ label: 'Screenshot', value: '<img src="shots/R99.png" alt="R98">' }] }) });
  check('named numbers: a plain less-than sign does not hide a number',
    afterPlainSign === 'R8', 'the carried finding is ' + afterPlainSign + '; R8 means the R7 between the two signs was read and the image tag was not');

  // --- R13: an exit line glued to output that ended without a newline ---
  const glued = path.join(rdir, 'glued.txt');
  fs.writeFileSync(glued, 'xexit 3\n', 'utf-8');
  const gl = finds(island(run('glued', { title: 'T', groups: [{ label: 'code', findings: [
    finding('R1', { receipt: { cmd: 'x', stdoutFile: glued, exit: 1 } })] }] }).html))[0].receipt;
  check('an exit line glued to the last output line still sets the exit code and keeps the output',
    gl && gl.exit === 3 && gl.stdout.length === 1 && gl.stdout[0] === 'x', JSON.stringify(gl));

  // --- R20: an unreadable previous page says which lenses were not carried ---
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'unreadlens.html'), '<html>not a render</html>', 'utf-8');
  const ul = island(run('unreadlens', { title: 'T', lenses: ['code'], groups: [{ label: 'code', findings: [finding('R1')] }] }).html);
  check('a single-lens run over an unreadable page says the other lenses could not be carried',
    /could not be read/.test(ul.sinceLast || '') && /not carried|could not be carried/.test(ul.sinceLast || '') && /code/.test(ul.sinceLast || ''),
    ul.sinceLast);

  // --- R12: a key printed by a check never reaches the page ---
  const leaky = path.join(rdir, 'leaky.txt');
  const fakeKey = ['sk', 'proj', 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij0123456789'].join('-');
  // The variable name is assembled too: the tripwire's assignment pattern
  // matches a literal NAME=value shape, and it has no allow-list by design.
  const envName = ['OPENAI', 'API', 'KEY'].join('_');
  fs.writeFileSync(leaky, envName + '=' + fakeKey + '\nexit 0\n', 'utf-8');
  const lk = run('leaky', { title: 'T', groups: [{ label: 'code', findings: [
    finding('R1', { receipt: { cmd: 'grep KEY .env', stdoutFile: leaky } })] }] });
  check('a secret-shaped token in a receipt is redacted before it reaches the page',
    lk.html.indexOf(fakeKey) === -1 && /redacted/.test(finds(island(lk.html))[0].receipt.stdout.join('\n')) && /redacted/.test(lk.stderr),
    lk.stderr.trim());

  // --- harness report check: the page masker carries all 15 push-checker patterns ---
  // The masker had fallen to 8 of the push checker's 15 patterns, though its
  // comment said to update both together. The names are pinned here as literals,
  // never read from the code checked, so a pattern added to either list fails
  // this until the other list and the samples below catch up.
  const SECRET_NAMES = ['private-key-block', 'aws-access-key', 'github-token', 'openai-key',
    'google-api-key', 'fal-key', 'slack-token', 'gitlab-pat', 'gitlab-token', 'npm-token',
    'pypi-token', 'jwt', 'netrc-record', 'url-with-credentials', 'secret-assignment', 'unquoted-secret'];
  const listNames = function (rel, decl) {
    const src = fs.readFileSync(path.join(REPO, rel), 'utf-8');
    const start = src.indexOf(decl);
    const end = start === -1 ? -1 : src.indexOf('\n];', start);
    if (end === -1) return [];
    return (src.slice(start, end).match(/name: ["'][a-z-]+["']/g) || []).map(function (s) { return s.slice(7, -1); });
  };
  const maskerNames = listNames('.claude/scripts/render-html.js', 'const RECEIPT_SECRET_PATTERNS = [');
  const checkerNames = listNames('.claude/scripts/pre-push-check.js', 'const PATTERNS = [');
  check('masker: the page masker and the push checker name the same 16 patterns',
    maskerNames.join() === SECRET_NAMES.join() && checkerNames.join() === SECRET_NAMES.join(),
    'page masker: ' + (maskerNames.join(', ') || 'no names') + ' | push checker: ' + checkerNames.join(', '));

  // One sample per pattern, each assembled at run time from pieces, so this file
  // carries nothing the push checker would flag (a fixture has to dodge every
  // pattern in the scanner, not just its own). `hide` is the part of each sample
  // that must not reach the page.
  const SECRET_SAMPLES = {
    'private-key-block': { text: ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' '), hide: 'RSA PRIVATE KEY' },
    'aws-access-key': { text: ['AK', 'IAQWERTYUIOPASDFGH'].join(''), hide: 'QWERTYUIOPASDFGH' },
    'github-token': { text: ['gh', 'p_', 'GithubBody', 'x'.repeat(26)].join(''), hide: 'GithubBody' },
    'openai-key': { text: ['sk', 'OpenaiBody' + 'y'.repeat(20)].join('-'), hide: 'OpenaiBody' },
    'google-api-key': { text: ['AI', 'za', 'GoogleBody', 'z'.repeat(25)].join(''), hide: 'GoogleBody' },
    'fal-key': { text: ['0123abcd-4567-89ab-cdef-0123456789ab', 'fa1'.repeat(10) + 'fa'].join(':'), hide: 'fa1fa1fa1fa1' },
    'slack-token': { text: ['xo', 'xb-', 'SlackBody', '1'.repeat(10)].join(''), hide: 'SlackBody' },
    'gitlab-pat': { text: ['gl', 'pat-', 'GitlabPatBody', '2'.repeat(10)].join(''), hide: 'GitlabPatBody' },
    'gitlab-token': { text: ['gl', 'dt-', 'GitlabDeployBody', '3'.repeat(8)].join(''), hide: 'GitlabDeployBody' },
    'npm-token': { text: ['np', 'm_', 'NpmBody', '4'.repeat(29)].join(''), hide: 'NpmBody' },
    'pypi-token': { text: ['py', 'pi-', 'PypiBody', '5'.repeat(10)].join(''), hide: 'PypiBody' },
    'jwt': { text: ['ey' + 'JhJwtHeader00', 'ey' + 'JpJwtPayload00', 'JwtSignature00'].join('.'), hide: 'JwtPayload00' },
    'netrc-record': { text: ['machine', 'example.com', 'login', 'alice', 'pass' + 'word', 'NetrcPass9'].join(' '), hide: 'NetrcPass9' },
    'url-with-credentials': { text: ['https', '//alice:UrlPass77@example.com/x'].join(':'), hide: 'UrlPass77' },
    'secret-assignment': { text: ['pass', 'word="AssignValue99"'].join(''), hide: 'AssignValue99' },
    'unquoted-secret': { text: ['DB_PASS', 'WORD=Unquoted', '99value'].join(''), hide: 'Unquoted99value' }
  };
  // A page keeps only the first 6 lines of a receipt, so the 16 samples travel
  // three to a line: 6 lines, every one of them on the page, and each line also
  // proves a second and third secret on one line are masked beside the first.
  // The private key goes last, because everything after a BEGIN line is hidden.
  const sampleOrder = SECRET_NAMES.slice(1).concat(SECRET_NAMES[0]);
  const sampleLines = [];
  for (let i = 0; i < sampleOrder.length; i += 3) {
    sampleLines.push(sampleOrder.slice(i, i + 3).map(function (n) {
      return SECRET_SAMPLES[n] ? SECRET_SAMPLES[n].text : 'no-sample-for-' + n;
    }).join('  '));
  }
  const allSecrets = path.join(rdir, 'all-secrets.txt');
  fs.writeFileSync(allSecrets, sampleLines.join('\n') + '\nexit 0\n', 'utf-8');
  const as = run('allsecrets', { title: 'T', groups: [{ label: 'code', findings: [
    finding('R1', { receipt: { cmd: 'grep -r KEY .', stdoutFile: allSecrets } })] }] });
  const asFound = finds(island(as.html))[0];
  const asOut = asFound && asFound.receipt ? asFound.receipt.stdout.join('\n') : '';
  const leaked = SECRET_NAMES.filter(function (n) { return !SECRET_SAMPLES[n] || as.html.indexOf(SECRET_SAMPLES[n].hide) !== -1; });
  check('masker: all 16 push-checker patterns are hidden on the page',
    leaked.length === 0 && (asOut.match(/\[redacted\]/g) || []).length >= SECRET_NAMES.length,
    'left readable, or with no sample: ' + (leaked.join(', ') || 'none') + ' | redacted runs: ' + (asOut.match(/\[redacted\]/g) || []).length);

  // The names alone let a pattern change in one list and not the other (review
  // 2026-11-07-133045, R27), so the two sources are held together too. The one
  // difference is the masker's broader url-with-credentials, on purpose.
  const listSources = function (rel, decl) {
    const src = fs.readFileSync(path.join(REPO, rel), 'utf-8');
    const start = src.indexOf(decl);
    const out = {};
    src.slice(start, src.indexOf('\n];', start)).split(/\bname: ["']/).slice(1).forEach(function (chunk) {
      const m = /^([a-z-]+)["'][\s\S]*?\bre: \/(.*)\/[a-z]*[, ]/.exec(chunk);
      if (m) out[m[1]] = m[2];
    });
    return out;
  };
  const maskerSources = listSources('.claude/scripts/render-html.js', 'const RECEIPT_SECRET_PATTERNS = [');
  const checkerSources = listSources('.claude/scripts/pre-push-check.js', 'const PATTERNS = [');
  const sourcesDiffer = SECRET_NAMES.filter(function (n) { return !maskerSources[n] || maskerSources[n] !== checkerSources[n]; });
  check('masker: the two lists hold the same patterns, the broader url-with-credentials apart',
    sourcesDiffer.join() === 'url-with-credentials', 'differ: ' + sourcesDiffer.join(', '));

  // The page prints the check above its output, and a check for a hardcoded key
  // often names that key (review 2026-11-07-133045, R5).
  const plainOut = path.join(rdir, 'plain.txt');
  fs.writeFileSync(plainOut, 'src/a.js:3\nexit 0\n', 'utf-8');
  const cmdKey = run('cmdkey', { title: 'T', groups: [{ label: 'code', findings: [
    finding('R1', { receipt: { cmd: 'grep -n ' + fakeKey + ' src/a.js', stdoutFile: plainOut } })] }] });
  const cmdShown = finds(island(cmdKey.html))[0].receipt.cmd || '';
  check('masker: a secret in the check command is hidden too',
    cmdKey.html.indexOf(fakeKey) === -1 && /^grep -n .*\[redacted\] src\/a\.js$/.test(cmdShown) && /redacted/.test(cmdKey.stderr), cmdShown);

  // An environment file has no quotes, and only known key shapes were hidden
  // (review 2026-11-07-133045, R6). Two tries each failed a fresh check on shapes
  // it listed, so the owner asked for a third, judged on exactly those shapes.
  // Code that only names a secret stays readable. A page keeps six lines.
  const envFile = path.join(rdir, 'env.txt');
  const envRun = function (lines) {
    fs.writeFileSync(envFile, lines.join('\n') + '\nexit 0\n', 'utf-8');
    const found = finds(island(run('env', { title: 'T', groups: [{ label: 'code', findings: [
      finding('R1', { receipt: { cmd: 'grep KEY .env', stdoutFile: envFile } })] }] }).html))[0];
    return found && found.receipt ? found.receipt.stdout : [];
  };
  const envCases = [
    ['API_KEY=abcd1234efgh5678', 'API_KEY=[redacted]'],
    ['DB_PASSWORD=hunter2hunter2', 'DB_PASSWORD=[redacted]'],
    ['token: abcd1234efgh5678', 'token: [redacted]'],
    ['SESSION_SECRET=onlylettershere', 'SESSION_SECRET=[redacted]'],
    ['DB_PASSWORD=pa$$w0rd123456', 'DB_PASSWORD=[redacted]'],
    ['SECRET=abc$defghijkl9', 'SECRET=[redacted]'],
    ['DB_PASSWORD=ab<cdefgh12345', 'DB_PASSWORD=[redacted]'],
    ['password=letmeinplease', 'password=[redacted]'],
    ['api_key=abcdefghijkl', 'api_key=[redacted]'],
    ['PRIVATE_KEY=abcdefghijkl', 'PRIVATE_KEY=[redacted]'],
    ['SECRET_KEY = abcd1234efgh5678', 'SECRET_KEY = [redacted]'],
    ["DB_PASSWORD=ab'cdefghijklmnop", 'DB_PASSWORD=[redacted]'],
    ['DB_PASSWORD=ab"cdefghijklmnop', 'DB_PASSWORD=[redacted]'],
    ['API_KEY=abc`defghijklmnop', 'API_KEY=[redacted]'],
    ["DB_PASSWORD=abcdefghij'klmnop", 'DB_PASSWORD=[redacted]'],
    ['secret_key=abcd1234efgh5678', 'secret_key=[redacted]'],
    ['aws_secret_access_key = wJalrXUtnFEMI/K7MDENG', 'aws_secret_access_key = [redacted]'],
    ['db_password_prod=hunter2hunter2', 'db_password_prod=[redacted]'],
    // Built from pieces since issue 325 widened the push check's key names, so
    // this file never trips the scanner (the strings are the same at run time).
    ['SECRET' + '_KEY="abcd1234efgh5678"', 'SECRET' + '_KEY="[redacted]"'],
    ["AWS_SECRET" + "_ACCESS_KEY='abcd1234efgh'", "AWS_SECRET" + "_ACCESS_KEY='[redacted]'"],
    ['MY_TOKEN_V2="abcd1234efgh"', 'MY_TOKEN_V2="[redacted]"'],
    ['PWD=/home/mayank/Projects', 'PWD=/home/mayank/Projects']
  ];
  const envMissed = [];
  for (let i = 0; i < envCases.length; i += 6) {
    const chunk = envCases.slice(i, i + 6);
    const shown = envRun(chunk.map(function (c) { return c[0]; }));
    chunk.forEach(function (c, k) { if (shown[k] !== c[1]) envMissed.push(c[0] + ' -> ' + shown[k]); });
  }
  check('masker: a value after a secret-sounding name is hidden in every listed shape, its name kept',
    envMissed.length === 0, envMissed.join(' | '));
  const codeLines = ['const token = getToken();', 'password: formData.password,', 'token = tokens[0];', 'MAX_TOKENS=4096', 'token=$API_TOKEN_2'];
  check('masker: code that only names a secret stays readable', envRun(codeLines).join('|') === codeLines.join('|'), envRun(codeLines).join('|'));

  // A key's body is plain base64 no pattern can tell from other text, and a page
  // keeps six lines, enough for a short key whole (review 2026-11-07-133045, R7).
  const begin = ['-----BEGIN EC', 'PRIVATE KEY-----'].join(' ');
  const finish = ['-----END EC', 'PRIVATE KEY-----'].join(' ');
  const keyFile = path.join(rdir, 'key.txt');
  fs.writeFileSync(keyFile, [begin, 'KeyBodyLineOne', 'KeyBodyLineTwo', finish, 'after the key'].join('\n') + '\nexit 0\n', 'utf-8');
  const keyShown = finds(island(run('keybody', { title: 'T', groups: [{ label: 'code', findings: [
    finding('R1', { receipt: { cmd: 'cat key.pem', stdoutFile: keyFile } })] }] }).html))[0].receipt.stdout.join('\n');
  check('masker: every line of a private key goes, and the line after it stays',
    keyShown.indexOf('KeyBody') === -1 && keyShown.indexOf('after the key') !== -1, keyShown);
  fs.writeFileSync(keyFile, '"private_key": "' + begin + '\\nKeyBodyInJson\\n' + finish + '\\n",\nexit 0\n', 'utf-8');
  const jsonKey = finds(island(run('keyjson', { title: 'T', groups: [{ label: 'code', findings: [
    finding('R1', { receipt: { cmd: 'cat sa.json', stdoutFile: keyFile } })] }] }).html))[0].receipt.stdout.join('\n');
  check('masker: a key held on one line goes whole', jsonKey.indexOf('KeyBodyInJson') === -1, jsonKey);
  const pgpBegin = ['-----BEGIN PGP', 'PRIVATE KEY BLOCK-----'].join(' ');
  const pgpFinish = ['-----END PGP', 'PRIVATE KEY BLOCK-----'].join(' ');
  fs.writeFileSync(keyFile, [pgpBegin, 'PgpBodyLine', pgpFinish, 'after the key'].join('\n') + '\nexit 0\n', 'utf-8');
  const pgpKey = finds(island(run('keypgp', { title: 'T', groups: [{ label: 'code', findings: [
    finding('R1', { receipt: { cmd: 'cat key.asc', stdoutFile: keyFile } })] }] }).html))[0].receipt.stdout.join('\n');
  check('masker: a PGP private key block goes the same way', pgpKey.indexOf('PgpBodyLine') === -1 && pgpKey.indexOf('PGP PRIVATE') === -1 && pgpKey.indexOf('after the key') !== -1, pgpKey);

  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// The cycle summary as a standing page (issue #163).
//
// The migration guard is the important one here. --name feeds both the output
// filename and the artifact index key, and the timestamped cycle pages already
// own the key "document". Had the standing page reused that name, --index-url
// would have returned an OLD cycle page's URL on the first upgraded run - the
// lookup happens before the publish, so the stale row would have won forever,
// on every repository that had ever published one.
// ---------------------------------------------------------------------------
function cycleStandingPageTests() {
  console.log('\ncycle summary as a standing page (issue #163)');
  const dir = tmpdir('cycle');

  function run(data, extraArgs) {
    const dataPath = path.join(dir, 'cycle-in.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    const r = spawnSync('node', [SCRIPT, '--shell', 'document', '--name', 'cycle',
      '--out-dir', dir, '--stable', '--data', dataPath].concat(extraArgs || []),
      { encoding: 'utf-8', cwd: dir });
    const out = (r.stdout || '').trim();
    return { status: r.status, stderr: r.stderr || '', path: out,
             html: out && fs.existsSync(out) ? fs.readFileSync(out, 'utf-8') : '' };
  }
  const island = function (html) { return JSON.parse(dataIsland(html)); };
  const cycle = function (title, pill, date, commits) {
    return { title: title, pill: pill, subtitle: date + ' &middot; window <code>a..b</code>',
             commitCount: commits, filesByCategory: { scripts: ['a.js', 'b.js'] } };
  };

  // --- the memory ---------------------------------------------------------
  const first = run(cycle('Earn the Second Sentence', 'v6.3.0', '2026-09-03', 9));
  const fd = island(first.html);
  check('the first cycle summary in a repository says so',
    /First cycle summary recorded/.test(fd.sinceLast || ''), fd.sinceLast);
  check('the cycle note counts saved checkpoints, the word the subtitle uses',
    /9 saved checkpoints across 2 files/.test(fd.sinceLast || ''), fd.sinceLast);
  check('the first run carries no log, because there is no earlier cycle',
    fd.cycleLog === undefined);

  const second = run(cycle('The Page That Can Go Empty', 'v6.3.1', '2026-09-04', 10));
  const sd = island(second.html);
  check('the standing page replaces rather than accumulating',
    first.path === second.path && fs.readdirSync(dir).filter(function (n) {
      return /^cycle.*\.html$/.test(n); }).length === 1);
  check('the second run names what the page previously showed',
    /Since you last opened this page/.test(sd.sinceLast) &&
    /Earn the Second Sentence/.test(sd.sinceLast), sd.sinceLast);
  check('the replaced cycle becomes the newest log entry',
    sd.cycleLog.length === 1 && sd.cycleLog[0].line === 'Earn the Second Sentence' &&
    sd.cycleLog[0].pill === 'v6.3.0' && sd.cycleLog[0].date === '2026-09-03',
    JSON.stringify(sd.cycleLog));

  const third = island(run(cycle('The Standing Cycle Page', 'v6.3.2', '2026-09-05', 4)).html);
  check('the log accumulates newest first',
    third.cycleLog.map(function (e) { return e.pill; }).join() === 'v6.3.1,v6.3.0',
    JSON.stringify(third.cycleLog));

  // --- the cap ------------------------------------------------------------
  for (let i = 1; i <= 15; i++) run(cycle('Cycle ' + i, 'v9.0.' + i, '2026-10-01', 1));
  const capped = island(fs.readFileSync(path.join(dir, 'cycle.html'), 'utf-8'));
  check('the running log is capped at 12 entries',
    capped.cycleLog.length === 12, String(capped.cycleLog.length));
  check('the cap drops the oldest, not the newest',
    capped.cycleLog[0].line === 'Cycle 14' && capped.cycleLog[11].line === 'Cycle 3',
    capped.cycleLog[0].line + ' .. ' + capped.cycleLog[11].line);

  // --- the three prior states stay distinct -------------------------------
  fs.writeFileSync(path.join(dir, 'cycle.html'), 'not html at all', 'utf-8');
  const damaged = island(run(cycle('After Damage', 'v9.9.9', '2026-10-20', 3)).html);
  check('an unreadable prior page is not reported as a first run',
    /could not be read/.test(damaged.sinceLast) && !/First cycle summary/.test(damaged.sinceLast),
    damaged.sinceLast);

  // A page whose title was never set to a real cycle name contributes nothing:
  // "Cycle Summary" in a history list tells the reader nothing.
  fs.rmSync(path.join(dir, 'cycle.html'), { force: true });
  run(cycle('Cycle Summary', 'v0.0.1', '2026-10-21', 1));
  const afterGeneric = island(run(cycle('Real Name', 'v0.0.2', '2026-10-22', 1)).html);
  check('a generic "Cycle Summary" title is not logged as a cycle',
    afterGeneric.cycleLog === undefined, JSON.stringify(afterGeneric.cycleLog));

  // --- the renderer owns cycleLog and sinceLast ---------------------------
  fs.rmSync(path.join(dir, 'cycle.html'), { force: true });
  const supplied = island(run(Object.assign(cycle('Supplied', 'v1.0.0', '2026-10-23', 1), {
    sinceLast: 'PAYLOAD SAYS SO',
    cycleLog: [{ date: '1999-01-01', pill: 'vX', line: 'Invented' }]
  })).html);
  check('a payload cannot author sinceLast',
    supplied.sinceLast !== 'PAYLOAD SAYS SO', supplied.sinceLast);
  check('a payload cannot inject a cycle log',
    supplied.cycleLog === undefined, JSON.stringify(supplied.cycleLog));

  // --- the malformed diagram never takes the page with it -----------------
  // The shell drops it at render time in the browser; what is asserted here is
  // that the renderer passes it through untouched and the page still writes.
  fs.rmSync(path.join(dir, 'cycle.html'), { force: true });
  const bad = run(Object.assign(cycle('Bad Diagram', 'v1.0.1', '2026-10-24', 1),
    { diagram: '<svg viewBox="0 0 10 10"><rect' }));
  check('a malformed diagram still renders a page',
    bad.status === 0 && bad.html.length > 0 && /Bad Diagram/.test(bad.html));

  // --- the migration guard ------------------------------------------------
  // A repository upgrading from 6.3.1 carries index rows named "document",
  // pointing at its old timestamped cycle pages. The standing page must NOT
  // resolve to one of them, or it would update an old cycle's page forever
  // instead of publishing its own - and a cycle page the user had shared would
  // silently start showing a different cycle. This is why the standing page is
  // named `cycle` and not `document`.
  const repo = path.join(dir, 'upgraded');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });

  ['document-2026-06-11-071022.html', 'document-2026-09-03-083544.html'].forEach(function (mirror, i) {
    execFileSync('node', [SCRIPT, '--index-add', '--type', 'document', '--name', 'document',
      '--local', path.join('artifacts/html', mirror),
      '--url', 'https://example.com/old-cycle-' + i],
      { cwd: repo, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  });

  const legacy = execFileSync('node', [SCRIPT, '--index-url', '--name', 'document'],
    { cwd: repo, encoding: 'utf-8' }).trim();
  check('the legacy "document" key still resolves to its newest old page',
    legacy === 'https://example.com/old-cycle-1', legacy);

  const migrated = execFileSync('node', [SCRIPT, '--index-url', '--name', 'cycle'],
    { cwd: repo, encoding: 'utf-8' }).trim();
  check('the standing page name resolves to nothing, so no old page is taken over',
    migrated === '', migrated);

  // --- a timestamped run has no predecessor, so it gets no memory ---------
  const dataPath = path.join(dir, 'ts.json');
  fs.writeFileSync(dataPath, JSON.stringify(cycle('Timestamped', 'v1.0.2', '2026-10-25', 1)), 'utf-8');
  const ts = spawnSync('node', [SCRIPT, '--shell', 'document', '--name', 'cycle-ts',
    '--out-dir', dir, '--data', dataPath], { encoding: 'utf-8', cwd: dir });
  const tsIsland = island(fs.readFileSync((ts.stdout || '').trim(), 'utf-8'));
  check('a run without --stable gets no sinceLast and no log',
    tsIsland.sinceLast === undefined && tsIsland.cycleLog === undefined);

  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Issue #237: cycles running in parallel worktrees overwrote one standing
// page, and a worktree render started from nothing because the page it
// replaced was read from the worktree's own (empty) artifacts/html/. The
// review page is now one page per branch, as the cycle page is since #269,
// and both live in the MAIN copy's artifacts/html/ whichever working copy
// renders them, so a removed worktree takes neither with it.
// Own temp repo with a real branch worktree, and every command runs inside
// it, so nothing here can reach this repository's own artifacts/html/; the
// last case proves that rather than assuming it.
// ---------------------------------------------------------------------------
function issue237Tests() {
  console.log('\nstanding pages per branch, kept in the main copy (issue #237)');
  const realDir = path.join(REPO, 'artifacts', 'html');
  function realState() {
    const idx = path.join(realDir, 'index.jsonl');
    const stat = function (f) { const p = path.join(realDir, f); return fs.existsSync(p) ? fs.statSync(p).mtimeMs : -1; };
    return JSON.stringify({
      indexLines: fs.existsSync(idx) ? fs.readFileSync(idx, 'utf-8').split('\n').length : -1,
      review: stat('review.html'), cycle: stat('cycle.html')
    });
  }
  const realBefore = realState();

  const root = tmpdir('237');
  const main = path.join(root, 'main');
  const pages = path.join(main, 'artifacts', 'html');
  fs.mkdirSync(main);
  function git(cwd, args) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  function run(cwd, args) {
    const r = spawnSync('node', [SCRIPT].concat(args), { cwd: cwd, encoding: 'utf-8' });
    return { status: r.status, out: (r.stdout || '').trim(), err: r.stderr || '' };
  }
  let n = 0;
  function renderIn(cwd, shell, name, data, extraArgs) {
    const dataPath = path.join(root, 'in-' + (++n) + '.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    return run(cwd, ['--shell', shell, '--name', name, '--stable', '--data', dataPath].concat(extraArgs || []));
  }
  const island = function (file) { return JSON.parse(dataIsland(fs.readFileSync(file, 'utf-8'))); };
  const review = function (what) {
    return { title: 'Review', lenses: ['code'], reviewedFiles: ['a.js'],
             groups: [{ label: 'code', findings: [{ id: 'R1', severity: 'warn', specialist: 'code',
               what: what, fix: 'Fix it.', file: { relPath: 'a.js', line: 1 } }] }] };
  };
  const cycle = function (title) {
    return { title: title, pill: 'v1', subtitle: '2026-10-14 &middot; window <code>a..b</code>', commitCount: 1 };
  };

  try {
    git(main, ['init', '-q', '-b', 'main']);
    git(main, ['config', 'user.email', 't@example.com']);
    git(main, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(main, 'README.md'), 'x\n');
    git(main, ['add', '.']);
    git(main, ['commit', '-qm', 'init']);
    const wt = path.join(root, 'wt');
    git(main, ['worktree', 'add', '-q', '-b', 'wt-237', wt]);
    const branchPage = path.join(pages, 'review-wt-237.html');
    // --standing answers "which page, does it exist, how much is open, where
    // is it hosted" in one JSON line, for the review prompts' gate and /merge.
    const standing = function (cwd, args) {
      const r = run(cwd, ['--standing'].concat(args));
      try { return JSON.parse(r.out); } catch (e) { return { unparsed: r.out + r.err }; }
    };
    const none = standing(wt, ['--name', 'review']);
    check('237 standing: no page yet prints exists false and open 0',
          none.name === 'review-wt-237' && none.exists === false && none.open === 0 && none.url === '',
          JSON.stringify(none));

    // The default branch keeps today's page and name.
    const onMain = renderIn(main, 'review', 'review', review('Main finding.'));
    check('237: the default branch still writes review.html',
          onMain.status === 0 && onMain.out === path.join(pages, 'review.html'), onMain.out + onMain.err);
    const mainBytes = fs.existsSync(path.join(pages, 'review.html')) ? fs.readFileSync(path.join(pages, 'review.html'), 'utf-8') : '';

    // A branch writes its own page, into the main copy.
    const onBranch = renderIn(wt, 'review', 'review', review('Branch finding.'));
    check('237: a worktree review render writes review-<branch>.html in the main copy',
          onBranch.status === 0 && onBranch.out === branchPage &&
          !fs.existsSync(path.join(wt, 'artifacts', 'html')), onBranch.out + onBranch.err);
    check('237: the main copy\'s review.html is untouched by a worktree render',
          mainBytes !== '' && fs.readFileSync(path.join(pages, 'review.html'), 'utf-8') === mainBytes);
    const titled = fs.existsSync(branchPage) ? fs.readFileSync(branchPage, 'utf-8') : '';
    check('237: a branch page names its branch in its title',
          titled.indexOf('<title>Review - wt-237</title>') !== -1, (titled.match(/<title>[^<]*<\/title>/) || ['(none)'])[0]);
    renderIn(wt, 'review', 'review', review('Branch finding.'));
    const again = fs.existsSync(branchPage) ? fs.readFileSync(branchPage, 'utf-8') : '';
    check('237: a second render on the branch names the branch once',
          again.indexOf('<title>Review - wt-237</title>') !== -1, (again.match(/<title>[^<]*<\/title>/) || ['(none)'])[0]);

    // The prompts pass --out-dir artifacts/html explicitly; it must behave like
    // the default. Any other folder keeps the plain name and the given folder.
    const explicitStd = renderIn(wt, 'review', 'review', review('Branch finding.'), ['--out-dir', 'artifacts/html']);
    check('237: --out-dir artifacts/html given explicitly behaves like the default',
          explicitStd.out === branchPage, explicitStd.out + explicitStd.err);
    const elsewhere = path.join(root, 'elsewhere');
    const explicitTmp = renderIn(wt, 'review', 'review', review('Branch finding.'), ['--out-dir', elsewhere]);
    check('237: an explicit --out-dir keeps the plain name and folder',
          explicitTmp.out === path.join(elsewhere, 'review.html'), explicitTmp.out + explicitTmp.err);

    // The cycle page follows the same branch rule since #269: a worktree's
    // render writes its branch's page, starting from the main copy's log.
    renderIn(main, 'document', 'cycle', cycle('Main Cycle'));
    const wtCycle = renderIn(wt, 'document', 'cycle', cycle('Worktree Cycle'));
    const log = wtCycle.out === path.join(pages, 'cycle-wt-237.html') ? island(wtCycle.out).cycleLog : null;
    check('237: a worktree cycle render keeps the main copy\'s cycle log',
          Array.isArray(log) && log.length >= 1 && log[0].line === 'Main Cycle',
          wtCycle.out + ' ' + JSON.stringify(log) + wtCycle.err);

    // The index keys a branch's page by the branch's name, from both sides,
    // and a worktree may record the main-copy file it rendered.
    const addWt = run(wt, ['--index-add', '--type', 'review', '--name', 'review',
                           '--local', branchPage, '--url', 'https://example.com/wt']);
    const addMain = run(main, ['--index-add', '--type', 'review', '--name', 'review',
                               '--local', path.join(pages, 'review.html'), '--url', 'https://example.com/main']);
    const rows = fs.readFileSync(path.join(pages, 'index.jsonl'), 'utf-8').trim().split('\n').map(JSON.parse);
    const fromWt = run(wt, ['--index-url', '--name', 'review']).out;
    const fromMain = run(main, ['--index-url', '--name', 'review']).out;
    check('237: --index-add and --index-url with --name review use the branch\'s name',
          addWt.status === 0 && addMain.status === 0 &&
          rows.some(function (r) { return r.name === 'review-wt-237' && r.url === 'https://example.com/wt'; }) &&
          fromWt === 'https://example.com/wt' && fromMain === 'https://example.com/main',
          JSON.stringify({ addWt: addWt.err, fromWt: fromWt, fromMain: fromMain, names: rows.map(function (r) { return r.name; }) }));

    const here = standing(wt, ['--name', 'review']);
    const onMainStanding = standing(main, ['--name', 'review']);
    check('237 standing: without --branch it answers for the current branch',
          here.name === 'review-wt-237' && here.file === branchPage && here.exists === true &&
          onMainStanding.name === 'review' && onMainStanding.file === path.join(pages, 'review.html'),
          JSON.stringify([here, onMainStanding]));
    const cyc = standing(wt, ['--name', 'cycle']);
    check('237 standing: the cycle page reports its file with open null',
          cyc.name === 'cycle-wt-237' && cyc.file === path.join(pages, 'cycle-wt-237.html') && cyc.exists === true && cyc.open === null,
          JSON.stringify(cyc));

    // A detached checkout never writes the main page.
    const det = path.join(root, 'det');
    git(main, ['worktree', 'add', '-q', '--detach', det, 'HEAD']);
    const sha = git(det, ['rev-parse', '--short', 'HEAD']);
    const onDetached = renderIn(det, 'review', 'review', review('Detached finding.'));
    check('237: a detached checkout writes review-detached-<short sha>.html',
          onDetached.out === path.join(pages, 'review-detached-' + sha + '.html'), onDetached.out + onDetached.err);
    git(main, ['worktree', 'remove', '--force', det]);

    // The point of the main-copy home: removing the worktree keeps the page.
    git(main, ['worktree', 'remove', '--force', wt]);
    check('237: a branch page survives git worktree remove', fs.existsSync(branchPage));
    // /merge asks from the main copy, after the branch's worktree is gone.
    const landed = standing(main, ['--name', 'review', '--branch', 'wt-237']);
    check('237 standing: --branch finds a worktree\'s page from the main copy',
          landed.name === 'review-wt-237' && landed.file === branchPage && landed.exists === true &&
          landed.open === 1 && landed.url === 'https://example.com/wt', JSON.stringify(landed));
  } catch (e) {
    check('issue 237 tests ran without an exception', false, e.message);
  }

  check('237: this repository\'s own artifacts/html is untouched by the cases',
        realState() === realBefore, realBefore + ' -> ' + realState());
  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Issue #269: the cycle page was one shared log for the whole repository, so
// worktrees running cycles on the same day replaced each other's headline on
// one link, and a publish was refused when the live page came from another
// session. The cycle page now follows the review page's branch rule: `cycle`
// on the default branch, `cycle-<branch>` elsewhere. A branch's first page
// starts from the main page, so it inherits the log and the open doc
// mismatches, but never the main page's hosted link.
// ---------------------------------------------------------------------------
function issue269CycleTests() {
  console.log('\nthe cycle page per branch (issue #269)');
  const root = tmpdir('269');
  const main = path.join(root, 'main');
  const pages = path.join(main, 'artifacts', 'html');
  fs.mkdirSync(main);
  function git(cwd, args) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  function run(cwd, args) {
    const r = spawnSync('node', [SCRIPT].concat(args), { cwd: cwd, encoding: 'utf-8' });
    return { status: r.status, out: (r.stdout || '').trim(), err: r.stderr || '' };
  }
  let n = 0;
  function renderIn(cwd, data) {
    const dataPath = path.join(root, 'in-' + (++n) + '.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    return run(cwd, ['--shell', 'document', '--name', 'cycle', '--stable', '--data', dataPath]);
  }
  const island = function (file) { return fs.existsSync(file) ? JSON.parse(dataIsland(fs.readFileSync(file, 'utf-8'))) : {}; };
  const standing = function (cwd) {
    const r = run(cwd, ['--standing', '--name', 'cycle']);
    try { return JSON.parse(r.out); } catch (e) { return { unparsed: r.out + r.err }; }
  };
  const cycle = function (title, extra) {
    return Object.assign({ title: title, pill: 'v1', subtitle: '2026-10-22 &middot; window <code>a..b</code>', commitCount: 1 }, extra || {});
  };
  const M = { doc: 'docs/usage.md', docLine: 5, docText: 'the main page says so', code: 'src/a.js',
              codeLine: 1, codeText: 'return 1;', why: 'Reported on main.' };

  try {
    git(main, ['init', '-q', '-b', 'main']);
    git(main, ['config', 'user.email', 't@example.com']);
    git(main, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(main, 'README.md'), 'x\n');
    git(main, ['add', '.']);
    git(main, ['commit', '-qm', 'init']);

    // The main page: two cycles in its log, one open mismatch, a hosted link.
    const mainPage = path.join(pages, 'cycle.html');
    renderIn(main, cycle('Older Main Cycle'));
    renderIn(main, cycle('Main Cycle', { docMismatches: [M] }));
    run(main, ['--index-add', '--type', 'document', '--name', 'cycle', '--local', mainPage,
               '--url', 'https://example.com/main-cycle']);
    const mainBytes = fs.existsSync(mainPage) ? fs.readFileSync(mainPage, 'utf-8') : '';
    const wt = path.join(root, 'wt');
    const wt2 = path.join(root, 'wt2');
    git(main, ['worktree', 'add', '-q', '-b', 'wt-269', wt]);
    git(main, ['worktree', 'add', '-q', '-b', 'wt-269b', wt2]);
    const branchPage = path.join(pages, 'cycle-wt-269.html');

    const first = renderIn(wt, cycle('Branch Cycle'));
    const firstHtml = fs.existsSync(branchPage) ? fs.readFileSync(branchPage, 'utf-8') : '';
    check('a branch renders its own cycle page and leaves the main page as it was',
      first.status === 0 && first.out === branchPage && mainBytes !== '' &&
      fs.readFileSync(mainPage, 'utf-8') === mainBytes && firstHtml !== '' && firstHtml.indexOf('<!-- hosted:') === -1,
      first.out + first.err);
    const fd = island(branchPage);
    check('a branch\'s first cycle page starts from the main page\'s log and open mismatches',
      isArr(fd.cycleLog) && fd.cycleLog.length === 2 && fd.cycleLog[0].line === 'Main Cycle' &&
      fd.cycleLog[1].line === 'Older Main Cycle' &&
      isArr(fd.docMismatches) && fd.docMismatches.length === 1 && fd.docMismatches[0].docText === M.docText &&
      /First cycle summary on branch wt-269/.test(fd.sinceLast || ''),
      JSON.stringify({ log: fd.cycleLog, mismatches: fd.docMismatches, since: fd.sinceLast }));
    renderIn(wt, cycle('Second Branch Cycle'));
    const sd = island(branchPage);
    check('269: a second render on a branch reads its own page, not the main page',
      isArr(sd.cycleLog) && sd.cycleLog[0].line === 'Branch Cycle' && /Since you last opened/.test(sd.sinceLast || ''),
      JSON.stringify({ log: sd.cycleLog, since: sd.sinceLast }));

    const st = standing(wt2);
    check('standing on a branch with no cycle page yet lists the main page\'s open mismatches',
      st.name === 'cycle-wt-269b' && st.file === path.join(pages, 'cycle-wt-269b.html') && st.exists === false &&
      st.url === '' && isArr(st.mismatches) && st.mismatches.length === 1 && st.mismatches[0].docText === M.docText,
      JSON.stringify(st));

    run(wt, ['--index-add', '--type', 'document', '--name', 'cycle', '--local', branchPage,
             '--url', 'https://example.com/branch-cycle']);
    const lookups = { wt: run(wt, ['--index-url', '--name', 'cycle']).out,
                      main: run(main, ['--index-url', '--name', 'cycle']).out,
                      wt2: run(wt2, ['--index-url', '--name', 'cycle']).out };
    check('the index lookup for cycle on a branch finds only that branch\'s page',
      lookups.wt === 'https://example.com/branch-cycle' && lookups.main === 'https://example.com/main-cycle' &&
      lookups.wt2 === '', JSON.stringify(lookups));

    git(main, ['worktree', 'remove', '--force', wt]);
    git(main, ['worktree', 'remove', '--force', wt2]);
  } catch (e) {
    check('issue 269 cycle tests ran without an exception', false, e.message);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Issue #269, the other half: when a branch lands, /merge folds its cycle
// page into the main page with --fold-cycle, so the main page stays the
// history of everything that landed. The branch's cycles join the main log,
// the mismatches it found join the main page, the ones it fixed close there,
// and one the main page closed meanwhile never comes back. The main page keeps
// its headline and its hosted stamp, and the branch page is marked folded, so
// a later cycle on a reused branch name starts again from the main page.
// ---------------------------------------------------------------------------
function issue269FoldTests() {
  console.log('\nfolding a landed branch\'s cycle page into the main page (issue #269)');
  const root = tmpdir('269fold');
  function git(cwd, args) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  function run(cwd, args) {
    const r = spawnSync('node', [SCRIPT].concat(args), { cwd: cwd, encoding: 'utf-8' });
    return { status: r.status, out: (r.stdout || '').trim(), err: r.stderr || '' };
  }
  let n = 0;
  function renderIn(cwd, data) {
    const dataPath = path.join(root, 'in-' + (++n) + '.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    return run(cwd, ['--shell', 'document', '--name', 'cycle', '--stable', '--data', dataPath]);
  }
  const island = function (file) { return fs.existsSync(file) ? JSON.parse(dataIsland(fs.readFileSync(file, 'utf-8'))) : {}; };
  const fold = function (cwd, branch) {
    const r = run(cwd, ['--fold-cycle', '--branch', branch]);
    try { return Object.assign(JSON.parse(r.out), { status: r.status }); } catch (e) { return { status: r.status, unparsed: r.out + r.err }; }
  };
  const cycle = function (title, extra) {
    return Object.assign({ title: title, pill: 'v1', subtitle: '2026-10-22 &middot; window <code>a..b</code>', commitCount: 1 }, extra || {});
  };
  const item = function (docText) {
    return { doc: 'docs/usage.md', docLine: 5, docText: docText, code: 'src/a.js', codeLine: 1, codeText: 'return 1;', why: 'Seen.' };
  };
  const keyOf = function (m) { return m.doc + '\n' + m.docText; };
  const lines = function (d) { return (d.cycleLog || []).map(function (e) { return e.line; }); };
  const keys = function (d) { return (d.docMismatches || []).map(function (m) { return m.key; }); };
  function repo(name) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    git(dir, ['init', '-q', '-b', 'main']);
    git(dir, ['config', 'user.email', 't@example.com']);
    git(dir, ['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-qm', 'init']);
    return dir;
  }

  try {
    const main = repo('main');
    const pages = path.join(main, 'artifacts', 'html');
    const mainPage = path.join(pages, 'cycle.html');
    const stampMain = function () {
      run(main, ['--index-add', '--type', 'document', '--name', 'cycle', '--local', mainPage, '--url', 'https://example.com/main-cycle']);
    };
    // M is fixed on the branch, N is closed on main after the branch started
    // from it, and F is found on the branch.
    const M = item('fixed on the branch'), N = item('closed on main meanwhile'), F = item('found on the branch');
    renderIn(main, cycle('Main Cycle', { docMismatches: [M, N] }));
    const wt = path.join(root, 'wt');
    git(main, ['worktree', 'add', '-q', '-b', 'wt-fold', wt]);
    const branchPage = path.join(pages, 'cycle-wt-fold.html');
    renderIn(wt, cycle('Branch Cycle One', { docMismatches: [F], docMismatchesFixed: [keyOf(M)] }));
    renderIn(wt, cycle('Branch Cycle Two'));
    renderIn(main, cycle('Main Cycle Two', { docMismatchesFixed: [keyOf(N)] }));
    stampMain();

    const first = fold(main, 'wt-fold');
    const md = island(mainPage);
    const mainHtml = fs.existsSync(mainPage) ? fs.readFileSync(mainPage, 'utf-8') : '';
    check('folding a landed branch adds its cycles to the main log and keeps the main headline',
      first.status === 0 && first.folded === 2 && md.title === 'Main Cycle Two' &&
      lines(md).indexOf('Branch Cycle Two') !== -1 && lines(md).indexOf('Branch Cycle One') !== -1 &&
      lines(md).filter(function (l) { return l === 'Main Cycle'; }).length === 1,
      JSON.stringify({ result: first, title: md.title, log: lines(md) }));
    check('folding carries the branch\'s open mismatches onto the main page',
      first.mismatches === 1 && keys(md).indexOf(keyOf(F)) !== -1, JSON.stringify({ result: first, keys: keys(md) }));
    check('folding closes on the main page a mismatch the branch fixed',
      first.closed === 1 && keys(md).indexOf(keyOf(M)) === -1, JSON.stringify({ result: first, keys: keys(md) }));
    // Both of these also hold when no fold ran at all, so each first asks that it did.
    check('269 fold: a mismatch the main page closed after the branch started never comes back',
      first.status === 0 && first.folded > 0 && keys(md).indexOf(keyOf(N)) === -1, JSON.stringify(keys(md)));
    check('folding keeps the main page\'s hosted stamp',
      first.status === 0 && first.folded > 0 && lines(md).indexOf('Branch Cycle Two') !== -1 &&
      mainHtml.split('\n')[0] === '<!-- hosted: https://example.com/main-cycle -->' &&
      md.docMismatchesSeeded === undefined && md.docMismatchesClosed === undefined && md.foldedAt === undefined,
      mainHtml.split('\n')[0]);

    const again = fold(main, 'wt-fold');
    check('folding the same branch twice adds nothing the second time',
      again.status === 0 && again.folded === 0 && again.mismatches === 0 && again.closed === 0 &&
      JSON.stringify(lines(island(mainPage))) === JSON.stringify(lines(md)), JSON.stringify(again));

    renderIn(wt, cycle('Branch Cycle Three'));
    const restarted = island(branchPage);
    check('a branch page that was folded starts again from the main page on its next render',
      /First cycle summary on branch wt-fold/.test(restarted.sinceLast || '') && lines(restarted)[0] === 'Main Cycle Two' &&
      restarted.foldedAt === undefined, JSON.stringify({ since: restarted.sinceLast, log: lines(restarted) }));

    const slashWt = path.join(root, 'slash');
    git(main, ['worktree', 'add', '-q', '-b', 'feature/x', slashWt]);
    renderIn(slashWt, cycle('Slash Cycle'));
    const slash = fold(main, 'feature/x');
    check('folding a branch whose name has a slash finds its page',
      slash.status === 0 && slash.folded === 1 && lines(island(mainPage)).indexOf('Slash Cycle') !== -1 &&
      !fs.existsSync(path.join(pages, 'cycle-feature')), JSON.stringify(slash));

    const nothing = fold(main, 'no-such-branch');
    check('269 fold: a branch with no cycle page folds nothing',
      nothing.status === 0 && nothing.folded === 0 && nothing.mismatches === 0, JSON.stringify(nothing));

    // A repository whose main page does not exist yet: the branch's page
    // becomes the main page, without the branch's own hosted link.
    const bare = repo('bare');
    const barePages = path.join(bare, 'artifacts', 'html');
    const bareWt = path.join(root, 'bare-wt');
    git(bare, ['worktree', 'add', '-q', '-b', 'only', bareWt]);
    renderIn(bareWt, cycle('Only Cycle', { docMismatches: [F] }));
    run(bareWt, ['--index-add', '--type', 'document', '--name', 'cycle', '--local', path.join(barePages, 'cycle-only.html'),
                 '--url', 'https://example.com/only-cycle']);
    const made = fold(bare, 'only');
    const bareMain = path.join(barePages, 'cycle.html');
    const bd = island(bareMain);
    const bareHtml = fs.existsSync(bareMain) ? fs.readFileSync(bareMain, 'utf-8') : '';
    check('269 fold: with no main page yet the branch\'s page becomes the main page, without its hosted link',
      made.status === 0 && bd.title === 'Only Cycle' && keys(bd).indexOf(keyOf(F)) !== -1 &&
      bareHtml.indexOf('<!-- hosted:') === -1 && bd.docMismatchesSeeded === undefined && bd.foldedAt === undefined,
      JSON.stringify({ made: made, title: bd.title, first: bareHtml.split('\n')[0] }));
  } catch (e) {
    check('issue 269 fold tests ran without an exception', false, e.message);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Review of #237, R2: inside a git submodule the shared git folder is the
// superproject's .git/modules/<name>, so "the parent of the common folder" was
// .git/modules itself, one folder every submodule shares: the index and, since
// #237, the standing pages landed there and overwrote each other. The main
// copy of a submodule is the folder git records as its core.worktree.
// ---------------------------------------------------------------------------
function submoduleRootTest() {
  console.log('\nstanding pages inside a git submodule (review of #237, R2)');
  const root = tmpdir('237sub');
  function git(cwd, args) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  try {
    for (const name of ['sub', 'super']) {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      git(dir, ['init', '-q', '-b', 'main']);
      git(dir, ['-c', 'user.email=t@example.com', '-c', 'user.name=Test', 'commit', '-q', '--allow-empty', '-m', 'init']);
    }
    const sup = path.join(root, 'super');
    git(sup, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', path.join(root, 'sub'), 's1']);
    const s1 = path.join(sup, 's1');
    const dataPath = path.join(root, 'in.json');
    fs.writeFileSync(dataPath, JSON.stringify({ title: 'Review' }), 'utf-8');
    const r = spawnSync('node', [SCRIPT, '--shell', 'review', '--name', 'review', '--stable', '--data', dataPath],
      { cwd: s1, encoding: 'utf-8' });
    const out = (r.stdout || '').trim();
    check('237 submodule: a standing page rendered in a submodule lands in that submodule',
          out === path.join(s1, 'artifacts', 'html', 'review.html'), out + (r.stderr || ''));
    const idx = spawnSync('node', [SCRIPT, '--index-add', '--type', 'review', '--name', 'review',
      '--url', 'https://example.com/s1'], { cwd: s1, encoding: 'utf-8' });
    check('237 submodule: its index is the submodule\'s own',
          (idx.stdout || '').trim() === path.join(s1, 'artifacts', 'html', 'index.jsonl'),
          (idx.stdout || '').trim() + (idx.stderr || ''));
  } catch (e) {
    check('submodule test set up a superproject and a submodule', false, e.message);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Review of #237, R3: a branch's page name must be its own. Sanitizing turns
// `feature/x` and `feature-x` into one file name, a branch named
// `detached-<sha>` would take a detached checkout's page, and a branch named
// `orchestrator` lands on `review-orchestrator`, a name older timestamped
// reviews already recorded, so the lookup handed back one of their pages.
// ---------------------------------------------------------------------------
function branchNameCollisionTest() {
  console.log('\nbranch page names stay unique (review of #237, R3)');
  const root = tmpdir('237names');
  const main = path.join(root, 'main');
  const pages = path.join(main, 'artifacts', 'html');
  fs.mkdirSync(main);
  function git(cwd, args) {
    return execFileSync('git', args, { cwd: cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  function run(cwd, args) {
    const r = spawnSync('node', [SCRIPT].concat(args), { cwd: cwd, encoding: 'utf-8' });
    return { status: r.status, out: (r.stdout || '').trim(), err: r.stderr || '' };
  }
  const standing = function (branch) {
    const r = run(main, ['--standing', '--name', 'review', '--branch', branch]);
    try { return JSON.parse(r.out); } catch (e) { return { unparsed: r.out + r.err }; }
  };
  try {
    git(main, ['init', '-q', '-b', 'main']);
    git(main, ['-c', 'user.email=t@example.com', '-c', 'user.name=Test', 'commit', '-q', '--allow-empty', '-m', 'init']);
    const slash = standing('feature/x');
    const hyphen = standing('feature-x');
    check('237 names: feature/x and feature-x get different pages',
          typeof slash.name === 'string' && typeof hyphen.name === 'string' && slash.name !== hyphen.name,
          JSON.stringify([slash.name, hyphen.name]));
    const sha = git(main, ['rev-parse', '--short', 'HEAD']);
    const lookalike = standing('detached-' + sha);
    check('237 names: a branch named detached-<sha> does not take a detached checkout\'s page',
          typeof lookalike.name === 'string' && lookalike.name !== 'review-detached-' + sha, JSON.stringify(lookalike));

    // An older timestamped review recorded under the name the branch maps to.
    run(main, ['--index-add', '--type', 'review', '--name', 'review-orchestrator',
               '--local', path.join(pages, 'review-orchestrator-2026-01-01-000000.html'), '--url', 'https://example.com/old']);
    const wt = path.join(root, 'wt');
    git(main, ['worktree', 'add', '-q', '-b', 'orchestrator', wt]);
    const lookup = run(wt, ['--index-url', '--name', 'review']).out;
    const orch = standing('orchestrator');
    check('237 names: a branch page ignores older records under the same name',
          lookup === '' && orch.url === '', JSON.stringify({ lookup: lookup, standing: orch }));
    git(main, ['worktree', 'remove', '--force', wt]);
  } catch (e) {
    check('branch name test set up a git repo', false, e.message);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

hardeningTests();
themeContrastTests();
findingContractTests();
issue162Tests();
cycle162ReviewTests();
// ---------------------------------------------------------------------------
// 248 time page: "Where the time went" on the cycle page (issue #248)
//
// The cycle page carries the two scripts' outputs as they print them:
// timeBreakdown.cycle is correction-ledger.js --cycle-time, and
// timeBreakdown.testCost is run-checks.js --history. The section shows numbers
// only, built as text: a value that is not a number is dropped, never drawn.
// ---------------------------------------------------------------------------
function timePageTests() {
  console.log('\n248 time page');
  const dir = tmpdir('timepage');
  let n = 0;
  const page = function (timeBreakdown) {
    const data = { title: 'Time Page Cycle', whatShipped: 'Something shipped.' };
    if (timeBreakdown !== undefined) data.timeBreakdown = timeBreakdown;
    const p = path.join(dir, 'd' + (++n) + '.json');
    fs.writeFileSync(p, JSON.stringify(data), 'utf-8');
    const out = execFileSync('node', [SCRIPT, '--shell', 'document', '--name', 'time-' + n, '--out-dir', dir, '--data', p],
      { encoding: 'utf-8', cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return renderDom(fs.readFileSync(out, 'utf-8'));
  };
  // Shaped exactly as the two scripts print them.
  const cycle = {
    window: { start: '2026-10-15T01:45:28.572Z', end: '2026-10-15T02:29:18.344Z', ms: 2629772, from: 'previous-document' },
    ms: { claude: 1551777, tests: 61550, agents: 115175, waiting: 0, away: 901270 },
    counts: { turns: 2, testRuns: 7, agents: 2, backgroundAgents: 0, quiet: 1, sessions: 1 }
  };
  const testCost = { since: '2026-10-15T01:45:28.572Z', runs: 2, skipped: 1, totalMs: 330000, latestMs: 170000, baselineMs: 160000, grew: [] };
  const text = function (dom) { return dom.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '); };

  const full = text(page({ cycle: cycle, testCost: testCost }));
  check('248 time page: the section shows each category\'s time and share',
    /Where the time went/.test(full) && /Claude working: 26 min \(59%\)/.test(full) && /Tests: 1\.0 min/.test(full)
      && /Helper agents: 1\.9 min/.test(full) && /Waiting on you: 0 s/.test(full) && /Away \(gaps over 15 min\): 15 min/.test(full),
    full.slice(0, 600));
  check('248 time page: the counts read as plain sentences',
    /7 test and check runs/.test(full) && /2 helper agents/.test(full) && /2 messages from you/.test(full) && /1 quiet stretch over 2\.5 minutes/.test(full),
    full.slice(0, 600));
  // Issue #249: "test runs" counted every checks-runner call, and the quiet
  // count matched no row above it, so each count now says what it counts.
  check('249 time page: the counts say what they count, test and check runs, and quiet stretches as Claude\'s time inside the rows above',
    /7 test and check runs/.test(full) && /1 quiet stretch over 2\.5 minutes where Claude was working without a word \(inside the times above\)/.test(full),
    full.slice(0, 600));
  // Review of #249, R8: the run count says the full runs below are part of it,
  // and says nothing about them when the page shows none.
  const noCost = text(page({ cycle: cycle }));
  check('249 time page: the run count says the full test runs below are among them, only when they are shown',
    /7 test and check runs \(the full test runs below among them\)/.test(full) && /7 test and check runs,/.test(noCost) && !/among them/.test(noCost),
    full.slice(0, 600) + ' | ' + noCost.slice(0, 400));
  check('248 time page: the tests line shows full runs, skips and the latest run against its baseline',
    /Full test runs: 2 ran, 1 skipped, 5\.5 min in all/.test(full) && /latest 2\.8 min against a baseline of 2\.7 min/.test(full) && !/Grew past/.test(full),
    full.slice(0, 800));
  const grown = text(page({ cycle: cycle, testCost: Object.assign({}, testCost, { grew: [{ at: '2026-10-15T02:00:00.000Z', ms: 164000, baselineMs: 80000 }] }) }));
  check('248 time page: a growth adds a note with the day it happened and the two times', /Grew past 1\.5x its baseline on 2026-10-15: 1\.3 min to 2\.7 min/.test(grown), grown.slice(0, 800));
  // Review of #248, R12: a background count of 0 is clutter; a real one shows.
  const withBackground = text(page({ cycle: Object.assign({}, cycle, { counts: Object.assign({}, cycle.counts, { backgroundAgents: 2 }) }), testCost: testCost }));
  check('248 time page: the background clause shows only when some helper agents ran in the background',
    !/in the background/.test(full) && /2 helper agents \(plus 2 in the background\)/.test(withBackground), full.slice(0, 400) + ' | ' + withBackground.slice(0, 400));

  const hostile = page({
    cycle: { window: cycle.window, ms: Object.assign({}, cycle.ms, { claude: '<script>alert(1)</script>', away: -5 }), counts: Object.assign({}, cycle.counts, { quiet: '<img src=x onerror=alert(2)>' }) },
    testCost: Object.assign({}, testCost, { latestMs: '<b>bold</b>', grew: [{ at: '<img src=y onerror=alert(3)>', ms: 164000, baselineMs: 80000 }] })
  });
  check('248 time page: a value that is not a number is dropped and never reaches the page as markup',
    !/alert|<script|<img|<b>/.test(hostile) && !/Claude working/.test(text(hostile)) && !/Away \(/.test(text(hostile)) && /Tests: 1\.0 min/.test(text(hostile)) && !/quiet stretch/.test(text(hostile)),
    hostile.slice(0, 800));
  check('248 time page: no timeBreakdown means no section', !/Where the time went/.test(text(page())), '');
  check('248 time page: an opted-out or empty breakdown shows no rows', !/Claude working/.test(text(page({ cycle: { optedOut: true } }))), '');
}

// ---------------------------------------------------------------------------
// Docs and code disagree, on the cycle page (issue #262).
//
// /document reports a mismatch it did not fix (the code looks wrong, or it is
// unclear which side is) and the page keeps it until a later run finds the doc
// and the code agreeing. The renderer owns the carrying, the same way it owns
// the cycle log: a run that leaves an item out cannot lose it, and an item
// reported at a commit HEAD does not contain (another branch's work) cannot be
// closed from here, because this branch never had the change.
// ---------------------------------------------------------------------------
function docMismatchTests() {
  console.log('\ndocs and code disagree, on the cycle page (issue #262)');
  const dir = tmpdir('mismatch');
  let n = 0;
  function run(cwd, data, extraArgs) {
    const dataPath = path.join(dir, 'in-' + (++n) + '.json');
    fs.writeFileSync(dataPath, JSON.stringify(data), 'utf-8');
    const r = spawnSync('node', [SCRIPT, '--shell', 'document', '--name', 'cycle', '--stable', '--data', dataPath]
      .concat(extraArgs || []), { encoding: 'utf-8', cwd: cwd });
    const out = (r.stdout || '').trim();
    return { status: r.status, err: r.stderr || '', html: out && fs.existsSync(out) ? fs.readFileSync(out, 'utf-8') : '' };
  }
  const island = function (html) { return html ? JSON.parse(dataIsland(html)) : {}; };
  const cycle = function (title, date, extra) {
    return Object.assign({ title: title, pill: 'v1', subtitle: date + ' &middot; window <code>a..b</code>', commitCount: 1 }, extra || {});
  };
  const A = { doc: 'docs/usage.md', docLine: 5, docText: 'add() rejects negative numbers',
              code: 'src/math.js', codeLine: 2, codeText: 'return a + b;', why: 'The commit says no behavior change.' };
  const keyOf = function (m) { return m.doc + '\n' + m.docText; };
  // The temp dir is not a repository, so these renders record no commit and
  // any item they carry may be closed from anywhere.
  const here = ['--out-dir', dir];
  const fresh = function () { fs.rmSync(path.join(dir, 'cycle.html'), { force: true }); };
  const short = function (x) { return JSON.stringify(x === undefined ? null : x).slice(0, 300); };

  const r1 = island(run(dir, cycle('First', '2026-10-18', { docMismatches: [A] }), here).html);
  const r2 = island(run(dir, cycle('Second', '2026-10-19'), here).html);
  const r3 = island(run(dir, cycle('Third', '2026-10-20', { docMismatchesFixed: [keyOf(A)] }), here).html);
  check('cycle page: a reported doc mismatch stays on the page until a run marks it fixed',
    isArr(r1.docMismatches) && r1.docMismatches.length === 1 && r1.docMismatches[0].key === keyOf(A) &&
    r1.docMismatches[0].since === '2026-10-18' &&
    isArr(r2.docMismatches) && r2.docMismatches.length === 1 && r2.docMismatches[0].docText === A.docText &&
    r3.docMismatches === undefined && r3.docMismatchesFixed === undefined,
    short([r1.docMismatches, r2.docMismatches, r3.docMismatches]));

  fresh();
  run(dir, cycle('One', '2026-10-18', { docMismatches: [A] }), here);
  const moved = island(run(dir, cycle('Two', '2026-10-21', { docMismatches: [Object.assign({}, A, { docLine: 9 })] }), here).html);
  check('cycle page: a mismatch keeps its key when its line number moves',
    isArr(moved.docMismatches) && moved.docMismatches.length === 1 && moved.docMismatches[0].docLine === 9 &&
    moved.docMismatches[0].since === '2026-10-18', short(moved.docMismatches));

  // A branch: the item is reported on main after `older` was cut, and since
  // #269 it reaches `older` by seeding, when that branch's first page starts
  // from the main page. `older` never had that commit, so it cannot close the
  // item, and the merge that brings the commit in can.
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const git = function (args) { return execFileSync('git', args, { cwd: repo, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); };
  const standing = function () {
    const r = spawnSync('node', [SCRIPT, '--standing', '--name', 'cycle'], { cwd: repo, encoding: 'utf-8' });
    try { return JSON.parse(r.stdout); } catch (e) { return { unparsed: (r.stdout || '') + (r.stderr || '') }; }
  };
  const B = Object.assign({}, A, { docText: 'main says so after the cut' });
  let onOlder = {}, merged = {}, stOlder = {}, stMain = {}, at = '';
  try {
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
    git(['add', 'README.md']);
    git(['commit', '-qm', 'init']);
    git(['branch', 'older']);
    fs.writeFileSync(path.join(repo, 'main.txt'), 'main\n');
    git(['add', 'main.txt']);
    git(['commit', '-qm', 'main work']);
    at = git(['rev-parse', 'HEAD']);
    run(repo, cycle('On main', '2026-10-18', { docMismatches: [B] }));
    stMain = standing();
    git(['checkout', '-q', 'older']);
    stOlder = standing();
    onOlder = island(run(repo, cycle('On older', '2026-10-19', { docMismatchesFixed: [keyOf(B)] })).html);
    git(['merge', '-q', '--ff-only', 'main']);
    merged = island(run(repo, cycle('Merged', '2026-10-20', { docMismatchesFixed: [keyOf(B)] })).html);
  } catch (e) {
    check('cycle page: the branch fixture ran', false, String(e && e.message).slice(0, 200));
  }
  check('cycle page: an item reported at a commit HEAD does not contain stays even when listed fixed',
    isArr(onOlder.docMismatches) && onOlder.docMismatches.length === 1 && onOlder.docMismatches[0].key === keyOf(B) &&
    onOlder.docMismatches[0].at === at && merged.docMismatches === undefined,
    short([onOlder.docMismatches, merged.docMismatches]));
  check('cycle page: --standing --name cycle lists the open mismatches',
    stMain.open === null && isArr(stMain.mismatches) && stMain.mismatches.length === 1 &&
    stMain.mismatches[0].key === keyOf(B) && stMain.mismatches[0].inHistory === true &&
    stOlder.name === 'cycle-older' && isArr(stOlder.mismatches) && stOlder.mismatches.length === 1 &&
    stOlder.mismatches[0].inHistory === false,
    short([stMain, stOlder]));

  // A commit on no branch any more: a rebase rewrote it away, or a squash
  // landing deleted the branch that held it. It never enters HEAD's history,
  // so an item recorded there may be closed, or it would stay forever.
  const C = Object.assign({}, A, { docText: 'the rewritten commit says so' });
  let rewritten = {}, stGone = {};
  try {
    git(['checkout', '-q', 'main']);
    fs.writeFileSync(path.join(repo, 'gone.txt'), 'gone\n');
    git(['add', 'gone.txt']);
    git(['commit', '-qm', 'work later rewritten']);
    run(repo, cycle('Before the rewrite', '2026-10-21', { docMismatches: [C] }));
    git(['reset', '-q', '--hard', 'HEAD~1']);
    stGone = standing();
    rewritten = island(run(repo, cycle('After the rewrite', '2026-10-22', { docMismatchesFixed: [keyOf(C)] })).html);
  } catch (e) {
    check('cycle page: the rewrite fixture ran', false, String(e && e.message).slice(0, 200));
  }
  const goneItem = isArr(stGone.mismatches) ? stGone.mismatches.filter(function (m) { return m.key === keyOf(C); })[0] : null;
  check('cycle page: an item whose commit is on no branch any more can be closed',
    goneItem && goneItem.inHistory === true && rewritten.title === 'After the rewrite' &&
    !(isArr(rewritten.docMismatches) && rewritten.docMismatches.some(function (m) { return m.key === keyOf(C); })),
    short([stGone.mismatches, rewritten.docMismatches]));

  fresh();
  const hostile = run(dir, cycle('Hostile', '2026-10-18', { docMismatches: [Object.assign({}, A,
    { docText: '<img src=x onerror=alert(1)>', codeText: '<script>alert(2)</script>', why: '<b>bold</b>' })] }), here);
  let dom = '';
  try { dom = renderDom(hostile.html); } catch (e) { dom = 'renderDom threw: ' + e.message; }
  check('cycle page: quoted doc and code text renders as text, not HTML',
    /Docs and code disagree/.test(dom) && /&lt;img src=x onerror=alert\(1\)&gt;/.test(dom) && !/<img|<script|<b>/.test(dom),
    dom.slice(0, 300));

  fresh();
  const none = run(dir, cycle('Nothing Open', '2026-10-18'), here);
  let noneDom = '';
  try { noneDom = renderDom(none.html); } catch (e) { noneDom = 'renderDom threw: ' + e.message; }
  check('cycle page: no mismatch section when none is open',
    none.status === 0 && island(none.html).docMismatches === undefined && !/Docs and code disagree|renderDom threw/.test(noneDom),
    noneDom.slice(0, 200));
}
function isArr(x) { return Array.isArray(x); }

cycleStandingPageTests();
issue237Tests();
issue269CycleTests();
issue269FoldTests();
submoduleRootTest();
branchNameCollisionTest();
timePageTests();
docMismatchTests();
issue812Tests();

console.log('');
if (failures.length === 0) {
  console.log(passed + ' checks passed.\n');
  process.exit(0);
}
console.log(failures.length + ' FAILED, ' + passed + ' passed:');
failures.forEach(function (f) { console.log('  - ' + f); });
console.log('');
process.exit(1);
