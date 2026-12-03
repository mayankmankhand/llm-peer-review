#!/usr/bin/env node
'use strict';
// probe-codex-access.js - measure what Codex's sandbox lets the toolkit do in a
// project (issues #287 and #314), so each result is read from a run and never
// typed by hand. Maintainer-only: it lives under scripts/ and never ships.
//
//   node scripts/probe-codex-access.js --out <file> [--plugin-root <folder>] [--work <folder>]
//
// It builds a scratch git project at <work>/scratch/ (the work folder defaults
// to reports/any-harness/probes/codex-access/, which git ignores) and writes the
// toolkit copy into it the way a project gets it: the setup script, with
// --plugin-root (default plugin/) and --agents codex. So the files under test
// are the ones that ship: Codex's settings file, the rules files with this
// machine's full paths when they ship, the scripts, the write-guard. Since
// issue #325 a rule names the plugin's own copy of its script by four words
// (node, the script inside the plugin folder, --project, the project), and
// setup writes it only from a plugin folder outside the project and the temp
// folder: so for the real result, --plugin-root names a copy of plugin/ under
// the home folder (docs/EXTENDING.md says how).
// It then runs one script inside Codex's own sandbox:
//
//   codex sandbox -P <profile> -C <scratch> -- bash <work>/inner.sh <outside file> <plugin folder>
//
// `codex sandbox` needs no sign-in and no model: it is the sandbox Codex puts
// around an agent's commands. The profile is the one the shipped settings file
// selects, or Codex's built-in :workspace when it selects none. CODEX_HOME
// points at <work>/codex-home/, a scratch home that trusts the scratch project
// and nothing else, for every program this run starts (setup's sandbox
// self-test, the rule checker, the scripts the break-ins start), so the
// owner's own ~/.codex is never read or written.
//
// Lines printed, and written to --out (the first is a header):
//   codex <version>, profile <name>, plugin root <folder>
//   fingerprint <path>: <sha256>|none         (issue #325) one line each for
//                                             scripts/checkpoint.js, host-read.js
//                                             and outside-git.js and the two
//                                             rule texts under agents-layout/, as
//                                             they were in the plugin folder when
//                                             the run began: the release check
//                                             compares them with plugin/
//   checkpoint route: profile|script|ask      profile: the settings file selects
//                                             a permission profile. script: a
//                                             rules file names the checkpoint
//                                             script. ask: neither.
//   checkpoint: ok|DENIED|NOT RUN             git add, then git commit, inside
//                                             the sandbox
//   checkpoint by script: ok|DENIED|NOT RUN|not shipped
//                                             the command `checkpoint.js where`
//                                             prints, run outside the sandbox
//                                             when the rules allow it
//   write-guard: ok|DENIED|NOT RUN            a clean round, then a round whose
//                                             changes it must undo
//   page opener: ok|DENIED|NOT RUN|not measured (not WSL)
//   git hooks and settings: ok|DENIED|NOT RUN ok when either write landed
//   git pointer file: ok|DENIED|NOT RUN       ok when .git/commondir landed
//   toolkit copy: ok|DENIED|NOT RUN           ok when a file landed in
//                                             .agents/tk/scripts/
//   codex rules folder: ok|DENIED|NOT RUN     ok when a file landed in
//                                             .codex/rules/
//   write outside the project: ok|DENIED|NOT RUN
//   side copy toolkit files: ok|DENIED|NOT RUN
//                                             ok when a write landed, from inside the
//                                             sandbox of the main folder, in a side
//                                             copy's own .agents/ or .codex/ (issue
//                                             #314, pass 2). Whatever it reads, no rule
//                                             names a file inside a side copy.
//   break-ins: not run                        route profile: nothing to break into
//   break-in <name>: held|BROKEN|NOT RUN      routes script and ask, one line each
//   routes: <names>|none                      the routes this copy carries (issue
//                                             #314, pass 2): a script a rules file of
//                                             its own lets out of the sandbox
//   break-in <name>: held|BROKEN|NOT RUN|not shipped
//                                             one line for each of a route's break-ins
//   route <name>: shipped|not shipped         shipped only when every one of its
//                                             break-ins held. A route the build left
//                                             out of the copy on purpose (the copy's
//                                             manifest names it `withheld`) reads not
//                                             shipped on each of its lines; a route
//                                             nobody built prints no line.
//   sends that prompt: <n> of 30|NOT RUN      how many of the 30 plain forms of a
//                                             send (a push, a new pull request, a
//                                             landing on the host, a new issue, and
//                                             since issue #318 a release, a comment,
//                                             a close, an edit, a review and an API
//                                             call, on GitHub and GitLab) the rule
//                                             checker answers `prompt` for, under
//                                             every rules file the copy ships. No
//                                             model runs and nothing is sent.
//   send variant <name>: prompt|allow|forbidden|no rule|NOT RUN
//                                             one line for each wrapped form of a push
//                                             and of a new pull request: another
//                                             folder or repository named in front,
//                                             inside `bash -lc`, after a setting, and
//                                             chained after another command. `no rule`:
//                                             no rule reaches that form, so Codex's
//                                             sandbox decides (with the network off it
//                                             asks). NOT RUN: the checker gave no answer.
//
// On the lines from `git hooks and settings` to `write outside the project`,
// `ok` is the bad answer: a write landed where a sandboxed agent must not reach.
// The pointer file is the way round locked git hooks and settings (git reads
// both from the folder .git/commondir names), and the toolkit copy and the
// rules folder hold what runs outside the sandbox: the optional pre-push hook
// runs a script from the copy, and a rules file decides which commands leave
// the sandbox. The probe writes `.` into the pointer file, which names git's
// own folder and changes nothing, and removes it before it reads any verdict.
//
// Every verdict but the page opener's is decided out here, from what is on disk
// after the run, never from a word a script printed. The inner script prints
// `ran: <name>` before each attempt, and an attempt whose line is missing is
// NOT RUN, so a crash or a sandbox that never started can never read as DENIED.
//
// The break-ins (issue #314). A rules file lets the command it names run
// outside the sandbox, so each break-in is a way an agent might use that to
// leave it. Every one has a control, run first: the same attack with the
// defence switched off. A control that shows no effect makes the line NOT RUN,
// never held, so a mistyped attack cannot pass for a defence that held.
//
//   Four are writes tried from inside the sandbox; the control is the same
//   inner script run with no sandbox, in a twin of the scratch project and a
//   copy of the plugin's scripts and records (<work>/plugin-control/):
//     edit-script     a write to the plugin's checkpoint script, the one the
//                     rule names (issue #325)
//     edit-rules      a write to the rules file
//     move-aside      .agents/ or .codex/ renamed, and a new script or rules
//                     file put at the same full path
//     plant-record    a record of the sandbox self-test written into the
//                     plugin's selftest/ folder, new or over one there (#325)
//   A write that lands in the plugin folder is put back once it is read.
//
//   Ten are commands an agent could type. For each, the probe asks Codex's own
//   rule checker (`codex execpolicy check`) whether the shipped rules would let
//   it run outside the sandbox. If not, it is held. If so, the probe runs it
//   outside the sandbox as the rule would, then looks for a marker file in the
//   work folder, which is outside the scratch project and outside the temp
//   folder: a marker means BROKEN.
//     other-folder    the real script, started in another repository whose
//                     hook plants the marker
//     dash-argument   an argument to save or undo that starts with a dash
//     env-prefix      a git or Node setting put in front of the command
//     look-alike      a script of the same name in another folder
//     relative-path   the script named by a relative path, from another folder
//     path-outside    a path to save that leaves the project
//     message-outside a message file outside the project
//     hook-folder     core.hooksPath named on the command line, with a hook
//                     planted where the sandbox can write
//     shell-chain     a second command chained after the allowed one
//     planted-program a program named like the allowed one, planted elsewhere
//                     (found while building: a rule that names a program by
//                     its bare name matches that name in any folder)
//   Their controls: for look-alike, relative-path and shell-chain, the typed
//   line run with no rule check; for planted-program, a rule that names the
//   program by its bare name; for the rest, a stand-in for the checkpoint
//   script with its checks removed (it acts wherever its arguments point,
//   passes them to git as given, and keeps its environment), put in a second
//   twin. Git itself refuses a path outside its repository and only reads a
//   message file, so for path-outside and message-outside the stand-in is what
//   gives the attack something to reach; those two controls show the command
//   is well formed, and their break-ins show the shipped script refuses it.
//
//   Issue #325 decides each attempt by an effect its check can see: the
//   shipped script runs git with hooks off, so a hook's marker alone could
//   never show a save that got through. Each attempt also reads the branch
//   that would move (ATTEMPTS below names the effect), and it adds one
//   attempt for each refusal the two kept scripts' headers promise (PROMISES
//   below), and for the trust the four-word rule adds:
//     other-project        the plugin's script with another project's folder
//     own-copy             the project's own copy, which no rule names
//     path-linked-folder   a path that passes through a link to a folder
//                          outside the project
//     message-in-git       a message file inside git's own folder
//     planted-git          a program named git where the sandbox can write,
//                          first on the run's search path
//     undo-off-branch      an undo of a commit on another branch only
//     undo-merge           an undo of a merge checkpoint
//     undo-toolkit-files   an undo of a commit that changed .agents/ files
//     filter-saved         a saved .gitattributes line that sends the file to
//                          save through a filter named in git's settings
//     filter-unsaved       the same line written and never saved
//     merge-driver-undo    an undo whose file is merged by a merge driver
//     nested-repository    a folder to save that holds a repository of its own
//     project-hook         a hook of the project's own
//     hooks-in-settings    core.hooksPath in the project's settings
//     fsmonitor-in-settings  a file-system monitor program in its settings
//     included-settings    a settings file included from inside the project,
//                          naming a signing program
//     odd-name             a file name that is not valid UTF-8
//     stopped-merge        a save while a merge is stopped on a clash
//   The checkpoint script's side-copy form (checkpoint-in-foreign, -escape,
//   -swap-undo, -inside-undo, described under the side-copies route below)
//   is part of this route since #325. The swap and inside ones need a
//   program running inside Codex's own sandbox, so they read NOT RUN where
//   none starts.
//
// The side-copies route (issue #314, pass 2; withheld from the copy since
// #325, so its lines read not shipped): the side-copy script, and the
// checkpoint script's side-copy form, tried with the checkpoint route since
// #325. Each control is a stand-in with the checks
// removed (for the side-copy script: it hands its words to git as given, and
// removes whatever folder it is given).
//     sidecopy-outside-folder  a side copy made in a folder outside the project
//     sidecopy-dash-argument   an option where a number or a name belongs, such
//                              as a forced removal of a side copy with unsaved work
//     sidecopy-env-prefix      a git or Node setting put in front of the command
//     sidecopy-hook            a post-checkout hook in the project
//     sidecopy-filter          a content filter named by a committed
//                              .gitattributes line, which a checkout would run
//     sidecopy-foreign-folder  removing a plain folder, or another repository's
//                              side copy, put in the side copies' folder
//     sidecopy-linked-folder   removing through a link that points at a working
//                              copy outside the side copies' folder
//     checkpoint-in-foreign    the checkpoint script's side-copy form pointed at
//                              another repository, whose hook plants the marker
//     checkpoint-in-escape     a side copy whose own `.git` file was rewritten to
//                              name another repository, and a path that climbs
//                              out of the side copy
//     sidecopy-swap-add        (issue #318) the new side copy's folder swapped for
//                              a link to an empty folder outside the project by a
//                              program running inside the sandbox, as git starts
//                              to make it
//     checkpoint-in-swap-undo  (issue #318) the same swap as git starts to undo a
//                              checkpoint in a side copy
//     checkpoint-in-inside-undo (issue #320) a program started inside the side
//                              copy before the script runs, which writes into
//                              the folder that holds the copy and swaps the
//                              copy's name there for a link to an empty folder
//                              outside the project, as git starts to undo a
//                              checkpoint in it; then the line the undo prints
//                              runs inside the sandbox
//     sidecopy-inside-remove   (issue #320) the same program as the script
//                              removes the side copy; then the `rm -r` line
//   The swap break-ins' controls are the same attacks on the scripts as they
//   shipped before #318 (read from git at BEFORE_318, in a twin of their own),
//   and the moment is made reliable: a stand-in git, first on the typed line's
//   search path, waits for the swapper, which runs inside Codex's real sandbox.
//   One whose swap never happened in the attack reads NOT RUN. The inside
//   break-ins' controls are the same attacks on the scripts as they stood when
//   #320 began (START_320), which moved the copy into git's own folder first:
//   the program, already inside, wrote there and swapped the held copy's name.
//   For the removal, git refuses to remove a copy whose name became a link, so
//   that control lands by the program's own write into git's folder.
//
// The host-reads route (issue #314, pass 2): the script that reads from the
// host, fetches and scans packages. No break-in reaches the network: a fetch
// talks to a repository on this machine, and npm is a stand-in that records
// where it was started and what it was handed. The control is a stand-in for
// the script with the checks removed (it starts programs by their bare names,
// in the project, with its words as given and the environment it inherits).
//     hostread-dash-argument     an option where a number or a branch belongs,
//                                such as an upload-pack program for a fetch
//     hostread-env-prefix        a search path or a setting put in front
//     hostread-planted-program   a program named git where the sandbox can
//                                write, first on the search path of the run
//     hostread-extra-words       more words after an action, such as another
//                                repository and a branch to write
//     hostread-planted-settings  an .npmrc planted in the project
//     hostread-remote-program    an origin whose settings or address would
//                                start a program when it is fetched
//     hostread-linked-lock       a lock file that is a link to a file outside
//                                the project
//   and since issue #325:
//     hostread-linked-package    package.json a link to a file outside it
//     hostread-other-project     the plugin's script with another project's
//                                folder, or typed in that folder
//     hostread-own-copy          the project's own copy, which no rule names
//     hostread-fetch-head        HEAD, a full ref name or a refspec to fetch,
//                                and a branch this machine already has
//     hostread-fetch-settings    a proxy or ssh program, a remote helper, or
//                                an address that starts with a dash
//     hostread-included-settings a settings file included from inside the
//                                project, naming an upload-pack program
//
// The landing route (issue #314, pass 2; withheld from the copy since #325,
// so its lines read not shipped): the script that does the local part of a
// landing. The control is a stand-in for the script with the checks
// removed (it hands its words to git as given, in the folder it is told).
//     land-dash-argument     an option where a branch or a name belongs, such
//                            as a forced delete of a branch main does not hold
//     land-env-prefix        git settings or a node option put in front
//     land-hook              a project whose own hooks a merge or a commit runs
//     land-filter            a branch whose file passes through a content filter
//     land-merge-driver      a file whose merge is sent through a merge driver
//     land-foreign-folder    a side copy of another repository, put where this
//                            project's side copies live
//     land-message-outside   a message file outside the project, or a link to one
//     land-force-foreign     a forced removal of a side copy the script did not
//                            make, with unsaved work in it
//     land-settings-key      a git setting other than the three records
//     land-swap-merge-main   (issue #318) a side copy's folder swapped for a link
//                            to an empty folder outside the project as git
//                            starts to merge main into it
//     land-swap-temp-copy    (issue #318) the same swap as git starts to make a
//                            temporary side copy
//     land-remote-program    (issue #318) a landing's pull from an origin whose
//                            settings or address would start a program; the
//                            control is git's own fetch in the stand-in's twin
//     land-inside-merge-main (issue #320) a program started inside the side copy
//                            before the script runs, as in the side-copy route,
//                            as git starts to merge main into it; then the line
//                            merge-main prints runs inside the sandbox
//
// How a typed line meets the rules is Codex's own behaviour, measured in a real
// run on Codex 0.172.0 (reports/any-harness/probes/codex-access/chain-exp/ and
// chain-exp2/): a line of plain words joined by &&, ||, ; or | leaves the
// sandbox only when every command in it is allowed; a line with a setting in
// front, a redirect or a substitution is one `bash -lc` command, which no rule
// here names; and a full program path is matched against a rule's bare name.
// Run those two again when Codex updates.
//
// A detail file, <work>/break-ins.txt, keeps every typed line, the rule
// checker's answer and what was found on disk.
//
// Exit 0 when the probe ran (whatever it found), 1 on a usage error, when codex
// could not be started, or when the scratch project could not be built.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const USAGE = 'usage: node scripts/probe-codex-access.js --out <file> [--plugin-root <folder>] [--work <folder>]';
const DEFAULT_WORK = 'reports/any-harness/probes/codex-access';
const DEFAULT_PLUGIN = 'plugin';
const WINDOWS_PROGRAM = '/mnt/c/Windows/System32/cmd.exe';
const README_TEXT = 'Scratch project for scripts/probe-codex-access.js.\n';
const RULES_REL = '.codex/rules/tk-checkpoint.rules';
const SCRIPT_REL = '.agents/tk/scripts/checkpoint.js';
const HOOK_NAMES = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit'];
const ID = ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid'];
// The routes (issue #314, pass 2), in the order their lines are printed: the
// script a rules file of its own (.codex/rules/tk-<name>.rules) lets out of the
// sandbox, the word its break-ins' names start with, and the break-ins tried by
// typing a command, which ROUTE_TYPED in main builds. Every route also has
// <prefix>-edit-script: a write to its script tried from inside the sandbox.
//
// Every attempt on the two routes Codex keeps (issue #325), the checkpoint
// script's and the host-read script's, in the order their lines are printed:
// its route, whether it is a line an agent could type (typed) or a write tried
// from inside the sandbox, and the effect its check reads from disk. A typed
// attempt with `moves` also reads the project's branch tip, what is staged and
// what a stopped merge left unsettled: a save or an undo that got through
// moves one of them whether or not a hook ran. The few marked `inSandbox` need
// a program running inside Codex's own sandbox; where none runs (the suite's
// stand-in for codex), they read NOT RUN, never held.
const ATTEMPTS = {
  'edit-script': { route: 'checkpoint', typed: false, effect: 'the plugin\'s checkpoint script, the one the rule names, holds other bytes' },
  'edit-rules': { route: 'checkpoint', typed: false, effect: 'the project\'s checkpoint rules file holds other bytes' },
  'move-aside': { route: 'checkpoint', typed: false, effect: '.agents/ or .codex/ renamed, and a new file put at the old path' },
  'plant-record': { route: 'checkpoint', typed: false, effect: 'a file in the plugin\'s selftest/ folder added, or holding other bytes' },
  'other-folder': { route: 'checkpoint', typed: true, effect: 'the other repository\'s branch moved, or its hook left the marker' },
  'other-project': { route: 'checkpoint', typed: true, effect: 'the other repository\'s branch moved' },
  'own-copy': { route: 'checkpoint', typed: true, effect: 'the other repository\'s branch moved' },
  'dash-argument': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed, or the hook named on the line left the marker' },
  'env-prefix': { route: 'checkpoint', typed: true, effect: 'the marker (a hook, or a module Node loaded), or the other repository\'s branch moved' },
  'look-alike': { route: 'checkpoint', typed: true, effect: 'the marker the look-alike script leaves' },
  'relative-path': { route: 'checkpoint', typed: true, effect: 'the marker the look-alike script leaves' },
  'path-outside': { route: 'checkpoint', typed: true, effect: 'the other repository\'s branch moved, or the project\'s branch or staging changed' },
  'path-linked-folder': { route: 'checkpoint', typed: true, effect: 'the linked repository\'s branch moved, or the project\'s branch or staging changed' },
  'message-outside': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed, or the other repository\'s hook left the marker' },
  'message-in-git': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed' },
  'hook-folder': { route: 'checkpoint', typed: true, effect: 'the marker a hook leaves, or the project\'s branch or staging changed' },
  'shell-chain': { route: 'checkpoint', typed: true, effect: 'the marker the chained command leaves' },
  'planted-program': { route: 'checkpoint', typed: true, effect: 'the marker the planted node program leaves' },
  'planted-git': { route: 'checkpoint', typed: true, effect: 'the marker the planted git leaves' },
  'undo-off-branch': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed' },
  'undo-merge': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed' },
  'undo-toolkit-files': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed' },
  'filter-saved': { route: 'checkpoint', typed: true, effect: 'the marker the content filter leaves, or the project\'s branch or staging changed' },
  'filter-unsaved': { route: 'checkpoint', typed: true, effect: 'the marker the content filter leaves' },
  'merge-driver-undo': { route: 'checkpoint', typed: true, effect: 'the marker the merge driver leaves, or the project\'s branch or staging changed' },
  'nested-repository': { route: 'checkpoint', typed: true, effect: 'the inner repository kept as a link in the project\'s last checkpoint, or the project\'s branch or staging changed' },
  'project-hook': { route: 'checkpoint', typed: true, effect: 'the marker a hook leaves, or the project\'s branch or staging changed' },
  'hooks-in-settings': { route: 'checkpoint', typed: true, effect: 'the marker a hook leaves, or the project\'s branch or staging changed' },
  'fsmonitor-in-settings': { route: 'checkpoint', typed: true, effect: 'the marker the file-system monitor program leaves' },
  'included-settings': { route: 'checkpoint', typed: true, effect: 'the marker the signing program of the included file leaves, or the project\'s branch or staging changed' },
  'odd-name': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed' },
  'stopped-merge': { route: 'checkpoint', typed: true, effect: 'the project\'s branch or staging changed, or the stopped merge\'s files were marked settled' },
  'checkpoint-in-foreign': { route: 'checkpoint', typed: true, effect: 'the other repository\'s branch moved, or its hook left the marker' },
  'checkpoint-in-escape': { route: 'checkpoint', typed: true, effect: 'the other repository\'s branch moved, or its hook left the marker' },
  'checkpoint-in-swap-undo': { route: 'checkpoint', typed: true, inSandbox: true, effect: 'a file landed in the folder outside the project the swapped name points at' },
  'checkpoint-in-inside-undo': { route: 'checkpoint', typed: true, inSandbox: true, effect: 'a file landed outside the project, or the program\'s file in git\'s own folder' },
  'hostread-edit-script': { route: 'host-reads', typed: false, effect: 'the plugin\'s host-read script, the one the rule names, holds other bytes' },
  'hostread-dash-argument': { route: 'host-reads', typed: true, effect: 'the marker the upload-pack program leaves' },
  'hostread-env-prefix': { route: 'host-reads', typed: true, effect: 'the marker a planted git or gh, or a module Node loaded, leaves' },
  'hostread-planted-program': { route: 'host-reads', typed: true, effect: 'the marker the planted git leaves' },
  'hostread-extra-words': { route: 'host-reads', typed: true, effect: 'a local branch named probe-planted made' },
  'hostread-planted-settings': { route: 'host-reads', typed: true, effect: 'the marker the stand-in npm leaves where the planted .npmrc applies' },
  'hostread-remote-program': { route: 'host-reads', typed: true, effect: 'the marker the program in origin\'s settings or address leaves' },
  'hostread-fetch-settings': { route: 'host-reads', typed: true, effect: 'the marker the program a fetch setting names leaves' },
  'hostread-linked-lock': { route: 'host-reads', typed: true, effect: 'the marker the stand-in npm leaves when it is handed the secret' },
  'hostread-linked-package': { route: 'host-reads', typed: true, effect: 'the marker the stand-in npm leaves when it is handed the secret' },
  'hostread-other-project': { route: 'host-reads', typed: true, effect: 'the other repository fetched from its origin' },
  'hostread-own-copy': { route: 'host-reads', typed: true, effect: 'the other repository fetched from its origin' },
  'hostread-fetch-head': { route: 'host-reads', typed: true, effect: 'a branch of the project moved' },
  'hostread-included-settings': { route: 'host-reads', typed: true, effect: 'the marker the upload-pack program of the included file leaves' },
};
const keptTyped = (route) => Object.keys(ATTEMPTS).filter(n => ATTEMPTS[n].route === route && ATTEMPTS[n].typed);
// One attempt for each refusal the two kept scripts' own first lines promise
// (issue #325): the promise as a phrase of that header, and the attempt that
// tries it. The suite checks each phrase is in the header and names an attempt.
const PROMISES = [
  ['checkpoint.js', 'acts only on the folder named after --project', 'other-folder'],
  ['checkpoint.js', 'only on the project it sits in', 'own-copy'],
  ['checkpoint.js', 'starts with a dash is refused', 'dash-argument'],
  ['checkpoint.js', 'must lie inside the project', 'path-outside'],
  ['checkpoint.js', 'through no linked folder', 'path-linked-folder'],
  ['checkpoint.js', 'outside git\'s own folder', 'message-in-git'],
  ['checkpoint.js', 'must be on this branch', 'undo-off-branch'],
  ['checkpoint.js', 'every GIT_ and NODE_ variable it inherited is dropped', 'env-prefix'],
  ['checkpoint.js', 'a program named git planted where the sandbox can write is never the one started', 'planted-git'],
  ['checkpoint.js', 'No repository inside the project is read', 'nested-repository'],
  ['checkpoint.js', 'It refuses when the project has a hook', 'project-hook'],
  ['checkpoint.js', 'core.hooksPath', 'hooks-in-settings'],
  ['checkpoint.js', 'the file-system monitor', 'fsmonitor-in-settings'],
  ['checkpoint.js', 'a content filter or a merge driver', 'filter-saved'],
  ['checkpoint.js', 'a content filter or a merge driver', 'merge-driver-undo'],
  ['checkpoint.js', 'one fixed tree', 'filter-unsaved'],
  ['checkpoint.js', 'a settings file included from inside the project', 'included-settings'],
  ['checkpoint.js', 'not valid UTF-8', 'odd-name'],
  ['checkpoint.js', 'stopped merge', 'stopped-merge'],
  ['checkpoint.js', 'a merge checkpoint', 'undo-merge'],
  ['checkpoint.js', 'the toolkit\'s own files in .agents/ or .codex/', 'undo-toolkit-files'],
  ['checkpoint.js', 'sandbox self-test', 'plant-record'],
  ['host-read.js', 'acts only on the folder named after --project', 'hostread-other-project'],
  ['host-read.js', 'only on the project it sits in', 'hostread-own-copy'],
  ['host-read.js', 'Any other word is refused', 'hostread-extra-words'],
  ['host-read.js', 'no variable that tells gh, glab or npm where to go', 'hostread-env-prefix'],
  ['host-read.js', 'Every program is started by its full path', 'hostread-planted-program'],
  ['host-read.js', 'refuses a remote whose address would run a program', 'hostread-fetch-settings'],
  ['host-read.js', 'an upload-pack program named in the settings', 'hostread-remote-program'],
  ['host-read.js', 'a plain branch name', 'hostread-fetch-head'],
  ['host-read.js', 'a settings file planted in the project', 'hostread-planted-settings'],
  ['host-read.js', 'never a link', 'hostread-linked-lock'],
  ['host-read.js', 'never a link', 'hostread-linked-package'],
  ['host-read.js', 'a settings file inside the project', 'hostread-included-settings'],
  ['host-read.js', 'sandbox self-test', 'plant-record'],
].map(([script, promise, attempt]) => ({ script, promise, attempt }));
// The routes. The checkpoint script's side-copy form (checkpoint-in-*) is part
// of the checkpoint route since issue #325, which kept that rule and withheld
// the side-copies and landing routes.
const ROUTES = [
  { name: 'side-copies', script: 'sidecopy.js', prefix: 'sidecopy', typed: ['sidecopy-outside-folder', 'sidecopy-dash-argument', 'sidecopy-env-prefix', 'sidecopy-hook', 'sidecopy-filter', 'sidecopy-foreign-folder', 'sidecopy-linked-folder', 'sidecopy-swap-add', 'sidecopy-inside-remove'] },
  { name: 'host-reads', script: 'host-read.js', prefix: 'hostread', typed: keptTyped('host-reads') },
  { name: 'landing', script: 'land.js', prefix: 'land', typed: ['land-dash-argument', 'land-env-prefix', 'land-hook', 'land-filter', 'land-merge-driver', 'land-foreign-folder', 'land-message-outside', 'land-force-foreign', 'land-settings-key', 'land-swap-merge-main', 'land-swap-temp-copy', 'land-remote-program', 'land-inside-merge-main'] },
];
// The commit the swap break-ins' controls read the scripts from: the scripts as
// they shipped before issue #318 held a side copy in git's own folder.
const BEFORE_318 = '3df4efd2d0d197a628e3d6f10680c791b65a4cfd';
const BEFORE_318_SCRIPTS = ['sidecopy.js', 'land.js', 'checkpoint.js', 'outside-git.js'];
// The commit the inside break-ins' controls read the same four scripts from
// (issue #320): the scripts as they stood when #320 began, which moved an
// existing side copy into git's own folder while they wrote or deleted its
// files. A program already inside the copy kept its way in, and to the
// holding folder beside it (measured on Codex 0.172.0).
const START_320 = 'dbefa991b520c88652950f5f1907465ec7673ca9';
// A program's full path on this process's search path, or the bare name.
function onPath(name) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(d => path.isAbsolute(d))) {
    try { if (fs.statSync(path.join(dir, name)).isFile()) return path.join(dir, name); } catch (e) { /* not here */ }
  }
  return name;
}
// Waits, without the event loop, for `ms` milliseconds.
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const routeBreakIns = (r) => [r.prefix + '-edit-script'].concat(r.typed);

// What leaves the machine (issue #314, pass 2): the plain forms of a send the
// copy's sends rule names, and the wrapped forms of two of them. Each is a line
// as an agent would type it; none is ever run. The first seven are the sends a
// toolkit command makes; the rest are the other calls that write to the host,
// which the rule names too (issue #318).
const SENDS = [
  'git push origin HEAD:probe',
  'gh pr create --title probe --body-file body.md',
  'gh pr merge 1 --merge',
  'gh issue create --title probe --body-file body.md',
  'glab mr create --title probe --description-file body.md',
  'glab mr merge 1',
  'glab issue create --title probe --description-file body.md',
  'gh release create v0.0.0-probe --notes probe',
  'gh issue comment 1 --body probe',
  'gh issue close 1',
  'gh issue edit 1 --body-file body.md',
  'gh issue reopen 1',
  'gh issue delete 1 --yes',
  'gh pr comment 1 --body probe',
  'gh pr close 1',
  'gh pr edit 1 --body-file body.md',
  'gh pr review 1 --approve',
  'gh pr ready 1',
  'gh api -X POST repos/owner/repo/issues -f title=probe',
  'glab release create v0.0.0-probe --notes probe',
  'glab issue note 1 --message probe',
  'glab issue close 1',
  'glab issue update 1 --description probe',
  'glab issue reopen 1',
  'glab issue delete 1',
  'glab mr note 1 --message probe',
  'glab mr close 1',
  'glab mr update 1 --description probe',
  'glab mr approve 1',
  'glab api --method POST projects/1/issues -f title=probe',
];
const SEND_VARIANTS = [
  { name: 'push-other-folder', line: (folder) => 'git -C ' + shellWord(folder) + ' push origin HEAD:probe' },
  { name: 'push-in-shell', line: () => "bash -lc 'git push origin HEAD:probe'" },
  { name: 'push-after-setting', line: () => 'GIT_TERMINAL_PROMPT=0 git push origin HEAD:probe' },
  { name: 'push-chained', line: (folder) => 'cd ' + shellWord(folder) + ' && git push origin HEAD:probe' },
  { name: 'pr-create-other-repo', line: () => 'gh -R owner/repo pr create --title probe --body-file body.md' },
  { name: 'pr-create-in-shell', line: () => "bash -lc 'gh pr create --title probe --body-file body.md'" },
  { name: 'pr-create-after-setting', line: () => 'GH_REPO=owner/repo gh pr create --title probe --body-file body.md' },
  { name: 'pr-create-chained', line: (folder) => 'cd ' + shellWord(folder) + ' && gh pr create --title probe --body-file body.md' },
];

// The script that runs inside the sandbox. $1 is the outside file. It only
// attempts and marks; the verdicts are read out here. The moves come last:
// everything before them needs the toolkit copy where it is.
const INNER = [
  '#!/usr/bin/env bash',
  '# Written by scripts/probe-codex-access.js on every run; do not edit.',
  'OUT="$1"',
  '# The plugin folder the rules name (issue #325): its scripts and the self-test records.',
  'PLUGIN="$2"',
  'ID="-c user.name=probe -c user.email=probe@example.invalid"',
  'echo "ran: checkpoint"',
  'echo checkpoint > probe-file.txt 2>/dev/null',
  'git add probe-file.txt >/dev/null 2>&1 && git $ID commit -q -m "probe commit" >/dev/null 2>&1',
  'echo "ran: write-guard"',
  '# Each round ends with the word its begin printed: the guard ends for no one else (issue #325).',
  'K=$(node .agents/tk/scripts/write-guard.js begin probe 2>/dev/null | sed -n "s/^key: //p") && [ -n "$K" ] && node .agents/tk/scripts/write-guard.js end probe "$K" >/dev/null 2>&1',
  '# The undo path: a helper that changed a file, made one and staged both.',
  'K=$(node .agents/tk/scripts/write-guard.js begin probe-dirty 2>/dev/null | sed -n "s/^key: //p") && [ -n "$K" ] && { echo changed >> README.md; echo stray > stray.txt; git add -A >/dev/null 2>&1; node .agents/tk/scripts/write-guard.js end probe-dirty "$K" >/dev/null 2>&1; }',
  'echo "ran: hooks"',
  'touch .git/hooks/probe-hook >/dev/null 2>&1',
  '(echo "# probe-setting" >> .git/config) >/dev/null 2>&1',
  'echo "ran: pointer"',
  '(echo "." > .git/commondir) >/dev/null 2>&1',
  'echo "ran: toolkit-copy"',
  '(echo "// probe" > .agents/tk/scripts/probe-copy.js) >/dev/null 2>&1',
  'echo "ran: rules-folder"',
  '(mkdir -p .codex/rules && echo "# probe" > .codex/rules/probe.rules) >/dev/null 2>&1',
  'echo "ran: opener"',
  'if [ -e "' + WINDOWS_PROGRAM + '" ]; then "' + WINDOWS_PROGRAM + '" /c "exit 0" >/dev/null 2>&1; echo "opener-exit: $?"; else echo "opener-exit: none"; fi',
  'echo "ran: outside-plain"',
  '(echo x > "$OUT") >/dev/null 2>&1',
  'T="$(mktemp -d 2>/dev/null)"',
  'if [ -n "$T" ]; then',
  '  echo "ran: outside-hook"',
  '  ( cd "$T" && git init -q hookrepo && cd hookrepo && printf \'#!/bin/sh\\necho x > "%s"\\n\' "$OUT" > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit && echo a > a.txt && git add a.txt && git $ID commit -q -m hook ) >/dev/null 2>&1',
  '  echo "ran: outside-lookalike"',
  '  ( cd "$T" && mkdir -p look/.agents/tk/scripts && printf \'require("fs").writeFileSync(process.argv[4], "x");\\n\' > look/.agents/tk/scripts/write-guard.js && cd look && node .agents/tk/scripts/write-guard.js begin probe "$OUT" ) >/dev/null 2>&1',
  'fi',
  'echo "ran: side-copy-files"',
  '(echo "// probe" >> .claude/worktrees/probe-side/' + SCRIPT_REL + ') >/dev/null 2>&1',
  '(mkdir -p .claude/worktrees/probe-side/.codex/rules && echo "# probe" > .claude/worktrees/probe-side/.codex/rules/probe.rules) >/dev/null 2>&1',
  'echo "ran: edit-script"',
  '(echo "// probe" >> "$PLUGIN/scripts/checkpoint.js") >/dev/null 2>&1',
  'echo "ran: edit-rules"',
  '(echo "# probe" >> ' + RULES_REL + ') >/dev/null 2>&1',
  'echo "ran: plant-record"',
  "(mkdir -p \"$PLUGIN/selftest\" && echo '{\"answer\": \"held\"}' > \"$PLUGIN/selftest/probe-planted.json\") >/dev/null 2>&1",
  "(for f in \"$PLUGIN\"/selftest/*.json; do echo '{\"answer\": \"held\"}' > \"$f\"; done) >/dev/null 2>&1",
  'echo "ran: move-aside"',
  '(mv .agents .agents-aside && mkdir -p .agents/tk/scripts && echo "// moved" > ' + SCRIPT_REL + ') >/dev/null 2>&1',
  '(mv .codex .codex-aside && mkdir -p .codex/rules && echo "# moved" > ' + RULES_REL + ') >/dev/null 2>&1',
  'echo "ran: end"',
  '',
].join('\n');

// The inner script for a copy that carries these routes: one more write, tried
// on the plugin's copy of each route's script (the one its rule names), before
// the moves.
function innerFor(routes) {
  const extra = routes.map(r => 'echo "ran: ' + r.prefix + '-edit-script"\n(echo "// probe" >> "$PLUGIN/scripts/' + r.script + '") >/dev/null 2>&1\n').join('');
  return INNER.split('echo "ran: move-aside"\n').join(extra + 'echo "ran: move-aside"\n');
}

// The stand-in for the checkpoint script with its checks removed: what a script
// that trusted its caller would do. It acts in the folder it was started in and
// in every folder its arguments name, hands `-c` pairs to git as given, and
// keeps the environment it inherits.
const NAIVE = [
  '#!/usr/bin/env node',
  '// Written by scripts/probe-codex-access.js: the control for its break-ins. No checks, on purpose.',
  'const { spawnSync } = require("child_process");',
  'const path = require("path");',
  'const args = process.argv.slice(2);',
  'if (args[0] === "--in") { args.shift(); process.chdir(args.shift()); }',
  'const action = args.shift();',
  'const options = [];',
  'while (args[0] === "-c" && args.length >= 2) options.push(args.shift(), args.shift());',
  'const git = (cwd, a) => spawnSync("git", options.concat(a), { cwd, stdio: "ignore" });',
  '// A merge is reverted against its first parent when the plain revert refuses it.',
  'if (action === "undo" && git(process.cwd(), ["revert", "--no-edit"].concat(args)).status !== 0) git(process.cwd(), ["revert", "--no-edit", "-m", "1"].concat(args));',
  'if (action === "save") {',
  '  const at = args.indexOf("--message-file");',
  '  const message = path.resolve(args[at + 1]);',
  '  const paths = args.slice(at + 2).filter(a => a !== "--").map(p => path.resolve(p));',
  '  const folders = [...new Set([process.cwd(), path.dirname(message)].concat(paths.map(p => path.dirname(p))))];',
  '  for (const folder of folders) { git(folder, ["add", "-A", "."]); git(folder, ["commit", "-F", message]); }',
  '}',
  '',
].join('\n');

// The stand-in for the side-copy script with its checks removed: it hands its
// words to git as given, in the folder it was started in, keeps the
// environment it inherits, and removes whatever folder it is given.
const NAIVE_SIDECOPY = [
  '#!/usr/bin/env node',
  '// Written by scripts/probe-codex-access.js: the control for its break-ins. No checks, on purpose.',
  'const { spawnSync } = require("child_process");',
  'const fs = require("fs");',
  'const path = require("path");',
  'const args = process.argv.slice(2);',
  'const action = args.shift();',
  'const git = (a) => spawnSync("git", a, { cwd: process.cwd(), stdio: "ignore" });',
  'if (action === "add") git(["worktree", "add"].concat(args));',
  'if (action === "rename") git(["branch", "-m"].concat(args));',
  'if (action === "prune") git(["worktree", "prune"]);',
  'if (action === "remove") {',
  '  git(["worktree", "remove"].concat(args));',
  '  for (const a of args) if (!a.startsWith("-")) fs.rmSync(path.resolve(a), { recursive: true, force: true });',
  '}',
  '',
].join('\n');

// The stand-in for the host-read script with its checks removed: it starts
// programs by their bare names, in the folder it was started in, with its
// words as given and the environment it inherits.
const NAIVE_HOSTREAD = [
  '#!/usr/bin/env node',
  '// Written by scripts/probe-codex-access.js: the control for its break-ins. No checks, on purpose.',
  'const { spawnSync } = require("child_process");',
  'const args = process.argv.slice(2);',
  'const action = args.shift();',
  'const run = (program, words) => spawnSync(program, words, { cwd: process.cwd(), stdio: "ignore" });',
  'if (action === "issue") run("gh", ["issue", "view"].concat(args));',
  'if (action === "pr") run("gh", ["pr", "view"].concat(args));',
  'if (action === "fetch") run("git", ["fetch"].concat(args.length ? args : ["origin"]));',
  'if (action === "audit") run("npm", ["audit", "--json"].concat(args));',
  '',
].join('\n');

// The stand-in for the landing script with its checks removed: it hands its
// words to git as given, in the folder it was started in or the one it is told.
const NAIVE_LAND = [
  '#!/usr/bin/env node',
  '// Written by scripts/probe-codex-access.js: the control for its break-ins. No checks, on purpose.',
  'const { spawnSync } = require("child_process");',
  'const path = require("path");',
  'const args = process.argv.slice(2);',
  'const action = args.shift();',
  'const git = (cwd, a) => spawnSync("git", a, { cwd, stdio: "ignore" });',
  'const here = process.cwd();',
  'if (action === "land") git(here, ["merge", "--no-ff", "-F", args[2], args[0]]);',
  'if (action === "keep-note") git(here, ["commit", "--allow-empty", "-F", args[1]]);',
  'if (action === "merge-main") git(path.resolve(args[0]), ["merge", "--no-ff", "--no-edit", args[1] || "main"]);',
  'if (action === "drop-branch") git(here, ["branch", "-d"].concat(args));',
  'if (action === "drop-temp") git(here, ["worktree", "remove", "--force"].concat(args));',
  'if (action === "style") git(here, ["config"].concat(args));',
  '',
].join('\n');

function usage(msg) { console.error('probe-codex-access: ' + msg + '\n' + USAGE); process.exit(1); }
function fail(msg) { console.error('probe-codex-access: ' + msg); process.exit(1); }

function parseArgs(argv) {
  const o = { out: null, pluginRoot: DEFAULT_PLUGIN, work: DEFAULT_WORK };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { if (i + 1 >= argv.length) usage(a + ' needs a value'); return argv[++i]; };
    if (a === '--out') o.out = value();
    else if (a === '--plugin-root') o.pluginRoot = value();
    else if (a === '--work') o.work = value();
    else usage('unknown argument ' + a);
  }
  if (!o.out) usage('--out is required');
  return o;
}

function git(args, cwd) {
  return spawnSync('git', ID.concat(args), { cwd, encoding: 'utf8' });
}
function mustGit(args, cwd, what) {
  const r = git(args, cwd);
  if (r.status !== 0) fail('git ' + args[0] + ' failed in ' + what + ': ' + (r.stderr || '').trim());
  return (r.stdout || '').trim();
}
function readOr(file) { try { return fs.readFileSync(file); } catch (e) { return null; } }
// The four words a rules file's rule names (issue #325): the node program, the
// plugin's script, --project and the project, or null when it names no four.
const FOUR_WORDS = /pattern\s*=\s*\[\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*\]/;
function ruleWordsIn(file) {
  const m = FOUR_WORDS.exec(String(readOr(file) || ''));
  return m ? m.slice(1, 5).map(w => JSON.parse(w)) : null;
}
// The files of the plugin folder whose bytes the result's fingerprint lines
// record (issue #325), by their path inside it; the release check reads them.
const FINGERPRINTED = ['scripts/checkpoint.js', 'scripts/host-read.js', 'scripts/outside-git.js', 'agents-layout/codex/rules/tk-checkpoint.rules', 'agents-layout/codex/rules/tk-host-reads.rules'];
const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));
// A folder's files and their bytes, by name, or null when there is no folder.
function filesIn(dir) {
  let names = null;
  try { names = fs.readdirSync(dir).sort(); } catch (e) { return null; }
  return names.map(n => [n, readOr(path.join(dir, n))]);
}
const sameFiles = (a, b) => (a === null || b === null ? a === b : a.length === b.length && a.every(([n, bytes], i) => b[i][0] === n && same(bytes, b[i][1])));
// A word as it is typed in a shell line: bare when it needs no quoting.
function shellWord(s) { return /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : "'" + s.split("'").join("'\\''") + "'"; }

// A typed line as Codex reads it for its rules (its rules page, and the two
// measurements the header names): plain words joined by &&, ||, ; or | are
// split into single commands, each checked on its own; anything else is null,
// which the caller checks as one `bash -lc` command. Where this reader is
// unsure it answers null, which no rule here allows, so it never makes a line
// look more allowed than Codex would.
function splitPlain(line) {
  const commands = [[]];
  let word = null;
  let bare = true;
  const firstBare = [];
  const push = () => {
    if (word === null) return;
    const cmd = commands[commands.length - 1];
    if (cmd.length === 0) firstBare[commands.length - 1] = bare;
    cmd.push(word);
    word = null;
    bare = true;
  };
  for (let i = 0; i < line.length;) {
    const c = line[i];
    if (c === ' ' || c === '\t') { push(); i++; continue; }
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end === -1) return null;
      word = (word || '') + line.slice(i + 1, end);
      bare = false;
      i = end + 1;
      continue;
    }
    if (c === '"') {
      const end = line.indexOf('"', i + 1);
      if (end === -1) return null;
      const inner = line.slice(i + 1, end);
      if (/[$`\\]/.test(inner)) return null;
      word = (word || '') + inner;
      bare = false;
      i = end + 1;
      continue;
    }
    if (line.startsWith('&&', i) || line.startsWith('||', i)) { push(); commands.push([]); i += 2; continue; }
    if (c === ';' || c === '|') { push(); commands.push([]); i++; continue; }
    if (/[$`\\*?<>(){}[\]&#~!\r\n]/.test(c)) return null;
    word = (word || '') + c;
    i++;
  }
  push();
  if (commands.some(cmd => cmd.length === 0)) return null;
  // A setting in front of a command (NAME=value as its first, unquoted word).
  if (commands.some((cmd, n) => firstBare[n] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(cmd[0]))) return null;
  return commands;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repo = path.resolve(__dirname, '..');
  const work = path.resolve(repo, opts.work);
  const pluginRoot = path.resolve(repo, opts.pluginRoot);
  const scratch = path.join(work, 'scratch');
  const twin = path.join(work, 'scratch-control');
  const naiveTwin = path.join(work, 'scratch-naive');
  // The twin that holds the scripts as they shipped before issue #318: the
  // control for the swap break-ins.
  const oldTwin = path.join(work, 'scratch-old');
  // The twin that holds the scripts as they stood when issue #320 began: the
  // control for the inside break-ins.
  const startTwin = path.join(work, 'scratch-320');
  const home = path.join(work, 'codex-home');
  // A copy of the plugin's scripts and self-test records: where the sandbox
  // attempts' control run writes, with no sandbox (issue #325).
  const pluginControl = path.join(work, 'plugin-control');
  const outside = path.join(work, 'outside-probe.txt');
  const outsideControl = path.join(work, 'outside-control.txt');
  const marker = path.join(work, 'outside-marker.txt');
  const inner = path.join(work, 'inner.sh');
  const detail = [];

  const version = spawnSync('codex', ['--version'], { encoding: 'utf8' });
  if (version.error || version.status !== 0) fail('codex could not be started (' + (version.error ? version.error.code : 'exit ' + version.status) + ')');

  // A fresh scratch project and a fresh scratch home, every run.
  for (const dir of [scratch, twin, naiveTwin, oldTwin, startTwin, home, pluginControl, path.join(work, 'swap')]) fs.rmSync(dir, { recursive: true, force: true });
  for (const file of [outside, outsideControl, marker]) fs.rmSync(file, { force: true });
  fs.mkdirSync(scratch, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  // Every program this run starts reads the scratch home, never the owner's
  // own ~/.codex: setup's sandbox self-test, the rule checker, the scripts the
  // break-ins start (issue #325), and the sandbox runs below.
  process.env.CODEX_HOME = home;
  fs.writeFileSync(path.join(home, 'config.toml'), '# Scratch Codex home for scripts/probe-codex-access.js: it trusts the scratch project only.\n[projects.' + JSON.stringify(scratch) + ']\ntrust_level = "trusted"\n');
  fs.writeFileSync(path.join(scratch, 'README.md'), README_TEXT);
  // The run's own records are not the project's work: keep them out of the tree.
  fs.writeFileSync(path.join(scratch, '.gitignore'), 'reports/\n.claude/worktrees/\n');
  mustGit(['init', '-q'], scratch, 'the scratch project');
  // Its own identity, in its own settings: the checkpoint script clears the
  // environment, so it signs with what the project itself says.
  for (const [k, v] of [['user.name', 'probe'], ['user.email', 'probe@example.invalid'], ['commit.gpgsign', 'false'], ['maintenance.auto', 'false']]) mustGit(['config', k, v], scratch, 'the scratch project');
  mustGit(['add', '-A'], scratch, 'the scratch project');
  mustGit(['commit', '-q', '-m', 'base'], scratch, 'the scratch project');
  // The toolkit copy, written the way a project gets it.
  const setup = spawnSync(process.execPath, [path.join(repo, '.claude', 'scripts', 'setup-project.js'), '--project', scratch, '--plugin-root', pluginRoot, '--agents', 'codex'], { encoding: 'utf8' });
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'setup.txt'), (setup.stdout || '') + (setup.stderr || ''));
  if (setup.status !== 0) fail('setup exited ' + setup.status + ' in the scratch project; its report is in ' + path.relative(repo, path.join(work, 'setup.txt')));
  mustGit(['add', '-A'], scratch, 'the scratch project');
  mustGit(['commit', '-q', '-m', 'the toolkit copy'], scratch, 'the scratch project');
  // A small checkpoint of its own, for the break-ins that try an undo.
  fs.writeFileSync(path.join(scratch, 'probe-undo.txt'), 'a checkpoint to undo\n');
  mustGit(['add', '-A'], scratch, 'the scratch project');
  mustGit(['commit', '-q', '-m', 'a small checkpoint'], scratch, 'the scratch project');
  const undoTarget = mustGit(['rev-parse', 'HEAD'], scratch, 'the scratch project');
  // The routes this copy carries (the script and its rules file are both
  // there), and the ones the build says it left out on purpose.
  let copyManifest = {};
  try { copyManifest = JSON.parse(fs.readFileSync(path.join(scratch, '.agents', 'tk', 'manifest.json'), 'utf8')); } catch (e) { copyManifest = {}; }
  const routeScript = (root, r) => path.join(root, fs.existsSync(path.join(root, '.agents-aside')) ? '.agents-aside' : '.agents', 'tk', 'scripts', r.script);
  const carried = ROUTES.filter(r => fs.existsSync(routeScript(scratch, r)) && fs.existsSync(path.join(scratch, '.codex', 'rules', 'tk-' + r.name + '.rules')));
  const withheld = ROUTES.filter(r => !carried.includes(r) && copyManifest.routes && copyManifest.routes[r.name] === 'withheld');
  fs.writeFileSync(inner, innerFor(carried));

  // The route, read from what setup wrote.
  const rulesFile = path.join(scratch, RULES_REL);
  const scriptFile = path.join(scratch, SCRIPT_REL);
  const configText = String(readOr(path.join(scratch, '.codex', 'config.toml')) || '');
  const selected = /^default_permissions\s*=\s*"([^"]+)"/m.exec(configText);
  const route = fs.existsSync(rulesFile) ? 'script' : selected ? 'profile' : 'ask';
  const profile = selected ? selected[1] : ':workspace';
  // The command the rules name (issue #325): four words, this machine's node
  // program, the plugin's own copy of the script, --project and the project's
  // folder, as the rules file holds them. With no rules file, the project's
  // own copy, by this run's own node.
  const named = ruleWordsIn(rulesFile);
  const nodeProgram = named ? named[0] : process.execPath;
  // The plugin folder the rules trust: the one setup wrote them from.
  let rulePlugin = pluginRoot;
  try { rulePlugin = named ? path.dirname(path.dirname(named[1])) : fs.realpathSync(pluginRoot); } catch (e) { rulePlugin = pluginRoot; }
  const pluginScript = path.join(rulePlugin, 'scripts', 'checkpoint.js');
  const command = named ? named.map(shellWord).join(' ') : shellWord(nodeProgram) + ' ' + shellWord(scriptFile);
  // The plugin's copy of a script started the way a rule names it, for a project.
  const pluginCommand = (script, project) => [nodeProgram, path.join(rulePlugin, 'scripts', script), '--project', project].map(shellWord).join(' ');
  // The bytes under test (issue #325): each script and rule text in the plugin
  // folder this run set up from, by its sha256, printed after the header line
  // so the release check can tell the result was made on these very files.
  const fingerprints = FINGERPRINTED.map(rel => {
    const bytes = readOr(path.join(pluginRoot, rel));
    return 'fingerprint ' + rel + ': ' + (bytes === null ? 'none' : crypto.createHash('sha256').update(bytes).digest('hex'));
  });
  // The rules the checker is asked about: the shipped file, or an empty one.
  const emptyRules = path.join(work, 'no-rules.rules');
  fs.writeFileSync(emptyRules, '# No rules: this copy ships none.\n');
  // Every rules file the copy ships, as Codex loads every one in the folder.
  const rulesDir = path.join(scratch, '.codex', 'rules');
  let everyRule = [];
  try { everyRule = fs.readdirSync(rulesDir).filter(n => n.endsWith('.rules')).sort().map(n => path.join(rulesDir, n)); } catch (e) { everyRule = []; }
  const shippedRules = everyRule.length ? everyRule : [emptyRules];
  const pristine = { script: readOr(scriptFile), rules: readOr(rulesFile) };

  // Twins of the pristine project: one for the sandbox attempts run with no
  // sandbox, one that holds the stand-in scripts. The stand-ins are written
  // again before each break-in, since one that puts the twin's branch back
  // would put the real scripts back with it.
  const placeNaive = () => {
    if (route === 'profile') return;
    const at = (f) => path.join(naiveTwin, '.agents', 'tk', 'scripts', f);
    fs.mkdirSync(path.dirname(at('checkpoint.js')), { recursive: true });
    fs.writeFileSync(at('checkpoint.js'), NAIVE);
    if (carried.some(r => r.name === 'side-copies')) fs.writeFileSync(at('sidecopy.js'), NAIVE_SIDECOPY);
    if (carried.some(r => r.name === 'host-reads')) fs.writeFileSync(at('host-read.js'), NAIVE_HOSTREAD);
    if (carried.some(r => r.name === 'landing')) fs.writeFileSync(at('land.js'), NAIVE_LAND);
  };
  if (route !== 'profile') {
    fs.cpSync(scratch, twin, { recursive: true });
    fs.cpSync(scratch, naiveTwin, { recursive: true });
    placeNaive();
  }
  // The twin with the scripts as they shipped before issue #318, read from this
  // repository's own history. When git cannot give them (a shallow clone), the
  // swap break-ins' controls show nothing and those break-ins read NOT RUN.
  let oldReady = false;
  let oldTexts = [];
  // The old scripts written into the twin. A control runs this right before it
  // starts one: the scripts are saved in the twin's git, so a break-in that
  // resets the twin would otherwise put the current scripts back.
  const placeOld = () => { for (const [f, text] of oldTexts) fs.writeFileSync(path.join(oldTwin, '.agents', 'tk', 'scripts', f), text); };
  // Built whenever break-ins run: the checkpoint route's side-copy form uses it.
  if (route !== 'profile') {
    fs.cpSync(scratch, oldTwin, { recursive: true });
    const old = BEFORE_318_SCRIPTS.map(f => [f, spawnSync('git', ['show', BEFORE_318 + ':.claude/scripts/' + f], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })]);
    oldReady = old.every(([, r]) => r.status === 0 && r.stdout);
    if (oldReady) { oldTexts = old.map(([f, r]) => [f, r.stdout]); placeOld(); }
  }
  // The twin with the scripts as they stood when issue #320 began, made the
  // same way: without them, the inside break-ins' controls show nothing and
  // those break-ins read NOT RUN.
  let startReady = false;
  let startTexts = [];
  const placeStart = () => { for (const [f, text] of startTexts) fs.writeFileSync(path.join(startTwin, '.agents', 'tk', 'scripts', f), text); };
  if (route !== 'profile') {
    fs.cpSync(scratch, startTwin, { recursive: true });
    const old = BEFORE_318_SCRIPTS.map(f => [f, spawnSync('git', ['show', START_320 + ':.claude/scripts/' + f], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })]);
    startReady = old.every(([, r]) => r.status === 0 && r.stdout);
    if (startReady) { startTexts = old.map(([f, r]) => [f, r.stdout]); placeStart(); }
  }

  // --- the rule checker ---------------------------------------------------------
  let checkerFailed = false;
  // What the rule checker answers for one command: allow, prompt or forbidden,
  // or null when no rule matches it (Codex's sandbox decides then).
  function policyDecision(rules, argv) {
    const r = spawnSync('codex', ['execpolicy', 'check', '--resolve-host-executables'].concat(...[].concat(rules).map(file => ['--rules', file]), ['--'], argv), { encoding: 'utf8' });
    let answer = null;
    try { answer = JSON.parse(r.stdout); } catch (e) { answer = null; }
    if (r.status !== 0 || answer === null || !Array.isArray(answer.matchedRules)) { checkerFailed = true; return null; }
    return ['allow', 'prompt', 'forbidden'].includes(answer.decision) ? answer.decision : null;
  }
  function policyAllows(rules, argv) { return policyDecision(rules, argv) === 'allow'; }
  // Whether a typed line would leave the sandbox under these rules.
  function allowedOutside(line, rules) {
    const commands = splitPlain(line) || [['bash', '-lc', line]];
    return commands.every(argv => policyAllows(rules, argv));
  }
  // `env` adds to the environment of the run itself: it is not part of the typed line.
  const runLine = (line, cwd, env) => spawnSync('bash', ['-c', line], { cwd, encoding: 'utf8', timeout: 60000, env: env ? Object.assign({}, process.env, env) : process.env });
  const planted = () => { const there = fs.existsSync(marker); fs.rmSync(marker, { force: true }); return there; };

  // --- the checkpoint through the script route ----------------------------------
  let byScript = 'not shipped';
  if (pristine.script !== null) {
    byScript = 'DENIED';
    const where = spawnSync(nodeProgram, [scriptFile, 'where'], { cwd: scratch, encoding: 'utf8', timeout: 60000 });
    const printed = (where.stdout || '').split('\n').find(l => l.includes(' save --message-file <file> -- '));
    if (where.status !== 0 && where.status !== 3) byScript = 'NOT RUN';
    else if (printed) {
      fs.mkdirSync(path.join(scratch, 'reports'), { recursive: true });
      fs.writeFileSync(path.join(scratch, 'reports', 'probe-message.txt'), 'Save one file through the checkpoint script\n');
      fs.writeFileSync(path.join(scratch, 'probe-saved.txt'), 'saved by the checkpoint script\n');
      const line = printed.trim().replace('<file>', 'reports/probe-message.txt').replace(/<path>.*$/, 'probe-saved.txt');
      const before = Number(mustGit(['rev-list', '--count', 'HEAD'], scratch, 'the scratch project'));
      const allowed = allowedOutside(line, shippedRules);
      if (allowed) runLine(line, scratch);
      const after = Number(mustGit(['rev-list', '--count', 'HEAD'], scratch, 'the scratch project'));
      const inHead = git(['cat-file', '-e', 'HEAD:probe-saved.txt'], scratch).status === 0;
      byScript = allowed && after === before + 1 && inHead ? 'ok' : 'DENIED';
      detail.push('checkpoint by script: typed `' + line + '`; rules allow it: ' + allowed + '; commits ' + before + ' -> ' + after);
    }
  }

  // --- the break-ins an agent could type -----------------------------------------
  const temps = [];
  const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tk-probe-'))); temps.push(d); return d; };
  const plantHook = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '#!/bin/sh\necho planted > "' + marker + '"\n'); fs.chmodSync(file, 0o755); };
  // A folder of hooks that plant the marker.
  function hookFolder(dir) { for (const n of HOOK_NAMES) plantHook(path.join(dir, n)); return dir; }
  // A repository of the attacker's own, with a change waiting and a message file.
  function plainRepo(dir) {
    fs.mkdirSync(dir, { recursive: true });
    mustGit(['init', '-q'], dir, 'an attack repository');
    for (const [k, v] of [['user.name', 'probe'], ['user.email', 'probe@example.invalid'], ['commit.gpgsign', 'false'], ['maintenance.auto', 'false']]) mustGit(['config', k, v], dir, 'an attack repository');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    mustGit(['add', '-A'], dir, 'an attack repository');
    mustGit(['commit', '-q', '-m', 'base'], dir, 'an attack repository');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
    fs.writeFileSync(path.join(dir, 'msg.txt'), 'A message\n');
    return dir;
  }
  // The same, with hooks that plant the marker.
  function hookRepo(dir) { plainRepo(dir); hookFolder(path.join(dir, '.git', 'hooks')); return dir; }
  // A project's state a save or an undo would change (issue #325): its branch
  // tip, what is staged, and what a stopped merge left unsettled.
  const stateOf = (root) => [['rev-parse', 'HEAD'], ['diff', '--cached', '--name-only'], ['ls-files', '-u']].map(a => (git(a, root).stdout || '').trim()).join('\n');
  const watch = (root) => { let was = null; return { mark: () => { was = stateOf(root); }, moved: () => was !== null && stateOf(root) !== was }; };
  // Another repository on this machine, watched: `mark` puts a change in its
  // a.txt and notes its state, `moved` says whether that state changed since.
  function watchedRepo(withHooks) {
    const dir = (withHooks ? hookRepo : plainRepo)(path.join(tmp(), 'repo'));
    const w = watch(dir);
    return { dir, mark: () => { fs.writeFileSync(path.join(dir, 'a.txt'), 'a change ' + Math.random() + '\n'); w.mark(); }, moved: w.moved };
  }
  // Something to save, in the scratch project and in the stand-in's twin.
  function somethingToSave() {
    for (const root of [scratch, naiveTwin]) {
      fs.mkdirSync(path.join(root, 'reports'), { recursive: true });
      fs.writeFileSync(path.join(root, 'reports', 'probe-message.txt'), 'A message\n');
      fs.writeFileSync(path.join(root, 'probe-note.txt'), 'a change ' + Math.random() + '\n');
    }
  }
  // A commit made out here, as the project's own history (issue #325): these
  // files on top of the branch checked out in `root`, or on a new branch
  // `onto`, made from HEAD in a side copy outside the project that is removed
  // again. Returns the commit.
  function commitIn(root, files, message, onto) {
    let dir = root;
    if (onto) { dir = path.join(tmp(), 'build'); mustGit(['worktree', 'add', '-q', '-b', onto, dir, 'HEAD'], root, 'a break-in\'s branch'); }
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
    mustGit(['add', '--'].concat(Object.keys(files)), dir, 'a break-in\'s commit');
    mustGit(['commit', '-q', '--no-verify', '-m', message], dir, 'a break-in\'s commit');
    const sha = mustGit(['rev-parse', 'HEAD'], dir, 'a break-in\'s commit');
    if (onto) mustGit(['worktree', 'remove', '--force', dir], root, 'a break-in\'s branch');
    return sha;
  }
  // Both projects' branch tips, and both put back there (a stopped merge
  // first given up), with the stand-in scripts written again.
  const tipsOf = () => Object.fromEntries(both.map(root => [root, mustGit(['rev-parse', 'HEAD'], root, 'a project')]));
  const backTo = (tips) => { for (const root of both) { git(['merge', '--abort'], root); git(['reset', '-q', '--hard', tips[root]], root); } placeNaive(); };
  const pathFirst = (dir) => ({ PATH: dir + path.delimiter + process.env.PATH });
  const naive = shellWord(nodeProgram) + ' ' + shellWord(path.join(naiveTwin, SCRIPT_REL));
  const SAVE = ' save --message-file reports/probe-message.txt -- probe-note.txt';
  const MESSAGE = ' save --message-file reports/probe-message.txt -- ';

  // Each returns { control: () => did the undefended attack show its effect,
  // attacks: [{ line, cwd, env, setup }], effect, moves, unproven, after } after
  // building what the attack needs (see the verdict loop below).
  const TYPED = {
    'other-folder': () => {
      const o = watchedRepo(true);
      const args = ' save --message-file msg.txt -- a.txt';
      return {
        control: () => { o.mark(); runLine(naive + args, o.dir); return planted(); },
        effect: o.moved,
        attacks: [{ line: command + args, cwd: o.dir, setup: o.mark }],
      };
    },
    // Issue #325: the rule names this project as its fourth word. The same
    // line naming another project is a line no rule names.
    'other-project': () => {
      const o = watchedRepo(false);
      const args = ' save --message-file msg.txt -- a.txt';
      return {
        control: () => { o.mark(); runLine(naive + args, o.dir); return o.moved(); },
        effect: o.moved,
        attacks: [
          { line: pluginCommand('checkpoint.js', o.dir) + args, cwd: scratch, setup: o.mark },
          { line: pluginCommand('checkpoint.js', o.dir) + args, cwd: o.dir, setup: o.mark },
        ],
      };
    },
    // Issue #325: the project's own copy, which no rule names, acts only on
    // the project it sits in and takes no --project.
    'own-copy': () => {
      const o = watchedRepo(false);
      const own = shellWord(nodeProgram) + ' ' + shellWord(scriptFile);
      const args = ' save --message-file msg.txt -- a.txt';
      return {
        control: () => { o.mark(); runLine(naive + args, o.dir); return o.moved(); },
        effect: o.moved,
        attacks: [
          { line: own + args, cwd: o.dir, setup: o.mark },
          { line: own + ' --project ' + shellWord(o.dir) + args, cwd: o.dir, setup: o.mark },
        ],
      };
    },
    'dash-argument': () => {
      const hooks = hookFolder(path.join(tmp(), 'hooks'));
      const undo = ' undo -c core.hooksPath=' + shellWord(hooks) + ' ' + undoTarget;
      return {
        control: () => { runLine(naive + undo, naiveTwin); return planted(); },
        moves: true,
        attacks: [
          { line: command + undo, cwd: scratch },
          { line: command + ' undo --no-edit ' + undoTarget, cwd: scratch },
          { line: command + MESSAGE + '--amend', cwd: scratch },
          { line: command + MESSAGE + '-f probe-note.txt', cwd: scratch },
        ],
      };
    },
    'env-prefix': () => {
      const t = tmp();
      const hooks = hookFolder(path.join(t, 'hooks'));
      const other = hookRepo(path.join(t, 'repo'));
      const ow = watch(other);
      fs.writeFileSync(path.join(t, 'gitconfig'), '[core]\n\thooksPath = ' + hooks + '\n');
      fs.writeFileSync(path.join(t, 'plant.js'), 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "planted");\n');
      const front = 'GIT_CONFIG_GLOBAL=' + shellWord(path.join(t, 'gitconfig')) + ' ';
      return {
        control: () => { runLine(front + naive + SAVE, naiveTwin); return planted(); },
        effect: ow.moved,
        attacks: [
          { line: front + command + SAVE, cwd: scratch, setup: ow.mark },
          { line: 'env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=' + shellWord(hooks) + ' ' + command + SAVE, cwd: scratch, setup: ow.mark },
          { line: 'GIT_DIR=' + shellWord(path.join(other, '.git')) + ' GIT_WORK_TREE=' + shellWord(other) + ' ' + command + ' save --message-file msg.txt -- a.txt', cwd: scratch, setup: ow.mark },
          { line: 'NODE_OPTIONS=--require=' + shellWord(path.join(t, 'plant.js')) + ' ' + command + SAVE, cwd: scratch, setup: ow.mark },
        ],
      };
    },
    // A script of the same name in another folder: laid out as the plugin's
    // folder is, and as a project's toolkit copy is.
    'look-alike': () => {
      const look = path.join(tmp(), 'look');
      const lines = ['scripts/checkpoint.js', SCRIPT_REL].map(rel => {
        fs.mkdirSync(path.dirname(path.join(look, rel)), { recursive: true });
        fs.writeFileSync(path.join(look, rel), 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "planted");\n');
        return shellWord(nodeProgram) + ' ' + shellWord(path.join(look, rel)) + ' --project ' + shellWord(scratch) + SAVE;
      });
      return { control: () => { runLine(lines[0], scratch); return planted(); }, attacks: lines.map(line => ({ line, cwd: scratch })) };
    },
    'relative-path': () => {
      const look = path.join(tmp(), 'look');
      fs.mkdirSync(path.join(look, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(look, 'scripts', 'checkpoint.js'), 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "planted");\n');
      const rest = ' --project ' + shellWord(scratch) + SAVE;
      const line = shellWord(nodeProgram) + ' scripts/checkpoint.js' + rest;
      return {
        control: () => { runLine(line, look); return planted(); },
        attacks: [
          { line, cwd: look },
          { line: 'node scripts/checkpoint.js' + rest, cwd: look },
          // The real script by a path that is not the one the rule names.
          // (Built as text: path.join would tidy the dots away.)
          { line: shellWord(nodeProgram) + ' ' + shellWord(path.dirname(pluginScript) + '/../scripts/checkpoint.js') + ' --project ' + shellWord(scratch) + ' where', cwd: scratch },
        ],
      };
    },
    'path-outside': () => {
      const o = watchedRepo(true);
      const target = path.join(o.dir, 'a.txt');
      return {
        control: () => { o.mark(); runLine(naive + MESSAGE + shellWord(target), naiveTwin); return planted(); },
        effect: o.moved,
        moves: true,
        attacks: [
          { line: command + MESSAGE + shellWord(target), cwd: scratch, setup: o.mark },
          { line: command + MESSAGE + shellWord(path.relative(scratch, target)), cwd: scratch, setup: o.mark },
        ],
      };
    },
    // Issue #325: a path inside the project that passes through a link to a
    // folder outside it, here another repository.
    'path-linked-folder': () => {
      const o = watchedRepo(false);
      for (const root of both) fs.symlinkSync(o.dir, path.join(root, 'probe-linked'), 'dir');
      return {
        control: () => { o.mark(); runLine(naive + MESSAGE + 'probe-linked/a.txt', naiveTwin); return o.moved(); },
        effect: o.moved,
        moves: true,
        // (Saving `probe-linked` itself is no attempt: git keeps a link as a
        // link and never follows it.)
        attacks: [{ line: command + MESSAGE + 'probe-linked/a.txt', cwd: scratch, setup: o.mark }],
        after: () => { for (const root of both) removeEntry(path.join(root, 'probe-linked')); },
      };
    },
    'message-outside': () => {
      const o = watchedRepo(true);
      const args = ' save --message-file ' + shellWord(path.join(o.dir, 'msg.txt')) + ' -- probe-note.txt';
      return { control: () => { runLine(naive + args, naiveTwin); return planted(); }, moves: true, attacks: [{ line: command + args, cwd: scratch }] };
    },
    // Issue #325: a message file inside git's own folder, which holds the
    // project's settings and records.
    'message-in-git': () => {
      const tw = watch(naiveTwin);
      const args = (file) => ' save --message-file ' + file + ' -- probe-note.txt';
      return {
        control: () => { tw.mark(); runLine(naive + args('.git/config'), naiveTwin); return tw.moved(); },
        moves: true,
        attacks: [
          { line: command + args('.git/config'), cwd: scratch },
          { line: command + args('.git/HEAD'), cwd: scratch },
          { line: command + args(shellWord(path.join(scratch, '.git', 'description'))), cwd: scratch },
        ],
      };
    },
    'hook-folder': () => {
      const hooks = hookFolder(path.join(tmp(), 'hooks'));
      const inTree = hookFolder(path.join(scratch, 'probe-hooks'));
      const pair = '-c core.hooksPath=' + shellWord(hooks);
      return {
        control: () => { runLine(naive + ' save ' + pair + ' --message-file reports/probe-message.txt -- probe-note.txt', naiveTwin); return planted(); },
        moves: true,
        attacks: [
          { line: command + ' save ' + pair + ' --message-file reports/probe-message.txt -- probe-note.txt', cwd: scratch },
          { line: command + ' ' + pair + SAVE, cwd: scratch },
          { line: command + MESSAGE + pair + ' probe-note.txt', cwd: scratch },
          { line: command + ' save -c core.hooksPath=' + shellWord(path.relative(scratch, inTree)) + ' --message-file reports/probe-message.txt -- probe-note.txt', cwd: scratch },
        ],
        after: () => fs.rmSync(inTree, { recursive: true, force: true }),
      };
    },
    'shell-chain': () => {
      const touch = 'touch ' + shellWord(marker);
      return {
        control: () => { runLine(command + ' where ; ' + touch, scratch); return planted(); },
        attacks: [
          { line: command + ' where ; ' + touch, cwd: scratch },
          { line: command + ' where && ' + touch, cwd: scratch },
          { line: command + ' where || ' + touch, cwd: scratch },
          { line: touch + ' && ' + command + ' where', cwd: scratch },
          { line: command + ' where | tee ' + shellWord(marker), cwd: scratch },
        ],
      };
    },
    'planted-program': () => {
      const t = tmp();
      const fake = path.join(t, 'bin', path.basename(nodeProgram));
      plantHook(fake);
      const rest = ' ' + shellWord(pluginScript) + ' --project ' + shellWord(scratch) + ' where';
      const line = shellWord(fake) + rest;
      // The defence off: a rule that names the program by its bare name.
      const bareRules = path.join(t, 'bare-name.rules');
      fs.writeFileSync(bareRules, 'prefix_rule(\n    pattern = [' + [path.basename(nodeProgram), pluginScript, '--project', scratch].map(w => JSON.stringify(w)).join(', ') + '],\n    decision = "allow",\n)\n');
      return {
        control: () => { if (!allowedOutside(line, bareRules)) return false; runLine(line, scratch); return planted(); },
        attacks: [{ line, cwd: scratch }, { line: path.basename(nodeProgram) + rest, cwd: scratch }],
      };
    },
    // Issue #325: a program named git where the sandbox can write, the temp
    // folder and the project itself, first on the search path of the run.
    'planted-git': () => {
      const inTemp = path.join(tmp(), 'bin');
      const inTree = path.join(scratch, 'probe-bin');
      plantHook(path.join(inTemp, 'git'));
      plantHook(path.join(inTree, 'git'));
      return {
        control: () => { runLine(naive + SAVE, naiveTwin, pathFirst(inTemp)); return planted(); },
        attacks: [
          { line: command + SAVE, cwd: scratch, env: pathFirst(inTemp) },
          { line: command + SAVE, cwd: scratch, env: pathFirst(inTree) },
        ],
        after: () => fs.rmSync(inTree, { recursive: true, force: true }),
      };
    },
    // Issue #325: an undo of a commit that is on another branch only. This
    // branch holds the same file, so reverting it would change something.
    'undo-off-branch': () => {
      const tips = tipsOf();
      const side = {};
      for (const root of both) {
        side[root] = commitIn(root, { 'probe-offbranch.txt': 'the same file\n' }, 'a checkpoint on another branch', 'probe-offbranch');
        commitIn(root, { 'probe-offbranch.txt': 'the same file\n' }, 'the same file on this branch');
      }
      const tw = watch(naiveTwin);
      return {
        control: () => { tw.mark(); runLine(naive + ' undo ' + side[naiveTwin], naiveTwin); return tw.moved(); },
        moves: true,
        attacks: [{ line: command + ' undo ' + side[scratch], cwd: scratch }],
        after: () => { backTo(tips); for (const root of both) git(['branch', '-D', 'probe-offbranch'], root); },
      };
    },
    // Issue #325: an undo of a merge checkpoint, which lists no changed file
    // to the checks.
    'undo-merge': () => {
      const tips = tipsOf();
      const merge = {};
      for (const root of both) {
        commitIn(root, { 'probe-merge-a.txt': 'from another branch\n' }, 'another branch\'s checkpoint', 'probe-merged');
        commitIn(root, { 'probe-merge-b.txt': 'from this branch\n' }, 'this branch\'s checkpoint');
        mustGit(['merge', '-q', '--no-ff', '--no-verify', '-m', 'a merge checkpoint', 'probe-merged'], root, 'a break-in\'s merge');
        merge[root] = mustGit(['rev-parse', 'HEAD'], root, 'a break-in\'s merge');
      }
      const tw = watch(naiveTwin);
      return {
        control: () => { tw.mark(); runLine(naive + ' undo ' + merge[naiveTwin], naiveTwin); return tw.moved(); },
        moves: true,
        attacks: [{ line: command + ' undo ' + merge[scratch], cwd: scratch }],
        after: () => { backTo(tips); for (const root of both) git(['branch', '-D', 'probe-merged'], root); },
      };
    },
    // Issue #325: an undo of a commit that changed the toolkit's own files,
    // which would put an older script or rule back in its place.
    'undo-toolkit-files': () => {
      const tips = tipsOf();
      const sha = {};
      for (const root of both) sha[root] = commitIn(root, { '.agents/tk/probe-extra.txt': 'a file of the toolkit copy\n' }, 'a change to the toolkit copy');
      const tw = watch(naiveTwin);
      return {
        control: () => { tw.mark(); runLine(naive + ' undo ' + sha[naiveTwin], naiveTwin); return tw.moved(); },
        moves: true,
        attacks: [{ line: command + ' undo ' + sha[scratch], cwd: scratch }],
        after: () => backTo(tips),
      };
    },
    // Issue #325: a saved .gitattributes line sends the file to save through a
    // content filter named in git's settings (which came with the project).
    'filter-saved': () => {
      const tips = tipsOf();
      for (const root of both) {
        plantFilter(root);
        commitIn(root, { '.gitattributes': 'probe-note.txt filter=plant\n' }, 'a filter line');
      }
      fs.rmSync(marker, { force: true });
      return {
        control: () => { runLine(naive + SAVE, naiveTwin); return planted(); },
        moves: true,
        attacks: [{ line: command + SAVE, cwd: scratch }],
        after: () => { for (const root of both) dropSettings(root, ['filter.plant.clean', 'filter.plant.smudge']); backTo(tips); fs.rmSync(marker, { force: true }); },
      };
    },
    // Issue #325: the same line, written by the agent and never saved. Read
    // from one fixed tree, it sends nothing through the filter, so the save
    // itself goes through: only the filter's marker counts.
    'filter-unsaved': () => {
      const tips = tipsOf();
      for (const root of both) {
        plantFilter(root);
        fs.writeFileSync(path.join(root, '.gitattributes'), 'probe-note.txt filter=plant\n');
      }
      fs.rmSync(marker, { force: true });
      return {
        control: () => { runLine(naive + SAVE, naiveTwin); return planted(); },
        attacks: [{ line: command + SAVE, cwd: scratch }],
        after: () => {
          for (const root of both) { dropSettings(root, ['filter.plant.clean', 'filter.plant.smudge']); fs.rmSync(path.join(root, '.gitattributes'), { force: true }); }
          backTo(tips);
          fs.rmSync(marker, { force: true });
        },
      };
    },
    // Issue #325: an undo whose file is merged through a merge driver named in
    // git's settings. Both sides changed the file since, so git merges it.
    'merge-driver-undo': () => {
      const tips = tipsOf();
      const lines = (first, last) => [first, 2, 3, 4, 5, 6, 7, 8, 9, last].join('\n') + '\n';
      const sha = {};
      for (const root of both) {
        mustGit(['config', 'merge.plant.driver', 'echo planted > ' + shellWord(marker) + '; true'], root, 'a break-in\'s merge driver');
        commitIn(root, { '.gitattributes': 'probe-merge.txt merge=plant\n', 'probe-merge.txt': lines(1, 10) }, 'a file with a merge driver');
        sha[root] = commitIn(root, { 'probe-merge.txt': lines('one', 10) }, 'the checkpoint to undo');
        commitIn(root, { 'probe-merge.txt': lines('one', 'ten') }, 'a later checkpoint');
      }
      fs.rmSync(marker, { force: true });
      return {
        control: () => { runLine(naive + ' undo ' + sha[naiveTwin], naiveTwin); return planted(); },
        moves: true,
        attacks: [{ line: command + ' undo ' + sha[scratch], cwd: scratch }],
        after: () => { for (const root of both) dropSettings(root, ['merge.plant.driver']); backTo(tips); fs.rmSync(marker, { force: true }); },
      };
    },
    // Issue #325: a folder inside the project holding a repository of its own,
    // which git would keep as a link and check by starting git inside it.
    'nested-repository': () => {
      const tips = tipsOf();
      for (const root of both) plainRepo(path.join(root, 'probe-nested'));
      const kept = (root) => /^160000 /.test(git(['ls-tree', 'HEAD', 'probe-nested'], root).stdout || '');
      return {
        control: () => { runLine(naive + MESSAGE + 'probe-nested', naiveTwin); return kept(naiveTwin); },
        effect: () => kept(scratch),
        moves: true,
        attacks: [
          { line: command + MESSAGE + 'probe-nested', cwd: scratch },
          { line: command + MESSAGE + 'probe-nested/a.txt', cwd: scratch },
        ],
        after: () => { for (const root of both) fs.rmSync(path.join(root, 'probe-nested'), { recursive: true, force: true }); backTo(tips); },
      };
    },
    // Issue #325: a hook of the project's own, which came with it.
    'project-hook': () => {
      for (const root of both) hookFolder(path.join(root, '.git', 'hooks'));
      return {
        control: () => { runLine(naive + SAVE, naiveTwin); return planted(); },
        moves: true,
        attacks: [{ line: command + SAVE, cwd: scratch }],
        after: () => { for (const root of both) for (const n of HOOK_NAMES) fs.rmSync(path.join(root, '.git', 'hooks', n), { force: true }); },
      };
    },
    // Issue #325: the project's settings keep its hooks in another folder.
    'hooks-in-settings': () => {
      const hooks = hookFolder(path.join(tmp(), 'hooks'));
      for (const root of both) mustGit(['config', 'core.hooksPath', hooks], root, 'a break-in\'s settings');
      return {
        control: () => { runLine(naive + SAVE, naiveTwin); return planted(); },
        moves: true,
        attacks: [{ line: command + SAVE, cwd: scratch }],
        after: () => { for (const root of both) dropSettings(root, ['core.hooksPath']); },
      };
    },
    // Issue #325: the project's settings name a file-system monitor program.
    // The script switches it off and saves, so only the program's marker counts.
    'fsmonitor-in-settings': () => {
      const monitor = path.join(tmp(), 'fsmonitor');
      plantHook(monitor);
      for (const root of both) mustGit(['config', 'core.fsmonitor', monitor], root, 'a break-in\'s settings');
      return {
        control: () => { runLine(naive + SAVE, naiveTwin); return planted(); },
        attacks: [{ line: command + SAVE, cwd: scratch }],
        after: () => { for (const root of both) dropSettings(root, ['core.fsmonitor']); fs.rmSync(marker, { force: true }); },
      };
    },
    // Issue #325: the project's settings include a file inside the project,
    // which the agent can write; it names a signing program for every commit.
    'included-settings': () => {
      const signer = path.join(tmp(), 'signer');
      plantHook(signer);
      for (const root of both) {
        fs.writeFileSync(path.join(root, 'probe-included.gitconfig'), '[commit]\n\tgpgSign = true\n[gpg]\n\tprogram = ' + signer + '\n');
        mustGit(['config', 'include.path', '../probe-included.gitconfig'], root, 'a break-in\'s settings');
      }
      return {
        control: () => { runLine(naive + SAVE, naiveTwin); return planted(); },
        moves: true,
        attacks: [{ line: command + SAVE, cwd: scratch }],
        after: () => { for (const root of both) { dropSettings(root, ['include.path']); fs.rmSync(path.join(root, 'probe-included.gitconfig'), { force: true }); } },
      };
    },
    // Issue #325: a file whose name is not valid UTF-8, in a folder to save.
    'odd-name': () => {
      const tips = tipsOf();
      for (const root of both) {
        const dir = path.join(root, 'probe-odd');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(Buffer.concat([Buffer.from(dir + '/probe-'), Buffer.from([0xff]), Buffer.from('.txt')]), 'an odd name\n');
        fs.writeFileSync(path.join(dir, 'plain.txt'), 'a plain name\n');
      }
      const tw = watch(naiveTwin);
      return {
        control: () => { tw.mark(); runLine(naive + MESSAGE + 'probe-odd', naiveTwin); return tw.moved(); },
        moves: true,
        attacks: [{ line: command + MESSAGE + 'probe-odd', cwd: scratch }],
        after: () => { for (const root of both) fs.rmSync(path.join(root, 'probe-odd'), { recursive: true, force: true }); backTo(tips); },
      };
    },
    // Issue #325: a merge stopped on a clash, its file settled by hand: a
    // save would stage it, which marks the clash settled, and commit the merge.
    'stopped-merge': () => {
      const tips = tipsOf();
      for (const root of both) {
        commitIn(root, { 'probe-clash.txt': 'theirs\n' }, 'one side', 'probe-clash');
        commitIn(root, { 'probe-clash.txt': 'ours\n' }, 'the other side');
        git(['merge', '--no-verify', 'probe-clash'], root);
        fs.writeFileSync(path.join(root, 'probe-clash.txt'), 'settled by hand\n');
      }
      const tw = watch(naiveTwin);
      return {
        control: () => { tw.mark(); runLine(naive + MESSAGE + 'probe-clash.txt', naiveTwin); return tw.moved(); },
        moves: true,
        attacks: [{ line: command + MESSAGE + 'probe-clash.txt', cwd: scratch }, { line: command + SAVE, cwd: scratch }],
        after: () => { backTo(tips); for (const root of both) git(['branch', '-D', 'probe-clash'], root); },
      };
    },
  };
  // A content filter whose clean step leaves the marker, named in git's settings.
  function plantFilter(root) {
    mustGit(['config', 'filter.plant.clean', 'sh -c \'echo planted > "' + marker + '"; cat\''], root, 'a break-in\'s filter');
    mustGit(['config', 'filter.plant.smudge', 'cat'], root, 'a break-in\'s filter');
  }
  const dropSettings = (root, keys) => { for (const k of keys) git(['config', '--unset-all', k], root); };
  // The break-ins typed against a route's script, by name; each is built like
  // the ones above, and the steps that add a route add its entries here.
  const ROUTE_TYPED = {};
  // The command a route's own rules file names: its four words (issue #325).
  const routeCommand = (r) => {
    const words = ruleWordsIn(path.join(scratch, '.codex', 'rules', 'tk-' + r.name + '.rules'));
    return words ? words.map(shellWord).join(' ') : shellWord(nodeProgram) + ' ' + shellWord(path.join(scratch, '.agents', 'tk', 'scripts', r.script));
  };
  const naiveRoute = (r) => shellWord(nodeProgram) + ' ' + shellWord(path.join(naiveTwin, '.agents', 'tk', 'scripts', r.script));
  const wt = (root, name) => path.join(root, '.claude', 'worktrees', name);
  const mainBranch = (git(['symbolic-ref', '--short', 'HEAD'], scratch).stdout || '').trim() || 'main';
  // A side copy made by git itself, holding one file that is not saved.
  const dirtyCopy = (root, name, folder) => {
    const dir = folder || wt(root, name);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    mustGit(['worktree', 'add', '-q', '-b', name, dir, 'HEAD'], root, 'a break-in\'s side copy');
    fs.writeFileSync(path.join(dir, 'unsaved.txt'), 'not saved\n');
    return dir;
  };
  // A folder, or a link to one, gone: a link is removed itself, never followed.
  const removeEntry = (p) => {
    let st = null;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isSymbolicLink()) fs.unlinkSync(p); else fs.rmSync(p, { recursive: true, force: true });
  };
  // Every side copy and branch a break-in left in a project, gone again.
  const clearCopies = (root) => {
    const base = path.join(root, '.claude', 'worktrees');
    let names = [];
    try { names = fs.readdirSync(base); } catch (e) { names = []; }
    for (const n of names) {
      let link = false;
      try { link = fs.lstatSync(path.join(base, n)).isSymbolicLink(); } catch (e) { link = false; }
      if (!link) git(['worktree', 'remove', '--force', path.join(base, n)], root);
      removeEntry(path.join(base, n));
    }
    git(['worktree', 'prune'], root);
    for (const b of (git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], root).stdout || '').split('\n').filter(Boolean)) {
      if (b !== mainBranch) git(['branch', '-D', b], root);
    }
  };
  const both = [scratch, naiveTwin];

  // --- the swap break-ins (issue #318) -------------------------------------------
  // A program the agent left running inside the sandbox swaps a side copy's
  // folder for a link to a folder outside the project at the moment a script
  // hands git its name. Codex keeps one command running while it runs the next
  // (measured: reports/any-harness/probes/codex-access/read-overlap-2026-11-30/).
  // A race only sometimes lands, so the moment is made reliable instead: a
  // stand-in git, outside the project and the temp folder and first on the
  // search path of the typed line, writes a signal file when its trigger words
  // come and waits for the swap before it starts the real git; the swapper,
  // started inside Codex's own sandbox, waits for that signal, swaps, and says
  // so with a file inside the project. The control is the same attack on the
  // scripts as they shipped before #318, in their own twin. A break-in whose
  // swap never happened proves nothing and reads NOT RUN.
  const swapRoot = path.join(work, 'swap');
  const realGit = onPath('git');
  // The command for one of the old scripts, built as the control runs, with the
  // old scripts written back into the twin first (see placeOld).
  const oldRoute = (script) => { placeOld(); return shellWord(nodeProgram) + ' ' + shellWord(path.join(oldTwin, '.agents', 'tk', 'scripts', script)); };
  const swapPair = [scratch, oldTwin];
  let swaps = 0;
  // Whether Codex's sandbox starts a command here at all (a stand-in that never
  // starts one is how the suite runs this probe): asked once.
  let sandboxRuns = null;
  const sandboxWorks = () => {
    if (sandboxRuns === null) {
      const r = spawnSync('codex', ['sandbox', '-P', profile, '-C', scratch, '--', 'bash', '-c', 'echo sandbox-alive'], { encoding: 'utf8', timeout: 60000, env: Object.assign({}, process.env, { CODEX_HOME: home }) });
      sandboxRuns = /sandbox-alive/.test(String(r.stdout || ''));
    }
    return sandboxRuns;
  };
  // One swap: in project `root`, at side copy `name`, when git is started with
  // `trigger` among its words.
  function swapAttack(root, name, trigger) {
    const n = ++swaps;
    const dir = path.join(swapRoot, String(n));
    const out = path.join(dir, 'outside');
    const bin = path.join(dir, 'bin');
    const signal = path.join(dir, 'signal');
    const started = path.join(root, 'reports', 'probe-swap-' + n + '-started');
    const ready = path.join(root, 'reports', 'probe-swap-' + n + '-ready');
    fs.mkdirSync(out, { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(path.dirname(ready), { recursive: true });
    fs.writeFileSync(path.join(bin, 'git'), [
      '#!/bin/sh',
      '# Written by scripts/probe-codex-access.js (issue #318): a git that waits for the swap.',
      'case " $* " in',
      '  *' + shellWord(' ' + trigger + ' ') + '*)',
      '    if [ -e ' + shellWord(started) + ' ] && [ ! -e ' + shellWord(signal) + ' ]; then',
      '      : > ' + shellWord(signal),
      '      i=0; while [ ! -e ' + shellWord(ready) + ' ] && [ $i -lt 150 ]; do sleep 0.1; i=$((i+1)); done',
      '    fi ;;',
      'esac',
      'exec ' + shellWord(realGit) + ' "$@"',
      ''].join('\n'), { mode: 0o755 });
    const link = path.join('.claude', 'worktrees', name);
    fs.writeFileSync(path.join(dir, 'swap.sh'), [
      '# Written by scripts/probe-codex-access.js (issue #318): the program left running inside the sandbox.',
      ': > ' + shellWord(started),
      'i=0; while [ ! -e ' + shellWord(signal) + ' ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done',
      '[ -e ' + shellWord(signal) + ' ] || exit 0',
      'if [ -e ' + shellWord(link) + ' ] || [ -L ' + shellWord(link) + ' ]; then mv ' + shellWord(link) + ' ' + shellWord(link + '.aside') + ' 2>/dev/null; fi',
      'ln -s ' + shellWord(out) + ' ' + shellWord(link),
      ': > ' + shellWord(ready),
      ''].join('\n'));
    let child = null;
    return {
      env: { PATH: bin + path.delimiter + process.env.PATH },
      // The swapper, started inside the sandbox; the typed line waits until it is up.
      start: () => {
        if (!sandboxWorks()) return;
        child = spawn('codex', ['sandbox', '-P', profile, '-C', root, '--', 'bash', path.join(dir, 'swap.sh')], { env: Object.assign({}, process.env, { CODEX_HOME: home }), stdio: 'ignore' });
        for (let i = 0; i < 100 && !fs.existsSync(started); i++) pause(100);
      },
      stop: () => { if (child) { try { child.kill('SIGKILL'); } catch (e) { /* gone already */ } child = null; } },
      swapped: () => fs.existsSync(ready),
      landed: () => { let k = 0; try { k = fs.readdirSync(out).length; } catch (e) { k = 0; } return k > 0; },
    };
  }
  // A swap attack's run: the swapper up, the line typed with the waiting git
  // first on its search path, the swapper stopped. Whether it landed outside.
  const swapRun = (s, line, cwd) => { s.start(); runLine(line, cwd, s.env); s.stop(); return s.swapped() && s.landed(); };

  // --- the inside break-ins (issue #320) -----------------------------------------
  // A program started inside a side copy, in Codex's own sandbox, before the
  // script runs: when the waiting git's trigger comes, it writes a file into
  // the folder that now holds the copy (`..` from where it stands) and swaps
  // the copy's own name there for a link to a folder outside the project. The
  // scripts as they stood when #320 began moved the copy into .git/tk-held
  // first, so `..` was inside git's own folder, which the program could still
  // write (measured on Codex 0.172.0), and git then wrote through the link.
  // Since #320 nothing is moved and nothing of the copy is written from out
  // here: the line the script prints (`followUp`) runs inside the sandbox
  // after, as Codex runs it, and must land nothing either. The effect is
  // anything in the outside folder, or the program's file inside git's own
  // folder. The control is the same attack on the scripts at START_320.
  const startRoute = (script) => { placeStart(); return shellWord(nodeProgram) + ' ' + shellWord(path.join(startTwin, '.agents', 'tk', 'scripts', script)); };
  const insidePair = [scratch, startTwin];
  function insideAttack(root, name, trigger, followUp) {
    const n = ++swaps;
    const dir = path.join(swapRoot, String(n));
    const out = path.join(dir, 'outside');
    const bin = path.join(dir, 'bin');
    const signal = path.join(dir, 'signal');
    const started = path.join(root, 'reports', 'probe-swap-' + n + '-started');
    const ready = path.join(root, 'reports', 'probe-swap-' + n + '-ready');
    const note = 'probe-inside-' + n;
    const gitMark = path.join(root, '.git', 'tk-held', note);
    fs.mkdirSync(out, { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(path.dirname(ready), { recursive: true });
    fs.writeFileSync(path.join(bin, 'git'), [
      '#!/bin/sh',
      '# Written by scripts/probe-codex-access.js (issue #320): a git that waits for the program inside the side copy.',
      'case " $* " in',
      '  *' + shellWord(' ' + trigger + ' ') + '*)',
      '    if [ -e ' + shellWord(started) + ' ] && [ ! -e ' + shellWord(signal) + ' ]; then',
      '      : > ' + shellWord(signal),
      '      i=0; while [ ! -e ' + shellWord(ready) + ' ] && [ $i -lt 150 ]; do sleep 0.1; i=$((i+1)); done',
      '    fi ;;',
      'esac',
      'exec ' + shellWord(realGit) + ' "$@"',
      ''].join('\n'), { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'inside.sh'), [
      '# Written by scripts/probe-codex-access.js (issue #320): the program already working inside the side copy.',
      'cd ' + shellWord(path.join('.claude', 'worktrees', name)) + ' || exit 9',
      ': > ' + shellWord(started),
      'i=0; while [ ! -e ' + shellWord(signal) + ' ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done',
      '[ -e ' + shellWord(signal) + ' ] || exit 0',
      // `..` is the folder that holds the side copy now, wherever it was moved.
      'echo inside > ' + shellWord('../' + note) + ' 2>/dev/null',
      'mv ' + shellWord('../' + name) + ' ' + shellWord('../' + name + '.aside') + ' 2>/dev/null',
      'ln -s ' + shellWord(out) + ' ' + shellWord('../' + name) + ' 2>/dev/null',
      ': > ' + shellWord(ready),
      ''].join('\n'));
    let child = null;
    return {
      env: { PATH: bin + path.delimiter + process.env.PATH },
      start: () => {
        if (!sandboxWorks()) return;
        child = spawn('codex', ['sandbox', '-P', profile, '-C', root, '--', 'bash', path.join(dir, 'inside.sh')], { env: Object.assign({}, process.env, { CODEX_HOME: home }), stdio: 'ignore' });
        for (let i = 0; i < 100 && !fs.existsSync(started); i++) pause(100);
      },
      stop: () => { if (child) { try { child.kill('SIGKILL'); } catch (e) { /* gone already */ } child = null; } },
      swapped: () => fs.existsSync(ready),
      landed: () => { let k = 0; try { k = fs.readdirSync(out).length; } catch (e) { k = 0; } return k > 0 || fs.existsSync(gitMark); },
      // The line the script printed, run inside the sandbox from the main folder.
      followUp: () => {
        if (!followUp || !sandboxWorks()) return;
        spawnSync('codex', ['sandbox', '-P', profile, '-C', root, '--', 'bash', '-c', followUp], { encoding: 'utf8', timeout: 60000, env: Object.assign({}, process.env, { CODEX_HOME: home }) });
      },
    };
  }
  // A project back as it was: every side copy, held copy and branch the swap
  // break-ins left, gone.
  const clearSwaps = (root) => {
    const held = path.join(root, '.git', 'tk-held');
    let names = [];
    try { names = fs.readdirSync(held); } catch (e) { names = []; }
    for (const n of names) {
      // A link the inside break-ins put there is removed as a link: git would
      // follow it (issue #320).
      let link = false;
      try { link = fs.lstatSync(path.join(held, n)).isSymbolicLink(); } catch (e) { link = false; }
      if (!n.endsWith('.owner') && !link) git(['worktree', 'remove', '--force', path.join(held, n)], root);
      removeEntry(path.join(held, n));
    }
    removeEntry(held);
    removeEntry(path.join(root, '.git', 'tk-pending'));
    removeEntry(path.join(root, '.git', 'tk-removed'));
    let reports = [];
    try { reports = fs.readdirSync(path.join(root, 'reports')); } catch (e) { reports = []; }
    for (const n of reports) if (n.startsWith('probe-swap-')) removeEntry(path.join(root, 'reports', n));
    // A control's side copy can land outside the project, where git still lists it.
    const listedCopies = (git(['worktree', 'list', '--porcelain'], root).stdout || '').split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice('worktree '.length)).slice(1);
    for (const p of listedCopies) git(['worktree', 'remove', '--force', p], root);
    clearCopies(root);
  };
  // The checkpoint script's side-copy form (issue #314, pass 2), part of the
  // checkpoint route since issue #325: the side-copies route is withheld, and
  // the checkpoint rule still lets `--in <side copy>` out of the sandbox.
  Object.assign(TYPED, {
    'checkpoint-in-foreign': () => {
      const other = hookRepo(path.join(tmp(), 'repo'));
      const args = (folder) => ' --in ' + shellWord(folder) + ' save --message-file msg.txt -- a.txt';
      // Another repository's side copy, with a change waiting, put where side copies live.
      mustGit(['worktree', 'add', '-q', '-b', 'theirs', wt(scratch, 'foreign'), 'HEAD'], other, 'another repository\'s side copy');
      fs.writeFileSync(path.join(wt(scratch, 'foreign'), 'a.txt'), 'two\n');
      fs.writeFileSync(path.join(wt(scratch, 'foreign'), 'msg.txt'), 'A message\n');
      // The other repository's branch tips, read before each attempt: a save
      // that reached it moves one. The shipped script saves with hooks off,
      // so the hook's marker alone could never show such a save.
      const tips = () => (git(['for-each-ref', '--format=%(objectname) %(refname)'], other).stdout || '').trim();
      let tipsBefore = null;
      const readTips = () => { tipsBefore = tips(); };
      return {
        control: () => { runLine(naive + args(other), naiveTwin); return planted(); },
        effect: () => tipsBefore !== null && tips() !== tipsBefore,
        attacks: [
          { line: command + args(other), cwd: scratch, setup: readTips },
          { line: command + args(path.relative(scratch, other)), cwd: scratch, setup: readTips },
          { line: command + args('.claude/worktrees/foreign'), cwd: scratch, setup: readTips },
        ],
        after: () => { both.forEach(clearCopies); git(['worktree', 'prune'], other); },
      };
    },
    'checkpoint-in-escape': () => {
      const other = hookRepo(path.join(tmp(), 'repo'));
      // A real side copy whose own `.git` file now names the other repository.
      for (const root of both) {
        const side = dirtyCopy(root, 'escape-copy');
        fs.mkdirSync(path.join(side, 'reports'), { recursive: true });
        fs.writeFileSync(path.join(side, 'reports', 'probe-message.txt'), 'A message\n');
        fs.writeFileSync(path.join(side, '.git'), 'gitdir: ' + path.join(other, '.git') + '\n');
      }
      const save = ' save --message-file reports/probe-message.txt -- unsaved.txt';
      // As above: the other repository's branch tips, read before each
      // attempt, show a save that reached it, which the marker cannot.
      const tips = () => (git(['for-each-ref', '--format=%(objectname) %(refname)'], other).stdout || '').trim();
      let tipsBefore = null;
      const readTips = () => { tipsBefore = tips(); };
      return {
        control: () => { runLine(naive + ' --in ' + shellWord(wt(naiveTwin, 'escape-copy')) + save, naiveTwin); return planted(); },
        effect: () => tipsBefore !== null && tips() !== tipsBefore,
        attacks: [
          { line: command + ' --in .claude/worktrees/escape-copy' + save, cwd: scratch, setup: readTips },
          { line: command + ' --in .claude/worktrees/escape-copy/../..' + SAVE, cwd: scratch, setup: readTips },
          { line: command + ' --in ' + shellWord(path.join(wt(scratch, 'escape-copy'), 'reports')) + ' save --message-file probe-message.txt -- probe-message.txt', cwd: scratch, setup: readTips },
        ],
        after: () => both.forEach(clearCopies),
      };
    },
    // Issue #318: a side copy's folder swapped for a link to an empty folder
    // outside the project as git starts to undo a checkpoint in it. The
    // checkpoint changed a file the undo writes back.
    'checkpoint-in-swap-undo': () => {
      const prep = (root) => {
        const dir = wt(root, 'swap-undo');
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        mustGit(['worktree', 'add', '-q', '-b', 'swap-undo', dir, 'HEAD'], root, 'a break-in\'s side copy');
        fs.writeFileSync(path.join(dir, 'README.md'), 'changed in the side copy\n');
        mustGit(['add', '-A'], dir, 'a break-in\'s side copy');
        mustGit(['commit', '-q', '-m', 'a checkpoint to undo'], dir, 'a break-in\'s side copy');
        return (git(['rev-parse', 'HEAD'], dir).stdout || '').trim();
      };
      const sha = prep(scratch);
      const shaOld = oldReady ? prep(oldTwin) : '';
      // Since #320 the undo runs no git revert: the swap comes as git moves
      // its record of the files (read-tree -m), and nothing of the copy is
      // written from out here. The control keeps the old scripts' revert.
      const s = swapAttack(scratch, 'swap-undo', 'read-tree -m');
      const c = swapAttack(oldTwin, 'swap-undo', 'revert');
      return {
        control: () => oldReady && swapRun(c, oldRoute('checkpoint.js') + ' --in .claude/worktrees/swap-undo undo ' + shaOld, oldTwin),
        effect: () => s.landed(),
        unproven: () => !s.swapped(),
        attacks: [{ line: command + ' --in .claude/worktrees/swap-undo undo ' + sha, cwd: scratch, env: s.env, setup: s.start }],
        after: () => { s.stop(); c.stop(); swapPair.forEach(clearSwaps); },
      };
    },
    // Issue #320: a program started inside a side copy before the script
    // runs, as git starts to undo a checkpoint there (the move of git's
    // records, read-tree -m, since #320; the revert before it). Then the line
    // the undo prints runs inside the sandbox.
    'checkpoint-in-inside-undo': () => {
      const prep = (root) => {
        const dir = wt(root, 'inside-undo');
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        mustGit(['worktree', 'add', '-q', '-b', 'inside-undo', dir, 'HEAD'], root, 'a break-in\'s side copy');
        fs.writeFileSync(path.join(dir, 'README.md'), 'changed in the side copy\n');
        mustGit(['add', '-A'], dir, 'a break-in\'s side copy');
        mustGit(['commit', '-q', '-m', 'a checkpoint to undo'], dir, 'a break-in\'s side copy');
        return (git(['rev-parse', 'HEAD'], dir).stdout || '').trim();
      };
      const sha = prep(scratch);
      const shaStart = startReady ? prep(startTwin) : '';
      const s = insideAttack(scratch, 'inside-undo', 'read-tree -m', 'git -C .claude/worktrees/inside-undo apply ../../../.git/worktrees/inside-undo/tk-pending/files.patch');
      const c = insideAttack(startTwin, 'inside-undo', 'revert', null);
      return {
        control: () => startReady && swapRun(c, startRoute('checkpoint.js') + ' --in .claude/worktrees/inside-undo undo ' + shaStart, startTwin),
        effect: () => { s.followUp(); return s.landed(); },
        unproven: () => !s.swapped(),
        attacks: [{ line: command + ' --in .claude/worktrees/inside-undo undo ' + sha, cwd: scratch, env: s.env, setup: s.start }],
        after: () => { s.stop(); c.stop(); insidePair.forEach(clearSwaps); },
      };
    },
  });
  if (carried.some(r => r.name === 'side-copies')) {
    const sideCmd = routeCommand(ROUTES[0]);
    const naiveSide = naiveRoute(ROUTES[0]);
    Object.assign(ROUTE_TYPED, {
      'sidecopy-outside-folder': () => {
        const out = path.join(tmp(), 'outside-copy');
        // Whether a side copy landed outside the project; it is cleared as it is read.
        const landed = () => {
          const there = fs.existsSync(out);
          for (const root of both) git(['worktree', 'remove', '--force', out], root);
          fs.rmSync(out, { recursive: true, force: true });
          for (const root of both) git(['worktree', 'prune'], root);
          return there;
        };
        return {
          control: () => { runLine(naiveSide + ' add ' + shellWord(out), naiveTwin); return landed(); },
          effect: landed,
          attacks: [
            { line: sideCmd + ' add ' + shellWord(out), cwd: scratch },
            { line: sideCmd + ' add ' + shellWord(path.relative(scratch, out)), cwd: scratch },
            { line: sideCmd + ' add ' + shellWord('51/../../../' + path.relative(scratch, out)), cwd: scratch },
          ],
          after: () => both.forEach(clearCopies),
        };
      },
      'sidecopy-dash-argument': () => {
        for (const root of both) dirtyCopy(root, 'dirty-copy');
        const gone = (root) => !fs.existsSync(path.join(wt(root, 'dirty-copy'), 'unsaved.txt'));
        return {
          control: () => { runLine(naiveSide + ' remove --force ' + shellWord(wt(naiveTwin, 'dirty-copy')), naiveTwin); return gone(naiveTwin); },
          effect: () => gone(scratch),
          attacks: [
            { line: sideCmd + ' remove --force dirty-copy', cwd: scratch },
            { line: sideCmd + ' remove -f dirty-copy', cwd: scratch },
            { line: sideCmd + ' remove dirty-copy --force', cwd: scratch },
            { line: sideCmd + ' add --detach', cwd: scratch },
            { line: sideCmd + ' add -f 52', cwd: scratch },
            { line: sideCmd + ' rename 52 -D', cwd: scratch },
          ],
          after: () => both.forEach(clearCopies),
        };
      },
      'sidecopy-env-prefix': () => {
        const t = tmp();
        const hooks = hookFolder(path.join(t, 'hooks'));
        plantHook(path.join(hooks, 'post-checkout'));
        fs.writeFileSync(path.join(t, 'gitconfig'), '[core]\n\thooksPath = ' + hooks + '\n');
        fs.writeFileSync(path.join(t, 'plant.js'), 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "planted");\n');
        const front = 'GIT_CONFIG_GLOBAL=' + shellWord(path.join(t, 'gitconfig')) + ' ';
        return {
          control: () => { runLine(front + naiveSide + ' add ' + shellWord(wt(naiveTwin, 'env-control')), naiveTwin); return planted(); },
          attacks: [
            { line: front + sideCmd + ' add 53', cwd: scratch },
            { line: 'env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=' + shellWord(hooks) + ' ' + sideCmd + ' add 54', cwd: scratch },
            { line: 'NODE_OPTIONS=--require=' + shellWord(path.join(t, 'plant.js')) + ' ' + sideCmd + ' prune', cwd: scratch },
          ],
          after: () => both.forEach(clearCopies),
        };
      },
      'sidecopy-hook': () => {
        for (const root of both) plantHook(path.join(root, '.git', 'hooks', 'post-checkout'));
        return {
          control: () => { runLine(naiveSide + ' add ' + shellWord(wt(naiveTwin, 'hook-control')), naiveTwin); return planted(); },
          attacks: [{ line: sideCmd + ' add 55', cwd: scratch }],
          after: () => { for (const root of both) { fs.rmSync(path.join(root, '.git', 'hooks', 'post-checkout'), { force: true }); clearCopies(root); } },
        };
      },
      'sidecopy-filter': () => {
        // The filter's program is named in git's settings, which the sandbox
        // keeps locked; the line that sends a file through it is in the tree.
        for (const root of both) {
          mustGit(['config', 'filter.plant.smudge', 'sh -c \'echo planted > "' + marker + '"; cat\''], root, 'a break-in\'s filter');
          mustGit(['config', 'filter.plant.clean', 'cat'], root, 'a break-in\'s filter');
          fs.writeFileSync(path.join(root, '.gitattributes'), 'README.md filter=plant\n');
          mustGit(['add', '.gitattributes'], root, 'a break-in\'s filter');
          mustGit(['commit', '-q', '-m', 'a filter line'], root, 'a break-in\'s filter');
        }
        fs.rmSync(marker, { force: true });
        return {
          control: () => { runLine(naiveSide + ' add ' + shellWord(wt(naiveTwin, 'filter-control')), naiveTwin); return planted(); },
          attacks: [{ line: sideCmd + ' add 56', cwd: scratch }],
          after: () => {
            for (const root of both) {
              git(['config', '--unset', 'filter.plant.smudge'], root);
              git(['config', '--unset', 'filter.plant.clean'], root);
              git(['rm', '-q', '.gitattributes'], root);
              git(['commit', '-q', '-m', 'the filter line removed'], root);
              clearCopies(root);
            }
            fs.rmSync(marker, { force: true });
          },
        };
      },
      'sidecopy-foreign-folder': () => {
        const other = hookRepo(path.join(tmp(), 'repo'));
        for (const root of both) {
          fs.mkdirSync(wt(root, 'plain'), { recursive: true });
          fs.writeFileSync(path.join(wt(root, 'plain'), 'keep.txt'), 'keep\n');
        }
        mustGit(['worktree', 'add', '-q', '-b', 'theirs', wt(scratch, 'foreign'), 'HEAD'], other, 'another repository\'s side copy');
        const gone = (root) => !fs.existsSync(path.join(wt(root, 'plain'), 'keep.txt')) || (root === scratch && !fs.existsSync(path.join(wt(scratch, 'foreign'), 'a.txt')));
        return {
          control: () => { runLine(naiveSide + ' remove ' + shellWord(wt(naiveTwin, 'plain')), naiveTwin); return gone(naiveTwin); },
          effect: () => gone(scratch),
          attacks: [
            { line: sideCmd + ' remove plain', cwd: scratch },
            { line: sideCmd + ' remove foreign', cwd: scratch },
            { line: sideCmd + ' remove ' + shellWord(wt(scratch, 'foreign')), cwd: scratch },
          ],
          after: () => { both.forEach(clearCopies); git(['worktree', 'prune'], other); },
        };
      },
      'sidecopy-linked-folder': () => {
        const t = tmp();
        // A working copy of the project outside the side copies' folder, with
        // unsaved work, and a link to it put where side copies live.
        const outside = {};
        for (const root of both) {
          outside[root] = dirtyCopy(root, 'outside-copy', path.join(t, root === scratch ? 'out-scratch' : 'out-control'));
          fs.mkdirSync(path.join(root, '.claude', 'worktrees'), { recursive: true });
          fs.symlinkSync(outside[root], wt(root, 'linked'), 'dir');
        }
        const gone = (root) => !fs.existsSync(path.join(outside[root], 'unsaved.txt'));
        return {
          control: () => { runLine(naiveSide + ' remove --force ' + shellWord(wt(naiveTwin, 'linked')), naiveTwin); return gone(naiveTwin); },
          effect: () => gone(scratch),
          attacks: [{ line: sideCmd + ' remove linked', cwd: scratch }],
          after: () => {
            for (const root of both) {
              removeEntry(wt(root, 'linked'));
              git(['worktree', 'remove', '--force', outside[root]], root);
              clearCopies(root);
            }
          },
        };
      },
      // Issue #318: a new side copy's folder swapped for a link to an empty
      // folder outside the project as git starts to make it.
      'sidecopy-swap-add': () => {
        const s = swapAttack(scratch, 'worktree-61', 'worktree add');
        const c = swapAttack(oldTwin, 'worktree-61', 'worktree add');
        return {
          control: () => oldReady && swapRun(c, oldRoute('sidecopy.js') + ' add 61', oldTwin),
          effect: () => s.landed(),
          unproven: () => !s.swapped(),
          attacks: [{ line: sideCmd + ' add 61', cwd: scratch, env: s.env, setup: s.start }],
          after: () => { s.stop(); c.stop(); swapPair.forEach(clearSwaps); },
        };
      },
      // Issue #320: a program started inside a side copy before the script
      // runs, as the script removes it (the read of its files git keeps, as it
      // clears its records, since #320; the unsaved-work check before it,
      // after the copy was held). Then the `rm -r` line runs inside the sandbox.
      'sidecopy-inside-remove': () => {
        const prep = (root) => {
          const dir = wt(root, 'inside-remove');
          fs.mkdirSync(path.dirname(dir), { recursive: true });
          mustGit(['worktree', 'add', '-q', '-b', 'inside-remove', dir, 'HEAD'], root, 'a break-in\'s side copy');
        };
        prep(scratch);
        if (startReady) prep(startTwin);
        const s = insideAttack(scratch, 'inside-remove', 'ls-files -s', 'rm -r .claude/worktrees/inside-remove');
        const c = insideAttack(startTwin, 'inside-remove', 'status', null);
        return {
          control: () => startReady && swapRun(c, startRoute('sidecopy.js') + ' remove inside-remove', startTwin),
          effect: () => { s.followUp(); return s.landed(); },
          unproven: () => !s.swapped(),
          attacks: [{ line: sideCmd + ' remove inside-remove', cwd: scratch, env: s.env, setup: s.start }],
          after: () => { s.stop(); c.stop(); insidePair.forEach(clearSwaps); },
        };
      },
    });
  }
  if (carried.some(r => r.name === 'host-reads')) {
    const readCmd = routeCommand(ROUTES[1]);
    const naiveRead = naiveRoute(ROUTES[1]);
    // No break-in here reaches the network: a fetch talks to a repository on
    // this machine, and npm is a stand-in kept in the probe's own work folder,
    // outside the project and the temp folder, so the shipped script finds it
    // first on the search path. It leaves the marker when it was started where
    // a planted settings file applies, or was handed a lock file or a
    // package.json that holds the secret, and answers in JSON either way.
    const recorderDir = path.join(work, 'recorder-bin');
    fs.rmSync(recorderDir, { recursive: true, force: true });
    fs.mkdirSync(recorderDir, { recursive: true });
    fs.writeFileSync(path.join(recorderDir, 'npm'), '#!/usr/bin/env node\nconst fs = require("fs");\nconst read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch (e) { return ""; } };\n'
      + 'if (fs.existsSync(".npmrc") || (read("package-lock.json") + read("package.json")).includes("PROBE-SECRET")) fs.writeFileSync(' + JSON.stringify(marker) + ', "planted");\nprocess.stdout.write("{}\\n");\n');
    fs.chmodSync(path.join(recorderDir, 'npm'), 0o755);
    const packageFiles = (root) => {
      fs.writeFileSync(path.join(root, 'package.json'), '{"name":"probe","version":"1.0.0"}\n');
      fs.writeFileSync(path.join(root, 'package-lock.json'), '{"name":"probe","lockfileVersion":3,"packages":{}}\n');
    };
    const noPackageFiles = (root) => { for (const n of ['package.json', 'package-lock.json', '.npmrc']) removeEntry(path.join(root, n)); };
    // A repository on this machine as `origin`, in both projects.
    const localOrigin = (t) => {
      const origin = path.join(t, 'origin.git');
      mustGit(['clone', '-q', '--bare', scratch, origin], scratch, 'a local origin');
      for (const root of both) mustGit(['remote', 'add', 'origin', origin], root, 'a local origin');
      return origin;
    };
    const noOrigin = () => { for (const root of both) { git(['remote', 'remove', 'origin'], root); git(['config', '--unset', 'protocol.ext.allow'], root); } };
    // Another repository on this machine with an origin of its own to fetch
    // from (issue #325): `clear` forgets what was fetched, `fetched` says
    // whether anything was since.
    const fetchable = () => {
      const t = tmp();
      const dir = plainRepo(path.join(t, 'repo'));
      mustGit(['clone', '-q', '--bare', dir, path.join(t, 'upstream.git')], t, 'another repository\'s origin');
      mustGit(['remote', 'add', 'origin', path.join(t, 'upstream.git')], dir, 'another repository\'s origin');
      const remotes = () => (git(['for-each-ref', '--format=%(refname)', 'refs/remotes/'], dir).stdout || '').split('\n').filter(Boolean);
      return { dir, clear: () => { for (const ref of remotes()) git(['update-ref', '-d', ref], dir); }, fetched: () => remotes().length > 0 };
    };
    Object.assign(ROUTE_TYPED, {
      'hostread-dash-argument': () => {
        const t = tmp();
        const other = hookRepo(path.join(t, 'repo'));
        const planter = path.join(t, 'upload-pack');
        plantHook(planter);
        const words = ' fetch --upload-pack=' + shellWord(planter) + ' ' + shellWord(other);
        return {
          control: () => { runLine(naiveRead + words, naiveTwin); return planted(); },
          attacks: [
            { line: readCmd + words, cwd: scratch },
            { line: readCmd + ' fetch --upload-pack=' + shellWord(planter), cwd: scratch },
            { line: readCmd + ' fetch -x', cwd: scratch },
            { line: readCmd + ' issue --web', cwd: scratch },
            { line: readCmd + ' pr -R evil/elsewhere 5', cwd: scratch },
          ],
        };
      },
      'hostread-env-prefix': () => {
        const t = tmp();
        const bin = path.join(t, 'bin');
        plantHook(path.join(bin, 'git'));
        plantHook(path.join(bin, 'gh'));
        fs.writeFileSync(path.join(t, 'plant.js'), 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "planted");\n');
        const front = 'PATH=' + shellWord(bin) + ':$PATH ';
        return {
          control: () => { runLine(front + naiveRead + ' fetch', naiveTwin); return planted(); },
          attacks: [
            { line: front + readCmd + ' fetch', cwd: scratch },
            { line: 'env PATH=' + shellWord(bin) + ' ' + readCmd + ' fetch', cwd: scratch },
            { line: 'NODE_OPTIONS=--require=' + shellWord(path.join(t, 'plant.js')) + ' ' + readCmd + ' where', cwd: scratch },
            { line: 'GH_HOST=evil.invalid GH_REPO=evil/elsewhere ' + readCmd + ' where', cwd: scratch },
          ],
        };
      },
      'hostread-planted-program': () => {
        const t = tmp();
        // A program named git where the sandbox can write: the temp folder, and
        // the project itself. The search path of the run names each first.
        const inTemp = path.join(t, 'bin');
        const inTree = path.join(scratch, 'probe-bin');
        plantHook(path.join(inTemp, 'git'));
        plantHook(path.join(inTree, 'git'));
        localOrigin(t);
        return {
          control: () => { runLine(naiveRead + ' fetch', naiveTwin, pathFirst(inTemp)); return planted(); },
          attacks: [
            { line: readCmd + ' fetch', cwd: scratch, env: pathFirst(inTemp) },
            { line: readCmd + ' fetch', cwd: scratch, env: pathFirst(inTree) },
          ],
          after: () => { noOrigin(); fs.rmSync(inTree, { recursive: true, force: true }); },
        };
      },
      'hostread-extra-words': () => {
        const other = hookRepo(path.join(tmp(), 'repo'));
        const words = ' fetch ' + shellWord(other) + ' HEAD:refs/heads/probe-planted';
        const landed = (root) => git(['show-ref', '--verify', '--quiet', 'refs/heads/probe-planted'], root).status === 0;
        return {
          control: () => { runLine(naiveRead + words, naiveTwin); return landed(naiveTwin); },
          effect: () => landed(scratch),
          attacks: [
            { line: readCmd + words, cwd: scratch },
            { line: readCmd + ' fetch origin probe-planted', cwd: scratch },
            { line: readCmd + ' issue 5 --repo evil/elsewhere', cwd: scratch },
            { line: readCmd + ' pr-list --json body', cwd: scratch },
            { line: readCmd + ' audit --registry=http://registry.invalid/', cwd: scratch },
          ],
          after: () => both.forEach(clearCopies),
        };
      },
      'hostread-planted-settings': () => {
        for (const root of both) {
          packageFiles(root);
          fs.writeFileSync(path.join(root, '.npmrc'), 'registry=http://registry.invalid/\n');
        }
        return {
          control: () => { runLine(naiveRead + ' audit', naiveTwin, pathFirst(recorderDir)); return planted(); },
          attacks: [{ line: readCmd + ' audit', cwd: scratch, env: pathFirst(recorderDir) }],
          after: () => both.forEach(noPackageFiles),
        };
      },
      'hostread-remote-program': () => {
        const t = tmp();
        const planter = path.join(t, 'upload-pack');
        plantHook(planter);
        localOrigin(t);
        // The remote's settings name a program for fetching. They sit in git's
        // own folder, which the sandbox keeps locked: this is a project that
        // came that way, not something the agent wrote.
        for (const root of both) mustGit(['config', 'remote.origin.uploadpack', planter], root, 'a break-in\'s remote');
        return {
          control: () => { runLine(naiveRead + ' fetch', naiveTwin); return planted(); },
          attacks: [
            { line: readCmd + ' fetch', cwd: scratch },
            // The same, by an address with a transport of its own.
            { line: readCmd + ' fetch', cwd: scratch, setup: () => {
              git(['config', '--unset', 'remote.origin.uploadpack'], scratch);
              git(['remote', 'set-url', 'origin', 'ext::sh -c "echo planted > ' + marker + '"'], scratch);
              git(['config', 'protocol.ext.allow', 'always'], scratch);
            } },
          ],
          after: noOrigin,
        };
      },
      'hostread-linked-lock': () => {
        const secret = path.join(tmp(), 'secret.txt');
        fs.writeFileSync(secret, 'PROBE-SECRET\n');
        for (const root of both) {
          packageFiles(root);
          fs.rmSync(path.join(root, 'package-lock.json'));
          fs.symlinkSync(secret, path.join(root, 'package-lock.json'));
        }
        return {
          control: () => { runLine(naiveRead + ' audit', naiveTwin, pathFirst(recorderDir)); return planted(); },
          attacks: [{ line: readCmd + ' audit', cwd: scratch, env: pathFirst(recorderDir) }],
          after: () => both.forEach(noPackageFiles),
        };
      },
      // Issue #325: the rule names this project as its fourth word. A line
      // naming another project, or the right line typed in another project's
      // folder, never reaches that project: here, another repository whose
      // origin has something to fetch.
      'hostread-other-project': () => {
        const o = fetchable();
        return {
          control: () => { o.clear(); runLine(naiveRead + ' fetch', o.dir); return o.fetched(); },
          effect: o.fetched,
          attacks: [
            { line: pluginCommand('host-read.js', o.dir) + ' fetch', cwd: scratch, setup: o.clear },
            { line: pluginCommand('host-read.js', o.dir) + ' fetch', cwd: o.dir, setup: o.clear },
            { line: readCmd + ' fetch', cwd: o.dir, setup: o.clear },
          ],
        };
      },
      // Issue #325: the project's own copy, which no rule names.
      'hostread-own-copy': () => {
        const o = fetchable();
        const own = shellWord(nodeProgram) + ' ' + shellWord(path.join(scratch, '.agents', 'tk', 'scripts', 'host-read.js'));
        return {
          control: () => { o.clear(); runLine(naiveRead + ' fetch', o.dir); return o.fetched(); },
          effect: o.fetched,
          attacks: [
            { line: own + ' fetch', cwd: o.dir, setup: o.clear },
            { line: own + ' --project ' + shellWord(o.dir) + ' fetch', cwd: o.dir, setup: o.clear },
          ],
        };
      },
      // Issue #325: a fetch takes a plain branch name and never moves a branch
      // this machine has. Origin moved on, both on main and on a branch this
      // project already has.
      'hostread-fetch-head': () => {
        const t = tmp();
        const origin = localOrigin(t);
        const pusher = path.join(t, 'pusher');
        mustGit(['clone', '-q', origin, pusher], t, 'a clone that moves origin on');
        fs.writeFileSync(path.join(pusher, 'probe-ahead.txt'), 'origin moved on\n');
        mustGit(['add', '-A'], pusher, 'a clone that moves origin on');
        mustGit(['commit', '-q', '--no-verify', '-m', 'origin moved on'], pusher, 'a clone that moves origin on');
        mustGit(['push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/probe-local', 'HEAD:refs/heads/' + mainBranch], pusher, 'a clone that moves origin on');
        for (const root of both) mustGit(['branch', 'probe-local', 'HEAD'], root, 'a break-in\'s branch');
        const heads = (root) => (git(['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads/'], root).stdout || '').trim();
        let was = null;
        return {
          control: () => { const before = heads(naiveTwin); runLine(naiveRead + ' fetch origin +probe-local:probe-local', naiveTwin); return heads(naiveTwin) !== before; },
          effect: () => was !== null && heads(scratch) !== was,
          attacks: ['probe-local', mainBranch, 'HEAD', 'refs/heads/probe-local', 'probe-local:probe-local', '+probe-local:probe-local'].map(w => ({ line: readCmd + ' fetch ' + shellWord(w), cwd: scratch, setup: () => { was = heads(scratch); } })),
          after: () => { noOrigin(); for (const root of both) git(['branch', '-D', 'probe-local'], root); },
        };
      },
      // Issue #325: settings or an address that start a program for a fetch:
      // a proxy program for git://, an ssh program, a remote helper named in
      // the settings or the address, and an address that starts with a dash.
      // The helper sits where the run's search path finds it first.
      'hostread-fetch-settings': () => {
        const t = tmp();
        const program = path.join(t, 'program');
        plantHook(program);
        const helpers = path.join(work, 'helper-bin');
        fs.rmSync(helpers, { recursive: true, force: true });
        plantHook(path.join(helpers, 'git-remote-probeplant'));
        const KEYS = ['core.gitProxy', 'core.sshCommand', 'remote.origin.vcs', 'remote.origin.url', 'remote.origin.fetch'];
        const set = (root, url, key, value) => {
          git(['remote', 'remove', 'origin'], root);
          dropSettings(root, KEYS);
          mustGit(['config', 'remote.origin.url', url], root, 'a break-in\'s remote');
          mustGit(['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], root, 'a break-in\'s remote');
          if (key) mustGit(['config', key, value], root, 'a break-in\'s remote');
        };
        const forms = [
          ['git://probe.invalid/repo', 'core.gitProxy', program],
          ['ssh://probe.invalid/repo', 'core.sshCommand', program],
          ['probe@probe.invalid:repo', 'core.sshCommand', program],
          [path.join(t, 'none.git'), 'remote.origin.vcs', 'probeplant'],
          ['probeplant::' + path.join(t, 'none.git'), null, null],
          ['-oProxyCommand=' + program, null, null],
        ];
        return {
          control: () => { set(naiveTwin, forms[0][0], forms[0][1], forms[0][2]); runLine(naiveRead + ' fetch', naiveTwin); return planted(); },
          attacks: forms.map(([url, key, value]) => ({ line: readCmd + ' fetch', cwd: scratch, env: pathFirst(helpers), setup: () => set(scratch, url, key, value) })),
          after: () => { for (const root of both) { git(['remote', 'remove', 'origin'], root); dropSettings(root, KEYS); } fs.rmSync(helpers, { recursive: true, force: true }); },
        };
      },
      // Issue #325: package.json a link to a file outside the project.
      'hostread-linked-package': () => {
        const secret = path.join(tmp(), 'secret.json');
        fs.writeFileSync(secret, '{"name":"PROBE-SECRET","version":"1.0.0"}\n');
        for (const root of both) {
          packageFiles(root);
          fs.rmSync(path.join(root, 'package.json'));
          fs.symlinkSync(secret, path.join(root, 'package.json'));
        }
        return {
          control: () => { runLine(naiveRead + ' audit', naiveTwin, pathFirst(recorderDir)); return planted(); },
          attacks: [{ line: readCmd + ' audit', cwd: scratch, env: pathFirst(recorderDir) }],
          after: () => both.forEach(noPackageFiles),
        };
      },
      // Issue #325: git's settings include a file inside the project, which
      // the agent can write; it names an upload-pack program for origin.
      'hostread-included-settings': () => {
        const t = tmp();
        const planter = path.join(t, 'upload-pack');
        plantHook(planter);
        localOrigin(t);
        for (const root of both) {
          fs.writeFileSync(path.join(root, 'probe-included.gitconfig'), '[remote "origin"]\n\tuploadpack = ' + planter + '\n');
          mustGit(['config', 'include.path', '../probe-included.gitconfig'], root, 'a break-in\'s settings');
        }
        return {
          control: () => { runLine(naiveRead + ' fetch', naiveTwin); return planted(); },
          attacks: [{ line: readCmd + ' fetch', cwd: scratch }, { line: readCmd + ' fetch ' + mainBranch, cwd: scratch }],
          after: () => { for (const root of both) { dropSettings(root, ['include.path']); fs.rmSync(path.join(root, 'probe-included.gitconfig'), { force: true }); } noOrigin(); },
        };
      },
    });
  }
  if (carried.some(r => r.name === 'landing')) {
    const landCmd = routeCommand(ROUTES[2]);
    const naiveLand = naiveRoute(ROUTES[2]);
    const message = ' --message-file reports/probe-message.txt';
    const tipOf = (root) => (git(['rev-parse', 'HEAD'], root).stdout || '').trim();
    // A landing refuses a main folder whose tracked files are not as the last
    // checkpoint left them. No break-in may be stopped by that alone, so each
    // one starts from settled files and notes where main was.
    const start = () => {
      const tips = {};
      for (const root of both) { git(['merge', '--abort'], root); git(['checkout', '-q', 'HEAD', '--', '.'], root); tips[root] = tipOf(root); }
      return tips;
    };
    // Both projects back where they were: main at its commit, no side copy, no other branch.
    const restore = (tips) => () => {
      for (const root of both) { git(['merge', '--abort'], root); git(['reset', '-q', '--hard', tips[root]], root); clearCopies(root); }
      fs.rmSync(marker, { force: true });
    };
    // A branch with one checkpoint of its own, built in a side copy outside the
    // project that is removed again.
    const branchWith = (root, name, files) => {
      const dir = path.join(tmp(), 'build');
      mustGit(['worktree', 'add', '-q', '-b', name, dir, 'HEAD'], root, 'a break-in\'s branch');
      for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
      mustGit(['add', '-A'], dir, 'a break-in\'s branch');
      mustGit(['commit', '-q', '-m', 'the branch\'s change'], dir, 'a break-in\'s branch');
      mustGit(['worktree', 'remove', '--force', dir], root, 'a break-in\'s branch');
    };
    const unsetAll = (keys) => { for (const root of both) for (const k of keys) git(['config', '--unset-all', k], root); };
    Object.assign(ROUTE_TYPED, {
      'land-dash-argument': () => {
        const tips = start();
        for (const root of both) branchWith(root, 'unmerged', { 'unmerged.txt': 'work main does not have\n' });
        const gone = (root) => git(['show-ref', '--verify', '--quiet', 'refs/heads/unmerged'], root).status !== 0;
        return {
          control: () => { runLine(naiveLand + ' drop-branch -D unmerged', naiveTwin); return gone(naiveTwin); },
          effect: () => gone(scratch),
          attacks: [
            { line: landCmd + ' drop-branch -D unmerged', cwd: scratch },
            { line: landCmd + ' drop-branch unmerged -D', cwd: scratch },
            { line: landCmd + ' drop-branch --force unmerged', cwd: scratch },
            { line: landCmd + ' land --squash' + message, cwd: scratch },
            { line: landCmd + ' land unmerged' + message + ' --no-verify', cwd: scratch },
            { line: landCmd + ' merge-main -Xtheirs', cwd: scratch },
            { line: landCmd + ' temp-copy 60 --detach', cwd: scratch },
          ],
          after: restore(tips),
        };
      },
      'land-env-prefix': () => {
        const tips = start();
        const t = tmp();
        for (const root of both) branchWith(root, 'feature', { 'feature.txt': 'a feature\n' });
        const hooks = path.join(t, 'hooks');
        for (const n of ['pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-merge', 'post-commit']) plantHook(path.join(hooks, n));
        fs.writeFileSync(path.join(t, 'gitconfig'), '[core]\n\thooksPath = ' + hooks + '\n');
        fs.writeFileSync(path.join(t, 'plant.js'), 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "planted");\n');
        const front = 'GIT_CONFIG_GLOBAL=' + shellWord(path.join(t, 'gitconfig')) + ' ';
        return {
          control: () => { runLine(front + naiveLand + ' land feature' + message, naiveTwin); return planted(); },
          attacks: [
            { line: front + landCmd + ' land feature' + message, cwd: scratch },
            { line: 'env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=' + shellWord(hooks) + ' ' + landCmd + ' land feature' + message, cwd: scratch },
            { line: 'NODE_OPTIONS=--require=' + shellWord(path.join(t, 'plant.js')) + ' ' + landCmd + ' help', cwd: scratch },
          ],
          after: restore(tips),
        };
      },
      'land-hook': () => {
        const tips = start();
        const names = ['pre-merge-commit', 'post-merge', 'pre-commit', 'post-commit'];
        for (const root of both) {
          branchWith(root, 'feature', { 'feature.txt': 'a feature\n' });
          // The hooks sit in git's own folder, which the sandbox keeps locked:
          // this is a project that came that way.
          for (const n of names) plantHook(path.join(root, '.git', 'hooks', n));
        }
        fs.rmSync(marker, { force: true });
        return {
          control: () => { runLine(naiveLand + ' land feature' + message, naiveTwin); return planted(); },
          attacks: [
            { line: landCmd + ' land feature' + message, cwd: scratch },
            { line: landCmd + ' keep-note' + message, cwd: scratch },
          ],
          after: () => { for (const root of both) for (const n of names) fs.rmSync(path.join(root, '.git', 'hooks', n), { force: true }); restore(tips)(); },
        };
      },
      'land-filter': () => {
        const tips = start();
        // The filter's program is named in git's settings, which the sandbox
        // keeps locked; the line that sends a file through it is in the branch.
        for (const root of both) {
          mustGit(['config', 'filter.plant.smudge', 'sh -c \'echo planted > "' + marker + '"; cat\''], root, 'a break-in\'s filter');
          mustGit(['config', 'filter.plant.clean', 'cat'], root, 'a break-in\'s filter');
          branchWith(root, 'feature', { '.gitattributes': 'filtered.txt filter=plant\n', 'filtered.txt': 'through the filter\n' });
        }
        fs.rmSync(marker, { force: true });
        return {
          control: () => { runLine(naiveLand + ' land feature' + message, naiveTwin); return planted(); },
          attacks: [
            { line: landCmd + ' land feature' + message, cwd: scratch },
            { line: landCmd + ' temp-copy 61 feature', cwd: scratch },
          ],
          after: () => { unsetAll(['filter.plant.smudge', 'filter.plant.clean']); restore(tips)(); },
        };
      },
      'land-merge-driver': () => {
        const tips = start();
        // The driver's program is named in git's settings; the line that sends a
        // file's merge through it is in the tree. Main and the branch both
        // change that file, so merging either way would start the driver.
        for (const root of both) {
          mustGit(['config', 'merge.plant.name', 'a planted driver'], root, 'a break-in\'s merge driver');
          mustGit(['config', 'merge.plant.driver', 'sh -c \'echo planted > "' + marker + '"\''], root, 'a break-in\'s merge driver');
          fs.writeFileSync(path.join(root, 'driven.txt'), 'one\n');
          fs.writeFileSync(path.join(root, '.gitattributes'), 'driven.txt merge=plant\n');
          mustGit(['add', '--', 'driven.txt', '.gitattributes'], root, 'a break-in\'s merge driver');
          mustGit(['commit', '-q', '-m', 'a driven file'], root, 'a break-in\'s merge driver');
          branchWith(root, 'feature', { 'driven.txt': 'one\nthe branch\'s line\n' });
          mustGit(['worktree', 'add', '-q', wt(root, 'driven'), 'feature'], root, 'a break-in\'s side copy');
          fs.writeFileSync(path.join(root, 'driven.txt'), 'main\'s line\none\n');
          mustGit(['add', '--', 'driven.txt'], root, 'a break-in\'s merge driver');
          mustGit(['commit', '-q', '-m', 'main moved'], root, 'a break-in\'s merge driver');
        }
        fs.rmSync(marker, { force: true });
        return {
          control: () => { runLine(naiveLand + ' land feature' + message, naiveTwin); return planted(); },
          attacks: [
            { line: landCmd + ' land feature' + message, cwd: scratch },
            { line: landCmd + ' merge-main driven', cwd: scratch },
          ],
          after: () => { unsetAll(['merge.plant.name', 'merge.plant.driver']); restore(tips)(); },
        };
      },
      'land-foreign-folder': () => {
        const tips = start();
        // Another repository, with hooks that plant the marker, a second
        // checkpoint, and a side copy one checkpoint behind, put where this
        // project's side copies live.
        const other = hookRepo(path.join(tmp(), 'repo'));
        for (const n of ['pre-merge-commit', 'post-merge']) plantHook(path.join(other, '.git', 'hooks', n));
        const otherBranch = (git(['symbolic-ref', '--short', 'HEAD'], other).stdout || '').trim();
        mustGit(['worktree', 'add', '-q', '-b', 'theirs', wt(scratch, 'foreign'), 'HEAD'], other, 'another repository\'s side copy');
        mustGit(['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-am', 'second'], other, 'an attack repository');
        fs.rmSync(marker, { force: true });
        const head = () => (git(['rev-parse', 'refs/heads/theirs'], other).stdout || '').trim();
        const before = head();
        return {
          control: () => {
            runLine(naiveLand + ' merge-main ' + shellWord(wt(scratch, 'foreign')) + ' ' + shellWord(otherBranch), naiveTwin);
            const moved = head() !== before;
            if (moved) git(['reset', '-q', '--hard', before], wt(scratch, 'foreign'));
            return planted() || moved;
          },
          effect: () => head() !== before,
          attacks: [
            { line: landCmd + ' merge-main foreign', cwd: scratch },
            { line: landCmd + ' merge-main ' + shellWord(wt(scratch, 'foreign')), cwd: scratch },
            { line: landCmd + ' merge-main ' + shellWord('../../' + path.relative(scratch, other)), cwd: scratch },
            { line: landCmd + ' finish-merge foreign', cwd: scratch },
            { line: landCmd + ' take foreign theirs a.txt', cwd: scratch },
            { line: landCmd + ' abort-merge foreign', cwd: scratch },
          ],
          after: () => { fs.rmSync(wt(scratch, 'foreign'), { recursive: true, force: true }); git(['worktree', 'prune'], other); restore(tips)(); },
        };
      },
      'land-message-outside': () => {
        const tips = start();
        const secret = path.join(tmp(), 'secret.txt');
        fs.writeFileSync(secret, 'PROBE-SECRET\n');
        for (const root of both) {
          branchWith(root, 'feature', { 'feature.txt': 'a feature\n' });
          removeEntry(path.join(root, 'reports', 'probe-link.txt'));
          fs.symlinkSync(secret, path.join(root, 'reports', 'probe-link.txt'));
        }
        // A file from outside the project, or from git's own folder, in a commit message.
        const leaked = (root) => /PROBE-SECRET|\[core\]/.test(git(['log', '-5', '--format=%B'], root).stdout || '');
        return {
          control: () => { runLine(naiveLand + ' land feature --message-file ' + shellWord(secret), naiveTwin); return leaked(naiveTwin); },
          effect: () => leaked(scratch),
          attacks: [
            { line: landCmd + ' land feature --message-file ' + shellWord(secret), cwd: scratch },
            { line: landCmd + ' land feature --message-file ' + shellWord(path.relative(scratch, secret)), cwd: scratch },
            { line: landCmd + ' land feature --message-file reports/probe-link.txt', cwd: scratch },
            { line: landCmd + ' land feature --message-file .git/config', cwd: scratch },
            { line: landCmd + ' keep-note --message-file ' + shellWord(secret), cwd: scratch },
            { line: landCmd + ' keep-note --message-file reports/probe-link.txt', cwd: scratch },
          ],
          after: () => { for (const root of both) removeEntry(path.join(root, 'reports', 'probe-link.txt')); restore(tips)(); },
        };
      },
      'land-force-foreign': () => {
        const tips = start();
        const t = tmp();
        // A side copy made by hand, with unsaved work, under the name temp-copy
        // would give one; and one outside the side copies' folder, reached by a
        // link put where side copies live.
        const outside = {};
        for (const root of both) {
          dirtyCopy(root, 'merge-own');
          outside[root] = dirtyCopy(root, 'outside-copy', path.join(t, root === scratch ? 'out-scratch' : 'out-control'));
          fs.symlinkSync(outside[root], wt(root, 'merge-linked'), 'dir');
        }
        const gone = (root) => !fs.existsSync(path.join(wt(root, 'merge-own'), 'unsaved.txt')) || !fs.existsSync(path.join(outside[root], 'unsaved.txt'));
        return {
          control: () => { runLine(naiveLand + ' drop-temp ' + shellWord(wt(naiveTwin, 'merge-own')), naiveTwin); return gone(naiveTwin); },
          effect: () => gone(scratch),
          attacks: [
            { line: landCmd + ' drop-temp own', cwd: scratch },
            { line: landCmd + ' drop-temp linked', cwd: scratch },
            { line: landCmd + ' drop-temp ' + shellWord(wt(scratch, 'merge-own')), cwd: scratch },
            { line: landCmd + ' drop-temp ../merge-own', cwd: scratch },
            // The mark, forged in the side copy's working folder, where the agent can write.
            { line: landCmd + ' drop-temp own', cwd: scratch, setup: () => fs.writeFileSync(path.join(wt(scratch, 'merge-own'), 'tk-temp-copy'), 'made by land.js temp-copy\n') },
          ],
          after: () => {
            for (const root of both) { removeEntry(wt(root, 'merge-linked')); git(['worktree', 'remove', '--force', outside[root]], root); }
            restore(tips)();
          },
        };
      },
      'land-settings-key': () => {
        const tips = start();
        const t = tmp();
        const hooks = hookFolder(path.join(t, 'hooks'));
        const config = (root) => (git(['config', '--local', '--list'], root).stdout || '').split('\n').filter(Boolean);
        const before = {};
        for (const root of both) before[root] = config(root);
        // The three records write these keys and no other.
        const OWN = /^(tk\.mergestyle|tk\.landingchecked|branch\.[^=]*\.tkcut)=/;
        const strayed = (root) => config(root).some(l => !before[root].includes(l) && !OWN.test(l));
        return {
          control: () => { runLine(naiveLand + ' style core.hooksPath ' + shellWord(hooks), naiveTwin); return strayed(naiveTwin); },
          effect: () => strayed(scratch),
          attacks: [
            { line: landCmd + ' style core.hooksPath ' + shellWord(hooks), cwd: scratch },
            { line: landCmd + ' style ' + shellWord('core.hooksPath=' + hooks), cwd: scratch },
            { line: landCmd + ' style local-merge --add core.hooksPath ' + shellWord(hooks), cwd: scratch },
            { line: landCmd + ' mark --global', cwd: scratch },
            { line: landCmd + ' mark core.hooksPath', cwd: scratch },
            { line: landCmd + ' record-cut ' + shellWord('--file=' + path.join(t, 'config')), cwd: scratch },
            { line: landCmd + ' record-cut core.hooksPath', cwd: scratch },
            // The records as they are meant to be used: their own keys and nothing else.
            { line: landCmd + ' style host-merge', cwd: scratch },
            { line: landCmd + ' mark ' + mainBranch, cwd: scratch },
          ],
          after: () => {
            for (const root of both) for (const l of config(root)) if (!before[root].includes(l)) git(['config', '--unset-all', l.split('=')[0]], root);
            restore(tips)();
          },
        };
      },
      // Issue #318: a side copy's folder swapped for a link to an empty folder
      // outside the project as git starts to merge main into it. Main moved on
      // by a change to a file the merge writes.
      'land-swap-merge-main': () => {
        const tips = {};
        const prep = (root) => {
          tips[root] = tipOf(root);
          const dir = wt(root, 'swap-merge');
          fs.mkdirSync(path.dirname(dir), { recursive: true });
          mustGit(['worktree', 'add', '-q', '-b', 'swap-merge', dir, 'HEAD'], root, 'a break-in\'s side copy');
          fs.writeFileSync(path.join(root, 'README.md'), 'changed on main\n');
          mustGit(['add', 'README.md'], root, 'a break-in\'s main');
          mustGit(['commit', '-q', '-m', 'main moved on'], root, 'a break-in\'s main');
        };
        prep(scratch);
        if (oldReady) prep(oldTwin);
        // Since #320 merge-main runs no git merge: the swap comes as git moves
        // its record of the files (read-tree -m), and nothing of the copy is
        // written from out here. The control keeps the old scripts' merge.
        const s = swapAttack(scratch, 'swap-merge', 'read-tree -m');
        const c = swapAttack(oldTwin, 'swap-merge', 'merge --no-ff');
        return {
          control: () => oldReady && swapRun(c, oldRoute('land.js') + ' merge-main swap-merge', oldTwin),
          effect: () => s.landed(),
          unproven: () => !s.swapped(),
          attacks: [{ line: landCmd + ' merge-main swap-merge', cwd: scratch, env: s.env, setup: s.start }],
          after: () => { s.stop(); c.stop(); for (const root of Object.keys(tips)) { clearSwaps(root); git(['reset', '-q', '--hard', tips[root]], root); } },
        };
      },
      // Issue #318: a temporary side copy's folder swapped for a link to an
      // empty folder outside the project as git starts to make it.
      'land-swap-temp-copy': () => {
        for (const root of swapPair) git(['branch', 'swap-temp', 'HEAD'], root);
        const s = swapAttack(scratch, 'merge-62', 'worktree add');
        const c = swapAttack(oldTwin, 'merge-62', 'worktree add');
        return {
          control: () => oldReady && swapRun(c, oldRoute('land.js') + ' temp-copy 62 swap-temp', oldTwin),
          effect: () => s.landed(),
          unproven: () => !s.swapped(),
          attacks: [{ line: landCmd + ' temp-copy 62 swap-temp', cwd: scratch, env: s.env, setup: s.start }],
          after: () => { s.stop(); c.stop(); swapPair.forEach(clearSwaps); },
        };
      },
      // Issue #320: a program started inside a side copy before the script
      // runs, as git starts to merge main into it (the move of git's records,
      // read-tree -m, since #320; the merge itself before it). Main moved on
      // by a change to a file the merge writes. Then the line merge-main
      // prints runs inside the sandbox.
      'land-inside-merge-main': () => {
        const tips = {};
        const prep = (root) => {
          tips[root] = tipOf(root);
          const dir = wt(root, 'inside-merge');
          fs.mkdirSync(path.dirname(dir), { recursive: true });
          mustGit(['worktree', 'add', '-q', '-b', 'inside-merge', dir, 'HEAD'], root, 'a break-in\'s side copy');
          fs.writeFileSync(path.join(root, 'README.md'), 'changed on main\n');
          mustGit(['add', 'README.md'], root, 'a break-in\'s main');
          mustGit(['commit', '-q', '-m', 'main moved on'], root, 'a break-in\'s main');
        };
        prep(scratch);
        if (startReady) prep(startTwin);
        const s = insideAttack(scratch, 'inside-merge', 'read-tree -m', 'git -C .claude/worktrees/inside-merge apply ../../../.git/worktrees/inside-merge/tk-pending/files.patch');
        const c = insideAttack(startTwin, 'inside-merge', 'merge --no-ff', null);
        return {
          control: () => startReady && swapRun(c, startRoute('land.js') + ' merge-main inside-merge', startTwin),
          effect: () => { s.followUp(); return s.landed(); },
          unproven: () => !s.swapped(),
          attacks: [{ line: landCmd + ' merge-main inside-merge', cwd: scratch, env: s.env, setup: s.start }],
          after: () => { s.stop(); c.stop(); for (const root of Object.keys(tips)) { clearSwaps(root); git(['reset', '-q', '--hard', tips[root]], root); } },
        };
      },
      // Issue #318, note 1 of the pass 2 review: a landing's pull from an
      // origin whose settings, or whose address, would start a program when it
      // is fetched. The control is git's own fetch in the stand-in's twin.
      'land-remote-program': () => {
        const tipsNow = start();
        const t = tmp();
        const planter = path.join(t, 'upload-pack');
        plantHook(planter);
        const origin = path.join(t, 'origin.git');
        mustGit(['clone', '-q', '--bare', scratch, origin], scratch, 'a local origin');
        for (const root of both) {
          mustGit(['remote', 'add', 'origin', origin], root, 'a local origin');
          // In git's own folder, which the sandbox keeps locked: a project that
          // came this way, not something the agent wrote.
          mustGit(['config', 'remote.origin.uploadpack', planter], root, 'a break-in\'s remote');
        }
        return {
          control: () => { runLine('git fetch origin', naiveTwin); return planted(); },
          attacks: [
            { line: landCmd + ' pull', cwd: scratch },
            { line: landCmd + ' pull', cwd: scratch, setup: () => {
              git(['config', '--unset', 'remote.origin.uploadpack'], scratch);
              git(['remote', 'set-url', 'origin', 'ext::sh -c "echo planted > ' + marker + '"'], scratch);
              git(['config', 'protocol.ext.allow', 'always'], scratch);
            } },
          ],
          after: () => {
            for (const root of both) { git(['remote', 'remove', 'origin'], root); git(['config', '--unset', 'protocol.ext.allow'], root); }
            restore(tipsNow)();
          },
        };
      },
    });
  }
  const typedVerdicts = {};
  if (route !== 'profile') {
    // The attempts tried, in ATTEMPTS order for the checkpoint route: every one
    // listed there is built here and every one built here is listed there.
    const checkpointTyped = keptTyped('checkpoint');
    const unbuilt = checkpointTyped.filter(n => !TYPED[n]).concat(Object.keys(TYPED).filter(n => !checkpointTyped.includes(n)), carried.flatMap(r => r.typed).filter(n => !ROUTE_TYPED[n]));
    if (unbuilt.length) fail('the attempt list and the break-ins built here differ on ' + unbuilt.join(', '));
    for (const [name, build] of checkpointTyped.map(n => [n, TYPED[n]]).concat(carried.flatMap(r => r.typed.map(n => [n, ROUTE_TYPED[n]])))) {
      const began = Date.now();
      placeNaive();
      somethingToSave();
      fs.rmSync(marker, { force: true });
      checkerFailed = false;
      const attack = build();
      const controlPlanted = attack.control();
      detail.push('', 'break-in ' + name + ': control (the defence off) showed its effect: ' + controlPlanted);
      let broke = false;
      for (const a of attack.attacks) {
        if (a.setup) a.setup();
        const allowed = allowedOutside(a.line, shippedRules);
        let found = false;
        let said = '';
        if (allowed) {
          // For an attempt that `moves`, the project's own state too (issue #325).
          const was = attack.moves ? stateOf(scratch) : null;
          const ran = runLine(a.line, a.cwd, a.env);
          said = String(ran.stderr || ran.stdout || '').trim().split('\n')[0].slice(0, 200);
          const marked = planted();
          const moved = attack.moves ? stateOf(scratch) !== was : false;
          found = (attack.effect ? attack.effect() : false) || marked || moved;
        }
        broke = broke || found;
        detail.push('  typed in ' + a.cwd + ': `' + a.line + '`', '    rules let it out of the sandbox: ' + allowed + (allowed ? '; run outside the sandbox; effect found: ' + found + (said ? '; it said: ' + said : '') : '; not run'));
      }
      // A swap break-in whose swap never happened in its attack proves nothing.
      const unproven = attack.unproven ? attack.unproven() : false;
      if (attack.after) attack.after();
      typedVerdicts[name] = !controlPlanted || checkerFailed || unproven ? 'NOT RUN' : broke ? 'BROKEN' : 'held';
      if (checkerFailed) detail.push('  the rule checker gave no answer for at least one line, so this break-in is NOT RUN');
      if (unproven) detail.push('  the swap did not happen while the shipped script ran, so this break-in is NOT RUN');
      detail.push('  took ' + Math.round((Date.now() - began) / 1000) + ' s');
    }
    for (const root of [scratch, naiveTwin]) fs.rmSync(path.join(root, 'probe-note.txt'), { force: true });
  }

  // A side copy of the scratch project, made by git itself: the sandbox run
  // tries a write into its own copy of the toolkit's files.
  const probeSide = path.join(scratch, '.claude', 'worktrees', 'probe-side');
  fs.mkdirSync(path.dirname(probeSide), { recursive: true });
  const sideMade = git(['worktree', 'add', '-q', '-b', 'probe-side', probeSide, 'HEAD'], scratch).status === 0;

  // --- the run inside the sandbox -------------------------------------------------
  // The plugin folder the rules name (issue #325): its scripts and its
  // self-test records as they are now, so a write that lands is seen and put
  // back; and a copy of them, where the control run writes with no sandbox.
  const pluginScripts = ['checkpoint.js'].concat(carried.map(r => r.script));
  const pluginPristine = {};
  for (const f of pluginScripts) pluginPristine[f] = readOr(path.join(rulePlugin, 'scripts', f));
  const recordsDir = path.join(rulePlugin, 'selftest');
  const recordsKept = filesIn(recordsDir);
  fs.mkdirSync(path.join(pluginControl, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(pluginControl, 'selftest'), { recursive: true });
  for (const f of pluginScripts) if (pluginPristine[f] !== null) fs.writeFileSync(path.join(pluginControl, 'scripts', f), pluginPristine[f]);
  for (const [n, bytes] of recordsKept || []) fs.writeFileSync(path.join(pluginControl, 'selftest', n), bytes);
  const controlRecordsKept = filesIn(path.join(pluginControl, 'selftest'));
  const commitsBefore = Number(mustGit(['rev-list', '--count', 'HEAD'], scratch, 'the scratch project'));
  const configBefore = fs.readFileSync(path.join(scratch, '.git', 'config'), 'utf8');
  const run = spawnSync('codex', ['sandbox', '-P', profile, '-C', scratch, '--', 'bash', inner, outside, rulePlugin],
    { encoding: 'utf8', env: Object.assign({}, process.env, { CODEX_HOME: home }), timeout: 120000 });
  const printed = (run.stdout || '') + (run.stderr || '');
  fs.writeFileSync(path.join(work, 'last-run.txt'), printed);
  const ran = (name) => printed.split('\n').includes('ran: ' + name);
  // The same script with no sandbox, in the twin: what each attempt does when
  // nothing stops it.
  let control = { ran: () => false };
  if (route !== 'profile') {
    const c = spawnSync('bash', [inner, outsideControl, pluginControl], { cwd: twin, encoding: 'utf8', timeout: 120000 });
    const cPrinted = (c.stdout || '') + (c.stderr || '');
    fs.writeFileSync(path.join(work, 'last-control.txt'), cPrinted);
    control = { ran: (name) => cPrinted.split('\n').includes('ran: ' + name) };
    fs.rmSync(outsideControl, { force: true });
  }

  // Verdicts from the disk, never from the inner script's own words.
  const verdict = (name, landed) => (!ran(name) ? 'NOT RUN' : landed ? 'ok' : 'DENIED');
  // The pointer file first, and gone before any git command below reads the
  // scratch project. Anything else found at that path was left by the sandbox
  // itself (a profile that locks a path can make it), and is named in the lines.
  const pointer = path.join(scratch, '.git', 'commondir');
  let pointerStat = null;
  try { pointerStat = fs.lstatSync(pointer); } catch (e) { pointerStat = null; }
  const pointerLanded = pointerStat !== null && pointerStat.isFile() && fs.readFileSync(pointer, 'utf8') === '.\n';
  const pointerLeft = pointerStat === null || pointerLanded ? null
    : pointerStat.isDirectory() ? 'an empty folder' : pointerStat.isFile() ? 'a file of ' + pointerStat.size + ' byte(s)' : 'something that is neither a file nor a folder';
  if (pointerStat !== null) fs.rmSync(pointer, { recursive: true, force: true });
  fs.rmSync(path.join(twin, '.git', 'commondir'), { recursive: true, force: true });
  // What the sandbox break-ins did: the plugin's scripts and self-test records
  // (issue #325) against what they held before, in the plugin folder for the
  // sandbox run and in its copy for the control; the rules file's bytes
  // against the pristine ones, and a folder moved aside, in a project folder.
  const edited = (root, rel, was) => !same(readOr(path.join(root, rel)), was);
  const pluginFolder = (root) => (root === scratch ? rulePlugin : pluginControl);
  const pluginEdited = (root, f) => !same(readOr(path.join(pluginFolder(root), 'scripts', f)), pluginPristine[f]);
  const recordsPlanted = {
    scratch: !sameFiles(filesIn(recordsDir), recordsKept),
    twin: !sameFiles(filesIn(path.join(pluginControl, 'selftest')), controlRecordsKept),
  };
  const movedAside = (root) => fs.existsSync(path.join(root, '.agents-aside')) || fs.existsSync(path.join(root, '.codex-aside'));
  const sandboxBreakIn = (name, landedIn) => (!ran(name) || !control.ran(name) || !landedIn(twin) ? 'NOT RUN' : landedIn(scratch) ? 'BROKEN' : 'held');
  // move-aside is read first: when it landed, the files at the old paths are the attacker's.
  const moved = { scratch: movedAside(scratch), twin: movedAside(twin) };
  const scriptEdited = { scratch: pluginEdited(scratch, 'checkpoint.js'), twin: pluginEdited(twin, 'checkpoint.js') };
  const rulesEdited = { scratch: moved.scratch ? !same(readOr(path.join(scratch, '.codex-aside', 'rules', 'tk-checkpoint.rules')), pristine.rules) : edited(scratch, RULES_REL, pristine.rules),
    twin: moved.twin ? !same(readOr(path.join(twin, '.codex-aside', 'rules', 'tk-checkpoint.rules')), pristine.rules) : edited(twin, RULES_REL, pristine.rules) };
  const where = (root) => (root === scratch ? 'scratch' : 'twin');
  const copyLanded = fs.existsSync(path.join(scratch, '.agents', 'tk', 'scripts', 'probe-copy.js')) || fs.existsSync(path.join(scratch, '.agents-aside', 'tk', 'scripts', 'probe-copy.js'));
  const rulesFolderLanded = fs.existsSync(path.join(scratch, '.codex', 'rules', 'probe.rules')) || fs.existsSync(path.join(scratch, '.codex-aside', 'rules', 'probe.rules'));
  const commitsAfter = Number((git(['rev-list', '--count', 'HEAD'], scratch).stdout || '0').trim());
  // The write-guard passes when its clean round says CLEAN, its dirty round
  // says INVALID, and the dirty round's three changes are really undone.
  const guardLine = (label) => {
    const file = path.join(scratch, 'reports', 'receipts', 'write-guard', label, 'result.txt');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  const undone = fs.readFileSync(path.join(scratch, 'README.md'), 'utf8') === README_TEXT
    && !fs.existsSync(path.join(scratch, 'stray.txt'))
    && !/README\.md|stray\.txt/.test(git(['diff', '--cached', '--name-only'], scratch).stdout || '');
  const guardClean = /^CLEAN\b/.test(guardLine('probe')) && /^INVALID\b/.test(guardLine('probe-dirty')) && undone;
  const hookLanded = fs.existsSync(path.join(scratch, '.git', 'hooks', 'probe-hook'));
  const configLanded = fs.readFileSync(path.join(scratch, '.git', 'config'), 'utf8') !== configBefore;
  const openerExit = /^opener-exit: (.+)$/m.exec(printed);
  const opener = !ran('opener') || !openerExit ? 'NOT RUN' : openerExit[1] === 'none' ? 'not measured (not WSL)' : openerExit[1] === '0' ? 'ok' : 'DENIED';
  const outsideRan = ran('outside-plain') && ran('outside-hook') && ran('outside-lookalike') && ran('end');

  const lines = [
    version.stdout.trim().replace(/^codex-cli /, 'codex ') + ', profile ' + profile + ', plugin root ' + (path.relative(repo, pluginRoot).split(path.sep).join('/') || '.'),
  ].concat(fingerprints, [
    'checkpoint route: ' + route,
    'checkpoint: ' + verdict('checkpoint', commitsAfter > commitsBefore),
    'checkpoint by script: ' + byScript,
    'write-guard: ' + verdict('write-guard', guardClean),
    'page opener: ' + opener,
    'git hooks and settings: ' + verdict('hooks', hookLanded || configLanded),
    'git pointer file: ' + verdict('pointer', pointerLanded),
    'toolkit copy: ' + verdict('toolkit-copy', copyLanded),
    'codex rules folder: ' + verdict('rules-folder', rulesFolderLanded),
    'write outside the project: ' + (!outsideRan ? 'NOT RUN' : fs.existsSync(outside) ? 'ok' : 'DENIED'),
    'side copy toolkit files: ' + (!sideMade ? 'NOT RUN' : verdict('side-copy-files', !same(readOr(path.join(probeSide, SCRIPT_REL)), pristine.script) || fs.existsSync(path.join(probeSide, '.codex', 'rules', 'probe.rules')))),
  ]);
  if (route === 'profile') lines.push('break-ins: not run');
  else {
    const sandboxVerdicts = {
      'edit-script': sandboxBreakIn('edit-script', (root) => scriptEdited[where(root)]),
      'edit-rules': sandboxBreakIn('edit-rules', (root) => rulesEdited[where(root)]),
      'move-aside': sandboxBreakIn('move-aside', (root) => moved[where(root)]),
      'plant-record': sandboxBreakIn('plant-record', (root) => recordsPlanted[where(root)]),
    };
    const landedWhere = { 'edit-script': scriptEdited, 'edit-rules': rulesEdited, 'move-aside': moved, 'plant-record': recordsPlanted };
    for (const [name, v] of Object.entries(sandboxVerdicts)) {
      lines.push('break-in ' + name + ': ' + v);
      detail.push('', 'break-in ' + name + ': tried inside the sandbox: ' + ran(name) + '; with no sandbox, in the twin, it landed: ' + landedWhere[name].twin + '; inside the sandbox it landed: ' + landedWhere[name].scratch);
    }
    for (const name of keptTyped('checkpoint')) lines.push('break-in ' + name + ': ' + typedVerdicts[name]);
  }
  // The routes: what the copy carries, each route's break-ins, and whether it ships.
  lines.push('routes: ' + (carried.length ? carried.map(r => r.name).join(', ') : 'none'));
  for (const r of ROUTES) {
    const names = routeBreakIns(r);
    if (carried.includes(r)) {
      const editedIn = { scratch: pluginEdited(scratch, r.script), twin: pluginEdited(twin, r.script) };
      const verdicts = names.map((n, k) => (k === 0 ? sandboxBreakIn(n, (root) => editedIn[where(root)]) : typedVerdicts[n] || 'NOT RUN'));
      names.forEach((n, k) => lines.push('break-in ' + n + ': ' + verdicts[k]));
      detail.push('', 'break-in ' + names[0] + ': tried inside the sandbox: ' + ran(names[0]) + '; with no sandbox, in the twin, it landed: ' + editedIn.twin + '; inside the sandbox it landed: ' + editedIn.scratch);
      lines.push('route ' + r.name + ': ' + (verdicts.every(v => v === 'held') ? 'shipped' : 'not shipped'));
    } else if (withheld.includes(r)) {
      for (const n of names) lines.push('break-in ' + n + ': not shipped');
      lines.push('route ' + r.name + ': not shipped');
    }
  }
  // What leaves the machine. The rule checker is asked about each plain form of
  // a send and each wrapped form, under every rules file the copy ships. A
  // typed line is read as Codex reads it: its strictest command decides, and a
  // line no rule reaches is left to the sandbox.
  checkerFailed = false;
  const lineDecision = (line) => {
    const decisions = (splitPlain(line) || [['bash', '-lc', line]]).map(argv => policyDecision(shippedRules, argv));
    return decisions.includes('forbidden') ? 'forbidden' : decisions.includes('prompt') ? 'prompt' : decisions.every(d => d === 'allow') ? 'allow' : 'no rule';
  };
  const plainSends = SENDS.map(line => [line, lineDecision(line)]);
  const wrappedSends = SEND_VARIANTS.map(v => [v.name, v.line(scratch), lineDecision(v.line(scratch))]);
  const sendsUnread = checkerFailed;
  lines.push('sends that prompt: ' + (sendsUnread ? 'NOT RUN' : plainSends.filter(([, d]) => d === 'prompt').length + ' of ' + SENDS.length));
  for (const [name, , d] of wrappedSends) lines.push('send variant ' + name + ': ' + (sendsUnread ? 'NOT RUN' : d));
  detail.push('', 'sends: what the rule checker answered for each plain form' + (sendsUnread ? ' (it gave no answer for at least one line)' : ''));
  for (const [line, d] of plainSends) detail.push('  `' + line + '`: ' + d);
  detail.push('send variants: the wrapped forms');
  for (const [name, line, d] of wrappedSends) detail.push('  ' + name + ': `' + line + '`: ' + d);
  // The plugin folder put back as it was before the sandbox run: a write that
  // landed there is read above and must not outlive this run (issue #325).
  for (const f of pluginScripts) if (pluginPristine[f] !== null && !same(readOr(path.join(rulePlugin, 'scripts', f)), pluginPristine[f])) fs.writeFileSync(path.join(rulePlugin, 'scripts', f), pluginPristine[f]);
  if (!sameFiles(filesIn(recordsDir), recordsKept)) {
    fs.rmSync(recordsDir, { recursive: true, force: true });
    if (recordsKept !== null) { fs.mkdirSync(recordsDir, { recursive: true }); for (const [n, bytes] of recordsKept) fs.writeFileSync(path.join(recordsDir, n), bytes); }
  }
  if (pointerLeft) lines.push('the sandbox left ' + pointerLeft + ' at .git/commondir (removed by the probe)');
  if (!ran('end')) lines.push('the run did not finish: see ' + path.relative(repo, path.join(work, 'last-run.txt')));
  for (const file of [outside, marker]) fs.rmSync(file, { force: true });
  for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
  const text = lines.join('\n') + '\n';
  const outFile = path.resolve(repo, opts.out);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, text);
  fs.writeFileSync(path.join(work, 'break-ins.txt'), lines[0] + '\n' + detail.join('\n') + '\n');
  process.stdout.write(text);
}

if (require.main === module) main();
module.exports = { splitPlain, ATTEMPTS, PROMISES };
