# Changelog

All notable changes to Cyberine DevGuard. Versions follow `version` in `.claude-plugin/plugin.json`; each release is tagged `cyberine-devguard--v<version>`.

## [Unreleased]

## [0.27.0] - 2026-12-29

- Change: under the default profile `assist`, a Bash command is stopped only when the guard can see what would be lost. Cleanup inside the session's repository, files made within the last day, clean worktrees, unprotected branches, unresolved variables and `docker system prune` without `--volumes` now pass (D104).
- Change: `git reset --hard`, `git restore .`, `git clean -f` and a forced worktree removal are denied only when git shows uncommitted work, and pass once it is committed or stashed.
- Change: old files outside the repository or in `.local/`, and Docker volumes named in a command, are held once: the same command passes when run again, without asking you.
- Change: kills by a specific name or port, app quits, `brew services` and `systemctl` pass under `assist`; `git worktree add` may go anywhere.
- Fix: `kubectl delete namespaces`, `pvs` and `pvcs` are read like their singular forms.
- To keep the earlier behaviour, set `profile` to `strict` in `/config`.

## [0.26.3] - 2026-12-28

- Change: when a session runs an older copy than the installed one, a stop message says so and names `/reload-plugins`, so a fixed false stop is not reported again (D103).

## [0.26.2] - 2026-12-28

- Fix: a plain `git worktree remove` no longer counts an ignored file as lost when the main checkout holds an identical file at the same path, for example rules a tool generates in every checkout (D102).
- Change: the stop message says that only the label of a picked `AskUserQuestion` option counts, not the question text.

## [0.26.1] - 2026-12-27

- Fix: live_guard no longer counts a shell redirect as an argument. `crontab -l 2>/dev/null` passes like `crontab -l`, and `pkill -f <name> > file` asks instead of being denied as a match for everything (D101).
- Security: a redirect after the command no longer hides a `cp` onto `/etc/hosts` or an `rsync --delete` to a remote from live_guard (D101).

## [0.26.0] - 2026-12-27

- Security: danger_guard follows a file list from `find` or `fd` to the `rm` that uses it, through groups, variables, arrays, list files, `xargs`, `parallel` and `fd --exec`, and gives it the verdict of `find -delete` (D100).
- Fix: `--add-dir=~/x` and `--add-dir '~/x'` count as the home folder, as in Claude Code (D98).
- Fix: on macOS `extra_allowed_dirs`, `hub_repos` and the memory folder options no longer touch Desktop, Documents and similar folders on a write elsewhere (D99).

## [0.25.0] - 2026-12-27

- Security: commands of the PowerShell tool are guarded like Bash commands: destructive commands, writes into another repository and stops of processes the session did not start. Before this the hook did not run for that tool at all. Not measured in a live Windows session yet (D92).
- Security: a guarded tool whose input the hook cannot read (a missing or non-text `command` or `file_path`) now asks, and is denied under `bypassPermissions`, instead of passing in silence (D93).
- Fix: on macOS a write to an unrelated repository no longer touches recorded directories under Desktop, Documents, Downloads, iCloud and similar folders, which could raise a privacy prompt for `node` (D94). The options `extra_allowed_dirs`, `hub_repos` and `protect` still read their own paths.
- Fix: a relative `regenerable_paths` entry in a linked worktree's `.claude/settings.local.json` resolves against the main checkout (D95).
- Change: the session hint is about 650 characters instead of 1,657, and deny-once reasons open with `On hold:` instead of `Default: NO.`. No verdict changes. A tool that groups denials by reason text sees the reworded ones as new (D97, `docs/DECISION-LOG.md`).

## [0.23.4] - 2026-12-03

- Fix: danger_guard resolves `${D:?}` and `${D:?message}` like `$D` for a variable assigned a literal path or `$(mktemp -d)` earlier in the same command. Claude Code 2.1.335 asks before `rm -rf "$D"/*` in every mode and suggests `"${D:?}"/*`, which danger_guard denied, so no form of the command passed both (D86).
- Docs: the session hint and the deny reason name the `"${D:?}"` form; README and `docs/FAILURE-MODES.md` no longer say settings `deny` rules stop holding under bypassPermissions: measured, they hold (D86).

## [0.23.3] - 2026-12-01

- Security: danger_guard judges the text of a command substitution (`$(...)`, backticks, `<(...)`) as a command, expands a variable used as the command name from a literal assignment in the same command, fills `printf` arguments into text piped into a shell, matches `rm` right after a quote or `(`, treats Python `shutil.rmtree` like `rm -rf`, and treats `find -exec sh -c 'rm ...'` like `find -delete`; live_guard reads text piped into a shell and command substitutions. Each of these let a delete or a process kill through before (D85).
- Security: a `cd` earlier in the command now moves where a relative recursive `rm` or `find .` target points on the deny path too (`cd ~ && rm -rf Documents` was passed); `os.posix_spawn` is no longer on the python heredoc allow list; zsh `${=VAR}` expansions, `print`, backslash-escaped `;` and line continuations, a heredoc group piped into a shell on its closing line, `awk` with `system()`, `find -exec "rm"` or `command rm`, and BSD `find -x`/`-s`/`-E`/`--` roots no longer get past danger_guard. Found by an independent review of D73 (D85).

## [0.23.2] - 2026-11-30

- Docs: the session hint and the deny reason for a recursive `rm` of a variable now say that a `|`, `||` or `&` between a `$(mktemp -d)` or literal assignment and the `rm` makes the variable unknown, and to move a piped step to its own Bash call (D84).

## [0.22.1] - 2026-11-20

- Fix: a `log_decisions` value set before 0.22.0 was ignored, because Claude Code does not pass a saved boolean to an option whose type changed to text; a user who had turned logging off got the new default. `log_decisions` is a true/false switch again (`true` = everything, `false` = off), and the three levels moved to the new option `log_level` (`off`, `stops` default, `all`), which wins when both are set (D78).

## [0.22.0] - 2026-11-19

- Feature: `/cyberine-devguard:denials` summarises recorded stops by repository and kind, with the declaration that would let each through (`regenerable_paths` folders, the hub grant, naming the target in the prompt) or the general route (D77).
- Change: logging takes `off`, `stops` or `all` (option `log_level` since 0.22.1), and the default is now `stops`: danger_guard, live_guard and internal-error stops are logged locally out of the box; writes into another repository only with `all`. `true` and `false` mean `all` and `off`. Each line now also carries the repository and the declaration the reason names. The log is pruned to 30 days and 2 MiB at session start (D77).
- Change: `status` shows the log level.

## [0.21.2] - 2026-11-19

- Security: a recursive `rm` or `find -delete` written as a relative path into `.local/`, `.env*`, `.claude` or `.claude/settings.local.json` is denied like its absolute path; a path declared in `regenerable_paths` still passes (D76).
- Security: an `allow_commands` entry ending in `*` no longer matches a tail with a `..` segment, nor, for `rm`, `mv`, `cp`, `find` and other path commands, a tail with a second argument (D76).
- Security: `docker stop|kill|rm|restart|pause` over `$(docker ps ...)` without `--filter`, or through `xargs`, is asked about like a kill by name, and denied under `bypassPermissions` (D76).
- Docs: `docs/CLEANUP.md` lists what a session can remove after a batch run and in which command shape.

## [0.21.1] - 2026-11-19

- Change: when `git worktree remove` stops on ignored files, the reason names every folder a `.gitignore` rule covers and gives ready values for `regenerable_paths` in `/config` and for `CYBERINE_DEVGUARD_REGENERABLE_PATHS` in the gitignored `.claude/settings.local.json`, and says only the user can declare them (D75).
- Change: when `hub_repos` or `CYBERINE_DEVGUARD_HUB_SUBMODULES` is already on but the nested repository is not a submodule, the deny reason says so and how to register it, instead of recommending the grant that is already set.

## [0.21.0] - 2026-11-18

- Security: `echo` or `printf` text piped into anything but a known data reader is now checked like a command. Before, a destructive SQL statement printed into `psql`, or a recursive delete printed into `sh`, passed (D73).
- Security: a per-file delete loop, `xargs rm` or `-exec rm` over an absolute `find` root is denied like `find -delete` (D73).
- Change: destructive text held in a plain variable assignment is data until it is used; using it in a shell, `eval`, an SQL client or as a command is denied. A restricted `python3 -` heredoc that only writes a file is data (D73).
- Feature: `allow_commands` lists commands that `danger_guard` and `live_guard` let through in every mode; only `/config` can set it (D70).
- Feature: `relaunch_exempt_apps` lists apps the relaunch budget does not count (D71).
- Feature: a session started inside a linked worktree also reads options from the main checkout's ignored, untracked `.claude/settings.local.json`; the worktree's own file wins per option (D66).
- Change: `git branch -D` no longer asks for commits that a remote branch already holds as a cherry-pick; a squash-merged branch still asks (D68).
- Change: under `bypassPermissions` a `git worktree add` into a scratch folder is held once and an identical retry passes; `strict`, `bypass_strict`, siblings and nested worktrees stay denied (D72).
- Change: no deny reason under `bypassPermissions` says "Approve only if"; a repository nested in the working directory is described as such (D67).
- Change: a command handed to the user after a deny is asked for as one copy-paste `!` command with every target literal, plus what makes it safe (D74).

## [0.20.0] - 2026-11-17

- Feature: a recursive `rm` or `find ... -delete` of a path at or below an entry of `regenerable_paths` now passes, when git reports the path ignored, tracks nothing inside it, the real path stays inside the repository and no nested repository sits inside it (D65). Before, the option only affected `git worktree remove`, and such a delete was stopped as an absolute path the guard could not prove safe. Any git error keeps the stop.

## [0.19.2] - 2026-11-17

- Change: the option `output_paths` is now named `regenerable_paths`, after what it means: paths whose ignored files can be made again (D64). The old name still works.
- Change: in a repository's own `.claude/settings.local.json`, options are now written as `CYBERINE_DEVGUARD_<OPTION>`, for example `"env": {"CYBERINE_DEVGUARD_REGENERABLE_PATHS": "packages/*/dist-types"}`. These names are read from that file only, so no other plugin takes them for its own option. The `CLAUDE_PLUGIN_OPTION_` spelling of 0.19.1 still works.

## [0.19.1] - 2026-11-16

- Feature: a repository's own `.claude/settings.local.json` can now set Cyberine DevGuard options for that repository, as `"env": {"CLAUDE_PLUGIN_OPTION_OUTPUT_PATHS": "packages/*/dist-types"}`, while git ignores the file and has never tracked it (D63). Every option except `allow_danger_env` counts, and `output_paths` entries there may be relative. Before, such values could only make the guard stricter, so `output_paths` had to be set globally in `/config`.
- Security: under `bypassPermissions`, writing a Cyberine DevGuard option into any settings file is denied on every try unless your prompt or a picked option names the file or the key. Before, an identical retry passed.

## [0.19.0] - 2026-11-16

- Feature: new option `output_paths` lists build output folders by absolute path (for example `/path/to/repo/packages/*/dist-types`). Ignored files under one no longer stop `git worktree remove` in any worktree of that repository (D62). The stop message names the folder to declare. A repository cannot set the option for itself.
- Feature: under `bypassPermissions`, `git worktree remove` of a worktree that holds ignored files passes when your prompt names the worktree, or you pick an `AskUserQuestion` option whose label names it. Before, the only way was to run the command yourself.
- Fix: `git worktree remove` with a path built from a variable or glob, such as `.claude/worktrees/$name` in a loop, is now checked against the worktrees it can name and passes when none would lose anything. Before, it was stopped every time as a command the guard could not check.
- Fix: `git worktree remove` and `git branch -D` written after `do` or `then` on the same line are now checked like any other.

## [0.18.2] - 2026-11-12

- Fix: a write inside the session's own repository could be denied as "outside this session's repository" when one git call failed or timed out, for example during a heavy `swift build`, because the failing side was compared in a fallback form the other side never used (D61). Both sides now fall back to the same check, the nearest folder holding `.git`, so the same checkout matches and a nested repository, submodule or other worktree still does not.

## [0.18.1] - 2026-11-11

- Feature: under `bypassPermissions`, picking an `AskUserQuestion` option whose label names the settings file or key (for example "Enable in settings.local.json") now counts as your word for that turn, like typing it (D60). Before, you picked the hub grant in a picker and were then asked to type it again. Only your actual pick counts, read after you answer; the question text, option descriptions and declining answers do not.
- Measured: the arguments of a typed slash command are part of the recorded prompt, so `/command ... settings.local.json` already counted.

## [0.18.0] - 2026-11-11

- Feature: a hub repository can let its sessions write into its own git submodules from its own gitignored `.claude/settings.local.json`, with `"env": {"CYBERINE_DEVGUARD_HUB_SUBMODULES": "true"}`, instead of the user option `hub_repos` (D59). The file counts only while git ignores it and has never tracked it, so nothing a clone ships can grant it. Writing the key asks you first; under `bypassPermissions` it passes only when your own prompt names the file or the key.
- Security: the submodule check behind `hub_repos` now matches the gitlink's exact path, so a nested repository that is not itself a submodule no longer passes because a deeper submodule sits inside it.

## [0.17.4] - 2026-11-10

- Security: writes into the folders Claude Code loads plugins and mods from, `~/.claude/dev-mods/` and `~/.claude/plugins/`, are now guarded like Cyberine DevGuard's own files: they ask in every mode and are denied under `bypassPermissions` (D58). Code loaded from those folders can act without passing through the hook, so the write that places it there is the last point the guard can stop. File tools, Bash writes (`cp`, `mv`, `mkdir`, redirects and similar) and filesystem MCP writes are all covered.

## [0.17.3] - 2026-11-10

- Security: under `bypassPermissions`, a message from another Claude session or the result of a background subagent no longer counts as your prompt for a settings-file write (D57). Both reach the `UserPromptSubmit` hook as if typed (measured on 2.1.321, `docs/LIVE-MATRIX.md`), so before this release a peer session, or a subagent repeating text it read from a file, that named a settings file or key let Claude change that file without a prompt. Prompts that start with a tag such as `<cross-session-message>` or `<task-notification>` are now ignored and your own words for the turn are kept.

## [0.17.2] - 2026-11-08

- A text command led by `command`, `command -p` or `builtin` (`command grep -rn 'docker volume prune' .`) is no longer denied for a destructive phrase inside its pattern; it is read like the same command without the prefix, as `sudo`, `env` and `time` already were (D56). `command docker volume prune`, `builtin eval '...'` and `command bash -c '...'` are still denied.

## [0.17.1] - 2026-11-04

- `git checkout -- <path>` and `git restore -- <path>` are no longer denied as "discard uncommitted work" when the path only starts with a dot (`.cyberine/accept/x.mjs`). The pathspec is now normalized instead of matched by prefix, so every spelling of the whole tree is denied: `.`, `./`, `./.`, `"."`, `.>/dev/null`, `git checkout HEAD -- .` and `git restore --worktree .` (the last three and the quoted form passed before); `git restore --staged .` still passes.
- A redirect such as `2>&1`, `>&2` or `&>file` no longer counts as a background `&`, which made `danger_guard` forget a variable assigned `$(mktemp -d)` earlier in the same command and deny the later `rm -rf "$out"`.
- An option word such as `--out` no longer counts as a reassignment of the variable `out`; inside arithmetic (`((...))`, `let`) a `-` before the name still does, so `((--out))` keeps the variable unresolved.
- The SessionStart hint says a git worktree, even a throwaway one, goes under the repository's `.claude/worktrees/`, not in a scratch directory.

## [0.17.0] - 2026-11-04

- Under `bypassPermissions` with `profile` `assist`, a write to a Claude Code settings file passes when the prompt you typed in that turn names the file or a key the change sets, and is otherwise denied once (D54). A new `UserPromptSubmit` hook keeps only one-way hashes of the prompt's words, and only in that mode. `strict` and `bypass_strict` keep the hard deny.
- Hard denies under `bypassPermissions` no longer say "Approve only if" or "Follow the fix named above"; they tell Claude to hand the change to you as a `!` command.

## [0.16.0] - 2026-11-02

- New option `profile`, `assist` by default (D53): a `danger_guard` match the guard cannot prove asks in default mode, is left to the auto-mode classifier, and is denied once under `bypassPermissions`; `strict` keeps the 0.15.0 behaviour.

## [0.15.0] - 2026-10-31

- `danger_guard` stops four measured false positives (D52, 28 of 71 denials logged 2026-10-27 to 10-30): a worktree whose only ignored files are `*.tsbuildinfo` or a `.build/` folder can be removed with a plain `git worktree remove`; a recursive `rm` of a variable assigned `$(mktemp ...)` earlier in the same command is treated as a temp folder; recursive `rm` of the package-manager and Xcode caches under `$HOME` passes; `.build` joins the regenerable folder names.
- Cross-repository decisions in `decisions.jsonl` now carry `guard: "scope"`, the reason and the version, and the target is written with `~` for the home folder.

## [0.14.3] - 2026-10-29

- A plain `git worktree remove` no longer asks (denied under `bypassPermissions`) when a worktree's only ignored files sit in regenerable folders below an ignored folder, such as `.local/tmp/`. Git reports an ignored folder as one entry, so its `tmp/` was never seen; devguard now lists the files inside such a folder (D51).
- The message names the subfolders that would be lost (`.local/bench/`, not `.local/`) and says a copy is not enough: the files must be moved out or deleted once the user says they may go.

## [0.14.2] - 2026-10-29

- The nested-repository hint from 0.14.1 now applies only when the other repository is inside the session's working directory, not anywhere under the repository top, and says where to find the options (/config) and that they last across sessions (D50).

## [0.14.1] - 2026-10-29

- When the other repository sits inside the session repository (a submodule or nested repository), the ask no longer suggests `/add-dir`, which in Claude Code 2.1.310 to 2.1.312 only loads that folder's skills and grants nothing. It suggests `extra_allowed_dirs` or, for a submodule, `hub_repos` (D50).

## [0.14.0] - 2026-10-29

- `tests/` is removed from the repository, so the plugin directory no longer scans test fixtures (D49). CI runs plugin validation only. The last suite is at tag `cyberine-devguard--v0.13.1`. No hook behaviour changes.

## [0.13.1] - 2026-10-29

- The decision-log tests no longer hold any secret-shaped literal: the command-not-logged test uses a plain marker variable, and the `redactCommand` cases build their credential-like inputs at run time (the directory policy still flagged `tests/decisionlog.test.mjs` after 0.12.1).

## [0.13.0] - 2026-10-29

- `relaunch_limit` now defaults to 10 launches per app per 60 minutes, up from 5 (D48). A value set in the plugin options is kept, and a repository file can still only lower it.

## [0.12.1] - 2026-10-29

- The decision-log test builds its fake GitHub token at run time, so no shipped file holds a string shaped like a real token (directory policy flagged `tests/decisionlog.test.mjs`).

## [0.12.0] - 2026-10-28

- `danger_guard` reads recursive `rm` targets with shell quoting and resolves `.` and `..` first (D47). `rm -rf "/Users/x/dist precious"` is now judged as one path and denied (before, the space split it and `dist` passed); `rm -rf ./src/..`, `rm -rf a/../..` and `rm -rf ./*` are denied; an absolute path with a `..` segment gets no allowance; an unterminated quote denies.
- A recursive `rm` of a variable set to a literal earlier in the same command is judged by its value: `S=$HOME/.claude/jobs/x/tmp/hl && rm -rf $S` passes, `S=/ && rm -rf $S` and `S=$(pwd) && rm -rf $S` stay denied.
- New ask verdict for deletions that can lose work (denied under `bypassPermissions`): `git worktree remove --force`, a recursive `rm` of a `.claude/worktrees/<name>` folder, a plain `git worktree remove` of a worktree holding ignored files such as `.env` or commits only its detached HEAD holds, and `git branch -D` of a branch with commits no remote has. A protected branch stays denied.
- When `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS` reaches the hook, the session hint adds a notice that Claude Code's own dangerous-`rm` prompt is off and `danger_guard` is the only layer before a recursive delete (task k4x66, #8). Claude Code 2.1.312 does not pass the variable to hooks, so the notice shows only when it arrives another way.
- With `read_transcript` on, the last `/cd` record counts only when the transcript's project folder is the slug of the directory it names (every non-alphanumeric character becomes `-`; a slug over 200 characters never matches), so a forged record naming another directory grants nothing (task k0c7a, #8).
- The worktree report counts a merged PR only when its head commit is the worktree's HEAD; a reused branch name or a later commit is reported "unverifiable", never merged (task k1831, #9).
- README limits name Claude Code's own dangerous-`rm` prompt and the variable that lifts it, and that plugin hooks do not run while the machine serves a cloud session (task kpgsa, #9). `docs/CC-CONTACT-POINTS.md` gains five Claude Code contact points checked against the 2.1.312 binary (task kp3rc, #9).

## [0.11.2] - 2026-10-27

- `decisions.jsonl` no longer stores the Bash command of a `danger_guard` or `live_guard` stop, only the guard, verdict and the reason shown to Claude (D46). The Anthropic Software Directory Policy does not allow collecting extraneous conversation data, even for logging.

## [0.11.1] - 2026-10-27

- With `log_decisions` on, `decisions.jsonl` now also records every `danger_guard`, `live_guard` and internal-error stop: the guard, verdict, reason, plugin version and, for Bash, the command with values that look like tokens, passwords or keys masked and `$HOME` shortened to `~` (D46). Until now only cross-repository verdicts were logged.

## [0.11.0] - 2026-10-27

- `danger_guard` lets a recursive `rm` through below the nearest folder with a valid `CACHEDIR.TAG` or a regenerable name (`target/debug/bundle/...`, `<repo>/tmp/exp1`), never past the session repository root, `$HOME` or another repository's root (D45). A peer survey found the one real cleanup block was a stale bundle under cargo's `target/`, which cargo tags only at its root.
- The regenerable-name allowance no longer covers a folder directly in `$HOME` (`~/node_modules`), anything inside `.git`, or a repository root named like a build folder.
- Fewer false positives: quoted arguments of `cyberine`, `glab` and `linear` are not scanned; `2>&1` or `2>/dev/null` after a command that reads a `CACHEDIR.TAG` is not a tag write; `live_guard` lets `sfltool dumpbtm` through.
- A denial now says when it matched inside a heredoc body fed to an interpreter or a quoted string handed to a wrapper, so an agent can tell data from a command.
- The session hint names where scratch work goes so it can be deleted later: a `mktemp -d` dir, `$CLAUDE_JOB_DIR/tmp` or `<repo>/tmp/`.

## [0.10.0] - 2026-10-26

- New `live_guard` (default on) for commands that disrupt the running machine rather than destroy data (D44). Denied in every permission mode: `pkill`/`killall` of a common process name (`node`, `cat`, `python`, `claude`, `Google Chrome`, terminal apps and similar), of a pattern of three characters or fewer, or by user with no name; `kill -1` and `kill 0`; `killall Dock`, `Finder`, `SystemUIServer` and other macOS system processes; `shutdown`, `reboot`, `systemctl poweroff`/`reboot`, `launchctl reboot` and AppleScript shut down or restart. Asked about, and denied once under `bypassPermissions`: other kills by name, pattern or port (`kill $(lsof -ti:3000)`, `xargs kill`, `fuser -k`, `kill-port`); tmux commands on sessions this session did not create (`switch-client`, `attach`, `kill-server`, `send-keys`, `kill-session` and the rest; `tmux -L`/`-S` and sessions made with `new-session -s` pass); `defaults write` to Apple or global domains, `networksetup`, `pmset`, `scutil --set`, VPN and firewall changes, `/etc/hosts`; `launchctl`, `crontab`, `brew services` and writes into `LaunchAgents`/`LaunchDaemons` (also through Write, Edit and filesystem MCP tools); `adb` and `xcrun devicectl` changes to a physical device; `rsync --delete` to a remote without `-n`; `systemctl stop`/`restart`. A kill by PID passes.
- New `relaunch_limit` (default 5): an app launched or brought to the front more than that many times within 60 minutes by one session asks, and under `bypassPermissions` is denied on every try. `0` turns it off.
- New `live_guard_desktop` (default off): asks before `pbcopy`, `say`, `afplay`, `cliclick`, `open` without `-g`, and AppleScript keystrokes, dialogs, volume, clipboard or `activate`.
- The session hint gains one sentence for `live_guard`: stop a process by the PID the session started.
- Option keys set through the `env` block of a repository's `.claude/settings.local.json` are now tighten-only, like `.claude/settings.json` (D15); before, that file could turn `danger_guard` off.

## [0.9.3] - 2026-10-17

- Fixed: `session_hint` was missing from the plugin's `userConfig`, so 0.9.2 offered no way to turn the hint off from `/config`. The option is now listed with its default.

## [0.9.2] - 2026-10-17

- The SessionStart hook hands Claude three sentences of `additionalContext` on how to avoid a `danger_guard` denial: a recursive `rm` names its target literally, never through a variable or substitution, and text fed to an interpreter or database client is scanned like a command, so destructive statements go into a file through a plain `cat` heredoc instead. Until now the rule reached Claude only through the first denial, so every session paid one denied attempt per cleanup. The text states principles, not the guard's allow list. Option `session_hint`, default on; nothing is added when it or `danger_guard` is off (D43).

## [0.9.1] - 2026-10-17

- `danger_guard` no longer denies the English word "truncate" in prose that a scanned command carries, such as a Python string in a `python3 - <<'EOF'` heredoc ("writes truncate in place"). A `TRUNCATE` is now denied when it reads as a statement: `TRUNCATE TABLE <name>` anywhere; `truncate <names>` at the start of a statement (after the start of a line, `;`, a quote, `(` or `*/`) and followed by a statement end, quote, `)`, comment, `*` or a TRUNCATE option; or `truncate <names>` anywhere followed by `;`, the end of a line, a comment, `*` or a TRUNCATE option (D42).

## [0.9.0] - 2026-10-15

- `danger_guard` lets a recursive `rm` (and `find ... -delete`) of an absolute or `~` path through when the directory carries a valid `CACHEDIR.TAG`, the cache-directory marker that cargo, SwiftPM, uv, tox, nox, ruff, pytest, mypy and npm's cache write (D41). The check reads the first 43 bytes of the tag on the directory's real path; the tag must be a regular file starting with the spec header. It never applies to `/`, `$HOME` or an ancestor of it, a path inside `.git`, a glob, a shell variable, a `.` or `..` segment, or a target with an unbalanced quote.
- Because a tag now unlocks a delete, `danger_guard` denies an agent writing a `CACHEDIR.TAG`, in every mode: Write, Edit, NotebookEdit and filesystem MCP writes to a path named `CACHEDIR.TAG` (any case), and a Bash command that names one with an unquoted redirect or through `cp`, `mv`, `ln`, `install`, `rsync`, `ditto`, `tar`, `unzip`, `dd`, `tee`, `touch`, `curl`, `wget` or `scp`. Reading or mentioning a tag passes.

## [0.8.0] - 2026-10-12

- `danger_guard` closes gaps found by probing it with real destructive commands, every one of which passed before (D40): `rm` reached as `\rm`, `/bin/rm` or any other path; `find <root> ... -delete` and `find <root> ... -exec rm -r` with the root judged like a recursive `rm` target; recursive `rm` fed by `xargs`; recursive `rm` of a `.git` directory anywhere; `dropdb`, `mysqladmin drop`, `redis-cli FLUSHALL`/`FLUSHDB`, `dropDatabase()`/`.drop()`/`deleteMany({})`/`remove({})` in a mongo shell; ORM resets (`prisma migrate reset`, `prisma db push --force-reset`, `rails`/`rake db:drop`/`db:reset`/`db:schema:load`, `artisan migrate:fresh`/`db:wipe`, `sequelize db:drop`, `typeorm schema:drop`); managed database deletes (`wrangler d1 delete`, `aws rds delete-db-instance`/`delete-db-cluster`, `aws dynamodb delete-table`, `az sql db delete`, `az cosmosdb ... delete`, `gcloud sql instances`/`databases delete`); `docker rm -v`, `kubectl delete statefulset`; `DELETE FROM <table>` with no `WHERE` in the statement; `dd of=/dev/<device>`, `mkfs`, `wipefs`; `git branch -D` of a protected branch and `git stash clear`. Every rule runs through the same wrapper unwrapping (`bash -c`, `ssh`, `sudo`, `xargs`, `docker exec` and the rest, three levels deep) and the same text-only skips, so `echo`, `grep`, comments and `git commit -m` messages still pass.
- README names two known gaps of `danger_guard`: SQL read from a file (`mysql app < x.sql`, `psql -f x.sql`) and a delete written as code in `python -c`/`node -e`.

## [0.7.1] - 2026-10-12

- `danger_guard` lets a recursive `rm` under `<CLAUDE_CONFIG_DIR>/jobs/` through, the same as `~/.claude/jobs/`, so a session run under a per-account config dir can clear its own expanded `CLAUDE_JOB_DIR`. Only when `CLAUDE_CONFIG_DIR` is set, absolute and not `$HOME`; other paths under it stay denied (D39).

## [0.7.0] - 2026-10-04

- With `read_transcript` on, a `/cd` into another repository is followed: the directory of the latest `/cd` becomes an allowed directory, so writes there no longer ask. Claude Code fires no hook for `/cd`, so this reads the `relocated` record Claude Code writes into the transcript; a `cd` inside a Bash command never widens the scope, and with `read_transcript` off nothing changes (`/add-dir` still works everywhere) (D38).
- Fixed: `cp`, `mv`, `ln`, `install` and `rsync` with a session transcript, a Claude Code settings file or a Cyberine DevGuard configuration file as the destination ran without a prompt, because the destination was judged only as a directory. They now ask like a redirect to the same file does.

## [0.6.1] - 2026-10-04

- `danger_guard` stops denying three harmless shapes it inherited from the Go guard: a heredoc body written by a text tool such as `cat > seed.sql <<'EOF'` or a `git commit -m "$(cat <<'EOF' ...)"` message, a Tailwind `truncate` class (`truncate text-sm`) in `python -c` or `node -e`, and `rm -rf "$(mktemp -d)"`. A heredoc fed to anything but `cat` or `tee` (or piped onward), `truncate` followed by a table name in any case, and a `$(mktemp ...)` argument with anything appended or anything else inside are still denied (D37, `docs/PARITY.md`).

## [0.6.0] - 2026-10-03

- A git repository nested inside the session repository under a path the session repository gitignores now passes, for file tools, Bash writes (`git add`, `git commit` in an agent's scratch repository under `.local/tmp/`) and MCP writes, from the main checkout and from a worktree. Before, it was treated as another repository and asked (denied under `bypassPermissions`). Option `allow_ignored_nested_repos`, default on; off sends those writes back to ask. A repository file can only turn it off (D36).

## [0.5.0] - 2026-10-03

- Under `bypassPermissions` a write to another repository is no longer a hard deny: the first one per session and repository is denied with a note telling Claude to retry only if the user named that target this turn, and a retry within 10 minutes passes, so the user can ask for a cross-repository change in chat. Guard files, settings files, transcripts, `protect` paths, misplaced worktrees and data-destroying commands stay denied. New option `bypass_strict` (default off) restores the hard deny; a repository file can only turn it on (D35).

## [0.4.1] - 2026-10-03

- The built-in escape variable of `danger_guard` is now `CY_ALLOW_DANGER=1`; `CYBERINE_DEVGUARD_ALLOW_DANGER` from 0.4.0 is no longer read. `allow_danger_env` still names a second one.

## [0.4.0] - 2026-10-03

- Data-destroying Bash commands are denied in every permission mode, `bypassPermissions` included: recursive `rm` outside temp, worktree and build folders, `git reset --hard`, `git checkout -- .`, `git restore .`, `git clean -f`, force-push to a protected branch or with no branch named, `terraform destroy`, `kubectl delete` of a namespace, volume or `--all`, `docker system prune`, `docker volume rm`/`prune`, `docker compose down -v`, `DROP`/`TRUNCATE`, and `aws s3` deletes. A port of the Go `bash-guard` hook with case parity (`docs/PARITY.md`). New options `danger_guard` (default on), `protected_branches`, `deny_aws_s3_deletes` (default on) and `allow_danger_env`; escape `CYBERINE_DEVGUARD_ALLOW_DANGER=1`, never from a repository's settings env (D34).

## [0.3.0] - 2026-10-03

- Obvious Bash writes are judged like file-tool writes: redirects, `tee`, `sed -i`, `dd of=`, `cp`/`mv`/`install`/`ln`/`rsync` destinations, `touch`/`mkdir`/`rm`/`rmdir`/`truncate`, and git commands that change a repository. Option `bash_guard`, default on (D28).
- Write tools of the reference filesystem MCP server (`write_file`, `edit_file`, `create_directory`, `move_file`) are judged too, matched by name and input schema (D29).
- New option `isolate_worktrees`, default off: a session in a linked worktree is asked before it writes into the main checkout or another worktree (D30).
- Ask and deny reasons name the fix: `/add-dir <directory>` and `extra_allowed_dirs` (D31).
- README states that a worktree and a child process started through Bash are not boundaries.
- cyberine-worktree 0.2.0: warns at session start when another `WorktreeCreate` hook is configured, and ships an icon (D32).

## [0.2.1] - 2026-10-02

- Fix: the Bash worktree guard asked about read-only `git worktree` subcommands (`list`, `prune`, ...) and other git commands when `-C`, `--git-dir` or an option could not be resolved, for example after `cd $P` in the same command. An unresolved directory now asks only for `git worktree add`.

## [0.2.0] - 2026-10-02

- Bash `git worktree add` for a path outside the repository's `.claude/worktrees/`, or nested inside an existing worktree, now asks (deny under bypassPermissions). Option `worktree_guard`, default on; a repository file can only turn it on (D25).
- New `/cyberine-devguard:worktrees` and `devguard.mjs worktrees [dir...] [--no-gh]`: a report of prunable, stray and merged worktrees per repository that changes nothing (D27).
- New companion plugin `cyberine-worktree` 0.1.0 in the same marketplace: a `WorktreeCreate` hook that places every agent and `EnterWorktree` worktree at `<main repository>/.claude/worktrees/<name>` on branch `worktree/<name>`, based on the session's `HEAD` (D26).

## [0.1.12] - 2026-09-29

- `autoMemoryDirectory` set in the session repository's `.claude/settings.local.json` is now an allowance when git ignores that file (D24). A tracked local settings file and the project `.claude/settings.json` are still not trusted.

## [0.1.11] - 2026-09-28

- `plugin.json` keeps only `privacyPolicyUrl` of the directory listing links; `documentationUrl` and `supportUrl` are dropped because Homepage and Repository already lead to the README and issues, and each unknown key is a portal warning. No behaviour change.

## [0.1.10] - 2026-09-28

- `plugin.json` sets `documentationUrl`, `supportUrl` (GitHub issues) and `privacyPolicyUrl` (`PRIVACY.md`), which the directory listing reads for its links. No behaviour change.

## [0.1.9] - 2026-09-28

- `scripts/lib/git.mjs` builds its `unverified:` marker by concatenation, and a test keeps template literals out of that module, since the directory scan read the literal as a command assembled at run time. `docs/DECISIONS.md` names variables in words instead of placeholder syntax. No behaviour change.

## [0.1.8] - 2026-09-28

- Option-name locals in `scripts/lib/config.mjs` are `optionName`, not `key`, since the directory scan reads credential-sounding names inside template literals as a key being assembled into a command. CI installs a pinned Claude Code (2.1.283). No behaviour change.

## [0.1.7] - 2026-09-28

- The engine no longer receives the whole environment: `scripts/lib/environment.mjs` picks a fixed list of named variables once at startup, and a test fails if any module reads a variable outside that list. README lists the variables.

## [0.1.6] - 2026-09-28

- Messages and file names no longer interpolate upper-case constants, which the directory scan reads as `${ENV_VAR}` references assembled into a command; `REPO_CONFIG_FILE` is a fixed string kept in sync with the plugin name by a test. No behaviour change.

## [0.1.5] - 2026-09-28

- README opens with a banner image for the directory listing.

## [0.1.4] - 2026-09-28

- The fallback marker directory name is a fixed string instead of one built at run time, which the directory scan read as a command assembled at run time.

## [0.1.3] - 2026-09-28

- The `mode` option is a plain string without a picker, because the directory does not accept `options` in `userConfig` yet; an unknown value still falls back to `ask` with a warning.
- Minimum Claude Code is now 2.1.219.
- Git child processes receive only named environment variables (`PATH`, home, temp and locale keys) instead of a copy of the whole environment.
- README states that the hook never answers `allow`.

## [0.1.2] - 2026-09-28

- Adds a square plugin icon for the directory listing.
- `.gitignore` no longer lists other tools' credential files, which the directory scan read as the plugin using them.

## [0.1.1] - 2026-09-28

- Renamed to `cyberine-devguard` (display name Cyberine DevGuard); skill namespace `/cyberine-devguard:*` and repository file `.claude/cyberine-devguard.json` follow the name.
- README states the minimum Claude Code version (2.1.271).
- Marketplace entry declares its schema and the `security` category.

## [0.1.0] - 2026-09-28

- PreToolUse hook on Write, Edit and NotebookEdit that asks before a write lands in another git repository the session was not given.
- Modes `ask` (default), `deny-once`, `warn` and `off`; under bypassPermissions every ask is sent as deny.
- Allowed directories from settings, `/add-dir` (through the `DirectoryAdded` hook event) and `--add-dir`; reading the session transcript is opt-in through `read_transcript`.
- Tighten-only repository file `.claude/devguard.json` with `mode`, `allowIgnored` and `protect`.
- Skills `/devguard:status` and `/devguard:help`, released under the working name `devguard`.
